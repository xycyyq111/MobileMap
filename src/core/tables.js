/* tables.js —— 基站表解析 / 列映射 / 扇区几何，挂载到 window.TableKit */
(function (global) {
  'use strict';

  // 字段定义：key / 显示名 / 表头匹配规则 / 默认值
  var FIELDS = [
    { key: 'name',      label: '站点名称',   required: true,  re: /^(站名|站点名称|基站名称|基站|站点|站址|站号|小区名称|小区名|site[\s_]*name|name|bts|cell[\s_]*name)/i },
    { key: 'lng',       label: '经度',       required: true,  re: /^(经度|东经|lng|lon|longitude|long|x坐标|x)$/i },
    { key: 'lat',       label: '纬度',       required: true,  re: /^(纬度|北纬|lat|latitude|y坐标|y)$/i },
    { key: 'azimuth',   label: '方位角',     required: false, re: /(方位角|方向角|朝向|azimuth|bearing|angle)/i },
    { key: 'beamwidth', label: '波束宽度(°)', required: false, re: /(波束|波宽|beam[\s_]*width|beamwidth)/i },
    { key: 'radius',    label: '半径(米,仅记录)', required: false, re: /(半径|覆盖半径|覆盖距离|radius|range)/i },
    { key: 'band',      label: '频段',       required: false, re: /(频段|频点|频率|band|freq)/i },
    { key: 'pci',       label: 'PCI / 小区标识', required: false, re: /(pci|小区|cell[\s_]*id|cellid|(^|[^a-z])ci$|扰码|scrambl)/i },
    // 4G 统一模板用独立 CGI 列；5G 旧模板错写成「小区ID/PCI」，这里继续识别以兼容旧文件
    { key: 'cgi',       label: 'CGI',        required: false, re: /(^cgi$|cgi（现网）|cgi\(现网\)|小区cgi|cellglobal|小区id[\/／]?pci)/i },
    { key: 'operator',  label: '运营商',     required: false, re: /(运营商|operator|网络|制式|厂家|vendor)/i },
    { key: 'height',    label: '挂高/海拔',   required: false, re: /(挂高|高度|海拔|height|altitude)/i },
    // 没有整列 CGI 时的兜底：工参常把标识拆成 gNBID/eNBID + CellID 两列，
    // 由这两列拼出「460-00-gNBID-CellID」，栅格采样来源才关联得上。
    { key: 'gnbid',     label: 'gNBID / eNBID', required: false, adv: true,
      re: /^(g?node?b[\s_-]*id|gnbid|enb[\s_-]*id|enodeb[\s_-]*id|enbid|基站id|基站编号)$/i },
    { key: 'cellid',    label: 'CellID', required: false, adv: true,
      re: /^(cell[\s_-]*id|cellid|cell[\s_-]*local[\s_-]*id|小区id|本地小区id|扇区id)$/i }
  ];

  // 分色调色板（按频段/运营商稳定映射）
  // 卫星图底色偏暗、且本身有红屋顶/绿植被，深色系（红/绿）容易被底图"吃掉"。
  // 这里统一用高明度色相，保证在小尺寸扇区上仍然分得清、看得见。
  var PALETTE = ['#FF5252', '#40C4FF', '#FFD740', '#B388FF', '#64FFDA', '#FFAB40', '#FF4081', '#7C4DFF', '#18FFFF', '#AED581'];

  // 统一频段色表：所有基站点/扇区共用，基准取自 5G 宏站模板的实际配色。
  // 之前每次导入都从调色板头部重新开始分配，导致室分表的 2.6G 拿到宏站 700M 的红色。
  // 这里把已知频段固定下来；未知频段从 PALETTE 剩余色分配，并全局注册保持一致。
  var BAND_COLORS = {
    '700M': '#FF5252', '2.6G': '#40C4FF', '二载波60M': '#FFD740',
    '二载波40M': '#64FFDA', '4.9G': '#B388FF', '2.0G': '#FFAB40',
    // ---- 4G（LTE）频段代号：取自工参表「频段(E/F/D)」列，保证多次导入配色稳定 ----
    'FDD-900': '#FFAB40',   // 900M 低频（含 NB-IoT 常同址）
    'FDD-1800': '#FFD740',  // 1800M
    'F1': '#40C4FF', 'F2': '#18FFFF',        // F 频段 1900
    'E1': '#64FFDA', 'E2': '#AED581', 'E3': '#B2FF59',  // E 频段 2300（室分为主）
    'D1': '#B388FF', 'D2': '#7C4DFF', 'D3': '#FF5252',  // D 频段 2600（宏站主力）
    'D7': '#E040FB', 'D8': '#EA80FC',
    'A1': '#FF4081',        // A 频段 2000
    'NB': '#9E9E9E'         // NB-IoT，压低存在感
  };
  var GLOBAL_COLOR_REG = {}, GLOBAL_COLOR_SEQ = 6;
  function normBand(v) {
    return String(v == null ? '' : v).trim().replace(/^移动[\s_-]*/, '').split(/[,，\/]/)[0].trim();
  }

  function colorOf(value, salt) {
    var s = String(value == null ? '' : value) + '|' + (salt || '');
    var h = 0;
    for (var i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return PALETTE[Math.abs(h) % PALETTE.length];
  }

  // 猜测分隔符：优先制表符 > 分号 > 逗号
  function guessDelimiter(text) {
    var first = (text.split(/\r?\n/).find(function (l) { return l.trim(); }) || '');
    var c = (first.match(/,/g) || []).length;
    var t = (first.match(/\t/g) || []).length;
    var s = (first.match(/;/g) || []).length;
    if (t > 0 && t >= c) return '\t';
    if (s > 0 && s >= c) return ';';
    return ',';
  }

  // 支持引号与转义的分割
  function splitLine(line, delim) {
    var out = [], cur = '', quoted = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (ch === '"') {
        if (quoted && line.charAt(i + 1) === '"') { cur += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === delim && !quoted) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(function (x) { return x.trim(); });
  }

  // 统一解析 → { headers, rows, delimiter, hasHeader }
  function parseTable(text, delimiter) {
    var clean = String(text || '').replace(/^\uFEFF/, '');
    var lines = clean.split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lines.length) return { headers: [], rows: [], delimiter: delimiter || ',', hasHeader: false };
    var delim = delimiter || guessDelimiter(clean);
    var matrix = lines.map(function (l) { return splitLine(l, delim); });
    var width = Math.max.apply(null, matrix.map(function (r) { return r.length; }));
    matrix.forEach(function (r) { while (r.length < width) r.push(''); });

    // 判断首行是否为表头：含非数字文字，且后续行同列为数字
    var head = matrix[0];
    var textCols = head.filter(function (v) { return v && !isFinite(parseFloat(v)); }).length;
    var firstData = matrix[1] || [];
    var numericCols = firstData.filter(function (v) { return v && isFinite(parseFloat(v)); }).length;
    var hasHeader = textCols >= 1 && !(numericCols >= 2 && textCols <= 1);
    if (!hasHeader) {
      head = [];
      for (var i = 0; i < width; i++) head.push('列' + (i + 1));
      matrix.unshift(head);
    }
    return { headers: head, rows: matrix.slice(1), delimiter: delim, hasHeader: hasHeader };
  }

  // 统一导入模板表头（4G / 5G 通用，10 列）：选文件即按此顺序识别，无需手工挑列。
  var UNIFIED_HEADER = ['基站名称', '经度', '纬度', '方位角', '频段', 'PCI',
                        'CGI', '运营商', '波束宽度(°)', '挂高/海拔'];
  // 统一模板的列位置固定映射（与 UNIFIED_HEADER 一一对应）
  var UNIFIED_MAP = { name: 0, lng: 1, lat: 2, azimuth: 3, band: 4, pci: 5,
                      cgi: 6, operator: 7, beamwidth: 8, height: 9, radius: -1,
                      gnbid: -1, cellid: -1 };

  // 判断表头是否为统一模板（前 8 列关键字段按顺序出现即可，兼容轻微列名变体）
  function isUnifiedTemplate(headers) {
    if (!headers || headers.length < 8) return false;
    var h = headers.map(function (x) { return String(x == null ? '' : x).trim(); });
    return /基站名称|小区名称|站名|站点名称/.test(h[0]) &&
      /经度|lng|lon/.test(h[1]) && /纬度|lat/.test(h[2]) &&
      /方位角/.test(h[3]) && /频段/.test(h[4]) &&
      /pci|小区标识|小区id/i.test(h[5]) && /cgi|小区id\/pci/i.test(h[6]) &&
      /运营商/.test(h[7]);
  }

  // 由表头自动推断列映射
  function guessMapping(headers) {
    // 统一模板直接走固定映射，保证零偏差（正则可能把 PCI/CGI 命中到同一列，这里不冒险）
    if (isUnifiedTemplate(headers)) {
      var m = {};
      Object.keys(UNIFIED_MAP).forEach(function (k) { m[k] = UNIFIED_MAP[k]; });
      return m;
    }
    var map = {};
    FIELDS.forEach(function (f) {
      map[f.key] = -1;
      for (var i = 0; i < headers.length; i++) {
        var h = String(headers[i]).trim();
        if (f.re.test(h)) { map[f.key] = i; break; }
      }
    });
    // 5G 旧模板的「小区ID/PCI」整列其实是 CGI，两个字段会命中同一列：以 CGI 为准
    if (map.cgi >= 0 && map.cgi === map.pci) map.pci = -1;
    // 「gNBID + CellID」分列的表：没有 CGI 列时，「小区ID」应归 CellID 去拼 CGI，
    // 而不是按 PCI 吃掉（否则拼不出 460-00-gNB-Cell，栅格永远关联不上）。
    if (map.cgi < 0 && map.gnbid >= 0 && map.cellid >= 0 && map.cellid === map.pci) map.pci = -1;
    // 无表头（列为「列N」）时按常见顺序兜底：经度、纬度、名称
    if (headers.length >= 3 && /^列\d+$/.test(String(headers[0]))) {
      map.lng = 0; map.lat = 1; map.name = 2;
    }
    return map;
  }

  // 列映射校验：至少要有经纬度
  function validateMapping(map, headers) {
    var errs = [];
    ['lng', 'lat'].forEach(function (k) {
      var idx = Number(map[k]);
      if (!isFinite(idx) || idx < 0 || idx >= headers.length) errs.push(k === 'lng' ? '经度列未指定' : '纬度列未指定');
    });
    return errs;
  }

  // 读取单元格数值；支持 "116.39°" 这类带单位写法
  function num(v) {
    if (v == null) return NaN;
    var m = String(v).replace(/[,，\s]/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : NaN;
  }

  // 坐标转换到 WGS84（CGCS2000 与 WGS84 近似等价）
  function toWgs84(lng, lat, src) {
    if (!src || src === 'WGS84' || src === 'CGCS2000') return [lng, lat];
    var G = global.Geo;
    if (!G || !G.convert) return [lng, lat];
    return G.convert(lng, lat, src, 'WGS84');
  }

  function toRad(d) { return d * Math.PI / 180; }
  function destinationPoint(p, meters, brng) {
    var R = 6378137, d = meters / R, b = toRad(brng), lat1 = toRad(p.lat), lng1 = toRad(p.lng);
    var lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
    var lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return { lng: lng2 * 180 / Math.PI, lat: lat2 * 180 / Math.PI };
  }

  // 扇形：0°=正北，顺时针；从 azimuth-beam/2 扫到 azimuth+beam/2
  // 注意：这里的半径只用于"方位示意"，不是覆盖半径，不应按实际覆盖范围绘制
  function sectorPoints(center, azimuth, beamwidth, radius) {
    var bw = Math.max(1, Math.min(360, Number(beamwidth) || 65));
    var r = Math.max(1, Number(radius) || 500);
    var a = Number(azimuth) || 0;
    var steps = bw >= 360 ? 72 : Math.max(6, Math.ceil(bw / 4));
    var pts = [{ lng: center.lng, lat: center.lat }];
    for (var i = 0; i <= steps; i++) {
      pts.push(destinationPoint(center, r, a - bw / 2 + bw * i / steps));
    }
    return pts;
  }

  // 把解析结果 + 映射 + 参数转成要素数据数组
  // 返回 [{ feature, warning }]，feature 尚未分配 id
  // 拆分单元格里的多值（逗号/斜杠/空格），用于频段等与方位角一一对应
  function splitVals(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return [];
    return s.split(/[,，\/\\]+|\s+/).map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  }
  // CGI 是否可用于「栅格采样来源」关联：
  //   标准写法 460-00-gNBID-CellID，或直接给 36 位 NCI 十进制（>=6 位纯数字）。
  // 像旧示例里的 NC-001-A 这种占位符不算，必须能被识别或至少提示用户。
  function cgiLooksOk(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return false;
    if (/^\d{2,3}-\d{1,3}-\d+-\d+$/.test(s)) return true;
    if (/^\d{6,}$/.test(s)) return true;
    return false;
  }

  // 按站点分组：同一站点多行（一行一个小区/频段）只生成一个站点点，
  // 每个扇区用自己那一行的频段着色，保证同站点不同频段颜色不同。
  function buildFeatures(table, map, opts) {
    opts = opts || {};
    var srcCrs = opts.srcCrs || 'WGS84';
    var defBeam = Number(opts.beamwidth) || 65;
    // 扇区只做方位示意：用固定的小尺寸，与表中"覆盖半径"列无关
    var indicator = Number(opts.radius) || 350;
    var makeSector = opts.makeSector !== false;
    var colorMode = opts.colorMode || 'band';
    var nameCol = Number(map.name), lngCol = Number(map.lng), latCol = Number(map.lat);
    var out = [], skipped = 0, converted = 0;
    // CGI 体检：扇区数、可用数、占位符/格式错误数、由 gNBID+CellID 拼出的数
    var cgiTotal = 0, cgiHas = 0, cgiBad = 0, cgiSynth = 0;

    // 颜色注册表：全局共享，同一"频段/运营商/小区"值跨表、跨导入都是同一颜色
    var NON_MOBILE_COLOR = '#9e9e9e'; // 非移动运营商统一灰色
    var MOBILE_COLOR = '#40C4FF';     // 移动无频段时的兜底色
    // 不区分频段：整张表共用一种颜色，图例只显示一条「全部小区」
    var UNIFORM_COLOR = '#1a73e8';
    var UNIFORM_LEGEND = '全部小区';
    function isMobile(op) { return /移动|china\s*mobile|cmcc|mobile/i.test(String(op || '')); }
    // 表里没有"运营商"列时（如 4G 工参表全表都是移动），不能把整表判成"其他运营商"变灰，
    // 直接按频段着色即可；只有存在运营商列且明确是别家时才走灰色。
    var hasOpCol = Number(map.operator) >= 0;
    function colorFor(val) {
      if (colorMode === 'uniform') return UNIFORM_COLOR;
      var key = String(val == null || val === '' ? '默认' : val);
      // 按频段着色时优先用固定色表；mobile 模式的键形如「移动频段|2.6G」
      if (colorMode === 'band' || colorMode === 'mobile') {
        var band = key.indexOf('移动频段|') === 0 ? key.slice(5) : key;
        var fixed = BAND_COLORS[normBand(band)];
        if (fixed) return fixed;
      }
      var rk = colorMode + '|' + key;
      if (!GLOBAL_COLOR_REG[rk]) { GLOBAL_COLOR_REG[rk] = PALETTE[GLOBAL_COLOR_SEQ++ % PALETTE.length]; }
      return GLOBAL_COLOR_REG[rk];
    }
    // 返回 { color, legend }：legend 是图例上的显示名
    function sectorColor(band, op, pci, nm) {
      if (colorMode === 'uniform') return { color: UNIFORM_COLOR, legend: UNIFORM_LEGEND };
      if (colorMode === 'mobile') {
        if (hasOpCol ? isMobile(op) : true) {
          var c = band ? colorFor('移动频段|' + band) : MOBILE_COLOR;
          return { color: c, legend: '移动 ' + (band || '默认') };
        }
        return { color: NON_MOBILE_COLOR, legend: '其他运营商' };
      }
      if (colorMode === 'operator') {
        var co = colorFor(op || nm);
        return { color: co, legend: op || nm };
      }
      if (colorMode === 'pci') {
        var cp = colorFor(pci || nm);
        return { color: cp, legend: pci || nm };
      }
      var cb = colorFor(band || nm);
      return { color: cb, legend: band || nm };
    }
    function valueAt(v, vals, i, n) {
      return vals.length >= n ? (vals[i] || vals[0] || '') : (vals[0] || String(v == null ? '' : v).trim());
    }

    var stations = {}, stationOrder = [];
    table.rows.forEach(function (row, ri) {
      var rawLng = num(row[lngCol]), rawLat = num(row[latCol]);
      if (!isFinite(rawLng) || !isFinite(rawLat) || Math.abs(rawLng) > 180 || Math.abs(rawLat) > 90) { skipped++; return; }
      var ll = toWgs84(rawLng, rawLat, srcCrs);
      if (ll[0] !== rawLng || ll[1] !== rawLat) converted++;
      var center = { lng: ll[0], lat: ll[1] };
      var cell = function (k) { var i = Number(map[k]); return i >= 0 && i < row.length ? String(row[i]).trim() : ''; };
      var nm = nameCol >= 0 ? (row[nameCol] || '').trim() : '';
      if (!nm) nm = '基站 ' + (ri + 1);

      var attrs = {};
      table.headers.forEach(function (h, i) {
        if (!h) return;
        var key = String(h).trim();
        if (attrs[key] == null) attrs[key] = row[i] != null ? String(row[i]) : '';
      });

      var bandRaw = cell('band'), opRaw = cell('operator'), pciRaw = cell('pci'), cgiRaw = cell('cgi');
      var bandVals = splitVals(bandRaw), opVals = splitVals(opRaw), pciVals = splitVals(pciRaw), cgiVals = splitVals(cgiRaw);
      // 没有 CGI 列时，用 gNBID/eNBID + CellID 两列拼（栅格采样来源的匹配键）
      var gnbRaw = cell('gnbid'), cellRaw = cell('cellid');
      var gnbVals = splitVals(gnbRaw), cellVals = splitVals(cellRaw);
      var azRaw = cell('azimuth');
      var azs = (azRaw.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter(function (a) { return a >= 0 && a < 360; });
      var beam = num(cell('beamwidth')) || defBeam;

      // 按坐标分组（同一物理站点多行小区可能名称不同），只画一个站点点
      var key = center.lng.toFixed(5) + ',' + center.lat.toFixed(5);
      if (!stations[key]) {
        stations[key] = {
          nm: nm, center: center, attrs: attrs, row0: row,
          bandRaw: bandRaw, opRaw: opRaw, pciRaw: pciRaw, cgiRaw: cgiRaw,
          bandVals: bandVals.slice(), opVals: opVals.slice(), pciVals: pciVals.slice(), cgiVals: cgiVals.slice(),
          azRaw: azRaw, beam: beam, sectors: [], srcCrs: srcCrs, rawLng: rawLng, rawLat: rawLat
        };
        stationOrder.push(key);
      } else {
        var g = stations[key];
        bandVals.forEach(function (b) { if (b && g.bandVals.indexOf(b) < 0) g.bandVals.push(b); });
        opVals.forEach(function (b) { if (b && g.opVals.indexOf(b) < 0) g.opVals.push(b); });
        pciVals.forEach(function (b) { if (b && g.pciVals.indexOf(b) < 0) g.pciVals.push(b); });
        cgiVals.forEach(function (b) { if (b && g.cgiVals.indexOf(b) < 0) g.cgiVals.push(b); });
        if (g.azRaw) g.azRaw += ',' + azRaw; else g.azRaw = azRaw;
      }

      // 每个方位角生成一个扇区，用该扇区对应的频段/运营商/小区着色
      if (!makeSector || map.azimuth < 0) return;
      var azList = azs.length ? azs : (splitVals(azRaw).length ? splitVals(azRaw).map(Number) : []);
      azList.forEach(function (az, ai) {
        if (!isFinite(az) || az < 0 || az >= 360) return;
        var b = valueAt(bandRaw, bandVals, ai, azList.length);
        var o = valueAt(opRaw, opVals, ai, azList.length);
        var p = valueAt(pciRaw, pciVals, ai, azList.length);
        var cg = valueAt(cgiRaw, cgiVals, ai, azList.length);
        // CGI 缺失或不是有效写法时，用 gNBID + CellID 拼一份写进图元属性，
        // 否则栅格「采样来源」永远匹配不到这个扇区（静默失败，界面上看不出来）。
        var sAttrs = attrs;
        if (!cgiLooksOk(cg)) {
          var gv = String(valueAt(gnbRaw, gnbVals, ai, azList.length)).replace(/\D/g, '');
          var cv = String(valueAt(cellRaw, cellVals, ai, azList.length)).replace(/\D/g, '');
          if (gv && cv) {
            cg = '460-00-' + gv + '-' + cv;
            cgiSynth++;
            // attrs 被同一行的多个扇区共享，而拼出的 CGI 各不相同，必须克隆后再写
            sAttrs = {};
            for (var kk in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, kk)) sAttrs[kk] = attrs[kk]; }
            sAttrs.CGI = cg;
          }
        }
        cgiTotal++;
        if (cgiLooksOk(cg)) cgiHas++;
        else if (String(cg || '').trim()) cgiBad++;
        var sc = sectorColor(b, o, p, nm);
        stations[key].sectors.push({
          name: nm + ' · ' + az.toFixed(0) + '°' + (b ? ' · ' + b : ''),
          az: az, band: b, operator: o, pci: p, cgi: cg, color: sc.color, legend: sc.legend,
          attrs: sAttrs, beam: beam, center: center, nm: nm
        });
      });
    });

    // 输出：每站点一个点 + 该站点的全部扇区
    stationOrder.forEach(function (key) {
      var g = stations[key];
      var firstColor = g.sectors.length ? g.sectors[0].color : colorFor(g.bandVals[0] || g.nm);
      var bands = g.bandVals.join(',');
      out.push({
        feature: {
          kind: 'point', name: g.nm, lng: g.center.lng, lat: g.center.lat,
          role: 'station', group: 'bssite', attrs: g.attrs,
          bs: {
            band: bands || g.bandRaw, bands: g.bandVals.slice(),
            operator: g.opVals.join(','), pci: g.pciVals.join(','), cgi: g.cgiVals.join(','),
            azimuth: g.azRaw, height: (g.attrs['挂高/海拔'] || ''),
            beamwidth: g.beam, radius: (g.attrs['覆盖半径(米)'] || ''),
            srcCrs: g.srcCrs, rawLng: g.rawLng, rawLat: g.rawLat,
            sectorCount: g.sectors.length
          },
          style: { color: firstColor, fillColor: firstColor, weight: 2, fillOpacity: 0.18 }
        }
      });
      g.sectors.forEach(function (s) {
        out.push({
          feature: {
            kind: 'sector', name: s.name, points: sectorPoints(s.center, s.az, s.beam, indicator),
            role: 'sector', group: 'bssector', attrs: s.attrs,
            bs: {
              station: s.nm, azimuth: s.az, beamwidth: s.beam,
              indicator: indicator, radius: (s.attrs['覆盖半径(米)'] || ''),
              band: s.band, operator: s.operator, pci: s.pci, cgi: s.cgi, center: s.center,
              legend: s.legend
            },
            // 醒目度靠"轮廓 + 站点锚点"，不靠大面积填充：填充压低，描边拉满
            style: { color: s.color, fillColor: s.color, weight: 1.6, fillOpacity: 0.3, opacity: 1 }
          }
        });
      });
    });

    return {
      items: out, skipped: skipped, converted: converted,
      // 给导入向导做体检用：total=扇区数，ok=能关联栅格，bad=写了但格式不对，synth=由两列拼出
      cgi: { total: cgiTotal, ok: cgiHas, bad: cgiBad, synth: cgiSynth }
    };
  }

  global.TableKit = {
    FIELDS: FIELDS,
    UNIFIED_HEADER: UNIFIED_HEADER,
    isUnifiedTemplate: isUnifiedTemplate,
    PALETTE: PALETTE,
    colorOf: colorOf,
    guessDelimiter: guessDelimiter,
    parseTable: parseTable,
    guessMapping: guessMapping,
    validateMapping: validateMapping,
    num: num,
    toWgs84: toWgs84,
    destinationPoint: destinationPoint,
    sectorPoints: sectorPoints,
    buildFeatures: buildFeatures
  };
})(typeof window !== 'undefined' ? window : globalThis);
