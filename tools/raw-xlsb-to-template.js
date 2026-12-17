/* raw-xlsb-to-template.js —— 原始工参 xlsb（4G/5G）转统一基站导入模板 CSV。
 *
 * 原 Python 版（raw-xlsb-to-template.py）需要本机 Python + pyxlsb，
 * 打包分发给别人时对方机器没有这些环境。本版用项目自带的 xlsx 库直接读 xlsb，
 * 转换口径与 Python 版完全一致（字段、频段映射、宏站/室分判断、波束）。
 *
 * 用法（主进程直接 require 调用）：
 *   const { convertRawXlsb } = require('./tools/raw-xlsb-to-template.js');
 *   convertRawXlsb(src, outDir, '5g') -> {ok, macro, indoor, macroRows, indoorRows, skipped}
 */
'use strict';
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const HEADER = ['基站名称', '经度', '纬度', '方位角', '频段', 'PCI', 'CGI',
  '运营商', '波束宽度(°)', '挂高/海拔'];
const INDOOR_TYPES = ['室分'];
// 与前期模板口径一致：4G 只保留宏站/微站/杆微站 + 室分；5G 还含高铁等类型
const OUTDOOR_4G = ['宏站', '微站', '杆微站'];
const OUTDOOR_5G = ['宏站', '高铁', '杆微站', '微站'];
const OPERATOR = '中国移动';

function clean(v) {
  if (v === null || v === undefined || v === 'None') return '';
  if (typeof v === 'number' && Number.isInteger(v)) v = String(v);
  return String(v).trim().replace(/\t/g, '').replace(/\n/g, ' ');
}

function azNorm(v) {
  var a = parseFloat(clean(v));
  if (!isFinite(a)) return 0;
  a = a % 360;
  return Number.isInteger(a) ? a : Math.round(a * 100) / 100;
}

function band5g(freq, bw, typ) {
  var f = clean(freq).toUpperCase();
  if (f === 'N28') return '700M';
  if (f === 'N41') {
    if (bw === '60M') return '二载波60M';
    if (bw === '40M') return '二载波40M';
    return '2.6G';
  }
  if (f === 'N79') return '4.9G';
  if (f === 'N95') return '2.0G';
  return clean(freq);
}

function csvCell(v) {
  var s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function readRows(src) {
  var wb = XLSX.readFile(src, { cellDates: false });
  var sn = wb.SheetNames.indexOf('小区级') >= 0 ? '小区级' : wb.SheetNames[0];
  return XLSX.utils.sheet_to_json(wb.Sheets[sn], {
    header: 1, raw: false, defval: '', blankrows: false
  });
}

function convertRawXlsb(src, outdir, kind) {
  try {
    var rows = readRows(src);
    if (!rows.length) return { ok: false, msg: '小区级表为空' };
    var head = rows[0].map(clean);
    var ix = {};
    head.forEach(function (h, i) { if (!(h in ix)) ix[h] = i; });
    function col(names) {
      for (var i = 0; i < names.length; i++) if (names[i] in ix) return ix[names[i]];
      return null;
    }
    var need = kind === '5g'
      ? {
        name: col(['NR DU小区名称', '小区名称']),
        lng: col(['经度']), lat: col(['纬度']), az: col(['方位角']),
        band: col(['频带']), bw: col(['下行带宽']), pci: col(['物理小区标识']),
        cgi: col(['CGI']), height: col(['挂高']), typ: col(['宏站/室分'])
      }
      : {
        name: col(['CELLName(小区标准名）', 'CELLName(小区标准名)', '小区名称']),
        lng: col(['经度']), lat: col(['纬度']), az: col(['Azimuth（方位角）']),
        band: col(['频段(E/F/D）']), bw: null,
        pci: col(['PCI（现网）']), cgi: col(['CGI（现网）']),
        height: col(['Height（挂高）']), typ: col(['宏站/室分/小基站/天线对打'])
      };
    var missing = Object.keys(need).filter(function (k) { return need[k] === null && k !== 'bw'; });
    if (missing.length) return { ok: false, msg: '缺少列：' + missing.join(', ') };

    function g(r, key) {
      var i = need[key];
      return i !== null && i !== undefined && i < r.length ? clean(r[i]) : '';
    }

    var outdoorTypes = kind === '5g' ? OUTDOOR_5G : OUTDOOR_4G;
    var macro = [], indoor = [], skipped = 0;
    for (var ri = 1; ri < rows.length; ri++) {
      var r = rows[ri];
      var typ = g(r, 'typ');
      if (INDOOR_TYPES.indexOf(typ) < 0 && outdoorTypes.indexOf(typ) < 0) { skipped++; continue; }
      var isIndoor = INDOOR_TYPES.indexOf(typ) >= 0;
      var lng = parseFloat(g(r, 'lng')), lat = parseFloat(g(r, 'lat'));
      if (!isFinite(lng) || !isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
        skipped++; continue;
      }
      var band = g(r, 'band');
      if (kind === '5g') band = band5g(band, g(r, 'bw'), typ);
      (isIndoor ? indoor : macro).push([
        g(r, 'name'), lng.toFixed(6), lat.toFixed(6),
        isIndoor ? 0 : azNorm(g(r, 'az')),
        band, g(r, 'pci'), g(r, 'cgi'), OPERATOR,
        isIndoor ? 360 : 65, g(r, 'height')
      ]);
    }

    fs.mkdirSync(outdir, { recursive: true });
    var tag = kind === '5g' ? '5g' : '4g';
    var paths = {};
    [['macro', macro], ['indoor', indoor]].forEach(function (pair) {
      var p = path.join(outdir, 'nc-raw-' + tag + '-' + pair[0] + '.csv');
      var lines = [HEADER.map(csvCell).join(',')];
      pair[1].forEach(function (rec) { lines.push(rec.map(csvCell).join(',')); });
      fs.writeFileSync(p, '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
      paths[pair[0]] = p.replace(/\\/g, '/');
    });
    return {
      ok: true, macro: paths.macro, indoor: paths.indoor,
      macroRows: macro.length, indoorRows: indoor.length, skipped: skipped
    };
  } catch (e) {
    return { ok: false, msg: (e && e.name || 'Error') + ': ' + (e && e.message || e) };
  }
}

module.exports = { convertRawXlsb: convertRawXlsb, HEADER: HEADER };
