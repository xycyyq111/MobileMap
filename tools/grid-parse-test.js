// 测试 app.js 里的栅格解析逻辑（不依赖浏览器）：直接用真实 CSV 跑一遍
const fs = require('fs');
const path = require('path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const a = appSrc.indexOf('var GRID_RAMP');
const b = appSrc.indexOf('function openGridImportModal');
if (a < 0 || b < 0) throw new Error('未找到栅格模块代码段');
const code = appSrc.slice(a, b);
const api = new Function(code + '\nreturn { gridBuildItems: gridBuildItems, gridSplit: gridSplit, gridWktRing: gridWktRing };')();

function run(file, kind) {
  const text = fs.readFileSync(file, 'utf8');
  const t0 = Date.now();
  const r = api.gridBuildItems(text, kind);
  const ms = Date.now() - t0;
  const it = r.items[0];
  console.log('--- ' + path.basename(file) + ' [' + kind + '] ---');
  console.log('网格数', r.items.length, '跳过', r.skipped, '无数据', r.noData, '耗时', ms + 'ms');
  console.log('分档', JSON.stringify(r.dist));
  console.log('首格', it.name, '点数', it.points.length, '色', it.style.fillColor,
    JSON.stringify(it.props));
  // 抽查第 2 格：与 Python 版对照
  const it2 = r.items[1];
  console.log('次格', it2.name, it2.style.fillColor, JSON.stringify(it2.props).slice(0, 160));
  return r;
}

const weak = 'D:/mCloudDownload/grid50_nr_202610_聚类_南昌市_弱覆盖100/grid50_nr_202610_聚类_南昌市_弱覆盖100.csv';
const bad = 'D:/mCloudDownload/grid50_nr_202610_聚类_南昌市_质差100/grid50_nr_202610_聚类_南昌市_质差100.csv';
run(weak, 'weak');
try { run(bad, 'bad'); } catch (e) { console.log('质差表测试：' + e.message); }
// 越界输入：普通基站总表不应被当成栅格表
try { api.gridBuildItems('站名,经度,纬度\nA,115.8,28.6', 'weak'); console.log('!! 应报错却没报'); }
catch (e) { console.log('非栅格表被正确拒绝：' + e.message); }
