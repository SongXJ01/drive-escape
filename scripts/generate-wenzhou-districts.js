#!/usr/bin/env node
// 基于 data/wenzhou.json 的区划，为温州下属县市区单独预计算驾车时间
// 用法: node scripts/generate-wenzhou-districts.js

const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASE_FILE = path.join(ROOT, 'data', 'wenzhou.json');
const OUT_FILE = path.join(ROOT, 'data', 'wenzhou-districts.json');

// 质心取自 DataV 温州区县；名称用短名（鹿城/瑞安…）便于匹配
const DISTRICTS = [
  { name: '鹿城', adcode: '330302', lng: 120.559924, lat: 28.062487 },
  { name: '龙湾', adcode: '330303', lng: 120.819332, lat: 27.882665 },
  { name: '瓯海', adcode: '330304', lng: 120.551173, lat: 27.966589 },
  { name: '洞头', adcode: '330305', lng: 121.033762, lat: 27.892626 },
  { name: '永嘉', adcode: '330324', lng: 120.662187, lat: 28.330665 },
  { name: '平阳', adcode: '330326', lng: 120.381109, lat: 27.633599 },
  { name: '苍南', adcode: '330327', lng: 120.447536, lat: 27.395126 },
  { name: '文成', adcode: '330328', lng: 120.022316, lat: 27.807567 },
  { name: '泰顺', adcode: '330329', lng: 119.877783, lat: 27.531151 },
  { name: '瑞安', adcode: '330381', lng: 120.464981, lat: 27.822065 },
  { name: '乐清', adcode: '330382', lng: 121.018675, lat: 28.240760 },
  { name: '龙港', adcode: '330383', lng: 120.578115, lat: 27.532706 },
];

function fetch(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'DriveEscape/1.0' } }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('JSON parse error: ' + data.slice(0, 100))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('timeout: ' + url)); });
  });
}

function haversine(lng1, lat1, lng2, lat2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateDriveTime(originLng, originLat, lng, lat) {
  const dist = haversine(originLng, originLat, lng, lat);
  const roadDist = Math.round(dist * 1.35);
  const time = Math.round(roadDist / 85 * 10) / 10;
  return { time, dist: roadDist };
}

async function fetchOSRM(originLng, originLat, destinations) {
  const batchSize = 50;
  const results = {};
  for (let i = 0; i < destinations.length; i += batchSize) {
    const batch = destinations.slice(i, i + batchSize);
    const coords = `${originLng},${originLat};` + batch.map(d => `${d.lng},${d.lat}`).join(';');
    const destIdx = batch.map((_, j) => j + 1).join(';');
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&destinations=${destIdx}&annotations=duration,distance`;
    try {
      const data = await fetch(url);
      if (data.code === 'Ok') {
        batch.forEach((d, j) => {
          const t = data.durations[0][j];
          const dist = data.distances[0][j];
          if (t != null && t > 0) {
            results[d.adcode] = {
              name: d.name,
              time: Math.round(t / 360) / 10,
              dist: Math.round(dist / 1000),
              estimated: false
            };
          }
        });
      }
    } catch (e) {
      console.warn(`  OSRM batch failed: ${e.message}`);
    }
    process.stdout.write(`  OSRM: ${Math.min(i + batchSize, destinations.length)}/${destinations.length}\r`);
  }
  console.log('');
  return results;
}

async function main() {
  if (!fs.existsSync(BASE_FILE)) {
    console.error('缺少 data/wenzhou.json，请先生成温州预设');
    process.exit(1);
  }

  const base = JSON.parse(fs.readFileSync(BASE_FILE, 'utf8'));
  const features = base.features || [];
  console.log(`复用温州区划 ${features.length} 个，生成 ${DISTRICTS.length} 个县市区驾车缓存...`);

  const districts = {};

  for (const dist of DISTRICTS) {
    console.log(`\n→ ${dist.name} (${dist.lng}, ${dist.lat})`);
    const driveData = {};

    for (const f of features) {
      const code = String(f?.properties?.adcode || '');
      const center = f?.properties?.centroid || f?.properties?.center;
      if (!code || !center) continue;
      const est = estimateDriveTime(dist.lng, dist.lat, center[0], center[1]);
      driveData[code] = { name: f?.properties?.name || '', ...est, estimated: true };
    }

    // 本区设为原点
    if (driveData[dist.adcode]) {
      driveData[dist.adcode] = {
        ...driveData[dist.adcode],
        time: 0,
        dist: 0,
        estimated: false,
        isOrigin: true
      };
    }

    const destinations = features
      .filter(f => {
        const d = driveData[String(f?.properties?.adcode || '')];
        return d && d.time <= 5 && String(f.properties.adcode) !== dist.adcode;
      })
      .map(f => ({
        adcode: String(f.properties.adcode),
        lng: (f.properties.centroid || f.properties.center)[0],
        lat: (f.properties.centroid || f.properties.center)[1],
        name: f.properties.name || ''
      }));

    console.log(`  需 OSRM: ${destinations.length}`);
    const osrmData = await fetchOSRM(dist.lng, dist.lat, destinations);
    Object.assign(driveData, osrmData);

    districts[dist.name] = {
      adcode: dist.adcode,
      origin: [dist.lng, dist.lat],
      driveData
    };
  }

  const output = {
    featuresFrom: 'data/wenzhou.json',
    districts
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(output));
  console.log(`\n✅ 已保存到 ${OUT_FILE} (${(fs.statSync(OUT_FILE).size / 1024).toFixed(0)}KB)`);
}

main().catch(e => { console.error(e); process.exit(1); });
