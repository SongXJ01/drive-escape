#!/bin/bash
# Bootstrap MySQL 8 for drive-escape on the production host.
# Idempotent: safe to run on every deploy.
set -euo pipefail

REMOTE_DIR="${REMOTE_DIR:-/opt/drive-escape}"
ENV_FILE="${ENV_FILE:-$REMOTE_DIR/.env}"
DB_NAME="${DB_NAME:-drive_escape}"
DB_USER="${DB_USER:-drive_escape}"

log() { echo "==> $*"; }

mysql_env_works() {
  if [[ ! -f "$ENV_FILE" ]]; then
    return 1
  fi
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  if [[ "${CACHE_BACKEND:-}" != "mysql" ]]; then
    return 1
  fi
  if [[ -z "${MYSQL_PASSWORD:-}" ]]; then
    return 1
  fi
  mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" -N -e "SELECT 1" "$MYSQL_DATABASE" >/dev/null 2>&1
}

write_env_var() {
  local key="$1"
  local value="$2"
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "$key=$value" >>"$ENV_FILE"
    return
  fi
  if grep -q "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    echo "$key=$value" >>"$ENV_FILE"
  fi
}

ensure_mysqld() {
  if systemctl is-active --quiet mysqld 2>/dev/null; then
    return 0
  fi
  log "install / start mysqld"
  if ! rpm -q mysql-server >/dev/null 2>&1; then
    dnf install -y mysql-server
  fi
  systemctl enable mysqld
  systemctl start mysqld
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if mysql -N -e "SELECT 1" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "mysqld failed to become ready" >&2
  exit 1
}

init_cache_table() {
  mysql -u"$DB_USER" -p"$DB_PASS" "$DB_NAME" 2>/dev/null <<'SQL'
CREATE TABLE IF NOT EXISTS api_cache (
  cache_key VARCHAR(512) NOT NULL PRIMARY KEY,
  cache_type VARCHAR(32) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  INDEX idx_type_expires (cache_type, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
SQL
}

ensure_mysqld

if mysql_env_works; then
  log "MySQL already configured and reachable"
  exit 0
fi

DB_PASS="$(python3.11 -c 'import secrets; print(secrets.token_urlsafe(24))')"
log "create database and user $DB_USER"

mysql -e "CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -e "CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';"
mysql -e "ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';"
mysql -e "GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'localhost';"
mysql -e "FLUSH PRIVILEGES;"

init_cache_table

write_env_var "CACHE_BACKEND" "mysql"
write_env_var "MYSQL_HOST" "127.0.0.1"
write_env_var "MYSQL_PORT" "3306"
write_env_var "MYSQL_USER" "$DB_USER"
write_env_var "MYSQL_PASSWORD" "$DB_PASS"
write_env_var "MYSQL_DATABASE" "$DB_NAME"
log "updated MySQL settings in $ENV_FILE"
