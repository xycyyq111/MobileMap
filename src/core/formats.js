/* formats.js —— GeoJSON / KML / CSV 解析与导出，挂载到 window.Formats */
(function (global) {
  'use strict';

  var NS = 'http://www.opengis.net/kml/2.2';

  function toGeoJSON(features) {
    return JSON.stringify({
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
      features: features
    }, null, 2);
  }

  // 逐要素样式：优先取 feature.style，其次兼容写在 properties 里的同名字段
  var STYLE_KEYS = ['fillColor', 'fillOpacity', 'color', 'weight', 'lineOpacity', 'opacity', 'dash'];
  function pickStyle(feature, props) {
    var out = {}, src = feature.style || {}, has = false;
    STYLE_KEYS.forEach(function (k) { if (src[k] != null) { out[k] = src[k]; has = true; } });
    if (!has) {
      STYLE_KEYS.forEach(function (k) { if (props[k] != null) { out[k] = props[k]; has = true; } });
    }
    return has ? out : null;
  }
  // 网格/分级着色数据常把数值字段直接挂在 properties 上，原样带走供属性表与标注使用
  function pickProps(props) {
    var skip = { name: 1, style: 1, fillColor: 1, fillOpacity: 1, color: 1, weight: 1, lineOpacity: 1, dash: 1 };
    var out = {}, n = 0;
    Object.keys(props).forEach(function (k) {
      if (skip[k]) return;
      var v = props[k];
      if (v == null || typeof v === 'object') return;
      out[k] = v; n++;
    });
    return n ? out : null;
  }

  function fromGeoJSON(text) {
    var obj = JSON.parse(text), out = [];
    var feats = obj.type === 'FeatureCollection' ? obj.features : (obj.type === 'Feature' ? [obj] : []);
    feats.forEach(function (f, i) {
      if (!f.geometry) return;
      var g = f.geometry, p = f.properties || {};
      var name = p.name || p['名称'] || p.Name || p.NAME || ('要素 ' + (i + 1));
      var style = pickStyle(f, p), props = pickProps(p);
      if (g.type === 'Point') out.push({ kind: 'marker', name: name, lng: g.coordinates[0], lat: g.coordinates[1], props: props, style: style });
      else if (g.type === 'LineString') out.push({ kind: 'line', name: name, points: g.coordinates.map(function (c) { return { lng: c[0], lat: c[1] }; }), props: props, style: style });
      else if (g.type === 'Polygon' && g.coordinates[0]) out.push({ kind: 'polygon', name: name,
        points: g.coordinates[0].slice(0, -1).map(function (c) { return { lng: c[0], lat: c[1] }; }), props: props, style: style });
    });
    return out;
  }

  function toKML(features) {
    function coord(p) { return p.lng.toFixed(7) + ',' + p.lat.toFixed(7) + ',0'; }
    var body = features.map(function (f) {
      var geom = '';
      if (f.geometry.type === 'Point') geom = '<Point><coordinates>' + coord({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }) + '</coordinates></Point>';
      else if (f.geometry.type === 'LineString') geom = '<LineString><coordinates>' + f.geometry.coordinates.map(coord).join(' ') + '</coordinates></LineString>';
      else if (f.geometry.type === 'Polygon') geom = '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + f.geometry.coordinates[0].map(coord).join(' ') + '</coordinates></LinearRing></outerBoundaryIs></Polygon>';
      return '<Placemark><name>' + esc((f.properties || {}).name || '') + '</name>' + geom + '</Placemark>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="' + NS + '"><Document>' + body + '</Document></kml>';
  }

  function fromKML(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var out = [], placemarks = doc.getElementsByTagName('Placemark');
    for (var i = 0; i < placemarks.length; i++) {
      var pm = placemarks[i];
      var nameEl = pm.getElementsByTagName('name')[0];
      var name = nameEl ? nameEl.textContent : ('要素 ' + (i + 1));
      var readPts = function (tag) {
        var el = pm.getElementsByTagName(tag)[0];
        if (!el) return null;
        var c = el.getElementsByTagName('coordinates')[0];
        if (!c) return null;
        return c.textContent.trim().split(/\s+/).map(function (s) {
          var a = s.split(','); return { lng: parseFloat(a[0]), lat: parseFloat(a[1]) };
        }).filter(function (p) { return isFinite(p.lng) && isFinite(p.lat); });
      };
      var pt = pm.getElementsByTagName('Point')[0];
      var line = readPts('LineString');
      var ring = readPts('LinearRing');
      if (pt) {
        var cc = pt.getElementsByTagName('coordinates')[0].textContent.trim().split(',');
        out.push({ kind: 'marker', name: name, lng: parseFloat(cc[0]), lat: parseFloat(cc[1]) });
      } else if (line) out.push({ kind: 'line', name: name, points: line });
      else if (ring) out.push({ kind: 'polygon', name: name, points: ring.slice(0, -1) });
    }
    return out;
  }

  function toCSV(features) {
    // 收集所有属性列（排除嵌套对象 bs），保证导入字段导出不丢失
    var baseCols = ['type', 'name', 'lng', 'lat', 'wkt'];
    var extraCols = [];
    features.forEach(function (f) {
      var p = f.properties || {};
      Object.keys(p).forEach(function (k) {
        if (baseCols.indexOf(k) < 0 && k !== 'bs' && p[k] != null && typeof p[k] !== 'object' && extraCols.indexOf(k) < 0) extraCols.push(k);
      });
    });
    var cols = baseCols.concat(extraCols);
    var rows = [cols];
    features.forEach(function (f) {
      var g = f.geometry, p = f.properties || {}, type = g.type, wkt = '', lng = '', lat = '';
      if (type === 'Point') {
        lng = g.coordinates[0]; lat = g.coordinates[1];
        wkt = 'POINT(' + lng + ' ' + lat + ')';
      } else if (type === 'LineString') {
        wkt = 'LINESTRING(' + g.coordinates.map(function (c) { return c[0] + ' ' + c[1]; }).join(',') + ')';
      } else if (type === 'Polygon') {
        wkt = 'POLYGON((' + g.coordinates[0].map(function (c) { return c[0] + ' ' + c[1]; }).join(',') + '))';
      }
      var base = { type: type, name: p.name || '', lng: lng, lat: lat, wkt: wkt };
      rows.push(cols.map(function (c) {
        var v = (c in base) ? base[c] : p[c];
        return v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : v);
      }));
    });
    return '\uFEFF' + rows.map(function (r) { return r.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
  }

  function fromCSV(text) {
    var lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
    var out = [];
    lines.forEach(function (line, idx) {
      if (idx === 0 && /name|名称|lng|经度|lat|纬度/i.test(line)) return;
      var cols = line.split(',').map(function (s) { return s.replace(/^"|"$/g, '').trim(); });
      var lng = parseFloat(cols[0]), lat = parseFloat(cols[1]);
      if (isFinite(lng) && isFinite(lat)) out.push({ kind: 'marker', name: cols[2] || ('点 ' + (idx + 1)), lng: lng, lat: lat });
    });
    return out;
  }

  function parse(text) {
    var t = text.trim();
    if (t.charAt(0) === '{') return fromGeoJSON(t);
    if (t.charAt(0) === '<') return fromKML(t);
    return fromCSV(text);
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  global.Formats = { toGeoJSON: toGeoJSON, toKML: toKML, toCSV: toCSV, parse: parse };
})(typeof window !== 'undefined' ? window : globalThis);
