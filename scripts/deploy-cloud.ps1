# Drive Escape — 本机到云服务器一键部署
# 流程: 打包(排除密钥/缓存) -> scp -> 解压 -> systemd 重启 -> 健康检查
#
# 用法:
#   powershell -ExecutionPolicy Bypass -File scripts/deploy-cloud.ps1
#   npm run deploy:cloud
#
# 参数:
#   -DryRun       只列出将打包的文件，不上传
#   -SkipRestart  同步后不重启服务
#   -SshHost      SSH 主机别名 (默认 cloud-server)
#   -RemotePath   远程目录 (默认 /opt/drive-escape)
#   -Port         服务端口 (默认 8766，勿与文枢题库 8765 冲突)
#   -PublicHost   可选公网主机名/IP，仅用于结束时打印访问 URL（见 DEPLOY.local.md）

[CmdletBinding()]
param(
  [switch]$DryRun,
  [switch]$SkipRestart,
  [string]$SshHost = "cloud-server",
  [string]$RemotePath = "/opt/drive-escape",
  [int]$Port = 8766,
  [string]$PublicHost = ""
)

$ErrorActionPreference = "Stop"
# SSH 回传 UTF-8 日志时避免中文 Windows 终端乱码
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try { chcp 65001 | Out-Null } catch {}
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Write-Step([string]$Message) {
  Write-Host ""
  Write-Host ("==> " + $Message) -ForegroundColor Cyan
}

function Invoke-RemoteScript([string]$LocalScriptPath) {
  $remoteTmp = "/tmp/drive-escape-remote-" + [guid]::NewGuid().ToString("N").Substring(0, 12) + ".sh"
  scp -o BatchMode=yes $LocalScriptPath "${SshHost}:${remoteTmp}"
  if ($LASTEXITCODE -ne 0) { throw "scp remote helper failed" }
  # Remote stderr (e.g. firewalld ALREADY_ENABLED) must not trip $ErrorActionPreference = Stop
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    ssh -o BatchMode=yes $SshHost ("bash " + $remoteTmp)
    $remoteExit = $LASTEXITCODE
    ssh -o BatchMode=yes $SshHost ("rm -f " + $remoteTmp) 2>$null | Out-Null
  } finally {
    $ErrorActionPreference = $prevEap
  }
  if ($remoteExit -ne 0) {
    throw ("remote script failed (exit=$remoteExit): " + $LocalScriptPath)
  }
}

function Resolve-WindowsTar {
  $systemTar = Join-Path $env:SystemRoot "System32\tar.exe"
  if (Test-Path $systemTar) { return $systemTar }
  # Avoid MSYS tar: it treats C:\path as remote host "C"
  $cmd = Get-Command tar -ErrorAction SilentlyContinue |
    Where-Object { $_.Source -notmatch 'msys64' } |
    Select-Object -First 1
  if ($cmd) { return $cmd.Source }
  throw "Windows tar.exe not found (expected in System32)."
}

Write-Host "Drive Escape cloud deploy" -ForegroundColor Green
Write-Host ("  local : " + $Root)
Write-Host ("  remote: " + $SshHost + ":" + $RemotePath + " (port " + $Port + ")")
if ($DryRun) {
  Write-Host "  mode  : DryRun" -ForegroundColor Yellow
}

Write-Step "check SSH"
ssh -o BatchMode=yes -o ConnectTimeout=10 $SshHost "echo ok" | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw ("cannot connect to " + $SshHost)
}

Write-Step "stage package"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$staging = Join-Path $env:TEMP ("drive-escape-deploy-" + $stamp)
$archive = Join-Path $env:TEMP ("drive-escape-deploy-" + $stamp + ".tgz")
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }
New-Item -ItemType Directory -Path $staging | Out-Null

$excludeDirs = @(
  "node_modules",
  ".git",
  ".wrangler",
  "data\cache",
  "data\server-cache",
  ".cursor",
  ".vscode"
)

# Copy project tree via robocopy (reliable excludes on Windows)
$xdArgs = @()
foreach ($d in $excludeDirs) {
  $xdArgs += "/XD"
  $xdArgs += $d
}
& robocopy $Root $staging /E /NFL /NDL /NJH /NJS /nc /ns /np `
  @xdArgs `
  /XF ".env" ".dev.vars" "*.pyc" ".DS_Store" "*.tgz" "*.log" | Out-Null
if ($LASTEXITCODE -ge 8) {
  throw ("robocopy failed code=" + $LASTEXITCODE)
}
$global:LASTEXITCODE = 0

# Drop nested secrets / cache if any slipped in
@(
  (Join-Path $staging ".env"),
  (Join-Path $staging ".dev.vars")
) | ForEach-Object {
  if (Test-Path $_) { Remove-Item $_ -Force }
}
$cacheDirs = @(
  (Join-Path $staging "data\server-cache"),
  (Join-Path $staging "data\cache"),
  (Join-Path $staging "node_modules"),
  (Join-Path $staging ".git")
)
foreach ($d in $cacheDirs) {
  if (Test-Path $d) { Remove-Item -Recurse -Force $d }
}

