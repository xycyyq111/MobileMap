/* geo.js —— 坐标系转换与几何计算，挂载到 window.Geo */
(function (global) {
  'use strict';

  var A = 6378245.0, EE = 0.00669342162296594323, R = 6378137;
  var PI = Math.PI;

  function inChina(lng, lat) { return lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55; }

  function transformLat(x, y) {
    var ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    ret += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
    ret += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
    return ret;
  }
  function transformLng(x, y) {
    var ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    ret += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
    ret += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
    return ret;
  }

  // WGS-84 / CGCS2000（近似等价） -> GCJ-02
  function wgs84ToGcj02(lng, lat) {
    if (!inChina(lng, lat)) return [lng, lat];
    var dLat = transformLat(lng - 105, lat - 35);
    var dLng = transformLng(lng - 105, lat - 35);
    var radLat = lat / 180 * PI;
    var magic = 1 - EE * Math.sin(radLat) * Math.sin(radLat);
    var sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
    dLng = (dLng * 180) / (A / sqrtMagic * Math.cos(radLat) * PI);
    return [lng + dLng, lat + dLat];
  }

  // GCJ-02 -> WGS-84（迭代反解）
  function gcj02ToWgs84(lng, lat) {
    if (!inChina(lng, lat)) return [lng, lat];
    var wlng = lng, wlat = lat;
    for (var i = 0; i < 6; i++) {
      var g = wgs84ToGcj02(wlng, wlat);
      wlng -= (g[0] - lng);
      wlat -= (g[1] - lat);
    }
    return [wlng, wlat];
  }

  function gcj02ToBd09(lng, lat) {
    if (!inChina(lng, lat)) return [lng, lat];
    var z = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin(lat * PI * 3000 / 180);
    var theta = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * PI * 3000 / 180);
    return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006];
  }
  function bd09ToGcj02(lng, lat) {
    if (!inChina(lng, lat)) return [lng, lat];
    var x = lng - 0.0065, y = lat - 0.006;
    var z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * PI * 3000 / 180);
    var theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * PI * 3000 / 180);
    return [z * Math.cos(theta), z * Math.sin(theta)];
  }

  function convert(lng, lat, from, to) {
    if (from === to) return [lng, lat];
    var w = from === 'WGS84' ? [lng, lat] : (from === 'GCJ02' ? gcj02ToWgs84(lng, lat) : gcj02ToWgs84.apply(null, bd09ToGcj02(lng, lat)));
    if (to === 'WGS84') return w;
    if (to === 'GCJ02') return wgs84ToGcj02(w[0], w[1]);
    return gcj02ToBd09.apply(null, wgs84ToGcj02(w[0], w[1]));
  }

  function distance(a, b) {
    var rad = function (x) { return x * PI / 180; };
    var dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  function pathLength(pts) {
    var sum = 0;
    for (var i = 1; i < pts.length; i++) sum += distance(pts[i - 1], pts[i]);
    return sum;
  }
  function polygonArea(pts) {
    if (pts.length < 3) return 0;
    var rad = function (x) { return x * PI / 180; }, lat0 = 0;
    for (var i = 0; i < pts.length; i++) lat0 += pts[i].lat;
    lat0 = rad(lat0 / pts.length);
    var k = R * Math.cos(lat0), xs = [], ys = [], s = 0;
    for (var j = 0; j < pts.length; j++) { xs.push(rad(pts[j].lng) * k); ys.push(rad(pts[j].lat) * R); }
    for (var t = 0; t < pts.length; t++) { var n = (t + 1) % pts.length; s += xs[t] * ys[n] - xs[n] * ys[t]; }
    return Math.abs(s) / 2;
  }
  function fmtDist(m) { return m < 1000 ? m.toFixed(1) + ' m' : (m / 1000).toFixed(3) + ' km'; }
  function fmtArea(m2) { return m2 < 1e6 ? m2.toFixed(0) + ' m²' : (m2 / 1e6).toFixed(4) + ' km²'; }

  // ================= 测量扩展：方位角 / 夹角 / 椭球距离 / 高斯投影 =================
  var D2R = PI / 180, R2D = 180 / PI;
  var ELLIP = {
    CGCS2000: { a: 6378137, f: 1 / 298.257222101 },
    WGS84:    { a: 6378137, f: 1 / 298.257223563 },
    XIAN80:   { a: 6378140, f: 1 / 298.257 },
    BJ54:     { a: 6378245, f: 1 / 298.3 }
  };

  // 方位角：正北为 0°，顺时针 0~360
  function bearing(a, b) {
    var la1 = a.lat * D2R, la2 = b.lat * D2R, dl = (b.lng - a.lng) * D2R;
    var y = Math.sin(dl) * Math.cos(la2);
    var x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl);
    return (Math.atan2(y, x) * R2D + 360) % 360;
  }
  // 夹角：o 为顶点，返回 0~180
  function angleAt(a, o, b) {
    var d = Math.abs(bearing(o, a) - bearing(o, b)) % 360;
    return d > 180 ? 360 - d : d;
  }
  function formatAngle(deg, fmt) {
    if (!isFinite(deg)) return '—';
    if (fmt === 'dms') {
      var d = Math.floor(deg), mf = (deg - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
      return d + '°' + ('0' + m).slice(-2) + '′' + s.toFixed(1) + '″';
    }
    if (fmt === 'quad') {
      var ns = (deg >= 90 && deg < 270) ? 'S' : 'N';
      var ew = (deg >= 180 && deg < 360) ? 'W' : 'E';
      var v = deg < 90 ? deg : (deg < 180 ? 180 - deg : (deg < 270 ? deg - 180 : 360 - deg));
      return ns + v.toFixed(2) + '°' + ew;
    }
    return deg.toFixed(2) + '°';
  }
  function compassName(deg) {
    var names = ['北', '北偏东', '东北', '东偏北', '东', '东偏南', '东南', '南偏东',
      '南', '南偏西', '西南', '西偏南', '西', '西偏北', '西北', '北偏西'];
    return names[Math.round(((deg % 360) / 22.5)) % 16];
  }

  // Vincenty 反算：椭球大地线距离（米）
  function geodesicDistance(a, b, ellip) {
    if (a.lng === b.lng && a.lat === b.lat) return 0;
    var e = ELLIP[ellip] || ELLIP.CGCS2000, A = e.a, f = e.f, B = A * (1 - f);
    var L = (b.lng - a.lng) * D2R;
    var U1 = Math.atan((1 - f) * Math.tan(a.lat * D2R));
    var U2 = Math.atan((1 - f) * Math.tan(b.lat * D2R));
    var sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
    var lambda = L, lambdaP, iter = 0;
    var sinSigma, cosSigma, sigma, sinAlpha, cosSqAlpha, cos2SigmaM, C;
    do {
      var sl = Math.sin(lambda), cl = Math.cos(lambda);
      var t1 = cU2 * sl, t2 = cU1 * sU2 - sU1 * cU2 * cl;
      sinSigma = Math.sqrt(t1 * t1 + t2 * t2);
      if (sinSigma === 0) return 0;
      cosSigma = sU1 * sU2 + cU1 * cU2 * cl;
      sigma = Math.atan2(sinSigma, cosSigma);
      sinAlpha = cU1 * cU2 * sl / sinSigma;
      cosSqAlpha = 1 - sinAlpha * sinAlpha;
      cos2SigmaM = cosSqAlpha ? cosSigma - 2 * sU1 * sU2 / cosSqAlpha : 0;
      C = f / 16 * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
      lambdaP = lambda;
      lambda = L + (1 - C) * f * sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    } while (Math.abs(lambda - lambdaP) > 1e-12 && ++iter < 200);
    var uSq = cosSqAlpha * (A * A - B * B) / (B * B);
    var AA = 1 + uSq / 16384 * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
    var BB = uSq / 1024 * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
    var dSigma = BB * sinSigma * (cos2SigmaM + BB / 4 *
      (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
        BB / 6 * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    return B * AA * (sigma - dSigma);
  }
  function pathLengthGeo(pts, ellip) {
    var s = 0;
    for (var i = 1; i < pts.length; i++) s += geodesicDistance(pts[i - 1], pts[i], ellip);
    return s;
  }

  // 高斯-克吕格：子午线弧长（弧度 B）
  function meridianArc(B, a, e2) {
    var e4 = e2 * e2, e6 = e4 * e2;
    return a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * B
      - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * B)
      + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * B)
      - (35 * e6 / 3072) * Math.sin(6 * B));
  }
  function inverseMeridian(X, a, e2) {
    var B = X / (a * (1 - e2));
    for (var i = 0; i < 30; i++) {
      var s = Math.sin(B), d = 1 - e2 * s * s;
      var dM = a * (1 - e2) / Math.pow(d, 1.5);
      var dB = (X - meridianArc(B, a, e2)) / dM;
      B += dB;
      if (Math.abs(dB) < 1e-14) break;
    }
    return B;
  }
  // 3 度带 / 6 度带带号与中央子午线
  function zoneInfo(lng, width) {
    var z = width === 6 ? Math.floor(lng / 6) + 1 : Math.round(lng / 3);
    return { zone: z, l0: width === 6 ? z * 6 - 3 : z * 3, width: width || 3 };
  }
  // 经纬度 -> 高斯平面坐标（MobileMap 约定：X=东坐标含带号前缀, Y=北坐标）
  function blToXY(lng, lat, opts) {
    opts = opts || {};
    var e = ELLIP[opts.crs] || ELLIP.CGCS2000, a = e.a, f = e.f;
    var e2 = 2 * f - f * f, ep2 = e2 / (1 - e2);
    var zi = opts.l0 != null ? { zone: opts.zone || 0, l0: opts.l0 } : zoneInfo(lng, opts.width || 3);
    var B = lat * D2R, L = (lng - zi.l0) * D2R;
    var sinB = Math.sin(B), cosB = Math.cos(B), tanB = Math.tan(B);
    var T = tanB * tanB, C = ep2 * cosB * cosB;
    var N = a / Math.sqrt(1 - e2 * sinB * sinB);
    var A = L * cosB, A2 = A * A, A3 = A2 * A, A4 = A2 * A2, A5 = A4 * A, A6 = A4 * A2;
    var north = meridianArc(B, a, e2)
      + N * tanB * A2 / 2
      + N * tanB * (5 - T + 9 * C + 4 * C * C) * A4 / 24
      + N * tanB * (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A6 / 720;
    var eastOff = N * A + N * (1 - T + C) * A3 / 6
      + N * (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A5 / 120;
    var east = 500000 + eastOff;
    var X = (opts.zonePrefix !== false && zi.zone) ? zi.zone * 1e6 + east : east;
    return { X: X, Y: north, easting: east, northing: north, zone: zi.zone, l0: zi.l0, width: opts.width || 3 };
  }
  // 高斯平面坐标 -> 经纬度；自动识别带号前缀 / 中央子午线
  function xyToBL(X, Y, opts) {
    opts = opts || {};
    var e = ELLIP[opts.crs] || ELLIP.CGCS2000, a = e.a, f = e.f;
    var e2 = 2 * f - f * f, ep2 = e2 / (1 - e2);
    var zone = 0, east = X, l0 = opts.l0, width = opts.width || 0;
    if (opts.l0 != null) {
      zone = opts.zone || 0;
    } else if (X >= 1e7) {
      zone = Math.floor(X / 1e6); east = X - zone * 1e6;
      if (!width) width = (zone >= 24 && zone <= 45) ? 3 : 6;
      l0 = width === 3 ? zone * 3 : zone * 6 - 3;
    } else {
      // 既无带号前缀又未指定中央子午线：无法确定投影带，返回无效结果
      l0 = NaN;
    }
    if (!isFinite(l0)) return { lng: NaN, lat: NaN, zone: zone, l0: NaN, width: width || 3 };
    var y = east - 500000;
    var Bf = inverseMeridian(Y, a, e2);
    var sBf = Math.sin(Bf), cBf = Math.cos(Bf), tBf = Math.tan(Bf);
    var Tf = tBf * tBf, Cf = ep2 * cBf * cBf;
    var Nf = a / Math.sqrt(1 - e2 * sBf * sBf);
    var Rf = a * (1 - e2) / Math.pow(1 - e2 * sBf * sBf, 1.5);
    var D = y / Nf, D2 = D * D, D3 = D2 * D, D4 = D2 * D2, D5 = D4 * D, D6 = D4 * D2;
    var B = Bf - (Nf * tBf / Rf) * (D2 / 2
      - (5 + 3 * Tf + 10 * Cf - 9 * Cf * Cf - 4 * ep2 - 15 * Tf * ep2) * D4 / 24
      + (61 + 90 * Tf + 298 * Cf + 45 * Tf * Tf - 252 * ep2 - 3 * Cf * Cf) * D6 / 720);
    var L = (1 / cBf) * (D
      - (1 + 2 * Tf + Cf) * D3 / 6
      + (5 + 28 * Tf + 24 * Tf * Tf + 6 * Cf + 8 * Tf * Cf) * D5 / 120);
    return { lng: l0 + L * R2D, lat: B * R2D, zone: zone, l0: l0, width: width || 3 };
  }
  // 解析 MobileMap 风格 XY 文本：自动识别带号前缀（X 整数位 8 位）、3/6 度带
  function parseXY(xText, yText, opts) {
    opts = opts || {};
    var X = parseFloat(String(xText).replace(/[,，\s]/g, '')), Y = parseFloat(String(yText).replace(/[,，\s]/g, ''));
    if (!isFinite(X) || !isFinite(Y)) return null;
    var o = { crs: opts.crs || 'CGCS2000' };
    var intDigits = Math.floor(Math.abs(X)).toString().length;
    if (opts.mode === 'l0') { o.l0 = Number(opts.l0); o.zone = 0; }
    else if (opts.mode === 'zone6') { o.width = 6; }
    else if (intDigits >= 8) { o.width = (opts.width === 6) ? 6 : 3; }
    else if (opts.mode === 'zone3') { o.width = 3; }
    var bl = xyToBL(X, Y, o);
    if (!isFinite(bl.lng) || !isFinite(bl.lat)) return null;
    return { lng: bl.lng, lat: bl.lat, zone: bl.zone, l0: bl.l0, width: bl.width, X: X, Y: Y };
  }

  global.Geo = {
    wgs84ToGcj02: wgs84ToGcj02, gcj02ToWgs84: gcj02ToWgs84,
    gcj02ToBd09: gcj02ToBd09, bd09ToGcj02: bd09ToGcj02,
    convert: convert, distance: distance, pathLength: pathLength,
    polygonArea: polygonArea, fmtDist: fmtDist, fmtArea: fmtArea,
    bearing: bearing, angleAt: angleAt, formatAngle: formatAngle, compassName: compassName,
    geodesicDistance: geodesicDistance, pathLengthGeo: pathLengthGeo,
    zoneInfo: zoneInfo, blToXY: blToXY, xyToBL: xyToBL, parseXY: parseXY,
    ELLIP: ELLIP
  };
})(typeof window !== 'undefined' ? window : globalThis);
