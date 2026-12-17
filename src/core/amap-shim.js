/* amap-shim.js —— 把高德 JS API 2.0 包装成天地图 T.* 的形状
 *
 * 设计目标：上层 app.js 里所有 `new T.LngLat / new T.Marker / state.map.xxx`
 * 一行都不用改。切换到高德图源时，app.js 把 window.T 指向本模块 install() 的返回值；
 * 切回天地图时恢复原生 window.T。
 *
 * 坐标约定（重要）：
 *   - 图元数据（f.lng/f.lat）始终按 CGCS2000≈WGS84 保存，和天地图图源一致。
 *   - 传给高德 SDK 的经纬度先 WGS84→GCJ-02；从高德读回的经纬度先 GCJ-02→WGS84。
 *   这样两种图源下，用户看到的、测得的、导出的坐标口径完全一致，不会因为换底图整体偏移几百米。
 */
(function (global) {
  'use strict';

  var geo = global.Geo || {};

  function toAmap(lng, lat) { return geo.wgs84ToGcj02 ? geo.wgs84ToGcj02(lng, lat) : [lng, lat]; }
  function fromAmap(lng, lat) { return geo.gcj02ToWgs84 ? geo.gcj02ToWgs84(lng, lat) : [lng, lat]; }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }

  // 事件名对齐：天地图的 move 在高德叫 moving；resize 由外层 window 触发
  var EVT = { move: 'moving', mousemove: 'mousemove', click: 'click', dblclick: 'dblclick',
    moveend: 'moveend', zoomend: 'zoomend', dragend: 'dragend', rightclick: 'rightclick' };
  function evtName(n) { return EVT[n] || n; }

  function install(AMap) {
    if (!AMap) throw new Error('高德地图 SDK 未加载');

    // ---------- 基础值类型 ----------
    function LngLat(lng, lat) {
      if (lng instanceof LngLat) { lat = lng.getLat(); lng = lng.getLng(); }
      else if (lng && typeof lng === 'object' && 'lng' in lng) { lat = lng.lat; lng = lng.lng; }
      else if (Array.isArray(lng)) { lat = lng[1]; lng = lng[0]; }
      this._lng = num(lng); this._lat = num(lat);
      var g = toAmap(this._lng, this._lat);
      this._gLng = g[0]; this._gLat = g[1];
    }
    LngLat.prototype.getLng = function () { return this._lng; };
    LngLat.prototype.getLat = function () { return this._lat; };
    LngLat.prototype.getGCJ = function () { return [this._gLng, this._gLat]; };
    // 由高德坐标构造 WGS84 口径的 LngLat（注意不能写 new LngLat.apply，apply 会被当成构造器）
    function llFromAMap(aLng, aLat) {
      var w = fromAmap(aLng, aLat);
      return new LngLat(w[0], w[1]);
    }

    function Point(x, y) { this.x = num(x); this.y = num(y); }
    Point.prototype.getX = function () { return this.x; };
    Point.prototype.getY = function () { return this.y; };
    function Size(w, h) { this.width = num(w); this.height = num(h); }
    Size.prototype.getWidth = function () { return this.width; };
    Size.prototype.getHeight = function () { return this.height; };

    function LngLatBounds(sw, ne) {
      if (Array.isArray(sw)) { ne = sw[1]; sw = sw[0]; }
      this._sw = sw instanceof LngLat ? sw : new LngLat(sw);
      this._ne = ne instanceof LngLat ? ne : new LngLat(ne);
    }
    LngLatBounds.prototype.getSouthWest = function () { return this._sw; };
    LngLatBounds.prototype.getNorthEast = function () { return this._ne; };
    LngLatBounds.prototype.getCenter = function () {
      return new LngLat((this._sw.getLng() + this._ne.getLng()) / 2, (this._sw.getLat() + this._ne.getLat()) / 2);
    };
    LngLatBounds.prototype.contains = function (ll) {
      return ll.getLng() >= this._sw.getLng() && ll.getLng() <= this._ne.getLng() &&
        ll.getLat() >= this._sw.getLat() && ll.getLat() <= this._ne.getLat();
    };
    LngLatBounds.prototype.toAMap = function () {
      return new AMap.Bounds([this._sw._gLng, this._sw._gLat], [this._ne._gLng, this._ne._gLat]);
    };
    function boundsFromAMap(b) {
      if (!b) return null;
      var sw = b.getSouthWest(), ne = b.getNorthEast();
      return new LngLatBounds(
        llFromAMap(sw.getLng(), sw.getLat()),
        llFromAMap(ne.getLng(), ne.getLat())
      );
    }

    // ---------- 覆盖物 ----------
    function styleOf(opts) {
      opts = opts || {};
      return {
        strokeColor: opts.color || '#1a73e8',
        strokeWeight: num(opts.weight, 3),
        strokeOpacity: opts.opacity == null ? 1 : num(opts.opacity, 1),
        fillColor: opts.fillColor || opts.color || '#1a73e8',
        fillOpacity: opts.fillOpacity == null ? 0.2 : num(opts.fillOpacity, 0.2),
        strokeStyle: opts.dashStyle || 'solid'
      };
    }
    function pathOf(lnglats) {
      return (lnglats || []).map(function (p) { return [p._gLng, p._gLat]; });
    }

    function Icon(o) {
      o = o || {};
      var w = o.iconSize && o.iconSize.getX ? o.iconSize.getX() : (o.iconSize && o.iconSize.width) || 16;
      var h = o.iconSize && o.iconSize.getY ? o.iconSize.getY() : (o.iconSize && o.iconSize.height) || 16;
      var ax = o.iconAnchor && o.iconAnchor.getX ? o.iconAnchor.getX() : (o.iconAnchor && o.iconAnchor.x) || 8;
      var ay = o.iconAnchor && o.iconAnchor.getY ? o.iconAnchor.getY() : (o.iconAnchor && o.iconAnchor.y) || 8;
      this._amapIcon = new AMap.Icon({
        image: o.iconUrl, size: new AMap.Size(w, h), imageSize: new AMap.Size(w, h),
        imageOffset: new AMap.Size(-ax, -ay)
      });
    }

    function Marker(pos, opts) {
      opts = opts || {};
      this._amap = new AMap.Marker({
        position: [pos._gLng, pos._gLat], title: opts.title || '',
        icon: opts.icon && opts.icon._amapIcon ? opts.icon._amapIcon : undefined,
        offset: opts.offset instanceof Point ? new AMap.Pixel(opts.offset.x, opts.offset.y) : undefined,
        zIndex: opts.zIndex
      });
    }
    Marker.prototype.setPosition = function (p) { this._amap.setPosition([p._gLng, p._gLat]); };
    Marker.prototype.getPosition = function () {
      var p = this._amap.getPosition();
      return llFromAMap(p.getLng(), p.getLat());
    };
    Marker.prototype.setIcon = function (ic) { if (ic && ic._amapIcon) this._amap.setIcon(ic._amapIcon); };
    Marker.prototype.setTitle = function (t) { this._amap.setTitle(t); };
    Marker.prototype.on = function (e, fn) { this._amap.on(evtName(e), function (ev) {
      if (ev && ev.lnglat) ev.lnglat = llFromAMap(ev.lnglat.getLng(), ev.lnglat.getLat());
      fn(ev);
    }); };
    Marker.prototype.setExtData = function (d) { this._amap.setExtData(d); };
    Marker.prototype.getExtData = function () { return this._amap.getExtData(); };

    function Polyline(lnglats, opts) {
      this._amap = new AMap.Polyline(Object.assign({ path: pathOf(lnglats) }, styleOf(opts)));
    }
    Polyline.prototype.setLngLats = function (lnglats) { this._amap.setPath(pathOf(lnglats)); };
    Polyline.prototype.setPath = Polyline.prototype.setLngLats;
    Polyline.prototype.setOptions = function (o) { try { this._amap.setOptions(styleOf(o)); } catch (e) {} };
    Polyline.prototype.on = function (e, fn) { this._amap.on(evtName(e), fn); };

    function Polygon(lnglats, opts) {
      this._amap = new AMap.Polygon(Object.assign({ path: pathOf(lnglats) }, styleOf(opts)));
    }
    Polygon.prototype.setLngLats = function (lnglats) { this._amap.setPath(pathOf(lnglats)); };
    Polygon.prototype.setPath = Polygon.prototype.setLngLats;
    Polygon.prototype.setOptions = function (o) { try { this._amap.setOptions(styleOf(o)); } catch (e) {} };
    Polygon.prototype.on = function (e, fn) { this._amap.on(evtName(e), fn); };

    function Circle(center, radius, opts) {
      this._amap = new AMap.Circle(Object.assign({
        center: [center._gLng, center._gLat], radius: num(radius, 100)
      }, styleOf(opts)));
    }
    Circle.prototype.setCenter = function (c) { this._amap.setCenter([c._gLng, c._gLat]); };
    Circle.prototype.setRadius = function (r) { this._amap.setRadius(num(r, 100)); };

    function Label(o) {
      o = o || {};
      var pos = o.position instanceof LngLat ? o.position : new LngLat(o.position);
      var off = o.offset || {};
      this._amap = new AMap.Text({
        text: o.text || '', position: [pos._gLng, pos._gLat],
        offset: new AMap.Pixel(off.x || 0, off.y || 0),
        anchor: 'bottom-left',
        style: { color: '#1f2937', fontSize: '12px', backgroundColor: 'rgba(255,255,255,.8)', border: 'none', padding: '2px 4px' }
      });
    }
    Label.prototype.setStyle = function (s) { try { this._amap.setStyle(s || {}); } catch (e) {} };
    Label.prototype.setPosition = function (p) { this._amap.setPosition([p._gLng, p._gLat]); };
    Label.prototype.setText = function (t) { this._amap.setText(t); };

    // ---------- 底图图层（瓦片） ----------
    // 高德底图不走 T.TileLayer 的 WMTS URL，改用 AMap 内置图层。
    // 这里返回带 _isShimTile 标记的对象，由 ShimMap.addLayer/removeLayer 维护。
    function TileLayer(kind) {
      this._isShimTile = true;
      this._kind = kind;
      // detectRetina:false —— 高 DPI 屏上避免按 2 倍分辨率请求瓦片（数量翻倍、单张更大，明显拖慢）。
      // zooms 从 3 级起就允许出图，避免低层级时注记层「等缩放」才出现。
      // 注记层 zIndex 提到卫星之上，保证注记一到位就压在影像上面，不被影像盖住。
      var TILE_OPTS = { zooms: [3, 20], detectRetina: false, autoRefresh: true };
      if (kind === 'satellite') this._amapLayer = new AMap.TileLayer.Satellite(TILE_OPTS);
      else if (kind === 'roadnet') this._amapLayer = new AMap.TileLayer.RoadNet(Object.assign({ zIndex: 120 }, TILE_OPTS));
      else if (kind === 'none') this._amapLayer = null; // 注记层被关闭时占位
      else if (AMap.createDefaultLayer) this._amapLayer = AMap.createDefaultLayer(); // 标准矢量底图（2.0）
      else this._amapLayer = new AMap.TileLayer();      // 旧版兜底
    }
    function sourceLayers(src) {
      if (src === 'amap_img') return [new TileLayer('satellite'), new TileLayer('roadnet')];
      if (src === 'amap_ter') return [new TileLayer('satellite'), new TileLayer('roadnet')];
      return [new TileLayer('vector'), new TileLayer('none')];
    }

    // ---------- 地图 ----------
    function ShimMap(container, opts) {
      var self = this;
      opts = opts || {};
      var center = opts.center instanceof LngLat ? opts.center : new LngLat(115.853241, 28.685801);
      // 关键：不能「先 new AMap.Map({layers:[]})，事后再 setLayers / setZoom」。
      // 高德 SDK 在这种顺序下瓦片不会按当前视野加载，界面表现为切过去是空白/旧层级，
      // 用户手动缩小再放大才刷出来。构造时就把目标视角和底图图层一起交给 SDK。
      this._tileLayers = [];
      var initLayers = [];
      (opts.layers || []).forEach(function (l) {
        if (l && l._isShimTile) {
          self._tileLayers.push(l);
          if (l._amapLayer) initLayers.push(l._amapLayer);
        }
      });
      if (!initLayers.length && AMap.createDefaultLayer) initLayers.push(AMap.createDefaultLayer());
      if (!initLayers.length) initLayers.push(new AMap.TileLayer());
      // 记录构造时已生效的图层，后续 _syncLayers 才能判断「集合没变、不必重设」。
      this._activeLayers = initLayers.slice();
      this._amap = new AMap.Map(typeof container === 'string' ? container : container, {
        zoom: num(opts.zoom, 11), center: [center._gLng, center._gLat],
        layers: initLayers, resizeEnable: true, viewMode: '2D'
      });
      this._wrap = function (fn) { return function (e) {
        if (e && e.lnglat) e.lnglat = llFromAMap(e.lnglat.getLng(), e.lnglat.getLat());
        return fn.apply(self, arguments);
      }; };
    }
    ShimMap.prototype._syncLayers = function () {
      var arr = [];
      this._tileLayers.forEach(function (l) { if (l && l._amapLayer) arr.push(l._amapLayer); });
      if (!arr.length) arr.push(AMap.createDefaultLayer ? AMap.createDefaultLayer() : new AMap.TileLayer());
      // 图层集合没变就不重设。setLayers 会让高德把当前视野的瓦片整体重新请求一遍，
      // 注记层单张最慢，反复 setLayers 正是「注记要等很久」的放大器。
      var prev = this._activeLayers;
      var same = prev && prev.length === arr.length && arr.every(function (l, i) { return l === prev[i]; });
      if (same) return;
      this._activeLayers = arr.slice();
      try { this._amap.setLayers(arr); } catch (e) {}
      // 换层后补一次 resize（去抖）：连续显隐切换只重排一次，不改视野、不闪烁。
      var self = this;
      if (this._syncTimer) clearTimeout(this._syncTimer);
      this._syncTimer = setTimeout(function () {
        try { self._amap.resize && self._amap.resize(); } catch (e) {}
      }, 120);
    };
    ShimMap.prototype.addLayer = function (l) {
      if (l && l._isShimTile) {
        // 构造时已随 opts.layers 装好的图层不要重复 setLayers，否则又回到「空图层→后补」的老路。
        if (this._tileLayers.indexOf(l) < 0) { this._tileLayers.push(l); this._syncLayers(); }
      }
      else if (l && l._amap) { try { this._amap.add(l._amap); } catch (e) {} }
    };
    ShimMap.prototype.removeLayer = function (l) {
      if (l && l._isShimTile) {
        var i = this._tileLayers.indexOf(l);
        if (i >= 0) this._tileLayers.splice(i, 1);
        this._syncLayers();
      } else if (l && l._amap) { try { this._amap.remove(l._amap); } catch (e) {} }
    };
    ShimMap.prototype.addOverLay = function (o) { if (o && o._amap) { try { this._amap.add(o._amap); } catch (e) {} } };
    ShimMap.prototype.addOverlay = ShimMap.prototype.addOverLay;
    ShimMap.prototype.removeOverLay = function (o) { if (o && o._amap) { try { this._amap.remove(o._amap); } catch (e) {} } };
    ShimMap.prototype.removeOverlay = ShimMap.prototype.removeOverLay;
    ShimMap.prototype.addEventListener = function (n, fn) {
      if (n === 'resize') { this._resizeFn = this._resizeFn || []; this._resizeFn.push(fn); return; }
      this._amap.on(evtName(n), this._wrap(fn));
    };
    ShimMap.prototype.removeEventListener = function (n, fn) {
      if (n === 'resize') return;
      try { this._amap.off(evtName(n), fn); } catch (e) {}
    };
    ShimMap.prototype.centerAndZoom = function (ll, z) {
      this._amap.setZoom(num(z, 11));
      this._amap.setCenter([ll._gLng, ll._gLat]);
    };
    ShimMap.prototype.setCenter = function (ll) { this._amap.setCenter([ll._gLng, ll._gLat]); };
    ShimMap.prototype.getCenter = function () {
      var c = this._amap.getCenter();
      return llFromAMap(c.getLng(), c.getLat());
    };
    ShimMap.prototype.panTo = function (ll) { this._amap.panTo([ll._gLng, ll._gLat]); };
    ShimMap.prototype.setZoom = function (z) { this._amap.setZoom(num(z, 11)); };
    ShimMap.prototype.getZoom = function () { return this._amap.getZoom(); };
    ShimMap.prototype.setViewport = function (b) {
      if (!b) return;
      try { this._amap.setBounds(b.toAMap ? b.toAMap() : new AMap.Bounds([b._sw._gLng, b._sw._gLat], [b._ne._gLng, b._ne._gLat])); }
      catch (e) {}
    };
    ShimMap.prototype.getBounds = function () {
      try { return boundsFromAMap(this._amap.getBounds()); } catch (e) { return null; }
    };
    ShimMap.prototype.lngLatToContainerPoint = function (ll) {
      try {
        // 高德官方 API 要求传 AMap.LngLat 对象（部分版本也接受数组，统一传对象更稳）
        var gl = new AMap.LngLat(ll._gLng, ll._gLat);
        var p = this._amap.lngLatToContainer(gl);
        return new Point(p.getX(), p.getY());
      } catch (e) { return new Point(0, 0); }
    };
    ShimMap.prototype.containerPointToLngLat = function (p) {
      try {
        var x = p.getX ? p.getX() : p.x, y = p.getY ? p.getY() : p.y;
        var ll = this._amap.containerToLngLat(new AMap.Pixel(x, y));
        return llFromAMap(ll.getLng(), ll.getLat());
      } catch (e) { return new LngLat(0, 0); }
    };
    ShimMap.prototype.checkResize = function () { try { if (this._amap.resize) this._amap.resize(); } catch (e) {} };
    // 与天地图 T.Map 对齐的拖动开关。高德走 setStatus（2.0 的拖拽/双击缩放都是 map 状态项），
    // 缺了这两个方法，框选工具在高德底图上就锁不住拖动，切走时也没法保证恢复。
    ShimMap.prototype.disableDrag = function () { try { this._amap.setStatus({ dragEnable: false }); } catch (e) {} };
    ShimMap.prototype.enableDrag = function () { try { this._amap.setStatus({ dragEnable: true }); } catch (e) {} };
    ShimMap.prototype.disableDoubleClickZoom = function () { try { this._amap.setStatus({ doubleClickZoom: false }); } catch (e) {} };
    ShimMap.prototype.enableDoubleClickZoom = function () { try { this._amap.setStatus({ doubleClickZoom: true }); } catch (e) {} };
    ShimMap.prototype.destroy = function () { try { this._amap.destroy(); } catch (e) {} };

    var api = {
      __isAMapShim: true,
      Map: ShimMap, LngLat: LngLat, Point: Point, Size: Size,
      LngLatBounds: LngLatBounds, Icon: Icon,
      Marker: Marker, Polyline: Polyline, Polygon: Polygon, Circle: Circle, Label: Label,
      TileLayer: TileLayer,
      sourceLayers: sourceLayers,
      AMap: AMap
    };
    // app.js 的 sourceLayers() 通过 window.AMapShim.sourceLayers 取底图图层，
    // 而模块对象本身只暴露 install/toAmap/fromAmap。install 后把这些方法同步上去，
    // 否则切换高德时必然报「window.AMapShim.sourceLayers is not a function」并回退。
    if (global.AMapShim) {
      global.AMapShim.sourceLayers = sourceLayers;
      global.AMapShim.T = api;
    }
    return api;
  }

  global.AMapShim = { install: install, toAmap: toAmap, fromAmap: fromAmap };
})(window);
