# 🚗 城市周边自驾计划

选一个城市，一眼看清 5 小时驾车圈内所有区县。

**在线体验** → [drive-escape.pomodiary.com](https://drive-escape.pomodiary.com)

**作者** → [@benshandebiao](https://x.com/benshandebiao)

## 功能

- 🔍 搜索任意城市，自动生成周边驾车时间热力地图
- 🗺️ 以区县为单位，10 档色阶（绿 → 红）
- 🏷️ 每个区县标注名称、耗时、距离
- ⏱️ OSRM 真实驾车时间 + 本地缓存
- 🌏 支持海外城市（日本、欧洲、澳洲、台湾等）
- 📱 手机端适配，多语言（简体中文 / English）

## 技术栈

| 组件 | 方案 |
|------|------|
| 地图渲染 | Leaflet + 高德底图（中文）/ OpenStreetMap（英文） |
| 中国区划 | DataV GeoJSON API |
| 海外区划 | Overpass API |
| 驾车时间 | OSRM Table API（默认） / 高德驾车 API（国内） |
| 城市搜索 | Nominatim API（默认） / 高德地理编码 API（国内） |
| 部署 | Cloudflare Pages + Functions / 自建 Node 服务 |

默认全部开源、无收费接口。

### 可选：国内用户启用高德

OSRM 与 Nominatim 在国内访问较慢或受限。配置以下环境变量，界面语言为 `zh-CN` 时会自动切换到高德接口：

| 变量名 | 值 |
|--------|----|
| `USE_AMAP` | `true` |
| `AMAP_KEY` | 你的高德 Web 服务 Key |

Cloudflare Pages 在控制台配置；自建服务写入服务器 `.env`。

## 本地运行

```bash
git clone https://github.com/benshandebiao/drive-escape.git
cd drive-escape
python3 -m http.server 8080
# 打开 http://localhost:8080
```

自建 API 服务（默认端口 8766）：

```bash
npm start
# 或
node server/index.mjs
```

## 部署

### Cloudflare Pages

```bash
wrangler pages deploy . --project-name drive-escape
```

云服务器私有运维说明（IP / SSH / 一键脚本参数等）见本机 `DEPLOY.local.md`，该文件不入库。

## 开源协议

MIT