$fileCount = (Get-ChildItem $staging -Recurse -File | Measure-Object).Count
$sizeMb = [math]::Round(((Get-ChildItem $staging -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB), 1)
Write-Host ("  staged: {0} files, {1} MB" -f $fileCount, $sizeMb)

$leaks = Get-ChildItem $staging -Recurse -File -Force |
  Where-Object { $_.Name -eq ".env" -or $_.Name -eq ".dev.vars" }
if ($leaks) {
  throw ("refusing to deploy; staging contains secrets: " + ($leaks.FullName -join ", "))
}

$serviceUnit = Join-Path $staging "deploy\drive-escape.service"
if (-not (Test-Path $serviceUnit)) {
  throw "missing deploy/drive-escape.service"
}
$serverEntry = Join-Path $staging "server\index.mjs"
if (-not (Test-Path $serverEntry)) {
  throw "missing server/index.mjs"
}

Push-Location $staging
try {
  $Tar = Resolve-WindowsTar
  & $Tar -czf $archive *
  if ($LASTEXITCODE -ne 0) { throw "tar create failed" }
} finally {
  Pop-Location
}
$archMb = [math]::Round((Get-Item $archive).Length / 1MB, 1)
Write-Host ("  archive: " + $archive + " (" + $archMb + " MB)")

if ($DryRun) {
  Write-Host ""
  Write-Host "DryRun sample paths:" -ForegroundColor Yellow
  & (Resolve-WindowsTar) -tzf $archive | Select-Object -First 40
  Remove-Item -Recurse -Force $staging, $archive -ErrorAction SilentlyContinue
  Write-Host "DryRun done (not uploaded)." -ForegroundColor Yellow
  exit 0
}

Write-Step "upload"
$remoteArchive = "/tmp/drive-escape-deploy.tgz"
scp -o BatchMode=yes $archive "${SshHost}:${remoteArchive}"
if ($LASTEXITCODE -ne 0) { throw "scp failed" }

$InstallSh = @"
#!/bin/bash
set -euo pipefail
REMOTE_DIR='$RemotePath'
PORT='$Port'
REMOTE_TGZ='$remoteArchive'
DO_RESTART='$([int](-not $SkipRestart))'

mkdir -p "`$REMOTE_DIR"
cd "`$REMOTE_DIR"

KEEP_ENV=""
if [[ -f .env ]]; then
  KEEP_ENV=`$(mktemp)
  cp .env "`$KEEP_ENV"
fi

tar -xzf "`$REMOTE_TGZ" -C "`$REMOTE_DIR"
rm -f "`$REMOTE_TGZ"

if [[ -n "`$KEEP_ENV" && -f "`$KEEP_ENV" ]]; then
  mv "`$KEEP_ENV" .env
fi

if [[ ! -f .env ]]; then
  cat > .env <<EOF
HOST=0.0.0.0
PORT=`$PORT
USE_AMAP=true
AMAP_KEY=
CACHE_BACKEND=
EOF
  echo "Created .env — set AMAP_KEY on server if using Amap"
fi

if grep -q '^PORT=' .env; then
  sed -i "s/^PORT=.*/PORT=`$PORT/" .env
else
  echo "PORT=`$PORT" >> .env
fi

echo "==> npm install (mysql2)"
if command -v npm >/dev/null 2>&1; then
  npm install --prefix server --omit=dev
else
  echo "npm not found; install Node.js on server" >&2
  exit 1
fi

echo "==> MySQL bootstrap"
sed -i 's/\r$//' scripts/setup-mysql-server.sh
chmod +x scripts/setup-mysql-server.sh
REMOTE_DIR="`$REMOTE_DIR" ENV_FILE="`$REMOTE_DIR/.env" bash scripts/setup-mysql-server.sh

test -f server/index.mjs && echo server:ok
test -f deploy/drive-escape.service && echo unit:ok
test -f .env && echo env:ok

if [[ "`$DO_RESTART" == "1" ]]; then
  echo "==> restart + health"
  cp "`$REMOTE_DIR/deploy/drive-escape.service" /etc/systemd/system/drive-escape.service
  systemctl daemon-reload
  systemctl enable drive-escape
  systemctl restart drive-escape
  if systemctl is-active --quiet firewalld; then
    if ! firewall-cmd --query-port=`$PORT/tcp >/dev/null 2>&1; then
      firewall-cmd --quiet --permanent --add-port=`$PORT/tcp || true
      firewall-cmd --quiet --reload || true
    fi
  fi
  if [[ -x /opt/ai-toolbox/add-app.sh ]] && [[ ! -f /etc/nginx/apps-enabled/drive-escape.conf ]]; then
    /opt/ai-toolbox/add-app.sh drive-escape "`$PORT" || true
  fi
  sleep 2
  systemctl is-active drive-escape
  curl -sS --connect-timeout 5 "http://127.0.0.1:`$PORT/api/health"
  echo
  curl -sS -o /dev/null -w "home=%{http_code}\n" "http://127.0.0.1:`$PORT/"
  echo "==> warm popular city cache"
  export LANG=C.UTF-8
  export LC_ALL=C.UTF-8
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
  node scripts/warm-cache.mjs || echo "warm-cache warning (non-fatal)"
else
  echo "==> skip restart"
fi
"@

$localSh = Join-Path $env:TEMP ("drive-escape-install-" + $stamp + ".sh")
[System.IO.File]::WriteAllText($localSh, ($InstallSh -replace "`r`n", "`n"))

Write-Step "remote install"
Invoke-RemoteScript $localSh

Remove-Item -Recurse -Force $staging, $archive, $localSh -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Deploy finished." -ForegroundColor Green
if ($PublicHost) {
  Write-Host ("  URL   : http://" + $PublicHost + ":" + $Port)
  Write-Host ("  Health: curl http://" + $PublicHost + ":" + $Port + "/api/health")
}
Write-Host ("  SSH   : ssh " + $SshHost + " 'curl -s http://127.0.0.1:" + $Port + "/api/health'")
Write-Host "  (ops notes: DEPLOY.local.md — local only, not in git)"
