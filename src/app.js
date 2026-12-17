/* app.js —— MobileMap 渲染进程主逻辑（移动地图工作台风格工作台） */
(function () {
  'use strict';

  var PLACEHOLDER = '请在天地图开放平台申请自己的密钥并替换此占位符';
  var AMAP_KEY_PLACEHOLDER = '请在高德开放平台申请自己的Key并替换此占位符';
  var AMAP_SEC_PLACEHOLDER = '请在高德开放平台获取安全密钥并替换此占位符';
  var START_VIEW = { lng: 115.853241, lat: 28.685801, zoom: 11 };
  var CRS_LIST = ['CGCS2000', 'GCJ-02', 'BD-09'];
  var FMT_LIST = [
    { id: 'deg', name: '度' }, { id: 'dm', name: '度分' }, { id: 'dms', name: '度分秒' }
  ];

  var DEFAULT_CONFIG = {
    tk: '',
    sources: { tianditu: { enabled: true, key: PLACEHOLDER, note: '浏览器端 Key', applyUrl: 'http://lbs.tianditu.gov.cn/' } },
    amap: { key: '', securityJsCode: '' },
    defaultSource: 'tianditu_img',
    theme: 'dark',
    markerIcon: 'classic',
    coordFormat: 'deg',
    lengthUnit: 'auto',
    areaUnit: 'auto',
    elevDatum: 'CGCS2000',
    workDir: '',
    proxy: '',
    offline: false,
    coordGrid: false,
    northArrow: true,
    favorites: '[]',
    statusVisible: true,
    statusItems: { scale: true, elev: true, coord: true, photo: true, crs: true, unit: true, privacy: true },
    style: {
      color: '#1a73e8', fillColor: '#1a73e8', fillOpacity: 0.18,
      weight: 3, fontColor: '#ffffff', fontSize: 13
    }
  };

  // 浏览器预览降级：Electron 外用 localStorage 模拟配置/文件接口
  if (!window.desktop) {
    window.desktop = {
      configRead: async function () { return JSON.parse(localStorage.getItem('gm_cfg') || 'null') || {}; },
      configWrite: async function (c) { localStorage.setItem('gm_cfg', JSON.stringify(c)); return { ok: true }; },
      fileSave: async function (o) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([o.content], { type: 'text/plain;charset=utf-8' }));
        a.download = o.defaultName || 'project.json'; a.click();
        return { ok: true };
      },
      fileSaveBinary: async function (o) {
        var a = document.createElement('a');
        a.href = o.dataUrl; a.download = o.defaultName || 'layer.png'; a.click();
        return { ok: true };
      },
      fileOpen: async function () { return { ok: false }; },
      searchPlace: async function (keyword) {
        try {
          var cfg = JSON.parse(localStorage.getItem('gm_cfg') || '{}');
          var tk = cfg.tk || (cfg.sources && cfg.sources.tianditu && cfg.sources.tianditu.key);
          if (isPlaceholderKeyLocal(tk)) return { ok: false, msg: '预览模式未配置密钥，请双击 start.bat 启动软件' };
          var postStr = JSON.stringify({ keyWord: keyword, level: 12, mapBound: '-180,-90,180,90', queryType: 1, start: 0, count: 8 });
          var url = 'https://api.tianditu.gov.cn/v2/search?postStr=' + encodeURIComponent(postStr) + '&type=query&tk=' + encodeURIComponent(tk);
          var r = await fetch(url); var data = await r.json();
          if (!data.status || data.status.infocode !== 1000) return { ok: false, msg: (data.status && data.status.cndesc) || '搜索异常' };
          var results = [];
          if (data.resultType === 3 && data.area && data.area.lonlat) {
            var ll = data.area.lonlat.split(',').map(Number);
            results.push({ name: data.area.name, lng: ll[0], lat: ll[1], level: Number(data.area.level) || 11, address: data.area.name });
          } else if (data.pois && data.pois.length) {
            data.pois.forEach(function (p) {
              if (!p.lonlat) return;
              var c = p.lonlat.split(',').map(Number);
              results.push({ name: p.name, lng: c[0], lat: c[1], level: 15, address: p.address || '' });
            });
          }
          return results.length ? { ok: true, results: results } : { ok: false, msg: '未找到结果' };
        } catch (e) { return { ok: false, msg: '搜索失败：' + e.message }; }
      },
      searchCategory: async function (opts) {
        try {
          var cfg = JSON.parse(localStorage.getItem('gm_cfg') || '{}');
          var tk = cfg.tk || (cfg.sources && cfg.sources.tianditu && cfg.sources.tianditu.key);
          if (!tk || tk.length < 16) return { ok: false, msg: '预览模式未配置密钥' };
          var post = opts.mapBound
            ? { keyWord: opts.keyWord, level: opts.level || 14, mapBound: opts.mapBound, queryType: 2, start: 0, count: 100 }
            : { queryType: 13, start: 0, count: 100, specify: opts.specify || '全国', dataTypes: opts.keyWord };
          var url = 'https://api.tianditu.gov.cn/v2/search?postStr=' + encodeURIComponent(JSON.stringify(post)) + '&type=query&tk=' + encodeURIComponent(tk);
          var r = await fetch(url), data = await r.json();
          var results = [];
          (data.pois || []).forEach(function (p) { if (p.lonlat) { var a = p.lonlat.split(',').map(Number); results.push({ name: p.name, lng: a[0], lat: a[1], address: p.address || '' }); } });
          return results.length ? { ok: true, results: results } : { ok: false, msg: '未找到结果' };
        } catch (e) { return { ok: false, msg: e.message }; }
      },
      searchRoute: async function () { return { ok: false, msg: '预览模式请在 start.bat 中使用路径规划' }; },
      searchTransit: async function () { return { ok: false, msg: '预览模式请在 start.bat 中使用公交查询' }; },
      windowCtrl: async function () { return { ok: false, msg: '预览模式不支持窗口控制' }; },
      exportMapImage: async function () { return { ok: false, msg: '预览模式暂不支持导出图片，请在软件中使用' }; },
      printApp: async function () { window.print(); return { ok: true }; },
      openExternal: async function (url) { window.open(url, '_blank'); return { ok: true }; }
    };
  }

  function isPlaceholderKeyLocal(k) {
    return !k || k.trim() === '' || k.indexOf('占位符') >= 0 || k.indexOf('apply') >= 0 || k.length < 16;
  }

  // 栅格导入图层统一挂到「我的栅格图层」下；这是虚拟根节点，不作为 customNode 保存。
  var RASTER_PARENT = '__raster_root__';

  var state = {
    config: null, map: null, tk: null, source: 'tianditu_img',
    tool: 'pan', drawing: false, drawPts: [], twoClickStage: 0, picked: null,
    // 框选 / 多边形选择的多选集合：state.layers.selected 仍为「主选中」（属性面板、定位用它），
    // multiSel 放其余被选中的图元 id，高亮与批量删除都按「主选中 + multiSel」处理。
    multiSel: [], selOverlays: [], shiftDown: false,
    // 栅格采样来源连线：sampleLinks 存非 Canvas 模式的 Polyline 叠加层，
    // _sampleLinks 存当前要画的连线数据（Canvas 模式按它重绘）。首启就要有初值，
    // 否则 renderProperty 在底图还没建时取 .length 会抛错、把整个启动流程打断。
    sampleLinks: [], _sampleLinks: null,
    features: [], seq: 0, fidSeq: 0,
    // 大数据量 Canvas 渲染：要素很多时不再逐条创建天地图原生叠层，改由一个 canvas 批量绘制
    canvasMode: false, canvas: null, canvasCtx: null, canvasDirty: false,
    BIG_DATA_THRESHOLD: 3000,
    undoStack: [], redoStack: [], clipboard: null, layerClipboard: null,
    crs: 'CGCS2000', coordFormat: 'deg', lastMouseLngLat: null,
    baseLayers: [], baseLayer: null, labelLayer: null,
    gridOverlays: [], gridOn: false, northOn: true,
    layers: {
      baseVisible: true, baseGroup: true, subImage: true, subLabels: true, subTilesOpen: true,
      rasterVisible: true, vectorVisible: true, vectorRoot: true,
      rasterRoot: true, rasterMigrated: false,
      groups: {}, selected: null, selectedNode: null, selectedLayerId: null,
      textCluster: true,
      // 扇区大小自适应：放大时把扇区半径限制在固定像素内，避免遮满屏幕（MobileMap 同类效果）
      sectorClamp: true,
      // 扇区尺寸档位：small / normal / large，乘在最大屏幕半径上（默认 normal）
      sectorSize: 'normal',
      // 同址多载波同心分层：同一站址同一方位角上的多个载波扇区，按载波顺序由外到内逐层缩进，
      // 避免颜色完全叠在一起（设置是全局的，对之后导入的基站图层同样生效）
      sectorStack: true,
      // 图例按频段全局隐藏：{'二载波60M': true}，同样作用于所有基站图层
      bandHidden: {},
      rootOrder: ['map', 'raster', 'bs', 'vector'],
      // 基站数据专属顶层容器：所有「导入基站 / 导入总表」生成的图层都挂在它下面
      bsRootId: null,
      viewClipMask: null,
      clipDrawing: false,
      // customNodes：真正的图层 / 分组容器，图元通过 f.layerId 归属
      customNodes: [], activeLayerId: null,
      searchOpts: { byName: true, byLayer: true, byType: true, inAttrs: false },
      pinned: true, floating: false
    },
    bsWizard: { table: null, mapping: null, fileName: '' },
    // 要素集合版本号：增删 / 撤销 / 导入 / 坐标变换后自增，用于失效"同址多载波分组"缓存
    _featVer: 0, _stkCache: null, _pickCycle: null,
    findMode: 'locate',
    swPickTarget: null,
    // 行政区划浏览状态：层级下钻路径、当前列表、选中项、已加载边界图层
    admin: { levels: [[], [], [], [], [], []], selected: null, boundaryLayerId: null, querySeq: 0, everPicked: false },
    favs: [],
    measure: {
      tool: 'ruler', pts: [], kind: '', result: null,
      distMode: 'sphere', angleFmt: 'deg', showLabel: true, lastText: '',
      rubber: null
    },
    coordPanel: { pickMode: false, lastPoint: null, marker: null },
    // 位置导入默认图标样式（经典红图钉）：即使用户未点「确定」也有图钉，不落到天地图默认黄点
    posSymbol: { shape: 'pin-red', color: '#ea4335', size: 30, opacity: 100, fill: true, rotation: 0, offsetX: 0, offsetY: 0 }
  };

  var SRC_META = {
    // 天地图与高德统一用「品牌前缀 - 内容」两段式命名，图层树里一眼能分清属于哪个引擎。
    // 第二个瓦片层是 cia/cta「注记」层：地名、POI、路名都由它绘制。
    // 以前卫星图、地形图这两行写成「路网」，用户以为关掉只丢路名，其实连地名 POI 一起关，
    // 那些地名还会和自己图层画的标注重名叠在一起 —— 统一按注记层命名，避免误判。
    tianditu_vec: { name: '天地图-电子地图', tiles: ['天地图-矢量底图', '天地图-地名注记'], icons: ['🗺️', '🏷️'] },
    tianditu_img: { name: '天地图-卫星地图', tiles: ['天地图-卫星影像', '天地图-地名注记'], icons: ['🛰️', '🏷️'] },
    tianditu_ter: { name: '天地图-地形图', tiles: ['天地图-地形底图', '天地图-地名注记'], icons: ['⛰️', '🏷️'] },
    amap_vec: { name: '高德-电子地图', tiles: ['高德-矢量底图', '高德-路网注记'], icons: ['🗺️', '🏷️'], engine: 'amap' },
    amap_img: { name: '高德-卫星地图', tiles: ['高德-卫星影像', '高德-路网注记'], icons: ['🛰️', '🏷️'], engine: 'amap' }
  };
  // 判断图源属于哪个引擎；高德图源走 amap-shim 兼容层，天地图走原生 T.*
  function sourceEngine(src) { return (SRC_META[src] || {}).engine === 'amap' ? 'amap' : 'tianditu'; }
  function isAMapSource(src) { return sourceEngine(src) === 'amap'; }
  var GROUP_NAMES = { marker: '点 / 标注图层', line: '线图层', polygon: '面图层', bssite: '基站站点', bssector: '基站扇区' };
  // 绘制工具默认宿主图层：挂在「我的矢量图层」根下，不用用户先手动建层。
  var DRAW_LAYER_NAME = '标注';
  var TOOL_TIPS = {
    pan: '拖动浏览地图；滚轮缩放。可用左侧工具栏标注、测距、测面、拾取坐标。',
    point: '在地图上单击放置一个点标注。',
    line: '依次点击添加折点，双击或点「完成」结束线标注。',
    rect: '点击确定矩形第一个角点，再点击第二个角点完成。',
    circle: '点击确定圆心，再点击圆周上一点完成。',
    polygon: '依次点击添加顶点，双击或点「完成」结束面标注。',
    arrow: '点击确定起点，再点击终点完成箭头。',
    ruler: '依次点击添加折点，双击或点「完成」结束测距；结果面板可切换单位、椭球距离、分段距离并保存/复制。',
    area: '依次点击添加顶点，双击或点「完成」结束测面；结果面板可切换面积单位并保存/复制。',
    bearing: '依次点击绘制折线，实时显示各段方位角（正北 0° 顺时针），双击结束并查看分段表。',
    angle: '依次点击至少 3 个点，以中间点为顶点计算夹角，双击结束并查看夹角列表。',
    coord: '点击地图读取当前坐标系经纬度，并可一键转为标注点。',
    select: '选择：单击图元选中，空白处单击取消选中；拖动地图仍可平移。',
    boxSelect: '框选：按住左键拖出矩形，松开即选中框内所有图元（按住 Shift 追加）。此工具下地图不可拖动，切回「平移」即可恢复。',
    polySelect: '多边形选择：逐点单击圈定范围，双击或按回车闭合，选中范围内所有图元（Shift 追加）。此工具下地图不可拖动，切回「平移」即可恢复。'
  };
  var TWO_CLICK_TOOLS = { rect: 1, circle: 1, arrow: 1 };
  var MULTI_DRAW_TOOLS = { line: 1, polygon: 1, ruler: 1, area: 1, bearing: 1, angle: 1 };
  var MEASURE_TOOLS = { ruler: 1, area: 1, bearing: 1, angle: 1 };
  // 这些工具成图时统一写入矢量根下的「标注」图层（含「标记」工具组里的箭头）。
  var DRAW_TOOLS = { point: 1, line: 1, rect: 1, circle: 1, polygon: 1, arrow: 1 };
  var MEASURE_NAMES = { ruler: '测量距离', area: '测量面积', bearing: '测量方位角', angle: '测量夹角' };

  var RT = window.AppRuntime || {};
  var $ = RT.$ || function (id) { return document.getElementById(id); };
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function escHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(s) { return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function setStatus(text, on) {
    $('statusText').textContent = text;
    $('statusDot').classList.toggle('on', !!on);
  }
  function hint(t) { var el = $('toolHint'); if (el) el.textContent = t; setStatus(t, true); }

  function mergeConfig(cfg) {
    var c = Object.assign({}, DEFAULT_CONFIG, cfg || {});
    // 默认使用 MobileMap 深色界面；旧配置里遗留的 light 若不是用户在设置中主动选择，自动迁移
    if (cfg && cfg.theme === 'light' && !cfg.themeChosen) c.theme = 'dark';
    c.sources = Object.assign({}, DEFAULT_CONFIG.sources, (cfg && cfg.sources) || {});
    c.sources.tianditu = Object.assign({}, DEFAULT_CONFIG.sources.tianditu, (cfg && cfg.sources && cfg.sources.tianditu) || {});
    c.amap = Object.assign({}, DEFAULT_CONFIG.amap, (cfg && cfg.amap) || {});
    c.statusItems = Object.assign({}, DEFAULT_CONFIG.statusItems, (cfg && cfg.statusItems) || {});
    c.style = Object.assign({}, DEFAULT_CONFIG.style, (cfg && cfg.style) || {});
    return c;
  }

  // ---------- 启动 ----------
  // 用主进程读取的真实版本号（package.json）覆盖标题栏写死的 v1.0，升级后自动同步
  async function applyAppVersion() {
    try {
      if (!window.desktop || !window.desktop.getVersion) return;
      var r = await window.desktop.getVersion();
      var v = r && r.version ? String(r.version) : '';
      if (!v) return;
      var el = $('appVersion');
      if (el) el.textContent = 'v' + v + ' · 本地版';
      document.title = 'MobileMap v' + v + ' · 移动地图工作台';
    } catch (e) { /* 版本读取失败时保留 HTML 里的兜底文字 */ }
  }

  async function boot() {
    try {
      applyAppVersion();
      var cfg = await window.desktop.configRead();
      state.config = mergeConfig(cfg);
      var stored = state.config.tk || (state.config.sources && state.config.sources.tianditu && state.config.sources.tianditu.key);
      state.tk = stored;
      state.source = state.config.defaultSource || 'tianditu_img';
      state.crs = CRS_LIST.indexOf(state.config.crs) >= 0 ? state.config.crs : 'CGCS2000';
      state.coordFormat = state.config.coordFormat || 'deg';
      state.gridOn = !!state.config.coordGrid;
      state.northOn = state.config.northArrow !== false;

      applyTheme(); applyCoordFormatLabels(); applyStatusVisibility(); applyUnitLabel();
      ensureDefaultLayer();
      bindUI(); bindLayerUI(); bindMeasureUI(); setFindMode('locate'); buildPinPickers();
      refreshFeatures(); renderLayerTree(); renderAnalysis(); renderProperty();
      // 双击文件 / 启动参数：底图未就绪时也要能加载图层，监听不能放在 initMap 里
      if (window.desktop && window.desktop.onOpenFilePing) {
        window.desktop.onOpenFilePing(function () { pullOpenFiles(); });
      }
      setTimeout(pullOpenFiles, 300);
      // 默认图源决定首次加载哪个引擎：高德图源只看高德 Key，天地图图源只看天地图 Key
      if (isAMapSource(state.source)) {
        var ak = state.config.amap || {}, akey = ak.key || '';
        if (!akey || akey.indexOf('占位符') >= 0) {
          $('placeholder').classList.remove('hidden');
          setStatus('等待配置高德密钥', false);
        } else loadAMap();
      } else if (isPlaceholderKeyLocal(state.tk)) {
        $('placeholder').classList.remove('hidden');
        setStatus('等待配置天地图密钥', false);
      } else {
        loadTMap(state.tk);
        // 天地图模式下顺手把高德 SDK 预热好（只加载脚本，不建图）。
        // 用户点「高德」时脚本已在本地、AMap 已初始化，省掉首次切换现下载 SDK 的 1~2 秒，
        // 注记瓦片才能立刻开始请求。
        setTimeout(preloadAMapSDK, 1500);
      }
    } catch (e) {
      setStatus('启动失败：' + e.message, false);
      console.error(e);
    }
    // 启动 3 秒后静默检查升级；未配置服务器地址或网络不通时不弹窗，不打扰正常使用
    setTimeout(function () { checkUpdate(false); }, 3000);
    // 后台预热基站 CGI 索引：栅格格子第一次被点选时不用临时扫全表（30 万扇区约 0.3 秒）
    setTimeout(function () { if (state.features.length > 3000) { try { cgiSectorMap(); } catch (e2) {} } }, 4500);
  }

  // 底图脚本只加载一次就永久失败会让程序一直空白；给两次自动重试，
  // 顺手加超时判定（脚本没报错但也没回调时，onerror 不会触发）。
  var _tdtTry = 0, _amapTry = 0;
  var NATIVE_T = null;         // 天地图原生 T.*（切到高德后 window.T 会被换成 shim，切回时要用它）
  var _tdtScriptLoaded = false;
  var _amapScriptLoaded = false;
  var _amapLoadedKey = '';     // 记录当前 SDK 是用哪个 Key 初始化的：Key 改了必须重新加载，否则新 Key 不生效

  function loadTMap(tk) {
    _tdtTry++;
    setStatus(_tdtTry > 1 ? ('正在重新加载底图…（第 ' + _tdtTry + ' 次）') : '正在加载天地图…', false);
    if (NATIVE_T && NATIVE_T.Map) { window.T = NATIVE_T; initMap(); return; }
    if (_tdtScriptLoaded && window.T && window.T.Map && !window.T.__isAMapShim) { NATIVE_T = window.T; initMap(); return; }
    var done = false;
    var s = document.createElement('script');
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      retryOrFail('天地图 API 响应超时，请检查网络');
    }, 12000);
    s.src = 'https://api.tianditu.gov.cn/api?v=4.0&tk=' + encodeURIComponent(tk) + '&_r=' + Date.now();
    s.onload = function () {
      if (done) return;
      done = true; clearTimeout(timer);
      if (window.T && window.T.Map) { NATIVE_T = window.T; _tdtScriptLoaded = true; initMap(); }
      else retryOrFail('天地图 API 未正确返回，请检查网络');
    };
    s.onerror = function () {
      if (done) return;
      done = true; clearTimeout(timer);
      retryOrFail('天地图 API 加载失败，请检查网络或密钥白名单配置');
    };
    document.head.appendChild(s);
  }
  function retryOrFail(msg) {
    if (_tdtTry < 3) {
      // 已经加载进来的图元不能因为底图抖动就消失：重试期间保留它们，并说明原因
      setStatus('底图加载失败（' + msg + '），3 秒后自动重试；已打开的图元数据不受影响', false);
      setTimeout(function () { if (isAMapSource(state.source)) loadAMap(); else loadTMap(state.tk); }, 3000);
      return;
    }
    fail(msg + '（已重试 ' + _tdtTry + ' 次）');
  }
  function fail(msg) {
    setStatus('加载失败：' + msg, false);
    $('placeholder').classList.remove('hidden');
    $('placeholder').querySelector('h2').textContent = '底图加载失败';
    $('placeholder').querySelector('p').textContent = msg + '。请点「设置」检查 Key 与白名单；本软件不内置密钥。';
  }

  // ---- 高德地图加载：脚本在线加载 + 安装兼容层 ----
  function amapKeys() {
    var a = (state.config && state.config.amap) || {};
    return { key: a.key || '', sec: a.securityJsCode || '' };
  }
  // 预热高德 SDK：只下载并初始化脚本，不建图、不影响当前天地图画面。
  // 配了 Key 才做；没 Key 或正用高德时直接跳过，因此不会产生失败重试和界面抖动。
  function preloadAMapSDK() {
    var k = amapKeys();
    if (!k.key || k.key.indexOf('占位符') >= 0) return;
    if (_amapScriptLoaded || window.__gmAMapWarming || isAMapSource(state.source)) return;
    window.__gmAMapWarming = true;
    // 安全密钥必须在脚本加载前设置（高德 2021-12 之后的 Key 强制要求）
    window._AMapSecurityConfig = { securityJsCode: k.sec };
    window.__gmAMapWarm = function () {
      window.__gmAMapWarming = false;
      if (window.AMap && window.AMap.Map) { _amapScriptLoaded = true; _amapLoadedKey = k.key; }   // 之后切高德可直接建图
    };
    var s = document.createElement('script');
    s.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(k.key) + '&callback=__gmAMapWarm';
    s.onerror = function () { window.__gmAMapWarming = false; };
    document.head.appendChild(s);
  }
  function loadAMap() {
    _amapTry++;
    var k = amapKeys();
    setStatus(_amapTry > 1 ? ('正在重新加载高德地图…（第 ' + _amapTry + ' 次）') : '正在加载高德地图…', false);
    if (_amapScriptLoaded && window.AMap && window.AMap.Map) { installAMapShim(); return; }
    // 安全密钥必须在脚本加载前设置（高德 2021-12 之后的 Key 强制要求）
    window._AMapSecurityConfig = { securityJsCode: k.sec };
    window.__gmAMapLoaded = function () {
      if (done) return;
      done = true; clearTimeout(timer);   // SDK 回调已到，撤销超时兜底，避免成功后又误触发重试
      if (window.AMap && window.AMap.Map) { _amapScriptLoaded = true; _amapLoadedKey = k.key; installAMapShim(); }
      else amapRetry('高德 API 未正确返回，请检查网络 / Key / 安全密钥');
    };
    var done = false;
    var s = document.createElement('script');
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      amapRetry('高德 API 响应超时，请检查网络 / Key / 域名白名单');
    }, 12000);
    // 脚本 <script> 下载成功(onload) ≠ SDK 初始化完成(callback)。
    // Key 无效 / 安全密钥错误 / 域名白名单拦截时，高德不会调用 callback，
    // 此时若直接清掉 timer 就会永久停在「正在加载」，界面失去响应。
    s.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(k.key) + '&callback=__gmAMapLoaded';
    s.onload = function () { /* 初始化只以 __gmAMapLoaded 回调为准，timer 继续兜底 */ };
    s.onerror = function () {
      if (done) return;
      done = true; clearTimeout(timer);
      amapRetry('高德 API 脚本加载失败，请检查网络');
    };
    document.head.appendChild(s);
  }
  function amapRetry(msg) {
    if (_amapTry < 3) {
      setStatus('高德底图加载失败（' + msg + '），3 秒后自动重试；已打开的图元数据不受影响', false);
      setTimeout(function () { loadAMap(); }, 3000);
      return;
    }
    // 高德彻底加载不出来时自动回退天地图，绝不留一个 map=null 的假死界面。
    setStatus('高德地图加载失败（' + msg + '），已自动切回天地图；图元数据不受影响', false);
    state.source = 'tianditu_img';
    state._engine = null;
    $('sourceSel').value = state.source;
    if (_tdtScriptLoaded && NATIVE_T) { window.T = NATIVE_T; initMap(); }
    else loadTMap(state.tk);
  }
  function installAMapShim() {
    if (!window.AMapShim) { amapRetry('高德兼容层脚本未加载（amap-shim.js）'); return; }
    // 预热可能已用旧 Key 初始化过 SDK；用户后来在设置里改了 Key 时，
    // 旧实例不会自动换 Key，必须先丢掉再按新 URL 重新加载一次。
    var ck = amapKeys();
    if (_amapLoadedKey && ck.key && _amapLoadedKey !== ck.key) {
      _amapScriptLoaded = false;
      _amapTry = 0;        // 换 Key 等同重新加载，重试计数清零，避免累积到 3 次直接回退天地图
      try { delete window.AMap; } catch (e) { window.AMap = undefined; }
      loadAMap();
      return;
    }
    try {
      window.T = window.AMapShim.install(window.AMap);
      initMap();
    } catch (e) {
      amapRetry('高德地图初始化失败：' + (e && e.message ? e.message : e));
    }
  }

  // 天地图 SDK 会按「DOM 节点实例」缓存内部拖拽/缩放事件；同一个节点反复 new T.Map()
  // 第二次起事件绑定失效（表现为切回天地图后鼠标拖不动）。高德→天地图往返切换时必须
  // 换一个全新的容器节点，才能拿到干净的地图实例。交替用 map / map2 两个 id。
  var _mapHostId = 'map';
  var _dragLocked = null;   // 底图拖动开关的上次状态：null=未知（刚建的地图）；true=已关；false=已开
  function currentMapHost() { return document.getElementById(_mapHostId) || document.getElementById('map'); }
  function freshMapHost() {
    var old = currentMapHost();
    if (!old) return null;
    var parent = old.parentNode;
    var fresh = document.createElement('div');
    _mapHostId = (_mapHostId === 'map') ? 'map2' : 'map';
    fresh.id = _mapHostId;
    fresh._gmHadMap = false;   // 新节点还没建过地图，不会再被 initMap 二次替换
    // 关键样式与旧节点保持一致（原 #map 只有 width/height:100%）
    fresh.style.cssText = old.style.cssText || '';
    try { parent.insertBefore(fresh, old); parent.removeChild(old); } catch (e) { return old; }
    // 大数据的 Canvas 叠层跟随新容器迁移，避免切换瞬间图元图层丢失；
    // 之后的 redrawAll/canvasRender 会用新地图实例重画内容。
    if (state.canvas) { try { fresh.appendChild(state.canvas); } catch (e) {} }
    // 框选橡皮框是挂在旧节点里的子元素，跟着作废，否则下次框选画在一个已脱离文档的节点上
    state._boxEl = null;
    return fresh;
  }

  function initMap() {
    $('placeholder').classList.add('hidden');
    // 天地图 SDK 会按 DOM 节点实例缓存拖拽/缩放事件，同一个节点上第二次 new T.Map()
    // 之后鼠标就再也拖不动（换密钥重建、失败重试都会走到这里）。只要这个节点
    // 已经建过地图，就先换一个干净节点，别让用户面对"地图拖不动"。
    var curHost = currentMapHost();
    if (curHost && curHost._gmHadMap) {
      // 旧实例连同旧节点一起作废：先销毁地图，避免两套拖拽事件挂在同一个窗口上打架
      try { if (state.map && state.map.destroy) state.map.destroy(); } catch (e) {}
      state.map = null;
      state._pinBound = false; state._mouseBound = false;
      try { freshMapHost(); } catch (e) {}
    }
    // 切引擎时要恢复的视野优先于默认视野；构造时直接传进去。
    var v = state._pendingView || START_VIEW;
    var lv = Number(v.level || v.zoom || START_VIEW.zoom);
    var ll = new T.LngLat(v.lng, v.lat);
    var mapOpts = { projection: 'EPSG:900913', zoom: lv, center: ll };
    // 高德：底图图层也必须在构造时给出。以前是先建空图层地图再 setLayers，
    // 高德 SDK 不会自动按当前视野刷瓦片，必须手动缩小再放大一次才显示。
    if (isAMapSource(state.source)) {
      state._initLayers = sourceLayers(state.source);
      mapOpts.layers = state._initLayers;
    }
    state.map = new T.Map(_mapHostId, mapOpts);
    var hostNow = currentMapHost(); if (hostNow) hostNow._gmHadMap = true;
    state.map.centerAndZoom(ll, lv);
    applySource(state.source);
    // 容器刚被替换过，下一帧补一次尺寸/瓦片刷新，兜住「新节点还没完成布局」的情况。
    if (isAMapSource(state.source)) {
      var am = state.map;
      setTimeout(function () { try { am.checkResize && am.checkResize(); } catch (e) {} }, 60);
    }
    state.map.addEventListener('click', onMapClick);
    // 新实例的拖动状态是未知的，重新按当前工具对一次账（框选/多边形仍会自动锁上）
    _dragLocked = null;
    installDragSelfHeal();
    applyMapDragLock(true);
    var engName = isAMapSource(state.source) ? '高德地图' : '天地图';
    setStatus(engName + '已就绪 · ' + SRC_META[state.source].name, true);
    bindLocatePin();   // 地图就绪后补绑平移/缩放同步事件
    redrawAll();
    // 双击文件先打开项目时，画布已建好但地图事件此前没绑上；这里补绑并立即重绘一次
    if (state.canvasMode && state.canvas) { bindCanvasMapEvents(); scheduleCanvasRender(); }
    applyLayerVisibility();
    renderLayerTree();
    bindMapMouse();
    initScaleSel(); updateScaleSel(); updateScaleBar();
    updateMapDecor();
    if (state.gridOn) redrawGrid();
    // 工程在底图之前就打开了：这时补上它的视角
    if (state._pendingView) {
      var pv = state._pendingView; state._pendingView = null;
      try { flyTo({ lng: pv.lng, lat: pv.lat, level: pv.level, name: pv.name }, false, { noPin: true }); } catch (e) {}
    }
    // 双击打开文件的监听在 boot() 里注册，不依赖底图是否加载成功
  }

  function sourceLayers(src) {
    // 高德：底图图层由兼容层提供（内置卫星/矢量/路网图层，不走 WMTS URL）
    if (isAMapSource(src)) {
      return window.AMapShim ? window.AMapShim.sourceLayers(src) : [];
    }
    var cfg = {
      tianditu_vec: [['vec_w', 'vector'], ['cva_w', 'label']],
      tianditu_img: [['img_w', 'image'], ['cia_w', 'label']],
      tianditu_ter: [['ter_w', 'terrain'], ['cta_w', 'label']]
    }[src] || [];
    return cfg.map(function (item) {
      var layerName = item[0].replace(/_w$/, '');
      var url = 'https://t0.tianditu.gov.cn/' + item[0] + '/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=' +
        layerName + '&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=' + encodeURIComponent(state.tk);
      return new T.TileLayer(url, { minZoom: 1, maxZoom: 18 });
    });
  }
  function applySource(src) {
    if (!state.map) {
      // 切换引擎失败后 map 可能悬空成 null：按目标引擎重新拉起，
      // 否则点任何图源都会被这里挡掉，界面看起来「彻底卡死」。
      state.source = src;
      $('sourceSel').value = src;
      if (isAMapSource(src)) { if (_amapScriptLoaded) installAMapShim(); else loadAMap(); }
      else if (_tdtScriptLoaded && NATIVE_T) { window.T = NATIVE_T; initMap(); }
      else loadTMap(state.tk);
      return;
    }
    // 跨引擎切换：需要先销毁旧地图实例，装好新引擎的 T.* 再重建，否则两套 SDK 混用会报错。
    if (state._engine && state._engine !== sourceEngine(src)) { switchEngine(src); return; }
    state._engine = sourceEngine(src);
    (state.baseLayers || []).forEach(function (l) { try { state.map.removeLayer(l); } catch (e) {} });
    // initMap 构造高德地图时已经把图层交给 SDK，这里直接复用同一批对象，
    // 避免再 addLayer → setLayers 一次把「构造即带层」变成「事后补层」。
    if (state._initLayers) { state.baseLayers = state._initLayers; state._initLayers = null; }
    else state.baseLayers = sourceLayers(src);
    state.baseLayer = state.baseLayers[0];
    state.labelLayer = state.baseLayers[1];
    state.source = src;
    $('sourceSel').value = src;
    applyLayerVisibility();
    setStatus('底图已切换：' + (SRC_META[src] || {}).name, true);
    if (state.gridOn) redrawGrid();
  }
  // 天地图 ↔ 高德 切换：保留视角与图元，销毁旧地图后按新引擎重建
  function switchEngine(src) {
    // 关键：先校验目标引擎密钥，通过后才允许销毁当前地图。
    // 否则「没 Key → 先毁地图 → 校验失败 return」会让 state.map 变成 null，
    // 之后再点回天地图也因为 !state.map 直接返回，界面彻底卡死。
    if (isAMapSource(src)) {
      var ck = amapKeys();
      if (!ck.key || ck.key.indexOf('占位符') >= 0) {
        $('sourceSel').value = state.source;   // 还原下拉框，避免显示与实际不符
        setStatus('尚未配置高德密钥：请在弹出的设置里填写高德 Key 与安全密钥', false);
        // 直接弹出设置面板并聚焦 Key 输入框，避免用户面对「选不中」却找不到原因
        try {
          openSettings('general');
          var akInput = $('amapKeyInput');
          if (akInput) setTimeout(function () { try { akInput.focus(); } catch (e) {} }, 60);
        } catch (e) {}
        return;
      }
    }
    var center = null, zoom = START_VIEW.zoom;
    try { var c = state.map.getCenter(); center = { lng: c.getLng(), lat: c.getLat() }; zoom = state.map.getZoom(); } catch (e) {}
    if (state.map && state.map.destroy) { try { state.map.destroy(); } catch (e) {} }
    state.map = null; state.baseLayers = []; state.baseLayer = null; state.labelLayer = null;
    state._pinBound = false; state._mouseBound = false; state._engine = null;
    if (state.canvas) { try { state.canvas.parentNode && state.canvas.parentNode.removeChild(state.canvas); } catch (e) {} }
    // 关键：既清瓦片残留，又绕开天地图「同节点重建后拖拽失效」的 SDK bug。
    // 换一个全新的容器节点（id 交替 map/map2），新引擎在干净节点上挂载，
    // 既不残留 tdt-pane / amap DOM，也保证天地图拖拽/缩放事件重新绑定正常。
    try { freshMapHost(); } catch (e) {}
    state.source = src;
    $('sourceSel').value = src;
    state._pendingView = center ? { lng: center.lng, lat: center.lat, level: zoom } : null;
    // 图元叠层全部失效，重建后由 redrawAll 重新绘制
    state.features.forEach(function (f) { f._ov = null; f._extra = []; });
    if (window.AMapShim && window.AMapShim.fromAmap && center) {
      // 视角坐标要按目标引擎口径还原（高德底图内部是 GCJ-02，兼容层已封装，这里传 WGS84 即可）
    }
    if (isAMapSource(src)) {
      // 密钥已在函数开头校验通过；此处直接加载，失败由 amapRetry 统一回退天地图
      if (_amapScriptLoaded) { installAMapShim(); } else loadAMap();
    } else {
      if (_tdtScriptLoaded && NATIVE_T) { window.T = NATIVE_T; initMap(); }
      else loadTMap(state.tk);
    }
  }

  function applyLayerVisibility() {
    if (!state.map) return;
    // 图例只展示「当前勾选可见」的图层，放在这里统一刷新，覆盖图层树勾选、
    // 右键显隐、属性表/属性面板显隐等所有入口，避免漏调用导致图例与地图不同步。
    renderBandLegend();
    var on = state.layers.baseVisible && state.layers.baseGroup;
    toggleMapLayer(state.baseLayer, on && state.layers.subImage);
    toggleMapLayer(state.labelLayer, on && state.layers.subLabels);
    if (state.canvasMode) {
      // 自定义符号图钉/定位图钉仍用原生图标渲染（画布里跳过），保持样子一致。
      // 从项目 / 图层文件恢复的图元 _ov 是运行时对象、不写入文件，重开后为空；
      // 必须先补一次 drawFeature 生成原生叠层，否则 addOverlays 无叠层可加，图标退化成默认样式。
      state.features.forEach(function (f) {
        if (!needsNativeOverlay(f)) return;
        if (!f._ov) drawFeature(f);
        if (featureVisible(f) && sectorBandShown(f)) addOverlays(f); else removeOverlays(f);
      });
      scheduleCanvasRender(); return;
    }
    state.features.forEach(function (f) {
      if (featureVisible(f) && sectorBandShown(f)) addOverlays(f); else removeOverlays(f);
    });
  }
  function toggleMapLayer(layer, visible) {
    if (!layer || !state.map) return;
    if (visible && !layer._added) { state.map.addLayer(layer); layer._added = true; }
    else if (!visible && layer._added) { state.map.removeLayer(layer); layer._added = false; }
  }

  // ---------- 事件绑定 ----------
  function bindUI() {
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="http"]');
      if (a) {
        e.preventDefault();
        // 打开失败要让用户看见原因（以前静默失败，表现为「蓝色链接点了没反应」）
        var href = a.href;
        try {
          Promise.resolve(window.desktop.openExternal(href)).then(function (r) {
            if (r && r.ok === false) setStatus('无法打开浏览器：' + (r.msg || '请手动访问 ' + href), false);
          }).catch(function (err) { setStatus('无法打开浏览器：' + ((err && err.message) || href), false); });
        } catch (err) {
          setStatus('无法打开浏览器，请手动访问 ' + href, false);
        }
      }
      var pinBtn = e.target.closest && e.target.closest('.pin-opt');
      if (pinBtn) { choosePinStyle(pinBtn.getAttribute('data-pin-style'), e); return; }
    });

    $('sourceSel').addEventListener('change', function (e) {
      state.config.defaultSource = e.target.value;
      window.desktop.configWrite(state.config);
      applySource(e.target.value); renderLayerTree();
    });
    $('btnSettings').addEventListener('click', function () { openSettings('general'); });
    $('btnOpenSettings').addEventListener('click', function () { openSettings('general'); });
    // 地图全屏：单独全屏地图工作区，按钮在进入全屏后变为「退出」
    var mfb = $('mapFullBtn');
    if (mfb) mfb.addEventListener('click', toggleMapFullscreen);
    if (document.addEventListener) document.addEventListener('fullscreenchange', onMapFullscreenChange);
    $('btnCancelSettings').addEventListener('click', function () { $('settingsModal').classList.add('hidden'); });
    $('btnApplySettings').addEventListener('click', function () { saveSettings(false); });
    $('btnSaveSettings').addEventListener('click', function () { saveSettings(true); });
    $('btnTestTk').addEventListener('click', testTk);
    // 密钥输入框回车＝直接测试，省得再去点按钮
    $('tkInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); testTk(); }
    });
    $('btnTkPortal').addEventListener('click', function (e) {
      e.preventDefault();
      if (window.desktop && window.desktop.openExternal) {
        window.desktop.openExternal('https://cloudcenter.tianditu.gov.cn/center/development/myApp');
      }
    });
    $$('.mtab').forEach(function (b) { b.addEventListener('click', function () { switchSettingsTab(b.getAttribute('data-stab')); }); });

    $('btnFinish').addEventListener('click', finishDraw);
    $('btnCancel').addEventListener('click', cancelDraw);
    $('btnAddPicked') && $('btnAddPicked').addEventListener('click', addPickedAsMarker);

    $('btnPickFile').addEventListener('click', pickFile);
    $('btnCancelImport').addEventListener('click', function () { $('importModal').classList.add('hidden'); });
    $('btnDoImport').addEventListener('click', doImport);

    // 基站导入向导
    $('bsPickFile').addEventListener('click', bsPickFile);
    $('bsExportTemplate').addEventListener('click', exportBSTemplate);
    $('bsParse').addEventListener('click', bsParseText);
    // 位置导入（名称 / 经度 / 纬度 三项模板）
    $('btnPosImport').addEventListener('click', openPosImport);
    $('posPickFile').addEventListener('click', posPickFile);
    $('posExportTemplate').addEventListener('click', exportPosTemplate);
    $('posSymbolBtn').addEventListener('click', function () { detachSymbolEditor(); openSymbolModal({ mode: 'position' }); });
    // 点击符号库图标：标记选中、同步该图标默认色、刷新右侧预览
    if ($('symbolGrid')) $('symbolGrid').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.bm-sym') : null;
      if (!b) return;
      var shape = b.getAttribute('data-symbol');
      if (!shape) return;
      lastSymbolShape = shape;
      markSymbolGrid(shape);
      var sh = symbolById(shape);
      if ($('symbolColor') && sh && sh.color) $('symbolColor').value = sh.color;
      renderSymbolPreview(currentSymbolDraft());
    });
    $('symbolCancel').addEventListener('click', function () { $('symbolModal').classList.add('hidden'); });
    $('symbolApply').addEventListener('click', function () { applySymbol(false); });
    $('symbolReset').addEventListener('click', function () {
      setSymbolDraft({ shape: 'pin-red', color: SYMBOL_DEFAULT_COLOR, size: 30, opacity: 100, fill: true, rotation: 0, offsetX: 0, offsetY: 0 });
    });
    $('symbolOk').addEventListener('click', confirmSymbol);
    $('symbolGroup').addEventListener('change', renderSymbolGrid);
    $('symbolSearch').addEventListener('input', renderSymbolGrid);
    $('symbolGridIconView').addEventListener('click', function () {
      $('symbolGridIconView').classList.add('on'); $('symbolListView').classList.remove('on');
      renderSymbolGrid();
    });
    $('symbolListView').addEventListener('click', function () {
      $('symbolListView').classList.add('on'); $('symbolGridIconView').classList.remove('on');
      renderSymbolGrid();
    });
    $('symbolEdit').addEventListener('click', function () {
      $('symbolAdvanced').classList.toggle('hidden');
      $('symbolEdit').textContent = $('symbolAdvanced').classList.contains('hidden') ? '编辑符号 ▾' : '收起编辑 ▴';
    });
    $('symbolPickColor').addEventListener('click', function () { $('symbolColor').click(); });
    ['symbolColor', 'symbolSize', 'symbolOpacity', 'symbolRotation', 'symbolOffsetX', 'symbolOffsetY'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        if (!$('symbolModal').classList.contains('hidden')) renderSymbolPreview(currentSymbolDraft());
      });
    });
    $('symbolFill').addEventListener('change', function () {
      if (!$('symbolModal').classList.contains('hidden')) renderSymbolPreview(currentSymbolDraft());
    });
    // 图元属性弹窗（MobileMap 六分页）
    if ($('fpClose')) $('fpClose').addEventListener('click', fpCancelModal);
    if ($('featurePropModal')) $('featurePropModal').addEventListener('click', function (e) { if (e.target === this) fpCancelModal(); });
    $$('#fpTabs .fp-tab').forEach(function (b) {
      b.addEventListener('click', function () { fpSwitchTab(b.getAttribute('data-fptab')); });
    });
    if ($('fpApply')) $('fpApply').addEventListener('click', function () { fpApply(false); });
    if ($('fpOk')) $('fpOk').addEventListener('click', function () { fpApply(true); });
    if ($('fpCancel')) $('fpCancel').addEventListener('click', fpCancelModal);
    if ($('fpInfoLocate')) $('fpInfoLocate').addEventListener('click', function () {
      var f = findFeature(fpFeatureId); if (f) locateFeatureVector(f);
    });
    ['fpLabelShow', 'fpLabelFont', 'fpLabelSize', 'fpLabelColor', 'fpLabelTemplate', 'fpLabelHalo',
      'fpLabelRotation', 'fpLabelOffsetX', 'fpLabelOffsetY', 'fpLabelWrap'].forEach(function (id) {
      var el = $(id); if (el) el.addEventListener('input', fpUpdateLabelPreview);
    });
    $$('.fp-align-btns button').forEach(function (b) {
      b.addEventListener('click', function () {
        fpLabelAlign = b.getAttribute('data-fpalign');
        $$('.fp-align-btns button').forEach(function (x) { x.classList.toggle('on', x === b); });
        fpUpdateLabelPreview();
      });
    });
    if ($('fpLabelFontStyle')) $('fpLabelFontStyle').addEventListener('click', fpFontStyleDialog);
    if ($('fpDataExport')) $('fpDataExport').addEventListener('click', fpDataExport);
    if ($('fpDataCopy')) $('fpDataCopy').addEventListener('click', fpDataCopy);
    if ($('fpAttrOpen')) $('fpAttrOpen').addEventListener('click', function () { openAttrTable((findFeature(fpFeatureId) || {}).layerId); });
    if ($('fpAttachList')) $('fpAttachList').addEventListener('click', function (e) {
      var it = e.target && e.target.closest ? e.target.closest('.fp-attach-item') : null;
      if (!it) return;
      fpAttachIndex = Number(it.getAttribute('data-fp-attach'));
      fpRenderAttach();
    });
    if ($('fpAttachPrev')) $('fpAttachPrev').addEventListener('click', function () {
      if (!fpAttachItems.length) return;
      fpAttachIndex = (fpAttachIndex - 1 + fpAttachItems.length) % fpAttachItems.length; fpRenderAttach();
    });
    if ($('fpAttachNext')) $('fpAttachNext').addEventListener('click', function () {
      if (!fpAttachItems.length) return;
      fpAttachIndex = (fpAttachIndex + 1) % fpAttachItems.length; fpRenderAttach();
    });
    if ($('fpAttachAdd')) $('fpAttachAdd').addEventListener('click', fpAttachAdd);
    if ($('fpAttachMore')) $('fpAttachMore').addEventListener('click', function (e) {
      e.stopPropagation(); $('fpAttachMenu').classList.toggle('hidden');
    });
    $$('#fpAttachMenu .ctx-item').forEach(function (it) {
      it.addEventListener('click', function () {
        fpAttachAction(it.getAttribute('data-fpatt'));
        $('fpAttachMenu').classList.add('hidden');
      });
    });
    document.addEventListener('click', function (e) {
      var m = $('fpAttachMenu'); if (m && !e.target.closest('.fp-more-wrap')) m.classList.add('hidden');
    });
    $('posCancel').addEventListener('click', function () { $('posImportModal').classList.add('hidden'); });
    $('posConfirm').addEventListener('click', posConfirm);
    if ($('posText')) $('posText').addEventListener('input', function () {
      var v = $('posText').value || '';
      if (!v.trim()) { setPosWarn(''); return; }
      var p = posParseMatrix(posMatrixFromText(v));
      if (p.points.length) setPosWarn('已识别 ' + p.points.length + ' 个位置' + (p.skipped ? '（跳过 ' + p.skipped + ' 行无效数据）' : '') + '，点击「导入并打点」生成', true);
      else setPosWarn('尚未识别到有效位置：请确认每行含「名称,经度,纬度」，或用「经度,纬度」两列', false);
    });
    updatePosSymbolButton();
    $('bsCancel').addEventListener('click', function () { $('bsModal').classList.add('hidden'); });
    // 南昌基站总表导入（自选文件）
    $('ncQuickCancel').addEventListener('click', function () { $('ncQuickModal').classList.add('hidden'); });
    $('ncQuickLoad').addEventListener('click', loadNcFiles);
    $$('#ncQuickModal .nc-pick').forEach(function (b) {
      b.addEventListener('click', function () { pickNcFile(b.getAttribute('data-nc-pick')); });
    });
    // 导入栅格（5G / 4G 弱覆盖 50m 网格表）
    $('gridImportCancel').addEventListener('click', function () { $('gridImportModal').classList.add('hidden'); });
    $('gridImportLoad').addEventListener('click', runGridImport);
    $$('#gridImportModal [data-grid-pick]').forEach(function (b) {
      b.addEventListener('click', function () { pickGridFile(b.getAttribute('data-grid-pick')); });
    });
    $('bsDoImport').addEventListener('click', function () {
      // 大数据导入前先给出即时反馈，让浏览器绘制“导入中…”这一帧，避免用户误以为没反应
      var btn = $('bsDoImport');
      var original = btn.textContent;
      btn.textContent = '导入中…'; btn.disabled = true;
      setBswWarn('正在导入，请稍候…', true);
      setTimeout(function () {
        try { doBSImport(); }
        finally { btn.textContent = original; btn.disabled = false; }
      }, 30);
    });
    $('blClose').addEventListener('click', function () { $('bandLegend').classList.add('hidden'); });
    // 图例条目 = 频段开关（作用于全部基站图层，含后导入的）；「全部」一键恢复
    var blItemsEl = $('blItems');
    if (blItemsEl) blItemsEl.addEventListener('click', function (e) {
      var it = e.target.closest ? e.target.closest('.bl-item') : null;
      if (it) toggleBandHidden(it.getAttribute('data-band'));
    });
    var blResetEl = $('blReset');
    if (blResetEl) blResetEl.addEventListener('click', resetBandHidden);
    // 属性面板里的「同址同方位载波」列表：点哪个就选中哪个
    var propStackEl = $('propStack');
    if (propStackEl) propStackEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.stk-chip') : null;
      if (!b) return;
      var f2 = findFeature(b.getAttribute('data-fid'));
      if (f2) selectFeatureFromMap(f2);
    });
    // 属性面板里的「栅格采样来源」：点行定位来源小区，点按钮展开 / 收起
    var propSrcEl = $('propGridSrc');
    if (propSrcEl) propSrcEl.addEventListener('click', function (e) {
      var t = e.target;
      var more = t.closest ? t.closest('[data-srcmore]') : null;
      if (more) {
        state._sampleExpanded = !state._sampleExpanded;
        // 表格可能是在「点开来源扇区」之后展开的，这时当前选中已不是栅格，
        // 用记下的栅格 id 重新渲染来源表，连线与展开状态都跟着走。
        var gf = state._sampleFid ? findFeature(state._sampleFid) : null;
        if (gf) renderSamplePanel(gf); else renderProperty();
        return;
      }
      var tr = t.closest ? t.closest('[data-srcfid]') : null;
      if (!tr) return;
      var f2 = findFeature(tr.getAttribute('data-srcfid'));
      if (f2) selectFeatureFromMap(f2);
    });
    ['bsSrcCrs', 'bsBeam', 'bsRadius', 'bsColorMode', 'bsMakeSector', 'bsAddStation'].forEach(function (id) {
      var el = $(id); if (el) el.addEventListener('change', refreshBSPreview);
    });

    $('btnCancelLocate').addEventListener('click', function () { $('locateModal').classList.add('hidden'); });
    $('btnDoLocate').addEventListener('click', doLocate);
    bindLocatePin();

    $('winMin').addEventListener('click', function () { window.desktop.windowCtrl('minimize'); });
    $('winMax').addEventListener('click', function () { window.desktop.windowCtrl('maximize'); });
    $('winClose').addEventListener('click', function () { window.desktop.windowCtrl('close'); });

    // 顶部双行工具栏：data-tool 直接绑定；data-cmd 由 bindMenuBar 的全局委托统一处理
    $$('.ttool[data-tool]').forEach(function (b) { b.addEventListener('click', function () { pickTool(b.getAttribute('data-tool')); }); });
    // 顶部搜索框与标题栏搜索框联动
    bindFindUI();
    // 行政区划弹窗（MobileMap 六级级联）
    bindAdminUI();
    // 任务列表
    $('tpClose').addEventListener('click', function () { $('taskPanel').classList.add('hidden'); });

    // 左侧面板 Tab
    $$('#leftTabs .dtab').forEach(function (b) {
      b.addEventListener('click', function () { openLeftTab(b.getAttribute('data-ltab')); });
    });
    $$('#rightTabs .dtab').forEach(function (b) {
      b.addEventListener('click', function () { openRightTab(b.getAttribute('data-rpane')); });
    });

    // 图层面板
    $('btnLayerSearch').addEventListener('click', function () {
      var w = $('lpSearchWrap'); w.classList.toggle('hidden');
      if (!w.classList.contains('hidden')) $('layerSearch').focus();
      else { $('layerSearch').value = ''; renderLayerTree(); }
    });
    $('layerSearch').addEventListener('input', RT.debounce ? RT.debounce(renderLayerTree, 160) : renderLayerTree);
    $('btnLayerRefresh').addEventListener('click', function () { renderLayerTree(); renderAnalysis(); setStatus('图层已刷新', true); });
    $('btnLayerOpen').addEventListener('click', function () {
      $('leftDock').classList.remove('collapsed'); $('btnLayerOpen').classList.add('hidden');
    });
    initLeftResizer();
    applyTreeWrapName();
    $('layerTree').addEventListener('click', onLayerTreeClick);
    $('layerTree').addEventListener('change', onLayerTreeChange);
    $('layerTree').addEventListener('contextmenu', onLayerTreeContextMenu);
    $('layerCtxMenu').addEventListener('click', onCtxMenuClick);
    $('vectorRootCtxMenu').addEventListener('click', onCtxMenuClick);
    $('featureCtxMenu').addEventListener('click', onCtxMenuClick);
    $('layerCtxMenu').addEventListener('mouseover', onCtxMenuOver);
    $('featureCtxMenu').addEventListener('mouseover', onCtxMenuOver);
    $('ctxSubMenu').addEventListener('click', onSubMenuClick);
    $('ctxDlgOk').addEventListener('click', onCtxDialogOk);
    $('ctxDlgCancel').addEventListener('click', closeCtxDialog);
    $('ctxDialog').addEventListener('click', function (e) { if (e.target === $('ctxDialog')) closeCtxDialog(); });
    $('ctxDlgBody').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.target.tagName || '').toLowerCase() !== 'textarea') { e.preventDefault(); onCtxDialogOk(); }
    });
    // 任何新的右键（含地图空白处）都先收起此前打开的右键菜单，避免多个菜单叠加
    document.addEventListener('contextmenu', function () { hideCtxMenu(); }, true);
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.ctx-menu') && !e.target.closest('.fp-more-wrap')) hideCtxMenu();
    });

    // 图元属性编辑
    var propBindings = [
      ['propName', 'name', 'change'], ['propText', 'text', 'change'],
      ['propColor', 'color', 'change'], ['propFillColor', 'fillColor', 'change'],
      ['propWeight', 'weight', 'change'], ['propFontSize', 'fontSize', 'change'],
      ['propOpacity', 'fillOpacity', 'input']
    ];
    propBindings.forEach(function (b) {
      var el = $(b[0]);
      if (!el) return;
      el.addEventListener(b[2], function () {
        var f = findFeature(state.layers.selected); if (!f) return;
        f.style = f.style || {};
        if (b[1] === 'fillOpacity') f.style.fillOpacity = Number(el.value) / 100;
        else if (b[1] === 'weight' || b[1] === 'fontSize') f.style[b[1]] = Number(el.value);
        else f.style[b[1]] = el.value;
        if (b[1] === 'name') { refreshFeatures(); renderLayerTree(); renderProperty(); }
        redrawFeature(f); applyLayerVisibility();
      });
    });
    $('propVisible').addEventListener('change', function (e) {
      var f = findFeature(state.layers.selected); if (!f) return;
      f.visible = e.target.checked; applyLayerVisibility(); renderLayerTree(); renderProperty();
    });
    var cgiCopy = $('propCgi');
    if (cgiCopy) cgiCopy.addEventListener('click', async function () {
      var v = cgiCopy.getAttribute('data-cgi') || '';
      if (!v) return;
      try { await navigator.clipboard.writeText(v); setStatus('已复制 CGI：' + v, true); }
      catch (e) {
        var ta = document.createElement('textarea'); ta.value = v; document.body.appendChild(ta);
        ta.select(); try { document.execCommand('copy'); setStatus('已复制 CGI：' + v, true); }
        catch (e2) { setStatus('复制失败，请手动选中：' + v, false); }
        document.body.removeChild(ta);
      }
    });
    // 名称 / 全部属性 / 基站属性行：点击即复制
    var nameCopy = $('propNameText');
    if (nameCopy) nameCopy.addEventListener('click', function () {
      var f = findFeature(state.layers.selected); if (!f) return;
      copyPlainText(f.name || '', '已复制名称：' + (f.name || ''));
      flashCopied(nameCopy);
    });
    var copyAllBtn = $('btnCopyProp');
    if (copyAllBtn) copyAllBtn.addEventListener('click', function () {
      var f = findFeature(state.layers.selected); if (!f) return;
      copyPlainText(propTextBlock(f), '已复制该图元的全部属性');
      flashCopied(copyAllBtn);
    });
    var bsBoxEl = $('propBs');
    if (bsBoxEl) bsBoxEl.addEventListener('click', function (e) {
      var row = e.target && e.target.closest ? e.target.closest('.prop-bs-row') : null;
      if (!row) return;
      var k = row.querySelector('.prop-bs-key'), v = row.querySelector('.prop-bs-val');
      var val = v ? v.textContent.trim() : '';
      if (!val) return;
      copyPlainText(val, '已复制 ' + ((k && k.textContent.trim()) || '属性') + '：' + val);
      flashCopied(row);
    });
    var copyBsBtn = $('btnCopyBs');
    if (copyBsBtn) copyBsBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var rows = $('propBs') ? $('propBs').querySelectorAll('.prop-bs-row') : [];
      var lines = Array.prototype.map.call(rows, function (r) {
        var k = r.querySelector('.prop-bs-key'), v = r.querySelector('.prop-bs-val');
        return (k ? k.textContent.trim() : '') + '\t' + (v ? v.textContent.trim() : '');
      });
      if (!lines.length) { setStatus('当前图元没有基站属性可复制', false); return; }
      copyPlainText(lines.join('\n'), '已复制 ' + lines.length + ' 行基站属性（可直接粘贴到 Excel）');
      flashCopied(copyBsBtn);
    });
    $('btnPropLocate').addEventListener('click', function () {
      // 与图层树双击图元一致：定位到该点，并放大到能看清扇区的级别（不低于 17 级）
      var fid = state.layers.selected;
      if (!fid) return;
      var cur = state.map && state.map.getZoom ? Number(state.map.getZoom()) : 15;
      if (!(cur >= 1 && cur <= 18)) cur = 15;
      focusFeature(fid, { zoom: Math.max(cur, 17) });
    });
    $('btnPropDelete').addEventListener('click', function () {
      var idx = featureIndex(state.layers.selected); if (idx >= 0) removeFeature(idx);
    });
    $('btnCloseInfo').addEventListener('click', function () { $('infoModal').classList.add('hidden'); });

    // 状态栏
    $('stCrs').addEventListener('click', cycleCrs);
    $('stFmt').addEventListener('click', cycleCoordFormat);
    $('scaleSel').addEventListener('change', function (e) { if (state.map) { state.map.setZoom(Number(e.target.value)); setStatus('比例尺已调整', true); } });

    bindMenuBar();
    bindSelectionPanel();
    updateUndoRedoUI();
    document.addEventListener('keydown', onGlobalKey);
    // 记录 Shift 是否按住：多边形选择结束时要按它决定「替换选择」还是「追加选择」
    document.addEventListener('keydown', function (e) { if (e.key === 'Shift') state.shiftDown = true; });
    document.addEventListener('keyup', function (e) { if (e.key === 'Shift') state.shiftDown = false; });
    window.addEventListener('blur', function () { state.shiftDown = false; });
  }

  function bindMenuBar() {
    var menus = $$('.menubar .menu');
    menus.forEach(function (m) {
      var span = m.querySelector(':scope > span');
      span.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = !m.classList.contains('open');
        menus.forEach(function (x) { x.classList.remove('open'); });
        if (willOpen) m.classList.add('open');
      });
    });
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cmd]');
      // 点了菜单项后立刻收起下拉菜单，避免弹框期间菜单一直挂着
      if (btn || !e.target.closest('.menubar')) menus.forEach(function (x) { x.classList.remove('open'); });
      if (btn && !btn.disabled) runCmd(btn.getAttribute('data-cmd'));
    });
  }

  // ---------- 图层树 / 图层容器（对齐常用地图交互 图层管理） ----------
  var LAYER_PALETTE = ['#1a73e8', '#e8710a', '#12b76a', '#9b51e0', '#e5484d', '#00a3b4', '#c9a227', '#7a8b99'];

  // 图层级标注默认值：图层属性「标注」页写进 cn.label，图元自己的 labelStyle 优先覆盖。
  function defaultLayerLabel() {
    return {
      // 文字显示默认白色：白字在浅色底图上的可见性由 layerLabelStyle() 的自动描边保证，
      // 深色卫星底图下也天然清晰。用户可在图元/图层标注页改成任意颜色。
      color: '#ffffff',
      font: 'Microsoft YaHei UI', size: 12, template: '', halo: false,
      rotation: 0, offsetX: 6, offsetY: -16, align: 'c', autoWrap: false,
      leader: false, flags: { bold: false, italic: false, underline: false }
    };
  }
  function ensureDefaultLayer() {
    var L = state.layers;
    if (!Array.isArray(L.customNodes)) L.customNodes = [];
    L.customNodes.forEach(function (c) {
      if (!c.id) c.id = 'c' + (++state.fidSeq);
      var idMatch = /^c(\d+)$/.exec(String(c.id || ''));
      if (idMatch) state.fidSeq = Math.max(state.fidSeq, Number(idMatch[1]));
      if (c.visible == null) c.visible = true;
      if (c.open == null) c.open = true;
      if (c.opacity == null) c.opacity = 100;
      if (!c.style) c.style = {};
      if (!c.createdAt) c.createdAt = Date.now();
      if (c.type !== 'group' && c.type !== 'layer') c.type = 'layer';
      // 图层属性的扩展字段（对照 MobileMap 信息 / 标注 / 样式三页）：
      // 旧项目没有这些字段时就地补默认值，避免打开属性对话框时取到 undefined。
      if (!c.label || typeof c.label !== 'object') c.label = defaultLayerLabel();
      else {
        var dl = defaultLayerLabel();
        Object.keys(dl).forEach(function (k) { if (c.label[k] == null) c.label[k] = dl[k]; });
        if (!c.label.flags) c.label.flags = dl.flags;
      }
      if (!c.scaleMode) c.scaleMode = 'auto';
      if (c.minScale == null) c.minScale = 0;
      if (c.maxScale == null) c.maxScale = 0;
      if (!c.encoding) c.encoding = 'UTF-8';
      if (!c.renderMode) c.renderMode = 'feature';
      if (!c.blendMode) c.blendMode = 'normal';
    });
    if (!L.customNodes.length) {
      var id = 'c' + (++state.fidSeq);
      L.customNodes.push({
        id: id, type: 'layer', name: DRAW_LAYER_NAME, visible: true, open: true, autoDefault: true,
        parentId: null, opacity: 100, style: {}, colorBy: 'single',
        showText: false, labelField: 'name', expr: '', fontColor: '#ffffff',
        fontSize: 12, filter: '', createdAt: Date.now()
      });
      L.activeLayerId = id;
    }
    if (!findLayerNode(L.activeLayerId)) {
      var first = L.customNodes.filter(function (c) { return c.type === 'layer' && !isSysLayer(c); })[0];
      L.activeLayerId = first ? first.id : null;
    }
    ensureBsRootLayer();
    // 兼容旧项目：以前栅格导入建在矢量根下，自动迁到栅格根下
    if (!L.rasterMigrated) {
      L.customNodes.forEach(function (c) {
        if (!c || c.parentId || c.type !== 'layer' || isSysLayer(c) || c.bsRoot) return;
        if (c.rasterLayer || /栅格/.test(c.name || '')) {
          c.parentId = RASTER_PARENT;
          c.rasterLayer = true;
        }
      });
      L.rasterMigrated = true;
    }
  }
  // 基站专属根节点：位于「栅格图层」与「矢量图层」之间，所有基站导入图层都归属其下。
  // 用 bsRoot 标记而非 sys，保证它能正常出现在图层树里、并随项目一起保存。
  function ensureBsRootLayer() {
    var L = state.layers;
    if (!Array.isArray(L.customNodes)) L.customNodes = [];
    var cn = L.bsRootId ? findLayerNode(L.bsRootId) : null;
    if (!cn) cn = L.customNodes.filter(function (c) { return c && c.bsRoot; })[0] || null;
    if (cn) {
      // 强制使用固定名称：旧项目里被误当作基站容器的默认图层（如「新建图层」）要纠正回来
      cn.name = '我的基站图层';
      cn.bsRoot = true; cn.type = 'group'; cn.parentId = null;
      if (cn.visible == null) cn.visible = true;
      if (cn.open == null) cn.open = true;
      L.bsRootId = cn.id;
    } else {
      cn = {
        id: 'c' + (++state.fidSeq), type: 'group', name: '我的基站图层', bsRoot: true,
        visible: true, open: true, parentId: null, opacity: 100, style: {}, colorBy: 'single',
        showText: false, labelField: 'name', expr: '', fontColor: '#ffffff', fontSize: 12,
        filter: '', createdAt: Date.now()
      };
      L.customNodes.push(cn);
      L.bsRootId = cn.id;
    }
    // 兼容旧项目：rootOrder 里没有 bs 时，插到 vector 前面
    if (Array.isArray(L.rootOrder) && L.rootOrder.indexOf('bs') < 0) {
      var vi = L.rootOrder.indexOf('vector');
      L.rootOrder.splice(vi >= 0 ? vi : L.rootOrder.length, 0, 'bs');
    }
    // 兼容旧项目：历史基站图层（5G宏站/4G室分/基站…）自动迁入新容器
    if (!L.bsMigrated) {
      L.customNodes.forEach(function (c) {
        if (c.bsRoot || c.sys || c.parentId || c.type !== 'layer') return;
        if (/基站|宏站|室分|总表|^[45]G/i.test(c.name || '')) c.parentId = cn.id;
      });
      L.bsMigrated = true;
    }
    return cn;
  }
  function findLayerNode(id) {
    if (id == null) return null;
    return state.layers.customNodes.find(function (c) { return String(c.id) === String(id); }) || null;
  }
  // 系统叠加层：行政边界这类「看一眼就走」的轮廓只在地图上显示，
  // 不进入图层管理列表、不抢活动图层、不写进项目文件。
  function isSysLayer(cn) { return !!(cn && cn.sys); }
  function sysFeatureCount() {
    return state.features.filter(function (f) { return isSysLayer(findLayerNode(f.layerId)); }).length;
  }
  function ensureAdminLayer() {
    var cn = state.admin.boundaryLayerId ? findLayerNode(state.admin.boundaryLayerId) : null;
    // 旧项目 / 旧版本可能已建了普通「行政边界」图层，就地转成系统层
    if (cn) { cn.sys = 'admin'; return cn; }
    cn = {
      id: 'c' + (++state.fidSeq), type: 'layer', name: '行政边界', sys: 'admin',
      visible: true, open: true, parentId: null, opacity: 100, style: {}, colorBy: 'single',
      showText: false, labelField: 'name', expr: '', fontColor: '#ffffff', fontSize: 12,
      filter: '', createdAt: Date.now()
    };
    state.layers.customNodes.push(cn);
    state.admin.boundaryLayerId = cn.id;
    return cn;
  }
  function layerChainVisible(cn) {
    if (cn && state.layers.rasterVisible === false && isDescendantLayer(RASTER_PARENT, cn.id)) return false;
    var cur = cn, guard = 0;
    while (cur && guard++ < 20) {
      if (cur.visible === false) return false;
      cur = cur.parentId ? findLayerNode(cur.parentId) : null;
    }
    return true;
  }
  function featureVisible(f) {
    if (f.visible === false) return false;
    var cn = findLayerNode(f.layerId);
    var inRaster = !!(cn && isDescendantLayer(RASTER_PARENT, cn.id));
    if ((inRaster ? state.layers.rasterVisible : state.layers.vectorVisible) === false) return false;
    if (state.layers.viewClipMask && !clipMaskContains(f)) return false;
    if (!cn) return true;
    // 图层属性「显示控制」：超出指定比例尺范围时整层不显示
    if (!layerScaleVisible(cn)) return false;
    // 图层链未勾选时，只有被单独显式勾选（visible === true）的图元才显示
    if (!layerChainVisible(cn)) return f.visible === true;
    return cn.filter ? filterFeatureMatches(f, cn) : true;
  }
  // ---------- 频段显示开关（图例点击隐藏，作用于所有基站图层） ----------
  // 图例上的标签（"移动 2.6G" / "二载波60M" …）既是显示名，也是隐藏开关的键：
  // 用标签而不是原始频段值，保证不同着色模式（按频段/按运营商）下点哪个就隐藏哪个。
  function sectorBandLabel(f) {
    if (!f) return '';
    var bs = f.bs || {};
    return String(bs.legend || bs.band ||
      (f.attrs && (f.attrs['频段'] || f.attrs['band'] || f.attrs['Band'])) || '默认');
  }
  function sectorBandShown(f) {
    if (!f || f.kind !== 'sector') return true;
    var bh = state.layers.bandHidden;
    return !(bh && bh[sectorBandLabel(f)]);
  }
  // CGI（小区全球标识）：新表是独立 CGI 列；5G 老模板写在「小区ID/PCI」里。
  // 两者都要能取到，且属性面板固定显示，不埋在限高的属性表里。
  function sectorCgi(f) {
    if (!f) return '';
    var a = f.attrs || {}, keys = ['CGI', 'cgi', 'CGI（现网）', 'CGI(现网)', '小区CGI', 'cellGlobalId', 'CellGlobalID'];
    for (var i = 0; i < keys.length; i++) {
      if (a[keys[i]]) return String(a[keys[i]]).trim();
    }
    if (f.bs && f.bs.cgi) return String(f.bs.cgi).trim();
    var v = a['小区ID/PCI'] || a['小区ID'] || a['CI'] || (f.bs && f.bs.pci) || '';
    v = String(v).trim();
    // CGI 形如 460-00-8402707-471；纯数字 PCI 不算 CGI
    return /^\d{2,3}-\d{1,3}-\d+-\d+/.test(v) ? v : '';
  }
  // 频段配色：按每个图层各自的频段样本数排名分配——样本越多，颜色区分度越大。
  // 图层之间颜色允许复用（5G 图层用过的颜色，4G 图层可再次出现），不做跨图层去重。
  // 高区分度色板：前几位色相间隔接近互补，越往后越柔和；保证每个图层内靠前的频段一眼可分。
  var CONTRAST_PALETTE = [
    '#FF1744', '#00E5FF', '#FFC400', '#2979FF', '#00E676', '#E040FB',
    '#FF6D00', '#00B8D4', '#C6FF00', '#D500F9', '#FF5252', '#40C4FF',
    '#FFD180', '#69F0AE', '#B388FF', '#9E9E9E'
  ];
  function hslToHex(h, s, l) {
    s /= 100; l /= 100;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs((h / 60) % 2 - 1));
    var m = l - c / 2, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    function hx(v) { return ('0' + Math.round((v + m) * 255).toString(16)).slice(-2); }
    return ('#' + hx(r) + hx(g) + hx(b)).toUpperCase();
  }
  function contrastColorForRank(rank) {
    if (rank < CONTRAST_PALETTE.length) return CONTRAST_PALETTE[rank];
    // 超出色板：按黄金角取色相，饱和度随排名递减，避免长尾抢视觉
    var extra = rank - CONTRAST_PALETTE.length;
    var h = (rank * 137.508) % 360;
    var sat = Math.max(38, 62 - extra * 2);
    return hslToHex(h, sat, 58);
  }
  // 固定色表仅作兜底（无样本统计时，例如未导入基站表）
  var UNIFIED_BAND_COLORS = {
    '700M': '#FF5252', '2.6G': '#40C4FF', '二载波60M': '#FFD740',
    '二载波40M': '#64FFDA', '4.9G': '#B388FF', '2.0G': '#FFAB40'
  };
  function unifiedBandColor(label, layerId) {
    var s = String(label == null ? '' : label).trim();
    var maps = state._bandColorMaps;
    if (maps) {
      if (layerId != null) {
        var mm = maps[String(layerId)];
        if (mm && mm[s]) return mm[s];
      }
      for (var lid in maps) { if (maps[lid] && maps[lid][s]) return maps[lid][s]; }
    }
    var map = state._bandColorMap;
    if (map && map[s]) return map[s];
    return UNIFIED_BAND_COLORS[s.replace(/^移动[\s_-]*/, '').split(/[,，\/]/)[0].trim()] || null;
  }
  function firstBandOf(f) {
    if (!f || !f.bs) return '';
    if (f.bs.legend) return f.bs.legend;
    var bands = f.bs.bands;
    if (!Array.isArray(bands) && f.bs.band) bands = String(f.bs.band).split(/[,，\/]/);
    return bands && bands.length ? bands[0] : '';
  }
  // 按图层分别统计扇区频段样本数，每个图层各自降序排名生成「频段 → 颜色」映射。
  // 各图层共用同一套色板但彼此独立，因此颜色会自然复用（不同图层可同色）。
  function buildBandColorMaps() {
    var byLayer = Object.create(null);
    state.features.forEach(function (f) {
      if (!f || !f.bs || f.role !== 'sector') return;
      var lid = String(f.layerId == null ? '' : f.layerId);
      var counts = byLayer[lid] || (byLayer[lid] = Object.create(null));
      var label = sectorBandLabel(f);
      if (label) counts[label] = (counts[label] || 0) + 1;
    });
    var maps = Object.create(null);
    Object.keys(byLayer).forEach(function (lid) {
      var counts = byLayer[lid];
      var bands = Object.keys(counts).sort(function (a, b) {
        return counts[b] - counts[a] || a.localeCompare(b, 'zh');
      });
      var m = Object.create(null);
      bands.forEach(function (b, i) { m[b] = contrastColorForRank(i); });
      maps[lid] = m;
    });
    return maps;
  }
  function unifyBandColors(quiet) {
    var maps = buildBandColorMaps();
    state._bandColorMaps = maps;
    // 兼容旧引用：给一个代表性映射（频段种类最多的图层）
    var topLid = Object.keys(maps).sort(function (a, b) {
      return Object.keys(maps[b] || {}).length - Object.keys(maps[a] || {}).length;
    })[0];
    state._bandColorMap = topLid ? maps[topLid] : Object.create(null);
    var changed = 0;
    // 导入时选了「不区分频段」的图层整层单色，不参与按频段配色
    var uniformIds = Object.create(null);
    state.layers.customNodes.forEach(function (cn) {
      if (cn && cn.uniformColor) uniformIds[String(cn.id)] = 1;
    });
    state.features.forEach(function (f) {
      if (!f || !f.bs || (f.role !== 'sector' && f.role !== 'station')) return;
      var lid = String(f.layerId == null ? '' : f.layerId);
      if (uniformIds[lid]) return;
      var colorMap = maps[lid];
      if (!colorMap) return;
      var key = f.role === 'sector' ? sectorBandLabel(f) : firstBandOf(f);
      var col = colorMap[key];
      if (!col) return;
      var st = f.style || (f.style = {});
      if (st.color !== col) { st.color = col; changed++; }
      if (st.fillColor !== col) st.fillColor = col;
    });
    if (changed) {
      bumpFeatVer(); redrawAll(); renderBandLegend();
    }
    if (!quiet) setStatus(changed ? '已按各图层样本数排名优化频段配色：' + changed + ' 个图元' : '频段配色已最优', true);
    return changed;
  }
  function clipMaskContains(f) {
    var m = state.layers.viewClipMask;
    if (!m || !m.points || m.points.length < 3) return true;
    var c = ctxCenter(f) || { lng: f.lng, lat: f.lat };
    if (typeof c.lng !== 'number' || typeof c.lat !== 'number') return true;
    return pointInPolygon(c, m.points);
  }
  function pointInPolygon(p, poly) {
    var inside = false, n = poly.length;
    for (var i = 0, j = n - 1; i < n; j = i++) {
      var a = poly[i], b = poly[j];
      if (((a.lat > p.lat) !== (b.lat > p.lat)) &&
          (p.lng < (b.lng - a.lng) * (p.lat - a.lat) / ((b.lat - a.lat) || 1e-12) + a.lng)) inside = !inside;
    }
    return inside;
  }
  function ownFeaturesOf(id) {
    return state.features.filter(function (f) { return String(f.layerId) === String(id); });
  }
  function layerFeaturesDeep(id, guard) {
    guard = guard || 0; if (guard > 12) return [];
    var out = ownFeaturesOf(id);
    state.layers.customNodes.forEach(function (c) {
      if (String(c.parentId || '') === String(id)) out = out.concat(layerFeaturesDeep(c.id, guard + 1));
    });
    return out;
  }
  function isDescendantLayer(ancestorId, nodeId) {
    var cur = findLayerNode(nodeId), guard = 0;
    while (cur && cur.parentId && guard++ < 20) {
      if (String(cur.parentId) === String(ancestorId)) return true;
      cur = findLayerNode(cur.parentId);
    }
    return false;
  }
  // 基站图层使用系统固定样式（站点/扇区按频段着色），样式页不应提供手动选择
  function isBsStyleLocked(cn) {
    if (!cn) return false;
    if (cn.bsRoot) return true;
    var rootId = state.layers && state.layers.bsRootId;
    if (rootId != null && (String(cn.id) === String(rootId) || isDescendantLayer(rootId, cn.id))) return true;
    var arr = layerFeaturesDeep(cn.id, 0).slice(0, 40);
    for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].bs) return true;
    return false;
  }
  // 栅格图层同样使用系统固定样式（按栅格值分级着色），样式页不应提供手动选择
  function isRasterStyleLocked(cn) {
    if (!cn) return false;
    if (cn.rasterLayer) return true;
    if (String(cn.parentId || '') === RASTER_PARENT) return true;
    return isDescendantLayer(RASTER_PARENT, cn.id);
  }
  // 样式锁定类型：'bs' 基站、'raster' 栅格、'' 可自由修改
  function styleLockKind(cn) {
    if (isBsStyleLocked(cn)) return 'bs';
    if (isRasterStyleLocked(cn)) return 'raster';
    return '';
  }
  function layerStyleOf(f) {
    var st = Object.assign({}, state.config.style, f.style || {});
    var cn = findLayerNode(f.layerId);
    if (!cn) return st;
    var cs = cn.style || {};
    Object.keys(cs).forEach(function (k) { if (cs[k] !== '' && cs[k] != null) st[k] = cs[k]; });
    if (cn.colorBy === 'type' || cn.colorBy === 'band') {
      var key = cn.colorBy === 'band'
        ? String((f.bs && (f.bs.legend || f.bs.band)) || (f.attrs && (f.attrs['频段'] || f.attrs['band'] || f.attrs['Band'])) || '默认')
        : featureGroupKey(f);
      var h = 0; for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
      var col = LAYER_PALETTE[h % LAYER_PALETTE.length];
      st.color = col; st.fillColor = col;
    }
    var op = Math.max(0.1, Math.min(1, Number(cn.opacity == null ? 100 : cn.opacity) / 100));
    st.fillOpacity = Number(st.fillOpacity != null ? st.fillOpacity : 0.18) * op;
    st.lineOpacity = 0.9 * op;
    if (cn.fontColor) st.fontColor = normalizeTextColor(cn.fontColor);
    if (cn.fontSize) st.fontSize = cn.fontSize;
    return st;
  }
  function layerLabelText(f) {
    var cn = findLayerNode(f.layerId);
    var ls = f.labelStyle || {};
    // 只有用户在「图元信息 - 标注」里主动取消勾选（写了 showUser）才允许单点关闭；
    // 历史遗留的 labelStyle.show=false 不该挡住图层级「文字显示」的总开关。
    if (ls.show === false && ls.showUser) return '';
    if (ls.text != null && String(ls.text) !== '') return String(ls.text);
    // 图层级「文字显示」批量开标注时，扇区不显示名称——只显示同址站点图元（中心点）
    // 的干净基站名，避免多个频段扇区名称叠在中心点。用户在单个扇区「图元信息 - 标注」
    // 主动固定（pinned / 写死文字 / 单独勾选 showUser）的仍照常显示。
    var userPinned = ls.pinned === true || ls.showUser === true;
    // 仅当同址存在站点图元时才让扇区闭嘴（站点图元会显示干净名称）；
    // 没有站点图元的孤立扇区仍显示自己的名称，避免整个基站没有标注。
    if (f.kind === 'sector' && cn && cn.showText && !userPinned && sectorHasStation(f)) return '';
    if (!(cn && cn.showText) && ls.show !== true) return '';
    function valOf(k) {
      // 扇区名称默认显示为同址站点名（去掉「· 方位角 · 频段」后缀），单个固定时也用干净名。
      if (k === 'name') return (f.kind === 'sector') ? sectorLabelName(f) : (f.name || '');
      if (k === 'text') return f.text || '';
      if (k === 'measure') return f.measure || '';
      if (k === 'type') return GROUP_NAMES[featureGroupKey(f)] || '';
      if (f.bs && (f.bs[k] || k === '频段')) return f.bs[k] || f.bs.legend || '';
      if (f.attrs && f.attrs[k] != null) return String(f.attrs[k]);
      return '';
    }
    var expr = String(cn.expr || '').trim();
    if (expr) {
      var parts = expr.match(/\[[^\]]+\]|"[^"]*"|'[^']*'/g);
      if (parts) return parts.map(function (p) {
        return p.charAt(0) === '[' ? valOf(p.slice(1, -1)) : p.slice(1, -1);
      }).join('').trim();
      return expr;
    }
    return String(valOf(cn.labelField || 'name') || '');
  }
  function layerLabelPosition(f) {
    // 扇区：points[0] 是站点中心，绘制时 scaleSectorPoints 也是围绕它收缩（首点不变）。
    // 以前取 pts 中间点 = 弧线上的点，原始地理半径数百米，高缩放下换算成几百像素，
    // 于是标注被甩到屏幕另一端，看起来"和扇区离得太远"。锚点必须与绘制同基准。
    if (f.kind === 'sector' && f.points && f.points.length && window.T) {
      var c = f.points[0];
      return new T.LngLat(Number(c.lng), Number(c.lat));
    }
    var pts = (f.kind === 'point' || f.kind === 'text' || f.kind === 'label')
      ? [{ lng: f.lng, lat: f.lat }] : (f.points || []);
    if (!pts.length || !window.T) return null;
    var p = pts[Math.floor(pts.length / 2)];
    return new T.LngLat(p.lng, p.lat);
  }

  // 历史深色默认值：上一版曾把文字颜色默认写成 #1f2937，并随项目固化进
  // customNodes.fontColor / f.style.fontColor / label.color（旧项目里可达十几万处）。
  // 现在默认色统一为白色，这些历史值一律视为「未设置」回落到白色；
  // 用户主动选的其他颜色（含其他深色、纯黑）原样保留，不被误改。
  var LEGACY_DARK_TEXT_COLOR = '#1f2937';
  function normalizeTextColor(color) {
    return String(color == null ? '' : color).trim().toLowerCase() === LEGACY_DARK_TEXT_COLOR
      ? '#ffffff' : color;
  }
  // 白色 / 近白文字在浅色底图（天地图电子、高德电子）上会“隐形”：
  // 用户看到的是“勾了文字显示但地图上没字”。这里判断文字色是否接近纯白。
  function isNearWhiteTextColor(color) {
    var s = String(color == null ? '' : color).trim().toLowerCase();
    if (!s) return false;
    if (s === 'white' || s === '#fff' || s === '#ffffff') return true;
    var hex = /^#([0-9a-f]{6})$/.exec(s);
    if (hex) {
      var h = hex[1];
      return parseInt(h.slice(0, 2), 16) >= 235 && parseInt(h.slice(2, 4), 16) >= 235 && parseInt(h.slice(4, 6), 16) >= 235;
    }
    var rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
    if (rgb) return Number(rgb[1]) >= 235 && Number(rgb[2]) >= 235 && Number(rgb[3]) >= 235;
    return false;
  }
  // 图层级标注样式 + 图元级覆盖：图层属性「标注」页写进 cn.label，
  // 图元在「图元信息 - 标注」里单独调过的字段优先。
  function layerLabelStyle(f) {
    var cn = findLayerNode(f && f.layerId);
    var base = (cn && cn.label && typeof cn.label === 'object') ? Object.assign({}, cn.label) : defaultLayerLabel();
    base.flags = Object.assign({ bold: false, italic: false, underline: false }, base.flags || {});
    var ls = (f && f.labelStyle) || {};
    Object.keys(ls).forEach(function (k) {
      if (k === 'flags' || ls[k] === '' || ls[k] == null) return;
      base[k] = ls[k];
    });
    if (ls.flags) base.flags = Object.assign({}, base.flags, ls.flags);
    // 图层字体颜色 / 字号是老字段，没有图元级覆盖时仍要生效
    if (cn) {
      if (ls.color == null && cn.fontColor) base.color = normalizeTextColor(cn.fontColor);
      if (ls.size == null && cn.fontSize) base.size = cn.fontSize;
    }
    // 历史项目里固化的深色默认值统一回落到白色，保证「默认白色」对旧工程同样生效
    base.color = normalizeTextColor(base.color);
    // 白字自动描边：只在「默认模板 + 未开晕引线」时补，用户显式选的描边/
    // 投影/底板样式一律不动。只改这次渲染用的副本，不回写 f.labelStyle，
    // 所以用户选的白色仍保留，切到深色卫星底图时照样是白字。
    if (isNearWhiteTextColor(base.color) && !base.halo && !base.template) base.template = 'outline';
    return base;
  }
  // 图层属性「样式」- 符号渲染方式：选「符号优先」时整层统一使用图层符号
  function layerSymbolOf(f) {
    var cn = findLayerNode(f && f.layerId);
    if (cn && cn.renderMode === 'symbol' && cn.symbol) return cn.symbol;
    return (f && f.symbol) || null;
  }
  function isPointLikeFeature(f) {
    return !!f && (f.kind === 'point' || f.kind === 'text' || f.kind === 'label');
  }
  // Canvas 模式下仍需原生叠层渲染的图元：图钉、单点符号、图层级符号。
  function needsNativeOverlay(f) {
    return !!(f && (f.pinStyle || f.symbol || (isPointLikeFeature(f) && layerSymbolOf(f))));
  }
  // 图层级符号改动要同步给该图层（含子图层）下的点：
  // 「要素优先」渲染时读的是每个点自己的 f.symbol，只改 cn.symbol 点位不会变。
  // 中小图层直接写入每个点（保留单点之后再单独改样式的能力）；
  // 点数过多时不逐条写，改为「符号优先」让整层统一按图层符号渲染。
  function syncLayerSymbolToFeatures(cn) {
    if (!cn) return 0;
    var pts = layerFeaturesDeep(cn.id).filter(isPointLikeFeature);
    if (!pts.length) return 0;
    if (!cn.symbol) {
      // 图层恢复默认图标：清掉之前同步下去的符号，下级点回到默认样式，不能留着旧图标
      var cleared = 0;
      pts.forEach(function (f) { if (f.symbol) { delete f.symbol; cleared++; } });
      if (state.canvasMode) pts.forEach(redrawFeature);
      return cleared;
    }
    if (pts.length <= 2000) {
      pts.forEach(function (f) { f.symbol = Object.assign({}, cn.symbol); });
    } else if (cn.renderMode !== 'symbol') {
      cn.renderMode = 'symbol';
      if (String(state.layerPropTarget) === String(cn.id) && $('lppRenderMode')) $('lppRenderMode').value = 'symbol';
    }
    // Canvas 模式下符号点是独立原生叠层，redrawAll 只重画布，必须在这里逐条重建
    if (state.canvasMode) {
      pts.forEach(function (f) { redrawFeature(f); });
      scheduleCanvasRender();
    }
    return pts.length;
  }
  // 标注偏移量（像素）换算成经纬度，用于绘制「牵引线」
  function labelAnchorLngLat(lp, offX, offY) {
    if (!state.map || !state.map.getZoom || !lp) return null;
    var lat = lp.getLat(), lng = lp.getLng();
    var mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, state.map.getZoom());
    var cosLat = Math.max(0.2, Math.cos(lat * Math.PI / 180));
    return {
      lng: lng + (Number(offX) || 0) * mpp / (111320 * cosLat),
      lat: lat - (Number(offY) || 0) * mpp / 110540
    };
  }
  // 对齐方式同时兼容 MobileMap 九宫格（nw/n/ne…）与图元属性里的 left/center/right
  function labelAlignCss(align) {
    var a = String(align || 'c');
    if (a === 'left' || a === 'nw' || a === 'w' || a === 'sw') return 'left';
    if (a === 'right' || a === 'ne' || a === 'e' || a === 'se') return 'right';
    return 'center';
  }
  // ---------- 显示控制：比例尺分母 ↔ 地图缩放级别 ----------
  var SCALE_STEPS = [
    { den: 1000, label: '1:1000' }, { den: 2000, label: '1:2000' }, { den: 5000, label: '1:5000' },
    { den: 10000, label: '1:1万' }, { den: 25000, label: '1:2.5万' }, { den: 50000, label: '1:5万' },
    { den: 100000, label: '1:10万' }, { den: 250000, label: '1:25万' }, { den: 500000, label: '1:50万' },
    { den: 1000000, label: '1:100万' }, { den: 2500000, label: '1:250万' }, { den: 5000000, label: '1:500万' },
    { den: 10000000, label: '1:1000万' }, { den: 20000000, label: '1:2000万' }, { den: 50000000, label: '1:5000万' }
  ];
  // 天地图墨卡托 96dpi 常用换算：比例尺分母 = 591657550.5 / 2^zoom
  function scaleDenAtZoom(z) {
    var zoom = Number(z);
    if (!isFinite(zoom)) zoom = 11;
    return 591657550.5 / Math.pow(2, zoom);
  }
  function layerScaleVisible(cn) {
    if (!cn || cn.scaleMode !== 'fixed') return true;
    var minDen = Number(cn.minScale) || 0, maxDen = Number(cn.maxScale) || 0;
    if (!minDen && !maxDen) return true;
    var zoom = state.map && state.map.getZoom ? state.map.getZoom() : 11;
    if (state._denZoom !== zoom) { state._denZoom = zoom; state._denNow = scaleDenAtZoom(zoom); }
    var den = state._denNow;
    // 最小比例 = 最缩小仍可见（分母上限）；最大比例 = 最放大仍可见（分母下限）
    if (minDen && den > minDen) return false;
    if (maxDen && den < maxDen) return false;
    return true;
  }
  function hasScaleRangeLayer() {
    return (state.layers.customNodes || []).some(function (c) {
      return c.scaleMode === 'fixed' && ((Number(c.minScale) || 0) || (Number(c.maxScale) || 0));
    });
  }
  // 缩放/移动后比例尺变了：有图层设置了显示范围就重算一次可见性
  function refreshScaleVisibility() {
    state._denZoom = null; state._denNow = null;
    if (!hasScaleRangeLayer()) return;
    applyLayerVisibility();
    if (state.canvasMode) scheduleCanvasRender();
  }
  function featureGroupKey(f) {
    if (f.group === 'bssite' || f.group === 'bssector') return f.group;
    if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') return 'marker';
    if (f.kind === 'line' || f.kind === 'arrow') return 'line';
    return 'polygon';
  }
  function featureIcon(f) {
    if (f.group === 'bssite') return '📡';
    if (f.group === 'bssector') return '◔';
    if (f.kind === 'point') return '📍';
    if (f.kind === 'text') return '🅣';
    if (f.kind === 'label') return '🏷';
    if (f.kind === 'line') return '📏';
    if (f.kind === 'arrow') return '➤';
    if (f.kind === 'circle') return '◯';
    if (f.kind === 'rect') return '▭';
    return '⬡';
  }
  function featureGroups() {
    var g = {};
    Object.keys(GROUP_NAMES).forEach(function (k) { g[k] = []; });
    state.features.forEach(function (f) { g[featureGroupKey(f)].push(f); });
    return g;
  }

  // 图层树每个图层默认最多渲染的图元行数。数万行 DOM 会让整棵树的重建、滚动、勾选都非常慢，
  // 超出部分用“点击显示更多”逐批展开；数据本身完整保留，搜索 / 双击跳转 / 属性表均不受影响。
  var TREE_ROW_CAP = 500;
  function treeRowCap(cnId) {
    var m = state.layers.treeCaps || (state.layers.treeCaps = {});
    var v = Number(m[String(cnId)]);
    return v > 0 ? v : TREE_ROW_CAP;
  }
  // 图层搜索共用的匹配规则：图层树过滤与「仅显示搜索到的图元」必须完全一致。
  // 有些导入数据的真正名称留在属性里（CSV 的列、GeoJSON 的「名称」字段），
  // f.name 只是「点 1」，所以按名称搜索时也要认这些字段。
  var SEARCH_NAME_KEYS = ['名称', 'NAME', 'Name', 'name', '道路名称', '路名', 'POI名称', '站点名称', '基站名称'];
  function featureSearchName(f) {
    var s = String(f.name || '') + ' ' + String(f.text || '');
    var a = f.attrs;
    if (a && typeof a === 'object') SEARCH_NAME_KEYS.forEach(function (k) {
      if (a[k] != null && a[k] !== '') s += ' ' + String(a[k]);
    });
    return s;
  }
  function matchFeatureForSearch(f, kw, opts) {
    if (!kw) return true;
    var hit = false;
    if (opts.byName !== false) hit = featureSearchName(f).toLowerCase().indexOf(kw) >= 0;
    if (opts.byType !== false) hit = hit || String(GROUP_NAMES[featureGroupKey(f)] || '').toLowerCase().indexOf(kw) >= 0;
    if (opts.inAttrs) hit = hit || (f.attrs ? JSON.stringify(f.attrs).toLowerCase().indexOf(kw) >= 0 : false);
    if (opts.byLayer !== false) {
      var cn = findLayerNode(f.layerId);
      if (cn) hit = hit || String(cn.name).toLowerCase().indexOf(kw) >= 0;
    }
    return hit;
  }
  function currentSearchTerm() {
    var el = $('layerSearch');
    return el ? (el.value || '').trim().toLowerCase() : '';
  }
  function currentSearchOpts() {
    return state.layers.searchOpts || { byName: true, byLayer: true, byType: true, inAttrs: false };
  }

  // 「仅显示搜索到的图元」：把未命中图元的勾选全部去掉（只是 visible=false，数据不删），
  // 命中图元及其所在图层重新勾选展开；再次点击可恢复操作前的勾选状态。
  var _searchIsolate = null;
  function updateIsolateButton() {
    var b = $('btnLayerSearchIsolate'); if (!b) return;
    var on = !!_searchIsolate;
    b.textContent = on ? '恢复全部图元' : '仅显示搜索到的图元';
    b.title = on ? '恢复执行此操作前的勾选状态' : '未命中的图元全部取消勾选，地图上只保留搜索到的图元';
    b.classList.toggle('on', on);
  }
  function restoreIsolatedSearch(silent) {
    if (!_searchIsolate) return false;
    var snap = _searchIsolate;
    _searchIsolate = null;
    state.features.forEach(function (f) {
      var v = snap.f[String(f.id)];
      f.visible = v == null ? true : v;
    });
    state.layers.customNodes.forEach(function (c) {
      var v = snap.n[String(c.id)];
      c.visible = v == null ? true : v;
    });
    state.layers.vectorVisible = snap.vectorVisible;
    state.layers.rasterVisible = snap.rasterVisible;
    bumpFeatVer(); redrawAll(); refreshFeatures(); renderLayerTree(); applyLayerVisibility(); updateIsolateButton();
    if (!silent) setStatus('已恢复搜索前的图元勾选状态', true);
    return true;
  }
  function toggleIsolateSearchResults() {
    if (_searchIsolate) { restoreIsolatedSearch(); return; }
    var kw = currentSearchTerm();
    if (!kw) { setStatus('请先输入搜索词，再点「仅显示搜索到的图元」', false); return; }
    var opts = currentSearchOpts();
    var matched = Object.create(null);
    state.features.forEach(function (f) {
      if (matchFeatureForSearch(f, kw, opts)) matched[String(f.id)] = 1;
    });
    var total = Object.keys(matched).length;
    if (!total) { setStatus('当前条件下没有匹配图元，未改变勾选状态', false); return; }
    pushHistory();
    var snap = { f: Object.create(null), n: Object.create(null),
      vectorVisible: state.layers.vectorVisible, rasterVisible: state.layers.rasterVisible };
    state.features.forEach(function (f) { snap.f[String(f.id)] = f.visible !== false; });
    state.layers.customNodes.forEach(function (c) { snap.n[String(c.id)] = c.visible !== false; });
    _searchIsolate = snap;
    var keep = Object.create(null);
    state.features.forEach(function (f) {
      if (!matched[String(f.id)]) { f.visible = false; return; }
      f.visible = true;
      var cn = findLayerNode(f.layerId), guard = 0;
      while (cn && guard++ < 20) {
        keep[String(cn.id)] = 1;
        cn = cn.parentId ? findLayerNode(cn.parentId) : null;
      }
    });
    // 没有命中的图层取消勾选；有命中的图层勾选并展开，避免图元被折叠的图层挡住
    state.layers.customNodes.forEach(function (c) {
      if (isSysLayer(c)) return;
      var on = !!keep[String(c.id)];
      c.visible = on;
      if (on) c.open = true;
    });
    state.layers.vectorVisible = true;
    bumpFeatVer(); redrawAll(); refreshFeatures(); renderLayerTree(); applyLayerVisibility(); updateIsolateButton();
    setStatus('已仅显示搜索到的 ' + total + ' 个图元；其它图元已取消勾选，点「恢复全部图元」可还原', true);
  }

  function renderLayerTree() {
    var box = $('layerTree'); if (!box) return;
    var kw = ($('layerSearch').value || '').trim().toLowerCase();
    var L = state.layers, meta = SRC_META[state.source] || SRC_META.tianditu_vec;
    var opts = L.searchOpts || { byName: true, byLayer: true, byType: true, inAttrs: false };
    var html = [], matchCount = 0, totalMatches = 0, anyLayerNameHit = false;

    function row(o) {
      var pad = o.depth != null ? ('padding-left:' + (8 + o.depth * 13) + 'px') : '';
      var caret = o.caret
        ? '<span class="lp-caret" data-toggle="' + escHtml(o.caret) + '">' + (o.open ? '▾' : '▸') + '</span>'
        : '<span class="lp-caret empty">▸</span>';
      var input = '';
      if (o.radio) input = '<input type="radio" class="lp-radio" name="baseSrc" data-src="' + escHtml(o.radio) + '"' + (o.checked ? ' checked' : '') + '>';
      else if (o.check) input = '<input type="checkbox" class="lp-chk" data-check="' + escHtml(o.check) + '"' + (o.checked ? ' checked' : '') + '>';
      var ico = '<span class="lp-ico">' + (o.icon || '') + '</span>';
      var name = '<span class="lp-name' + (o.dim ? ' dim' : '') + '">' + o.name + '</span>';
      var count = o.count != null ? '<span class="lp-count">(' + o.count + ')</span>' : '';
      var badges = (o.badges || []).map(function (b) {
        return '<span class="lp-badge' + (b.muted ? ' muted' : '') + '">' + escHtml(b.text) + '</span>';
      }).join('');
      var cls = 'lp-row' + (o.selected ? ' sel' : '') + (o.bold ? ' lp-bold' : '') +
        (o.hide ? ' filtered-out' : '') + (o.active ? ' layer-active' : '');
      // 名称过长时行内只能显示省略号，把完整内容挂到 title 上，鼠标停留即可查看
      return '<div class="' + cls + '" style="' + pad + '"' +
        (o.tip ? ' title="' + escAttr(o.tip) + '"' : '') + (o.draggable ? ' draggable="true"' : '') +
        (o.fid != null ? ' data-fid="' + escHtml(o.fid) + '"' : '') +
        (o.node ? ' data-node="' + escHtml(o.node) + '"' : '') +
        (o.cnode ? ' data-cnode="' + escHtml(o.cnode) + '"' : '') + '>' +
        caret + input + ico + name + count + badges + (o.right || '') + '</div>';
    }
    function markKw(text) {
      var raw = String(text == null ? '' : text);
      if (!kw) return escHtml(raw);
      var lower = raw.toLowerCase(), from = 0, idx, out = '';
      while ((idx = lower.indexOf(kw, from)) >= 0) {
        out += escHtml(raw.slice(from, idx)) + '<mark class="lp-hit">' + escHtml(raw.slice(idx, idx + kw.length)) + '</mark>';
        from = idx + kw.length;
      }
      return out + escHtml(raw.slice(from));
    }
    function featMatches(f) { return matchFeatureForSearch(f, kw, opts); }
    function layerMatches(cn) { return !kw || opts.byLayer !== false && cn.name.toLowerCase().indexOf(kw) >= 0; }
    function nodeMatchDeep(cn) {
      if (layerMatches(cn)) return true;
      if (ownFeaturesOf(cn.id).some(featMatches)) return true;
      return L.customNodes.some(function (c) {
        return String(c.parentId || '') === String(cn.id) && nodeMatchDeep(c);
      });
    }
    // 图元行的悬停提示：完整名称 + 关键字段，避免长小区名被省略号截掉后查不到
    function featTip(f) {
      var parts = [String(f.name || '(未命名)')];
      var bs = f.bs || {}, meta = [];
      if (bs.band) meta.push('频段 ' + bs.band);
      if (bs.azimuth != null && bs.azimuth !== '') meta.push('方位角 ' + bs.azimuth + '°');
      if (bs.pci != null && bs.pci !== '') meta.push('PCI ' + bs.pci);
      if (f.kind === 'sector') meta.push('扇区');
      if (meta.length) parts.push(meta.join(' · '));
      var cn = findLayerNode(f.layerId);
      if (cn) parts.push('图层：' + cn.name);
      if (f.visible === false) parts.push('（当前隐藏）');
      return parts.join(' ｜ ');
    }
    function pushFeatureRow(f, depth, dim) {
      matchCount++;
      html.push(row({
        depth: depth, check: 'feat', checked: f.visible !== false, icon: featureIcon(f),
        name: markKw(f.name || '(未命名)'), tip: featTip(f), fid: f.id, selected: L.selected === String(f.id),
        dim: dim || f.visible === false, draggable: true
      }));
    }
    // “还有 N 个图元”行：点击后该图层再展开一批（每次 +800 行）
    function moreRow(key, rest, depth) {
      return '<div class="lp-row lp-more" style="padding-left:' + (8 + depth * 13) + 'px" data-more="' +
        escHtml(key) + '" title="点击再显示 800 个图元"><span class="lp-caret empty">▸</span>' +
        '<span class="lp-name">… 还有 ' + rest + ' 个图元，点击显示更多</span></div>';
    }
    // 选中的图元若排在前 capN 行之外（列表被截断），单独把它补一行出来：
    // 这样在地图上点中几十万数据里的一条扇区，也不用为了看见它把整棵树展开成上万行 DOM。
    function pinnedSelectedIndex(shown, capN) {
      if (L.selected == null) return -1;
      var sid = String(L.selected);
      for (var pi = capN; pi < shown.length; pi++) if (String(shown[pi].id) === sid) return pi;
      return -1;
    }

    // 顶层根节点顺序可由 MobileMap「上移 / 下移」调整：我的地图 / 我的栅格图层 / 我的矢量图层
    var htmlMap = [], htmlRaster = [], htmlBs = [], htmlVector = [];
    function pushFeatureRowTo(arr, f, depth, dim) {
      matchCount++;
      arr.push(row({
        depth: depth, check: 'feat', checked: f.visible !== false, icon: featureIcon(f),
        name: markKw(f.name || '(未命名)'), tip: featTip(f), fid: f.id, selected: L.selected === String(f.id),
        dim: dim || f.visible === false, draggable: true
      }));
    }

    // 我的地图 → 在线底图组（天地图 / 高德）→ 各底图（单选）+ 当前底图子图层（复选）
    htmlMap.push(row({ depth: 0, caret: 'mapRoot', open: true, check: 'baseVisible', checked: L.baseVisible, icon: '🗺', name: '我的地图' }));
    htmlMap.push(row({ depth: 1, caret: 'baseGroup', open: L.baseGroup, check: 'baseGroup', checked: L.baseGroup, icon: '🌐', name: '在线底图（天地图 / 高德）' }));
    if (L.baseGroup) {
      var _ak = (state.config && state.config.amap) || {};
      var amapReady = !!(_ak.key && _ak.key.indexOf('占位符') < 0);
      ['tianditu_img', 'tianditu_vec', 'tianditu_ter', 'amap_vec', 'amap_img'].forEach(function (src) {
        var m = SRC_META[src], active = state.source === src;
        var needKey = m.engine === 'amap' && !amapReady;
        htmlMap.push(row({ depth: 2, caret: active ? 'subTiles' : '', open: active && L.subTilesOpen !== false, radio: src,
          checked: active, name: m.name, bold: active, dim: needKey,
          badges: needKey ? [{ text: '需密钥', muted: true }] : [] }));
        if (active) m.tiles.forEach(function (tname, i) {
          var isLabel = i === 1;
          htmlMap.push(row({ depth: 3, check: isLabel ? 'subLabels' : 'subImage',
            checked: isLabel ? L.subLabels : L.subImage, icon: m.icons[i], name: tname,
            dim: isLabel ? !L.subLabels : !L.subImage }));
        });
      });
    }
    htmlRaster.push(row({ depth: 0, caret: 'rasterRoot', open: L.rasterRoot !== false, check: 'rasterVisible', checked: L.rasterVisible, icon: '🗃', name: '我的栅格图层', count: layerFeaturesDeep(RASTER_PARENT).length, node: 'raster', selected: L.selectedNode === 'raster', bold: true }));
    if (L.rasterRoot !== false) renderNodes(RASTER_PARENT, 1, htmlRaster);
    htmlVector.push(row({
      depth: 0, caret: 'vectorRoot', open: L.vectorRoot !== false, check: 'vectorVisible',
      checked: L.vectorVisible, icon: '📚', name: '我的矢量图层', count: state.features.length - sysFeatureCount(),
      node: 'vectorRoot', selected: L.selectedNode === 'vectorRoot', bold: true
    }));

    function renderNodes(parentId, depth, arr) {
    arr = arr || htmlVector;
        L.customNodes.filter(function (c) { return String(c.parentId || '') === String(parentId || ''); }).forEach(function (cn) {
          if (isSysLayer(cn) || cn.bsRoot) return; // 系统叠加层、基站根节点（单独在「我的基站图层」块渲染）
          var matched = ownFeaturesOf(cn.id).filter(featMatches);
          var shown = cn.filter ? matched.filter(function (f) { return filterFeatureMatches(f, cn); }) : matched;
          var badges = [];
          if (cn.type === 'layer' && String(L.activeLayerId) === String(cn.id)) badges.push({ text: '活动' });
          if (cn.opacity != null && Number(cn.opacity) < 100) badges.push({ text: Number(cn.opacity) + '%', muted: true });
          if (cn.filter) badges.push({ text: '过滤：' + (cn.filterField ? cn.filterField + '=' : '') + cn.filter, muted: true });
          if (cn.showText) badges.push({ text: '标注', muted: true });
          var hitDeep = !!kw && nodeMatchDeep(cn);
          if (hitDeep && kw && layerMatches(cn)) anyLayerNameHit = true;
          // 搜到图元但图层是折叠的：以前这一层根本不渲染，看起来就像“搜不到”
          arr.push(row({
            depth: depth, caret: 'custom_' + cn.id, open: kw ? hitDeep : cn.open !== false,
            check: 'layerNode', checked: cn.visible !== false,
            icon: cn.type === 'group' ? '📁' : '🗂', name: markKw(cn.name),
            tip: cn.name + '（' + (cn.type === 'group' ? '分组' : '图层') + '，' + layerFeaturesDeep(cn.id).length + ' 个图元）',
            count: layerFeaturesDeep(cn.id).length, cnode: cn.id,
            dim: cn.visible === false, selected: L.selectedLayerId === String(cn.id),
            active: String(L.activeLayerId) === String(cn.id),
            hide: !!kw && !nodeMatchDeep(cn), badges: badges, draggable: true
          }));
          if (cn.open !== false || hitDeep) {
            var ck = kw ? ('kw_' + cn.id) : String(cn.id);
            var capN = kw ? Math.max(treeRowCap(ck), 1200) : treeRowCap(ck);
            shown.slice(0, capN).forEach(function (f) { pushFeatureRowTo(arr, f, depth + 1, !layerChainVisible(cn)); });
            var pinN = pinnedSelectedIndex(shown, capN);
            if (pinN >= 0) pushFeatureRowTo(arr, shown[pinN], depth + 1, !layerChainVisible(cn));
            if (shown.length > capN) arr.push(moreRow(ck, shown.length - capN - (pinN >= 0 ? 1 : 0), depth + 1));
            renderNodes(cn.id, depth + 1, arr);
          }
        });
    }
    if (L.vectorRoot !== false) {
      renderNodes(null, 1);

      // 兼容旧项目：未归属任何图层的图元，按类型分组展示
      var orphan = state.features.filter(function (f) { return !findLayerNode(f.layerId); });
      if (orphan.length) {
        var g = {};
        orphan.forEach(function (f) { (g[featureGroupKey(f)] = g[featureGroupKey(f)] || []).push(f); });
        Object.keys(g).forEach(function (kind) {
          var arr = g[kind].filter(featMatches);
          if (kw && !arr.length) return;
          var ico = kind === 'marker' ? '📍' : (kind === 'line' ? '📏' : (kind === 'bssite' ? '📡' : (kind === 'bssector' ? '◔' : '⬡')));
          var gkey = 'group_' + kind;
          // 孤儿图元按类型自动归并的虚拟分组：给它一个 node 标识，
          // 右键才能识别为「未分组图元」并提供删除入口（否则删不掉）。
          htmlVector.push(row({ depth: 1, caret: gkey, open: L.groups[gkey] !== false, icon: ico, name: escHtml(GROUP_NAMES[kind] || kind) + '（未分组）', count: g[kind].length, node: 'orphan_' + kind }));
          if (L.groups[gkey] !== false || kw) {
            var ckO = kw ? ('kw_' + gkey) : gkey;
            var capO = kw ? Math.max(treeRowCap(ckO), 1200) : treeRowCap(ckO);
            arr.slice(0, capO).forEach(function (f) { pushFeatureRowTo(htmlVector, f, 2); });
            var pinO = pinnedSelectedIndex(arr, capO);
            if (pinO >= 0) pushFeatureRowTo(htmlVector, arr[pinO], 2);
            if (arr.length > capO) htmlVector.push(moreRow(ckO, arr.length - capO - (pinO >= 0 ? 1 : 0), 2));
          }
        });
      }
      if (!L.customNodes.some(function (c) { return !isSysLayer(c); }) && !orphan.length)
        htmlVector.push('<div class="lp-empty">暂无矢量图元<br>用标注 / 测量工具、导入数据或右键新建图层添加</div>');
    }
    // 我的基站图层独立于矢量图层渲染：即使矢量图层折叠，基站图层仍可见。
    var bsRoot = ensureBsRootLayer();
    htmlBs.push(row({
      depth: 0, caret: 'custom_' + bsRoot.id, open: bsRoot.open !== false,
      check: 'layerNode', checked: bsRoot.visible !== false,
      icon: '📡', name: escHtml(bsRoot.name), count: layerFeaturesDeep(bsRoot.id).length,
      tip: bsRoot.name + '（基站图层容器，' + layerFeaturesDeep(bsRoot.id).length + ' 个图元）',
      cnode: bsRoot.id, selected: L.selectedLayerId === String(bsRoot.id), bold: true,
      hide: !!kw && !nodeMatchDeep(bsRoot)
    }));
    if (bsRoot.open !== false || kw) renderNodes(bsRoot.id, 1, htmlBs);

    var order = Array.isArray(L.rootOrder) ? L.rootOrder : ['map', 'raster', 'bs', 'vector'];
    var blocks = { map: htmlMap, raster: htmlRaster, bs: htmlBs, vector: htmlVector };
    html = [];
    order.concat(['map', 'raster', 'bs', 'vector'].filter(function (k) { return order.indexOf(k) < 0; }))
      .forEach(function (k) { (blocks[k] || []).forEach(function (h) { html.push(h); }); });
    box.innerHTML = html.join('');
    var cnt = $('layerSearchCount');
    var userFeatTotal = state.features.length - sysFeatureCount();
    // 上面只渲染前 1200 行，计数要按真实匹配数来，不能按渲染出来的行数
    if (kw) totalMatches = state.features.filter(function (f) {
      return !isSysLayer(findLayerNode(f.layerId)) && featMatches(f);
    }).length;
    if (cnt) cnt.textContent = kw ? ('匹配 ' + totalMatches + ' / ' + userFeatTotal + ' 个图元') : ('共 ' + userFeatTotal + ' 个图元');
    if (kw && !totalMatches && !anyLayerNameHit)
      box.insertAdjacentHTML('beforeend', '<div class="lp-empty">未找到匹配“' + escHtml(kw) + '”的图元</div>');
  }

  function onLayerTreeClick(e) {
    // 图层树里“还有 N 个图元”行：点击后该图层再展开 800 行
    var moreEl = e.target.closest('.lp-row[data-more]');
    if (moreEl) {
      var mkey = String(moreEl.getAttribute('data-more'));
      var caps = state.layers.treeCaps || (state.layers.treeCaps = {});
      var dflt = mkey.indexOf('kw_') === 0 ? Math.max(TREE_ROW_CAP, 1200) : TREE_ROW_CAP;
      caps[mkey] = (Number(caps[mkey]) > 0 ? Number(caps[mkey]) : dflt) + 800;
      renderLayerTree();
      var again = document.querySelector('#layerTree .lp-row[data-more="' + mkey.replace(/"/g, '\\"') + '"]');
      if (again && again.scrollIntoView) again.scrollIntoView({ block: 'end' });
      return;
    }
    var toggle = e.target.getAttribute && e.target.getAttribute('data-toggle');
    if (toggle) {
      if (toggle === 'mapRoot') return;
      // baseGroup 同时承担「天地图-墨卡托」勾选与展开状态，归入显隐查看态，不产生撤销步骤
      if (toggle !== 'baseGroup') pushHistory();
      if (toggle === 'baseGroup') state.layers.baseGroup = !state.layers.baseGroup;
      else if (toggle === 'subTiles') state.layers.subTilesOpen = !(state.layers.subTilesOpen !== false);
      else if (toggle === 'vectorRoot') state.layers.vectorRoot = !(state.layers.vectorRoot !== false);
      else if (toggle === 'rasterRoot') state.layers.rasterRoot = !(state.layers.rasterRoot !== false);
      else if (toggle.indexOf('group_') === 0) state.layers.groups[toggle] = !(state.layers.groups[toggle] !== false);
      else if (toggle.indexOf('custom_') === 0) {
        var cid = toggle.slice(7), cn = findLayerNode(cid);
        if (cn) cn.open = cn.open === false;
      }
      applyLayerVisibility(); renderLayerTree(); return;
    }
    var layerRow = e.target.closest('.lp-row[data-cnode]');
    if (layerRow && !e.target.matches('input')) {
      var id = layerRow.getAttribute('data-cnode');
      state.layers.selectedLayerId = String(id);
      state.layers.selectedNode = null; state.layers.selected = null; state.multiSel = [];
      syncTreeSelection(); renderProperty();
      if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
      return;
    }
    var nodeRow = e.target.closest('.lp-row[data-node]');
    if (nodeRow && !e.target.matches('input')) {
      var node = nodeRow.getAttribute('data-node');
      // 孤儿虚拟分组不参与节点选中，只用于右键删除
      if (node && node.indexOf('orphan_') === 0) return;
      state.layers.selectedNode = state.layers.selectedNode === node ? null : node;
      state.layers.selectedLayerId = null; state.layers.selected = null; state.multiSel = [];
      syncTreeSelection(); renderProperty();
      if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
      return;
    }
    var rowEl = e.target.closest('.lp-row[data-fid]');
    if (rowEl && !e.target.matches('input')) {
      state.layers.selectedLayerId = null;
      selectFeature(rowEl.getAttribute('data-fid'), true);
    }
  }
  function onLayerTreeChange(e) {
    var t = e.target, chk = t.getAttribute && t.getAttribute('data-check');
    if (chk) {
      // 图层勾选属于查看状态，不纳入撤销/重做：不压历史栈，恢复历史时也会保留当前勾选。
      if (chk === 'baseVisible') state.layers.baseVisible = t.checked;
      else if (chk === 'baseGroup') state.layers.baseGroup = t.checked;
      else if (chk === 'subImage') state.layers.subImage = t.checked;
      else if (chk === 'subLabels') state.layers.subLabels = t.checked;
      else if (chk === 'rasterVisible') state.layers.rasterVisible = t.checked;
      else if (chk === 'vectorVisible') state.layers.vectorVisible = t.checked;
      else if (chk === 'layerNode') {
        var crow = t.closest('.lp-row[data-cnode]'), cn = findLayerNode(crow && crow.getAttribute('data-cnode'));
        if (cn) {
          cn.visible = t.checked;
          // 图层/分组与清单联动：取消勾选时级联取消其下所有图元，重新勾选时恢复全选
          layerFeaturesDeep(cn.id).forEach(function (f) { f.visible = t.checked; });
        }
      } else if (chk === 'feat') {
        var rowEl = t.closest('.lp-row[data-fid]'), f = findFeature(rowEl && rowEl.getAttribute('data-fid'));
        if (f) f.visible = t.checked;
      } else if (chk === 'customNode') {
        var r2 = t.closest('.lp-row[data-cnode]'), cn2 = findLayerNode(r2 && r2.getAttribute('data-cnode'));
        if (cn2) cn2.visible = t.checked;
      }
      applyLayerVisibility(); renderLayerTree(); renderProperty(); return;
    }
    var src = t.getAttribute && t.getAttribute('data-src');
    if (src) {
      state.config.defaultSource = src; window.desktop.configWrite(state.config);
      applySource(src); renderLayerTree();
    }
  }
  function onLayerTreeDblClick(e) {
    var layerRow = e.target.closest('.lp-row[data-cnode]');
    if (layerRow) { zoomToLayer(layerRow.getAttribute('data-cnode')); return; }
    var fidRow = e.target.closest('.lp-row[data-fid]');
    if (!fidRow) return;
    // 双击图元：选中并瞬时跳到该图元，同时把地图放大到能看清扇区的级别（不低于 17 级，最高 18 级）
    var fid = fidRow.getAttribute('data-fid');
    var cur = state.map && state.map.getZoom ? Number(state.map.getZoom()) : 15;
    if (!(cur >= 1 && cur <= 18)) cur = 15;
    selectFeature(fid, false);
    focusFeature(fid, { zoom: Math.max(cur, 17) });
  }

  // ---------- 拖拽：图元拖入图层、图层拖入分组 / 调整叠加顺序 ----------
  function onLayerTreeDragStart(e) {
    var row = e.target.closest('.lp-row'); if (!row) return;
    var fid = row.getAttribute('data-fid'), cid = row.getAttribute('data-cnode');
    if (!fid && !cid) { e.preventDefault(); return; }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(fid ? { kind: 'feat', id: fid } : { kind: 'layer', id: cid }));
    row.classList.add('dragging');
    state.dragPayload = fid ? { kind: 'feat', id: fid } : { kind: 'layer', id: cid };
  }
  function onLayerTreeDragOver(e) {
    var row = e.target.closest('.lp-row'); if (!row || !state.dragPayload) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    row.classList.add('drop-target');
  }
  function onLayerTreeDragLeave(e) {
    var row = e.target.closest('.lp-row'); if (row) row.classList.remove('drop-target');
  }
  function onLayerTreeDragEnd() {
    state.dragPayload = null;
    $$('#layerTree .dragging').forEach(function (r) { r.classList.remove('dragging'); });
    $$('#layerTree .drop-target').forEach(function (r) { r.classList.remove('drop-target'); });
  }
  function onLayerTreeDrop(e) {
    var row = e.target.closest('.lp-row'); if (!row) return;
    e.preventDefault(); row.classList.remove('drop-target');
    var p = state.dragPayload;
    try { if (!p) p = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { p = null; }
    if (!p || !p.id) return;
    var targetCnId = row.getAttribute('data-cnode');
    var targetFid = row.getAttribute('data-fid');
    var targetCn = findLayerNode(targetCnId || (targetFid && (findFeature(targetFid) || {}).layerId));
    if (p.kind === 'feat') {
      var f = findFeature(p.id);
      if (!f || !targetCn || targetCn.type !== 'layer') { setStatus('请把图元拖到一个「图层」节点上', false); onLayerTreeDragEnd(); return; }
      pushHistory(); f.layerId = targetCn.id;
      redrawAll(); renderLayerTree(); refreshFeatures();
      setStatus('已将「' + f.name + '」移入图层「' + targetCn.name + '」', true);
    } else {
      var moving = findLayerNode(p.id);
      if (!moving || String(moving.id) === String(targetCn && targetCn.id)) { onLayerTreeDragEnd(); return; }
      if (targetCn && isDescendantLayer(moving.id, targetCn.id)) {
        setStatus('不能把图层移动到它自己的子分组里', false); onLayerTreeDragEnd(); return;
      }
      pushHistory();
      if (targetCn) moving.parentId = targetCn.type === 'group' ? targetCn.id : (targetCn.parentId || null);
      var arr = state.layers.customNodes;
      var from = arr.findIndex(function (c) { return String(c.id) === String(moving.id); });
      var to = targetCn ? arr.findIndex(function (c) { return String(c.id) === String(targetCn.id); }) : arr.length;
      if (from >= 0) {
        var item = arr.splice(from, 1)[0];
        var ins = to > from ? to - 1 : to;
        if (ins < 0 || ins > arr.length) ins = arr.length;
        arr.splice(ins, 0, item);
      }
      renderLayerTree(); setStatus('图层顺序 / 分组已调整：' + moving.name, true);
    }
    onLayerTreeDragEnd();
  }

  // ---------- 右键菜单（逐项对照 MobileMap「新建图层」右键菜单） ----------
  var ctxTarget = null;
  var ctxSubActions = [];
  var ctxSubAnchor = null;
  var ctxDlgOkCb = null;

  function ctxAttr(s) { return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function safeFileName(s) { return String(s || 'layer').replace(/[\\/:*?"<>|]/g, '_'); }
  function ctxLayerOf(target) {
    if (!target) return null;
    if (target.kind === 'layer' || target.kind === 'group') return findLayerNode(target.id);
    if (target.kind === 'feat') {
      var f = findFeature(target.id);
      return f ? findLayerNode(f.layerId) : null;
    }
    return null;
  }
  function layerSiblings(cn) {
    var pid = cn ? String(cn.parentId || '') : '';
    return state.layers.customNodes.filter(function (c) { return String(c.parentId || '') === pid; });
  }
  function canMoveCtx(cn, kind, delta) {
    if (kind === 'feat') return state.features.length > 1;
    if (!cn) return false;
    var arr = layerSiblings(cn), i = arr.findIndex(function (c) { return String(c.id) === String(cn.id); });
    return delta < 0 ? i > 0 : (i >= 0 && i < arr.length - 1);
  }

  function onLayerTreeContextMenu(e) {
    e.preventDefault();
    hideCtxMenu(); // 先关掉点位菜单/旧图层菜单，保证同一时刻只显示一个菜单
    var row = e.target.closest('.lp-row');
    var fid = row && row.getAttribute('data-fid');
    var cid = row && row.getAttribute('data-cnode');
    var node = row && row.getAttribute('data-node');
    var txt = row ? ((row.querySelector('.lp-name') || {}).textContent || '') : '';
    if (fid) {
      ctxTarget = { kind: 'feat', id: fid };
      state.layers.selected = String(fid);
      showFeatureContextMenu(e);
      return;
    }
    else if (cid) ctxTarget = { kind: (findLayerNode(cid) || {}).type === 'group' ? 'group' : 'layer', id: cid };
    // 「基站站点（未分组）」「基站扇区（未分组）」等孤儿分组是视图自动生成的，
    // 不是真图层。识别出来后才能给它单独的删除入口。
    else if (node && node.indexOf('orphan_') === 0) ctxTarget = { kind: 'orphan', group: node.slice(7) };
    else if (node === 'vectorRoot') ctxTarget = { kind: 'vectorRoot' };
    else if (node === 'raster') ctxTarget = { kind: 'raster' };
    else if (txt.indexOf('我的地图') >= 0 || txt.indexOf('天地图-墨卡托') >= 0) ctxTarget = { kind: 'base' };
    else ctxTarget = { kind: 'tree' };

    var k = ctxTarget.kind, isLayer = k === 'layer' || k === 'group', cn = ctxLayerOf(ctxTarget);
    var rootMode = k === 'vectorRoot';
    var menu = $(rootMode ? 'vectorRootCtxMenu' : 'layerCtxMenu');
    if (rootMode) {
      menu.querySelector('[data-act="textCluster"]').classList.toggle('checked', state.layers.textCluster !== false);
      var scEl = menu.querySelector('[data-act="sectorClamp"]');
      if (scEl) scEl.classList.toggle('checked', state.layers.sectorClamp !== false);
      var stkEl = menu.querySelector('[data-act="sectorStack"]');
      if (stkEl) stkEl.classList.toggle('checked', state.layers.sectorStack !== false);
      var wrapEl = menu.querySelector('[data-act="treeWrapName"]');
      if (wrapEl) wrapEl.classList.toggle('checked', treeWrapNameOn());
      enRoot('pasteLayer', !!state.layerClipboard || !!state.clipboard);
      enRoot('delete', state.features.length > 0);
      enRoot('zoomAll', state.features.length > 0);
      enRoot('moveUp', state.layers.rootOrder.indexOf('vector') > 0);
      enRoot('moveDown', state.layers.rootOrder.indexOf('vector') < state.layers.rootOrder.length - 1);
      enRoot('newLayer', true); enRoot('newGroup', true); enRoot('clearCache', true); enRoot('viewClip', true);
      menu.classList.remove('hidden');
      positionCtxMenu(menu, e);
      return;
    }
    var del = menu.querySelector('[data-act="delete"] span:nth-child(2)');
    if (del) del.textContent = k === 'feat' ? '删除图元'
      : (k === 'orphan' ? '删除未分组图元'
        : (isLayer ? (k === 'group' ? '删除分组' : '删除图层') : '删除'));
    menu.querySelector('[data-act="showText"]').classList.toggle('checked', !!(cn && cn.showText));

    function en(act, on) { setCtxEnabled(act, on); }
    en('setActive', k === 'layer');
    en('bsImportLayer', k === 'layer');
    en('zoomLayer', isLayer || k === 'vectorRoot');
    en('newGroup', true);
    en('mergeInto', isLayer && state.layers.customNodes.some(function (c) {
      return c.type === 'layer' && !isSysLayer(c) && String(c.id) !== String(ctxTarget.id) && !isDescendantLayer(ctxTarget.id, c.id);
    }));
    en('moveOutGroup', !!(cn && cn.parentId));
    en('moveUp', canMoveCtx(cn, k, -1));
    en('moveDown', canMoveCtx(cn, k, 1));
    en('copyLayer', isLayer || k === 'feat');
    en('pasteLayer', !!state.layerClipboard || !!state.clipboard);
    en('attrTable', isLayer || k === 'vectorRoot' || k === 'raster');
    en('backfillSamples', k === 'layer' && !!cid && hasGridFeatures(cid));
    en('hideObjects', true);
    en('filter', isLayer);
    en('clearFilter', !!(cn && (cn.filter || cn.filterField)));
    en('showText', !!(cn && layerFeaturesDeep(cn.id).length));
    en('labelField', isLayer);
    en('rename', k === 'feat' || isLayer);
    en('georef', isLayer);
    en('viewClip', true);
    en('layerClip', isLayer);
    en('layerStyle', isLayer);
    en('layerProp', isLayer);
    en('exportVector', isLayer || k === 'vectorRoot');
    en('saveLayerAs', isLayer || k === 'vectorRoot');
    en('exportRaster', isLayer || k === 'vectorRoot');
    en('exportArchive', isLayer || k === 'vectorRoot');
    en('clearCache', true);
    en('delete', k !== 'base' && k !== 'tree'); // orphan 也允许删除（删的是该类孤儿图元）

    menu.classList.remove('hidden');
    // 窗口较矮时自动收紧行距，保证菜单项完整显示（不出现内部滚动）
    menu.classList.remove('compact', 'compact2');
    if (menu.scrollHeight > menu.clientHeight + 1) {
      menu.classList.add('compact');
      if (menu.scrollHeight > menu.clientHeight + 1) menu.classList.add('compact2');
    }
    positionCtxMenu(menu, e);
  }
  function positionCtxMenu(menu, e) {
    var x = e.clientX, y = e.clientY, w = menu.offsetWidth, h = menu.offsetHeight;
    if (x + w > window.innerWidth - 6) x = window.innerWidth - w - 6;
    if (y + h > window.innerHeight - 6) y = Math.max(6, window.innerHeight - h - 6);
    menu.style.left = Math.max(0, x) + 'px'; menu.style.top = Math.max(0, y) + 'px';
  }
  function setCtxEnabled(act, on) {
    var el = $('layerCtxMenu').querySelector('[data-act="' + act + '"]');
    if (el) el.classList.toggle('disabled', !on);
  }
  function enRoot(act, on) {
    var el = $('vectorRootCtxMenu').querySelector('[data-act="' + act + '"]');
    if (el) el.classList.toggle('disabled', !on);
  }
  function hideSubMenu() {
    ctxSubAnchor = null;
    var sm = $('ctxSubMenu'); if (sm) sm.classList.add('hidden');
  }
  function hideCtxMenu() {
    // 统一收起所有弹出菜单（顶部下拉、右键菜单、属性弹窗里的“更多”菜单），新增菜单也自动纳入
    $$('.ctx-menu').forEach(function (m) { m.classList.add('hidden'); });
    $$('.menubar .menu.open').forEach(function (m) { m.classList.remove('open'); });
    hideSubMenu();
  }
  function showSubMenu(anchor, items) {
    var sm = $('ctxSubMenu');
    ctxSubActions = items || [];
    ctxSubAnchor = anchor;
    sm.innerHTML = ctxSubActions.length
      ? ctxSubActions.map(function (it, i) {
        return '<div class="ctx-item' + (it.disabled ? ' disabled' : '') + '" data-sub="' + i + '">' +
          '<span class="ctx-ico">' + (it.icon || '') + '</span><span>' + escHtml(it.label) + '</span></div>';
      }).join('')
      : '<div class="ctx-empty">（暂无可选对象）</div>';
    sm.classList.remove('hidden');
    var r = anchor.getBoundingClientRect(), w = sm.offsetWidth, h = sm.offsetHeight;
    var x = r.right - 2;
    if (x + w > window.innerWidth - 6) x = Math.max(6, r.left - w + 2);
    var y = r.top - 5;
    if (y + h > window.innerHeight - 6) y = Math.max(6, window.innerHeight - h - 6);
    sm.style.left = x + 'px'; sm.style.top = y + 'px';
  }
  function mergeSubItems() {
    var src = ctxLayerOf(ctxTarget);
    if (!src) return [];
    var items = state.layers.customNodes.filter(function (c) {
      return c.type === 'layer' && !isSysLayer(c) && String(c.id) !== String(src.id) && !isDescendantLayer(src.id, c.id);
    }).map(function (c) {
      return { label: c.name, icon: '🗂', run: function () { mergeLayerInto(src.id, c.id); } };
    });
    if (!items.length) items.push({ label: '（暂无其它图层）', disabled: true });
    return items;
  }
  function hideSubItems() {
    var cn = ctxLayerOf(ctxTarget);
    var fid = ctxTarget && ctxTarget.kind === 'feat' ? ctxTarget.id : null;
    var shortName = cn ? (cn.name.length > 9 ? cn.name.slice(0, 9) + '…' : cn.name) : '当前对象';
    var selId = state.layers.selected;
    return [
      { icon: '👁', label: '隐藏「' + shortName + '」', run: function () {
        ctxVisibility(function () {
          if (fid) { var f = findFeature(fid); if (f) f.visible = false; }
          else if (cn) cn.visible = false;
        }, '已隐藏「' + shortName + '」');
      } },
      { icon: '👁', label: '显示「' + shortName + '」', run: function () {
        ctxVisibility(function () {
          if (fid) { var f = findFeature(fid); if (f) f.visible = true; }
          else if (cn) { cn.visible = true; setCtxVisibleChain(cn); }
          if (ctxTarget && ctxTarget.kind === 'raster') state.layers.rasterVisible = true;
          else state.layers.vectorVisible = true;
        }, '已显示「' + shortName + '」');
      } },
      { icon: '◐', label: '隐藏所有图层', run: function () {
        ctxVisibility(function () { state.layers.customNodes.forEach(function (c) { c.visible = false; }); }, '已隐藏所有图层');
      } },
      { icon: '◑', label: '显示所有图层', run: function () {
        ctxVisibility(function () {
          state.layers.customNodes.forEach(function (c) { c.visible = true; });
          state.layers.vectorVisible = true; state.layers.rasterVisible = true;
          state.features.forEach(function (f) { f.visible = true; });
        }, '已显示所有图层与图元');
      } },
      { icon: '◉', label: '仅显示「' + shortName + '」', run: function () {
        if (!cn) { setStatus('请先选择图层', false); return; }
        ctxVisibility(function () {
          state.layers.customNodes.forEach(function (c) { c.visible = String(c.id) === String(cn.id); });
          cn.visible = true; setCtxVisibleChain(cn);
          state.layers.vectorVisible = true;
        }, '已仅显示「' + shortName + '」');
      } },
      { icon: '✕', label: selId ? '隐藏选中图元' : '隐藏选中图元（未选中）', disabled: !selId, run: function () {
        var f = findFeature(selId); if (!f) return;
        ctxVisibility(function () { f.visible = false; }, '已隐藏选中图元');
      } }
    ];
  }
  function setCtxVisibleChain(cn) {
    var cur = cn, guard = 0;
    while (cur && cur.parentId && guard++ < 20) {
      var p = findLayerNode(cur.parentId); if (!p) break;
      p.visible = true; cur = p;
    }
  }
  function ctxVisibility(mutator, msg) {
    // 右键显隐与图层勾选同属查看状态，不纳入撤销/重做
    mutator();
    applyLayerVisibility(); renderLayerTree(); refreshFeatures();
    if (msg) setStatus(msg, true);
  }
  function onCtxMenuOver(e) {
    var item = e.target.closest('.ctx-item');
    if (!item || !item.classList.contains('has-sub')) { if (ctxSubAnchor) hideSubMenu(); return; }
    if (item.classList.contains('disabled')) { hideSubMenu(); return; }
    if (ctxSubAnchor === item) return;
    var act = item.getAttribute('data-act');
    var subItems = item.closest('#featureCtxMenu') ? featureSubItems(act, ctxTarget)
      : (act === 'mergeInto' ? mergeSubItems() : hideSubItems());
    showSubMenu(item, subItems);
  }
  function onSubMenuClick(e) {
    var el = e.target.closest('.ctx-item[data-sub]');
    if (!el || el.classList.contains('disabled')) return;
    var it = ctxSubActions[Number(el.getAttribute('data-sub'))];
    hideCtxMenu();
    if (it && it.run) it.run();
  }
  function onCtxMenuClick(e) {
    var item = e.target.closest('.ctx-item');
    if (!item || item.classList.contains('disabled')) return;
    var act = item.getAttribute('data-act');
    var inFeatureMenu = !!item.closest('#featureCtxMenu');
    if (item.classList.contains('has-sub')) {
      var subItems = inFeatureMenu ? featureSubItems(act, ctxTarget)
        : (act === 'mergeInto' ? mergeSubItems()
          : (act === 'hideObjects' ? hideSubItems() : []));
      showSubMenu(item, subItems);
      return;
    }
    if (inFeatureMenu) {
      var fTarget = ctxTarget;
      hideCtxMenu();
      handleFeatureCtxAction(act, fTarget);
      return;
    }
    var target = ctxTarget, cn = ctxLayerOf(target), k = target ? target.kind : 'tree';
    hideCtxMenu();
    var isLayer = k === 'layer' || k === 'group', cid = cn ? cn.id : null;

    if (act === 'newLayer') { ctxNewNode('layer'); }
    else if (act === 'textCluster') { toggleTextCluster(); }
    else if (act === 'sectorClamp') { toggleSectorClamp(); }
    else if (act === 'sectorStack') { toggleSectorStack(); }
    else if (act === 'sectorSize') { sectorSizeDialog(); }
    else if (act === 'treeWrapName') { toggleTreeWrapName(); }
    else if (act === 'zoomAll') { zoomAllFeatures(); }
    else if (act === 'setActive') {
      if (!cn || cn.type === 'group') { setStatus('请选择图层（分组不能设为活动图层）', false); return; }
      pushHistory();
      state.layers.activeLayerId = cid; renderLayerTree();
      setStatus('活动图层：' + cn.name + '（新绘制的图元自动加入本图层）', true);
    } else if (act === 'bsImportLayer') {
      if (cn && cn.type === 'layer') openBSWizard(cn.id);
    } else if (act === 'zoomLayer') zoomToLayer(isLayer ? cid : null);
    else if (act === 'newGroup') ctxNewNode('group');
    else if (act === 'moveOutGroup') moveOutOfGroup(cn);
    else if (act === 'moveUp') { if (k === 'vectorRoot') moveRoot(-1); else moveTarget(target, -1); }
    else if (act === 'moveDown') { if (k === 'vectorRoot') moveRoot(1); else moveTarget(target, 1); }
    else if (act === 'copyLayer') copyLayerOrFeature(target);
    else if (act === 'pasteLayer') pasteAnyClipboard();
    else if (act === 'attrTable') openAttrTable(isLayer ? cid : null);
    else if (act === 'backfillSamples') { if (cn && cn.type === 'layer') backfillGridSamples(cn); }
    else if (act === 'filter') { if (cn) openFilterDialog(cn); }
    else if (act === 'clearFilter') {
      if (cn) { pushHistory(); cn.filter = ''; cn.filterField = ''; renderLayerTree(); applyLayerVisibility(); setStatus('已取消过滤', true); }
    } else if (act === 'showText') { if (cn) toggleLayerText(cid); }
    else if (act === 'labelField') chooseLabelField(cn);
    else if (act === 'rename') ctxRename(target);
    else if (act === 'georef') { if (cn) georeferenceLayer(cn); }
    else if (act === 'viewClip') viewClipDialog();
    else if (act === 'layerClip') { if (cn) clipLayerDialog(cn); }
    else if (act === 'layerStyle') { if (cn) openLayerProp(cid, 'style'); }
    else if (act === 'layerProp') { if (cn) openLayerProp(cid, 'info'); }
    else if (act === 'exportVector') exportVectorDialog(cn);
    else if (act === 'saveLayerAs') saveLayerAs(cn);
    else if (act === 'exportRaster') exportRasterImage(cn);
    else if (act === 'exportArchive') exportLayerArchive(cn, 'archive');
    else if (act === 'clearCache') clearCache();
    else if (act === 'delete') ctxDelete(target);
  }

  // ---------- 点位右键菜单（对齐常用地图交互 具体点右键） ----------
  function showFeatureContextMenu(e) {
    var f = findFeature(ctxTarget && ctxTarget.id);
    var menu = $('featureCtxMenu');
    if (!f || !menu) return;
    hideCtxMenu();
    menu.classList.remove('hidden', 'compact', 'compact2');
    if (menu.scrollHeight > menu.clientHeight + 1) {
      menu.classList.add('compact');
      if (menu.scrollHeight > menu.clientHeight + 1) menu.classList.add('compact2');
    }
    positionCtxMenu(menu, e);
  }
  function featureSubItems(act, target) {
    var f = findFeature(target && target.id);
    if (!f) return [];
    if (act === 'fzOrder') {
      return [
        { icon: '⤒', label: '置于顶层', run: function () { moveFeatureZ(f.id, 'front'); } },
        { icon: '↑', label: '上移一层', run: function () { moveFeatureZ(f.id, 'up'); } },
        { icon: '↓', label: '下移一层', run: function () { moveFeatureZ(f.id, 'down'); } },
        { icon: '⤓', label: '置于底层', run: function () { moveFeatureZ(f.id, 'back'); } }
      ];
    }
    if (act === 'fCenter') {
      return [
        { icon: '◉', label: '设为地图中心（保持缩放）', run: function () { focusFeature(f.id); } },
        { icon: '＋', label: '以点为中心放大', run: function () { centerFeatureByZoom(f, 2); } },
        { icon: '－', label: '以点为中心缩小', run: function () { centerFeatureByZoom(f, -2); } },
        { icon: '⧉', label: '复制点位坐标', run: function () {
          copyPlainText(Number(f.lng).toFixed(6) + ', ' + Number(f.lat).toFixed(6), '已复制点位坐标');
        } }
      ];
    }
    if (act === 'fLink') {
      var allPts = state.features.filter(ctxIsPoint);
      var samePts = allPts.filter(function (p) { return String(p.layerId || '') === String(f.layerId || ''); });
      return [
        { icon: '⤳', label: '同图层全部点按顺序连线', disabled: samePts.length < 2, run: function () {
          connectFeaturePoints(samePts, (f.name || '点') + ' 连线', f.layerId);
        } },
        { icon: '→', label: '连接当前点与下一个点', disabled: samePts.length < 2, run: function () {
          var i = samePts.findIndex(function (p) { return String(p.id) === String(f.id); });
          var next = samePts[(i + 1) % samePts.length];
          connectFeaturePoints([f, next], (f.name || '点') + ' → ' + (next.name || '点'), f.layerId);
        } },
        { icon: '☰', label: '选择点连成线...', disabled: allPts.length < 2, run: function () { openFeatureLinkDialog(f); } }
      ];
    }
    return [];
  }
  function handleFeatureCtxAction(act, target) {
    var f = findFeature(target && target.id);
    if (!f) { setStatus('图元已不存在', false); return; }
    state.layers.selected = String(f.id);
    if (act === 'fCopy') copySelected();
    else if (act === 'fCut') {
      state.clipboard = cloneFeature(f);
      removeFeature(featureIndex(f.id));
      setStatus('已剪切：' + (f.name || '图元'), true);
    } else if (act === 'fDelete') {
      removeFeature(featureIndex(f.id));
      setStatus('已删除图元：' + (f.name || '图元'), true);
    } else if (act === 'fLocate') locateFeatureVector(f);
    else if (act === 'fBuffer') openFeatureBufferDialog(f);
    else if (act === 'fColorToArea') applyPointColorToAreas(f);
    else if (act === 'fElevation') openFeatureElevationDialog(f);
    else if (act === 'fStyle') openFeatureStyleDialog(f);
    else if (act === 'fProp') openFeatureProps(f);
    else if (act === 'fAttach') openFeatureAttachDialog(f);
    else if (act === 'fExportVector') exportVectorDialog(null, [f], f.name || '图元');
    else if (act === 'fExportRaster') exportRasterImage(null, [f], f.name || '图元');
    else if (act === 'fExportArchive') exportLayerArchive(null, 'archive', [f], f.name || '图元');
  }
  function moveFeatureZ(fid, mode) {
    var i = featureIndex(fid);
    if (i < 0) return;
    var f = state.features[i], to;
    if (mode === 'front') to = state.features.length - 1;
    else if (mode === 'back') to = 0;
    else if (mode === 'up') to = Math.min(state.features.length - 1, i + 1);
    else to = Math.max(0, i - 1);
    if (to === i) { setStatus('该图元已处于' + (mode === 'up' || mode === 'front' ? '最上层' : '最下层'), true); return; }
    pushHistory();
    state.features.splice(i, 1);
    state.features.splice(to, 0, f);
    bumpFeatVer();
    redrawAll(); renderLayerTree(); refreshFeatures();
    setStatus('已' + ({ front: '置于顶层', up: '上移一层', down: '下移一层', back: '置于底层' }[mode]) + '：' + (f.name || '图元'), true);
  }
  function centerFeatureByZoom(f, delta) {
    var cur = state.map && state.map.getZoom ? Number(state.map.getZoom()) : 15;
    if (!(cur >= 1 && cur <= 18)) cur = 15;
    focusFeature(f.id, { zoom: Math.max(1, Math.min(18, cur + delta)) });
  }
  function locateFeatureVector(f) {
    selectFeature(f.id, false);
    if (!state.map || !window.T) return;
    if (ctxIsPoint(f)) {
      var cur = state.map.getZoom ? Number(state.map.getZoom()) : 15;
      if (!(cur >= 1 && cur <= 18)) cur = 15;
      focusFeature(f.id, { zoom: Math.max(15, Math.min(18, cur + 2)) });
      return;
    }
    var b = ctxBounds([f]);
    if (!b) { setStatus('要素无有效坐标', false); return; }
    var bounds = new T.LngLatBounds(new T.LngLat(b.minLng, b.minLat), new T.LngLat(b.maxLng, b.maxLat));
    var z = fitZoomForBounds(bounds);
    if (state.map.centerAndZoom) state.map.centerAndZoom(bounds.getCenter(), z);
    else if (state.map.setViewport) state.map.setViewport(bounds);
    if (state.canvasMode) scheduleCanvasRender();
    setStatus('已定位到当前矢量：' + (f.name || '图元'), true);
  }
  function featureColor(f) {
    var sym = normalizeSymbol(f && f.symbol);
    if (sym && sym.color) return sym.color;
    if (f && f.pinStyle) {
      var pin = pinStyleById(f.pinStyle);
      if (pin) return pin.c2 || pin.c1;
    }
    var st = f ? layerStyleOf(f) : {};
    return st.color || st.fillColor || '#ea4335';
  }
  function connectFeaturePoints(points, name, layerId) {
    var pts = [];
    points.forEach(function (p) {
      var c = ctxCenter(p);
      if (c && isFinite(c.lng) && isFinite(c.lat)) pts.push({ lng: c.lng, lat: c.lat });
    });
    if (pts.length < 2) { setStatus('至少需要两个有效点才能连线', false); return false; }
    addFeature({
      kind: 'line', name: name || '点连成线', points: pts,
      layerId: layerId || points[0].layerId,
      style: { color: featureColor(points[0]), weight: 3 }
    });
    setStatus('已生成连线：' + pts.length + ' 个点', true);
    return true;
  }
  function openFeatureLinkDialog(f) {
    var points = state.features.filter(ctxIsPoint).slice(0, 500);
    var rows = points.map(function (p) {
      var tip = (p.name || '未命名') + ' · ' + Number(p.lng).toFixed(5) + ',' + Number(p.lat).toFixed(5) +
        (String(p.layerId || '') === String(f.layerId || '') ? ' · 同图层' : '');
      return '<label><input type="checkbox" data-link-id="' + ctxAttr(p.id) + '"' + (String(p.id) === String(f.id) ? ' checked' : '') + '>' + escHtml(tip) + '</label>';
    }).join('');
    openCtxDialog('点连成线 — 选择点',
      '<div class="cd-note">按列表顺序连接勾选的点；可只选两个点生成一条线。点数过多时仅列出前 500 个。</div>' +
      '<div id="cdLinkList" class="cd-checklist">' + (rows || '暂无点位') + '</div>',
      function () {
        var ids = Array.prototype.slice.call($('cdLinkList').querySelectorAll('input[data-link-id]:checked'))
          .map(function (el) { return el.getAttribute('data-link-id'); });
        var chosen = ids.map(findFeature).filter(Boolean);
        return connectFeaturePoints(chosen, (f.name || '点') + ' 连线', f.layerId) !== false;
      }, { okText: '生成连线' });
  }
  function openFeatureBufferDialog(f) {
    openCtxDialog('生成缓冲区 — ' + (f.name || '点'),
      '<div class="cd-note">以该点为圆心生成圆形缓冲面，按 WGS-84 球面距离计算；半径与段数可随时修改，结果可撤销。</div>' +
      '<div class="cd-grid"><label>半径（米）</label><input id="cdBufRadius" type="number" min="1" step="1" value="500">' +
      '<label>平滑段数</label><select id="cdBufSegments"><option value="32">32 段</option><option value="64" selected>64 段</option><option value="128">128 段</option></select>' +
      '<label>输出图层</label><select id="cdBufLayer"><option value="same">当前图层</option><option value="new">新建「缓冲区」图层</option></select></div>',
      function () {
        var r = Number($('cdBufRadius').value);
        var n = Number($('cdBufSegments').value) || 64;
        if (!(r > 0)) { setStatus('半径必须大于 0 米', false); return false; }
        var c = ctxCenter(f); if (!c) { setStatus('点位坐标无效', false); return false; }
        var color = featureColor(f), pts = [];
        for (var i = 0; i < n; i++) pts.push(destinationPoint(c, r, i * 360 / n));
        var layerId = f.layerId;
        if ($('cdBufLayer').value === 'new') layerId = newLayerNode('layer', '缓冲区 ' + Math.round(r) + 'm', null, { history: false }).id;
        addFeature({
          kind: 'polygon', name: (f.name || '点') + ' 缓冲区 ' + Math.round(r) + 'm',
          points: pts, layerId: layerId,
          style: { color: color, fillColor: color, weight: 2, fillOpacity: 0.18 }
        });
        setStatus('已生成缓冲区：半径 ' + r + ' 米 / ' + n + ' 段', true);
      }, { okText: '生成缓冲区' });
  }
  function applyPointColorToAreas(f) {
    var c = ctxCenter(f);
    if (!c) { setStatus('点位坐标无效', false); return; }
    var color = featureColor(f);
    var hit = state.features.filter(function (a) {
      return ctxIsArea(a) && (a.points || []).length >= 3 && ctxInPoly(c.lng, c.lat, a.points);
    });
    if (!hit.length) { setStatus('未找到包含该点的面图元', false); return; }
    pushHistory();
    hit.forEach(function (a) {
      a.style = Object.assign({}, a.style || {}, { color: color, fillColor: color });
    });
    redrawAll(); renderLayerTree(); renderProperty(); renderAnalysis();
    setStatus('已将点颜色 ' + color + ' 应用到 ' + hit.length + ' 个面图元', true);
  }
  function openFeatureElevationDialog(f) {
    var cur = (f.attrs && (f.attrs['高程'] || f.attrs['elevation'])) || f.elevation || '';
    openCtxDialog('拾取高程 — ' + (f.name || '点'),
      '<div class="cd-note">可联网自动拾取 Open-Meteo 高程，也可直接手工输入；写入后保存在图元属性中，导出矢量/存档时会带上。</div>' +
      '<div class="cd-grid"><label>高程（米）</label><input id="cdElevValue" type="number" step="0.1" value="' + ctxAttr(cur) + '" placeholder="点击右侧按钮自动拾取">' +
      '<label>保存字段</label><input id="cdElevField" type="text" value="高程">' +
      '<label>联网拾取</label><button id="cdElevFetch" class="btn ghost sm" type="button">从当前经纬度获取</button></div>',
      function () {
        var v = $('cdElevValue').value.trim();
        if (v === '') { setStatus('请先拾取或输入高程', false); return false; }
        var field = $('cdElevField').value.trim() || '高程';
        pushHistory();
        if (!f.attrs) f.attrs = {};
        f.attrs[field] = Number(v);
        f.elevation = Number(v);
        renderProperty(); renderLayerTree();
        setStatus('已写入高程：' + field + ' = ' + v + ' 米', true);
      }, { okText: '写入属性' });
    var btn = $('cdElevFetch');
    if (btn) btn.addEventListener('click', async function () {
      if (!isFinite(f.lng) || !isFinite(f.lat)) { setStatus('点位坐标无效', false); return; }
      btn.disabled = true; btn.textContent = '拾取中...';
      try {
        var url = 'https://api.open-meteo.com/v1/elevation?latitude=' + encodeURIComponent(f.lat) + '&longitude=' + encodeURIComponent(f.lng);
        var res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var data = await res.json();
        var val = data && data.elevation;
        if (!isFinite(val)) throw new Error('返回值无效');
        $('cdElevValue').value = val;
        $('ctxDlgNote').textContent = '已联网拾取高程：' + val + ' 米，点「写入属性」保存';
      } catch (err) {
        $('ctxDlgNote').textContent = '联网拾取失败（' + (err && err.message ? err.message : err) + '），可手工输入高程';
      } finally {
        btn.disabled = false; btn.textContent = '从当前经纬度获取';
      }
    });
  }
  function openFeatureStyleDialog(f) {
    openSymbolModal({ mode: 'feature', id: f.id });
  }
  function openFeatureProps(f) {
    openFeaturePropModal(f);
  }
  function openFeatureAttachDialog(f) {
    var list = Array.isArray(f.attachments) ? f.attachments : [];
    var rows = list.map(function (path, i) {
      return '<label><input type="checkbox" data-att-index="' + i + '">' + escHtml(path) + '</label>';
    }).join('');
    openCtxDialog('附件 — ' + (f.name || '点'),
      '<div class="cd-note">附件以本地文件路径保存到图元，不复制文件本身，也不上传云端；勾选已有附件后点确定可移除。</div>' +
      '<div id="cdAttList" class="cd-checklist">' + (rows || '（暂无附件）') + '</div>' +
      '<div class="cd-grid"><label>添加文件</label><input id="cdAttPath" type="text" placeholder="选择本地文件后自动填入路径">' +
      '<label>选择文件</label><button id="cdAttPick" class="btn ghost sm" type="button">浏览本地文件...</button></div>',
      function () {
        var att = list.slice();
        Array.prototype.slice.call($('cdAttList').querySelectorAll('input[data-att-index]:checked'))
          .map(function (el) { return Number(el.getAttribute('data-att-index')); })
          .sort(function (a, b) { return b - a; })
          .forEach(function (i) { att.splice(i, 1); });
        var path = $('cdAttPath').value.trim();
        if (path && att.indexOf(path) < 0) att.push(path);
        pushHistory();
        f.attachments = att;
        renderProperty(); renderLayerTree();
        setStatus('附件已更新：' + (f.name || '图元') + '（' + att.length + ' 个）', true);
      }, { okText: '保存附件' });
    var pick = $('cdAttPick');
    if (pick) pick.addEventListener('click', async function () {
      try {
        var r = await window.desktop.fileOpen({ allFilesFirst: true });
        if (r && r.ok && r.filePath) $('cdAttPath').value = r.filePath;
      } catch (err) { setStatus('选择附件失败：' + (err && err.message ? err.message : err), false); }
    });
  }

  // ---------- 右键菜单通用对话框 ----------
  function openCtxDialog(title, bodyHtml, onOk, opts) {
    opts = opts || {};
    ctxDlgOkCb = onOk || null;
    $('ctxDlgTitle').textContent = title;
    $('ctxDlgBody').innerHTML = bodyHtml;
    $('ctxDlgNote').textContent = opts.note || '';
    $('ctxDlgOk').textContent = opts.okText || '确定';
    $('ctxDlgCancel').textContent = opts.cancelText || '取消';
    $('ctxDlgOk').classList.toggle('hidden', !onOk);
    closeCtxMenuKeep();
    $('ctxDialog').classList.remove('hidden');
    var first = $('ctxDlgBody').querySelector('input,select,textarea');
    if (first) { try { first.focus(); } catch (err) {} }
  }
  function closeCtxMenuKeep() { hideCtxMenu(); }
  function closeCtxDialog() { $('ctxDialog').classList.add('hidden'); ctxDlgOkCb = null; }
  function onCtxDialogOk() {
    var cb = ctxDlgOkCb;
    if (!cb) { closeCtxDialog(); return; }
    if (cb() === false) return;
    closeCtxDialog();
  }
  function cdCell(id, label, val) {
    return '<div class="cd-cell"><label>' + escHtml(label) + '</label><input id="' + id + '" type="text" value="' + ctxAttr(val) + '"></div>';
  }

  // ---------- 分组 / 合并 / 复制粘贴 ----------
  function mergeLayerInto(srcId, dstId) {
    var src = findLayerNode(srcId), dst = findLayerNode(dstId);
    if (!src || !dst || String(src.id) === String(dst.id)) return;
    var feats = layerFeaturesDeep(src.id), parent = src.parentId || null;
    pushHistory();
    feats.forEach(function (f) { f.layerId = dst.id; });
    state.layers.customNodes.forEach(function (c) {
      if (String(c.parentId || '') === String(src.id)) c.parentId = parent;
    });
    state.layers.customNodes = state.layers.customNodes.filter(function (c) { return String(c.id) !== String(src.id); });
    if (!findLayerNode(state.layers.activeLayerId)) state.layers.activeLayerId = dst.id;
    state.layers.selectedLayerId = String(dst.id);
    redrawAll(); renderLayerTree(); refreshFeatures();
    setStatus('已将「' + src.name + '」合并为「' + dst.name + '」，转移 ' + feats.length + ' 个图元', true);
  }
  function moveOutOfGroup(cn) {
    if (!cn || !cn.parentId) { setStatus('当前图层不在分组内', false); return; }
    var parent = findLayerNode(cn.parentId);
    openCtxDialog('移出分组', '<div class="cd-note">将图层「' + escHtml(cn.name) + '」移出分组「' +
      escHtml(parent ? parent.name : '') + '」，移到图层树根层级；图元归属不变。</div>', function () {
        pushHistory();
        cn.parentId = null; renderLayerTree(); refreshFeatures();
        setStatus('「' + cn.name + '」已移出分组', true);
      }, { okText: '移出' });
  }
  function copyLayerOrFeature(target) {
    if (!target || target.kind === 'feat') { copySelected(); return; }
    var cn = ctxLayerOf(target);
    if (!cn) { setStatus('请先选择图层', false); return; }
    var feats = layerFeaturesDeep(cn.id);
    state.clipboard = null;
    state.layerClipboard = {
      node: JSON.parse(JSON.stringify(cn)),
      features: feats.map(cloneFeature)
    };
    setStatus('已复制图层「' + cn.name + '」（' + feats.length + ' 个图元），Ctrl+V 可粘贴', true);
  }
  function pasteAnyClipboard() {
    if (state.layerClipboard) { pasteLayerClipboard(); return; }
    pasteClipboard();
  }
  function pasteLayerClipboard() {
    var clip = state.layerClipboard;
    if (!clip) { setStatus('剪贴板为空', false); return; }
    pushHistory();
    var n = newLayerNode(clip.node.type === 'group' ? 'group' : 'layer', clip.node.name + ' 副本', null, { history: false });
    ['visible', 'open', 'opacity', 'style', 'colorBy', 'encoding', 'showText', 'labelField', 'expr',
      'fontColor', 'fontSize', 'label', 'scaleMode', 'minScale', 'maxScale', 'renderMode', 'blendMode',
      'symbol', 'sectorScale', 'filter', 'filterField']
      .forEach(function (key) {
        if (clip.node[key] != null) n[key] = JSON.parse(JSON.stringify(clip.node[key]));
      });
    clip.features.forEach(function (f) {
      var nf = cloneFeature(f);
      nf.id = 'f' + (++state.fidSeq);
      nf.layerId = n.id;
      nf.visible = true;
      state.features.push(nf);
    });
    bumpFeatVer();
    redrawAll(); renderLayerTree(); refreshFeatures(); renderProperty();
    state.layerClipboard = null;
    setStatus('已粘贴图层「' + n.name + '」（' + clip.features.length + ' 个图元）', true);
  }

  // ---------- 筛选/过滤 / 选择图元名称 ----------
  function collectAttrKeys(arr) {
    var keys = ['name', 'text', 'measure', 'type'];
    arr.forEach(function (f) {
      ['attrs', 'bs'].forEach(function (bag) {
        Object.keys(f[bag] || {}).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
      });
    });
    return keys;
  }
  function filterFeatureMatches(f, cn) {
    var kw = String((cn && cn.filter) || '').toLowerCase();
    if (!kw) return true;
    var field = (cn && cn.filterField) || 'name', v = '';
    if (field === 'name') v = f.name;
    else if (field === 'text') v = f.text;
    else if (field === 'measure') v = f.measure;
    else if (field === 'type') v = GROUP_NAMES[featureGroupKey(f)] || f.kind;
    else v = (f.bs && f.bs[field] != null) ? f.bs[field] : (f.attrs || {})[field];
    return String(v == null ? '' : v).toLowerCase().indexOf(kw) >= 0;
  }
  function openFilterDialog(cn) {
    var arr = layerFeaturesDeep(cn.id), keys = collectAttrKeys(arr);
    var opts = keys.map(function (k) {
      return '<option value="' + ctxAttr(k) + '"' + (cn.filterField === k ? ' selected' : '') + '>' + escHtml(k) + '</option>';
    }).join('');
    openCtxDialog('筛选/过滤 — ' + cn.name,
      '<div class="cd-note">只显示所选属性字段包含指定文字的图元，图层树与地图同步过滤；留空则显示全部。字段来自属性表 / 基站导入列。</div>' +
      '<div class="cd-grid"><label>属性字段</label><select id="cdFilterField">' + opts + '</select>' +
      '<label>包含文字</label><input id="cdFilterText" type="text" value="' + ctxAttr(cn.filter || '') + '" placeholder="留空 = 取消过滤"></div>',
      function () {
        var text = $('cdFilterText').value.trim();
        pushHistory();
        cn.filterField = text ? $('cdFilterField').value : '';
        cn.filter = text;
        renderLayerTree(); applyLayerVisibility();
        setStatus(text ? '图层「' + cn.name + '」筛选：' + cn.filterField + ' 包含「' + text + '」' : '已取消图层「' + cn.name + '」的筛选', true);
      }, { okText: '应用筛选' });
  }
  function chooseLabelField(cn) {
    cn = cn || findLayerNode(state.layers.selectedLayerId || state.layers.activeLayerId);
    if (!cn) { setStatus('请先选择图层', false); return; }
    var arr = layerFeaturesDeep(cn.id), keys = collectAttrKeys(arr);
    var opts = keys.map(function (k) {
      return '<option value="' + ctxAttr(k) + '"' + (cn.labelField === k ? ' selected' : '') + '>' + escHtml(k) + '</option>';
    }).join('');
    openCtxDialog('选择图元名称 — ' + cn.name,
      '<div class="cd-note">对应 MobileMap「选择图元名称」：指定用哪个属性字段作为地图上显示的图元名称，也可用 [字段] 拼成表达式，例如 [name] + " " + [频段]。</div>' +
      '<div class="cd-grid"><label>名称字段</label><select id="cdLabelField">' + opts + '</select>' +
      '<label>标注表达式</label><input id="cdLabelExpr" type="text" value="' + ctxAttr(cn.expr || '') + '" placeholder=\'[name] + " " + [频段]\'></div>' +
      '<label class="lpp-chk"><input id="cdLabelShow" type="checkbox"' + (cn.showText ? ' checked' : '') + '> 显示图元名称（Shift+A）</label>',
      function () {
        pushHistory();
        cn.labelField = $('cdLabelField').value;
        cn.expr = $('cdLabelExpr').value.trim();
        cn.showText = $('cdLabelShow').checked;
        redrawAll(); renderLayerTree();
        setStatus('「' + cn.name + '」图元名称字段：' + cn.labelField + (cn.showText ? '（已显示）' : '（未显示）'), true);
      }, { okText: '应用' });
  }

  // ---------- 套合配准 / 图层裁剪 ----------
  function transformLayerCoords(arr, fn) {
    arr.forEach(function (f) {
      if (typeof f.lng === 'number' && typeof f.lat === 'number') {
        var o = fn(f.lng, f.lat); f.lng = o.lng; f.lat = o.lat;
      }
      if (Array.isArray(f.points)) f.points.forEach(function (p) {
        var o2 = fn(Number(p.lng), Number(p.lat)); p.lng = o2.lng; p.lat = o2.lat;
      });
      if (f.center && typeof f.center.lng === 'number') {
        var o3 = fn(f.center.lng, f.center.lat); f.center.lng = o3.lng; f.center.lat = o3.lat;
      }
      clearGeoCache(f);
    });
    bumpFeatVer();
  }
  // 坐标变化后清掉几何缓存（包围盒 / 扇区半径 / 上次缩放系数）
  function clearGeoCache(f) { if (!f) return; delete f._bb; delete f._sr; delete f._sk; }
  function georeferenceLayer(cn) {
    var arr = layerFeaturesDeep(cn.id);
    if (!arr.length) { setStatus('该图层暂无可配准的图元', false); return; }
    var html = '<div class="cd-note">用两组同名控制点做「平移 + 旋转 + 等比缩放」相似变换，把图纸坐标 X/Y 套合到地图经纬度。变换作用于本图层全部图元坐标，可用 Ctrl+Z 撤销。</div>' +
      '<div class="cd-title">控制点 1（图纸 → 地图）</div><div class="cd-grid2">' +
      cdCell('cdX1', '图纸 X', '0') + cdCell('cdY1', '图纸 Y', '0') +
      cdCell('cdLng1', '目标经度', '115.850000') + cdCell('cdLat1', '目标纬度', '28.680000') + '</div>' +
      '<div class="cd-title">控制点 2（图纸 → 地图）</div><div class="cd-grid2">' +
      cdCell('cdX2', '图纸 X', '1000') + cdCell('cdY2', '图纸 Y', '0') +
      cdCell('cdLng2', '目标经度', '115.950000') + cdCell('cdLat2', '目标纬度', '28.680000') + '</div>';
    openCtxDialog('套合配准 — ' + cn.name, html, function () {
      var ids = ['cdX1', 'cdY1', 'cdLng1', 'cdLat1', 'cdX2', 'cdY2', 'cdLng2', 'cdLat2'], p = {};
      for (var i = 0; i < ids.length; i++) {
        p[ids[i].slice(2).toLowerCase()] = Number(($(ids[i]) || {}).value);
        if (!isFinite(p[ids[i].slice(2).toLowerCase()])) { setStatus('控制点数值无效：' + ids[i], false); return false; }
      }
      var dx = p.x2 - p.x1, dy = p.y2 - p.y1, dLng = p.lng2 - p.lng1, dLat = p.lat2 - p.lat1;
      var srcLen = Math.sqrt(dx * dx + dy * dy), dstLen = Math.sqrt(dLng * dLng + dLat * dLat);
      if (srcLen < 1e-9 || dstLen < 1e-9) { setStatus('两组控制点不能重合', false); return false; }
      var sc = dstLen / srcLen, ang = Math.atan2(dLat, dLng) - Math.atan2(dy, dx);
      var cs = Math.cos(ang) * sc, sn = Math.sin(ang) * sc;
      pushHistory();
      transformLayerCoords(arr, function (lng, lat) {
        var u = lng - p.x1, v = lat - p.y1;
        return { lng: p.lng1 + u * cs - v * sn, lat: p.lat1 + u * sn + v * cs };
      });
      redrawAll(); renderLayerTree(); refreshFeatures(); renderProperty();
      setStatus('套合配准完成：' + arr.length + ' 个图元，缩放 ' + sc.toFixed(6) + '，旋转 ' + (ang * 180 / Math.PI).toFixed(2) + '°', true);
    }, { okText: '开始配准', note: '局部相似变换 · 可撤销' });
  }
  function ctxIsPoint(f) {
    return f.kind === 'point' || f.kind === 'text' || f.kind === 'label' || f.kind === 'bssite' || f.kind === 'marker' ||
      (!Array.isArray(f.points) && typeof f.lng === 'number');
  }
  function ctxIsArea(f) {
    return f.kind === 'polygon' || f.kind === 'bssector' || f.kind === 'circle' || f.kind === 'rect';
  }
  function ctxCenter(f) {
    if (ctxIsPoint(f)) return { lng: Number(f.lng), lat: Number(f.lat) };
    var pts = f.points || [];
    if (!pts.length) return null;
    var sLng = 0, sLat = 0;
    pts.forEach(function (p) { sLng += Number(p.lng); sLat += Number(p.lat); });
    return { lng: sLng / pts.length, lat: sLat / pts.length };
  }
  function ctxBounds(feats) {
    var b = { minLng: 180, maxLng: -180, minLat: 90, maxLat: -90 }, n = 0;
    feats.forEach(function (f) {
      var pts = ctxIsPoint(f) ? [{ lng: f.lng, lat: f.lat }] : (f.points || []);
      pts.forEach(function (p) {
        if (!isFinite(Number(p.lng)) || !isFinite(Number(p.lat))) return;
        b.minLng = Math.min(b.minLng, Number(p.lng)); b.maxLng = Math.max(b.maxLng, Number(p.lng));
        b.minLat = Math.min(b.minLat, Number(p.lat)); b.maxLat = Math.max(b.maxLat, Number(p.lat)); n++;
      });
    });
    return n ? b : null;
  }
  function ctxInPoly(lng, lat, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = Number(poly[i].lng), yi = Number(poly[i].lat), xj = Number(poly[j].lng), yj = Number(poly[j].lat);
      if (((yi > lat) !== (yj > lat)) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function clipLayerDialog(cn) {
    var arr = layerFeaturesDeep(cn.id);
    if (!arr.length) { setStatus('该图层暂无可裁剪的图元', false); return; }
    var others = state.layers.customNodes.filter(function (c) {
      return c.type === 'layer' && !isSysLayer(c) && String(c.id) !== String(cn.id) && layerFeaturesDeep(c.id).length;
    });
    var opts = '<option value="__view">当前视野范围</option>' + others.map(function (c) {
      return '<option value="' + ctxAttr(c.id) + '">' + escHtml(c.name) + '</option>';
    }).join('');
    openCtxDialog('图层裁剪 — ' + cn.name,
      '<div class="cd-note">按另一个图层的范围（面要素多边形 / 外接矩形）或当前视野裁剪本图层要素，按要素中心点判定。删除的图元可用 Ctrl+Z 撤销。</div>' +
      '<div class="cd-grid"><label>裁剪范围</label><select id="cdClipSrc">' + opts + '</select>' +
      '<label>保留方式</label><select id="cdClipKeep"><option value="inside">保留范围内</option><option value="outside">保留范围外</option></select></div>',
      function () {
        var src = $('cdClipSrc').value, keep = $('cdClipKeep').value, box = null, poly = null;
        if (src === '__view') {
          if (!state.map) { setStatus('地图尚未就绪', false); return false; }
          var b = state.map.getBounds(); if (!b) { setStatus('无法读取当前视野', false); return false; }
          var sw = b.getSouthWest(), ne = b.getNorthEast();
          box = { minLng: sw.getLng(), maxLng: ne.getLng(), minLat: sw.getLat(), maxLat: ne.getLat() };
        } else {
          var cl = layerFeaturesDeep(src);
          var area = cl.find(function (f) { return ctxIsArea(f) && (f.points || []).length >= 3; });
          if (area) poly = area.points;
          else box = ctxBounds(cl);
          if (!poly && !box) { setStatus('裁剪范围图层没有有效坐标', false); return false; }
        }
        function inside(f) {
          var c = ctxCenter(f); if (!c || !isFinite(c.lng) || !isFinite(c.lat)) return true;
          if (poly) return ctxInPoly(c.lng, c.lat, poly);
          return c.lng >= box.minLng && c.lng <= box.maxLng && c.lat >= box.minLat && c.lat <= box.maxLat;
        }
        var removed = 0, snap = snapshotFeatures().filter(function (f) {
          if (!cn || String(f.layerId) !== String(cn.id)) return true;
          var yes = inside(f) === (keep === 'inside');
          if (!yes) removed++;
          return yes;
        });
        pushHistory(); restoreFeatures(snap, true); renderLayerTree();
        setStatus('图层裁剪完成：保留 ' + (arr.length - removed) + ' 个，移除 ' + removed + ' 个图元', true);
      }, { okText: '开始裁剪', note: '按要素中心点判定' });
  }

  // ---------- 导出矢量 / 栅格图片 / 存档 ----------
  function exportVectorDialog(cn, arrOverride, nameOverride) {
    var arr = arrOverride || (cn ? layerFeaturesDeep(cn.id) : state.features);
    if (!arr.length) { setStatus('暂无可导出的矢量要素', false); return; }
    var name = nameOverride || (cn ? cn.name : '全部矢量');
    openCtxDialog('导出矢量(文件) — ' + name,
      '<div class="cd-note">按 MobileMap「导出矢量(文件)」选择格式导出本图层要素及其全部属性字段；不含底图瓦片。</div>' +
      '<div class="cd-grid"><label>文件格式</label><select id="cdExpFmt"><option value="geojson">GeoJSON (.geojson)</option><option value="kml">KML (.kml)</option><option value="csv">CSV 属性表 (.csv)</option></select>' +
      '<label>文件名</label><input id="cdExpName" type="text" value="' + ctxAttr(safeFileName(name)) + '"></div>',
      async function () {
        var fmt = $('cdExpFmt').value, safe = safeFileName($('cdExpName').value || name);
        var fc = arr.map(featureToGeoJSON);
        var content = fmt === 'kml' ? window.Formats.toKML(fc) : (fmt === 'csv' ? window.Formats.toCSV(fc) : window.Formats.toGeoJSON(fc));
        var r = await window.desktop.fileSave({ content: content, defaultName: safe + '.' + (fmt === 'geojson' ? 'geojson' : fmt) });
        if (r && r.ok) setStatus('已导出 ' + arr.length + ' 个要素（' + fmt.toUpperCase() + '）：' + (r.filePath || ''), true);
        else setStatus('导出已取消', false);
      }, { okText: '导出' });
  }
  function renderLayerCanvas(arr, cn, name, opts) {
    opts = opts || {};
    var b = ctxBounds(arr);
    if (!b) return null;
    var padLng = Math.max((b.maxLng - b.minLng) * 0.08, 0.0005), padLat = Math.max((b.maxLat - b.minLat) * 0.08, 0.0005);
    b.minLng -= padLng; b.maxLng += padLng; b.minLat -= padLat; b.maxLat += padLat;
    var W = Number(opts.width) || 1200;
    var spanLng = Math.max(b.maxLng - b.minLng, 0.0005), spanLat = Math.max(b.maxLat - b.minLat, 0.0005);
    var H = Math.max(320, Math.min(1800, Math.round(W * spanLat / spanLng)));
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#eef1f5'; g.lineWidth = 1;
    for (var gi = 1; gi < 10; gi++) {
      g.beginPath(); g.moveTo(W * gi / 10, 0); g.lineTo(W * gi / 10, H); g.stroke();
      g.beginPath(); g.moveTo(0, H * gi / 10); g.lineTo(W, H * gi / 10); g.stroke();
    }
    function X(lng) { return (lng - b.minLng) / (b.maxLng - b.minLng) * W; }
    function Y(lat) { return H - (lat - b.minLat) / (b.maxLat - b.minLat) * H; }
    var labelMode = opts.label || 'auto';
    arr.forEach(function (f) {
      var st = layerStyleOf(f), pts = ctxIsPoint(f) ? [{ lng: f.lng, lat: f.lat }] : (f.points || []);
      if (!pts.length) return;
      g.strokeStyle = st.color || '#1a73e8'; g.fillStyle = st.fillColor || st.color || '#1a73e8';
      g.lineWidth = Number(st.weight) || 2;
      if (ctxIsPoint(f)) {
        g.globalAlpha = 0.9; g.beginPath(); g.arc(X(pts[0].lng), Y(pts[0].lat), 4.5, 0, Math.PI * 2); g.fill();
      } else {
        g.beginPath();
        pts.forEach(function (p, i) { i ? g.lineTo(X(p.lng), Y(p.lat)) : g.moveTo(X(p.lng), Y(p.lat)); });
        if (ctxIsArea(f)) {
          g.closePath(); g.globalAlpha = Math.max(0.08, Number(st.fillOpacity) || 0.2); g.fill();
          g.globalAlpha = 0.9; g.stroke();
        } else { g.globalAlpha = 0.9; g.stroke(); }
      }
      var show = labelMode === 'yes' || (labelMode === 'auto' && cn && cn.showText);
      if (show) {
        var t = layerLabelText(f) || String(f.name || '');
        // 导出画布是白底，默认白字要补黑描边，否则导出图上名字看不见
        if (t) {
          g.globalAlpha = 1; g.font = '12px sans-serif';
          var lx = X(pts[0].lng) + 7, ly = Y(pts[0].lat) - 7;
          g.lineWidth = 2.5; g.strokeStyle = '#000'; g.strokeText(t, lx, ly);
          g.fillStyle = normalizeTextColor(st.fontColor) || '#ffffff'; g.fillText(t, lx, ly);
        }
      }
    });
    g.globalAlpha = 1; g.fillStyle = '#1f2937'; g.font = 'bold 15px sans-serif';
    g.fillText(name + '　|　' + arr.length + ' 个要素　|　' + new Date().toLocaleString('zh-CN'), 16, 26);
    g.font = '11px sans-serif'; g.fillStyle = '#6b7280';
    g.fillText(b.minLng.toFixed(5) + ', ' + b.minLat.toFixed(5) + ' ~ ' + b.maxLng.toFixed(5) + ', ' + b.maxLat.toFixed(5), 16, H - 14);
    return cv.toDataURL('image/png');
  }
  function exportRasterImage(cn, arrOverride, nameOverride) {
    var arr = arrOverride || (cn ? layerFeaturesDeep(cn.id) : state.features);
    if (!arr.length) { setStatus('暂无可导出的图元', false); return; }
    var name = nameOverride || (cn ? cn.name : '全部矢量');
    openCtxDialog('导出栅格(图片) — ' + name,
      '<div class="cd-note">把本图层要素栅格化为 PNG 图片（白底 + 坐标网格 + 图元符号），仅绘制自有矢量数据，不截取也不缓存第三方地图瓦片。</div>' +
      '<div class="cd-grid"><label>图片宽度</label><select id="cdImgW"><option value="1200">1200 px（推荐）</option><option value="1600">1600 px</option><option value="800">800 px</option></select>' +
      '<label>绘制图元名称</label><select id="cdImgLabel"><option value="auto">跟随图层设置</option><option value="yes">强制绘制</option><option value="no">不绘制</option></select></div>',
      async function () {
        var dataUrl = renderLayerCanvas(arr, cn, name, {
          width: Number($('cdImgW').value) || 1200, label: $('cdImgLabel').value
        });
        if (!dataUrl) { setStatus('要素无有效坐标，无法生成图片', false); return false; }
        var r = await window.desktop.fileSaveBinary({ dataUrl: dataUrl, defaultName: 'layer-' + safeFileName(name) + '.png' });
        if (r && r.ok) setStatus('已导出栅格图片：' + (r.filePath || ''), true);
        else setStatus('图片导出已取消', false);
      }, { okText: '生成图片' });
  }
  function buildLayerArchivePayload(cn, kind, arrOverride, nameOverride) {
    var arr = arrOverride || (cn ? layerFeaturesDeep(cn.id) : state.features);
    var attachments = [];
    arr.forEach(function (f) {
      (f.attachments || []).forEach(function (path, i) {
        attachments.push({ feature: f.name || f.id, field: '附件' + (i + 1), path: path });
      });
      Object.keys(f.attrs || {}).forEach(function (k) {
        var v = String(f.attrs[k] == null ? '' : f.attrs[k]);
        if (/照片|图片|附件|文件|photo|image|file|attach/i.test(k) || /\.(jpg|jpeg|png|gif|pdf|zip|docx?|xlsx?)$/i.test(v)) {
          attachments.push({ feature: f.name || f.id, field: k, path: v });
        }
      });
    });
    return {
      app: 'GeoMapperDesktop', type: 'layer-archive',
      target: kind, exportedAt: new Date().toISOString(),
      layer: cn ? JSON.parse(JSON.stringify(cn)) : null,
      layers: state.layers.customNodes.filter(function (c) { return !isSysLayer(c); })
        .map(function (c) { return JSON.parse(JSON.stringify(c)); }),
      features: arr.filter(function (f) { return !isSysLayer(findLayerNode(f.layerId)); })
        .map(function (f) { return JSON.parse(JSON.stringify(stripFeature(f))); }),
      attachments: attachments,
      note: '纯本地导出：不含天地图瓦片、密钥或任何云端数据；照片/附件仅记录字段路径，不复制文件。'
    };
  }
  function exportLayerArchive(cn, kind, arrOverride, nameOverride) {
    var arr = arrOverride || (cn ? layerFeaturesDeep(cn.id) : state.features);
    var name = nameOverride || (cn ? cn.name : '全部矢量');
    var payload = buildLayerArchivePayload(cn, kind, arrOverride, nameOverride);
    var suffix = '存档';
    return window.desktop.fileSave({
      content: JSON.stringify(payload, null, 2),
      defaultName: safeFileName(name) + '-' + suffix + '.json'
    }).then(function (r) {
      if (r && r.ok) setStatus('已生成' + suffix + '：' + arr.length + ' 个要素 / ' + payload.attachments.length + ' 条附件路径', true);
      else setStatus('已取消生成' + suffix, false);
      return r;
    });
  }
  function ctxRename(target) {
    if (!target) return;
    var obj = target.kind === 'feat' ? findFeature(target.id) : findLayerNode(target.id);
    if (!obj) return;
    askName(target.kind === 'feat' ? '重命名图元' : '重命名图层 / 分组', obj.name || '', function (v) {
      pushHistory();
      obj.name = v; renderLayerTree(); refreshFeatures(); renderProperty();
      setStatus('已重命名为：' + v, true);
    });
  }
  function ctxNewNode(type) {
    var t = ctxTarget, parentId = null;
    if (t && t.kind === 'group') parentId = t.id;
    else if (t && t.kind === 'layer') parentId = (findLayerNode(t.id) || {}).parentId || null;
    ensureDefaultLayer();
    askName(type === 'group' ? '新建分组名称' : '新建图层名称', type === 'group' ? '新建分组' : '新建图层', function (v) {
      var cn = newLayerNode(type, v, parentId);
      setStatus('已新建' + (type === 'group' ? '分组' : '图层') + '「' + cn.name + '」', true);
    });
  }
  function newLayerNode(type, name, parentId, opts) {
    if (!(opts && opts.history === false)) pushHistory();
    ensureDefaultLayer();
    var L = state.layers, id = 'c' + (++state.fidSeq);
    var cn = {
      id: id, type: type, name: name || (type === 'group' ? '新建分组' : '新建图层'),
      visible: true, open: true, parentId: parentId || null, opacity: 100,
      style: {}, colorBy: 'single', showText: false, labelField: 'name', expr: '',
      fontColor: '#ffffff', fontSize: 12, filter: '', createdAt: Date.now()
    };
    L.customNodes.push(cn);
    if (type === 'layer') L.activeLayerId = id;
    L.selectedLayerId = String(id);
    renderLayerTree(); refreshFeatures();
    return cn;
  }
  // 批量移除图元：数万条时不能逐条走 removeFeature（每条都会全量刷新，界面会卡死）
  function dropFeatures(list) {
    if (!list || !list.length) return;
    var ids = {};
    list.forEach(function (f) { ids[String(f.id)] = 1; });
    // 不能在这里关掉 canvas 模式：clearAll 清空全部要素时关掉没问题，
    // 但删除单个图层后剩余图元仍需 canvas 批量绘制。一旦关掉，后续 redrawAll()
    // 会为剩余数万图元逐个重建天地图原生叠层（DOM），地图会直接卡死。
    if (!state.canvasMode) list.forEach(removeOverlays);
    state.features = state.features.filter(function (f) { return !ids[String(f.id)]; });
    if (ids[String(state.layers.selected)]) {
      state.layers.selected = null;
      if (state.selOverlay) { try { state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    }
    state.layers.selectedNode = null;
    bumpFeatVer();
  }
  function ctxDelete(target) {
    if (!target) return;
    if (target.kind === 'feat') { var idx = featureIndex(target.id); if (idx >= 0) removeFeature(idx); return; }
    if (target.kind === 'orphan') {
      // 「未分组」是视图自动生成的虚拟分组：删的是这一类无归属图元，不是删图层节点
      var victims = state.features.filter(function (f) {
        return !findLayerNode(f.layerId) && featureGroupKey(f) === target.group;
      });
      if (!victims.length) { setStatus('当前没有可删除的未分组图元', false); return; }
      pushHistoryShallow();
      dropFeatures(victims);
      redrawAll(); renderLayerTree(); refreshFeatures(); renderProperty(); renderAnalysis(); renderBandLegend();
      setStatus('已删除 ' + victims.length + ' 个未分组图元（Ctrl+Z 可撤销）', true);
      return;
    }
    if (target.kind === 'layer' || target.kind === 'group') {
      var cn = findLayerNode(target.id); if (!cn) return;
      var kids = layerFeaturesDeep(cn.id);
      // 删除图层即默认连其中的图元一起删除，不再弹确认框
      var dropKids = kids.length > 0;
      pushHistoryShallow();
      state.layers.customNodes = state.layers.customNodes.filter(function (c) {
        return String(c.id) !== String(cn.id) && !isDescendantLayer(cn.id, c.id);
      });
      // 原来先把 layerId 改成 activeLayerId、再删节点；若活动图层正好是要删的图层，
      // 图元就指向了不存在的图层，被图层树当成「未分组」孤儿显示且无法删除。
      var remain = state.layers.customNodes.filter(function (c) {
        return c.type === 'layer' && !isSysLayer(c) && String(c.id) !== String(cn.id) && !isDescendantLayer(cn.id, c.id);
      });
      // 优先沿用原活动图层（若它没被一起删掉），否则取第一个剩余图层
      var host = findLayerNode(state.layers.activeLayerId);
      if (!host || host.type !== 'layer' || isSysLayer(host) ||
          String(host.id) === String(cn.id) || isDescendantLayer(cn.id, host.id)) host = remain[0] || null;
      // 图元随图层一起删除，不再改写 layerId，也就不会产生「未分组」孤儿
      if (dropKids) dropFeatures(kids);
      if (!findLayerNode(state.layers.activeLayerId)) state.layers.activeLayerId = host ? host.id : null;
      if (String(state.layers.selectedLayerId) === String(cn.id)) state.layers.selectedLayerId = null;
      redrawAll(); renderLayerTree(); refreshFeatures(); renderProperty(); renderAnalysis(); renderBandLegend();
      setStatus('已删除' + (cn.type === 'group' ? '分组' : '图层') + '「' + cn.name + '」' +
        (dropKids ? '及其中 ' + kids.length + ' 个图元' : ''), true);
      return;
    }
    if (target.kind === 'vectorRoot') {
      if (!state.features.length) { setStatus('暂无矢量要素可删除', false); return; }
      clearAll(); setStatus('已删除所有矢量要素（Ctrl+Z 可撤销）', true);
      return;
    }
    if (target.kind === 'raster') {
      var rasterNodes = state.layers.customNodes.filter(function (c) {
        return String(c.parentId || '') === String(RASTER_PARENT) || isDescendantLayer(RASTER_PARENT, c.id);
      });
      var rasterFeats = layerFeaturesDeep(RASTER_PARENT);
      if (!rasterNodes.length && !rasterFeats.length) { setStatus('栅格图层为空', true); return; }
      pushHistoryShallow();
      var dropNodeIds = {}; rasterNodes.forEach(function (c) { dropNodeIds[String(c.id)] = 1; });
      state.layers.customNodes = state.layers.customNodes.filter(function (c) { return !dropNodeIds[String(c.id)]; });
      if (rasterFeats.length) dropFeatures(rasterFeats);
      redrawAll(); renderLayerTree(); refreshFeatures(); renderProperty(); renderAnalysis(); renderBandLegend();
      setStatus('已清空栅格图层及其中 ' + rasterFeats.length + ' 个图元（Ctrl+Z 可撤销）', true);
    }
  }
  function clearCache() {
    try {
      if (window.localStorage) Object.keys(localStorage).filter(function (k) { return k.indexOf('gm_cache_') === 0; }).forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
    renderLayerTree(); if (state.map) applySource(state.source);
    setStatus('缓存已清除，图层已刷新', true);
  }
  function moveTarget(target, delta) {
    if (!target) return;
    var arr = target.kind === 'feat' ? state.features : state.layers.customNodes;
    var id = String(target.id);
    var i = arr.findIndex(function (x) { return String(x.id) === id; });
    if (i < 0) return;
    var j = delta === 'top' ? 0 : (delta === 'bottom' ? arr.length - 1 : i + delta);
    if (j < 0 || j >= arr.length || j === i) return;
    pushHistory();
    var item = arr.splice(i, 1)[0]; arr.splice(j, 0, item);
    redrawAll(); renderLayerTree(); refreshFeatures();
    setStatus(delta === 'top' ? '已置于顶层' : (delta === 'bottom' ? '已置于底层' : (delta < 0 ? '已上移' : '已下移')) + '（叠加顺序已刷新）', true);
  }

  // ---------- 图层定位 / 导出 ----------
  // 按包围盒推算合适的缩放级别：天地图没有 getBoundsZoom，且 setViewport 带动画，
  // 这里按墨卡托分辨率自行计算，配合 centerAndZoom 实现瞬时定位。
  function fitZoomForBounds(b, padRatio) {
    if (!state.map || !b) return 15;
    var sz = state.map.getSize ? state.map.getSize() : null;
    if (!sz || !sz.x || !sz.y) return 15;
    var sw = b.getSouthWest(), ne = b.getNorthEast();
    var latC = (sw.getLat() + ne.getLat()) / 2;
    var cosL = Math.cos(latC * Math.PI / 180);
    var wM = Math.max(1, (ne.getLng() - sw.getLng()) * 111319.49 * cosL);
    var hM = Math.max(1, (ne.getLat() - sw.getLat()) * 110574);
    var pad = padRatio || 0.88;
    var res0 = 156543.03392 * cosL;   // 0 级：米 / 像素
    var zx = Math.log(res0 * sz.x * pad / wM) / Math.LN2;
    var zy = Math.log(res0 * sz.y * pad / hM) / Math.LN2;
    var z = Math.floor(Math.min(zx, zy));
    if (!isFinite(z)) return 15;
    return Math.max(1, Math.min(18, z));
  }
  function zoomToLayer(cnId) {
    var cn = findLayerNode(cnId);
    var arr = cn ? layerFeaturesDeep(cn.id) : state.features;
    if (!state.map || !arr.length) { setStatus('该图层暂无要素可缩放', false); return; }
    var minLng = 180, maxLng = -180, minLat = 90, maxLat = -90, n = 0;
    arr.forEach(function (f) {
      // 用缓存的包围盒做范围统计，避免每次双击都遍历全部顶点（数万扇区约 37 万个点）
      var bb = featureBBox(f);
      if (!bb) return;
      if (bb[0] < minLng) minLng = bb[0];
      if (bb[2] > maxLng) maxLng = bb[2];
      if (bb[1] < minLat) minLat = bb[1];
      if (bb[3] > maxLat) maxLat = bb[3];
      n++;
    });
    if (!n) { setStatus('要素无有效坐标', false); return; }
    var b = new T.LngLatBounds(new T.LngLat(minLng, minLat), new T.LngLat(maxLng, maxLat));
    // 瞬时设置中心与级别（天地图没有 getBoundsZoom，setViewport 是带动画的，跨市缩放会明显等待）
    var zL = fitZoomForBounds(b), cL = b.getCenter();
    if (state.map.centerAndZoom) state.map.centerAndZoom(cL, zL);
    else if (state.map.setViewport) state.map.setViewport(b);
    setStatus('已缩放至' + (cn ? '图层「' + cn.name + '」' : '全部矢量') + '：' + arr.length + ' 个要素', true);
  }
  async function exportLayer(cnId) {
    var cn = findLayerNode(cnId); if (!cn) return;
    var arr = layerFeaturesDeep(cn.id);
    if (!arr.length) { setStatus('该图层暂无可导出的要素', false); return; }
    var fc = arr.map(featureToGeoJSON);
    var safe = String(cn.name).replace(/[\\/:*?"<>|]/g, '_');
    var r = await window.desktop.fileSave({ content: window.Formats.toGeoJSON(fc), defaultName: 'layer-' + safe + '.geojson' });
    if (r && r.ok) setStatus('已导出图层「' + cn.name + '」：' + arr.length + ' 个要素（GeoJSON）', true);
  }

  // ---------- 内联命名输入（避免原生 prompt 阻塞界面） ----------
  var askCb = null;
  function askName(title, defVal, cb) {
    askCb = cb;
    $('lpNewRow').classList.remove('hidden');
    $('lpNewName').value = defVal || '';
    $('lpNewName').placeholder = title || '输入名称，回车确定';
    $('lpNewName').focus(); $('lpNewName').select();
  }
  function closeAskName() { $('lpNewRow').classList.add('hidden'); askCb = null; }
  function confirmAskName() {
    var v = $('lpNewName').value.trim(); if (!v) return;
    var cb = askCb; closeAskName(); if (cb) cb(v);
  }
  function quickRename() {
    if (state.layers.selectedLayerId) { ctxRename({ kind: 'layer', id: state.layers.selectedLayerId }); return; }
    if (state.layers.selected) { ctxRename({ kind: 'feat', id: state.layers.selected }); return; }
    setStatus('请先在图层树中选中一个图层或图元', false);
  }
  // 图层「标注」页改动后下发到下级图元：只在图元没有个性化标注（labelStyle.user）时清掉它的私有样式，
  // 否则旧版写进去的默认值（如白色、12px）会一直压着图层设置，看起来就像“改了没反应”。
  function syncLayerLabelToFeatures(cn) {
    if (!cn) return 0;
    var keys = ['font', 'size', 'color', 'template', 'halo', 'rotation', 'offsetX', 'offsetY', 'align', 'autoWrap', 'flags', 'user'];
    var n = 0;
    layerFeaturesDeep(cn.id).forEach(function (f) {
      var ls = f.labelStyle;
      if (!ls || ls.user) return;
      var hit = false;
      keys.forEach(function (k) { if (ls[k] !== undefined) { delete ls[k]; hit = true; } });
      if (hit) n++;
    });
    return n;
  }
  // 图层级标注开启时，清掉下级图元历史遗留的「单点关闭标注」与聚类隐藏标记。
  // 只在图元没有显式 showUser 标记时清理，用户手工关掉的单点仍然保持关闭。
  function resetLayerLabelOverrides(cn) {
    if (!cn) return 0;
    var arr = layerFeaturesDeep(cn.id), n = 0;
    arr.forEach(function (f) {
      if (f.labelStyle && f.labelStyle.show === false && !f.labelStyle.showUser) {
        delete f.labelStyle.show; n++;
      }
      f._labelHidden = false;
    });
    return n;
  }
  function toggleLayerText(cnId) {
    var cn = findLayerNode(cnId || state.layers.activeLayerId);
    if (!cn) { setStatus('请先选择图层', false); return; }
    pushHistory();
    cn.showText = !cn.showText;
    if (cn.showText) resetLayerLabelOverrides(cn);
    redrawAll(); renderLayerTree();
    setStatus('图层「' + cn.name + '」图元名称已' + (cn.showText ? '显示' : '隐藏'), true);
  }
  function deleteCurrent() {
    if (state.layers.selectedLayerId) {
      var cn = findLayerNode(state.layers.selectedLayerId);
      if (!cn) { setStatus('请先选中图层或图元', false); return; }
      if (!window.confirm('确定删除图层「' + (cn.name || '未命名') + '」及其中所有图元吗？')) return;
      ctxDelete({ kind: 'layer', id: state.layers.selectedLayerId }); return;
    }
    var i = featureIndex(state.layers.selected);
    if (i >= 0) removeFeature(i); else setStatus('请先选中图层或图元', false);
  }

  // ---------- 图层属性对话框：信息 / 标注 / 样式（对照 MobileMap 图层属性） ----------
  var lppSymbolDraft = null;
  var lppAlignValue = 'c';
  var lppLabelFlags = { bold: false, italic: false, underline: false };

  function openLppTab(name) {
    $$('#lppTabs .fp-tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-lptab') === name); });
    $$('#layerPropModal .fp-pane').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-lppane') !== name); });
    if (name === 'style') lppRenderSymbolGrid();
  }
  function lppScaleOptions(sel, value) {
    if (!sel) return;
    sel.innerHTML = '<option value="0">无</option>' + SCALE_STEPS.map(function (s) {
      return '<option value="' + s.den + '">' + s.label + '</option>';
    }).join('');
    sel.value = String(Number(value) || 0);
  }
  function lppSyncScaleUI() {
    var on = $('lppScaleFixed').checked;
    var box = $('layerPropModal').querySelector('.lpp-scale-grid');
    if (box) box.classList.toggle('on', on);
    $('lppMinScale').disabled = !on;
    $('lppMaxScale').disabled = !on;
  }
  function lppSyncAlignUI() {
    var v = lppAlignValue === 'left' ? 'w' : (lppAlignValue === 'right' ? 'e' : (lppAlignValue === 'top' ? 'n' : (lppAlignValue === 'bottom' ? 's' : lppAlignValue)));
    $$('#lppAlign button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-lpalign') === v); });
  }
  function lppKindOf(arr) {
    var hasP = false, hasL = false, hasA = false;
    arr.forEach(function (f) {
      if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') hasP = true;
      else if (f.kind === 'line' || f.kind === 'arrow') hasL = true;
      else hasA = true;
    });
    if (!hasP && !hasL && !hasA) return 'area';
    if (hasP && !hasL && !hasA) return 'point';
    if (hasL && !hasP && !hasA) return 'line';
    return hasA ? 'area' : (hasL ? 'line' : 'point');
  }
  function lppKindText(arr) {
    var k = lppKindOf(arr);
    var extras = [];
    if (k === 'point') return '点';
    if (k === 'line') return '线';
    arr.forEach(function (f) { if (f.kind === 'sector') extras.push('扇区'); });
    return '面' + (extras.length ? '（含扇区）' : '');
  }
  function lppBoundsText(arr) {
    var minLng = 180, maxLng = -180, minLat = 90, maxLat = -90, n = 0;
    arr.forEach(function (f) {
      var pts = (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') ? [{ lng: f.lng, lat: f.lat }] : (f.points || []);
      pts.forEach(function (p) {
        if (typeof p.lng !== 'number' || !isFinite(p.lng) || !isFinite(p.lat)) return;
        minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
        minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat); n++;
      });
    });
    if (!n) return '—';
    return minLng.toFixed(5) + ', ' + minLat.toFixed(5) + ' ~ ' + maxLng.toFixed(5) + ', ' + maxLat.toFixed(5);
  }
  // 图层数据量：抽样 120 条估平均大小再乘总数，十万级图元也不卡
  function formatBytes(n) {
    var v = Number(n) || 0;
    if (v < 1024) return v.toFixed(0) + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(2) + ' K';
    return (v / 1024 / 1024).toFixed(2) + ' M';
  }
  function lppApproxSize(arr) {
    if (!arr.length) return '0 B';
    var sample = arr.length > 120 ? arr.slice(0, 120) : arr;
    var bytes = 0;
    try { bytes = JSON.stringify(sample.map(stripFeature)).length * (arr.length / sample.length); } catch (e) { bytes = 0; }
    return formatBytes(bytes);
  }

  // ---------- 样式页符号库（沿用软件自带符号，不走 MobileMap 符号库） ----------
  function lppFilteredSymbols() {
    var group = $('lppSymGroup') ? $('lppSymGroup').value : 'all';
    var kw = ($('lppSymSearch') ? $('lppSymSearch').value : '').trim().toLowerCase();
    return SYMBOL_SHAPES.filter(function (s) {
      if (group !== 'all' && s.group !== group) return false;
      if (kw && (s.name + ' ' + s.id).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
  }
  function lppDefaultSymbol() {
    return normalizeSymbol({ shape: 'pin-red', color: '#ea4335', size: 30, fill: true, opacity: 100, rotation: 0 });
  }
  function lppRenderSymbolGrid() {
    var grid = $('lppSymGrid'); if (!grid) return;
    var list = $('lppSymListView') && $('lppSymListView').classList.contains('on');
    grid.className = 'lpp-sym-grid' + (list ? ' list' : '');
    var items = lppFilteredSymbols();
    grid.innerHTML = items.length ? items.map(function (s) {
      var uri = symbolSvgDataUri({ shape: s.id, color: s.color || SYMBOL_DEFAULT_COLOR, size: 26, opacity: 100, fill: true, rotation: 0 });
      return '<button type="button" data-symbol="' + s.id + '" title="' + escHtml(s.name) + '">' +
        '<img src="' + uri + '" alt="' + escHtml(s.name) + '"><span>' + escHtml(s.name) + '</span></button>';
    }).join('') : '<div class="bm-empty-hint">没有匹配的符号</div>';
    lppMarkSymGrid(lppSymbolDraft ? lppSymbolDraft.shape : 'pin-red');
  }
  function lppMarkSymGrid(shape) {
    var grid = $('lppSymGrid'); if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll('button[data-symbol]'), function (b) {
      b.classList.toggle('sel', b.getAttribute('data-symbol') === shape);
    });
  }
  function lppRenderSymbolPreview() {
    var box = $('lppSymPreview'); if (!box) return;
    var sym = lppCurrentSymbol();
    var uri = symbolSvgDataUri(Object.assign({}, sym, { size: 56 }));
    box.innerHTML = '<img src="' + uri + '" alt="当前符号">';
    var op = sym && isFinite(sym.opacity) ? sym.opacity : 100;
    $('lppSymOpacityVal').textContent = Math.round(op) + '%';
  }
  function lppCurrentSymbol() {
    var sel = $('lppSymGrid') ? $('lppSymGrid').querySelector('button.sel') : null;
    var base = lppSymbolDraft || {};
    var rawOpacity = $('lppSymOpacity').value;
    return normalizeSymbol({
      shape: sel ? sel.getAttribute('data-symbol') : (base.shape || 'pin-red'),
      color: $('lppSymColor').value, size: Number($('lppSymSize').value) || 30,
      opacity: rawOpacity === '' ? 100 : Number(rawOpacity),
      fill: $('lppSymFill').checked,
      rotation: Number($('lppSymRotation').value) || 0,
      offsetX: base.offsetX || 0, offsetY: base.offsetY || 0
    }) || lppDefaultSymbol();
  }
  function lppSetSymbolDraft(d) {
    var s = normalizeSymbol(d) || lppDefaultSymbol();
    lppSymbolDraft = s;
    $('lppSymColor').value = s.color;
    $('lppSymSize').value = s.size;
    $('lppSymOpacity').value = s.opacity;
    $('lppSymFill').checked = s.fill !== false;
    $('lppSymRotation').value = s.rotation || 0;
    lppMarkSymGrid(s.shape);
    lppRenderSymbolPreview();
  }
  // 标注预览：与地图上实际效果共用同一份样式字段
  function lppUpdatePreview() {
    var el = $('lppLabelPreview'); if (!el) return;
    var cn = findLayerNode(state.layerPropTarget);
    var arr = cn ? layerFeaturesDeep(cn.id) : [];
    var sample = arr[0];
    var txt = '标注Abc';
    if (sample) {
      var savedExpr = cn.expr, savedShow = cn.showText, savedField = cn.labelField;
      cn.expr = $('lppExpr').value; cn.showText = true;
      cn.labelField = $('lppLabelField').value || cn.labelField;
      txt = layerLabelText(sample) || sample.name || '标注Abc';
      cn.expr = savedExpr; cn.showText = savedShow; cn.labelField = savedField;
    }
    el.textContent = txt;
    el.style.fontFamily = $('lppFont').value || 'sans-serif';
    el.style.fontSize = (Number($('lppFontSize').value) || 12) + 'px';
    el.style.color = $('lppFontColor').value || '#fff';
    el.style.fontWeight = lppLabelFlags.bold ? '700' : '400';
    el.style.fontStyle = lppLabelFlags.italic ? 'italic' : 'normal';
    el.style.textDecoration = lppLabelFlags.underline ? 'underline' : 'none';
    el.style.whiteSpace = $('lppWrap').checked ? 'normal' : 'nowrap';
    el.style.maxWidth = '86%';
    var tpl = $('lppFontTpl').value;
    el.style.textShadow = tpl === 'outline' ? '0 0 3px #000,0 0 3px #000' : (tpl === 'shadow' ? '1px 2px 3px #000' : 'none');
    el.style.background = tpl === 'plate' ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.12)';
    el.style.opacity = $('lppShowText').checked ? '1' : '.45';
  }
  function lppFontStyleDialog() {
    openCtxDialog('字体样式',
      '<div class="cd-note">设置图层标注文字的字形（粗体 / 斜体 / 下划线），应用后本图层所有标注生效。</div>' +
      '<label class="fp-check"><input id="cdLfsBold" type="checkbox"' + (lppLabelFlags.bold ? ' checked' : '') + '> 粗体</label>' +
      '<label class="fp-check"><input id="cdLfsItalic" type="checkbox"' + (lppLabelFlags.italic ? ' checked' : '') + '> 斜体</label>' +
      '<label class="fp-check"><input id="cdLfsUnderline" type="checkbox"' + (lppLabelFlags.underline ? ' checked' : '') + '> 下划线</label>',
      function () {
        lppLabelFlags = { bold: $('cdLfsBold').checked, italic: $('cdLfsItalic').checked, underline: $('cdLfsUnderline').checked };
        lppUpdatePreview();
      }, { okText: '应用字形' });
  }
  function fillLabelFields(cn, arr) {
    var sel = $('lppLabelField'); if (!sel) return;
    var keys = ['name', 'text', 'measure', 'type'];
    arr.forEach(function (f) {
      if (f.attrs) Object.keys(f.attrs).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
      if (f.bs && f.bs.legend && keys.indexOf('频段') < 0) keys.push('频段');
    });
    sel.innerHTML = keys.map(function (k) { return '<option value="' + escHtml(k) + '">' + escHtml(k) + '</option>'; }).join('');
    if (keys.indexOf(cn.labelField) < 0) cn.labelField = 'name';
    sel.value = cn.labelField || 'name';
  }
  function updateExprPreview() {
    var cn = findLayerNode(state.layerPropTarget);
    var arr = cn ? layerFeaturesDeep(cn.id) : [];
    var sample = arr[0];
    var el = $('lppExprPreview'); if (!el) return;
    if (!sample) { el.textContent = '（该图层暂无图元，用 [name]、[频段] 等字段编写表达式）'; return; }
    var saved = cn.expr, savedShow = cn.showText;
    cn.expr = $('lppExpr').value; cn.showText = true;
    el.textContent = layerLabelText(sample) || '（空）';
    cn.expr = saved; cn.showText = savedShow;
  }
  function openLayerProp(cnId, tab) {
    ensureDefaultLayer();
    var cn = findLayerNode(cnId || state.layers.selectedLayerId || state.layers.activeLayerId);
    if (!cn) { setStatus('请先选择图层', false); return; }
    state.layerPropTarget = cn.id;
    var arr = layerFeaturesDeep(cn.id);
    var kind = lppKindOf(arr);
    // ---- 信息页 ----
    $('lppTitle').textContent = '图层属性 - ' + cn.name;
    $('lppName').value = cn.name;
    $('lppSize').textContent = lppApproxSize(arr);
    $('lppModified').textContent = new Date(cn.lastModified || cn.createdAt || Date.now()).toLocaleString('zh-CN');
    $('lppCount').textContent = arr.length + ' 个';
    $('lppBounds').textContent = lppBoundsText(arr);
    $('lppKind').textContent = lppKindText(arr);
    $('lppEncoding').value = cn.encoding || 'UTF-8';
    $('lppActive').checked = String(state.layers.activeLayerId) === String(cn.id);
    $('lppScaleAuto').checked = cn.scaleMode !== 'fixed';
    $('lppScaleFixed').checked = cn.scaleMode === 'fixed';
    lppScaleOptions($('lppMinScale'), cn.minScale);
    lppScaleOptions($('lppMaxScale'), cn.maxScale);
    lppSyncScaleUI();
    // ---- 标注页 ----
    var L = Object.assign(defaultLayerLabel(), cn.label || {});
    L.flags = Object.assign({}, defaultLayerLabel().flags, (cn.label && cn.label.flags) || {});
    $('lppKindSel').value = kind;
    $('lppKindSel2').value = kind;
    $('lppShowText').checked = !!cn.showText;
    $('lppFont').value = L.font || 'Microsoft YaHei UI';
    $('lppFontSize').value = cn.fontSize || L.size || 12;
    $('lppFontColor').value = normalizeTextColor(cn.fontColor || L.color) || '#ffffff';
    $('lppFontTpl').value = L.template || '';
    $('lppLeader').checked = !!L.leader;
    $('lppRotation').value = Number(L.rotation) || 0;
    $('lppOffsetX').value = L.offsetX == null ? 0 : Number(L.offsetX);
    $('lppOffsetY').value = L.offsetY == null ? 0 : Number(L.offsetY);
    $('lppWrap').checked = !!L.autoWrap;
    lppAlignValue = L.align || 'c';
    lppLabelFlags = Object.assign({ bold: false, italic: false, underline: false }, L.flags || {});
    lppSyncAlignUI();
    $('lppExpr').value = cn.expr || '';
    $('lppExprRow').classList.toggle('hidden', !cn.expr);
    $('lppOnlyLabel').checked = false;
    fillLabelFields(cn, arr);
    // ---- 样式页 ----
    $('lppColorBy').value = cn.colorBy || 'single';
    var s = cn.style || {};
    $('lppColor').value = s.color || state.config.style.color || '#1a73e8';
    $('lppWeight').value = s.weight || state.config.style.weight || 3;
    $('lppFillColor').value = s.fillColor || state.config.style.fillColor || '#1a73e8';
    $('lppFillOpacity').value = Math.round(Number(s.fillOpacity != null ? s.fillOpacity : 0.18) * 100);
    $('lppOpacity').value = cn.opacity == null ? 100 : cn.opacity;
    $('lppOpacityVal').textContent = $('lppOpacity').value + '%';
    $('lppSectorScale').value = Math.round((cn.sectorScale == null ? 1 : cn.sectorScale) * 100);
    $('lppSectorScaleVal').textContent = $('lppSectorScale').value + '%';
    $('lppRenderMode').value = cn.renderMode || 'feature';
    $('lppBlendMode').value = cn.blendMode || 'normal';
    $('lppSymGroup').value = 'all';
    $('lppSymSearch').value = '';
    $('lppSymIconView').classList.add('on');
    $('lppSymListView').classList.remove('on');
    lppSymbolDraft = normalizeSymbol(cn.symbol) ||
      normalizeSymbol((arr.filter(function (f) { return f.kind === 'point'; })[0] || {}).symbol) || lppDefaultSymbol();
    lppSetSymbolDraft(lppSymbolDraft);
    lppRenderSymbolGrid();
    // 基站 / 栅格图层：隐藏符号、着色方式等样式选择控件，只保留不透明度与混合模式
    var lockKind = styleLockKind(cn);
    var locked = !!lockKind;
    var lockMsg = lockKind === 'raster'
      ? '该图层为栅格图层，使用系统固定样式（按栅格值分级着色），样式不可手动修改。'
      : '该图层为基站图层，使用系统固定样式（站点 / 扇区按频段着色），样式不可手动修改。';
    var stylePane = document.querySelector('[data-lppane="style"]');
    if (stylePane) {
      Array.prototype.forEach.call(stylePane.querySelectorAll('.lpp-grid2, .lpp-sym-wrap, .lpp-style-grid, .lpp-note'), function (el) {
        el.classList.toggle('hidden', locked);
      });
      var rm = $('lppRenderMode');
      if (rm && rm.closest) {
        var rmField = rm.closest('.fp-field');
        if (rmField) rmField.classList.toggle('hidden', locked);
      }
    }
    var lockNote = $('lppBsLockedNote');
    if (lockNote) {
      if (locked) lockNote.textContent = lockMsg;
      lockNote.classList.toggle('hidden', !locked);
    }
    $('lppHint').textContent = locked
      ? lockMsg
      : '双击图层树中的图层可缩放至其全部要素；拖拽图元可改变所属图层。';
    updateExprPreview();
    lppUpdatePreview();
    openLppTab(tab || 'info');
    $('layerPropModal').classList.remove('hidden');
  }
  // 读取表单 → 一份待写入的值（不直接改 cn，便于比较是否有改动）
  function lppReadForm(cn, onlyLabel) {
    var v = { showText: $('lppShowText').checked, labelField: $('lppLabelField').value, expr: $('lppExpr').value.trim() };
    var size = Number($('lppFontSize').value) || 12;
    v.fontColor = $('lppFontColor').value;
    v.fontSize = size;
    v.label = {
      font: $('lppFont').value, size: size, color: v.fontColor,
      template: $('lppFontTpl').value, halo: $('lppFontTpl').value === 'outline',
      rotation: Number($('lppRotation').value) || 0,
      offsetX: Number($('lppOffsetX').value) || 0,
      offsetY: Number($('lppOffsetY').value) || 0,
      align: lppAlignValue, autoWrap: $('lppWrap').checked,
      leader: $('lppLeader').checked,
      flags: Object.assign({}, lppLabelFlags)
    };
    if (onlyLabel) return v;
    v.name = $('lppName').value.trim() || cn.name;
    v.active = $('lppActive').checked;
    v.encoding = $('lppEncoding').value;
    v.scaleMode = $('lppScaleFixed').checked ? 'fixed' : 'auto';
    v.minScale = Number($('lppMinScale').value) || 0;
    v.maxScale = Number($('lppMaxScale').value) || 0;
    if (styleLockKind(cn)) {
      // 基站 / 栅格图层样式控件已隐藏：保留原值，避免隐藏控件的默认值被写回破坏固定配色
      v.colorBy = cn.colorBy;
      v.style = cn.style ? Object.assign({}, cn.style) : {};
      v.opacity = Number($('lppOpacity').value);
      v.sectorScale = cn.sectorScale;
      v.renderMode = cn.renderMode;
      v.blendMode = $('lppBlendMode').value;
      v.symbol = cn.symbol ? Object.assign({}, cn.symbol) : null;
    } else {
      v.colorBy = $('lppColorBy').value;
      v.style = {
        color: $('lppColor').value, weight: Number($('lppWeight').value),
        fillColor: $('lppFillColor').value, fillOpacity: Number($('lppFillOpacity').value) / 100
      };
      v.opacity = Number($('lppOpacity').value);
      v.sectorScale = Number($('lppSectorScale').value) / 100;
      v.renderMode = $('lppRenderMode').value;
      v.blendMode = $('lppBlendMode').value;
      v.symbol = lppCurrentSymbol();
    }
    return v;
  }
  function applyLayerPropValues(cn, v) {
    if (v.name != null) cn.name = v.name;
    if (v.active) state.layers.activeLayerId = cn.id;
    if (v.encoding != null) cn.encoding = v.encoding;
    if (v.scaleMode != null) { cn.scaleMode = v.scaleMode; cn.minScale = v.minScale; cn.maxScale = v.maxScale; }
    if (v.colorBy != null) cn.colorBy = v.colorBy;
    if (v.style) cn.style = Object.assign({}, cn.style || {}, v.style);
    if (v.opacity != null) cn.opacity = v.opacity;
    if (v.sectorScale != null) cn.sectorScale = v.sectorScale;
    if (v.renderMode != null) cn.renderMode = v.renderMode;
    if (v.blendMode != null) cn.blendMode = v.blendMode;
    if (v.symbol) cn.symbol = v.symbol;
    if (v.showText != null) cn.showText = !!v.showText;
    if (v.labelField != null) cn.labelField = v.labelField;
    if (v.expr != null) cn.expr = v.expr;
    if (v.fontColor != null) cn.fontColor = v.fontColor;
    if (v.fontSize != null) cn.fontSize = v.fontSize;
    if (v.label) cn.label = Object.assign({}, cn.label || {}, v.label);
    cn.lastModified = Date.now();
  }
  function lppNodeValues(cn) {
    var L = Object.assign(defaultLayerLabel(), cn.label || {});
    L.flags = Object.assign({ bold: false, italic: false, underline: false }, (cn.label && cn.label.flags) || {});
    return {
      name: cn.name, encoding: cn.encoding || 'UTF-8', scaleMode: cn.scaleMode || 'auto',
      minScale: Number(cn.minScale) || 0, maxScale: Number(cn.maxScale) || 0,
      colorBy: cn.colorBy || 'single', opacity: Number(cn.opacity == null ? 100 : cn.opacity),
      sectorScale: Number(cn.sectorScale == null ? 1 : cn.sectorScale),
      renderMode: cn.renderMode || 'feature', blendMode: cn.blendMode || 'normal',
      symbol: normalizeSymbol(cn.symbol),
      showText: !!cn.showText, labelField: cn.labelField || 'name', expr: cn.expr || '',
      fontColor: cn.fontColor || '', fontSize: cn.fontSize || 12,
      style: cn.style || {},
      label: {
        font: L.font, size: L.size, color: L.color, template: L.template || '',
        rotation: Number(L.rotation) || 0, offsetX: Number(L.offsetX) || 0, offsetY: Number(L.offsetY) || 0,
        align: L.align || 'c', autoWrap: !!L.autoWrap, leader: !!L.leader, flags: L.flags
      }
    };
  }
  function saveLayerProp(close) {
    var cn = findLayerNode(state.layerPropTarget); if (!cn) return;
    var only = $('lppOnlyLabel').checked;
    var v = lppReadForm(cn, only);
    var probe = JSON.parse(JSON.stringify(cn));
    applyLayerPropValues(probe, v);
    var changed = JSON.stringify(lppNodeValues(probe)) !== JSON.stringify(lppNodeValues(cn));
    if (changed) {
      pushHistory();
      applyLayerPropValues(cn, v);
      // 固定样式图层（基站 / 栅格）不做符号下发，避免把系统配色或自带图标冲掉
      if (!styleLockKind(cn)) syncLayerSymbolToFeatures(cn); // 含「恢复默认图标」时的清理，不能只在有新符号时才同步
      // 图层级「文字显示」是总开关：打开时清掉下级图元历史遗留的单点关闭与聚类隐藏，
      // 否则会出现“图层勾了文字显示、地图上的点却没有名称”的情况。
      if (v.showText === true) resetLayerLabelOverrides(cn);
      syncLayerLabelToFeatures(cn);
      applyTextCluster(); // 先算密集聚类标记，再重画，避免首帧用上一次的旧标记
      redrawAll(); renderLayerTree(); refreshFeatures(); renderProperty();
      applyLayerVisibility();
      setStatus('图层属性已' + (close ? '保存' : '应用') + '：' + cn.name, true);
      if (!close) {
        $('lppTitle').textContent = '图层属性 - ' + cn.name;
        $('lppModified').textContent = new Date(cn.lastModified).toLocaleString('zh-CN');
        if (only) { /* 仅改标注，信息/样式页数据不变 */ }
      }
    } else {
      setStatus('图层属性没有变化', true);
    }
    if (close) $('layerPropModal').classList.add('hidden');
  }
  function applyLayerStyleToFeatures() {
    var cn = findLayerNode(state.layerPropTarget); if (!cn) return;
    var lockKind = styleLockKind(cn);
    if (lockKind) {
      setStatus((lockKind === 'raster' ? '栅格图层' : '基站图层') + '使用固定样式，不支持手动应用样式', false);
      return;
    }
    var v = lppReadForm(cn, false);
    pushHistory();
    applyLayerPropValues(cn, v);
    var arr = layerFeaturesDeep(cn.id);
    arr.forEach(function (f) { f.style = Object.assign({}, f.style || {}, cn.style || {}); });
    var symN = syncLayerSymbolToFeatures(cn);
    redrawAll(); renderLayerTree(); renderProperty();
    setStatus('已将图层样式批量应用到 ' + arr.length + ' 个图元' +
      (symN ? '（其中 ' + symN + ' 个点的图标已统一为图层符号）' : ''), true);
  }

  // ---------- 图层属性表 ----------
  function attrTableFeatures() {
    var cn = findLayerNode(state.attrTableTarget);
    var arr = cn ? layerFeaturesDeep(cn.id) : state.features;
    var kw = ($('atSearch').value || '').trim().toLowerCase();
    return kw ? arr.filter(function (f) {
      return (String(f.name || '') + ' ' + JSON.stringify(f.attrs || {})).toLowerCase().indexOf(kw) >= 0;
    }) : arr;
  }
  function renderAttrTable() {
    var body = $('attrTableBody'); if (!body) return;
    var arr = attrTableFeatures();
    if (!arr.length) {
      body.innerHTML = '<tr><td colspan="7" class="at-empty">没有匹配的要素</td></tr>';
      $('atCount').textContent = '共 0 个要素'; return;
    }
    var limit = state.attrTableLimit || 500;
    var shown = arr.slice(0, limit);
    body.innerHTML = shown.map(function (f, i) {
      var coord = (f.kind === 'point' || f.kind === 'text' || f.kind === 'label')
        ? Number(f.lng).toFixed(5) + ', ' + Number(f.lat).toFixed(5)
        : (f.points || []).length + ' 个节点';
      var attrs = Object.keys(f.attrs || {}).filter(function (k) { return String(k).charAt(0) !== '_'; })
        .slice(0, 3).map(function (k) { return k + '=' + f.attrs[k]; }).join('；') || '—';
      if (f.bs && f.bs.legend) attrs = '频段=' + f.bs.legend + '；' + attrs;
      return '<tr data-fid="' + escHtml(f.id) + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td><input class="at-name" value="' + escHtml(f.name || '') + '"></td>' +
        '<td>' + escHtml(GROUP_NAMES[featureGroupKey(f)] || f.kind) + '</td>' +
        '<td>' + escHtml(coord) + '</td>' +
        '<td title="' + escHtml(attrs) + '">' + escHtml(attrs.length > 28 ? attrs.slice(0, 28) + '…' : attrs) + '</td>' +
        '<td><input type="checkbox" class="at-vis"' + (f.visible !== false ? ' checked' : '') + '></td>' +
        '<td><button data-atact="locate" title="定位">📍</button> <button data-atact="del" title="删除">✕</button></td>' +
        '</tr>';
    }).join('');
    if (arr.length > shown.length) {
      body.innerHTML += '<tr><td colspan="7" class="at-empty"><button data-atact="more">再显示 ' + Math.min(500, arr.length - shown.length) + ' 个（剩余 ' + (arr.length - shown.length) + ' 个）</button></td></tr>';
    }
    $('atCount').textContent = '已显示 ' + shown.length + ' / ' + arr.length + ' 个要素（可直接改名称 / 显隐，改动即时生效）';
  }
  function onAttrTableChange(e) {
    var tr = e.target.closest('tr[data-fid]'); if (!tr) return;
    var f = findFeature(tr.getAttribute('data-fid')); if (!f) return;
    if (e.target.classList.contains('at-name')) {
      pushHistory();
      f.name = e.target.value; renderLayerTree(); refreshFeatures(); renderProperty();
      setStatus('属性表：名称已改为 ' + f.name, true);
    } else if (e.target.classList.contains('at-vis')) {
      // 显隐勾选不纳入撤销/重做
      f.visible = e.target.checked; applyLayerVisibility(); renderLayerTree();
      setStatus('属性表：显隐已更新', true);
    }
  }
  function onAttrTableClick(e) {
    var btn = e.target.closest('[data-atact]'); if (!btn) return;
    if (btn.getAttribute('data-atact') === 'more') { state.attrTableLimit = (state.attrTableLimit || 500) + 500; renderAttrTable(); return; }
    var tr = btn.closest('tr[data-fid]'), fid = tr && tr.getAttribute('data-fid');
    if (btn.getAttribute('data-atact') === 'locate') { focusFeature(fid); return; }
    var idx = featureIndex(fid);
    if (idx >= 0) { removeFeature(idx); renderAttrTable(); }
  }
  function openAttrTable(cnId) {
    ensureDefaultLayer();
    state.attrTableTarget = cnId == null ? null : cnId;
    state.attrTableLimit = 500;
    var cn = findLayerNode(state.attrTableTarget);
    $('atTitle').textContent = cn ? cn.name : '全部矢量要素';
    $('atSearch').value = '';
    renderAttrTable();
    $('attrTableModal').classList.remove('hidden');
  }
  async function exportAttrCSV() {
    var arr = attrTableFeatures();
    if (!arr.length) { setStatus('没有可导出的要素', false); return; }
    var r = await window.desktop.fileSave({ content: window.Formats.toCSV(arr.map(featureToGeoJSON)), defaultName: 'layer-attributes.csv' });
    if (r && r.ok) setStatus('属性表已导出 CSV：' + arr.length + ' 个要素', true);
  }

  // ---------- 图层面板交互绑定 ----------
  function syncLayerPanelUI() {
    var dock = $('leftDock');
    dock.classList.toggle('floating', !!state.layers.floating);
    dock.classList.toggle('autohide', state.layers.pinned === false);
    if ($('btnLayerPin')) $('btnLayerPin').classList.toggle('on', state.layers.pinned === false);
    if ($('btnLayerFloat')) $('btnLayerFloat').classList.toggle('on', !!state.layers.floating);
    $$('#layerSearchOpts input[data-sopt]').forEach(function (el) {
      el.checked = state.layers.searchOpts[el.getAttribute('data-sopt')] !== false;
    });
    updateIsolateButton();
  }
  function bindLayerUI() {
    var dock = $('leftDock');
    syncLayerPanelUI();
    $('btnLayerPin').addEventListener('click', function () {
      state.layers.pinned = !state.layers.pinned;
      dock.classList.toggle('autohide', !state.layers.pinned);
      this.classList.toggle('on', !state.layers.pinned);
      setStatus(state.layers.pinned ? '图层面板已固定' : '图层面板改为自动隐藏（鼠标移入展开）', true);
    });
    $('btnLayerFloat').addEventListener('click', function () {
      state.layers.floating = !state.layers.floating;
      dock.classList.toggle('floating', state.layers.floating);
      this.classList.toggle('on', state.layers.floating);
      setStatus(state.layers.floating ? '图层面板已浮动' : '图层面板已停靠', true);
    });
    $('btnLayerSearchGo').addEventListener('click', function (e) {
      e.stopPropagation(); $('layerSearchOpts').classList.toggle('hidden');
    });
    $$('#layerSearchOpts input[data-sopt]').forEach(function (el) {
      el.checked = state.layers.searchOpts[el.getAttribute('data-sopt')] !== false;
      el.addEventListener('change', function () {
        state.layers.searchOpts[el.getAttribute('data-sopt')] = el.checked;
        renderLayerTree();
      });
    });
    $('btnLayerSearchIsolate').addEventListener('click', toggleIsolateSearchResults);
    $('btnLayerSearchClear').addEventListener('click', function () {
      // 清除过滤时顺带还原「仅显示搜索到的图元」取消掉的勾选，避免用户以为数据丢了
      restoreIsolatedSearch(true);
      $('layerSearch').value = '';
      state.layers.customNodes.forEach(function (c) { c.filter = ''; });
      renderLayerTree(); setStatus('已清除全部图层过滤', true);
    });
    updateIsolateButton();
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#layerSearchOpts') && !e.target.closest('#btnLayerSearchGo'))
        $('layerSearchOpts').classList.add('hidden');
    });
    $('layerTree').addEventListener('dblclick', onLayerTreeDblClick);
    $('layerTree').addEventListener('dragstart', onLayerTreeDragStart);
    $('layerTree').addEventListener('dragover', onLayerTreeDragOver);
    $('layerTree').addEventListener('dragleave', onLayerTreeDragLeave);
    $('layerTree').addEventListener('drop', onLayerTreeDrop);
    $('layerTree').addEventListener('dragend', onLayerTreeDragEnd);

    $('lpNewOk').addEventListener('click', confirmAskName);
    $('lpNewCancel').addEventListener('click', closeAskName);
    $('lpNewName').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); confirmAskName(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeAskName(); }
    });

    $$('#lppTabs .fp-tab').forEach(function (b) {
      b.addEventListener('click', function () { openLppTab(b.getAttribute('data-lptab')); });
    });
    $('lppClose').addEventListener('click', function () { $('layerPropModal').classList.add('hidden'); });
    $('lppCancel').addEventListener('click', function () { $('layerPropModal').classList.add('hidden'); });
    $('lppSave').addEventListener('click', function () { saveLayerProp(true); });
    $('lppApply').addEventListener('click', function () { saveLayerProp(false); });
    $('lppApplyStyle').addEventListener('click', applyLayerStyleToFeatures);
    $('lppOpacity').addEventListener('input', function () { $('lppOpacityVal').textContent = this.value + '%'; });
    $('lppSectorScale').addEventListener('input', function () { $('lppSectorScaleVal').textContent = this.value + '%'; });
    $('lppExpr').addEventListener('input', function () { updateExprPreview(); lppUpdatePreview(); });
    $('lppLabelField').addEventListener('change', function () { updateExprPreview(); lppUpdatePreview(); });
    $('lppShowText').addEventListener('change', lppUpdatePreview);
    $('lppExprBtn').addEventListener('click', function () {
      var row = $('lppExprRow');
      row.classList.toggle('hidden');
      if (row.classList.contains('hidden')) { $('lppExpr').value = ''; }
      else $('lppExpr').focus();
      updateExprPreview(); lppUpdatePreview();
    });
    ['lppScaleAuto', 'lppScaleFixed'].forEach(function (id) { $(id).addEventListener('change', lppSyncScaleUI); });
    $$('#lppAlign button').forEach(function (b) {
      b.addEventListener('click', function () {
        lppAlignValue = b.getAttribute('data-lpalign');
        lppSyncAlignUI(); lppUpdatePreview();
      });
    });
    $('lppFontStyle').addEventListener('click', lppFontStyleDialog);
    ['lppFont', 'lppFontSize', 'lppFontColor', 'lppFontTpl', 'lppRotation', 'lppOffsetX', 'lppOffsetY', 'lppWrap', 'lppLeader'].forEach(function (id) {
      $(id).addEventListener('input', lppUpdatePreview);
      $(id).addEventListener('change', lppUpdatePreview);
    });
    $('lppSymGroup').addEventListener('change', lppRenderSymbolGrid);
    $('lppSymSearch').addEventListener('input', lppRenderSymbolGrid);
    $('lppSymIconView').addEventListener('click', function () {
      $('lppSymIconView').classList.add('on'); $('lppSymListView').classList.remove('on'); lppRenderSymbolGrid();
    });
    $('lppSymListView').addEventListener('click', function () {
      $('lppSymListView').classList.add('on'); $('lppSymIconView').classList.remove('on'); lppRenderSymbolGrid();
    });
    $('lppSymGrid').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-symbol]'); if (!b) return;
      var shape = b.getAttribute('data-symbol');
      lppMarkSymGrid(shape);
      // 与独立符号编辑器一致：换图标时同步该图标的默认色，否则选了黄色图标预览仍是旧色
      var sh = symbolById(shape);
      if ($('lppSymColor') && sh && sh.color) $('lppSymColor').value = sh.color;
      // 记住当前草稿，切换分组/搜索重建网格后仍保持选中
      lppSymbolDraft = lppCurrentSymbol();
      lppRenderSymbolPreview();
    });
    ['lppSymColor', 'lppSymSize', 'lppSymOpacity', 'lppSymFill', 'lppSymRotation'].forEach(function (id) {
      $(id).addEventListener('input', lppRenderSymbolPreview);
      $(id).addEventListener('change', lppRenderSymbolPreview);
    });
    $('lppSymReset').addEventListener('click', function () { lppSetSymbolDraft(lppDefaultSymbol()); });
    $('lppSymEdit').addEventListener('click', function () {
      var cn = findLayerNode(state.layerPropTarget); if (!cn) return;
      openSymbolModal({ mode: 'layer', id: cn.id });
    });

    $('atSearch').addEventListener('input', renderAttrTable);
    $('attrTableBody').addEventListener('change', onAttrTableChange);
    $('attrTableBody').addEventListener('click', onAttrTableClick);
    $('atExport').addEventListener('click', exportAttrCSV);
    $('atZoom').addEventListener('click', function () { zoomToLayer(state.attrTableTarget); });
    $('atClose').addEventListener('click', function () { $('attrTableModal').classList.add('hidden'); });
    $('atDone').addEventListener('click', function () { $('attrTableModal').classList.add('hidden'); });
  }

  // ---------- 选择 / 要素操作 ----------
  function findFeature(fid) {
    if (fid == null) return null;
    for (var i = 0; i < state.features.length; i++) if (String(state.features[i].id) === String(fid)) return state.features[i];
    return null;
  }
  function featureIndex(fid) {
    if (fid == null) return -1;
    for (var i = 0; i < state.features.length; i++) if (String(state.features[i].id) === String(fid)) return i;
    return -1;
  }
  // 只改已渲染行的选中高亮，不重建整棵树。数万图元时 renderLayerTree 需要数百毫秒，
  // 每次点击都重建会让“点一下要等一下”，双击也会因为 DOM 被换掉而容易丢事件。
  function syncTreeSelection() {
    var box = $('layerTree'); if (!box) return;
    var L = state.layers, i;
    var prev = box.querySelectorAll('.lp-row.sel');
    for (i = 0; i < prev.length; i++) prev[i].classList.remove('sel');
    var sels = [];
    if (L.selected != null) sels.push('.lp-row[data-fid="' + String(L.selected).replace(/"/g, '\\"') + '"]');
    if (L.selectedNode) sels.push('.lp-row[data-node="' + String(L.selectedNode).replace(/"/g, '\\"') + '"]');
    if (L.selectedLayerId != null) sels.push('.lp-row[data-cnode="' + String(L.selectedLayerId).replace(/"/g, '\\"') + '"]');
    sels.forEach(function (s) {
      var el = null; try { el = box.querySelector(s); } catch (e) { el = null; }
      if (el) el.classList.add('sel');
    });
  }
  function selectFeature(fid, locate) {
    state.layers.selected = fid == null ? null : String(fid);
    state.multiSel = [];
    state.layers.selectedNode = null;
    state.layers.selectedLayerId = null;
    syncTreeSelection(); refreshFeatures(); renderProperty();
    if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
    if (locate) focusFeature(fid);
  }
  // 定位图元：直接设置地图中心（centerAndZoom 是瞬时跳转），
  // 不用 panTo 的平滑平移动画——跨半张地图时动画要一两秒，看起来就像“跳转很慢”。
  // opts.zoom 给出目标缩放级别；不给则保持当前级别，只平移。
  function focusFeature(fid, opts) {
    var f = findFeature(fid); if (!f || !state.map) return;
    var pt = null;
    var isSector = f.kind === 'sector' || f.role === 'sector' || f.group === 'bssector';
    if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') pt = new T.LngLat(f.lng, f.lat);
    // 扇区的 points[0] 就是站点位置（弧段会把包围盒中心拉偏几百米），优先用它
    else if (isSector && f.points && f.points.length) pt = new T.LngLat(f.points[0].lng, f.points[0].lat);
    else if (f.center && typeof f.center.lng === 'number') pt = new T.LngLat(f.center.lng, f.center.lat);
    else {
      var bb = featureBBox(f);
      if (bb) pt = new T.LngLat((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2);
      else if (f.points && f.points.length) pt = new T.LngLat(f.points[0].lng, f.points[0].lat);
    }
    if (!pt) return;
    var cur = state.map.getZoom ? Number(state.map.getZoom()) : 15;
    if (!(cur >= 1 && cur <= 18)) cur = 15;
    var z = (opts && opts.zoom != null) ? Number(opts.zoom) : cur;
    z = Math.max(1, Math.min(18, isFinite(z) ? z : cur));
    if (state.map.centerAndZoom) state.map.centerAndZoom(pt, z);
    else { state.map.setZoom && state.map.setZoom(z); state.map.panTo(pt); }
    if (state.canvasMode) scheduleCanvasRender();
    setStatus('已定位图元：' + (f.name || '未命名') + (z !== cur ? ' · 缩放 ' + z + ' 级' : ''), true);
  }
  // ==================== 地图点击拾取（选中扇区/站点） ====================
  // canvas 模式下所有要素画在一张 pointer-events:none 的画布上，天地图收不到 DOM 事件，
  // 因此这里按"容器像素"自己做命中判断，规则与渲染保持一致：
  //   站点 / 标注：中心 10px 内；扇区：站点中心 sectorMaxPxForZoom 半径内（扇区就是按该半径收缩绘制的）；
  //   线：到折线 7px 内；面：多边形内部。
  // 同时命中多个时，取离图形中心最近的一个，且"站点"比覆盖它的扇区优先。
  function pickFeatureAt(lng, lat) {
    if (!state.map || !window.T) return null;
    ensureSectorStacks();
    var zoom = Number(state.map.getZoom ? state.map.getZoom() : 14);
    if (!isFinite(zoom)) zoom = 14;
    var mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
    if (!(mpp > 0)) mpp = 1;
    var mx = 111320 * Math.cos(lat * Math.PI / 180) / mpp;   // 每度经度的像素数
    var my = 111320 / mpp;                                    // 每度纬度的像素数
    var capPx = state.layers.sectorClamp === false
      ? Infinity
      : sectorMaxPxForZoom(zoom) * (state._canvasStats && state._canvasStats.zoom === zoom ? (state._canvasStats.sizeK || 1) : 1);
    var tolPx = isFinite(capPx) ? capPx + 12 : 1200;   // 关闭自适应时扇区按真实半径绘制，粗筛范围放宽
    var tolLat = tolPx / my, tolLng = tolPx / mx;
    // 扇区只在 13 级以上绘制；画布因图元过多把扇区隐藏时也不该被点中
    var showSector = zoom >= 13;
    var sectorDrawn = !state.canvasMode || !state._canvasStats || state._canvasStats.zoom !== zoom || state._canvasStats.lod !== false;
    function pd(l1, a1, l2, a2) {
      var dx = (l2 - l1) * mx, dy = (a2 - a1) * my;
      return Math.sqrt(dx * dx + dy * dy);
    }
    function segDist(pts, l1, a1) {
      var best = Infinity;
      for (var k = 1; k < pts.length; k++) {
        var ax = (pts[k - 1].lng - l1) * mx, ay = (pts[k - 1].lat - a1) * my;
        var bx = (pts[k].lng - l1) * mx, by = (pts[k].lat - a1) * my;
        var vx = bx - ax, vy = by - ay, len2 = vx * vx + vy * vy;
        var t = len2 > 0 ? Math.max(0, Math.min(1, (-ax * vx - ay * vy) / len2)) : 0;
        var px = ax + vx * t, py = ay + vy * t;
        var d = Math.sqrt(px * px + py * py);
        if (d < best) best = d;
      }
      return best;
    }
    var feats = state.features, best = null, bestScore = Infinity;
    for (var i = 0; i < feats.length; i++) {
      var f = feats[i];
      var isSec = f.kind === 'sector';
      if (isSec && !(showSector && sectorDrawn)) continue;
      if (!featureVisible(f)) continue;
      if (!sectorBandShown(f)) continue;
      var bb = featureBBox(f);
      if (!bb) continue;
      var cx, cy;
      if (isSec && f.points && f.points[0]) { cx = f.points[0].lng; cy = f.points[0].lat; }
      else if (typeof f.lng === 'number' && typeof f.lat === 'number') { cx = f.lng; cy = f.lat; }
      else if (isSec || !f.points || !f.points.length) continue;
      else { cx = (bb[0] + bb[2]) / 2; cy = (bb[1] + bb[3]) / 2; }
      // 粗筛：点击点要落在包围盒（外扩一个扇区半径）内
      if (isSec) {
        if (cx < lng - tolLng || cx > lng + tolLng || cy < lat - tolLat || cy > lat + tolLat) continue;
        var ds = pd(lng, lat, cx, cy);
        // 同心分层后每一层比外圈小，命中半径也要按层收，否则点内层区域会先命中外层兄弟
        var rSec = Math.min(capPx, sectorGeoRadius(f) / mpp) * stackScale(f) + 6;
        if (ds > rSec) continue;
        var score;
        if (isOmniSector(f)) {
          // 室分 360° 全向圆：同址多频段的圆被画成同心环。这里按「点到站心的距离落在哪一环」
          // 决定选中哪个频段——点最里面选最小圆（内层频段），点外圈选半径刚够的那个频段。
          // 渲染半径含图层缩放（室分默认 50%），命中半径必须一致，否则命中范围比画出来的大一圈。
          var rp = Math.min(capPx, sectorGeoRadius(f) / mpp) * stackScale(f) * featureSectorScale(f);
          if (ds > rp + 4) continue;
          if (ds <= rp) {
            // 点落在圆内：半径刚够包住点击点的内层圆获胜（越贴边越内越优先），并压过同址站点点
            score = (rp - ds) * 0.01 - 20;
          } else {
            // 点在所有圆之外（边缘容差内）：由最外层频段接管
            score = 1000 - rp;
          }
        } else {
        // 同一站址通常有 3 个不同方位角的小区叠在一起：按点击方向与扇区中轴线的角差再排一次，
        // 这样点哪一瓣就选哪一瓣，而不是永远选数组里的第一个。
        score = ds;
        if (ds > 1.5 && f.points && f.points.length > 2) {
          var cosL = Math.cos(lat * Math.PI / 180);
          var clickB = Math.atan2((lng - cx) * cosL, (lat - cy)) * 180 / Math.PI;
          clickB = (clickB + 360) % 360;
          var B = f.points, n2 = B.length;
          var b1 = Math.atan2((B[1].lng - cx) * cosL, (B[1].lat - cy)) * 180 / Math.PI;
          var b2 = Math.atan2((B[n2 - 1].lng - cx) * cosL, (B[n2 - 1].lat - cy)) * 180 / Math.PI;
          b1 = (b1 + 360) % 360; b2 = (b2 + 360) % 360;
          var arc = ((b2 - b1 + 540) % 360) - 180;
          var bis = (b1 + arc / 2 + 360) % 360;
          var ad = Math.abs(((clickB - bis + 540) % 360) - 180);
          score = ds * 0.5 + ad;
        }
        } // end non-omni sector
        if (score < bestScore) { bestScore = score; best = f; }
        continue;
      }
      if (bb[2] < lng - tolLng || bb[0] > lng + tolLng || bb[3] < lat - tolLat || bb[1] > lat + tolLat) continue;
      if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') {
        var dp = pd(lng, lat, cx, cy) - 3;   // 站点比同位置的扇区优先
        if (dp <= 10 && dp < bestScore) { bestScore = dp; best = f; }
      } else if (f.kind === 'line' || f.kind === 'arrow') {
        var dl = (f.points && f.points.length >= 2 ? segDist(f.points, lng, lat) : pd(lng, lat, cx, cy)) - 3;
        if (dl <= 7 && dl < bestScore) { bestScore = dl; best = f; }
      } else if (f.points && f.points.length >= 3) {
        if (pointInPolygon({ lng: lng, lat: lat }, f.points)) {
          var di = pd(lng, lat, cx, cy) * 0.6;
          if (di < bestScore) { bestScore = di; best = f; }
        }
      }
    }
    return best;
  }
  // 地图上选中一个图元：右侧属性、底部要素列表、左侧图层树同步，并自动滚到对应行
  function selectFeatureFromMap(f) {
    if (!f) return;
    state.layers.selected = String(f.id);
    state.multiSel = [];
    state.layers.selectedNode = null;
    state.layers.selectedLayerId = null;
    syncTreeSelection();
    refreshFeatures();
    renderProperty();
    if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
    var shown = revealTreeFeature(f);
    setStatus('已选中：' + (f.name || '未命名') + (shown ? '' : '（图层树未展开到该行）'), true);
  }
  // 地图点选入口：同站址同方位的多个载波扇区在屏幕上完全重合，连续点击时在组内轮换，
  // 让用户能逐个选中 2.6G / 二载波60M / 700M，而不是永远只选到最上面那一条。
  function selectFromMapWithCycle(f) {
    var sel = cycleSectorSelection(f);
    selectFeatureFromMap(sel);
    if (isOmniSector(sel)) {
      var ringN = omniSiteMembers(sel).filter(sectorBandShown).length;
      if (ringN > 1) setStatus('已选中：' + (sel.name || '未命名') + '（室分同心环共 ' + ringN +
        ' 个频段，点中心选内层 / 点外圈选对应频段）', true);
      return sel;
    }
    var cyc = state._pickCycle;
    if (cyc && cyc.n > 1 && sel && sel.kind === 'sector') {
      setStatus('已选中：' + (sel.name || '未命名') + '（同址同方位共 ' + cyc.n +
        ' 个载波，当前第 ' + (cyc.i + 1) + ' 个，再点一次轮换）', true);
    }
    return sel;
  }
  function clearMapSelection() {
    var had = state.layers.selected != null || (state.multiSel || []).length > 0;
    state.layers.selected = null;
    state.multiSel = [];
    syncTreeSelection(); renderProperty();
    if (had) refreshFeatures();
    if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
  }

  // ==================== 框选 / 多边形选择（对齐常用地图交互 的四个工具按钮） ====================
  // 多选 = [state.layers.selected] + state.multiSel；主选中仍由 state.layers.selected 承担，
  // 属性面板、定位、图层树「当前行」都以它为准，其余图元只在图上高亮 + 参与批量删除。
  function selectionIdList() {
    var seen = Object.create(null), out = [];
    function push(id) {
      if (id == null) return;
      id = String(id);
      if (seen[id]) return;
      seen[id] = 1; out.push(id);
    }
    if (state.layers.selected != null) push(state.layers.selected);
    (state.multiSel || []).forEach(push);
    // 单条选择是绝大多数情况，直接线性判定即可；批量选择（框选 / Ctrl+A）先用一次哈希表
    // 建出存活 id 集合再过滤，避免 selectionIdList 在每次渲染时退化成 O(n²)。
    if (out.length <= 1) return out.filter(function (id) { return !!findFeature(id); });
    var alive = Object.create(null);
    for (var i = 0; i < state.features.length; i++) alive[String(state.features[i].id)] = 1;
    return out.filter(function (id) { return !!alive[id]; });
  }
  function containerToLngLat(x, y) {
    if (!state.map || !window.T) return null;
    try {
      var ll = state.map.containerPointToLngLat(new T.Point(x, y));
      return ll ? { lng: ll.getLng(), lat: ll.getLat() } : null;
    } catch (e) { return null; }
  }
  function pointInLngLatRing(lng, lat, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i].lng, yi = ring[i].lat, xj = ring[j].lng, yj = ring[j].lat;
      if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  // 图元的"代表性位置"：点用自己的坐标，扇区用站点中心（points[0]，弧段会把包围盒中心拉偏几百米），
  // 其余用包围盒中心 —— 与「缩放至该图元」的口径一致。
  function featureAnchorLngLat(f) {
    if (typeof f.lng === 'number' && typeof f.lat === 'number') return { lng: f.lng, lat: f.lat };
    if (f.kind === 'sector' && f.points && f.points[0]) return f.points[0];
    var bb = featureBBox(f); if (!bb) return null;
    return { lng: (bb[0] + bb[2]) / 2, lat: (bb[1] + bb[3]) / 2 };
  }
  // ---------- 圈选判定 ----------
  // 旧口径是「代表点（点用自身坐标、扇区用站点中心、线面用包围盒中心）或任一节点在圈内」，
  // 中心点判定会让一条绕在圈外的长线 / 一个包住整圈的大面被误选。现在改成几何相交：
  //   点在圈内、线跨过圈边、面与圈交叠（含「面把整圈包住」）才算选中。
  // 全部在「地图容器像素坐标」里算，跟屏幕上看到的完全一致（经纬度直线在墨卡托下会弯）。
  function pointInRingXY(x, y, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i].x, yi = ring[i].y, xj = ring[j].x, yj = ring[j].y;
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function segCrossXY(a, b, c, d) {
    function cr(o, p, q) { return (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x); }
    var d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }
  function bboxOfPts(pts) {
    var a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      if (pts[i].lng < a) a = pts[i].lng;
      if (pts[i].lat < b) b = pts[i].lat;
      if (pts[i].lng > c) c = pts[i].lng;
      if (pts[i].lat > d) d = pts[i].lat;
    }
    return (a === Infinity) ? null : [a, b, c, d];
  }
  function lngLatToPx(p) {
    if (!state.map || !state.map.lngLatToContainerPoint || !window.T) return null;
    try {
      var q = state.map.lngLatToContainerPoint(new T.LngLat(p.lng, p.lat));
      if (!q) return null;
      var x = (typeof q.x === 'number') ? q.x : q.getX();
      var y = (typeof q.y === 'number') ? q.y : q.getY();
      return (isFinite(x) && isFinite(y)) ? { x: x, y: y } : null;
    } catch (e) { return null; }
  }
  // 参与判定的几何点：扇区按当前缩放的实际显示尺寸算，避免「图上缩成一小块、判定却按原始大扇形」
  function featureRingPoints(f, zoom) {
    if (typeof f.lng === 'number' && typeof f.lat === 'number') return [{ lng: f.lng, lat: f.lat }];
    var pts = f.points || [];
    if (f.kind === 'sector' && pts.length > 1) {
      var k = sectorScaleK(f, zoom) * stackScale(f) * featureSectorScale(f);
      return scaleSectorPoints(f, (isFinite(k) && k > 0) ? k : 1);
    }
    return pts;
  }
  // 图形与圈是否真交叠；pts / ring 都是 {x,y}（像素或经纬度同一套算法）
  function polyHitRing(pts, ring, closed) {
    if (!pts.length || ring.length < 3) return false;
    var i, j;
    for (i = 0; i < pts.length; i++) if (pointInRingXY(pts[i].x, pts[i].y, ring)) return true;   // 顶点进圈
    if (closed && pts.length >= 3) {
      for (i = 0; i < ring.length; i++) if (pointInRingXY(ring[i].x, ring[i].y, pts)) return true; // 面把整圈包住
    }
    if (pts.length > 400) return false;   // 超多节点的面：顶点都不在圈内就算不选中，避免一帧算爆
    var n = closed ? pts.length : pts.length - 1;
    for (i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      for (j = 0; j < ring.length; j++) {
        if (segCrossXY(a, b, ring[j], ring[(j + 1) % ring.length])) return true;  // 边相交
      }
    }
    return false;
  }
  function featuresInRing(ring) {
    if (!ring || ring.length < 3) return [];
    var out = [];
    var ringLL = ring.map(function (p) { return { x: p.lng, y: p.lat }; });
    // 优先用像素坐标（所见即所得）；拿不到地图投影时退回经纬度平面
    var ringPx = [], okPx = !!(state.map && state.map.lngLatToContainerPoint && window.T);
    if (okPx) {
      for (var r = 0; r < ring.length; r++) {
        var q = lngLatToPx(ring[r]);
        if (!q) { okPx = false; break; }
        ringPx.push(q);
      }
    }
    var zoom = (state.map && state.map.getZoom) ? Number(state.map.getZoom()) : 14;
    var minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    ring.forEach(function (p) {
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
    });
    state.features.forEach(function (f) {
      if (!featureVisible(f) || !sectorBandShown(f)) return;
      var geo = featureRingPoints(f, zoom);
      if (!geo.length) return;
      var bb = (f.kind === 'sector' && geo !== f.points) ? bboxOfPts(geo) : featureBBox(f);
      if (!bb) return;
      if (bb[2] < minLng || bb[0] > maxLng || bb[3] < minLat || bb[1] > maxLat) return;
      var isPoint = (typeof f.lng === 'number' && typeof f.lat === 'number');
      var closed = !(f.kind === 'line' || f.kind === 'arrow');
      if (okPx) {
        var px = [], good = true;
        for (var i = 0; i < geo.length; i++) {
          var t = lngLatToPx(geo[i]);
          if (!t) { good = false; break; }
          px.push(t);
        }
        if (good) {
          if (isPoint) { if (pointInRingXY(px[0].x, px[0].y, ringPx)) out.push(String(f.id)); return; }
          if (polyHitRing(px, ringPx, closed)) out.push(String(f.id));
          return;
        }
      }
      var ll = geo.map(function (p) { return { x: p.lng, y: p.lat }; });
      if (isPoint) { if (pointInRingXY(ll[0].x, ll[0].y, ringLL)) out.push(String(f.id)); return; }
      if (polyHitRing(ll, ringLL, closed)) out.push(String(f.id));
    });
    return out;
  }
  // 把一组 id 设成当前选择；只有一条时退回普通单选（属性面板立刻可用）
  function applySelectionIds(ids, add) {
    var alive = Object.create(null);
    for (var i = 0; i < state.features.length; i++) alive[String(state.features[i].id)] = 1;
    var seen = Object.create(null), list = [];
    function push(id) {
      id = String(id);
      if (seen[id] || !alive[id]) return;
      seen[id] = 1; list.push(id);
    }
    (ids || []).forEach(push);
    if (add) selectionIdList().forEach(push);
    if (!list.length) { clearMapSelection(); setStatus('范围内没有可见图元', false); return; }
    if (list.length === 1) { selectFeatureFromMap(findFeature(list[0])); return; }
    state.layers.selected = list[0];
    state.multiSel = list.slice(1);
    state.layers.selectedNode = null;
    state.layers.selectedLayerId = null;
    // 框选完成即把右侧切到「图元属性」，让「所选要素」列表直接可见（对齐常用地图交互）
    openRightTab('props');
    syncTreeSelection(); refreshFeatures(); renderProperty();
    if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
    setStatus('已选中 ' + list.length + ' 个图元（Delete 批量删除，Esc 取消选择）', true);
  }
  function applyRingSelection(ring, add) {
    var ids = featuresInRing(ring);
    if (!ids.length) { clearSelDraft(); setStatus('范围内没有可见图元', false); return ids; }
    applySelectionIds(ids, add);
    setStatus('圈选到 ' + ids.length + ' 个图元' + (add ? '（已追加到原选择）' : '') + ' · Delete 批量删除，Esc 取消选择', true);
    return ids;
  }
  // 批量删除（框选 / 多边形选择 / 全选后用 Delete）
  function deleteFeaturesByIds(ids) {
    var set = {};
    (ids || []).forEach(function (id) { set[String(id)] = 1; });
    var doomed = state.features.filter(function (f) { return set[String(f.id)]; });
    if (!doomed.length) return;
    pushHistory();
    doomed.forEach(removeOverlays);
    state.features = state.features.filter(function (f) { return !set[String(f.id)]; });
    bumpFeatVer();
    state.layers.selected = null; state.multiSel = [];
    if (state.selOverlay) { try { if (state.map) state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    (state.selOverlays || []).forEach(function (o) { try { if (state.map) state.map.removeOverLay(o); } catch (e) {} });
    state.selOverlays = [];
    if (state.canvasMode) scheduleCanvasRender();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
    setStatus('已删除 ' + doomed.length + ' 个图元', true);
  }
  // 多边形选择过程的可视化：已点节点连线 + 首尾闭合虚线（不去动测量工具的橡皮筋）
  function clearSelDraft() {
    (state.selDraft || []).forEach(function (o) { try { if (state.map) state.map.removeOverLay(o); } catch (e) {} });
    state.selDraft = [];
  }
  function paintSelDraft() {
    clearSelDraft();
    if (!state.map || !window.T) return;
    var pts = state.drawPts || [];
    function push(o) { try { state.map.addOverLay(o); o._onMap = true; state.selDraft.push(o); } catch (e) {} }
    // 三个点以上先铺一层半透明填充：圈住的范围一眼可见，避免「以为圈到了其实没圈到」
    if (pts.length >= 3) {
      push(new T.Polygon(lnglats(pts), {
        color: '#1a73e8', weight: 1, opacity: 0.35, fillColor: '#1a73e8', fillOpacity: 0.12
      }));
    }
    if (pts.length >= 2) push(new T.Polyline(lnglats(pts), { color: '#1a73e8', weight: 2, opacity: 0.95 }));
    if (pts.length >= 3) push(new T.Polyline(lnglats([pts[pts.length - 1], pts[0]]), { color: '#1a73e8', weight: 1.4, opacity: 0.5 }));
    var zoom = state.map.getZoom ? Number(state.map.getZoom()) : 14;
    var mpp = 156543.03392 * Math.cos(28.68 * Math.PI / 180) / Math.pow(2, isFinite(zoom) ? zoom : 14);
    pts.forEach(function (p) {
      push(new T.Circle(new T.LngLat(p.lng, p.lat), Math.max(1, mpp * 4), {
        color: '#1a73e8', weight: 2, opacity: 1, fillColor: '#ffffff', fillOpacity: 1
      }));
    });
  }
  // 线/面标注绘制过程的实时预览：已落节点连线 + 跟随光标的虚线，点下去立刻看到形状，
  // 不用等「完成」。原来只有测量工具和多边形选择有反馈，画普通线/面时地图上没有草稿。
  var drawRubberRaf = 0, drawRubberLL = null;
  function clearDrawDraft() {
    if (drawRubberRaf) { cancelAnimationFrame(drawRubberRaf); drawRubberRaf = 0; }
    drawRubberLL = null;
    (state.drawDraft || []).forEach(function (o) { try { if (state.map) state.map.removeOverLay(o); } catch (e) {} });
    state.drawDraft = [];
    state.drawRubber = null;
  }
  function drawDraftActive() {
    if (!state.drawing) return false;
    // 矩形 / 圆 / 箭头：点下第一点后就要有跟随光标的预览，第二点才成图
    if (TWO_CLICK_TOOLS[state.tool]) return (state.drawPts || []).length === 1;
    return state.tool === 'line' || state.tool === 'polygon';
  }
  function drawDraftColor() {
    try {
      // 草稿颜色跟最终宿主图层一致：选中绘制工具时活动图层已切到「标注」
      var host = DRAW_TOOLS[state.tool] ? ensureDrawVectorLayer() : null;
      var layerId = host ? host.id : state.layers.activeLayerId;
      var st = layerStyleOf({ kind: state.tool === 'polygon' ? 'polygon' : 'line', layerId: layerId, style: {} });
      return st.color || st.fillColor || '#1a73e8';
    } catch (e) { return '#1a73e8'; }
  }
  function paintDrawDraft() {
    clearDrawDraft();
    if (!drawDraftActive() || !state.map || !window.T) return;
    var pts = state.drawPts || [];
    if (!pts.length) return;
    var color = drawDraftColor(), isPoly = state.tool === 'polygon';
    function push(o) { try { state.map.addOverLay(o); o._onMap = true; state.drawDraft.push(o); } catch (e) {} }
    var zoom = state.map.getZoom ? Number(state.map.getZoom()) : 14;
    var mpp = 156543.03392 * Math.cos(28.68 * Math.PI / 180) / Math.pow(2, isFinite(zoom) ? zoom : 14);
    function dot(p) {
      push(new T.Circle(new T.LngLat(p.lng, p.lat), Math.max(1, mpp * 3.5), {
        color: color, weight: 2, opacity: 1, fillColor: '#ffffff', fillOpacity: 1
      }));
    }
    // 矩形 / 圆 / 箭头：第一点已落、第二点未落时，按光标位置实时画出完整形状
    if (TWO_CLICK_TOOLS[state.tool] && pts.length === 1) {
      var cur0 = state.lastMouseLngLat || pts[0];
      var shape = state.tool === 'rect' ? rectPoints(pts[0], cur0)
        : (state.tool === 'circle' ? circlePoints(pts[0], cur0) : [pts[0], cur0]);
      if (state.tool === 'arrow') {
        push(new T.Polyline(lnglats(shape), { color: color, weight: 2.5, opacity: 0.95 }));
      } else {
        push(new T.Polygon(lnglats(shape), {
          color: color, weight: 2, opacity: 0.95, fillColor: color, fillOpacity: 0.14
        }));
      }
      // 圆心/角点到光标的辅助线，让范围一眼看清
      push(new T.Polyline(lnglats([pts[0], cur0]), { color: color, weight: 1.2, opacity: 0.55, lineStyle: 'dashed' }));
      dot(pts[0]);
      return;
    }
    if (isPoly && pts.length >= 3) {
      push(new T.Polygon(lnglats(pts), { color: color, weight: 1, opacity: 0.35, fillColor: color, fillOpacity: 0.12 }));
    }
    if (pts.length >= 2) push(new T.Polyline(lnglats(pts), { color: color, weight: 2, opacity: 0.95 }));
    if (isPoly && pts.length >= 2) {
      push(new T.Polyline(lnglats([pts[pts.length - 1], pts[0]]), { color: color, weight: 1.2, opacity: 0.55, lineStyle: 'dashed' }));
    }
    pts.forEach(dot);
    // 从最后一个节点拉到光标：鼠标一动就更新，草稿永远跟手
    var cur = state.lastMouseLngLat;
    if (cur) {
      var rubber = new T.Polyline(lnglats([pts[pts.length - 1], cur]),
        { color: color, weight: 2, opacity: 0.9, lineStyle: 'dashed' });
      state.drawRubber = rubber;
      push(rubber);
    }
  }
  function scheduleDrawRubber(ll) {
    if (!ll) return;
    drawRubberLL = ll;
    if (drawRubberRaf) return;
    drawRubberRaf = requestAnimationFrame(function () {
      drawRubberRaf = 0;
      var next = drawRubberLL; drawRubberLL = null;
      updateDrawRubber(next);
    });
  }
  function updateDrawRubber(ll) {
    if (!drawDraftActive() || !ll) return;
    // 矩形 / 圆 / 箭头的草稿形状随光标整体变化，重画这几个叠层即可（数量固定，开销很小）
    if (TWO_CLICK_TOOLS[state.tool]) { paintDrawDraft(); return; }
    if (!state.drawRubber) return;
    var pts = state.drawPts || [], last = pts[pts.length - 1];
    if (!last || !window.T) return;
    try {
      state.drawRubber.setLngLats([new T.LngLat(last.lng, last.lat), new T.LngLat(ll.lng, ll.lat)]);
    } catch (e) {}
  }
  function finishPolySelect() {
    var pts = (state.drawPts || []).slice();
    // 双击结束时会多出一次同位置点击，去掉尾部的重复点
    while (pts.length >= 2) {
      var a = pts[pts.length - 1], b = pts[pts.length - 2];
      if (Math.abs(a.lng - b.lng) < 1e-9 && Math.abs(a.lat - b.lat) < 1e-9) pts.pop(); else break;
    }
    if (pts.length < 3) { cancelDraw(); setStatus('多边形选择至少需要 3 个点，已取消', false); return; }
    var add = !!state.shiftDown;
    cancelDraw();
    applyRingSelection(pts, add);
  }
  // 框选：在地图容器上按下拖出矩形，松开即选中框内图元（框选工具切走时底图拖动是关掉的，
  // 所以这里在捕获阶段拦下按下事件，不会和地图平移打架）
  function initBoxSelect() {
    var host = state.map && state.map.getContainer ? state.map.getContainer() : currentMapHost();
    if (!host || host._boxSelBound) return;
    host._boxSelBound = true;
    host.addEventListener('mousedown', function (e) {
      if (state.tool !== 'boxSelect' || e.button !== 0) return;
      var rect = host.getBoundingClientRect();
      var sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      e.preventDefault(); e.stopPropagation();
      var box = state._boxEl;
      if (!box) { box = document.createElement('div'); box.className = 'map-boxsel'; host.appendChild(box); state._boxEl = box; }
      box.style.display = 'block';
      box.style.left = sx + 'px'; box.style.top = sy + 'px'; box.style.width = '0px'; box.style.height = '0px';
      var moved = false;
      function onMove(ev) {
        var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
        if (Math.abs(x - sx) + Math.abs(y - sy) > 3) moved = true;
        box.style.left = Math.min(sx, x) + 'px';
        box.style.top = Math.min(sy, y) + 'px';
        box.style.width = Math.abs(x - sx) + 'px';
        box.style.height = Math.abs(y - sy) + 'px';
      }
      function onUp(ev) {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('mouseup', onUp, true);
        box.style.display = 'none';
        var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
        if (!moved) {   // 只是点了一下：当作普通点选
          var ll0 = containerToLngLat(x, y);
          if (ll0) {
            var picked = pickFeatureAt(ll0.lng, ll0.lat);
            if (picked) selectFromMapWithCycle(picked); else clearMapSelection();
          }
          return;
        }
        var a = containerToLngLat(Math.min(sx, x), Math.min(sy, y));
        var b = containerToLngLat(Math.max(sx, x), Math.max(sy, y));
        if (!a || !b) return;
        applyRingSelection(rectPoints(a, b), ev.shiftKey);
      }
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    }, true);
  }
  // 让左侧图层树真正显示出这条图元：必要时切回「图层管理」页、展开祖先节点、
  // 清掉会把它过滤掉的搜索词、放宽该图层的行数上限，最后滚到可视区并闪一下。
  function revealTreeFeature(f) {
    if (!f) return false;
    var box = $('layerTree'); if (!box) return false;
    var fid = String(f.id);
    var sel = '.lp-row[data-fid="' + fid.replace(/"/g, '\\"') + '"]';
    var el = null;
    try { el = box.querySelector(sel); } catch (e) { el = null; }
    if (!el) {
      var pane = document.querySelector('[data-lpane="layers"]');
      if (pane && pane.classList.contains('hidden')) { try { openLeftTab('layers'); } catch (e0) {} }
      var changed = false;
      if (state.layers.vectorRoot === false) { state.layers.vectorRoot = true; changed = true; }
      // 自下而上展开所有祖先图层
      var chain = [], cur = findLayerNode(f.layerId), guard = 0;
      while (cur && guard++ < 20) {
        chain.push(cur); cur = cur.parentId ? findLayerNode(cur.parentId) : null;
      }
      chain.forEach(function (n) { if (n.open === false) { n.open = true; changed = true; } });
      // 搜索词把这条图元过滤掉了 → 清空搜索（否则树上永远不会出现这一行）
      var kwEl = $('layerSearch');
      if (kwEl && (kwEl.value || '').trim()) {
        var kw = kwEl.value.trim().toLowerCase();
        var hay = (String(f.name || '') + ' ' + String(f.text || '')).toLowerCase();
        if (hay.indexOf(kw) < 0) { kwEl.value = ''; changed = true; }
      }
      // 选中行可能因“每层只渲染 500 行”的截断而不在树上；renderLayerTree 会把选中的那条单独补一行，
      // 所以这里只需重渲染一次（保持树很小，不会因为要看一行就渲染上万行 DOM）
      renderLayerTree();
      try { el = box.querySelector(sel); } catch (e1) { el = null; }
    }
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch (e2) { try { el.scrollIntoView(false); } catch (e3) {} }
    el.classList.add('flash');
    setTimeout(function () { el.classList.remove('flash'); }, 1400);
    return true;
  }
  // 原生叠层模式：用一条独立的高亮叠层标出选中图元（canvas 模式画在画布上，见 drawCanvasSelection）
  function syncSelectionOverlay() {
    if (!state.map || !window.T) return;
    (state.selOverlays || []).forEach(function (o) { try { state.map.removeOverLay(o); } catch (e) {} });
    state.selOverlays = [];
    if (state.selOverlay) { try { state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    if (state.canvasMode) return;
    var zoom = state.map.getZoom ? state.map.getZoom() : 15;
    // 框选 / 多边形选择会一次选中很多图元，高亮叠层总量设上限，避免几千个 DOM 叠层把地图拖卡
    var cap = 500, want = Object.create(null), need = 0;
    selectionIdList().forEach(function (id) {
      if (need < cap) { want[id] = 1; need++; }
    });
    if (!need) return;
    for (var i = 0; i < state.features.length && state.selOverlays.length < cap; i++) {
      var f = state.features[i];
      if (!want[String(f.id)]) continue;
      if (!featureVisible(f)) continue;
      var ov = buildSelectionOverlay(f, zoom);
      if (!ov) continue;
      try { state.map.addOverLay(ov); ov._onMap = true; state.selOverlays.push(ov); } catch (e) {}
    }
    state.selOverlay = state.selOverlays[0] || null;
  }
  function buildSelectionOverlay(f, zoom) {
    var st = layerStyleOf(f) || { weight: 3 };
    zoom = zoom || 15;
    var ov = null;
    try {
      if (f.kind === 'sector' && f.points && f.points.length >= 3) {
        ov = new T.Polygon(lnglats(scaleSectorPoints(f, sectorScaleK(f, zoom) * stackScale(f) * featureSectorScale(f))), {
          color: '#ff9800', weight: 2.5, opacity: 0.95, fillColor: '#ffb300', fillOpacity: 0.16
        });
      } else if (f.points && f.points.length >= 3) {
        ov = new T.Polygon(lnglats(f.points), {
          color: '#ff9800', weight: 2.5, opacity: 0.95, fillColor: '#ffb300', fillOpacity: 0.16
        });
      } else if ((f.kind === 'line' || f.kind === 'arrow') && f.points && f.points.length >= 2) {
        ov = new T.Polyline(lnglats(f.points), { color: '#ff9800', weight: (Number(st.weight) || 3) + 3, opacity: 0.9 });
      } else if (typeof f.lng === 'number' && typeof f.lat === 'number') {
        var mpp = 156543.03392 * Math.cos(f.lat * Math.PI / 180) / Math.pow(2, zoom);
        ov = new T.Circle(new T.LngLat(f.lng, f.lat), Math.max(10, 13 * mpp), {
          color: '#ff9800', weight: 2.5, opacity: 0.95, fillColor: '#ffb300', fillOpacity: 0.2
        });
      }
    } catch (e) { ov = null; }
    return ov;
  }
  function cloneValue(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(cloneValue);
    var out = {};
    Object.keys(v).forEach(function (k) { out[k] = cloneValue(v[k]); });
    return out;
  }
  function cloneFeature(f) {
    var o = {};
    Object.keys(f || {}).forEach(function (k) {
      if (k.charAt(0) === '_') return;
      o[k] = cloneValue(f[k]);
    });
    return o;
  }
  function copySelected() {
    var f = findFeature(state.layers.selected); if (!f) { setStatus('请先选中一个图元', false); return; }
    state.layerClipboard = null;
    state.clipboard = cloneFeature(f); setStatus('已复制：' + f.name, true);
  }
  function cutSelected() {
    var idx = featureIndex(state.layers.selected); if (idx < 0) { setStatus('请先选中一个图元', false); return; }
    state.layerClipboard = null;
    state.clipboard = cloneFeature(state.features[idx]); removeFeature(idx); setStatus('已剪切', true);
  }
  function pasteClipboard() {
    if (!state.clipboard) { setStatus('剪贴板为空', false); return; }
    var f = cloneFeature(state.clipboard);
    f.name = (f.name || '图元') + ' 副本';
    if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') { f.lng += 0.00008; f.lat -= 0.00008; }
    else if (f.points) f.points = f.points.map(function (p) { return { lng: p.lng + 0.00008, lat: p.lat - 0.00008 }; });
    addFeature(f, { select: false }); state.clipboard = null; setStatus('已粘贴：' + f.name, true);
  }
  function zoomAllFeatures() {
    if (!state.map || !state.features.length) { setStatus('暂无矢量要素可缩放', false); return; }
    var minLng = 180, maxLng = -180, minLat = 90, maxLat = -90, n = 0;
    state.features.forEach(function (f) {
      var pts = (f.kind === 'point' || f.kind === 'text' || f.kind === 'label')
        ? [{ lng: f.lng, lat: f.lat }] : (f.points || []);
      pts.forEach(function (p) {
        if (typeof p.lng !== 'number' || typeof p.lat !== 'number') return;
        minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
        minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat); n++;
      });
    });
    if (!n) { setStatus('要素无有效坐标', false); return; }
    var bounds = new T.LngLatBounds(new T.LngLat(minLng, minLat), new T.LngLat(maxLng, maxLat));
    var zA = fitZoomForBounds(bounds), cA = bounds.getCenter();
    if (state.map.centerAndZoom) state.map.centerAndZoom(cA, zA);
    else if (state.map.setViewport) state.map.setViewport(bounds);
    setStatus('已缩放至所有矢量范围（' + state.features.length + ' 个要素）', true);
  }
  function viewClip() {
    if (!state.map || !state.features.length) { setStatus('暂无矢量要素可裁剪', false); return; }
    var b = state.map.getBounds();
    if (!b) { setStatus('无法读取当前视野', false); return; }
    var sw = b.getSouthWest(), ne = b.getNorthEast();
    openCtxDialog('视图裁剪',
      '<div class="cd-note">删除当前视野外的全部矢量要素（跨所有图层），保留视野内要素；可用 Ctrl+Z 一次撤销。<br>当前视野：' +
      sw.getLng().toFixed(5) + ', ' + sw.getLat().toFixed(5) + ' ~ ' + ne.getLng().toFixed(5) + ', ' + ne.getLat().toFixed(5) + '</div>',
      function () {
        var snap = snapshotFeatures().filter(function (f) {
          var c = ctxCenter(f) || { lng: NaN, lat: NaN };
          return c.lng >= sw.getLng() && c.lng <= ne.getLng() && c.lat >= sw.getLat() && c.lat <= ne.getLat();
        });
        var removed = state.features.length - snap.length;
        pushHistory(); restoreFeatures(snap, true); renderLayerTree();
        setStatus('视图裁剪完成，已移除视野外 ' + removed + ' 个要素', true);
      }, { okText: '开始裁剪', note: '按要素中心点判定' });
  }


  // ---------- MobileMap 总根节点菜单功能（文本聚合 / 根节点顺序 / 视图裁剪） ----------
  function toggleTextCluster() {
    pushHistory();
    state.layers.textCluster = state.layers.textCluster === false;
    applyTextCluster();
    redrawAll(); renderLayerTree();
    var el = $('vectorRootCtxMenu') && $('vectorRootCtxMenu').querySelector('[data-act="textCluster"]');
    if (el) el.classList.toggle('checked', state.layers.textCluster !== false);
    setStatus('文本聚合已' + (state.layers.textCluster !== false ? '开启（缩小时自动隐藏密集标注）' : '关闭（所有名称完整显示）'), true);
  }
  // 扇区大小自适应开关：关闭后扇区严格按地理半径绘制（放大时会变得很大）
  function toggleSectorClamp() {
    pushHistory();
    state.layers.sectorClamp = state.layers.sectorClamp === false;
    var on = state.layers.sectorClamp !== false;
    state.features.forEach(function (f) { if (f.kind === 'sector') f._sk = null; });
    if (state.canvasMode) canvasRender(); else rescaleSectors();
    var el = $('vectorRootCtxMenu') && $('vectorRootCtxMenu').querySelector('[data-act="sectorClamp"]');
    if (el) el.classList.toggle('checked', on);
    setStatus('扇区大小自适应已' + (on ? '开启（放大后扇区保持固定屏幕尺寸，不遮挡底图）' : '关闭（扇区按实际尺寸随地图放大）'), true);
  }
  // 同址多载波同心分层开关：关闭后同站址同方位角的多个载波重新完全重叠（旧观感）
  // 图层树名称换行显示：长小区名不再被省略号截断，行高自动适应（属界面偏好，存 localStorage，不改动项目文件）
  function treeWrapNameOn() {
    try { return localStorage.getItem('gm.treeWrapName') === '1'; } catch (e) { return false; }
  }
  function applyTreeWrapName() {
    var t = $('layerTree'); if (!t) return;
    var on = treeWrapNameOn();
    t.classList.toggle('tree-wrap', on);
    var el = $('vectorRootCtxMenu') && $('vectorRootCtxMenu').querySelector('[data-act="treeWrapName"]');
    if (el) el.classList.toggle('checked', on);
  }
  function toggleTreeWrapName() {
    var next = !treeWrapNameOn();
    try { localStorage.setItem('gm.treeWrapName', next ? '1' : '0'); } catch (e) {}
    applyTreeWrapName();
    setStatus(next
      ? '图层树：名称换行显示（长名称整段可见，行高增加）'
      : '图层树：名称单行显示（超出部分省略，鼠标停留可看全名）', true);
  }
  function toggleSectorStack() {
    pushHistory();
    state.layers.sectorStack = state.layers.sectorStack === false;
    var on = state.layers.sectorStack !== false;
    state.features.forEach(function (f) { if (f.kind === 'sector') f._sk = null; });
    if (state.canvasMode) canvasRender(); else { rescaleSectors(); syncSelectionOverlay(); }
    var el = $('vectorRootCtxMenu') && $('vectorRootCtxMenu').querySelector('[data-act="sectorStack"]');
    if (el) el.classList.toggle('checked', on);
    setStatus('同址多载波扇区：' + (on
      ? '同心分层（按载波由外到内错开，连续点击同一点可轮换选中）'
      : '重叠绘制（同方位只看得见最上层载波）'), true);
  }
  // 扇区尺寸档位：把最大屏幕半径整体缩放，比反复调阈值更直观
  function sectorSizeDialog() {
    var cur = state.layers.sectorSize || 'normal';
    var opts = [['small', '更小（标准的 70%）'], ['normal', '标准'], ['large', '更大（标准的 160%）']];
    openCtxDialog('扇区尺寸',
      '<div class="cd-note">扇区只表示方位，不代表覆盖范围。缩放比例 1:40000～1:10000 时最容易遮挡底图，' +
      '这里控制的是这段时间扇区的最大屏幕半径（标准：24 像素，即约 48 像素宽）。</div>' +
      '<div class="cd-cell"><label>大小</label><select id="cdSectorSize">' +
      opts.map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div>',
      function () {
        var el = $('cdSectorSize'), v = el ? el.value : 'normal';
        pushHistory();
        state.layers.sectorSize = v || 'normal';
        state.features.forEach(function (f) { if (f.kind === 'sector') f._sk = null; });
        if (state.canvasMode) canvasRender(); else rescaleSectors();
        var name = v === 'small' ? '更小' : (v === 'large' ? '更大' : '标准');
        setStatus('扇区尺寸已设为「' + name + '」', true);
      }, { note: '设置随项目保存' });
  }

  // 以屏幕像素距离近似判定密集：阈值随缩放级别减小，同级内只保留首个标注。
  function applyTextCluster() {
    if (state.layers.textCluster === false) {
      state.features.forEach(function (f) { f._labelHidden = false; });
      return;
    }
    var on = state.layers.textCluster !== false;
    var zoom = state.map && state.map.getZoom ? state.map.getZoom() : 11;
    var minPx = on ? Math.max(26, 150 / Math.pow(1.32, Math.max(0, zoom - 9))) : 0;
    var kept = [];
    var scale = 156543.03392 * Math.cos((state.lastMouseLngLat ? state.lastMouseLngLat.lat : 28.68) * Math.PI / 180) / Math.pow(2, zoom);
    state.features.forEach(function (f) {
      // 用户在「图元信息 - 标注」里主动勾了文字显示：这是明确的单点显示意图，
      // 不参与密集聚类隐藏。同址多载波扇区共用一个站点中心，聚类会把除首个外
      // 的载波全隐藏，导致勾了文字显示地图依然没字。
      // 用 labelStyle.pinned（会随项目保存），不要用 _ 开头的运行期字段。
      if (f.labelStyle && f.labelStyle.pinned === true) { f._labelHidden = false; return; }
      if (!layerLabelText(f)) { f._labelHidden = false; return; }
      var c = ctxCenter(f);
      if (!c || typeof c.lng !== 'number' || typeof c.lat !== 'number') { f._labelHidden = false; return; }
      var x = c.lng * 111320 * Math.cos(c.lat * Math.PI / 180), y = c.lat * 110540;
      var hidden = false, lim = minPx * Math.max(1, scale);
      for (var i = 0; i < kept.length; i++) {
        if ((x - kept[i].x) * (x - kept[i].x) + (y - kept[i].y) * (y - kept[i].y) < lim * lim) { hidden = true; break; }
      }
      if (!hidden) kept.push({ x: x, y: y });
      f._labelHidden = hidden;
    });
  }
  function moveRoot(delta) {
    var o = state.layers.rootOrder || (state.layers.rootOrder = ['map', 'raster', 'bs', 'vector']);
    var i = o.indexOf('vector'), j = i + delta;
    if (i < 0 || j < 0 || j >= o.length) { setStatus('已在最顶层或最底层', false); return; }
    pushHistory();
    o.splice(j, 0, o.splice(i, 1)[0]);
    renderLayerTree();
    var names = { map: '我的地图', raster: '我的栅格图层', bs: '我的基站图层', vector: '我的矢量图层' };
    setStatus('根节点顺序：' + o.map(function (k) { return names[k] || k; }).join(' → '), true);
  }
  function applyClipMask(points, name) {
    if (!state.map || !points || points.length < 3) { setStatus('裁剪范围至少需要 3 个节点', false); return false; }
    pushHistory();
    cancelClipMask(true);
    var mask = { points: points.map(function (p) { return { lng: p.lng, lat: p.lat }; }), name: name || '视图裁剪', overlay: null };
    try {
      mask.overlay = new T.Polygon(lnglats(mask.points), {
        color: '#ff9800', weight: 2, opacity: 0.9, fillColor: '#ff9800', fillOpacity: 0.02
      });
      state.map.addOverLay(mask.overlay); mask.overlay._onMap = true;
    } catch (e) { mask.overlay = null; }
    state.layers.viewClipMask = mask;
    applyLayerVisibility(); applyTextCluster(); renderLayerTree();
    var visible = state.features.filter(featureVisible).length;
    setStatus('视图裁剪完成：显示 ' + visible + ' / ' + state.features.length + ' 个要素（数据未删除）', true);
    return true;
  }
  function cancelClipMask(silent) {
    var m = state.layers.viewClipMask;
    if (!m) { if (!silent) setStatus('当前没有视图裁剪', false); return false; }
    if (!silent) pushHistory();
    if (m.overlay && state.map) { try { state.map.removeOverLay(m.overlay); } catch (e) {} m.overlay._onMap = false; }
    state.layers.viewClipMask = null;
    applyLayerVisibility(); applyTextCluster(); renderLayerTree();
    if (!silent) setStatus('已取消视图裁剪，全部要素恢复显示', true);
    return true;
  }
  // 对应 MobileMap 手册「视图裁剪」：矩形 / 自绘多边形 / 按矢量图层范围 / 取消裁剪；非破坏性。
  function viewClipDialog() {
    var hasMask = !!state.layers.viewClipMask;
    var layerOpts = state.layers.customNodes.filter(function (c) { return c.type === 'layer' && !isSysLayer(c); }).map(function (c) {
      return '<option value="' + escHtml(c.id) + '">' + escHtml(c.name) + '（' + layerFeaturesDeep(c.id).length + ' 个要素）</option>';
    }).join('');
    var body = '<div class="cd-note">对应 MobileMap「视图裁剪」：只显示指定范围内的矢量要素，不删除数据，可随时取消。</div>' +
      '<div class="cd-grid"><label>裁剪方式</label><select id="cdVcMode">' +
      '<option value="view">当前视野矩形</option>' +
      '<option value="draw">在地图上绘制多边形</option>' +
      (layerOpts ? '<option value="layer">按矢量图层范围</option>' : '') +
      (hasMask ? '<option value="cancel">取消视图裁剪（恢复全部）</option>' : '') +
      '</select></div>' +
      (layerOpts ? '<div class="cd-grid" id="cdVcLayerRow"><label>选择图层</label><select id="cdVcLayer">' + layerOpts + '</select></div>' : '') +
      '<div class="cd-note">绘制多边形：点击「确定」后用面工具在地图上依次点击顶点，双击完成。</div>';
    openCtxDialog('视图裁剪', body, function () {
      var mode = $('cdVcMode').value;
      if (mode === 'cancel') { cancelClipMask(); return; }
      if (mode === 'view') {
        var b = state.map && state.map.getBounds();
        if (!b) { setStatus('无法读取当前视野', false); return false; }
        var sw = b.getSouthWest(), ne = b.getNorthEast();
        return applyClipMask(rectPoints({ lng: sw.getLng(), lat: sw.getLat() }, { lng: ne.getLng(), lat: ne.getLat() }), '当前视野');
      }
      if (mode === 'layer') {
        var cn = findLayerNode($('cdVcLayer').value);
        var pts = [];
        (cn ? layerFeaturesDeep(cn.id) : []).forEach(function (f) {
          (f.kind === 'point' || f.kind === 'text' || f.kind === 'label')
            ? pts.push({ lng: f.lng, lat: f.lat }) : (f.points || []).forEach(function (p) { pts.push(p); });
        });
        return applyClipMask(convexHullSimple(pts), cn ? cn.name : '图层范围');
      }
      if (mode === 'draw') {
        state.layers.clipDrawing = true;
        pickTool('polygon');
        setStatus('请在地图上点击顶点绘制裁剪多边形，双击完成', true);
        return;
      }
    }, { okText: hasMask ? '应用 / 取消' : '开始裁剪' });
    var sel = $('cdVcMode'), row = $('cdVcLayerRow');
    if (sel && row) sel.addEventListener('change', function () { row.classList.toggle('hidden', sel.value !== 'layer'); });
  }
  // 简单凸包（Andrew monotone chain），用于按图层范围裁剪时去除内部点
  function convexHullSimple(points) {
    var pts = points.filter(function (p) { return typeof p.lng === 'number' && typeof p.lat === 'number'; })
      .map(function (p) { return { lng: p.lng, lat: p.lat }; })
      .sort(function (a, b) { return a.lng - b.lng || a.lat - b.lat; });
    if (pts.length < 4) return pts;
    function cross(o, a, b) { return (a.lng - o.lng) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lng - o.lng); }
    var lower = [];
    pts.forEach(function (p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); });
    var upper = [];
    pts.slice().reverse().forEach(function (p) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); });
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  // ---------- 撤销 / 重做 ----------
  // 历史快照必须同时覆盖「矢量要素 + 定位图钉 + 图层结构/图层显示设置」。
  // 图层树里的新建/删除/改名/排序/分组/样式/筛选，以及根节点菜单里的
  // 聚合、扇区、视图裁剪等，都属于对地图内容的改变，必须能被撤销/重做。
  // 例外：图层/图元显隐勾选属于查看状态，不进历史，见 captureVisibilityView。
  function snapshotFeatures() { return state.features.map(cloneFeature); }
  var LAYER_SNAP_KEYS = [
    'activeLayerId', 'selectedLayerId', 'bsRootId', 'bsMigrated',
    'baseVisible', 'baseGroup', 'subImage', 'subLabels', 'subTilesOpen',
    'rasterVisible', 'vectorVisible', 'vectorRoot', 'rasterRoot', 'rasterMigrated',
    'textCluster', 'sectorClamp', 'sectorSize', 'sectorStack',
    'searchOpts', 'pinned', 'floating'
  ];
  function snapshotLayers() {
    var L = state.layers, s = {};
    LAYER_SNAP_KEYS.forEach(function (k) { s[k] = JSON.parse(JSON.stringify(L[k] == null ? null : L[k])); });
    s.customNodes = L.customNodes.map(function (c) { return JSON.parse(JSON.stringify(c)); });
    s.groups = JSON.parse(JSON.stringify(L.groups || {}));
    s.bandHidden = JSON.parse(JSON.stringify(L.bandHidden || {}));
    s.rootOrder = (L.rootOrder || []).slice();
    s.viewClipMask = L.viewClipMask
      ? { points: L.viewClipMask.points.map(function (p) { return { lng: p.lng, lat: p.lat }; }), name: L.viewClipMask.name || '视图裁剪' }
      : null;
    return s;
  }
  function detachClipMaskOverlay(m) {
    if (m && m.overlay && state.map) { try { state.map.removeOverLay(m.overlay); } catch (e) {} }
    if (m) m.overlay = null;
  }
  function attachClipMaskOverlay(m) {
    if (!m || !state.map || !window.T || !m.points || m.points.length < 3) return;
    try {
      m.overlay = new T.Polygon(lnglats(m.points), {
        color: '#ff9800', weight: 2, opacity: 0.9, fillColor: '#ff9800', fillOpacity: 0.02
      });
      state.map.addOverLay(m.overlay); m.overlay._onMap = true;
    } catch (e) { m.overlay = null; }
  }
  function applyLayerSnapshot(s, opts) {
    if (!s) return;
    var L = state.layers;
    detachClipMaskOverlay(L.viewClipMask);
    LAYER_SNAP_KEYS.forEach(function (k) { L[k] = s[k]; });
    L.customNodes = s.customNodes.map(function (o) { return JSON.parse(JSON.stringify(o)); });
    L.groups = JSON.parse(JSON.stringify(s.groups || {}));
    L.bandHidden = JSON.parse(JSON.stringify(s.bandHidden || {}));
    L.rootOrder = (s.rootOrder || []).slice();
    L.viewClipMask = s.viewClipMask ? {
      points: s.viewClipMask.points.map(function (p) { return { lng: p.lng, lat: p.lat }; }),
      name: s.viewClipMask.name || '视图裁剪', overlay: null
    } : null;
    attachClipMaskOverlay(L.viewClipMask);
    if (!findLayerNode(L.activeLayerId)) {
      var first = L.customNodes.filter(function (c) { return c.type === 'layer' && !isSysLayer(c); })[0];
      L.activeLayerId = first ? first.id : null;
    }
    if (!(opts && opts.silent)) {
      applyLayerVisibility(); applyTextCluster(); renderLayerTree(); renderProperty(); renderBandLegend();
    }
  }
  // 图层勾选 / 图元显隐属于查看状态，不纳入撤销/重做。
  // 历史快照里仍带有旧显隐值；恢复前先记下当前勾选，恢复后覆盖回去，
  // 避免撤销/重做把用户之后修改过的勾选状态一并还原。
  var VIS_VIEW_KEYS = ['baseVisible', 'baseGroup', 'subImage', 'subLabels', 'rasterVisible', 'vectorVisible'];
  function captureVisibilityView() {
    var L = state.layers, v = { keys: {}, nodes: {}, feats: {} };
    VIS_VIEW_KEYS.forEach(function (k) { v.keys[k] = L[k]; });
    L.customNodes.forEach(function (c) { v.nodes[String(c.id)] = c.visible; });
    state.features.forEach(function (f) { v.feats[String(f.id)] = f.visible; });
    return v;
  }
  function applyVisibilityView(v) {
    if (!v) return;
    var L = state.layers;
    VIS_VIEW_KEYS.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(v.keys, k)) L[k] = v.keys[k];
    });
    L.customNodes.forEach(function (c) {
      var id = String(c.id);
      if (Object.prototype.hasOwnProperty.call(v.nodes, id)) c.visible = v.nodes[id];
    });
    state.features.forEach(function (f) {
      var id = String(f.id);
      if (Object.prototype.hasOwnProperty.call(v.feats, id)) f.visible = v.feats[id];
    });
  }
  // 定位图钉是 DOM 浮层（不进 features），但「定位打点」也是一次可见操作，
  // 必须与矢量要素一起进历史快照，否则撤销后图钉不会消失。
  function locatePinSnapshot() {
    var p = state._locPin;
    if (!p) return null;
    var t = $('lpTxt');
    return { lng: Number(p.lng), lat: Number(p.lat), label: t ? String(t.textContent || '') : '' };
  }
  function applyLocatePinSnapshot(snap) {
    if (snap) showLocatePin(snap.lng, snap.lat, snap.label, { history: false });
    else hideLocatePin();
  }
  function snapshotAll() {
    return { features: snapshotFeatures(), locPin: locatePinSnapshot(), layers: snapshotLayers(), ownedFeatures: true };
  }
  // 撤销/重做时把“当前状态”放进另一侧栈：只需浅拷贝数组，恢复时再克隆。
  // 这样一次撤销不必先全量克隆十几万图元，避免与恢复克隆叠加成两倍开销。
  function snapshotCurrentForStack() {
    return { features: state.features.slice(), locPin: locatePinSnapshot(), layers: snapshotLayers(), ownedFeatures: false };
  }
  // 撤销/重做按钮与菜单项跟随历史栈可用状态：栈为空时置灰禁用，避免无效点击。
  function updateUndoRedoUI() {
    if (typeof document === 'undefined') return;
    var canUndo = state.undoStack.length > 0, canRedo = state.redoStack.length > 0;
    document.querySelectorAll('[data-cmd="undo"],[data-cmd="redo"]').forEach(function (btn) {
      var enabled = btn.getAttribute('data-cmd') === 'undo' ? canUndo : canRedo;
      btn.disabled = !enabled;
      btn.classList.toggle('disabled', !enabled);
      btn.setAttribute('aria-disabled', String(!enabled));
    });
  }
  function pushHistory() {
    state.undoStack.push(snapshotAll());
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack.length = 0;
    updateUndoRedoUI();
  }
  // 批量删除只从数组里移除图元，不改动图元对象本身；浅拷贝数组即可撤销，
  // 避免对数万图元逐个 cloneFeature 造成删除瞬间的明显卡顿。
  function pushHistoryShallow() {
    state.undoStack.push({ features: state.features.slice(), locPin: locatePinSnapshot(), layers: snapshotLayers(), ownedFeatures: false });
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack.length = 0;
    updateUndoRedoUI();
  }
  // 打开项目 / 图层文件是新的历史基线：
  // 已加载的图层和加载前的编辑都不参与撤销，撤销只管理本次加载之后的操作。
  function resetHistoryBaseline() {
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    updateUndoRedoUI();
  }
  function restoreFeatures(snap, owned, opts) {
    state.features.forEach(removeOverlays);
    // owned 快照本身就是一份独立克隆，可直接接管，省掉恢复时的全量 cloneFeature
    state.features = owned ? snap : snap.map(function (o) { return cloneFeature(o); });
    bumpFeatVer();
    state.layers.selected = null;
    state.multiSel = [];
    if (!(opts && opts.silent)) {
      redrawAll(); refreshFeatures(); renderLayerTree(); renderProperty(); applyLayerVisibility(); renderAnalysis();
    }
  }
  function restoreAll(snap) {
    var vis = captureVisibilityView();
    // 图层 / 要素先静默恢复，最后只统一渲染一次；避免恢复过程中多次全量刷新。
    applyLayerSnapshot(snap ? snap.layers : null, { silent: true });
    restoreFeatures(snap && snap.features ? snap.features : [], snap && snap.ownedFeatures === true, { silent: true });
    applyLocatePinSnapshot(snap ? snap.locPin : null);
    // 勾选状态不随历史快照还原：覆盖回撤销/重做前的当前值
    applyVisibilityView(vis);
    applyTextCluster();
    // Canvas 模式由 applyLayerVisibility 补挂符号叠层并调度下一帧绘制，
    // 不再同步全量 canvasRender，撤销按键可以立即响应。
    if (state.canvasMode) applyLayerVisibility();
    else redrawAll();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); syncSelectionOverlay();
  }
  function undo() {
    if (!state.undoStack.length) { updateUndoRedoUI(); setStatus('没有可撤销的操作', false); return; }
    state.redoStack.push(snapshotCurrentForStack()); restoreAll(state.undoStack.pop()); setStatus('已撤销', true); updateUndoRedoUI();
  }
  function redo() {
    if (!state.redoStack.length) { updateUndoRedoUI(); setStatus('没有可重做的操作', false); return; }
    state.undoStack.push(snapshotCurrentForStack()); restoreAll(state.redoStack.pop()); setStatus('已重做', true); updateUndoRedoUI();
  }

  // ---------- 底图拖动开关：唯一入口（防止「地图突然拖不动」） ----------
  // 以前 disableDrag / enableDrag 分散在「工具切换」和「图钉拖动」两处，
  // 只要有一条路径漏掉恢复，地图就会永久拖不动。现在统一由 applyMapDragLock()
  // 按 state 推导当前该开还是该关，并在每次按在地图上时自愈。
  function mapDragShouldLock() {
    if (_pinDrag) return true;                       // 正在拖定位图钉
    return state.tool === 'boxSelect' || state.tool === 'polySelect';
  }
  function applyMapDragLock(force) {
    var m = state.map; if (!m) { _dragLocked = null; return; }
    var lock = mapDragShouldLock();
    if (!force && lock === _dragLocked) return;
    try {
      if (lock) {
        if (m.disableDrag) m.disableDrag();
        if (m.disableDoubleClickZoom) m.disableDoubleClickZoom();
      } else {
        if (m.enableDrag) m.enableDrag();
        if (m.enableDoubleClickZoom) m.enableDoubleClickZoom();
      }
    } catch (e) {}
    _dragLocked = lock;
  }
  // 兜底自愈：任何一次按在地图上，只要当前不是框选/多边形、也没在图钉拖动，
  // 就强制把拖动打开。这样不管哪个角落漏了恢复，用户一点地图就自己好了。
  function installDragSelfHeal() {
    var host = currentMapHost(); if (!host || host._dragHealBound) return;
    host._dragHealBound = true;
    host.addEventListener('mousedown', function () {
      if (mapDragShouldLock()) return;
      if (_dragLocked === false) return;             // 已经是可拖状态，不重复调
      var wasLocked = _dragLocked === true;
      applyMapDragLock(true);
      if (wasLocked) setStatus('已恢复地图拖动（框选/多边形工具会自动锁住拖动，按 Esc 或点「平移」解锁）', true);
    }, true);
  }

  // ---------- 绘图工具状态机 ----------
  function pickTool(tool) {
    if (tool === 'marker') tool = 'point';
    if (!TOOL_TIPS[tool]) return;
    document.querySelectorAll('.ttool[data-tool]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tool') === tool); });
    state.tool = tool; cancelDraw(); hint(TOOL_TIPS[tool]);
    // 一选绘制工具就把活动图层切到矢量根下的「标注」，预览颜色与最终成图一致
    if (DRAW_TOOLS[tool]) ensureDrawVectorLayer();
    // 框选 / 多边形选择要独占鼠标：底图拖动会先吃掉按下事件，把橡皮框拽成平移。
    // 这两个工具下关掉底图拖动，切回其他工具时恢复（统一走 applyMapDragLock，
    // 避免某条路径漏掉恢复导致地图永久拖不动）。
    try {
      if (state.map) {
        applyMapDragLock(true);
        // 框选 / 多边形选择用十字光标，提示"现在是在拉选择框，不是拖地图"
        var host = state.map.getContainer ? state.map.getContainer() : currentMapHost();
        if (host) host.style.cursor = (tool === 'boxSelect' || tool === 'polySelect') ? 'crosshair' : '';
      }
    } catch (e) {}
    if (MEASURE_TOOLS[tool]) {
      state.measure.tool = tool; state.measure.pts = []; state.measure.result = null;
      clearMeasureTemp(); openMeasurePanel(tool, true);
    }
    if (tool === 'polySelect') {
      // 按常用地图操作习惯：逐点单击圈选，双击 / 回车 / 「完成」闭合
      state.drawing = true; $('drawbar').classList.add('show'); updateDrawHint();
    } else if (MULTI_DRAW_TOOLS[tool]) {
      state.drawing = true; $('drawbar').classList.add('show'); updateDrawHint();
    } else if (TWO_CLICK_TOOLS[tool]) {
      state.drawing = true; state.twoClickStage = 0; showMapTip(tool === 'circle' ? '点击确定圆心' : '点击确定起点');
    }
  }
  function onMapClick(e) {
    if (!e.lnglat) return;
    var p = { lng: e.lnglat.getLng(), lat: e.lnglat.getLat() };
    // 多边形选择必须最先处理：叠层点击保护（400ms）和坐标拾取模式都会吞掉点击，
    // 一旦吞掉一个顶点，圈出来的形状就跟屏幕上看到的不一样了。
    if (state.tool === 'polySelect') {
      if (!state.drawing) { state.drawing = true; $('drawbar').classList.add('show'); }
      // 双击闭合时浏览器会先发两次 click：第二击与第一击位置几乎相同，丢掉它，
      // 否则多边形尾部会多出一个重合顶点（形状失真，圈选结果跟着偏）。
      var now = Date.now(), last = state._polyClick;
      if (last && (now - last.t) < 350 && Math.abs(last.lng - p.lng) < 1e-6 && Math.abs(last.lat - p.lat) < 1e-6) return;
      state._polyClick = { t: now, lng: p.lng, lat: p.lat };
      state.drawPts.push(p);
      paintSelDraft();
      updateDrawHint();
      if (state.drawPts.length === 1) showMapTip('继续单击圈定范围，双击或回车闭合（Esc 取消）');
      return;
    }
    // 原生叠层刚处理过点击（天地图的叠层事件不会阻止地图 click），别重复拾取
    if (state._overlayClickAt && (Date.now() - state._overlayClickAt) < 400) return;
    if (handleSwMapPick(p.lng, p.lat)) return;
    if (state.coordPanel.pickMode) { cpHandlePick(p); return; }
    // 未使用标注/绘制/测量工具时，点击地图上的图元即选中它（扇区、站点、线、面都支持）。
    // canvas 模式下的要素画在 pointer-events:none 的画布上，拿不到 DOM 事件，只能按像素自行拾取。
    if ((state.tool === 'pan' || state.tool === 'select') && !state.drawing && !state.twoClickStage) {
      var picked = pickFeatureAt(p.lng, p.lat);
      if (picked) { selectFromMapWithCycle(picked); return; }
      // 点到空白处：清除选中（按常用地图操作习惯）
      if (state.layers.selected != null) clearMapSelection();
    }
    if (state.tool === 'point') {
      addFeature({ kind: 'point', name: '标注点 ' + (++state.seq), text: '标注点', lng: p.lng, lat: p.lat,
        layerId: ensureDrawVectorLayer().id,
        symbol: { shape: 'dot-red', color: '#ea4335', size: 20, opacity: 100, fill: true, rotation: 0 } });
    } else if (state.tool === 'coord') showCoord(p);
    else if (state.drawing && TWO_CLICK_TOOLS[state.tool]) {
      state.drawPts.push(p);
      if (state.drawPts.length === 1) {
        showMapTip(state.tool === 'circle' ? '再点击圆周上一点' : '再点击终点');
        paintDrawDraft(); // 第一点落下就显示随光标变化的矩形 / 圆 / 箭头
      } else finishTwoClickShape();
    } else if (state.drawing) {
      state.drawPts.push(p);
      updateDrawHint();
      // 测量类工具：落节点黄点 + 立刻从该点拉出橡皮筋（点了就有反馈，不等下一帧）
      if (MEASURE_TOOLS[state.tool]) { paintRubberMarks(); _rubberLL = p; paintRubber(); }
      // 线 / 面标注：同样实时显示已画部分和跟随光标的虚线，点完不用等「完成」才看到
      else if (drawDraftActive()) paintDrawDraft();
    }
  }
  function showMapTip(text) {
    var el = $('mapTip'); el.textContent = text; el.classList.remove('hidden');
  }
  function updateDrawHint() {
    var n = state.drawPts.length, text = '', pts = state.drawPts, G = window.Geo;
    if (state.tool === 'polySelect') {
      $('drawHint').textContent = '多边形选择 · ' + n + ' 个顶点 · 双击 / 回车 / 完成 闭合圈选，Esc 取消';
      return;
    }
    if (MEASURE_TOOLS[state.tool] && !n) text = (MEASURE_NAMES[state.tool] || '测量') + ' · 请点击起点';
    else if (state.tool === 'ruler') text = '测距中 · ' + n + ' 点 · ' + formatLength(measurePathLength(pts));
    else if (state.tool === 'area') text = '测面中 · ' + n + ' 点 · ' + formatArea(measureArea(pts));
    else if (state.tool === 'bearing' && n >= 2) {
      var segs = [];
      for (var i = 1; i < n; i++) segs.push(G.formatAngle(G.bearing(pts[i - 1], pts[i]), state.measure.angleFmt));
      text = '方位角 · ' + segs.join(' / ');
    } else if (state.tool === 'angle' && n >= 3) {
      var angs = [];
      for (var j = 1; j < n - 1; j++) angs.push(G.formatAngle(G.angleAt(pts[j - 1], pts[j], pts[j + 1]), state.measure.angleFmt));
      text = '夹角 · ' + angs.join(' / ');
    } else if (state.tool === 'bearing') text = '方位角 · 请点击起点';
    else if (state.tool === 'angle') text = '夹角 · 请依次点击至少 3 个点';
    else if (state.tool === 'polygon') text = '面标注 · ' + n + ' 个顶点 · ' + formatArea(window.Geo.polygonArea(pts));
    else text = '线标注 · ' + n + ' 个节点 · ' + formatLength(window.Geo.pathLength(pts));
    $('drawHint').textContent = text + '（双击或点完成结束）';
    if (MEASURE_TOOLS[state.tool] && state.drawing && pts.length >= 2) {
      var tmp = buildMeasureResult(pts, state.tool);
      drawMeasureTemp(pts, state.tool, state.measure.showLabel, tmp.labels);
    }
  }
  function finishDraw() {
    var pts = state.drawPts.slice(), tool = state.tool;
    // 多边形选择：不是画图元，而是按圈出的范围选中图元
    if (tool === 'polySelect') { finishPolySelect(); return; }
    if (state.layers.clipDrawing && tool === 'polygon') {
      state.layers.clipDrawing = false;
      if (pts.length >= 3) applyClipMask(pts, '自绘多边形');
      else setStatus('裁剪多边形至少需要 3 个节点，已取消', false);
      cancelDraw();
      return;
    }
    if (MEASURE_TOOLS[tool]) { finishMeasure(pts, tool); return; }
    if (tool === 'line' && pts.length >= 2)
      addFeature({ kind: 'line', name: '线 ' + (++state.seq), points: pts, measure: formatLength(window.Geo.pathLength(pts)), layerId: ensureDrawVectorLayer().id });
    else if (tool === 'polygon' && pts.length >= 3)
      addFeature({ kind: 'polygon', name: '区域 ' + (++state.seq), points: pts, measure: formatArea(window.Geo.polygonArea(pts)), layerId: ensureDrawVectorLayer().id });
    else { setStatus('节点不足，绘制已取消', false); }
    cancelDraw();
  }
  function finishTwoClickShape() {
    var pts = state.drawPts.slice(), tool = state.tool;
    if (tool === 'rect' && pts.length === 2) {
      addFeature({ kind: 'rect', name: '矩形 ' + (++state.seq), points: rectPoints(pts[0], pts[1]), measure: formatArea(window.Geo.polygonArea(rectPoints(pts[0], pts[1]))), layerId: ensureDrawVectorLayer().id });
    } else if (tool === 'circle' && pts.length === 2) {
      var ring = circlePoints(pts[0], pts[1]);
      addFeature({ kind: 'circle', name: '圆 ' + (++state.seq), points: ring, center: pts[0], measure: formatArea(window.Geo.polygonArea(ring)), layerId: ensureDrawVectorLayer().id });
    } else if (tool === 'arrow' && pts.length === 2) {
      addFeature({ kind: 'arrow', name: '箭头 ' + (++state.seq), points: pts, measure: formatLength(window.Geo.distance(pts[0], pts[1])), layerId: ensureDrawVectorLayer().id });
    }
    cancelDraw();
  }
  function cancelDraw() {
    state.drawing = false; state.drawPts = []; state.twoClickStage = 0; state._polyClick = null;
    $('drawbar').classList.remove('show'); $('mapTip').classList.add('hidden');
    clearMeasureAux();
    clearSelDraft();
    clearDrawDraft();
  }
  function rectPoints(a, b) {
    return [
      { lng: a.lng, lat: a.lat }, { lng: b.lng, lat: a.lat },
      { lng: b.lng, lat: b.lat }, { lng: a.lng, lat: b.lat }
    ];
  }
  function toRad(d) { return d * Math.PI / 180; }
  function toDeg(r) { return r * 180 / Math.PI; }
  function bearing(a, b) {
    var y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
    var x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }
  function destinationPoint(p, meters, brng) {
    var R = 6378137, d = meters / R, b = toRad(brng), lat1 = toRad(p.lat), lng1 = toRad(p.lng);
    var lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
    var lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return { lng: toDeg(lng2), lat: toDeg(lat2) };
  }
  function circlePoints(center, edge) {
    var r = window.Geo.distance(center, edge), pts = [];
    for (var i = 0; i < 64; i++) pts.push(destinationPoint(center, r, i * 360 / 64));
    return pts;
  }
  function showCoord(p) {
    state.picked = p;
    var g = window.Geo.wgs84ToGcj02(p.lng, p.lat), b = window.Geo.gcj02ToBd09(g[0], g[1]);
    openRightTab('props');
    $('propEmpty').innerHTML = '<b>坐标拾取结果</b><br><br>WGS-84：' + p.lat.toFixed(7) + ', ' + p.lng.toFixed(7) +
      '<br>GCJ-02：' + g[1].toFixed(6) + ', ' + g[0].toFixed(6) +
      '<br>BD-09：' + b[1].toFixed(6) + ', ' + b[0].toFixed(6) +
      '<br><br><button id="btnAddPicked" class="btn primary sm">拾取为标注</button>';
    $('propForm').classList.add('hidden'); $('propEmpty').classList.remove('hidden');
    var btn = $('btnAddPicked'); if (btn) btn.addEventListener('click', addPickedAsMarker);
    setStatus('已拾取坐标：' + p.lng.toFixed(6) + ', ' + p.lat.toFixed(6), true);
  }
  function addPickedAsMarker() {
    if (!state.picked) return;
    addFeature({ kind: 'point', name: '拾取点 ' + (++state.seq), lng: state.picked.lng, lat: state.picked.lat });
    state.picked = null;
  }

  // ================= 测量工具组：结果对话框 / 临时成果 / 保存 / 复制 =================
  function measureLenFn() {
    return state.measure.distMode === 'ellipsoid' ? window.Geo.geodesicDistance : window.Geo.distance;
  }
  function measurePathLength(pts) {
    var f = measureLenFn(), s = 0;
    for (var i = 1; i < pts.length; i++) s += f(pts[i - 1], pts[i]);
    return s;
  }
  // 投影平面面积（CGCS2000 高斯 3 度带），贴近测绘口径
  function measureArea(pts) {
    if (pts.length < 3) return 0;
    try {
      var l0 = window.Geo.zoneInfo(pts[0].lng, 3).l0;
      var xy = pts.map(function (p) { return window.Geo.blToXY(p.lng, p.lat, { l0: l0, zonePrefix: false }); });
      var s = 0;
      for (var i = 0, n = xy.length; i < n; i++) {
        var j = (i + 1) % n;
        s += xy[i].easting * xy[j].northing - xy[j].easting * xy[i].northing;
      }
      return Math.abs(s) / 2;
    } catch (e) { return window.Geo.polygonArea(pts); }
  }
  function measureSegments(pts) {
    var f = measureLenFn(), cum = 0, out = [];
    for (var i = 1; i < pts.length; i++) {
      var len = f(pts[i - 1], pts[i]); cum += len;
      out.push({ i: i, len: len, cum: cum, toStart: f(pts[0], pts[i]), bearing: window.Geo.bearing(pts[i - 1], pts[i]) });
    }
    return out;
  }
  function measureAngles(pts) {
    var out = [];
    for (var i = 1; i < pts.length - 1; i++) out.push({ i: i, deg: window.Geo.angleAt(pts[i - 1], pts[i], pts[i + 1]) });
    return out;
  }
  function ptsCentroid(pts) {
    var x = 0, y = 0;
    pts.forEach(function (p) { x += p.lng; y += p.lat; });
    return { lng: x / pts.length, lat: y / pts.length };
  }
  function buildMeasureResult(pts, tool) {
    var G = window.Geo, r = { tool: tool, pts: pts.slice(), labels: [] };
    r.segments = measureSegments(pts);
    r.total = r.segments.reduce(function (s, x) { return s + x.len; }, 0);
    r.area = (tool === 'area') ? measureArea(pts) : 0;
    r.angles = (tool === 'angle') ? measureAngles(pts) : [];
    var af = state.measure.angleFmt, lb = [];
    if (tool === 'area') {
      var c = ptsCentroid(pts);
      lb.push({ lng: c.lng, lat: c.lat, text: formatArea(r.area) });
    } else {
      r.segments.forEach(function (s) {
        var mid = { lng: (pts[s.i - 1].lng + pts[s.i].lng) / 2, lat: (pts[s.i - 1].lat + pts[s.i].lat) / 2 };
        lb.push({ lng: mid.lng, lat: mid.lat, text: tool === 'bearing' ? G.formatAngle(s.bearing, af) : formatLength(s.len) });
      });
      if (tool === 'angle') r.angles.forEach(function (a) {
        lb.push({ lng: pts[a.i].lng, lat: pts[a.i].lat, text: G.formatAngle(a.deg, af) });
      });
      var last = pts[pts.length - 1];
      if (last && tool !== 'angle') lb.push({ lng: last.lng, lat: last.lat, text: '总长 ' + formatLength(r.total) });
    }
    r.labels = lb;
    r.text = measureResultText(r);
    return r;
  }
  function measureResultText(r) {
    var G = window.Geo, af = state.measure.angleFmt, L = [];
    L.push('测量方式：' + (MEASURE_NAMES[r.tool] || r.tool));
    L.push('计算方式：' + (state.measure.distMode === 'ellipsoid' ? '椭球距离（CGCS2000）' : '球面距离'));
    L.push('坐标系：WGS 84 / CGCS2000　角度格式：' + ({ deg: '十进制度', dms: '度分秒', quad: '象限方位' }[af] || af));
    if (r.tool === 'area') { L.push('总面积：' + formatArea(r.area)); L.push('周长：' + formatLength(r.total)); }
    else {
      L.push('总长度：' + formatLength(r.total));
      if (r.angles.length) L.push('夹角：' + r.angles.map(function (a) { return G.formatAngle(a.deg, af); }).join(' / '));
    }
    L.push('');
    L.push('序号,经度,纬度,段长,累计长度,点到起点距离,方位角');
    r.pts.forEach(function (p, i) {
      var s = r.segments[i - 1];
      L.push([i + 1, p.lng.toFixed(7), p.lat.toFixed(7),
        s ? formatLength(s.len) : '—', s ? formatLength(s.cum) : '0',
        s ? formatLength(s.toStart) : '0',
        s ? G.formatAngle(s.bearing, af) : '—'].join(','));
    });
    return L.join('\n');
  }
  function measureShort(r) {
    if (r.tool === 'area') return formatArea(r.area) + ' / 周长 ' + formatLength(r.total);
    if (r.tool === 'bearing') return r.segments.length + ' 段方位角';
    if (r.tool === 'angle') return r.angles.length + ' 个夹角：' + r.angles.map(function (a) { return window.Geo.formatAngle(a.deg, state.measure.angleFmt); }).join(' / ');
    return formatLength(r.total) + '（' + r.segments.length + ' 段）';
  }
  function finishMeasure(pts, tool) {
    var min = (tool === 'area' || tool === 'angle') ? 3 : 2;
    if (pts.length < min) { setStatus('节点不足（至少 ' + min + ' 点），测量已取消', false); cancelDraw(); return; }
    var r = buildMeasureResult(pts, tool);
    state.measure.result = r;
    cancelDraw();
    openMeasurePanel(tool, false);
    renderMeasurePanel();
    drawMeasureTemp(r.pts, tool, state.measure.showLabel, r.labels);
    setStatus(MEASURE_NAMES[tool] + '完成：' + measureShort(r), true);
  }
  function openMeasurePanel(tool, reset) {
    $('coordPanel').classList.add('hidden');
    state.coordPanel.pickMode = false;
    $('measurePanel').classList.remove('hidden');
    $('mpToolName').textContent = MEASURE_NAMES[tool] || MEASURE_NAMES[state.measure.tool] || '—';
    $('mpLenUnit').value = state.config.lengthUnit || 'auto';
    $('mpAreaUnit').value = state.config.areaUnit || 'auto';
    $('mpDistMode').value = state.measure.distMode;
    $('mpAngleFmt').value = state.measure.angleFmt;
    $('mpShowLabel').checked = state.measure.showLabel;
    if (reset) { state.measure.result = null; renderMeasurePanel(); }
  }
  function renderMeasurePanel() {
    var r = state.measure.result, box = $('mpSummary'), tbl = $('mpTable'), G = window.Geo;
    if (!r) {
      box.innerHTML = '<div class="ms-sub">选择测量工具后在地图上依次点击绘制，双击或点「完成」结束。<br>结果为临时成果，点「保存为矢量」才会存入左侧矢量图层。</div>';
      tbl.innerHTML = '<div class="mt-empty">暂无测量结果</div>';
      return;
    }
    var main = '', rows = [];
    if (r.tool === 'area') {
      main = formatArea(r.area);
      rows.push(['周长', formatLength(r.total)]);
      rows.push(['顶点数', r.pts.length + ' 个']);
      rows.push(['面积口径', 'CGCS2000 高斯投影平面']);
    } else if (r.tool === 'bearing') {
      main = r.segments.length ? G.formatAngle(r.segments[0].bearing, state.measure.angleFmt) : '—';
      rows.push(['首段方位角', main]);
      rows.push(['段数', r.segments.length + ' 段']);
      rows.push(['总长度', formatLength(r.total)]);
    } else if (r.tool === 'angle') {
      main = r.angles.length ? G.formatAngle(r.angles[0].deg, state.measure.angleFmt) : '—';
      rows.push(['首个夹角', main]);
      rows.push(['夹角数', r.angles.length + ' 个']);
      rows.push(['总长度', formatLength(r.total)]);
    } else {
      main = formatLength(r.total);
      rows.push(['段数', r.segments.length + ' 段']);
      if (r.segments.length) rows.push(['平均段长', formatLength(r.total / r.segments.length)]);
      if (r.segments.length) rows.push(['首段方位角', G.formatAngle(r.segments[0].bearing, state.measure.angleFmt)]);
    }
    box.innerHTML = '<div class="ms-main">' + escHtml(main) + '</div>' +
      rows.map(function (x) { return '<div class="ms-row"><em>' + escHtml(x[0]) + '</em><span>' + escHtml(x[1]) + '</span></div>'; }).join('') +
      '<div class="ms-sub">临时成果 · 点「保存为矢量」存入图层；「复制结果」可粘贴到 Word / 表格。</div>';
    var heads = ['#', '经度', '纬度', '段长', '累计', '距起点', '方位角'];
    if (r.tool === 'angle') heads.push('夹角');
    var html = '<table class="mp-table"><thead><tr>' + heads.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>';
    r.pts.forEach(function (p, i) {
      var s = r.segments[i - 1];
      var cells = [i + 1, p.lng.toFixed(4), p.lat.toFixed(4),
        s ? formatLength(s.len) : '—', s ? formatLength(s.cum) : '—',
        s ? formatLength(s.toStart) : '—',
        s ? escHtml(G.formatAngle(s.bearing, state.measure.angleFmt)) : '—'];
      if (r.tool === 'angle') cells.push(r.angles[i - 1] ? escHtml(G.formatAngle(r.angles[i - 1].deg, state.measure.angleFmt)) : '—');
      html += '<tr>' + cells.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>';
    });
    tbl.innerHTML = html + '</tbody></table>';
  }
  function clearMeasureTemp() {
    var f = state.measure.tempF;
    if (f) { removeOverlays(f); state.measure.tempF = null; }
  }
  function drawMeasureTemp(pts, tool, showLabel, labels) {
    clearMeasureTemp();
    if (!state.map || !window.T || !pts || !pts.length) return;
    var f = { _ov: null, _extra: [] };
    try {
      if (tool === 'area' && pts.length >= 3) {
        f._ov = new T.Polygon(lnglats(pts), { color: '#ffcc33', weight: 3, opacity: .95, fillColor: '#ffcc33', fillOpacity: .22 });
      } else if (pts.length >= 2) {
        f._ov = new T.Polyline(lnglats(pts), { color: '#ffcc33', weight: 3, opacity: .95 });
      }
    } catch (e) {}
    if (showLabel && labels && f._ov) labels.forEach(function (L) {
      try {
        var lb = new T.Label({ text: L.text, position: new T.LngLat(L.lng, L.lat), offset: new T.Point(6, -8) });
        if (lb.setStyle) lb.setStyle({
          color: '#ffe082', fontSize: '11px', backgroundColor: 'rgba(18,24,32,.86)',
          border: '1px solid #ffcc33', padding: '1px 5px'
        });
        f._extra.push(lb);
      } catch (e) {}
    });
    if (f._ov) f._ov._onMap = false;
    f._extra.forEach(function (o) { o._onMap = false; });
    addOverlays(f);
    state.measure.tempF = f;
  }
  // ---------- 测量橡皮筋：末点 ↔ 光标实时连线 ----------
  // 点下第一个节点后，末点与光标之间拉一条黄色虚线并实时显示读数，
  // 同时给每个已确认节点落一个小黄点 —— 解决"点了一下到底点没点上"看不出来的问题。
  var RUBBER_DOT = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13">' +
    '<circle cx="6.5" cy="6.5" r="4.4" fill="#ffcc33" stroke="#1b2027" stroke-width="2"/></svg>');
  var _rubberLL = null;

  function measureActive() {
    return !!(state.drawing && MEASURE_TOOLS[state.tool] && state.drawPts && state.drawPts.length);
  }
  function rubberObj() {
    if (!state.measure.rubber) state.measure.rubber = { line: null, onMap: false, marks: [], icon: null };
    return state.measure.rubber;
  }
  function rubberDotIcon() {
    var r = rubberObj();
    if (r.icon) return r.icon;
    try {
      r.icon = new T.Icon({
        iconUrl: RUBBER_DOT, iconSize: new T.Point(13, 13), iconAnchor: new T.Point(6.5, 6.5)
      });
    } catch (e) { r.icon = null; }
    return r.icon;
  }
  function clearRubberMarks() {
    var r = rubberObj();
    r.marks.forEach(function (m) { try { if (state.map) state.map.removeOverLay(m); } catch (e) {} });
    r.marks = [];
  }
  function paintRubberMarks() {
    clearRubberMarks();
    if (!state.map || !window.T || !MEASURE_TOOLS[state.tool]) return;
    var icon = rubberDotIcon();
    state.drawPts.forEach(function (p, i) {
      try {
        var mk = new T.Marker(new T.LngLat(p.lng, p.lat), { icon: icon, title: '节点 ' + (i + 1) });
        state.map.addOverLay(mk);
        rubberObj().marks.push(mk);
      } catch (e) {}
    });
  }
  function hideRubberLine() {
    var r = state.measure.rubber;
    if (r && r.line) { try { if (state.map) state.map.removeOverLay(r.line); } catch (e) {} }
    if (r) { r.line = null; r.onMap = false; }
    var tip = $('measureTip'); if (tip) { tip.classList.add('hidden'); tip.textContent = ''; }
  }
  function clearMeasureAux() {
    hideRubberLine();
    clearRubberMarks();
    _rubberLL = null;
  }
  function rubberText(last, cur) {
    var G = window.Geo;
    if (state.tool === 'ruler') return formatLength(measureLenFn()(last, cur));
    if (state.tool === 'bearing') return '方位角 ' + G.formatAngle(G.bearing(last, cur), state.measure.angleFmt);
    if (state.tool === 'angle' && state.drawPts.length >= 2) {
      var a = state.drawPts[state.drawPts.length - 2];
      return '夹角 ' + G.formatAngle(G.angleAt(a, last, cur), state.measure.angleFmt);
    }
    if (state.tool === 'area') {
      var poly = state.drawPts.concat([cur]);
      if (poly.length >= 3) return '面积 ' + formatArea(measureArea(poly));
      return formatLength(measureLenFn()(last, cur));
    }
    return formatLength(G.distance(last, cur));
  }
  function paintRubber() {
    if (!state.map || !window.T || !measureActive() || !_rubberLL) { hideRubberLine(); return; }
    var cur = _rubberLL, last = state.drawPts[state.drawPts.length - 1];
    if (!last) { hideRubberLine(); return; }
    var r = rubberObj();
    if (!r.line) {
      try {
        r.line = new T.Polyline([new T.LngLat(last.lng, last.lat), new T.LngLat(cur.lng, cur.lat)],
          { color: '#ffcc33', weight: 2, opacity: .95, lineStyle: 'dashed' });
      } catch (e) { r.line = null; return; }
    }
    if (!r.onMap) {
      try { state.map.addOverLay(r.line); r.onMap = true; } catch (e) { return; }
    }
    try {
      r.line.setLngLats([new T.LngLat(last.lng, last.lat), new T.LngLat(cur.lng, cur.lat)]);
    } catch (e) {}
    var tip = $('measureTip');
    if (!tip) return;
    var txt = rubberText(last, cur);
    if (!txt) { tip.classList.add('hidden'); return; }
    tip.textContent = txt;
    tip.classList.remove('hidden');
    repositionTip();
  }
  function repositionTip() {
    var tip = $('measureTip');
    if (!tip || tip.classList.contains('hidden') || !_rubberLL) return;
    if (!state.map || !window.T) return;
    var cp = null;
    try { cp = state.map.lngLatToContainerPoint(new T.LngLat(_rubberLL.lng, _rubberLL.lat)); } catch (e) { return; }
    if (!cp) return;
    tip.style.transform = 'translate3d(' + Math.round(cp.x) + 'px,' + Math.round(cp.y) + 'px,0)';
  }
  // 同步重绘：只更新一条两点的折线 + 一次投影，开销 <0.3ms，换来"线永远跟手"。
  // 不用 rAF 节流是因为窗口被遮挡/最小化时 rAF 会被挂起，测量线就会卡住。
  function scheduleRubber(ll) {
    if (ll) _rubberLL = ll;
    paintRubber();
  }
  function recalcMeasure() {
    var r = state.measure.result;
    if (!r) return;
    state.measure.result = buildMeasureResult(r.pts, r.tool);
    renderMeasurePanel();
    drawMeasureTemp(state.measure.result.pts, r.tool, state.measure.showLabel, state.measure.result.labels);
  }
  function saveMeasureAsFeature() {
    var r = state.measure.result;
    if (!r) { setStatus('暂无测量结果可保存', false); return; }
    var kind = r.tool === 'area' ? 'polygon' : 'line';
    var name = MEASURE_NAMES[r.tool] + ' ' + (++state.seq);
    addFeature({
      kind: kind, name: name, points: r.pts,
      measure: r.tool === 'area' ? formatArea(r.area) : formatLength(r.total),
      isMeasure: true, measureInfo: r, showMeasureLabel: state.measure.showLabel
    });
    clearMeasureTemp();
    setStatus(name + ' 已保存到「矢量」图层（' + r.pts.length + ' 个节点）', true);
  }
  function copyMeasureText() {
    var r = state.measure.result;
    if (!r) { setStatus('暂无测量结果可复制', false); return; }
    var text = measureResultText(r), ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta); ta.select();
    var done = false;
    try { done = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    if (!done && navigator.clipboard) { try { navigator.clipboard.writeText(text); done = true; } catch (e) {} }
    if (!done) showInfo('测量结果（可手动复制）', '<pre style="white-space:pre-wrap;font-size:12px;line-height:1.6">' + escHtml(text) + '</pre>');
    setStatus(done ? '测量结果已复制到剪贴板（含顶点坐标 / 分段 / 方位角）' : '已弹出结果文本，请手动复制', true);
  }
  function clearMeasure() {
    clearMeasureTemp(); clearMeasureAux(); state.measure.result = null;
    state.measure.done = false;
    // 关键：清空当前测量会话的已落节点。否则 drawing 仍为 true、drawPts 还有末点，
    // 鼠标一动 mousemove 会按末点重新拉出虚线，看起来"清不干净"。
    if (MEASURE_TOOLS[state.tool]) {
      state.drawPts = []; state.twoClickStage = 0; _rubberLL = null;
      if (state.drawing) updateDrawHint();     // 保持测量态，可直接点新起点
    }
    renderMeasurePanel();
    setStatus('已清除临时测量成果', true);
  }
  function redoMeasure() { pickTool(state.measure.tool || 'ruler'); }

  // ================= 坐标定位 / 投影转换工作台 =================
  function openCoordPanel(tab) {
    buildPinPickers();
    $('measurePanel').classList.add('hidden');
    state.coordPanel.pickMode = false;
    $('coordPanel').classList.remove('hidden');
    cpSyncMode(); cvSyncMode();
    var c = mapCenterSafe();
    if (c) {
      if (!$('cvLng').value) $('cvLng').value = c.lng.toFixed(6);
      if (!$('cvLat').value) $('cvLat').value = c.lat.toFixed(6);
    }
    // 坐标框填好之后再切页：切到「坐标定位」会立刻按当前地图中心落点
    if (tab) cpSwitchTab(tab, { fromCenter: true }); else cpAutoLocate({ fromCenter: true });
  }
  // 当前地图中心（地图未就绪或引擎异常时返回 null，绝不抛错）
  function mapCenterSafe() {
    if (!state.map || typeof state.map.getCenter !== 'function') return null;
    try {
      var c = state.map.getCenter();
      if (!c) return null;
      var lng = Number(c.getLng()), lat = Number(c.getLat());
      if (!isFinite(lng) || !isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
      return { lng: lng, lat: lat };
    } catch (e) { return null; }
  }
  function cpSwitchTab(t, opts) {
    $$('.cp-tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-ctab') === t); });
    $$('[data-cpane]').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-cpane') !== t); });
    state.coordPanel.pickMode = false;
    // 切到「坐标定位」即打点：用户点「定位」后地图上马上有点，不用再按按钮
    if (t === 'locate') cpAutoLocate(opts);
  }
  // 打开 / 切到坐标定位页时自动落点。
  // fromCenter=true（每次从工具栏/菜单打开面板）：落点＝当前地图中心，不用上次留下的旧坐标，
  // 这样无论之前定位过哪里，打开面板看到的永远是眼前这块地图的中心；
  // 面板内切 tab 时沿用输入框里的值，不打断用户手输。
  function cpAutoLocate(opts) {
    var panel = $('coordPanel');
    if (!panel || panel.classList.contains('hidden') || !state.map) return;
    var pane = document.querySelector('[data-cpane="locate"]');
    if (!pane || pane.classList.contains('hidden')) return;
    if (opts && opts.fromCenter && cpModeVal() === 'lnglat') {
      var c = mapCenterSafe();
      if (c) {
        $('cpLng').value = c.lng.toFixed(6);
        $('cpLat').value = c.lat.toFixed(6);
      }
    }
    if (!$('cpLng').value && !$('cpX').value) return;
    cpDoLocate({ auto: true });
  }
  function cpModeVal() { var e = document.querySelector('input[name="cpMode"]:checked'); return e ? e.value : 'lnglat'; }
  function cvModeVal() { var e = document.querySelector('input[name="cvMode"]:checked'); return e ? e.value : 'bl2xy'; }
  function cpSyncMode() {
    var m = cpModeVal();
    $('cpLngLatBox').classList.toggle('hidden', m !== 'lnglat');
    $('cpXYBox').classList.toggle('hidden', m !== 'xy');
    $('cpL0Row').classList.toggle('hidden', $('cpZoneMode').value !== 'l0');
  }
  function cvSyncMode() {
    var m = cvModeVal();
    $('cvBLBox').classList.toggle('hidden', m !== 'bl2xy');
    $('cvXYBox').classList.toggle('hidden', m !== 'xy2bl');
  }
  function cpFormatPoint(lng, lat) {
    var G = window.Geo, g = G.wgs84ToGcj02(lng, lat), b = G.gcj02ToBd09(g[0], g[1]);
    var xy = G.blToXY(lng, lat, { width: 3 });
    return '<b>WGS-84 / CGCS2000</b>：' + lat.toFixed(7) + ', ' + lng.toFixed(7) +
      '<br><b>GCJ-02</b>：' + g[1].toFixed(7) + ', ' + g[0].toFixed(7) +
      '<br><b>BD-09</b>：' + b[1].toFixed(7) + ', ' + b[0].toFixed(7) +
      '<br><b>高斯 XY（CGCS2000 / 3°带）</b>：X ' + xy.X.toFixed(3) + '　Y ' + xy.Y.toFixed(3) +
      '<br>带号 ' + xy.zone + '　中央子午线 ' + xy.l0 + '°';
  }
  function cpError(id, msg) { $(id).innerHTML = '<span style="color:var(--danger)">' + escHtml(msg) + '</span>'; }
  function cpDoLocate(opts) {
    var lng, lat, info = '';
    if (cpModeVal() === 'lnglat') {
      lng = parseFloat($('cpLng').value.trim()); lat = parseFloat($('cpLat').value.trim());
      if (!isFinite(lng) || !isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
        cpError('cpResult', '请输入有效经纬度（经度 -180~180，纬度 -90~90）'); return;
      }
    } else {
      var o = { crs: $('cpCrs').value }, zm = $('cpZoneMode').value;
      if (zm === 'l0') {
        o.mode = 'l0'; o.l0 = parseFloat($('cpL0').value);
        if (!isFinite(o.l0)) { cpError('cpResult', '请填写有效的中央子午线 L0'); return; }
      } else if (zm === 'zone6') { o.mode = 'zone6'; o.width = 6; }
      else if (zm === 'zone3') { o.mode = 'zone3'; o.width = 3; }
      var parsed = window.Geo.parseXY($('cpX').value, $('cpY').value, o);
      if (!parsed) { cpError('cpResult', 'XY 无法解析：请检查数值；无带号前缀时请选择「指定中央子午线 L0」'); return; }
      lng = parsed.lng; lat = parsed.lat;
      if (Math.abs(lng) > 180 || Math.abs(lat) > 90) { cpError('cpResult', '换算结果超出经纬度范围，请检查分带方式与椭球'); return; }
      info = '识别结果：' + parsed.width + ' 度带' + (parsed.zone ? '，带号 ' + parsed.zone : '') + '，中央子午线 ' + parsed.l0 + '°';
    }
    // 自动落点（刚打开面板）沿用当前缩放，避免地图刚打开就被拉到固定层级；手动定位仍按面板里的缩放级别
    var z;
    if (opts && opts.auto) {
      var curZ = (state.map && state.map.getZoom) ? Number(state.map.getZoom()) : 15;
      z = isFinite(curZ) ? Math.min(18, Math.max(1, Math.round(curZ))) : 15;
      $('cpZoom').value = z;
    } else {
      z = Math.min(18, Math.max(1, parseInt($('cpZoom').value, 10) || 15));
    }
    state.coordPanel.lastPoint = { lng: lng, lat: lat };
    // 地图尚未就绪时 centerAndZoom 可能抛错，别让异常掐断后面的坐标换算结果显示
    try {
      flyTo({ lng: lng, lat: lat, level: z, name: '坐标定位' }, false, { label: '', history: !(opts && opts.auto) });
    } catch (e) { setStatus('地图尚未就绪，坐标已记下，稍后会自动落点', false); }
    $('cpResult').innerHTML = (info ? '<div>' + escHtml(info) + '</div>' : '') + cpFormatPoint(lng, lat) +
      '<div style="margin-top:6px;color:var(--muted)">已按此坐标在地图上打点（打开面板时默认取当前地图中心）；图钉可直接拖动微调，点「保存为标注点」可存入矢量图层。</div>';
    setStatus('坐标定位成功：' + lng.toFixed(6) + ', ' + lat.toFixed(6), true);
  }
  // 定位点只能进矢量图层：栅格图层（按栅格值着色、样式锁定）、基站图层、系统叠加层都不能当宿主。
  // 活动图层不合规时，自动用「矢量」根下的「定位点」图层（没有就建一个并设为活动）。
  var LOCATE_LAYER_NAME = '定位点';
  function isVectorHostLayer(cn) {
    if (!cn || cn.type !== 'layer') return false;
    if (isSysLayer(cn) || cn.bsRoot) return false;
    if (isRasterStyleLocked(cn)) return false;           // 栅格图层（含挂在栅格根下的图层）
    var bsRoot = state.layers && state.layers.bsRootId;
    if (bsRoot != null && (String(cn.id) === String(bsRoot) || isDescendantLayer(bsRoot, cn.id))) return false;
    return true;
  }
  function ensureLocateVectorLayer() {
    var L = state.layers;
    var act = findLayerNode(L.activeLayerId);
    if (isVectorHostLayer(act)) return act;
    var exist = L.customNodes.filter(function (c) {
      return c.type === 'layer' && c.name === LOCATE_LAYER_NAME && isVectorHostLayer(c);
    })[0];
    if (exist) { L.activeLayerId = exist.id; return exist; }
    // 新建的图层父级为 null，即挂在「我的矢量图层」根下
    return newLayerNode('layer', LOCATE_LAYER_NAME, null);
  }
  // 点 / 线 / 矩形 / 圆 / 面 / 箭头成图时的默认宿主：矢量根下的「标注」图层。
  // 已有同名矢量图层就复用；没有就建一个，parentId=null 即挂在「我的矢量图层」下。
  function ensureDrawVectorLayer() {
    ensureDefaultLayer();  // 空项目先补默认「标注」层，避免 newLayerNode 里再建出第二个同名层
    var L = state.layers;
    var exist = (L.customNodes || []).filter(function (c) {
      return c && c.type === 'layer' && c.name === DRAW_LAYER_NAME && isVectorHostLayer(c);
    })[0];
    if (!exist) exist = newLayerNode('layer', DRAW_LAYER_NAME, null, { history: false });
    // 让图层树里的「活动」标记和预览颜色都指向真正写入的图层
    if (String(L.activeLayerId) !== String(exist.id)) { L.activeLayerId = exist.id; renderLayerTree(); }
    return exist;
  }
  function cpSavePoint() {
    var p = state.coordPanel.lastPoint;
    if (!p) { setStatus('请先完成一次坐标定位', false); return; }
    var host = ensureLocateVectorLayer();
    // 保持落点时的图钉样式：存下来的点沿用所选图标，不再冒出一个默认大头针
    addFeature({ kind: 'point', name: '定位点 ' + (++state.seq), lng: p.lng, lat: p.lat, pinStyle: currentPinStyleId(), layerId: host.id });
    hideLocatePin();   // 落点浮层收起，交给刚保存的矢量图钉，避免同一处叠两个标记
    state.layers.selectedLayerId = String(host.id);
    // 矢量根被整体关掉时点进圈也看不见，这里顺手打开并重新渲染图层树
    var turnedOn = false;
    if (state.layers.vectorVisible === false) { state.layers.vectorVisible = true; turnedOn = true; }
    renderLayerTree();
    setStatus('定位点已保存到矢量图层「' + host.name + '」' + (turnedOn ? '（已重新打开矢量图层）' : '') +
      '（沿用所选图标：' + pinStyleById(currentPinStyleId()).name + '）', true);
  }
  function cpStartPick() {
    state.coordPanel.pickMode = true;
    $('cpPickResult').innerHTML = '<span style="color:var(--primary)">拾取中…请在地图上单击任意位置</span>';
    setStatus('地图拾取已开启，请在地图上单击', true);
  }
  function cpHandlePick(p) {
    state.coordPanel.pickMode = false;
    state.coordPanel.lastPoint = { lng: p.lng, lat: p.lat };
    showLocatePin(p.lng, p.lat, '');   // 拾取后同样在地图上直接落点，不只是回填数字
    $('cpPickResult').innerHTML = cpFormatPoint(p.lng, p.lat);
    setStatus('已拾取坐标：' + p.lng.toFixed(6) + ', ' + p.lat.toFixed(6), true);
  }
  var cvLastText = '';
  function cvDo() {
    var crs = $('cvCrs').value, width = parseInt($('cvZone').value, 10) || 3;
    var l0v = parseFloat($('cvL0').value), hasL0 = isFinite(l0v);
    if (cvModeVal() === 'bl2xy') {
      var lng = parseFloat($('cvLng').value), lat = parseFloat($('cvLat').value);
      if (!isFinite(lng) || !isFinite(lat)) { cpError('cvResult', '请输入有效经纬度'); return; }
      var opts = { crs: crs, width: width, zonePrefix: $('cvPrefix').checked };
      if (hasL0) opts.l0 = l0v;
      var xy = window.Geo.blToXY(lng, lat, opts);
      $('cvResult').innerHTML = '<b>输入经纬度</b>：' + lat.toFixed(7) + ', ' + lng.toFixed(7) + '（' + crs + '）<br>' +
        '<b>X（东坐标）</b>：' + xy.X.toFixed(4) + '<br>' +
        '<b>Y（北坐标）</b>：' + xy.Y.toFixed(4) + '<br>' +
        width + ' 度带　带号 ' + xy.zone + '　中央子午线 ' + xy.l0 + '°';
      cvLastText = '经度,' + lng.toFixed(7) + '\n纬度,' + lat.toFixed(7) + '\nX,' + xy.X.toFixed(4) +
        '\nY,' + xy.Y.toFixed(4) + '\n带号,' + xy.zone + '\n中央子午线,' + xy.l0 + '\n坐标系,' + crs;
      setStatus('经纬度 → XY 换算完成（' + width + ' 度带，L0 ' + xy.l0 + '°）', true);
    } else {
      var o = { crs: crs, width: width };
      if (hasL0) { o.mode = 'l0'; o.l0 = l0v; }
      else if (width === 6) o.mode = 'zone6';
      var parsed = window.Geo.parseXY($('cvX').value, $('cvY').value, o);
      if (!parsed) { cpError('cvResult', 'XY 无法解析：X 未带带号前缀时请填写中央子午线 L0'); return; }
      $('cvResult').innerHTML = '<b>输入 XY</b>：X ' + parsed.X + '　Y ' + parsed.Y + '<br>' +
        '<b>经度 L</b>：' + parsed.lng.toFixed(7) + '<br>' +
        '<b>纬度 B</b>：' + parsed.lat.toFixed(7) + '<br>' +
        parsed.width + ' 度带　带号 ' + (parsed.zone || '—') + '　中央子午线 ' + parsed.l0 + '°　' + crs;
      cvLastText = 'X,' + parsed.X + '\nY,' + parsed.Y + '\n经度,' + parsed.lng.toFixed(7) +
        '\n纬度,' + parsed.lat.toFixed(7) + '\n带号,' + (parsed.zone || '') + '\n中央子午线,' + parsed.l0;
      setStatus('XY → 经纬度 换算完成', true);
    }
  }
  function cvCopy() {
    if (!cvLastText) { setStatus('请先执行一次换算', false); return; }
    var ta = document.createElement('textarea');
    ta.value = cvLastText; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta); ta.select();
    var done = false; try { done = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    setStatus(done ? '换算结果已复制' : '复制失败，请在结果中手动选取', true);
  }
  function cvSwap() {
    var next = cvModeVal() === 'bl2xy' ? 'xy2bl' : 'bl2xy';
    var el = document.querySelector('input[name="cvMode"][value="' + next + '"]');
    if (el) el.checked = true;
    cvSyncMode();
    setStatus('已切换换算方向，请填写对应坐标后点「换算」', true);
  }
  function bindMeasureUI() {
    $('mpClose').addEventListener('click', function () { $('measurePanel').classList.add('hidden'); });
    $('mpSave').addEventListener('click', saveMeasureAsFeature);
    $('mpCopy').addEventListener('click', copyMeasureText);
    $('mpClear').addEventListener('click', clearMeasure);
    $('mpRedo').addEventListener('click', redoMeasure);
    $('mpLenUnit').addEventListener('change', function () {
      state.config.lengthUnit = this.value; window.desktop.configWrite(state.config); applyUnitLabel(); recalcMeasure();
    });
    $('mpAreaUnit').addEventListener('change', function () {
      state.config.areaUnit = this.value; window.desktop.configWrite(state.config); applyUnitLabel(); recalcMeasure();
    });
    $('mpDistMode').addEventListener('change', function () { state.measure.distMode = this.value; recalcMeasure(); });
    $('mpAngleFmt').addEventListener('change', function () { state.measure.angleFmt = this.value; recalcMeasure(); });
    $('mpShowLabel').addEventListener('change', function () { state.measure.showLabel = this.checked; recalcMeasure(); });

    $('cpClose').addEventListener('click', function () { $('coordPanel').classList.add('hidden'); state.coordPanel.pickMode = false; });
    $$('.cp-tab').forEach(function (b) {
      b.addEventListener('click', function () { cpSwitchTab(b.getAttribute('data-ctab')); });
    });
    $$('input[name="cpMode"]').forEach(function (r) { r.addEventListener('change', cpSyncMode); });
    $$('input[name="cvMode"]').forEach(function (r) { r.addEventListener('change', cvSyncMode); });
    $('cpZoneMode').addEventListener('change', cpSyncMode);
    $('cpDoLocate').addEventListener('click', function () { cpDoLocate(); });
    // 坐标框里直接按回车＝点「定位」，不用再去点按钮
    ['cpLng', 'cpLat', 'cpX', 'cpY', 'cpL0', 'cpZoom'].forEach(function (id) {
      var el = $(id); if (!el) return;
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); cpDoLocate(); }
      });
    });
    $('cpSavePoint').addEventListener('click', cpSavePoint);
    $('cpStartPick').addEventListener('click', cpStartPick);
    $('cvDo').addEventListener('click', cvDo);
    $('cvCopy').addEventListener('click', cvCopy);
    $('cvSwap').addEventListener('click', cvSwap);
  }

  // ---------- 要素渲染 ----------
  function overlaysOf(f) {
    var arr = []; if (f._ov) arr.push(f._ov);
    (f._extra || []).forEach(function (o) { arr.push(o); });
    return arr;
  }
  function addOverlays(f) {
    if (!state.map) return;
    overlaysOf(f).forEach(function (ov) {
      if (!ov._onMap) { state.map.addOverLay(ov); ov._onMap = true; }
    });
  }
  function removeOverlays(f) {
    if (!state.map) return;
    // 不依赖 _onMap 标记：某些路径（批量重绘 / 图层可见性切换）会让标记与真实状态不同步，
    // 只按标记判断会留下摘不掉的孤儿叠层（表现为「点了清除，轮廓还在」）。
    overlaysOf(f).forEach(function (ov) {
      try { state.map.removeOverLay(ov); } catch (e) {}
      ov._onMap = false;
    });
  }
  function lnglats(points) { return points.map(function (p) { return new T.LngLat(p.lng, p.lat); }); }
  // ---------- 定位图标库 ----------
  // 参照 Google 地图标注：同一枚水滴图钉 + 不同配色 / 符号，落点和保存后共用。
  var PIN_STYLES = [
    { id: 'classic', name: '经典红', c1: '#ff5a75', c2: '#c60f45' },
    { id: 'sky', name: '天空蓝', c1: '#68b4ff', c2: '#1668dc' },
    { id: 'forest', name: '森林绿', c1: '#6ddb98', c2: '#0f9b55' },
    { id: 'amber', name: '琥珀黄', c1: '#ffd45f', c2: '#e09300' },
    { id: 'violet', name: '紫水晶', c1: '#c894ff', c2: '#7b2fd6' },
    { id: 'sunset', name: '日落橙', c1: '#ffa86b', c2: '#e2650d' },
    { id: 'teal', name: '青碧', c1: '#61ded4', c2: '#0d9792' },
    { id: 'slate', name: '石墨灰', c1: '#bcc7d5', c2: '#5a6675' },
    { id: 'star', name: '星标', c1: '#ffcf5c', c2: '#e39100', glyph: '<path d="M20 12l2.35 4.75 5.25.77-3.8 3.7.9 5.23L20 23.98l-4.7 2.47.9-5.23-3.8-3.7 5.25-.77z" fill="#fff"/>' },
    { id: 'flag', name: '旗帜', c1: '#6db5ff', c2: '#1a5fd0', glyph: '<path d="M16 12.4v15.2" stroke="#fff" stroke-width="2"/><path d="M17.6 13.4h9.2l-2.5 3.6 2.5 3.6h-9.2z" fill="#fff"/>' },
    { id: 'home', name: '家园', c1: '#74dc9d', c2: '#109a56', glyph: '<path d="M20 12.2l8 7.2h-2.6v7.1h-4.1v-4.6h-2.6v4.6h-4.1v-7.1H12z" fill="#fff"/>' },
    { id: 'target', name: '靶心', c1: '#c894ff', c2: '#7b2fd6', glyph: '<circle cx="20" cy="20.4" r="6.2" fill="none" stroke="#fff" stroke-width="2"/><circle cx="20" cy="20.4" r="2.1" fill="#fff"/>' }
  ];
  function pinStyleById(id) {
    if (id === 'locate') id = 'classic';  // 兼容早期版本写入的样式名
    for (var i = 0; i < PIN_STYLES.length; i++) if (PIN_STYLES[i].id === id) return PIN_STYLES[i];
    return PIN_STYLES[0];
  }
  function currentPinStyleId() {
    return (state.config && state.config.markerIcon) || 'classic';
  }
  function pinSvgData(st) {
    var inner = st.glyph
      ? st.glyph
      : '<circle cx="20" cy="20.4" r="7" fill="#fff" opacity=".96"/><circle cx="20" cy="20.4" r="3.4" fill="' + st.c2 + '"/>';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="46" height="55" viewBox="0 0 40 48">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + st.c1 + '"/><stop offset="1" stop-color="' + st.c2 + '"/></linearGradient></defs>' +
      '<path d="M20 46.4C14.2 40.8 4 31.6 4 20.4A16 16 0 1 1 36 20.4C36 31.6 25.8 40.8 20 46.4Z" ' +
      'fill="url(#g)" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>' + inner + '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  var _pinUriCache = {}, _pinIconCache = {};
  function pinDataUri(id) {
    var st = pinStyleById(id);
    if (!_pinUriCache[st.id]) _pinUriCache[st.id] = pinSvgData(st);
    return _pinUriCache[st.id];
  }
  function pinIcon(id) {
    var st = pinStyleById(id);
    if (!_pinIconCache[st.id] && window.T) {
      try {
        _pinIconCache[st.id] = new T.Icon({
          iconUrl: pinDataUri(st.id), iconSize: new T.Point(46, 55), iconAnchor: new T.Point(23, 55)
        });
      } catch (e) { return null; }
    }
    return _pinIconCache[st.id] || null;
  }
  function buildPinPickers() {
    ['pinPicker', 'cpPinPicker'].forEach(function (id) {
      var box = $(id);
      if (!box || box._built) return;
      box._built = true;
      box.innerHTML = PIN_STYLES.map(function (s) {
        return '<button type="button" class="pin-opt" data-pin-style="' + s.id + '" title="' + s.name + '">' +
          '<img src="' + pinDataUri(s.id) + '" alt="' + s.name + '"></button>';
      }).join('');
    });
    markPinPicker();
  }
  function markPinPicker() {
    var id = currentPinStyleId();
    document.querySelectorAll('.pin-opt').forEach(function (b) {
      var on = b.getAttribute('data-pin-style') === id;
      b.classList.toggle('sel', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var nm = $('pinPickName'); if (nm) nm.textContent = pinStyleById(id).name;
  }
  function choosePinStyle(id, ev) {
    if (!id || !pinStyleById(id)) return;
    if (ev && ev.stopPropagation) ev.stopPropagation();
    state.config.markerIcon = id;
    try { window.desktop.configWrite(state.config); } catch (e) {}
    markPinPicker();
    var img = $('lpPin');
    if (img && state._locPin) img.src = pinDataUri(id);   // 已落点时立即换图标
    setStatus('标记图标已切换为：' + pinStyleById(id).name, true);
  }
  // ---------- 符号库：Google Earth / Google Maps 经典标记，全部本地 SVG（断网可用） ----------
  // 模板占位符：{c}=主色 {l}=亮色 {w}=白色 {k}=深色 {t}=文字
  var SYMBOL_SHAPES = [];
  function _pin(id, name, color, glyph, text) {
    SYMBOL_SHAPES.push({ id: id, name: name, group: 'pin', kind: 'pin', color: color, glyph: glyph || '', text: text || '' });
  }
  function _sym(id, name, group, color, svg, text) {
    SYMBOL_SHAPES.push({ id: id, name: name, group: group, kind: 'geo', color: color, svg: svg, text: text || '' });
  }
  // ——— 经典图钉：8 色现代色 + 谷歌地球传统色 ———
  _pin('pin-red', '经典红', '#ea4335');
  _pin('pin-blue', '天空蓝', '#4285f4');
  _pin('pin-green', '森林绿', '#34a853');
  _pin('pin-yellow', '琥珀黄', '#fbbc05');
  _pin('pin-purple', '紫水晶', '#a142f4');
  _pin('pin-orange', '日落橙', '#ff6d00');
  _pin('pin-pink', '樱花粉', '#e91e63');
  _pin('pin-teal', '青碧色', '#00acc1');
  _pin('pin-ylw', 'GE 黄', '#ffcc00');
  _pin('pin-dblue', 'GE 深蓝', '#0066cc');
  _pin('pin-ltblue', 'GE 浅蓝', '#59c2ff');
  _pin('pin-dgreen', 'GE 深绿', '#00873c');
  _pin('pin-magenta', 'GE 紫红', '#cc00cc');
  _pin('pin-white', 'GE 白', '#9aa0a6');
  // ——— 带符号图钉（谷歌地球地标样式） ———
  _pin('pin-star', '图钉·星标', '#fbbc05', '<path d="M16 8.2l2.3 4.7 5.2.8-3.8 3.7.9 5.2-4.6-2.5-4.6 2.5.9-5.2-3.8-3.7 5.2-.8z" fill="#fff"/>');
  _pin('pin-flag', '图钉·旗帜', '#4285f4', '<path d="M12.5 8v14" stroke="#fff" stroke-width="1.8"/><path d="M14.5 9h8l-2.2 3.2L22.5 15h-8z" fill="#fff"/>');
  _pin('pin-home', '图钉·家园', '#34a853', '<path d="M16 8.4l7 6.2h-2.1v6.2h-3.1v-3.6h-3.7v3.6h-3.1v-6.2H9z" fill="#fff"/>');
  _pin('pin-target', '图钉·靶心', '#a142f4', '<circle cx="16" cy="14.3" r="5" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="16" cy="14.3" r="2.1" fill="#fff"/>');
  _pin('pin-info', '图钉·信息', '#1967d2', '<circle cx="16" cy="14.2" r="5.4" fill="none" stroke="#fff" stroke-width="1.7"/><path d="M16 12v5" stroke="#fff" stroke-width="2"/><circle cx="16" cy="9.8" r="1.1" fill="#fff"/>');
  _pin('pin-question', '图钉·问号', '#1967d2', '<path d="M12.8 11.6a3.3 3.3 0 0 1 6.4 1c0 2.2-3.2 2.6-3.2 5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="20.3" r="1.2" fill="#fff"/>');
  _pin('pin-warning', '图钉·警告', '#ea4335', '<path d="M16 8.6l6.4 11H9.6z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/><path d="M16 12.6v4" stroke="#fff" stroke-width="1.8"/><circle cx="16" cy="18.4" r="1" fill="#fff"/>');
  _pin('pin-camera', '图钉·相机', '#00acc1', '<path d="M9.5 11h4l1.4-2h2.2l1.4 2h4v9h-13z" fill="none" stroke="#fff" stroke-width="1.7"/><circle cx="16" cy="15.5" r="2.8" fill="#fff"/>');
  _pin('pin-plane', '图钉·飞机', '#0066cc', '<path d="M16 8c.8 0 1.3 1.5 1.3 3.8l5.7 5.3v2.1l-5.7-1.7-.8 4.8 2.3 1.6v1.3L16 24.7l-2.8 1.5v-1.3l2.3-1.6-.8-4.8-5.7 1.7v-2.1l5.7-5.3C14.7 9.5 15.2 8 16 8z" fill="#fff"/>');
  _pin('pin-bus', '图钉·公交', '#1967d2', '<rect x="10.5" y="9.5" width="11" height="9" rx="2" fill="none" stroke="#fff" stroke-width="1.6"/><path d="M11 14h10" stroke="#fff" stroke-width="1.4"/><circle cx="13" cy="19.5" r="1.4" fill="#fff"/><circle cx="19" cy="19.5" r="1.4" fill="#fff"/>');
  _pin('pin-car', '图钉·汽车', '#ff6d00', '<path d="M10 18l2-5h8l2 5v3h-3v-1.6h-6V21h-3z" fill="#fff"/>');
  _pin('pin-train', '图钉·火车', '#5f6368', '<rect x="11.5" y="8.5" width="9" height="11" rx="2" fill="none" stroke="#fff" stroke-width="1.6"/><path d="M12 13h8" stroke="#fff" stroke-width="1.4"/><circle cx="13.5" cy="20.5" r="1.3" fill="#fff"/><circle cx="18.5" cy="20.5" r="1.3" fill="#fff"/>');
  _pin('pin-hospital', '图钉·医院', '#ea4335', '<path d="M14.6 9h2.8v4.2h4.2v2.8h-4.2V21h-2.8v-5h-4.2v-2.8h4.2z" fill="#fff"/>');
  _pin('pin-school', '图钉·学校', '#a142f4', '<path d="M16 9l7 3.4-7 3.4-7-3.4z" fill="#fff"/><path d="M11.5 15v3.2c0 1.6 2 3 4.5 3s4.5-1.4 4.5-3V15" fill="none" stroke="#fff" stroke-width="1.5"/>');
  _pin('pin-tree', '图钉·树木', '#34a853', '<path d="M16 8.2l4.4 6h-2.6l3.4 4.4H10.8l3.4-4.4h-2.6z" fill="#fff"/><path d="M16 18.6v3.2" stroke="#fff" stroke-width="1.6"/>');
  _pin('pin-heart', '图钉·爱心', '#e91e63', '<path d="M16 20.4c-4.6-3-6.4-5-6.4-7.3a3.5 3.5 0 0 1 6.4-1.9 3.5 3.5 0 0 1 6.4 1.9c0 2.3-1.8 4.3-6.4 7.3z" fill="#fff"/>');
  _pin('pin-phone', '图钉·电话', '#1967d2', '<path d="M11.6 10.2c.6-.6 1.6-.8 2.3-.2l1.8 1.5c.6.5.7 1.3.3 1.9l-1 1.4c1.3 2 2.8 3.4 4.7 4.2l1.2-1.1c.6-.5 1.4-.4 1.9.2l1.3 1.8c.5.7.3 1.7-.4 2.1-4.4 2.8-10.6-1.9-12.9-6.7-1.6-3.3-.2-4.4-.2-4.4z" fill="#fff"/>');
  _pin('pin-mail', '图钉·邮件', '#ff6d00', '<rect x="9.5" y="11" width="13" height="9" rx="1.4" fill="none" stroke="#fff" stroke-width="1.6"/><path d="M10 12l6 4.6 6-4.6" fill="none" stroke="#fff" stroke-width="1.5"/>');
  _pin('pin-shopping', '图钉·购物', '#fbbc05', '<path d="M10.5 12.5h11l-1.2 8h-8.6z" fill="none" stroke="#fff" stroke-width="1.6"/><path d="M13 13a3 3 0 0 1 6 0" fill="none" stroke="#fff" stroke-width="1.6"/>');
  _pin('pin-money', '图钉·财经', '#34a853', '<circle cx="16" cy="14.4" r="5" fill="none" stroke="#fff" stroke-width="1.6"/><path d="M18 11.8c-.5-.8-1.2-1.2-2.1-1.2-1.3 0-2.1.6-2.1 1.5 0 2.2 4.3 1 4.3 3.2 0 1-.9 1.7-2.2 1.7-1 0-1.9-.4-2.4-1.3M16 9.8v9.4" fill="none" stroke="#fff" stroke-width="1.4"/>');
  _pin('pin-gear', '图钉·设置', '#5f6368', '<circle cx="16" cy="14.4" r="4.5" fill="none" stroke="#fff" stroke-width="1.5"/><circle cx="16" cy="14.4" r="1.8" fill="#fff"/><path d="M16 8.6v2M16 18.2v2M10.2 14.4h2M19.8 14.4h2M11.9 10.3l1.4 1.4M18.7 17.1l1.4 1.4M20.1 10.3l-1.4 1.4M13.3 17.1l-1.4 1.4" stroke="#fff" stroke-width="1.3"/>');
  // ——— 圆点 / 圆环（Google Maps 彩色点样式） ———
  var GE_DOTS = [
    ['red','红','#ea4335'],['blue','蓝','#4285f4'],['green','绿','#34a853'],['yellow','黄','#fbbc05'],
    ['purple','紫','#a142f4'],['orange','橙','#ff6d00'],['pink','粉','#e91e63'],['teal','青','#00acc1'],
    ['ylw','GE黄','#ffcc00'],['dblue','GE蓝','#0066cc'],['ltblue','浅蓝','#59c2ff'],['dgreen','深绿','#00873c']
  ];
  GE_DOTS.forEach(function (d) {
    _sym('dot-' + d[0], '圆点·' + d[1], 'dot', d[2], '<circle cx="16" cy="16" r="9" fill="{w}" stroke="{k}" stroke-opacity=".16" stroke-width="1"/><circle cx="16" cy="16" r="6.6" fill="{c}"/>');
    _sym('ring-' + d[0], '圆环·' + d[1], 'dot', d[2], '<circle cx="16" cy="16" r="9" fill="{w}" stroke="{k}" stroke-opacity=".16" stroke-width="1"/><circle cx="16" cy="16" r="7" fill="{w}"/><circle cx="16" cy="16" r="5" fill="none" stroke="{c}" stroke-width="3"/>');
  });
  _sym('bullseye','靶心','dot','#ea4335','<circle cx="16" cy="16" r="10" fill="{w}"/><circle cx="16" cy="16" r="7.6" fill="none" stroke="{c}" stroke-width="2.6"/><circle cx="16" cy="16" r="3.4" fill="{c}"/>');
  _sym('dot-half','半圆','dot','#4285f4','<circle cx="16" cy="16" r="8.6" fill="{w}" stroke="{k}" stroke-opacity=".2"/><path d="M16 7.4a8.6 8.6 0 0 1 0 17.2z" fill="{c}"/>');
  // ——— 桨形字母/数字牌（Google Earth paddle 系列） ———
  var GE_PLATE_COLORS = ['#ea4335','#4285f4','#34a853','#fbbc05','#a142f4','#ff6d00','#00acc1','#e91e63'];
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(function (ch, i) {
    _sym('plate-' + ch.toLowerCase(), '字牌 ' + ch, 'plate', GE_PLATE_COLORS[i % 8],
      '<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="2"/><text x="16" y="21.5" text-anchor="middle" font-family="Arial,sans-serif" font-size="14" font-weight="bold" fill="{w}">{t}</text>', ch);
  });
  '1234567890'.split('').forEach(function (ch, i) {
    _sym('plate-' + ch, '数字牌 ' + ch, 'plate', GE_PLATE_COLORS[i % 8],
      '<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="2"/><text x="16" y="21.5" text-anchor="middle" font-family="Arial,sans-serif" font-size="14" font-weight="bold" fill="{w}">{t}</text>', ch);
  });
  // ——— 分类图形（Google Earth shapes 系列） ———
  // 交通
  _sym('poi-bus','公交车','traffic','#1967d2','<rect x="6" y="5" width="20" height="19" rx="3" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M7 13h18" stroke="{w}" stroke-width="1.6"/><rect x="9" y="8" width="5" height="4" rx="1" fill="{w}"/><rect x="18" y="8" width="5" height="4" rx="1" fill="{w}"/><circle cx="10" cy="21" r="2.2" fill="{k}"/><circle cx="22" cy="21" r="2.2" fill="{k}"/>');
  _sym('poi-car','汽车','traffic','#ea4335','<path d="M5 18l3.2-7.5h15.6L27 18v5h-5v-2H10v2H5z" fill="{c}" stroke="{w}" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 17h14" stroke="{w}" stroke-width="1.4"/><circle cx="9.5" cy="22" r="1.8" fill="{k}"/><circle cx="22.5" cy="22" r="1.8" fill="{k}"/>');
  _sym('poi-taxi','出租车','traffic','#fbbc05','<path d="M5 19l3-7h16l3 7v4h-5v-2H10v2H5z" fill="{c}" stroke="{w}" stroke-width="1.5"/><rect x="13" y="8" width="6" height="3" rx="1" fill="{w}"/><circle cx="9.5" cy="22" r="1.8" fill="{k}"/><circle cx="22.5" cy="22" r="1.8" fill="{k}"/>');
  _sym('poi-train','火车','traffic','#5f6368','<rect x="8" y="4" width="16" height="20" rx="4" fill="{c}" stroke="{w}" stroke-width="1.6"/><rect x="10" y="8" width="12" height="7" rx="1.5" fill="{w}"/><circle cx="12" cy="21" r="1.8" fill="{w}"/><circle cx="20" cy="21" r="1.8" fill="{w}"/>');
  _sym('poi-plane','飞机','traffic','#0066cc','<path d="M16 3c1 0 1.6 2 1.6 4.8L25 15v3l-7.6-2.2-.9 6L20 24v2l-4-1.2L12 26v-2l2.5-1.8-.9-6L7 18v-3l7.4-7.2C14.4 5 15 3 16 3z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('poi-bike','自行车','traffic','#34a853','<circle cx="8" cy="22" r="5" fill="none" stroke="{c}" stroke-width="2.2"/><circle cx="24" cy="22" r="5" fill="none" stroke="{c}" stroke-width="2.2"/><path d="M8 22l5-10 5 10h6M13 12h4l3 10" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round"/>');
  _sym('poi-boat','轮船','traffic','#00acc1','<path d="M5 19h22l-3 5H8z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M16 4v14M16 6l8 10h-8" fill="none" stroke="{c}" stroke-width="2"/>');
  _sym('poi-fuel','加油站','traffic','#ea4335','<path d="M7 6h12v18H7z" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M9 10h8" stroke="{w}" stroke-width="1.5"/><path d="M19 10h4v12a2 2 0 0 0 4 0v-9l-3-3" fill="none" stroke="{c}" stroke-width="2"/>');
  _sym('poi-parking','停车场','traffic','#1967d2','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="2"/><path d="M12 22V10h5a4 4 0 0 1 0 8h-5" fill="none" stroke="{w}" stroke-width="2.6" stroke-linecap="round"/>');
  _sym('poi-trafficlight','红绿灯','traffic','#5f6368','<rect x="11" y="4" width="10" height="20" rx="3" fill="{c}" stroke="{w}" stroke-width="1.5"/><circle cx="16" cy="9" r="2.4" fill="#ea4335"/><circle cx="16" cy="15" r="2.4" fill="#fbbc05"/><circle cx="16" cy="21" r="2.4" fill="#34a853"/>');
  _sym('poi-road','公路','traffic','#5f6368','<path d="M10 4L6 28M22 4l4 24" stroke="{c}" stroke-width="3"/><path d="M16 6v4M16 14v4M16 22v4" stroke="{w}" stroke-width="2.6"/>');
  _sym('poi-bridge','桥梁','traffic','#1967d2','<path d="M3 20c5-9 21-9 26 0" fill="none" stroke="{c}" stroke-width="3"/><path d="M3 20h26M16 12v8M9 15v5M23 15v5" stroke="{c}" stroke-width="2"/>');
  _sym('poi-tunnel','隧道','traffic','#5f6368','<path d="M3 26L12 8l5 9 4-6 8 15z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M12 26v-6a4 4 0 0 1 8 0v6z" fill="{w}"/>');
  // 建筑与生活
  _sym('poi-home','住宅','building','#34a853','<path d="M16 4L3 15h4v13h18V15h4z" fill="{c}" stroke="{w}" stroke-width="1.6" stroke-linejoin="round"/><path d="M13 28v-8h6v8" fill="{w}"/>');
  _sym('poi-office','办公楼','building','#1967d2','<rect x="8" y="4" width="16" height="24" rx="1.5" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M11 9h3M18 9h3M11 14h3M18 14h3M11 19h3M18 19h3" stroke="{w}" stroke-width="1.8"/><path d="M14 28v-4h4v4" fill="{w}"/>');
  _sym('poi-school','学校','building','#a142f4','<path d="M16 6L4 13l12 7 12-7z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M8 16v7c0 2 3.6 4 8 4s8-2 8-4v-7" fill="none" stroke="{c}" stroke-width="2.4"/><path d="M28 5v9" stroke="{c}" stroke-width="1.8"/><path d="M28 5l4 1.5-4 1.5" fill="{c}"/>');
  _sym('poi-hospital','医院','building','#ea4335','<rect x="5" y="5" width="22" height="22" rx="3" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M13.5 9h5v4.5H23v5h-4.5V23h-5v-4.5H9v-5h4.5z" fill="{w}"/>');
  _sym('poi-bank','银行','building','#fbbc05','<path d="M16 4L3 11h26z" fill="{c}" stroke="{w}" stroke-width="1.4"/><path d="M5 26h22M7 13v12M13 13v12M19 13v12M25 13v12" stroke="{c}" stroke-width="2.4"/>');
  _sym('poi-post','邮局','building','#1967d2','<rect x="4" y="9" width="24" height="16" rx="2" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M5 11l11 8 11-8" fill="none" stroke="{w}" stroke-width="1.8"/>');
  _sym('poi-library','图书馆','building','#a142f4','<path d="M5 8h9v18H5zM18 8h9v18h-9z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M7 12h5M20 12h5" stroke="{w}" stroke-width="1.5"/>');
  _sym('poi-museum','博物馆','building','#fbbc05','<path d="M16 4a9 9 0 0 0-9 9h18a9 9 0 0 0-9-9z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M5 26h22M7 14v11M13 14v11M19 14v11M25 14v11" stroke="{c}" stroke-width="2.2"/>');
  _sym('poi-church','教堂','building','#5f6368','<path d="M16 3l5 6h-10z" fill="{c}"/><path d="M9 10h14v17H9z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M16 13v8M12 17h8" stroke="{w}" stroke-width="2.2"/>');
  _sym('poi-police','警察局','building','#1967d2','<path d="M16 4l11 4v9c0 7-5 11-11 13-6-2-11-6-11-13V8z" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M16 10l1.5 3.3 3.6.4-2.7 2.4.8 3.6-3.2-1.9-3.2 1.9.8-3.6-2.7-2.4 3.6-.4z" fill="{w}"/>');
  _sym('poi-fire','消防局','building','#ea4335','<path d="M5 6h22v20H5z" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M18 10c1 3-2 3-1 6 1-1 2-2 2-3 2 2 3 4 3 6a6 6 0 0 1-12 0c0-3 3-5 4-8 1 2 2 2 2 2 1-1 1-2 2-3z" fill="{w}"/>');
  _sym('poi-hotel','酒店','building','#ff6d00','<rect x="4" y="7" width="24" height="19" rx="2" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M14 10v13M18 10v13" stroke="{w}" stroke-width="1.6"/><path d="M14 16h4" stroke="{w}" stroke-width="2"/>');
  _sym('poi-restaurant','餐厅','building','#ea4335','<path d="M10 4v9M7 4v5a3 3 0 0 0 6 0V4M10 13v15" fill="none" stroke="{c}" stroke-width="2.2" stroke-linecap="round"/><path d="M22 4c-3 3-3 7 0 9v15" fill="none" stroke="{c}" stroke-width="2.2" stroke-linecap="round"/>');
  _sym('poi-cafe','咖啡馆','building','#8d6e63','<path d="M6 9h17v9a7 7 0 0 1-7 7h-3a7 7 0 0 1-7-7z" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M23 11h3a3 3 0 0 1 0 6h-3" fill="none" stroke="{c}" stroke-width="2"/><path d="M10 5c0 2 2 2 2 0M15 5c0 2 2 2 2 0" stroke="{k}" stroke-opacity=".5" stroke-width="1.5"/>');
  _sym('poi-shopping','商店','building','#fbbc05','<path d="M4 11l2-7h20l2 7z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M6 11v15h20V11" fill="none" stroke="{c}" stroke-width="2"/><path d="M11 26v-9h10v9" fill="{w}"/>');
  _sym('poi-pharmacy','药店','building','#34a853','<rect x="5" y="5" width="22" height="22" rx="3" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M13.5 9h5v4.5H23v5h-4.5V23h-5v-4.5H9v-5h4.5z" fill="{w}"/>');
  _sym('poi-cinema','电影院','building','#a142f4','<rect x="4" y="5" width="24" height="22" rx="3" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M12 11l8 5-8 5z" fill="{w}"/>');
  _sym('poi-factory','工厂','building','#5f6368','<path d="M4 27V13l8 5v-5l8 5V9h8v18z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M20 9V5h4v4" fill="{c}"/><rect x="7" y="20" width="4" height="4" fill="{w}"/><rect x="14" y="20" width="4" height="4" fill="{w}"/>');
  // 自然与天气
  _sym('poi-tree','树木','nature','#34a853','<path d="M16 3l7 10h-3.5l5 7H6.5l5-7H8z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M16 20v9" stroke="#8d6e63" stroke-width="3"/>');
  _sym('poi-forest','森林','nature','#00873c','<path d="M8 11l4 6H9.5l3.5 5H3.5l3.5-5H6zM24 11l4 6h-2.5l3.5 5h-9.5l3.5-5H22z" fill="{c}" stroke="{w}" stroke-width="1.2"/><path d="M16 6l6 9h-3l4 6H9l4-6h-3z" fill="{l}" stroke="{w}" stroke-width="1.2"/><path d="M16 21v8" stroke="#8d6e63" stroke-width="2.5"/>');
  _sym('poi-mountain','山峰','nature','#5f6368','<path d="M2 27L12 8l6 10 4-6 8 15z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M9 14l3-6 2 4" fill="{w}"/>');
  _sym('poi-snowmountain','雪山','nature','#4285f4','<path d="M2 27L12 7l6 11 4-6 8 15z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M12 7l4 11-4-3-3 3z" fill="{w}"/>');
  _sym('poi-water','湖泊','nature','#00acc1','<path d="M16 4C11 11 5 17 5 21a11 11 0 0 0 22 0c0-4-6-10-11-17z" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M9 21c0 3 2 5 5 5" fill="none" stroke="{w}" stroke-width="1.8" stroke-linecap="round"/>');
  _sym('poi-beach','海滩','nature','#fbbc05','<circle cx="22" cy="8" r="4" fill="#fbbc05"/><path d="M4 27c5-12 15-17 24-17" stroke="#ea4335" stroke-width="4" fill="none"/><path d="M3 28h26" stroke="{c}" stroke-width="2"/>');
  _sym('poi-flower','花朵','nature','#e91e63','<circle cx="16" cy="9" r="4" fill="{c}"/><circle cx="23" cy="16" r="4" fill="{c}"/><circle cx="16" cy="23" r="4" fill="{c}"/><circle cx="9" cy="16" r="4" fill="{c}"/><circle cx="16" cy="16" r="3.5" fill="#fbbc05"/>');
  _sym('poi-sun','太阳','nature','#fbbc05','<circle cx="16" cy="16" r="6.5" fill="{c}"/><path d="M16 2v4M16 26v4M2 16h4M26 16h4M6 6l3 3M23 23l3 3M26 6l-3 3M9 23l-3 3" stroke="{c}" stroke-width="2.4" stroke-linecap="round"/>');
  _sym('poi-cloud','云','nature','#4285f4','<path d="M8 24a6 6 0 0 1 1-11.9 8 8 0 0 1 15 2.4A5.5 5.5 0 0 1 24 24z" fill="{c}" stroke="{w}" stroke-width="1.5"/>');
  _sym('poi-rain','雨','nature','#1967d2','<path d="M8 20a6 6 0 0 1 1-11.9 8 8 0 0 1 15 2.4A5.5 5.5 0 0 1 24 20z" fill="{c}" stroke="{w}" stroke-width="1.4"/><path d="M10 23l-2 5M17 23l-2 5M24 23l-2 5" stroke="{c}" stroke-width="2.2" stroke-linecap="round"/>');
  _sym('poi-snow','雪','nature','#00acc1','<path d="M8 20a6 6 0 0 1 1-11.9 8 8 0 0 1 15 2.4A5.5 5.5 0 0 1 24 20z" fill="{c}" stroke="{w}" stroke-width="1.4"/><path d="M10 25v4M8 27h4M21 25v4M19 27h4" stroke="{c}" stroke-width="1.8"/>');
  _sym('poi-storm','雷雨','nature','#5f6368','<path d="M8 19a6 6 0 0 1 1-11.9 8 8 0 0 1 15 2.4A5.5 5.5 0 0 1 24 19z" fill="{c}" stroke="{w}" stroke-width="1.4"/><path d="M18 19l-6 8h5l-2 6 8-9h-5z" fill="#fbbc05"/>');
  _sym('poi-volcano','火山','nature','#ea4335','<path d="M3 27L12 11h8l9 16z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M12 11c0-3 2-4 2-6M18 11c1-3 3-4 3-6" stroke="{k}" stroke-opacity=".5" stroke-width="2" fill="none"/><path d="M13 16l3 4 3-4" fill="#fbbc05"/>');
  _sym('poi-earth','地球','nature','#1967d2','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M5 16h22M16 5c4 4 4 18 0 22M16 5c-4 4-4 18 0 22" fill="none" stroke="{w}" stroke-width="1.3"/>');
  _sym('poi-compass','方位','nature','#ea4335','<circle cx="16" cy="16" r="11" fill="{w}" stroke="{c}" stroke-width="2"/><path d="M20 12l-2 7-7 2 6-2z" fill="{c}"/>');
  // 活动与其他
  _sym('poi-flag','旗帜','other','#ea4335','<path d="M9 4v25" stroke="{c}" stroke-width="2.6"/><path d="M10 5h16l-4 5 4 5H10z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('poi-star','星标','other','#fbbc05','<path d="M16 3l4 8.3 9 1.2-6.6 6.3 1.7 9-8.1-4.5-8.1 4.5 1.7-9L3 12.5l9-1.2z" fill="{c}" stroke="{w}" stroke-width="1.5"/>');
  _sym('poi-heart','爱心','other','#e91e63','<path d="M16 28C6 21 3 16 3 11.5A6.5 6.5 0 0 1 16 8a6.5 6.5 0 0 1 13 3.5C29 16 26 21 16 28z" fill="{c}" stroke="{w}" stroke-width="1.5"/>');
  _sym('poi-camera','相机','other','#00acc1','<path d="M4 10h6l2-3h8l2 3h6v16H4z" fill="{c}" stroke="{w}" stroke-width="1.6"/><circle cx="16" cy="18" r="5" fill="{w}"/><circle cx="16" cy="18" r="2.6" fill="{c}"/>');
  _sym('poi-phone','电话','other','#1967d2','<path d="M9 5c1-1 3-1 4 0l3 3c1 1 1 2 0 3l-2 3c3 5 7 8 11 10l2-2c1-1 3-1 4 0l2 3c1 1 1 3 0 4-6 6-18-1-23-11-3-6-2-10-1-11z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('poi-wifi','无线','other','#34a853','<path d="M16 25a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10 18a9 9 0 0 1 12 0M6 14a15 15 0 0 1 20 0" fill="{c}" stroke="{c}" stroke-width="2.4" stroke-linecap="round"/>');
  _sym('poi-info','信息','other','#1967d2','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="1.8"/><path d="M16 14v8" stroke="{w}" stroke-width="2.4"/><circle cx="16" cy="10" r="1.7" fill="{w}"/>');
  _sym('poi-warning','警告','other','#ea4335','<path d="M16 3l14 25H2z" fill="{c}" stroke="{w}" stroke-width="1.6" stroke-linejoin="round"/><path d="M16 11v8" stroke="{w}" stroke-width="2.4"/><circle cx="16" cy="23" r="1.5" fill="{w}"/>');
  _sym('poi-ban','禁止','other','#ea4335','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="2"/><path d="M8 24L24 8" stroke="{w}" stroke-width="3"/>');
  _sym('poi-clock','时钟','other','#5f6368','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="1.8"/><path d="M16 9v7l5 3" fill="none" stroke="{w}" stroke-width="2.2" stroke-linecap="round"/>');
  _sym('poi-calendar','日历','other','#1967d2','<rect x="4" y="7" width="24" height="21" rx="2" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M4 13h24M10 4v6M22 4v6" stroke="{w}" stroke-width="2"/><rect x="8" y="17" width="4" height="4" fill="{w}"/><rect x="15" y="17" width="4" height="4" fill="{w}"/>');
  _sym('poi-money','钱币','other','#34a853','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="1.8"/><path d="M19 11c-.8-1.4-1.8-2-3.2-2-2 0-3.2 1-3.2 2.4 0 3.4 6.8 1.5 6.8 4.8 0 1.6-1.4 2.6-3.4 2.6-1.5 0-2.8-.6-3.6-1.8M16 8v16" fill="none" stroke="{w}" stroke-width="1.8"/>');
  _sym('poi-cart','购物车','other','#ff6d00','<path d="M3 6h4l3 13h15l3-9H8" fill="none" stroke="{c}" stroke-width="2.4" stroke-linejoin="round"/><circle cx="12" cy="25" r="2" fill="{c}"/><circle cx="22" cy="25" r="2" fill="{c}"/>');
  _sym('poi-luggage','行李','other','#a142f4','<rect x="8" y="8" width="16" height="19" rx="2" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M12 8V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3M12 14v7M20 14v7" stroke="{w}" stroke-width="1.8"/>');
  _sym('poi-tent','露营','other','#34a853','<path d="M16 5L3 27h26z" fill="{c}" stroke="{w}" stroke-width="1.5"/><path d="M16 5l6 22-6-8z" fill="{l}"/><path d="M16 19v8" stroke="{w}" stroke-width="1.5"/>');
  _sym('poi-fishing','垂钓','other','#00acc1','<path d="M24 5v10a7 7 0 0 1-14 0" fill="none" stroke="{c}" stroke-width="2.4"/><path d="M10 15c-3 0-4 4-2 6 2 2 6 1 7-2" fill="none" stroke="{c}" stroke-width="2"/><circle cx="24" cy="5" r="2" fill="{c}"/>');
  _sym('poi-soccer','足球','other','#5f6368','<circle cx="16" cy="16" r="11" fill="{c}" stroke="{w}" stroke-width="1.6"/><path d="M16 10l5 4-2 6h-6l-2-6z" fill="{w}"/><path d="M16 5v5M7 13l4 1M25 13l-4 1M11 24l2-4M21 24l-2-4" stroke="{w}" stroke-width="1.3"/>');
  _sym('poi-key','钥匙','other','#fbbc05','<circle cx="11" cy="12" r="6" fill="none" stroke="{c}" stroke-width="3"/><path d="M15 16l11 11M20 21l3-3M23 24l3-3" stroke="{c}" stroke-width="3" stroke-linecap="round"/>');
  _sym('poi-tool','工具','other','#5f6368','<path d="M6 26L20 12a5 5 0 0 1 6-6l-4 4 2 2 4-4a5 5 0 0 1-6 6L8 30z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  // 箭头 / 导航
  _sym('arrow-up','箭头·上','arrow','#ea4335','<path d="M16 3l10 12h-6v13h-8V15H6z" fill="{c}" stroke="{w}" stroke-width="1.5" stroke-linejoin="round"/>');
  _sym('arrow-down','箭头·下','arrow','#34a853','<path d="M16 29L6 17h6V4h8v13h6z" fill="{c}" stroke="{w}" stroke-width="1.5" stroke-linejoin="round"/>');
  _sym('arrow-left','箭头·左','arrow','#4285f4','<path d="M3 16l12-10v6h13v8H15v6z" fill="{c}" stroke="{w}" stroke-width="1.5" stroke-linejoin="round"/>');
  _sym('arrow-right','箭头·右','arrow','#fbbc05','<path d="M29 16L17 6v6H4v8h13v6z" fill="{c}" stroke="{w}" stroke-width="1.5" stroke-linejoin="round"/>');
  _sym('arrow-ne','箭头·右上','arrow','#a142f4','<path d="M8 24L24 8v8h5V4h-12v5h8L7 29z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('arrow-nw','箭头·左上','arrow','#a142f4','<path d="M24 24L8 8v8H3V4h12v5H7l17 20z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('arrow-se','箭头·右下','arrow','#00acc1','<path d="M8 8l16 16v-8h5v12H17v-5h8L7 3z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('arrow-sw','箭头·左下','arrow','#00acc1','<path d="M24 8L8 24v-8H3v12h12v-5H7l17-17z" fill="{c}" stroke="{w}" stroke-width="1.3"/>');
  _sym('arrow-circ','环形箭头','arrow','#1967d2','<path d="M25 16a9 9 0 1 1-4-7.5" fill="none" stroke="{c}" stroke-width="3.2"/><path d="M20 3l5 6-6 4" fill="none" stroke="{c}" stroke-width="3" stroke-linejoin="round"/>');
  _sym('arrow-turn','转向箭头','arrow','#ff6d00','<path d="M10 28V13a6 6 0 0 1 6-6h9" fill="none" stroke="{c}" stroke-width="3"/><path d="M21 3l6 4-6 4" fill="none" stroke="{c}" stroke-width="3" stroke-linejoin="round"/>');
  _sym('arrow-nav','导航指针','arrow','#ea4335','<path d="M16 3l12 26-12-6-12 6z" fill="{c}" stroke="{w}" stroke-width="1.6" stroke-linejoin="round"/>');
  // 几何符号（兼容旧 id）
  _sym('circle','圆点','geo','#ea4335','<circle cx="16" cy="16" r="9" fill="{c}" stroke="{w}" stroke-width="2"/>');
  _sym('ring','圆环','geo','#4285f4','<circle cx="16" cy="16" r="9" fill="{inner}" stroke="{c}" stroke-width="3"/>');
  _sym('bullseye-geo','靶心','geo','#ea4335','<circle cx="16" cy="16" r="9" fill="{inner}" stroke="{c}" stroke-width="2.6"/><circle cx="16" cy="16" r="3" fill="{c}"/>');
  _sym('square','方形','geo','#ea4335','<rect x="7" y="7" width="18" height="18" fill="{c}" stroke="{w}" stroke-width="2"/>');
  _sym('square-hollow','空心方','geo','#4285f4','<rect x="7" y="7" width="18" height="18" fill="{inner}" stroke="{c}" stroke-width="3"/>');
  _sym('triangle','三角形','geo','#34a853','<path d="M16 6L26 25H6Z" fill="{c}" stroke="{w}" stroke-width="2"/>');
  _sym('triangle-hollow','空心三角','geo','#4285f4','<path d="M16 6L26 25H6Z" fill="{inner}" stroke="{c}" stroke-width="2.6"/>');
  _sym('diamond','菱形','geo','#a142f4','<path d="M16 5L27 16 16 27 5 16Z" fill="{c}" stroke="{w}" stroke-width="2"/>');
  _sym('pentagon','五边形','geo','#fbbc05','<path d="M16 5L26 12.4 22.3 24H9.7L6 12.4Z" fill="{c}" stroke="{w}" stroke-width="2"/>');
  _sym('hexagon','六边形','geo','#00acc1','<path d="M16 5L26 10.5V21.5L16 27 6 21.5V10.5Z" fill="{c}" stroke="{w}" stroke-width="2"/>');
  _sym('star','星形','geo','#fbbc05','<path d="M16 5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L16 20l-5.9 3 1.2-6.5-4.8-4.6 6.6-.9z" fill="{c}" stroke="{w}" stroke-width="1.8"/>');
  _sym('cross','十字','geo','#ea4335','<path d="M13 5h6v8h8v6h-8v8h-6v-8H5v-6h8z" fill="{c}" stroke="{w}" stroke-width="1.6"/>');
  function symbolById(id) {
    if (id === 'bullseye') id = 'bullseye-geo'; // 兼容旧项目 id
    for (var i = 0; i < SYMBOL_SHAPES.length; i++) if (SYMBOL_SHAPES[i].id === id) return SYMBOL_SHAPES[i];
    return SYMBOL_SHAPES[0];
  }
  function symbolLighten(hex, f) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return hex || '#fff';
    var n = parseInt(m[1], 16), out = [];
    [n >> 16 & 255, n >> 8 & 255, n & 255].forEach(function (v) {
      out.push(('0' + Math.round(v + (255 - v) * f).toString(16)).slice(-2));
    });
    return '#' + out.join('');
  }
  function normalizeSymbol(sym) {
    if (!sym || !sym.shape || sym.shape === 'default' || sym.shape === 'none') return null;
    var sh = symbolById(sym.shape);
    if (!sh || (!sh.svg && sh.kind !== 'pin')) return null;
    var defSize = sh.kind === 'pin' ? 30 : 20;
    return {
      shape: sh.id,
      color: /^#[0-9a-f]{6}$/i.test(sym.color || '') ? sym.color : (sh.color || '#1a73e8'),
      size: Math.max(8, Math.min(64, Number(sym.size) || defSize)),
      opacity: typeof sym.opacity === 'number' ? Math.max(0, Math.min(100, sym.opacity)) : 100,
      fill: sym.fill !== false,
      rotation: Number(sym.rotation) || 0,
      offsetX: Math.max(-20, Math.min(20, Number(sym.offsetX) || 0)),
      offsetY: Math.max(-20, Math.min(20, Number(sym.offsetY) || 0))
    };
  }
  function symbolSvgDataUri(sym) {
    var s = normalizeSymbol(sym) || { shape: 'pin-red', color: '#ea4335', size: 30, opacity: 100, fill: true, rotation: 0 };
    var sh = symbolById(s.shape);
    var isPin = sh.kind === 'pin';
    var w = Math.max(8, Math.round(s.size));
    var h = isPin ? Math.round(w * 1.3125) : w;
    var vb = isPin ? '0 0 32 42' : '0 0 32 32';
    var c = s.color, c1 = symbolLighten(c, 0.42);
    var t = String(sh.text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    function applyVars(p) {
      if (!s.fill) p = p.replace(/fill="\{c\}"/g, 'fill="none"').replace(/fill="\{l\}"/g, 'fill="none"');
      return p.split('{c}').join(c).split('{l}').join(c1).split('{inner}').join(s.fill ? '#fff' : 'none')
        .split('{w}').join('#ffffff').split('{k}').join('#3c4043').split('{t}').join(t);
    }
    var body;
    if (isPin) {
      var d = 'M16 41C15.6 41 15.2 40.6 15.2 39.6C15.2 34.5 6 26 6 17.2C6 9.4 10.2 4 16 4C21.8 4 26 9.4 26 17.2C26 26 16.8 34.5 16.8 39.6C16.8 40.6 16.4 41 16 41Z';
      var inner = sh.glyph ? applyVars(sh.glyph)
        : (sh.text
          ? '<text x="16" y="19" text-anchor="middle" font-family="Arial,sans-serif" font-size="13" font-weight="bold" fill="#fff">' + t + '</text>'
          : '<circle cx="16" cy="16" r="5.4" fill="#fff"/><circle cx="16" cy="16" r="2.5" fill="' + c + '"/>');
      body = '<ellipse cx="16" cy="41" rx="5.5" ry="1.5" fill="#000" opacity=".22"/>' +
        '<g transform="rotate(' + s.rotation + ' 16 18)">' +
        '<path d="' + d + '" fill="url(#g)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>' +
        '<ellipse cx="11.8" cy="11.5" rx="4.4" ry="2.6" fill="#fff" opacity=".38" transform="rotate(-28 11.8 11.5)"/>' +
        inner + '</g>';
    } else {
      body = '<g transform="rotate(' + s.rotation + ' 16 16)">' + applyVars(sh.svg || '') + '</g>';
    }
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="' + vb + '">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="' + c1 + '"/><stop offset="1" stop-color="' + c + '"/></linearGradient></defs>' +
      '<g opacity="' + (s.opacity / 100) + '">' + body + '</g></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  var _symbolIconCache = {};
  function symbolIcon(sym) {
    var s = normalizeSymbol(sym);
    if (!s) return null;
    var key = [s.shape, s.color, s.size, s.opacity, s.fill, s.rotation, s.offsetX, s.offsetY].join('|');
    if (!_symbolIconCache[key] && window.T) {
      try {
        var sh = symbolById(s.shape), isPin = sh.kind === 'pin';
        var w = Math.max(8, Math.round(s.size));
        var h = isPin ? Math.round(w * 1.3125) : w;
        _symbolIconCache[key] = new T.Icon({
          iconUrl: symbolSvgDataUri(s),
          iconSize: new T.Point(w, h),
          iconAnchor: new T.Point(Math.round(w / 2) + s.offsetX, (isPin ? h - 1 : Math.round(h / 2)) + s.offsetY)
        });
      } catch (e) { return null; }
    }
    return _symbolIconCache[key] || null;
  }
  // 没有自定义符号、但图层设了颜色 / 按类型着色时，给普通点一个跟随图层颜色的圆点，
  // 否则图层样式改了颜色，下面的点位仍是天地图默认图标，看起来像没生效。
  var _plainPointIconCache = {};
  function plainPointIcon(color) {
    var c = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : '#1a73e8';
    if (!_plainPointIconCache[c]) {
      var uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">' +
        '<circle cx="8" cy="8" r="6" fill="' + c + '" stroke="#ffffff" stroke-width="2"/></svg>');
      try { _plainPointIconCache[c] = new T.Icon({ iconUrl: uri, iconSize: new T.Point(16, 16), iconAnchor: new T.Point(8, 8) }); }
      catch (e) { return null; }
    }
    return _plainPointIconCache[c] || null;
  }
  function drawFeature(f) {
    if (!state.map || !window.T) return;
    // canvas 模式下由 canvasRender 统一绘制；图钉、点符号（含图层级符号优先）仍走原生叠层
    if (state.canvasMode && !needsNativeOverlay(f)) return;
    ensureSectorStacks();
    var st = layerStyleOf(f);
    var wasOn = overlaysOf(f).some(function (o) { return o._onMap; });
    // 重画前先把旧叠层摘掉：退出画布模式时图钉叠层仍在地图上，
    // 不摘就会留下一个孤儿标记（同一个点叠两枚图钉）。
    if (wasOn) removeOverlays(f);
    f._ov = null; f._extra = [];
    if (f.kind === 'point') {
      var pointSym = layerSymbolOf(f);
      var pcn = findLayerNode(f.layerId);
      // 图层不透明度也要作用到符号点，否则图层样式里的透明度只影响线面、不影响图标
      if (pointSym && pcn && Number(pcn.opacity) < 100) {
        pointSym = Object.assign({}, pointSym, {
          opacity: Math.round(Number(pcn.opacity) * (pointSym.opacity == null ? 100 : pointSym.opacity) / 100)
        });
      }
      var ic = pointSym ? symbolIcon(pointSym) : (f.pinStyle ? pinIcon(f.pinStyle) : null);
      if (!ic) {
        var layerColored = pcn && ((pcn.style && (pcn.style.color || pcn.style.fillColor)) ||
          pcn.colorBy === 'type' || pcn.colorBy === 'band');
        if (layerColored) ic = plainPointIcon(st.color || st.fillColor);
      }
      f._ov = new T.Marker(new T.LngLat(f.lng, f.lat), ic ? { title: f.name, icon: ic } : { title: f.name });
    } else if (f.kind === 'text' || f.kind === 'label') {
      try {
        f._ov = new T.Label({
          text: f.text || f.name || '',
          position: new T.LngLat(f.lng, f.lat),
          offset: new T.Point(8, -10)
        });
        if (f._ov.setStyle) f._ov.setStyle({
          color: normalizeTextColor(st.fontColor) || '#ffffff', fontSize: (st.fontSize || 13) + 'px',
          // 文本图元用半透明白底板，白字需黑描边才看得清
          textShadow: '0 0 3px #000,0 0 3px #000',
          backgroundColor: 'rgba(255,255,255,.72)', border: 'none', padding: '2px 4px'
        });
      } catch (e) {
        f._ov = new T.Marker(new T.LngLat(f.lng, f.lat), { title: f.text || f.name });
      }
    } else if (f.kind === 'line' || f.kind === 'arrow') {
      f._ov = new T.Polyline(lnglats(f.points || []), { color: st.color, weight: Number(st.weight) || 3, opacity: Number(st.lineOpacity != null ? st.lineOpacity : 0.9) });
      if (f.kind === 'arrow' && (f.points || []).length >= 2) {
        var a = f.points[f.points.length - 2], b = f.points[f.points.length - 1];
        var dist = window.Geo.distance(a, b), br = bearing(a, b), head = Math.min(160000, Math.max(3000, dist * 0.12));
        var h1 = destinationPoint(b, head, br + 150), h2 = destinationPoint(b, head, br - 150);
        f._extra.push(new T.Polyline(lnglats([b, h1]), { color: st.color, weight: Number(st.weight) || 3, opacity: Number(st.lineOpacity != null ? st.lineOpacity : 0.9) }));
        f._extra.push(new T.Polyline(lnglats([b, h2]), { color: st.color, weight: Number(st.weight) || 3, opacity: Number(st.lineOpacity != null ? st.lineOpacity : 0.9) }));
      }
    } else {
      var polyPts = f.points || [];
      if (f.kind === 'sector') {
        var zNow = state.map.getZoom ? state.map.getZoom() : 11;
        f._sk = sectorScaleK(f, zNow) * stackScale(f) * featureSectorScale(f);
        polyPts = scaleSectorPoints(f, f._sk);
        var wS = Number(st.weight) || 2;
        var foS = Number(st.fillOpacity != null ? st.fillOpacity : 0.3);
        // 白衬垫在下面、彩色扇区盖在上面：与 canvas 模式同一套"轮廓优先"观感
        f._ov = new T.Polygon(lnglats(polyPts), { color: '#ffffff', weight: wS + 2, opacity: 0.8, fillColor: '#ffffff', fillOpacity: 0 });
        f._extra.push(new T.Polygon(lnglats(polyPts), {
          color: st.color, weight: wS, opacity: 1,
          fillColor: st.fillColor, fillOpacity: foS
        }));
      } else {
        f._ov = new T.Polygon(lnglats(polyPts), {
          color: st.color, weight: Number(st.weight) || 3, opacity: Number(st.lineOpacity != null ? st.lineOpacity : 0.9),
          fillColor: st.fillColor, fillOpacity: Number(st.fillOpacity != null ? st.fillOpacity : 0.18)
        });
      }
    }
    // 测量成果标注：分段距离 / 方位角 / 夹角 / 面积（MobileMap「是否显示标注」）
    if (f.measureInfo && f.showMeasureLabel !== false && (f.measureInfo.labels || []).length) {
      f.measureInfo.labels.forEach(function (L) {
        try {
          var lb = new T.Label({ text: L.text, position: new T.LngLat(L.lng, L.lat), offset: new T.Point(6, -8) });
          if (lb.setStyle) lb.setStyle({
            color: '#ffe082', fontSize: '11px', backgroundColor: 'rgba(18,24,32,.86)',
            border: '1px solid #ffcc33', padding: '1px 5px'
          });
          f._extra.push(lb);
        } catch (e) {}
      });
    }
    // 图层级「显示文本」：在地图上标注图元名称（MobileMap 显示名称 / 选择图元名称字段）
    // canvas 模式下，图钉 / 自定义符号点仍然走原生叠层，这里的标注必须让给画布文字
    // （canvasRender 的 labelItems 已经在画），否则同一个点会出现两条重影标注。
    var labelText = state.canvasMode ? '' : layerLabelText(f);
    // 同一基站多个扇区只画一个站点名称（点/线/面不受影响，主动固定的标注豁免）
    var siteLabelOK = isSiteLabelRep(f) || (f.labelStyle && f.labelStyle.pinned === true);
    if (labelText && !f._labelHidden && siteLabelOK) {
      try {
        var lp = layerLabelPosition(f);
        if (lp) {
          // 图层级标注样式（图层属性 - 标注）优先，图元单独调过的字段再覆盖
          var ls = layerLabelStyle(f), flags = ls.flags || {};
          var offX = ls.offsetX != null ? Number(ls.offsetX) : 6;
          var offY = ls.offsetY != null ? Number(ls.offsetY) : -16;
          var nameLb = new T.Label({ text: labelText, position: lp, offset: new T.Point(offX, offY) });
          if (nameLb.setStyle) nameLb.setStyle({
            color: normalizeTextColor(ls.color || st.fontColor) || '#ffffff', fontSize: (ls.size || st.fontSize || 12) + 'px',
            fontFamily: ls.font || 'sans-serif', fontWeight: flags.bold ? '700' : '400',
            fontStyle: flags.italic ? 'italic' : 'normal', textDecoration: flags.underline ? 'underline' : 'none',
            textAlign: labelAlignCss(ls.align), whiteSpace: ls.autoWrap ? 'normal' : 'nowrap',
            backgroundColor: ls.template === 'plate' ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.80)',
            border: 'none', padding: '1px 4px',
            textShadow: (ls.halo || ls.template === 'outline') ? '0 0 3px #000,0 0 3px #000' : (ls.template === 'shadow' ? '1px 2px 3px #000' : 'none'),
            transform: ls.rotation ? ('rotate(' + Number(ls.rotation) + 'deg)') : 'none'
          });
          f._extra.push(nameLb);
          // 牵引线：从图元位置连到标注文字所在位置
          if (ls.leader && (offX || offY)) {
            var anchor = labelAnchorLngLat(lp, offX, offY);
            if (anchor) {
              f._extra.push(new T.Polyline(lnglats([{ lng: lp.getLng(), lat: lp.getLat() }, anchor]), {
                color: normalizeTextColor(ls.color || st.fontColor) || '#ffffff', weight: 1, opacity: 0.7
              }));
            }
          }
        }
      } catch (e) {}
    }
    if (f._ov) {
      f._ov._onMap = false;
      f._extra.forEach(function (o) { o._onMap = false; });
      // 原生叠层模式：直接点图形也能选中（地图空白处由 onMapClick 的像素拾取兜底）。
      // 扇区有"白衬 + 彩色"两层，彩色那层在上层会先吃到点击，所以每一层都要绑，
      // 否则点在扇区内部反而没反应（只有描白边的窄边能选中）。
      [f._ov].concat(f._extra).forEach(function (ov) {
        if (!ov || !ov.addEventListener || ov._selBound) return;
        ov._selBound = true;
        try {
          ov.addEventListener('click', function (ev) {
            if ((state.tool !== 'pan' && state.tool !== 'select') || state.drawing) return;
            state._overlayClickAt = Date.now();
            if (ev && ev.stopPropagation) { try { ev.stopPropagation(); } catch (e2) {} }
            selectFromMapWithCycle(f);
          });
        } catch (e) {}
      });
      if (wasOn && featureVisible(f) && sectorBandShown(f)) addOverlays(f);
    }
  }
  function redrawFeature(f) {
    removeOverlays(f); drawFeature(f);
    if (featureVisible(f) && sectorBandShown(f)) addOverlays(f);
  }
  // 单个图元变更（坐标 / 标注 / 符号样式）后的定向刷新。
  // 画布模式下 canvasRender 只重画 canvas，图钉与自定义符号是独立的原生叠层，
  // 必须重建叠层才会移动到新经纬度；不要为此全量 redrawAll（大数据量会卡）。
  function refreshFeatureOnMap(f) {
    if (!f || !state.map) return;
    if (state.canvasMode) {
      if (f.pinStyle || f.symbol) redrawFeature(f);
      scheduleCanvasRender();
    } else {
      redrawFeature(f);
      syncSelectionOverlay();
    }
  }
  function redrawAll() {
    if (state.canvasMode) { canvasRender(); return; }
    state.features.forEach(removeOverlays);
    state.features.forEach(drawFeature);
    applyLayerVisibility();
    syncSelectionOverlay();
  }

  // ==================== 大数据量 Canvas 渲染引擎 ====================
  // 要素数超过阈值时启用：不再为每个要素创建天地图原生叠层（DOM），
  // 改由一个覆盖在地图上的 <canvas> 批量绘制，配合视口裁剪 + 缩放分级，
  // 使数万要素下拖动/缩放依然流畅。canvas 设为 pointer-events:none，
  // 鼠标事件照常透传给天地图，地图本身拖动/缩放不受影响。
  // 地图事件绑定必须与画布创建解耦：双击桌面文件启动时，项目先于底图加载，
  // 第一次 ensureCanvas() 时 state.map 仍为 null，事件绑定会全部失败并被 catch 吞掉；
  // 底图就绪后再次 ensureCanvas() 必须补绑，否则图元画得出来但缩放/拖动不再重绘。
  var _canvasEventsMap = null, _canvasEventsFn = null;
  function bindCanvasMapEvents() {
    var map = state.map;
    if (!map || !map.addEventListener) return;
    if (_canvasEventsMap === map) return;
    var evts = ['move', 'zoom', 'moveend', 'zoomend'];
    if (_canvasEventsMap && _canvasEventsMap.removeEventListener && _canvasEventsFn) {
      evts.forEach(function (evt) { try { _canvasEventsMap.removeEventListener(evt, _canvasEventsFn); } catch (e) {} });
    }
    var fn = function () { scheduleCanvasRender(); };
    evts.forEach(function (evt) { try { map.addEventListener(evt, fn); } catch (e) {} });
    if (window.addEventListener && !_canvasEventsFn) window.addEventListener('resize', fn);
    _canvasEventsMap = map; _canvasEventsFn = fn;
  }
  function ensureCanvas() {
    var host = state.map && state.map.getContainer ? state.map.getContainer() : currentMapHost();
    if (!host) return null;
    bindCanvasMapEvents();
    if (state.canvas) {
      // 工程在底图之前打开时，画布先挂在空的 #map 上；天地图初始化会重建容器内的节点，
      // 画布一旦被摘掉就会「图层树有数量、地图上什么都没有」，这里挂回去。
      if (state.canvas.parentNode !== host) { try { host.appendChild(state.canvas); } catch (e) {} }
      return state.canvas;
    }
    var cv = document.createElement('canvas');
    cv.className = 'vector-canvas';
    cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:450';
    host.appendChild(cv);
    var ctx = cv.getContext('2d');
    state.canvas = cv; state.canvasCtx = ctx;
    canvasResize();
    return cv;
  }
  function canvasResize() {
    var cv = state.canvas; if (!cv || !state.map) return;
    var size = state.map.getSize ? state.map.getSize() : null;
    var w = size ? (size.x || size.width) : cv.clientWidth;
    var h = size ? (size.y || size.height) : cv.clientHeight;
    var dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
      state.canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }
  function scheduleCanvasRender() {
    if (!state.canvasMode) return;
    if (state.canvasDirty) return;
    state.canvasDirty = true;
    requestAnimationFrame(function () {
      state.canvasDirty = false;
      try { canvasRender(); } catch (e) {}
    });
  }
  function canvasRender() {
    if (!state.canvasMode || !state.map || !window.T) return;
    var cv = ensureCanvas(); if (!cv) return;
    canvasResize();
    var ctx = state.canvasCtx;
    var W = cv.clientWidth, H = cv.clientHeight;
    ctx.clearRect(0, 0, W, H);
    var zoom = state.map.getZoom ? state.map.getZoom() : 11;
    var b = state.map.getBounds();
    if (!b) return;
    var sw = b.getSouthWest(), ne = b.getNorthEast();
    var minLng = sw.getLng(), minLat = sw.getLat(), maxLng = ne.getLng(), maxLat = ne.getLat();
    // 视野外扩一点，避免边缘要素突然出现
    var padLng = (maxLng - minLng) * 0.05, padLat = (maxLat - minLat) * 0.05;
    minLng -= padLng; maxLng += padLng; minLat -= padLat; maxLat += padLat;
    var showSector = zoom >= 13;      // 低缩放只画站点，高缩放才画扇区（LOD）
    var showPoint = zoom >= 10;
    // 1:80000（13 级）及更缩小的视图：站点一律画圆点，不再用方块
    var roundDots = zoom <= 13;
    var features = state.features;
    // 同址多载波分组（按需重建，缓存命中时只是一次版本号比较）
    ensureSectorStacks();
    // 构建仿射投影：天地图 900913 下经纬度→像素在当前缩放级为线性关系。
    // 只在每帧开始时用天地图 API 求两次坐标，之后全部用纯算术转换，避免创建数万个 T.LngLat 对象。
    var ref0 = state.map.lngLatToContainerPoint(new T.LngLat(minLng, minLat));
    var refX = state.map.lngLatToContainerPoint(new T.LngLat(maxLng, minLat));
    var refY = state.map.lngLatToContainerPoint(new T.LngLat(minLng, maxLat));
    var kx = (refX.x - ref0.x) / (maxLng - minLng);
    var ky = (refY.y - ref0.y) / (maxLat - minLat);
    var ox = ref0.x - minLng * kx, oy = ref0.y - minLat * ky;
    var proj = { ox: ox, oy: oy, kx: kx, ky: ky };
    // 视口裁剪：只保留可见要素，并按类型/颜色分组，同组一次 fill，避免逐图元状态切换
    var sectorGroups = {}, lineGroups = {}, pointGroups = {}, labelItems = [];
    // 图层级样式 / 标注 / 混合模式：每个图层只解析一次，供本帧所有图元复用。
    // Canvas 不能只认 f.style，否则图层属性里改的颜色、按类型着色、线宽、填充透明度
    // 以及「显示名称 / 标注字段」都不会作用到画布上的图元（原生路径由 layerStyleOf 透传）。
    var lmap = Object.create(null);
    state.layers.customNodes.forEach(function (c) {
      var cs = c.style || {};
      lmap[String(c.id)] = {
        op: Math.max(0.05, Math.min(1, Number(c.opacity == null ? 100 : c.opacity) / 100)),
        blend: (c.blendMode && c.blendMode !== 'normal') ? c.blendMode : '',
        color: cs.color !== '' && cs.color != null ? cs.color : null,
        fillColor: cs.fillColor !== '' && cs.fillColor != null ? cs.fillColor : null,
        weight: cs.weight !== '' && cs.weight != null ? Number(cs.weight) : null,
        fillOpacity: cs.fillOpacity !== '' && cs.fillOpacity != null ? Number(cs.fillOpacity) : null,
        colorBy: c.colorBy || 'single',
        showLabel: c.showText === true,
        fontColor: c.fontColor || null,
        fontSize: c.fontSize || null,
        node: c,
        filter: c.filter || '',
        globalVisible: (isDescendantLayer(RASTER_PARENT, c.id) ? state.layers.rasterVisible : state.layers.vectorVisible) !== false,
        scaleVisible: layerScaleVisible(c),
        chainVisible: layerChainVisible(c)
      };
    });
    var defaultLm = { op: 1, blend: '', colorBy: 'single', globalVisible: state.layers.vectorVisible !== false, scaleVisible: true, chainVisible: true, filter: '', node: null };
    function canvasFeatureVisible(f, lm) {
      if (f.visible === false) return false;
      lm = lm || lmap[String(f.layerId)] || defaultLm;
      if (!lm.globalVisible || !lm.scaleVisible) return false;
      if (state.layers.viewClipMask && !clipMaskContains(f)) return false;
      if (!lm.chainVisible && f.visible !== true) return false;
      if (lm.filter && !filterFeatureMatches(f, lm.node)) return false;
      return true;
    }
    var visSector = 0;   // 仅统计基站扇区，用于 LOD 判定（普通面要素不参与）
    for (var i = 0; i < features.length; i++) {
      var f = features[i];
      if (f.pinStyle || (isPointLikeFeature(f) && layerSymbolOf(f))) {
        // 图钉/点符号由原生叠层画，画布不再点一个圆；但图层「显示名称」仍要作用到这些点。
        // 这里不再用 showLabel 预过滤：layerLabelText 本身就是「该不该显示」的唯一口径
        // （图元单独写了标注文字、图层开关等都在里面判断），预过滤会把这类标注漏掉。
        var symLm = lmap[String(f.layerId)] || defaultLm;
        if (labelItems.length < 400 && canvasFeatureVisible(f, symLm)) {
          var symLt = layerLabelText(f);
          if (symLt) labelItems.push({ f: f, text: symLt, ls: layerLabelStyle(f), lm: symLm });
        }
        continue;
      }
      var lm = lmap[String(f.layerId)] || defaultLm;
      if (!canvasFeatureVisible(f, lm)) continue;
      // 图例里被关掉的频段：地图上不画、不可点（图元数据与图层树仍保留，随时可恢复）
      if (!sectorBandShown(f)) continue;
      var bb = featureBBox(f);
      if (!bb) continue;
      // 视野裁剪用"包围盒与视野相交"判断：扇区只是方位示意，地理半径可达数百米，
      // 若按点/质心判断，放大后站点稍出视野就会整片消失（或误判为可见）。
      if (bb[2] < minLng || bb[0] > maxLng || bb[3] < minLat || bb[1] > maxLat) continue;
      var st = f.style || {};
      // 与原生 layerStyleOf 同一口径：图层样式优先于图元自身样式
      var color = lm.fillColor || lm.color || st.fillColor || st.color || (f.bs && f.bs.color) || '#1a73e8';
      if (lm.colorBy === 'type' || lm.colorBy === 'band') {
        var ck = lm.colorBy === 'band'
          ? String((f.bs && (f.bs.legend || f.bs.band)) || (f.attrs && (f.attrs['频段'] || f.attrs['band'] || f.attrs['Band'])) || '默认')
          : featureGroupKey(f);
        var hh = 0; for (var ci = 0; ci < ck.length; ci++) hh = (hh * 31 + ck.charCodeAt(ci)) >>> 0;
        color = LAYER_PALETTE[hh % LAYER_PALETTE.length];
      }
      var layerWeight = lm.weight != null && isFinite(lm.weight) ? lm.weight : null;
      var layerFill = lm.fillOpacity != null && isFinite(lm.fillOpacity) ? lm.fillOpacity : null;
      // 线 / 箭头必须单独成组：原来只按「点数>=3 且非点」判面，导致两点线被漏画、
      // 三点线被当成普通面闭合填充成三角形。这里先把它们摘出来。
      if (f.kind === 'line' || f.kind === 'arrow') {
        if (!f.points || f.points.length < 2) continue;
        var lineColor = (lm.colorBy === 'type' || lm.colorBy === 'band')
          ? color : (lm.color || st.color || lm.fillColor || st.fillColor || color);
        var wL = layerWeight != null ? layerWeight : (Number(st.weight) || 3);
        var aL = Number(st.lineOpacity != null ? st.lineOpacity : (st.opacity != null ? st.opacity : 0.9));
        var keyL = 'L|' + lineColor + '|' + wL + '|' + aL + '|' + lm.op + '|' + lm.blend;
        (lineGroups[keyL] || (lineGroups[keyL] = {
          color: lineColor, weight: wL, alpha: aL, lop: lm.op, blend: lm.blend, items: []
        })).items.push(f);
      } else if ((f.kind === 'sector') || (f.points && f.points.length >= 3 && f.kind !== 'point')) {
        var isSec = f.kind === 'sector';
        var baseAlpha = layerFill != null ? layerFill : (st.fillOpacity != null ? st.fillOpacity : 0.3);
        var wS = layerWeight != null ? layerWeight : (st.weight || 1.5);
        var keyS = 'S|' + color + '|' + baseAlpha + '|' + wS + '|' + (isSec ? 1 : 0) + '|' + lm.op + '|' + lm.blend;
        var grpS = sectorGroups[keyS] || (sectorGroups[keyS] = { color: color, alpha: baseAlpha, weight: wS, clamp: isSec, lop: lm.op, blend: lm.blend, items: [], sites: isSec ? [] : null });
        grpS.items.push(f);
        if (isSec) {
          visSector++;
          // 扇区首顶点即站点中心，留作"站点锚点"用（LOD 隐藏扇区时也要显示）
          if (f.points && f.points[0]) grpS.sites.push(f.points[0]);
        }
      } else if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') {
        var keyP = 'P|' + color + '|' + lm.op + '|' + lm.blend;
        (pointGroups[keyP] || (pointGroups[keyP] = { color: color, lop: lm.op, blend: lm.blend, items: [] })).items.push(f);
      }
      // 图层「显示名称 / 标注字段 / 标注样式」在 Canvas 下也要透传。
      // 只收集视野内前若干条，避免数万图元逐条绘制文字拖慢缩放平移。
      if (labelItems.length < 400 && (lm.showLabel || (f.labelStyle && f.labelStyle.show === true))) {
        // 同一基站多个扇区只画一个站点名称，避免叠成一团；用户主动固定的标注不受影响。
        var siteRepOK = isSiteLabelRep(f) || (f.labelStyle && f.labelStyle.pinned === true);
        if (siteRepOK) {
          var lt = layerLabelText(f);
          if (lt) labelItems.push({ f: f, text: lt, ls: layerLabelStyle(f), lm: lm });
        }
      }
    }
    // 自适应 LOD：视野内扇区过多时，屏幕上密集重叠、看不清，此时隐藏扇区只留站点；放大后自动恢复。
    // 1:40000（14 级）这种全城视角视野内常有三千多个扇区，画出来只会织成一层彩色线网，
    // 此时只画站点锚点，看得出站址分布又不遮挡底图；再放大一级恢复扇区。
    var SECTOR_CAP = 3000;
    var sectorLOD = showSector && visSector <= SECTOR_CAP;
    // 视野内扇区越多，单个扇区越淡：保证密集城区仍能看清底图（MobileMap 同类观感）。
    // 扇区缩小后面积有限，填充可以再淡一点，但描边保持一定对比度，否则密集处完全看不见方位。
    var dens = visSector > 1200 ? 0.45 : (visSector > 600 ? 0.6 : (visSector > 300 ? 0.8 : 1));
    // 扇区越密画得越小：城区一次能看到三五千个扇区时，再按 24px 半径画就是一地三角形轮廓，
    // 这里按密度再收一档，密集处只剩很小的方位记号，稀疏处（高缩放）恢复标准尺寸。
    var sizeK = visSector > 2000 ? 0.7 : (visSector > 1000 ? 0.85 : 1);
    // 醒目度分层：线宽随密度变细，描边在中低密度保持不透明（这是"醒目"的来源）；
    // 极密时适当回退，否则几千条不透明轮廓会织成一层彩色网，反而更糊底图。
    var edgeW = visSector > 2000 ? 1.0 : (visSector > 1000 ? 1.3 : 1.7);
    var edgeA = visSector > 2500 ? 0.55 : (visSector > 1500 ? 0.82 : 1);
    var haloA = visSector > 2500 ? 0 : (visSector > 1200 ? 0.3 : 0.78);
    var haloW = edgeW + 1.6;
    state._canvasStats = { zoom: zoom, vis: visSector, groups: Object.keys(sectorGroups).length, lod: sectorLOD, cap: sectorMaxPxForZoom(zoom), sizeK: sizeK, edgeW: edgeW, edgeA: edgeA, halo: haloA, round: roundDots, sec: 0, pt: 0,
      bounds: [minLng, minLat, maxLng, maxLat], first: null };
    if (sectorLOD || Object.keys(sectorGroups).some(function (k) { return !sectorGroups[k].clamp; })) {
      ctx.lineJoin = 'round';
      var sbuf = state.sectorBuf || (state.sectorBuf = new Float64Array(320));
      // 关闭「扇区大小自适应」时按真实地理半径绘制（canvas 模式同样要尊重这个开关）
      var maxSectorPx = state.layers.sectorClamp === false ? Infinity : sectorMaxPxForZoom(zoom) * sizeK;
      Object.keys(sectorGroups).forEach(function (k) {
        var g = sectorGroups[k];
        if (g.clamp && !sectorLOD) return;   // 扇区被 LOD 隐藏，但普通面要素照常绘制
        var isClamp = !!g.clamp;
        var lop = g.lop == null ? 1 : g.lop;
        if (g.blend) ctx.globalCompositeOperation = g.blend;
        // 共用一条 canvas 路径：构建一次，连续 stroke（白衬）/ fill / stroke（彩边），
        // 无需重建顶点；实测比 Path2D 快一倍以上（Path2D 多子路径光栅化开销更大）
        ctx.beginPath();
        for (var j = 0; j < g.items.length; j++) {
          var item = g.items[j];
          var pts = item.points; if (!pts || pts.length < 3) continue;
          var n = pts.length;
          // 160 点上限只适用于基站扇区（扇形示意，顶点很少），不能套到行政边界这类真实面：
          // 天地图南昌市边界有 303 个点，截到 160 后多边形会提前闭合，地图上表现为
          // 一条直线把区域切成两种颜色、只剩一半填充，点选图层后差异更明显。
          if (isClamp && n > 160) n = 160;
          if (sbuf.length < n * 2) { sbuf = state.sectorBuf = new Float64Array(n * 2); }
          // 一次性把顶点投到屏幕坐标，同时以首顶点（扇区站点中心）为缩放基准
          var cx = proj.ox + pts[0].lng * proj.kx, cy = proj.oy + pts[0].lat * proj.ky;
          sbuf[0] = cx; sbuf[1] = cy;
          var md2 = 0;
          for (var m = 1; m < n; m++) {
            var X = proj.ox + pts[m].lng * proj.kx, Y = proj.oy + pts[m].lat * proj.ky;
            sbuf[m * 2] = X; sbuf[m * 2 + 1] = Y;
            var dx = X - cx, dy = Y - cy, d2 = dx * dx + dy * dy;
            if (d2 > md2) md2 = d2;
          }
          var sc = 1;
          // 同址同方位多载波：在"防遮挡收缩"之后再按层序内收，形成同心扇
          // （即使关闭了扇区大小自适应，分层也要生效，否则放大后又全部重叠）
          var stkK = stackScale(item);
          if (md2 > 0) {
            var md = Math.sqrt(md2);
            if (isClamp && md > maxSectorPx) sc = maxSectorPx / md;   // 只缩不放：放大后扇区不铺满屏幕
            sc *= stkK * featureSectorScale(item);
          }
          ctx.moveTo(cx, cy);
          if (sc === 1) {
            for (m = 1; m < n; m++) ctx.lineTo(sbuf[m * 2], sbuf[m * 2 + 1]);
          } else {
            for (m = 1; m < n; m++) ctx.lineTo(cx + (sbuf[m * 2] - cx) * sc, cy + (sbuf[m * 2 + 1] - cy) * sc);
          }
          ctx.closePath();
          state._canvasStats.sec++;
          if (!state._canvasStats.first) state._canvasStats.first = [Math.round(cx), Math.round(cy), Math.round(Math.sqrt(md2)), Math.round(sc * 1000) / 1000];
        }
        if (isClamp) {
          // ① 白色衬边：先铺一圈白，彩色描边在深色卫星图上就有"轮廓光"，一眼能看见
          if (haloA > 0) {
            ctx.globalAlpha = haloA * lop; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = haloW; ctx.stroke();
          }
          // ② 填充保持很淡：醒目度靠轮廓与锚点，不靠大面积色块（否则又回到遮挡底图）
          ctx.globalAlpha = Math.min(0.24, Math.max(0.05, Number(g.alpha) * dens)) * lop; ctx.fillStyle = g.color; ctx.fill();
          // ③ 彩色描边：中低密度全不透明，线宽随密度变细
          ctx.globalAlpha = edgeA * lop; ctx.strokeStyle = g.color; ctx.lineWidth = edgeW; ctx.stroke();
        } else {
          // 普通面要素：保持原有观感，不参与扇区那套白衬/密度规则
          ctx.globalAlpha = Math.max(0.06, Math.min(1, Number(g.alpha))) * lop; ctx.fillStyle = g.color; ctx.fill();
          ctx.globalAlpha = 0.9 * lop; ctx.strokeStyle = g.color;
          ctx.lineWidth = Number(g.weight) || 1.5; ctx.stroke();
        }
        if (g.blend) ctx.globalCompositeOperation = 'source-over';
      });
      ctx.globalAlpha = 1;
    }
    // 线 / 箭头：开放折线，绝不 closePath/fill；两点线也照常描边。
    if (Object.keys(lineGroups).length) {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      Object.keys(lineGroups).forEach(function (k) {
        var g = lineGroups[k], lop = g.lop == null ? 1 : g.lop;
        if (g.blend) ctx.globalCompositeOperation = g.blend;
        ctx.beginPath();
        g.items.forEach(function (item) {
          var pts = item.points || [];
          if (pts.length < 2) return;
          var a = canvasProj(proj, pts[0].lng, pts[0].lat);
          ctx.moveTo(a[0], a[1]);
          for (var q = 1; q < pts.length; q++) {
            var pp = canvasProj(proj, pts[q].lng, pts[q].lat);
            ctx.lineTo(pp[0], pp[1]);
          }
          // 箭头头部按屏幕角度算两条短边，和原生模式的箭头观感一致
          if (item.kind === 'arrow') {
            var prev = canvasProj(proj, pts[pts.length - 2].lng, pts[pts.length - 2].lat);
            var tip = canvasProj(proj, pts[pts.length - 1].lng, pts[pts.length - 1].lat);
            var ang = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
            var head = Number(g.weight) * 3 + 5;
            for (var side = -1; side <= 1; side += 2) {
              var a2 = ang + side * 2.6;
              ctx.moveTo(tip[0], tip[1]);
              ctx.lineTo(tip[0] + Math.cos(a2) * head, tip[1] + Math.sin(a2) * head);
            }
          }
        });
        ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(g.alpha))) * lop;
        ctx.strokeStyle = g.color;
        ctx.lineWidth = Number(g.weight) || 3;
        ctx.stroke();
        if (g.blend) ctx.globalCompositeOperation = 'source-over';
      });
      ctx.globalAlpha = 1;
      ctx.lineCap = 'butt';
    }
    // 站点锚点：每个扇区中心画一个"白边彩点"。扇区再淡、甚至被 LOD 隐藏，也能看出此处有站。
    if (showSector) {
      var dotR = zoom >= 16 ? 3.1 : (zoom >= 13 ? 2.5 : 2.1);
      if (visSector > 4000) dotR = 1.6; else if (visSector > 1500) dotR = 2.2;
      var useArc = roundDots || visSector <= 3000;   // 低缩放一律圆点；高缩放极密时才用方块省开销
      var TAU = Math.PI * 2;
      Object.keys(sectorGroups).forEach(function (k) {
        var g = sectorGroups[k];
        if (!g.clamp || !g.sites || !g.sites.length) return;
        var arr = g.sites, m2, p2, rr;
        var lop = g.lop == null ? 1 : g.lop;
        var dotHalo = visSector > 6000 ? 0 : 0.85;
        if (dotHalo > 0) {
          rr = dotR + 1.2;
          if (useArc) {
            ctx.beginPath();
            for (m2 = 0; m2 < arr.length; m2++) {
              p2 = canvasProj(proj, arr[m2].lng, arr[m2].lat);
              // 先 moveTo 到弧起点再 arc，避免多个圆之间被连出一条线（伪影）
              ctx.moveTo(p2[0] + rr, p2[1]);
              ctx.arc(p2[0], p2[1], rr, 0, TAU);
            }
            ctx.globalAlpha = dotHalo * lop; ctx.fillStyle = '#ffffff'; ctx.fill();
          } else {
            var sq = rr * 2;
            ctx.globalAlpha = dotHalo * lop; ctx.fillStyle = '#ffffff';
            for (m2 = 0; m2 < arr.length; m2++) {
              p2 = canvasProj(proj, arr[m2].lng, arr[m2].lat);
              ctx.fillRect(p2[0] - rr, p2[1] - rr, sq, sq);
            }
          }
        }
        if (useArc) {
          ctx.beginPath();
          for (m2 = 0; m2 < arr.length; m2++) {
            p2 = canvasProj(proj, arr[m2].lng, arr[m2].lat);
            ctx.moveTo(p2[0] + dotR, p2[1]);
            ctx.arc(p2[0], p2[1], dotR, 0, TAU);
          }
          ctx.globalAlpha = 0.98 * lop; ctx.fillStyle = g.color; ctx.fill();
        } else {
          var sq2 = dotR * 2;
          ctx.globalAlpha = 0.98 * lop; ctx.fillStyle = g.color;
          for (m2 = 0; m2 < arr.length; m2++) {
            p2 = canvasProj(proj, arr[m2].lng, arr[m2].lat);
            ctx.fillRect(p2[0] - dotR, p2[1] - dotR, sq2, sq2);
          }
        }
      });
      ctx.globalAlpha = 1;
    }
    if (showPoint) {
      var totalPts = 0;
      Object.keys(pointGroups).forEach(function (k) { totalPts += pointGroups[k].items.length; });
      // 点越密画得越小，避免相邻站点连成色块
      var r = zoom >= 16 ? 3 : (zoom >= 13 ? 2 : 1.5);
      if (totalPts > 12000) r = 1;
      else if (totalPts > 5000) r = 1.5;
      var s = r * 2;
      // 1:80000 及更缩小：站点画圆点（单路径批量 arc，先 moveTo 到弧起点再 arc，避免多圆连线伪影）；
      // 更大比例尺下为省开销仍用方块批量绘制。
      Object.keys(pointGroups).forEach(function (k) {
        var g = pointGroups[k];
        var lop = g.lop == null ? 1 : g.lop;
        if (g.blend) ctx.globalCompositeOperation = g.blend;
        ctx.globalAlpha = 0.95 * lop; ctx.fillStyle = g.color;
        if (roundDots) {
          ctx.beginPath();
          for (var j = 0; j < g.items.length; j++) {
            var p = canvasProj(proj, g.items[j].lng, g.items[j].lat);
            ctx.moveTo(p[0] + r, p[1]);
            ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
          }
          ctx.fill();
        } else {
          for (var j2 = 0; j2 < g.items.length; j2++) {
            var p2 = canvasProj(proj, g.items[j2].lng, g.items[j2].lat);
            ctx.fillRect(p2[0] - r, p2[1] - r, s, s);
          }
        }
        if (g.blend) ctx.globalCompositeOperation = 'source-over';
      });
      ctx.globalAlpha = 1;
    }
    // 图层级标注：原生叠层由 drawFeature 画 T.Label，Canvas 下在这里用画布文字补齐，
    // 保证「显示名称 / 标注字段 / 标注表达式 / 字体样式」同样作用到画布上的下级图元。
    if (labelItems.length) {
      ctx.save();
      ctx.textBaseline = 'middle';
      labelItems.forEach(function (it) {
        var c0 = canvasFeatureCenter(it.f); if (!c0) return;
        var pp = canvasProj(proj, c0.lng, c0.lat);
        var ls = it.ls || {}, fl = ls.flags || {};
        var fsz = Number(ls.size) || Number(it.lm.fontSize) || 12;
        var fp = (fl.bold ? '700 ' : '') + (fl.italic ? 'italic ' : '');
        ctx.font = fp + fsz + 'px ' + (ls.font || 'sans-serif');
        ctx.textAlign = labelAlignCss(ls.align);
        var tx = pp[0] + (Number(ls.offsetX) || 6), ty = pp[1] + (Number(ls.offsetY) || -16);
        if (ls.template === 'plate') {
          var tw = ctx.measureText(it.text).width + 8;
          var bx = ctx.textAlign === 'right' ? tx - tw + 4 : (ctx.textAlign === 'left' ? tx : tx - tw / 2);
          ctx.fillStyle = 'rgba(0,0,0,.55)';
          ctx.fillRect(bx, ty - fsz / 2 - 3, tw, fsz + 6);
        }
        if (ls.halo || ls.template === 'outline') {
          ctx.strokeStyle = '#000'; ctx.lineWidth = 2.5; ctx.strokeText(it.text, tx, ty);
        } else if (ls.template === 'shadow') { ctx.shadowColor = '#000'; ctx.shadowBlur = 3; }
        ctx.fillStyle = normalizeTextColor(ls.color || it.lm.fontColor) || '#ffffff';
        ctx.fillText(it.text, tx, ty);
        ctx.shadowBlur = 0;
      });
      ctx.restore();
    }
    // 选中高亮：把选中的那条再描一遍（白色打底 + 橙色线）；框选/多边形选择可同时高亮多条
    // 选中高亮：把选中的那条再描一遍（白色打底 + 橙色线）；框选/多边形选择可同时高亮多条。
    // 全选几万个图元时不必逐个描高亮，最多 2000 条；按哈希集合反查一次，避免逐 id 线性查找。
    var selSet = Object.create(null), selN = 0;
    var selDrawIds = selectionIdList();
    for (var sk = 0; sk < selDrawIds.length && selN < 2000; sk++) { selSet[selDrawIds[sk]] = 1; selN++; }
    if (selN) {
      var drawnSel = 0;
      for (var si = 0; si < features.length && drawnSel < 2000; si++) {
        var sfe = features[si];
        if (!selSet[String(sfe.id)]) continue;
        drawnSel++;
        if (!featureVisible(sfe)) continue;
        var sbb = featureBBox(sfe);
        if (!sbb || (sbb[2] < minLng || sbb[0] > maxLng || sbb[3] < minLat || sbb[1] > maxLat)) continue;
        drawCanvasSelection(ctx, proj, sfe, sectorMaxPxForZoom(zoom) * sizeK);
      }
    }
    // 采样来源连线画在所有要素之上
    drawSampleLinksCanvas(ctx, proj, zoom);
  }
  function canvasFeatureCenter(f) {
    // 扇区标注锚点同样用站点中心，与原生叠层 layerLabelPosition、绘制缩放基准一致。
    if (f.kind === 'sector' && f.points && f.points.length) {
      var c0 = f.points[0];
      return { lng: Number(c0.lng), lat: Number(c0.lat) };
    }
    if (typeof f.lng === 'number' && typeof f.lat === 'number') return { lng: f.lng, lat: f.lat };
    var pts = f.points || [];
    if (pts.length) {
      var s = { lng: 0, lat: 0 };
      for (var i = 0; i < pts.length; i++) { s.lng += pts[i].lng; s.lat += pts[i].lat; }
      return { lng: s.lng / pts.length, lat: s.lat / pts.length };
    }
    return null;
  }
  // ===== 同一基站只显示一个标注名 =====
  // 同站多频段/多载波扇区共用 points[0]（站点中心）作标注锚点。图层「文字显示」一开，
  // 每个扇区都往同一个点写名称，几行字完全叠在一起看不清。这里按站点中心量化成键，
  // 每个站点只选一个"代表"扇区出标注，其余同站扇区不画名称。
  function siteLabelKey(f) {
    if (!f || f.kind !== 'sector' || !f.points || !f.points.length) return null;
    var c = f.points[0];
    if (!c || typeof c.lng !== 'number' || typeof c.lat !== 'number') return null;
    return 'S|' + c.lng.toFixed(6) + ',' + c.lat.toFixed(6);
  }
  // 站点图元名称索引：站点图元（role=station，名称是干净的基站名）按站点中心建索引，
  // 扇区标注文字优先取同址站点名，避免显示「… · 30° · 700M」这类带后缀的长名称。
  var _stationNameCache = null;
  function stationNameIndex() {
    var ver = state._featVer || 0;
    if (_stationNameCache && _stationNameCache.ver === ver) return _stationNameCache.map;
    var map = Object.create(null);
    state.features.forEach(function (f) {
      if (!f || f.role !== 'station' || typeof f.lng !== 'number' || typeof f.lat !== 'number') return;
      map['S|' + f.lng.toFixed(6) + ',' + f.lat.toFixed(6)] = f.name;
    });
    _stationNameCache = { ver: ver, map: map };
    return map;
  }
  function sectorHasStation(f) {
    var k = siteLabelKey(f);
    return !!(k && stationNameIndex()[k]);
  }
  // 扇区标注文字：优先用同址站点图元的干净名称；没有站点图元时，去掉名称末尾
  // 「 · 方位角 · 频段」/「，频段」后缀兜底。找不到或不像后缀则原样保留。
  function sectorLabelName(f) {
    var k = siteLabelKey(f);
    if (k) {
      var sn = stationNameIndex()[k];
      if (sn) return sn;
    }
    var nm = String(f.name || '');
    // 「XXX · 30° · 700M」「XXX · 0° · 2.6G」「XXX，2.6G」→ 取分隔符前的基站名
    var m = /^(.*?)\s*(?:·|，|,)\s*\d+°/.exec(nm) || /^(.*?)\s*(?:·|，|,)\s*[\d.]+G(?:Hz)?\s*$/.exec(nm);
    return m && m[1] ? m[1].trim() : nm;
  }
  // 代表缓存：按要素版本号失效（增删/导入/坐标变换后 bumpFeatVer）；
  // 用户在「图元信息 - 标注」里主动固定（pinned）时走 _siteRepVer 单独失效。
  var _siteRepCache = null;
  function ensureSiteRepCache() {
    var ver = (state._featVer || 0) + ':' + (state._siteRepVer || 0);
    if (_siteRepCache && _siteRepCache.ver === ver) return _siteRepCache.map;
    var map = Object.create(null), pinnedAt = Object.create(null);
    state.features.forEach(function (f) {
      var k;
      if (f.kind === 'sector') k = siteLabelKey(f);
      else if (f.role === 'station' && typeof f.lng === 'number' && typeof f.lat === 'number') {
        k = 'S|' + f.lng.toFixed(6) + ',' + f.lat.toFixed(6);
      }
      if (!k) return;
      // 站点图元优先当代表（显示干净基站名）；其次是被用户主动固定的图元；否则取第一个。
      var isStation = f.role === 'station';
      var pinned = !!(f.labelStyle && f.labelStyle.pinned === true);
      if (isStation) { map[k] = f.id; pinnedAt[k] = 2; }
      else if (pinned && pinnedAt[k] !== 2) { map[k] = f.id; pinnedAt[k] = 1; }
      else if (map[k] == null) map[k] = f.id;
    });
    _siteRepCache = { ver: ver, map: map };
    return map;
  }
  function isSiteLabelRep(f) {
    var k;
    if (f && f.kind === 'sector') k = siteLabelKey(f);
    else if (f && f.role === 'station' && typeof f.lng === 'number' && typeof f.lat === 'number') {
      // 站点图元也按站点中心去重：同址多个 station 点只显示一个名称
      k = 'S|' + f.lng.toFixed(6) + ',' + f.lat.toFixed(6);
    }
    if (!k) return true; // 普通点/线/面不受同站去重影响
    return ensureSiteRepCache()[k] === f.id;
  }
  // 图元包围盒 [minLng, minLat, maxLng, maxLat]，坐标未变时复用缓存（_bb）
  function featureBBox(f) {
    if (f._bb) return f._bb;
    if (typeof f.lng === 'number' && typeof f.lat === 'number') {
      return (f._bb = [f.lng, f.lat, f.lng, f.lat]);
    }
    var pts = f.points || [];
    if (!pts.length) return null;
    var a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.lng < a) a = p.lng;
      if (p.lng > c) c = p.lng;
      if (p.lat < b) b = p.lat;
      if (p.lat > d) d = p.lat;
    }
    return (f._bb = [a, b, c, d]);
  }
  function canvasProj(proj, lng, lat) {
    return [proj.ox + lng * proj.kx, proj.oy + lat * proj.ky];
  }
  // ===== 扇区大小自适应（防遮挡）=====
  // 扇区只是"方位示意"，其地理半径是固定的（默认 350m）。放大后 350m 在屏幕上可能有几百像素，
  // 几十个站点叠在一起就把底图糊住。这里按缩放级别给扇区一个"最大屏幕半径"，超出部分等比收缩（只缩不放）。
  // 数值经过实测调整：1:40000(14 级)~1:10000(16 级) 是最容易糊住底图的区间。
  // 按用户要求，1:40000 的扇区再收紧一档（半径 24px → 16px），放大后逐级恢复到 24px；
  // 既保留三瓣方位示意，又基本不遮挡底图；1:80000 及更缩小只显示站点圆点。
  var SECTOR_MAX_PX = [[12, 30], [13, 22], [14, 16], [18, 24]];
  var SECTOR_SIZE_K = { small: 0.7, normal: 1, large: 1.6 };
  function sectorMaxPxForZoom(zoom) {
    var z = Number(zoom); if (!isFinite(z)) z = 14;
    var base;
    if (z <= SECTOR_MAX_PX[0][0]) base = SECTOR_MAX_PX[0][1];
    else {
      base = SECTOR_MAX_PX[SECTOR_MAX_PX.length - 1][1];
      for (var i = 1; i < SECTOR_MAX_PX.length; i++) {
        if (z <= SECTOR_MAX_PX[i][0]) {
          var a = SECTOR_MAX_PX[i - 1], b = SECTOR_MAX_PX[i];
          var t = (z - a[0]) / (b[0] - a[0]);
          base = a[1] + (b[1] - a[1]) * t;
          break;
        }
      }
    }
    var k = SECTOR_SIZE_K[state.layers.sectorSize];
    return base * (k || 1);
  }
  // 扇区地理半径（站点中心 → 弧顶，米），结果缓存在要素上
  function sectorGeoRadius(f) {
    if (f._sr != null) return f._sr;
    var pts = f.points || [];
    if (pts.length < 2) return (f._sr = 0);
    var lng0 = pts[0].lng, lat0 = pts[0].lat;
    var mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 111320, best = 0;
    for (var i = 1; i < pts.length; i++) {
      var dx = (pts[i].lng - lng0) * mx, dy = (pts[i].lat - lat0) * my;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d > best) best = d;
    }
    return (f._sr = best);
  }
  // 当前缩放下的收缩系数（1 表示按真实尺寸绘制）
  function sectorScaleK(f, zoom) {
    if (state.layers.sectorClamp === false) return 1;
    var r = sectorGeoRadius(f);
    if (!(r > 0)) return 1;
    var lat = (f.points && f.points[0]) ? f.points[0].lat : (f.lat || 0);
    var mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
    if (!(mpp > 0)) return 1;
    var px = r / mpp, maxPx = sectorMaxPxForZoom(zoom);
    return px > maxPx ? maxPx / px : 1;
  }
  // 渲染端真正用的「扇区视觉缩放系数」：除了方位收缩（sectorScaleK），还要叠加
  //   · 同心扇分层 stackScale、图层级 sectorScale（这两项渲染和连线都算）
  //   · canvas 模式下的密度系数 sizeK（只乘在像素上限上，>1000 个扇区可见时 0.85 / 0.7）
  // 连线端点必须用同一个系数，否则扇区画在一处、线头落在另一处。
  function sectorVisualK(f, zoom) {
    var k = 1;
    if (state.layers.sectorClamp !== false) {
      var r = sectorGeoRadius(f);
      if (r > 0) {
        var lat = (f.points && f.points[0]) ? f.points[0].lat : (f.lat || 0);
        var mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
        if (mpp > 0) {
          var px = r / mpp, capPx = sectorMaxPxForZoom(zoom);
          if (state.canvasMode) {
            var st = state._canvasStats;
            if (st && st.zoom === Number(zoom) && st.sizeK > 0) capPx *= st.sizeK;
          }
          if (px > capPx) k = capPx / px;   // 只缩不放，与渲染端一致
        }
      }
    }
    try {
      var n = f && f._stkN ? f._stkN : 1;
      if (n >= 2) {
        var minK = 0.32, step = n === 2 ? 0.34 : Math.min(0.26, (1 - minK) / (n - 1));
        var sk = 1 - (f._stkI || 0) * step;
        k *= (sk < minK ? minK : sk);
      }
      var cn = findLayerNode(f && f.layerId), fs = Number(cn && cn.sectorScale);
      if (fs > 0) k *= fs;
    } catch (e) {}
    return k;
  }
  // 以站点中心为基准，把扇区顶点按系数收缩
  function scaleSectorPoints(f, k) {
    var pts = f.points || [];
    if (k >= 0.999 || pts.length < 2) return pts;
    var lng0 = pts[0].lng, lat0 = pts[0].lat, out = [{ lng: lng0, lat: lat0 }];
    for (var i = 1; i < pts.length; i++) {
      out.push({ lng: lng0 + (pts[i].lng - lng0) * k, lat: lat0 + (pts[i].lat - lat0) * k });
    }
    return out;
  }
  // 按图层缩放扇区显示尺寸：室分是全向圆（波束宽度 360°），默认缩到 50%，
  // 避免大圆盖住宏站扇形。改的是渲染系数，不改原始几何，图层属性里可随时调整。
  function featureSectorScale(f) {
    if (!f) return 1;
    var cn = findLayerNode(f.layerId);
    if (!cn) return 1;
    var v = Number(cn.sectorScale);
    return v > 0 ? v : 1;
  }
  // 含 360° 全向扇区的图层（室分）自动设为 50%；导入新图层和打开旧项目时都调用
  function autoIndoorSectorScale() {
    var stats = {};
    state.features.forEach(function (f) {
      if (f.kind !== 'sector' || f.layerId == null) return;
      var k = String(f.layerId), s = stats[k] || (stats[k] = { total: 0, omni: 0 });
      s.total++;
      if (Number(f.bs && f.bs.beamwidth) >= 360) s.omni++;
    });
    var n = 0;
    state.layers.customNodes.forEach(function (cn) {
      var s = stats[String(cn.id)];
      // 只有整层都是全向扇区才判定为室分；与宏站混合的图层不缩，避免误伤宏站扇形
      if (cn.sectorScale == null && s && s.total > 0 && s.omni === s.total) { cn.sectorScale = 0.5; n++; }
    });
    return n;
  }
  // ===== 同址多载波同心分层 =====
  // 同一物理站址、同一方位角上常常同时有 2.6G / 二载波60M / 700M 等多个载波的小区，
  // 它们的扇区顶点完全重合，按颜色画出来就只剩最后一层可见。这里按"站址+方位角"分组，
  // 组内按频段顺序（700M 最外 → 2.6G → 二载波60M → 二载波40M → 4.9G 最内）逐层缩进，
  // 形成同心扇，每条彩色描边都露得出来，方位角与张角保持真实（不做角度错位）。
  var BAND_STACK_RANK = { '700M': 0, '2.6G': 1, '二载波60M': 2, '二载波40M': 3, '4.9G': 4, '2.0G': 5 };
  function bandStackRank(band) {
    var s = String(band == null ? '' : band);
    if (Object.prototype.hasOwnProperty.call(BAND_STACK_RANK, s)) return BAND_STACK_RANK[s];
    if (s.indexOf('700') >= 0) return 0;
    if (s.indexOf('二载波60') >= 0) return 2;
    if (s.indexOf('二载波40') >= 0) return 3;
    if (s.indexOf('2.6') >= 0) return 1;
    if (s.indexOf('4.9') >= 0) return 4;
    if (s.indexOf('2.0') >= 0) return 5;
    return 6;
  }
  // 室分扇区是全向圆（波束宽度 360°）：同心分层后「点哪一环选哪个频段」，
  // 与宏站扇形「点哪一瓣 + 连点轮换」的拾取规则不同，需要单独识别。
  function isOmniSector(f) {
    return !!(f && f.kind === 'sector' && Number(f.bs && f.bs.beamwidth) >= 360);
  }
  function sectorStackKey(f) {
    if (!f || f.kind !== 'sector') return null;
    var pts = f.points || [];
    if (pts.length < 3) return null;
    var site = pts[0].lng.toFixed(5) + ',' + pts[0].lat.toFixed(5);
    if (isOmniSector(f)) {
      // 室分：一个频段一个环（同站同频段可能有多个小区/PCI，它们共享同一半径）
      var band = String((f.bs && f.bs.band) || (f.bs && f.bs.legend) || '');
      return 'OMNI|' + site + '|' + band;
    }
    var az = Number(f.bs && f.bs.azimuth);
    if (!isFinite(az)) return null;
    return site + ',' + az.toFixed(1);
  }
  function bumpFeatVer() { state._featVer = (state._featVer || 0) + 1; }
  // 分组结果缓存：只在要素集合变化后重建一次（28751 要素约几毫秒），每帧渲染直接读 _stkI/_stkN
  // 室分按「站址+频段」分组（每频段一环），宏站按「站址+方位角」分组（每载波一环）。
  function ensureSectorStacks() {
    var c = state._stkCache;
    if (c && c.ver === state._featVer) return c;
    var map = Object.create(null), i, f, k;
    for (i = 0; i < state.features.length; i++) {
      f = state.features[i];
      if (f.kind !== 'sector') continue;
      k = sectorStackKey(f);
      if (!k) continue;
      if (!map[k]) map[k] = [];
      map[k].push(f);
      f._stkI = 0; f._stkN = 1;
      f._ringN = 1; f._ringIdx = 0; f._ringPeers = null;
    }
    Object.keys(map).forEach(function (key) {
      var arr = map[key];
      if (arr.length < 2) return;
      if (key.indexOf('OMNI|') !== 0) {
        // 宏站同址同方位：按频段等级（700M 最外 → 4.9G 最内）再按小区排序
        arr.sort(function (a, b) {
          var ra = bandStackRank(a.bs && a.bs.band), rb = bandStackRank(b.bs && b.bs.band);
          if (ra !== rb) return ra - rb;
          return String((a.bs && a.bs.pci) || '').localeCompare(String((b.bs && b.bs.pci) || ''));
        });
      }
      arr.forEach(function (x, idx) { x._stkI = idx; x._stkN = arr.length; });
    });
    // 室分：统计每站点有哪些频段环，按频段等级由外到内编号（700M 最外 → 4.9G 最内）
    var sites = Object.create(null);
    Object.keys(map).forEach(function (key) {
      if (key.indexOf('OMNI|') !== 0) return;
      var arr = map[key], f0 = arr[0], pts = f0.points || [];
      if (!pts.length) return;
      var skey = pts[0].lng.toFixed(5) + ',' + pts[0].lat.toFixed(5);
      var band = String((f0.bs && f0.bs.band) || (f0.bs && f0.bs.legend) || '');
      (sites[skey] || (sites[skey] = [])).push({ band: band, arr: arr });
    });
    Object.keys(sites).forEach(function (skey) {
      var rings = sites[skey];
      rings.sort(function (a, b) {
        var ra = bandStackRank(a.band), rb = bandStackRank(b.band);
        return ra - rb;
      });
      rings.forEach(function (r, idx) {
        r.arr.forEach(function (x) {
          // 同频段的小区共享同一环（同一缩进半径），环号按频段等级
          x._ringN = rings.length; x._ringIdx = idx; x._ringPeers = r.arr;
          x._stkI = idx; x._stkN = rings.length;
        });
      });
    });
    state._stkCache = { ver: state._featVer, map: map, sites: sites };
    return state._stkCache;
  }
  // 组内第 i 层的缩进系数：最外层 1.0，逐层内收。
  // 加大层间差（如 700M 最外、2.6G 次之），让不同频段扇区一眼分得出内外层次；
  // 层数多时步长自动收敛，最内层保底 32% 避免缩没。
  function stackScale(f) {
    if (state.layers.sectorStack === false) return 1;
    var n = f && f._stkN ? f._stkN : 1;
    if (n < 2) return 1;
    var minK = 0.32;
    var step = n === 2 ? 0.34 : Math.min(0.26, (1 - minK) / (n - 1));
    var k = 1 - (f._stkI || 0) * step;
    return k < minK ? minK : k;
  }
  // 同一站址同一方位角上的全部可见扇区（不含被图例隐藏的，用于点击轮换）
  function stackMembers(f) {
    ensureSectorStacks();
    var key = sectorStackKey(f);
    if (!key) return [f];
    if (isOmniSector(f) && f._ringPeers && f._ringPeers.length) {
      var peers = f._ringPeers.filter(function (x) { return featureVisible(x); });
      return peers.length ? peers : [f];
    }
    var arr = (state._stkCache.map[key] || [f]).filter(function (x) { return featureVisible(x); });
    return arr.length ? arr : [f];
  }
  // 室分：同站点全部频段环的代表小区（每个频段取一个），按外→内排序，用于属性面板快速切换
  function omniSiteMembers(f) {
    ensureSectorStacks();
    if (!isOmniSector(f)) return stackMembers(f);
    var pts = f.points || [], skey = pts.length ? (pts[0].lng.toFixed(5) + ',' + pts[0].lat.toFixed(5)) : '';
    var rings = (state._stkCache.sites || {})[skey] || [];
    var out = [];
    rings.forEach(function (r) {
      var vis = r.arr.filter(function (x) { return featureVisible(x) && sectorBandShown(x); });
      if (vis.length) out.push(vis[0]);
    });
    if (!out.length) out.push(f);
    // 让当前选中的频段一定在列表里
    if (out.indexOf(f) < 0) out.push(f);
    return out;
  }
  // 同角多载波：连续点击同一位置时在组内轮换选中，避免永远只选中数组里的第一条
  function cycleSectorSelection(f) {
    if (!f || f.kind !== 'sector') return f;
    // 室分同心圆：点哪一环就是哪个频段，不做连点轮换（轮换是宏站同方位扇区的规则）
    if (isOmniSector(f)) return f;
    var arr = stackMembers(f).filter(sectorBandShown);
    if (arr.length < 2) return f;
    var sig = arr.map(function (x) { return x.id; }).join('|');
    var now = Date.now(), cyc = state._pickCycle;
    var i = arr.indexOf(f);
    if (i < 0) i = 0;
    if (cyc && cyc.sig === sig && (now - cyc.at) < 2200) i = (cyc.i + 1) % arr.length;
    state._pickCycle = { sig: sig, at: now, i: i, n: arr.length };
    return arr[i];
  }
  // 原生叠层模式下缩放后重绘扇区（canvas 模式每帧已按当前缩放重算，无需处理）
  function rescaleSectors() {
    if (state.canvasMode || !state.map) return;
    ensureSectorStacks();
    var z = state.map.getZoom ? state.map.getZoom() : 11;
    for (var i = 0; i < state.features.length; i++) {
      var f = state.features[i];
      if (f.kind !== 'sector') continue;
      var k = sectorScaleK(f, z) * stackScale(f) * featureSectorScale(f);
      if (f._sk != null && Math.abs(f._sk - k) < 0.02) continue;
      f._sk = k;
      redrawFeature(f);
    }
  }
  function canvasDrawPolygon(ctx, f, proj) {
    var pts = f.points; if (!pts || pts.length < 3) return;
    var st = f.style || {};
    var color = st.fillColor || st.color || (f.bs && f.bs.color) || '#1a73e8';
    var p0 = canvasProj(proj, pts[0].lng, pts[0].lat);
    ctx.beginPath(); ctx.moveTo(p0[0], p0[1]);
    for (var i = 1; i < pts.length; i++) {
      var p = canvasProj(proj, pts[i].lng, pts[i].lat);
      ctx.lineTo(p[0], p[1]);
    }
    ctx.closePath();
    ctx.globalAlpha = Number(st.fillOpacity != null ? st.fillOpacity : 0.3);
    ctx.fillStyle = color; ctx.fill();
    ctx.globalAlpha = Number(st.opacity != null ? st.opacity : 0.9);
    ctx.strokeStyle = color; ctx.lineWidth = Number(st.weight) || 1.5; ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function canvasDrawPoint(ctx, f, zoom, proj) {
    var st = f.style || {};
    var color = st.fillColor || st.color || '#1a73e8';
    var p = canvasProj(proj, f.lng, f.lat);
    var r = zoom >= 15 ? 4 : 3;
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.globalAlpha = 0.95; ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
  }
  // 画布上高亮选中的图元（canvas 模式没有 DOM 叠层，选中效果也画在同一块画布上）。
  // 白色粗线打底 + 橙色细线：密集扇区里也能一眼找到点中的那一条。
  function drawCanvasSelection(ctx, proj, f, capPx) {
    var pts = f.points || [], arr = [], i;
    var isLine = f.kind === 'line' || f.kind === 'arrow';
    if (f.kind === 'sector' && pts.length >= 3) {
      var cx = proj.ox + pts[0].lng * proj.kx, cy = proj.oy + pts[0].lat * proj.ky;
      var n = Math.min(pts.length, 160), md2 = 0;
      for (i = 1; i < n; i++) {
        var X = proj.ox + pts[i].lng * proj.kx, Y = proj.oy + pts[i].lat * proj.ky;
        var d2 = (X - cx) * (X - cx) + (Y - cy) * (Y - cy);
        if (d2 > md2) md2 = d2;
      }
      var md = Math.sqrt(md2), sc = (md > capPx && md > 0) ? capPx / md : 1;
      // 选中高亮必须落在该载波实际绘制的同心层上，否则会把外层兄弟扇区一起圈进去
      sc *= stackScale(f);
      arr.push([cx, cy]);
      for (i = 1; i < n; i++) {
        var X2 = proj.ox + pts[i].lng * proj.kx, Y2 = proj.oy + pts[i].lat * proj.ky;
        arr.push([cx + (X2 - cx) * sc, cy + (Y2 - cy) * sc]);
      }
    } else if (pts.length >= 2) {
      for (i = 0; i < pts.length; i++) arr.push(canvasProj(proj, pts[i].lng, pts[i].lat));
    } else if (typeof f.lng === 'number' && typeof f.lat === 'number') {
      arr.push(canvasProj(proj, f.lng, f.lat));
    }
    if (!arr.length) return;
    ctx.save();
    ctx.lineJoin = 'round';
    if (arr.length >= 2 && isLine) {
      // 选中线也必须是开放折线，不能套面的闭合+填充，否则三点线会闪成三角形
      ctx.beginPath(); ctx.moveTo(arr[0][0], arr[0][1]);
      for (i = 1; i < arr.length; i++) ctx.lineTo(arr[i][0], arr[i][1]);
      ctx.globalAlpha = 0.95; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.6; ctx.stroke();
      ctx.strokeStyle = '#ff9800'; ctx.lineWidth = 1.8; ctx.stroke();
    } else if (arr.length >= 3) {
      ctx.beginPath(); ctx.moveTo(arr[0][0], arr[0][1]);
      for (i = 1; i < arr.length; i++) ctx.lineTo(arr[i][0], arr[i][1]);
      ctx.closePath();
      ctx.globalAlpha = 0.12; ctx.fillStyle = '#ffb300'; ctx.fill();
      ctx.globalAlpha = 0.95; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.6; ctx.stroke();
      ctx.strokeStyle = '#ff9800'; ctx.lineWidth = 1.8; ctx.stroke();
      // 中心点一个小圆：扇区被压到 24px 时也能看出是哪一站被选中
      var o0 = arr[0];
      ctx.beginPath(); ctx.arc(o0[0], o0[1], 3, 0, Math.PI * 2);
      ctx.globalAlpha = 1; ctx.fillStyle = '#ff9800'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
    } else {
      var p0 = arr[0];
      ctx.beginPath(); ctx.arc(p0[0], p0[1], 8, 0, Math.PI * 2);
      ctx.globalAlpha = 0.95; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.6; ctx.stroke();
      ctx.strokeStyle = '#ff9800'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.beginPath(); ctx.arc(p0[0], p0[1], 2, 0, Math.PI * 2);
      ctx.fillStyle = '#ff9800'; ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  function enableCanvasMode() {
    if (state.canvasMode) return;
    state.canvasMode = true;
    // 移除所有要素已有的原生叠层，释放 DOM
    state.features.forEach(removeOverlays);
    var cv = ensureCanvas();
    // 之前退出过 canvas 模式时画布被 display:none 隐藏，重新启用必须恢复显示，
    // 否则会出现"已启用高性能渲染但地图上什么都看不到"。
    if (cv) cv.style.display = 'block';
    canvasResize();
    canvasRender();
    // 图钉是例外：仍由原生叠层画，切模式后要重新挂上去
    state.features.forEach(function (f) {
      if (needsNativeOverlay(f) && featureVisible(f) && sectorBandShown(f)) addOverlays(f);
    });
  }
  function disableCanvasMode() {
    if (!state.canvasMode) return;
    state.canvasMode = false;
    if (state.canvas) { state.canvas.style.display = 'none'; }
    // 恢复原生叠层绘制
    state.features.forEach(drawFeature);
    applyLayerVisibility();
  }

  function addFeature(f, opts) {
    opts = opts || {};
    if (opts.history !== false) pushHistory();
    if (!f.layerId) f.layerId = state.layers.activeLayerId || null;
    f.id = 'f' + (++state.fidSeq);
    f.visible = f.visible !== false;
    f.style = Object.assign({}, state.config.style, f.style || {});
    state.features.push(f);
    bumpFeatVer();
    if (opts.select !== false) {
      state.layers.selected = String(f.id);
      state.layers.selectedLayerId = null;
      state.multiSel = [];
    }
    drawFeature(f);
    // silent：批量导入时跳过逐条全量刷新，由调用方在循环结束后统一刷新一次
    if (opts.silent) return f;
    applyLayerVisibility();
    if (state.canvasMode) scheduleCanvasRender();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis();
    return f;
  }
  function removeFeature(i) {
    if (i < 0 || i >= state.features.length) return;
    pushHistory();
    removeOverlays(state.features[i]);
    if (state.layers.selected === String(state.features[i].id)) {
      state.layers.selected = null;
      if (state.selOverlay) { try { state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    }
    state.features.splice(i, 1);
    bumpFeatVer();
    if (state.canvasMode) scheduleCanvasRender();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
  }
  function clearAll() {
    // 同时清理临时测量成果与坐标定位标记（不随矢量要素一起入库的浮层）
    clearMeasureTemp(); state.measure.result = null; renderMeasurePanel();
    if (state.coordPanel.marker) {
      try { if (state.map) state.map.removeOverLay(state.coordPanel.marker); } catch (e) {}
      state.coordPanel.marker = null;
    }
    state.coordPanel.lastPoint = null; state.coordPanel.pickMode = false;
    if (!state.features.length) { hint('临时测量成果已清除'); return; }
    pushHistory();
    if (state.canvasMode) {
      // 清空时无需重建原生叠层，直接隐藏 canvas 并退出模式
      state.canvasMode = false;
      if (state.canvas) state.canvas.style.display = 'none';
    } else {
      state.features.forEach(removeOverlays);
    }
    state.features = []; state.seq = 0; state.layers.selected = null; state.layers.selectedNode = null;
    bumpFeatVer();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend(); hint('要素已清空');
  }

  function refreshFeatures() {
    var ul = $('featList'); if (!ul) return;
    // 事件委托：列表反复重建时不再给几百个 li / 删除按钮分别绑定监听。
    if (!ul._delegated) {
      ul._delegated = true;
      ul.addEventListener('click', function (e) {
        var li = e.target.closest && e.target.closest('li[data-fid]');
        if (!li) return;
        var fid = li.getAttribute('data-fid');
        if (e.target.closest && e.target.closest('.del')) {
          e.stopPropagation();
          var idx = featureIndex(fid); if (idx >= 0) removeFeature(idx);
        } else selectFeature(fid, true);
      });
    }
    ul.innerHTML = '';
    $('featCount').textContent = state.features.length;
    var tpf = $('tpFeature'); if (tpf) tpf.textContent = '当前要素：' + state.features.length + ' 个';
    if (!state.features.length) { ul.innerHTML = '<li class="empty-list">暂无要素，可用标注 / 测距工具或导入数据</li>'; return; }
    // 要素列表最多渲染 300 条，数千条以上一次性建 DOM 会卡死界面；数据在 state.features 中完好保留
    var LIST_CAP = 300;
    var shown = state.features.length > LIST_CAP ? state.features.slice(0, LIST_CAP) : state.features;
    var frag = document.createDocumentFragment();
    shown.forEach(function (f) {
      var li = document.createElement('li');
      li.className = state.layers.selected === String(f.id) ? 'sel' : '';
      li.setAttribute('data-fid', String(f.id));
      var coord = (f.kind === 'point' || f.kind === 'text' || f.kind === 'label')
        ? Number(f.lng || 0).toFixed(5) + ', ' + Number(f.lat || 0).toFixed(5)
        : ((f.points || []).length + ' 个节点');
      li.innerHTML = '<span>' + featureIcon(f) + '</span><span class="fx">' + escHtml(f.name) +
        '<em>' + coord + (f.measure ? ' · ' + escHtml(f.measure) : '') + '</em></span><button class="del" title="删除">✕</button>';
      frag.appendChild(li);
    });
    ul.appendChild(frag);
    if (state.features.length > LIST_CAP) {
      var more = document.createElement('li');
      more.className = 'empty-list';
      more.style.color = 'var(--muted)';
      more.textContent = '列表仅显示前 ' + LIST_CAP + ' 条，共 ' + state.features.length + ' 个图元（可用属性表查看全部）';
      ul.appendChild(more);
    }
  }

  // ---------- 图元属性面板 ----------
  // ---------- 多选：右侧「所选要素」列表 + 字段表（对齐常用地图交互） ----------
  function featureKindText(f) {
    if (!f) return '';
    return f.group === 'bssite' ? '基站站点'
      : (f.group === 'bssector' ? '基站扇区'
      : ({ point: '点标注', text: '文本标注', label: '标签标注', line: '线标注', arrow: '箭头',
        rect: '矩形', circle: '圆', polygon: '面标注', sector: '基站扇区' })[f.kind] || f.kind || '图元');
  }
  function selectionLayerName(f) {
    var cn = f ? findLayerNode(f.layerId) : null;
    return (cn && (cn.name || cn.id)) || '未分组';
  }
  function selectionLayerOrder(f) {
    var cn = f ? findLayerNode(f.layerId) : null;
    var i = cn ? state.layers.customNodes.indexOf(cn) : -1;
    return i < 0 ? 9999 : i;
  }
  // 所选要素列表：按图层分组，每行「图标 + 名称 + 类型/CGI」，当前查看的那条高亮
  function renderSelectionList(ids, cur) {
    var groups = [], byKey = Object.create(null);
    // 几千个图元全画成 DOM 会卡，列表只渲染前 300 行（当前查看的那条一定包含）
    var LIMIT = 300, show = (ids || []).slice(0, LIMIT);
    if (cur != null && ids.indexOf(String(cur)) >= LIMIT) show = [String(cur)].concat(show.slice(0, LIMIT - 1));
    show.forEach(function (id) {
      var f = findFeature(id); if (!f) return;
      var lname = selectionLayerName(f);
      var key = String(f.layerId == null ? '' : f.layerId) + '|' + lname;
      var g = byKey[key];
      if (!g) { g = byKey[key] = { name: lname, order: selectionLayerOrder(f), items: [] }; groups.push(g); }
      g.items.push(f);
    });
    groups.sort(function (a, b) { return a.order - b.order; });
    $('selTree').innerHTML = groups.map(function (g) {
      return '<div class="sel-group"><span class="sel-gname">' + escHtml(g.name) + '</span>' +
        '<span class="sel-gcount">' + g.items.length + '</span></div>' +
        g.items.map(function (f) {
          var cgi = sectorCgi(f);
          var sub = featureKindText(f) + (cgi ? ' · ' + cgi : '');
          return '<button class="sel-row' + (String(f.id) === String(cur) ? ' cur' : '') + '" data-fid="' +
            escAttr(String(f.id)) + '" title="' + escAttr(sub) + '">' +
            '<span class="sel-row-ico">' + featureIcon(f) + '</span>' +
            '<span class="sel-row-main"><b>' + escHtml(f.name || '(未命名)') + '</b>' +
            '<em>' + escHtml(sub) + '</em></span></button>';
        }).join('');
    }).join('');
  }
  // 字段 / 值：图层、名称、类型、编号、CGI、坐标、量算、导入属性（基站 attrs）
  function selFieldRows(f) {
    var rows = [], cgi = sectorCgi(f);
    rows.push(['图层', selectionLayerName(f)]);
    rows.push(['名称', f.name || '(未命名)']);
    rows.push(['类型', featureKindText(f)]);
    rows.push(['编号', String(f.id)]);
    if (cgi) rows.push(['CGI', cgi]);
    if (typeof f.lng === 'number' && typeof f.lat === 'number') {
      var c = displayCoord(f.lng, f.lat);
      rows.push(['经度', String(c[0])]);
      rows.push(['纬度', String(c[1])]);
    }
    var pts = f.points || [];
    if (pts.length) {
      rows.push(['节点数', String(pts.length)]);
      if (pts[0]) { rows.push(['首点经度', String(pts[0].lng)]); rows.push(['首点纬度', String(pts[0].lat)]); }
    }
    if (f.measure) rows.push(['量算', String(f.measure)]);
    if (f.visible === false) rows.push(['显示', '已隐藏']);
    var attrs = f.attrs || f.bs || null;
    if (attrs && typeof attrs === 'object') {
      Object.keys(attrs).forEach(function (k) {
        // CGI 已经单列过，避免重复
        if (cgi && /(^cgi$|cgi（|cgi\(|小区cgi|小区id[\/／]?pci|cellglobal)/i.test(k)) return;
        rows.push([k, attrs[k] == null ? '' : String(attrs[k])]);
      });
    }
    return rows;
  }
  function renderMultiSelection(ids) {
    var cur = state.layers.selected != null ? String(state.layers.selected) : '';
    if (ids.indexOf(cur) < 0) { cur = ids[0]; state.layers.selected = cur; }
    var f = findFeature(cur);
    $('selCountTag').textContent = ids.length;
    // 6 个以内让列表自然撑开（避免最后一行被裁成半行），再多才内部滚动
    $('selTree').style.maxHeight = ids.length <= 6 ? 'none' : '220px';
    renderSelectionList(ids, cur);
    $('selFieldsBody').innerHTML = selFieldRows(f).map(function (r) {
      return '<div class="sel-frow" data-v="' + escAttr(r[1]) + '" title="点击复制：' + escAttr(r[1]) + '">' +
        '<span class="sel-fk">' + escHtml(r[0]) + '</span>' +
        '<span class="sel-fv">' + escHtml(r[1]) + '</span></div>';
    }).join('');
    $('selFoot').textContent = '识别了 ' + ids.length + ' 个要素 · 当前：' + ((f && f.name) || '(未命名)') +
      (ids.length > 300 ? '（列表仅列前 300 个）' : '');
    var cr = $('selTree').querySelector('.sel-row.cur');
    if (cr && cr.scrollIntoView) { try { cr.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  // 点列表某一行：把它提升为「当前查看」的要素，其余选择保持不变
  function promoteSelection(id) {
    id = String(id);
    if (!findFeature(id)) return;
    var list = selectionIdList();
    if (list.length <= 1) { selectFeature(id); return; }
    state.multiSel = list.filter(function (x) { return x !== id; });
    state.layers.selected = id;
    state.layers.selectedNode = null; state.layers.selectedLayerId = null;
    syncTreeSelection(); refreshFeatures(); renderProperty();
    if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
  }
  function bindSelectionPanel() {
    var tree = $('selTree');
    if (tree) tree.addEventListener('click', function (e) {
      var row = e.target.closest('.sel-row');
      if (row) promoteSelection(row.getAttribute('data-fid'));
    });
    var body = $('selFieldsBody');
    if (body) body.addEventListener('click', function (e) {
      var r = e.target.closest('.sel-frow');
      if (r) copyPlainText(r.getAttribute('data-v'), '已复制字段值');
    });
    if ($('btnSelClear')) $('btnSelClear').addEventListener('click', function () { clearMapSelection(); setStatus('已取消选择', true); });
    if ($('btnSelLocate')) $('btnSelLocate').addEventListener('click', function () {
      if (state.layers.selected != null) focusFeature(state.layers.selected);
    });
    if ($('btnSelEdit')) $('btnSelEdit').addEventListener('click', function () {
      if (state.layers.selected != null) { selectFeature(state.layers.selected); setStatus('已切换到单要素编辑，可在下方修改名称与样式', true); }
    });
    if ($('btnSelDelete')) $('btnSelDelete').addEventListener('click', function () {
      var ids = selectionIdList();
      if (ids.length) deleteFeaturesByIds(ids);
    });
    // 导出要素信息：勾图层 → 选目录 → 写 CSV
    if ($('btnSelExport')) $('btnSelExport').addEventListener('click', openSelExportDialog);
    if ($('btnSelExpCancel')) $('btnSelExpCancel').addEventListener('click', closeSelExportDialog);
    if ($('btnSelExpOk')) $('btnSelExpOk').addEventListener('click', doSelExport);
    if ($('selExpAll')) $('selExpAll').addEventListener('change', function () {
      var on = $('selExpAll').checked;
      var box = $('selExpList');
      if (box) [].slice.call(box.querySelectorAll('input[data-exp-idx]')).forEach(function (b) { b.checked = on; });
      $('selExpAll').indeterminate = false;
    });
    if ($('selExpList')) $('selExpList').addEventListener('change', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-exp-idx') != null) syncSelExpAll();
    });
  }

  // ---------- 导出所选要素：按图层勾选，每个图层一个 CSV ----------
  // 分组口径与「所选要素」列表完全一致（同一 layerId + 同名算一组），顺序跟图层树一致
  // 图层所在的目录（父级链），弹窗里作为小字显示，避免不同目录下的同名图层混淆
  // 图层色块：优先用图层自身颜色（和图层树一致），拿不到就给主题蓝
  function layerSwatch(f) {
    var cn = f ? findLayerNode(f.layerId) : null;
    var st = (cn && cn.style) || {};
    var c = String(st.color || st.fillColor || '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : '#1a73e8';
  }
  function layerDirPath(f) {
    var cn = f ? findLayerNode(f.layerId) : null;
    if (!cn) return '';
    var names = [], cur = cn.parentId ? findLayerNode(cn.parentId) : null, guard = 0;
    while (cur && guard++ < 6) {
      if (cur.name) names.unshift(cur.name);
      cur = cur.parentId ? findLayerNode(cur.parentId) : null;
    }
    return names.join(' / ');
  }
  function selExportGroups(ids) {
    var groups = [], byKey = Object.create(null);
    (ids || []).forEach(function (id) {
      var f = findFeature(id); if (!f) return;
      var lname = selectionLayerName(f);
      var key = String(f.layerId == null ? '' : f.layerId) + '|' + lname;
      var g = byKey[key];
      if (!g) {
        g = byKey[key] = {
          key: key, name: lname, dir: layerDirPath(f), color: layerSwatch(f),
          order: selectionLayerOrder(f), items: []
        };
        groups.push(g);
      }
      g.items.push(f);
    });
    groups.sort(function (a, b) { return a.order - b.order; });
    return groups;
  }
  function csvEscape(v) {
    var t = (v == null ? '' : String(v));
    return '"' + t.replace(/"/g, '""') + '"';
  }
  // 几何按原始经纬度写成 WKT，方便其它 GIS 直接读
  function featureWkt(f) {
    if (!f) return '';
    var pts = f.points || [];
    // 扇区同时带站点经纬度和扇区顶点，几何要以顶点为准，否则整片扇区被写成站点一个点
    if (pts.length < 2) {
      if (pts.length === 1) return 'POINT(' + pts[0].lng + ' ' + pts[0].lat + ')';
      return (typeof f.lng === 'number' && typeof f.lat === 'number') ? ('POINT(' + f.lng + ' ' + f.lat + ')') : '';
    }
    if (f.kind === 'line' || f.kind === 'arrow') {
      return 'LINESTRING(' + pts.map(function (p) { return p.lng + ' ' + p.lat; }).join(',') + ')';
    }
    var ring = pts.slice(), a = ring[0], b = ring[ring.length - 1];
    if (a.lng !== b.lng || a.lat !== b.lat) ring.push(a);   // 面要闭合首尾
    if (ring.length < 4) return 'LINESTRING(' + pts.map(function (p) { return p.lng + ' ' + p.lat; }).join(',') + ')';
    return 'POLYGON((' + ring.map(function (p) { return p.lng + ' ' + p.lat; }).join(',') + '))';
  }
  // CSV 文件名：去掉 Windows 非法字符、限制长度，同目录重名自动加 _2 / _3
  function selExportFileName(name, used) {
    used = used || Object.create(null);
    var base = String(name || '未命名图层').replace(/\s*[\\/:*?"<>|]\s*/g, '_')
      .replace(/^\s+|\s+$/g, '').slice(0, 80) || '未命名图层';
    var nm = base, n = 2;
    while (used[nm.toLowerCase()]) { nm = base + '_' + n; n++; }
    used[nm.toLowerCase()] = true;
    return nm + '.csv';
  }
  // 图元的导入属性：bs 与 attrs 合并。attrs 是后写入的显式属性，同名字段优先；
  // 若两者同名字段值不同，把 bs 原值保留到 bs.<字段>，避免导出时悄悄丢数据。
  function featureAttrMap(f) {
    var out = {};
    if (f && f.bs && typeof f.bs === 'object') Object.keys(f.bs).forEach(function (k) { out[k] = f.bs[k]; });
    if (f && f.attrs && typeof f.attrs === 'object') Object.keys(f.attrs).forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(out, k) && out[k] !== f.attrs[k]) {
        var alias = 'bs.' + k, n = 2;
        while (Object.prototype.hasOwnProperty.call(out, alias)) alias = 'bs.' + k + '_' + n++;
        out[alias] = f.bs[k];
      }
      out[k] = f.attrs[k];
    });
    return out;
  }
  // 一个图层的 CSV：固定列 + 该图层导入属性（attrs / bs）的并集列，原样保留基站字段
  function buildLayerCsv(list) {
    list = list || [];
    var fixed = ['图层', '名称', '类型', '编号', 'CGI', '经度', '纬度', '节点数', '几何(WKT)'];
    // 固定列已覆盖的字段不再重复成列（cgi / CGI、经度、纬度 这类大小写或写法差异也算重复）
    function inFixed(k) {
      var t = String(k).trim().toLowerCase().replace(/[\s()（）]/g, '');
      return fixed.some(function (c) { return c.toLowerCase() === t; });
    }
    var extra = [];
    list.forEach(function (f) {
      var a = featureAttrMap(f);
      Object.keys(a).forEach(function (k) {
        if (!k || inFixed(k)) return;
        if (extra.some(function (x) { return x.toLowerCase() === k.toLowerCase(); })) return;
        var v = a[k];
        if (v != null && typeof v === 'object') return;   // 嵌套对象不展开成列
        extra.push(k);
      });
    });
    var cols = fixed.concat(extra);
    var rows = [cols.map(csvEscape).join(',')];
    list.forEach(function (f) {
      var a = featureAttrMap(f);
      var first = (f.points && f.points[0]) ? f.points[0] : null;
      var lng = (typeof f.lng === 'number') ? f.lng : (first ? first.lng : '');
      var lat = (typeof f.lat === 'number') ? f.lat : (first ? first.lat : '');
      var cnt = (f.points && f.points.length) ? f.points.length : ((typeof f.lng === 'number') ? 1 : 0);
      var row = [selectionLayerName(f), f.name || '', featureKindText(f), f.id,
        sectorCgi(f), lng, lat, cnt, featureWkt(f)];
      extra.forEach(function (k) { row.push(a[k]); });
      rows.push(row.map(csvEscape).join(','));
    });
    return '\ufeff' + rows.join('\r\n');   // BOM + CRLF，Excel 双击不乱码
  }
  function syncSelExpAll() {
    var box = $('selExpList'); if (!box) return;
    var boxes = [].slice.call(box.querySelectorAll('input[data-exp-idx]'));
    var on = boxes.filter(function (b) { return b.checked; }).length;
    var all = $('selExpAll');
    if (!all) return;
    all.checked = boxes.length > 0 && on === boxes.length;
    all.indeterminate = on > 0 && on < boxes.length;
  }
  function renderSelExportList(groups) {
    var box = $('selExpList');
    if (!box) return;
    if (!groups.length) { box.innerHTML = '<div class="sel-exp-empty">没有可导出的图层</div>'; syncSelExpAll(); return; }
    box.innerHTML = groups.map(function (g, i) {
      var tip = g.dir ? (g.dir + ' / ' + g.name) : g.name;
      return '<label class="sel-exp-row" title="' + escAttr(tip) + '">' +
        '<input type="checkbox" data-exp-idx="' + i + '" checked>' +
        '<span class="sel-exp-dot" style="background:' + escAttr(g.color || '#1a73e8') + '"></span>' +
        '<span class="sel-exp-name"><b>' + escHtml(g.name) + '</b>' +
        (g.dir ? '<em>' + escHtml(g.dir) + '</em>' : '') + '</span>' +
        '<span class="sel-exp-num">' + g.items.length + ' 个</span>' +
        '</label>';
    }).join('');
    syncSelExpAll();
  }
  function checkedSelExportGroups() {
    var st = state._selExport || { groups: [] };
    var box = $('selExpList'); if (!box) return [];
    var out = [];
    [].slice.call(box.querySelectorAll('input[data-exp-idx]:checked')).forEach(function (b) {
      var g = st.groups[Number(b.getAttribute('data-exp-idx'))];
      if (g) out.push(g);
    });
    return out;
  }
  function openSelExportDialog() {
    var ids = selectionIdList();
    if (!ids.length) { setStatus('请先选择要导出的要素', false); return; }
    var groups = selExportGroups(ids);
    state._selExport = { ids: ids, groups: groups };
    $('selExpSummary').textContent = '共 ' + groups.length + ' 个图层 / ' + ids.length + ' 个要素';
    renderSelExportList(groups);
    $('selExportModal').classList.remove('hidden');
  }
  function closeSelExportDialog() { $('selExportModal').classList.add('hidden'); }
  // 勾选图层 → 选保存文件夹 → 一次写完所有 CSV
  function doSelExport() {
    if (state._selExporting) return;
    if (!window.desktop || !window.desktop.pickExportDir || !window.desktop.writeCsvBatch) {
      setStatus('当前环境不支持导出到文件夹', false); return;
    }
    var groups = checkedSelExportGroups();
    if (!groups.length) { setStatus('请至少勾选一个图层', false); return; }
    var btn = $('btnSelExpOk');
    state._selExporting = true;
    if (btn) { btn.disabled = true; btn.textContent = '正在导出…'; }
    function reset() { state._selExporting = false; if (btn) { btn.disabled = false; btn.textContent = '确定导出'; } }

    window.desktop.pickExportDir().then(function (r) {
      if (!r || !r.ok) { reset(); setStatus('已取消导出', false); return; }
      var payload = [], total = 0, used = Object.create(null);
      groups.forEach(function (g) {
        payload.push({ name: selExportFileName(g.name, used), content: buildLayerCsv(g.items) });
        total += g.items.length;
      });
      return window.desktop.writeCsvBatch({ dirPath: r.dirPath, files: payload }).then(function (wr) {
        reset();
        if (!wr || !wr.ok) { setStatus('导出失败：' + ((wr && wr.msg) || '未知错误'), false); return; }
        closeSelExportDialog();
        setStatus('已导出 ' + groups.length + ' 个图层共 ' + total + ' 个要素 → ' + r.dirPath, true);
        var files = (wr.files || []).map(function (p) { return String(p).split(/[\\/]/).pop(); });
        showInfo('导出完成', '<p>已导出 <b>' + total + '</b> 个要素，共 <b>' + groups.length + '</b> 个 CSV 文件。</p>' +
          '<p class="hint" style="word-break:break-all">保存目录：' + escHtml(r.dirPath) + '</p>' +
          (files.length ? '<ul class="sel-exp-done">' + files.map(function (n) {
            return '<li>' + escHtml(n) + '</li>';
          }).join('') + '</ul>' : ''));
      });
    }).catch(function (err) {
      reset();
      setStatus('导出失败：' + ((err && err.message) ? err.message : err), false);
    });
  }

  // ==================== 栅格采样来源：ECI ↔ 小区 ↔ 连线 ====================
  // 栅格属性里的 _eciSamples 形如 "34526106072,154570,94,-105.9;…"（该格 top10 小区）。
  // 这里把它还原成「哪些小区给这个格子贡献了采样」，选中格子时画线并在属性面板列表。
  var SAMPLE_LINE_COLOR = '#ff1744';
  // CGI → "gNB-Cell" 匹配键；兼容 460-00-gNBID-CellID / 460-00-NCI / 纯 NCI 十进制三种写法
  function sampleCgiKey(cgi) {
    var s = String(cgi == null ? '' : cgi).trim();
    if (!s) return '';
    var p = s.split('-');
    if (p.length === 4 && p[2] && p[3]) return p[2] + '-' + p[3];
    if (p.length === 3 && p[2]) return sampleNciKey(p[2]);
    if (/^\d{6,}$/.test(s)) return sampleNciKey(s);
    return '';
  }
  // 36 位 NCI 十进制：高 24 位 gNBID + 低 12 位 CellID（工参 CellID 实测最大 976，命中率 93%）
  // 4G 的 ECI 是 20 位：高 12 位 eNBID + 低 8 位 CellID（eNB×256+Cell），
  // 用 5G 的 >>12 去解会 100% 解错，必须由调用方带上口径 kind。
  function sampleNciKey(v, kind) {
    var d = String(v == null ? '' : v).replace(/\D/g, '');
    if (d.length > 11) d = d.slice(-11);          // 46000+NCI 写成 16 位时取后 11 位
    var n = Number(d);
    if (!isFinite(n) || n <= 0) return '';
    if (kind === '4g') return Math.floor(n / 256) + '-' + (n % 256);
    return Math.floor(n / 4096) + '-' + (n % 4096);
  }
  // 已导入基站扇区的 CGI 索引（懒建 + 按要素数量失效）
  // 快速取键：绝大多数基站图元的 CGI 就是 "460-00-gNBID-CellID"，
  // 直接切掉前 7 个字符即可，避免每个图元都跑一遍键名遍历 + 正则（30 万图元下差好几倍）。
  function fastCgiKeyOf(f) {
    var a = f && f.attrs;
    if (a) {
      var v = a.CGI || a.cgi || a['小区CGI'] || a['CGI（现网）'] || a['CGI(现网)'];
      if (v) {
        var s = (typeof v === 'string' ? v : String(v)).trim();
        if (s.charCodeAt(3) === 45 && s.charCodeAt(6) === 45) return s.slice(7);
        return sampleCgiKey(s);
      }
    }
    return sampleCgiKey(sectorCgi(f));
  }
  function cgiSectorMap() {
    var n = state.features.length, c = state._cgiMap;
    if (c && c.n === n) return c.map;
    var map = Object.create(null), hit = 0;
    for (var i = 0; i < n; i++) {
      var f = state.features[i];
      if (!f || (f.kind !== 'sector' && f.role !== 'sector')) continue;
      var k = fastCgiKeyOf(f);
      if (!k) continue;
      if (!map[k]) { map[k] = f; hit++; }
    }
    state._cgiMap = { n: n, map: map };
    state._cgiSize = hit;
    return map;
  }
  // 多边形面积质心（退化时用顶点平均 / 首点）
  function ringCenter(pts) {
    var n = (pts || []).length;
    if (n >= 3) {
      var a = 0, cx = 0, cy = 0;
      for (var i = 0; i < n; i++) {
        var p = pts[i], q = pts[(i + 1) % n];
        var cr = p.lng * q.lat - q.lng * p.lat;
        a += cr; cx += (p.lng + q.lng) * cr; cy += (p.lat + q.lat) * cr;
      }
      if (Math.abs(a) > 1e-16) {
        var x = cx / (3 * a), y = cy / (3 * a);
        if (isFinite(x) && isFinite(y)) return { lng: x, lat: y };
      }
    }
    if (n) {
      var sx = 0, sy = 0;
      for (var j = 0; j < n; j++) { sx += pts[j].lng; sy += pts[j].lat; }
      return { lng: sx / n, lat: sy / n };
    }
    return null;
  }
  // 扇区「视觉中心」：画布上的扇区会按当前缩放自适应收缩，中心点要跟着收缩才对得上；
  // 13 级以下扇区本身不画（只剩站点圆点），此时用站点位置。
  function sampleSectorCenter(f, zoom) {
    var pts = f && f.points;
    if (!pts || !pts.length) return null;
    var site = pts[0], cen = ringCenter(pts);
    if (!cen) return null;
    if (!(zoom >= 13)) return { lng: site.lng, lat: site.lat };
    var k = sectorVisualK(f, zoom);
    if (!isFinite(k) || k <= 0) k = 1;
    return { lng: site.lng + (cen.lng - site.lng) * k, lat: site.lat + (cen.lat - site.lat) * k };
  }
  // 缩放后重新贴一次线头：Canvas 模式下端点本来就按当前缩放实时算（只需重绘），
  // 天地图原生 Polyline 模式要把存下的端点更新后重建。
  function refreshSampleLinkGeometry() {
    var p = state._sampleLinks;
    if (!p || !p.items || !p.items.length) return;
    if (state.canvasMode) { scheduleCanvasRender(); return; }
    var z = state.map && state.map.getZoom ? Number(state.map.getZoom()) : 15;
    if (!isFinite(z)) z = 15;
    var changed = false;
    p.items.forEach(function (it) {
      if (!it.sector) return;
      var c = sampleSectorCenter(it.sector, z);
      if (!c) return;
      if (!it.center || Math.abs(c.lng - it.center.lng) > 1e-12 || Math.abs(c.lat - it.center.lat) > 1e-12) {
        it.center = c; changed = true;
      }
    });
    if (changed) paintSampleLinks(p);
  }
  // 解析当前选中图元的采样来源（含命中/未命中小区）
  function sampleSourcesOf(f, zoom) {
    var raw = f && f.attrs ? f.attrs._eciSamples : '';
    var list = gridParseSamples(raw);
    if (!list.length) return [];
    var map = cgiSectorMap();
    var total = 0;
    list.forEach(function (s) { total += s.count; });
    zoom = zoom == null ? (state.map && state.map.getZoom ? state.map.getZoom() : 15) : zoom;
    // 4G / 5G 的 ECI 编码位数不同，口径由补齐/导入时写进图元的 _nciKind 决定
    var nciKind = (f && f.attrs && f.attrs._nciKind) || '5g';
    var out = list.map(function (s) {
      var key = sampleNciKey(s.eci, nciKind);
      var sec = key ? map[key] : null;
      var cen = sec ? sampleSectorCenter(sec, zoom) : null;
      return {
        eci: s.eci, arfcn: s.arfcn, band: nciKind === '4g' ? lteArfcnBandLabel(s.arfcn) : arfcnBandLabel(s.arfcn),
        count: s.count, rsrp: s.rsrp,
        share: total > 0 ? s.count / total : 0,
        sector: sec || null, center: cen,
        name: sec ? (sec.name || '') : '',
        cgi: sec ? (sectorCgi(sec) || ('460-00-' + key)) : ''
      };
    });
    return out;
  }
  // 清掉非 Canvas 模式下的叠加线
  function clearSampleLinks() {
    var arr = state.sampleLinks || [];
    for (var i = 0; i < arr.length; i++) { try { if (state.map) state.map.removeOverLay(arr[i]); } catch (e) {} }
    state.sampleLinks = [];
  }
  // 是不是栅格图元（弱覆盖格子的采样明细挂在 attrs['网格ID'] 上）
  function featureIsGrid(f) { return !!(f && f.attrs && f.attrs['网格ID']); }
  // 采样连线的显示规则（按使用习惯定的三条）：
  //   1) 选中另一个栅格 → 旧连线换成新栅格的；
  //   2) 连线状态下点基站扇区 / 站点等非栅格图元 → 连线保持不动，方便对照；
  //   3) Esc 或取消选中 → 取消连线。
  // 所以连线不再由 renderProperty 无条件清掉，只在「选中栅格」「选择为空」「多选」「Esc」时变。
  function clearSampleLinkState() {
    if (!state._sampleLinks && !(state.sampleLinks || []).length) {
      var w0 = $('propGridSrcWrap'); if (w0) w0.classList.add('hidden');
      return;
    }
    state._sampleLinks = null;
    state._sampleFid = null;
    state._sampleExpanded = false;
    if (state.canvasMode) { if (typeof scheduleCanvasRender === 'function') scheduleCanvasRender(); }
    else clearSampleLinks();
    var w = $('propGridSrcWrap'); if (w) w.classList.add('hidden');
  }
  // 画线：Canvas 模式在画布上绘制（DOM 叠加层会被 450 的矢量画布盖住），其余用天地图 Polyline
  function paintSampleLinks(payload) {
    clearSampleLinks();
    state._sampleLinks = payload;
    if (state.canvasMode) { scheduleCanvasRender(); return; }
    if (!payload || !state.map || !window.T) return;
    payload.items.forEach(function (it) {
      try {
        var pts = [{ lng: payload.center.lng, lat: payload.center.lat }, { lng: it.center.lng, lat: it.center.lat }];
        var halo = new T.Polyline(lnglats(pts), { color: '#ffffff', weight: it.top ? 7 : 4, opacity: 0.7 });
        state.map.addOverLay(halo); state.sampleLinks.push(halo);
        var line = new T.Polyline(lnglats(pts), {
          color: SAMPLE_LINE_COLOR, weight: it.top ? 4 : 1.6, opacity: it.top ? 1 : 0.85
        });
        state.map.addOverLay(line); state.sampleLinks.push(line);
      } catch (e) {}
    });
  }
  // Canvas 绘制入口（由 canvasRender 末尾调用，画在全部要素之上）
  // 端点每次都在“当前缩放”下重算：扇区在高倍按真实半径画、低倍被像素上限压缩，
  // 视觉中心相对站点的偏移随缩放变化。用选中那一刻算好的坐标，放大后线头就接不上扇区。
  function sampleLinkEndPoint(proj, it, zoom) {
    var sec = it && it.sector, pts = sec && sec.points;
    if (pts && pts.length >= 3) {
      if (!(zoom >= 13)) {
        var ps0 = canvasProj(proj, pts[0].lng, pts[0].lat);
        return ps0;
      }
      var cen = ringCenter(pts);
      if (cen) {
        var k = sectorVisualK(sec, zoom);
        if (!isFinite(k) || k <= 0) k = 1;
        var ps = canvasProj(proj, pts[0].lng, pts[0].lat);
        var pc = canvasProj(proj, cen.lng, cen.lat);
        return [ps[0] + (pc[0] - ps[0]) * k, ps[1] + (pc[1] - ps[1]) * k];
      }
    }
    return it && it.center ? canvasProj(proj, it.center.lng, it.center.lat) : null;
  }
  function drawSampleLinksCanvas(ctx, proj, zoom) {
    var p = state._sampleLinks;
    if (!p || !p.items || !p.items.length) return;
    var c0 = canvasProj(proj, p.center.lng, p.center.lat);
    var z = zoom == null ? (state.map && state.map.getZoom ? Number(state.map.getZoom()) : 15) : Number(zoom);
    if (!isFinite(z)) z = 15;
    ctx.save();
    ctx.lineCap = 'round';
    p.items.forEach(function (it) {
      var c1 = sampleLinkEndPoint(proj, it, z);
      if (!c1) return;
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.moveTo(c0[0], c0[1]); ctx.lineTo(c1[0], c1[1]);
      ctx.strokeStyle = 'rgba(255,255,255,0.78)';
      ctx.lineWidth = it.top ? 7 : 4.5;
      ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c0[0], c0[1]); ctx.lineTo(c1[0], c1[1]);
      ctx.strokeStyle = SAMPLE_LINE_COLOR;
      ctx.globalAlpha = it.top ? 1 : 0.82;
      ctx.lineWidth = it.top ? 4 : 1.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(c1[0], c1[1], it.top ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = SAMPLE_LINE_COLOR; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    });
    ctx.restore();
  }
  // 右侧面板：采样来源表（默认前 3 行，可展开）
  var SAMPLE_PREVIEW_ROWS = 3;
  function renderSamplePanel(f) {
    var wrap = $('propGridSrcWrap'), box = $('propGridSrc'), hint = $('propGridSrcHint');
    if (!wrap || !box) return;
    // 非栅格图元（基站扇区 / 站点 / 标注…）：连线与来源表都保持原样不动，
    // 这样点开来源扇区看工参时，图上的红线不会突然消失。
    if (!featureIsGrid(f)) return;
    var list = f ? sampleSourcesOf(f) : [];
    if (!list.length) {
      wrap.classList.add('hidden');
      paintSampleLinks(null);
      return;
    }
    if (state._sampleFid !== String(f.id)) {
      state._sampleFid = String(f.id);
      state._sampleExpanded = false;
    }
    var center = ringCenter(f.points);
    if (!center && typeof f.lng === 'number') center = { lng: f.lng, lat: f.lat };
    var total = 0, linked = 0, linkedShare = 0, maxShare = 0;
    list.forEach(function (s) {
      total += s.count;
      if (s.center) { linked++; linkedShare += s.share; }
      if (s.share > maxShare) maxShare = s.share;
    });
    var items = list.map(function (s) {
      return {
        eci: s.eci, arfcn: s.arfcn, band: s.band, count: s.count, rsrp: s.rsrp,
        share: s.share, sector: s.sector, center: s.center, name: s.name, cgi: s.cgi,
        top: s.share >= maxShare - 1e-9
      };
    });
    paintSampleLinks({ fid: f.id, center: center, items: items.filter(function (x) { return x.center; }) });
    var expanded = !!state._sampleExpanded;
    var show = expanded ? items : items.slice(0, SAMPLE_PREVIEW_ROWS);
    var rows = show.map(function (s, i) {
      var shareTxt = (s.share * 100).toFixed(1) + '%';
      var sub = s.cgi || ('ECI ' + s.eci);
      var cls = 'src-row' + (s.top ? ' top' : '') + (s.center ? '' : ' miss');
      var attr = s.sector ? ' data-srcfid="' + escAttr(String(s.sector.id)) + '" title="点击定位该小区"' : ' title="工参中未找到该小区，无法连线"';
      return '<tr class="' + cls + '"' + attr + '>' +
        '<td class="c-n">' + (i + 1) + '</td>' +
        '<td class="c-nm"><b>' + escHtml(s.name || '工参无此小区') + '</b><i>' + escHtml(sub) + '</i></td>' +
        '<td class="c-bd">' + escHtml(s.band || '—') + '</td>' +
        '<td class="c-ct">' + (s.count | 0) + '</td>' +
        '<td class="c-sh">' + shareTxt + '</td></tr>';
    }).join('');
    var more = items.length > SAMPLE_PREVIEW_ROWS
      ? '<div class="src-more"><button data-srcmore="1">' +
        (expanded ? '收起' : '展开全部（' + items.length + ' 条）') + '</button></div>' : '';
    box.innerHTML = '<table class="src-tbl"><thead><tr>' +
      '<th>#</th><th>来源小区 / CGI</th><th>频段</th><th>采样</th><th>占比</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>' + more;
    var missNote = items.length - linked > 0
      ? ' · ' + (items.length - linked) + ' 个小区工参无记录（未连线）' : '';
    if (hint) {
      hint.textContent = '已连线 ' + linked + '/' + items.length + ' 个小区 · 覆盖 ' +
        (linkedShare * 100).toFixed(1) + '% 采样' + missNote;
    }
    wrap.classList.remove('hidden');
  }

  function renderProperty() {
    // 采样来源连线不再在这里无条件清除：选中别的栅格会被新连线替换，
    // 选中基站扇区等非栅格图元时保持原样（详见 clearSampleLinkState 的规则说明）。
    // 框选 / 多边形选择：多选时右侧显示「所选要素」列表 + 当前要素的字段表（对齐常用地图交互）
    var selIds = selectionIdList();
    if (selIds.length > 1) {
      clearSampleLinkState();   // 多选不画连线
      $('propEmpty').classList.add('hidden');
      $('propForm').classList.add('hidden');
      $('selPanel').classList.remove('hidden');
      $('selFields').classList.remove('hidden');
      renderMultiSelection(selIds);
      return;
    }
    $('selPanel').classList.add('hidden');
    $('selFields').classList.add('hidden');
    var f = findFeature(state.layers.selected);
    if (!f) {
      clearSampleLinkState();   // 取消选中 → 连线一起消失
      $('propEmpty').classList.remove('hidden');
      if ($('propEmpty').innerHTML.indexOf('坐标拾取结果') !== 0) {
        $('propEmpty').innerHTML = '在地图或图层树中选择一个图元<br>即可查看和编辑属性、样式';
      }
      $('propForm').classList.add('hidden'); return;
    }
    var st = Object.assign({}, state.config.style, f.style || {});
    $('propEmpty').classList.add('hidden'); $('propForm').classList.remove('hidden');
    $('propIcon').textContent = featureIcon(f);
    $('propKindText').textContent = f.group === 'bssite' ? '基站站点'
      : (f.group === 'bssector' ? '基站扇区'
      : ({ point: '点标注', text: '文本标注', label: '标签标注', line: '线标注', arrow: '箭头', rect: '矩形', circle: '圆', polygon: '面标注', sector: '基站扇区' })[f.kind] || f.kind);
    $('propNameText').textContent = f.name || '(未命名)';
    $('propName').value = f.name || '';
    $('propText').value = f.text || '';
    $('propId').textContent = f.id;
    $('propMeasure').textContent = f.measure || '—';
    var cgiWrap = $('propCgiWrap'), cgiBox = $('propCgi'), fixedCgi = sectorCgi(f);
    if (cgiWrap && cgiBox) {
      cgiWrap.classList.toggle('hidden', !fixedCgi);
      cgiBox.textContent = fixedCgi || '—';
      cgiBox.setAttribute('data-cgi', fixedCgi || '');
    }
    $('propCoord').textContent = featureGeometryText(f);
    $('propColor').value = st.color || '#1a73e8';
    $('propFillColor').value = st.fillColor || '#1a73e8';
    $('propOpacity').value = Math.round((st.fillOpacity != null ? st.fillOpacity : 0.18) * 100);
    $('propWeight').value = st.weight || 3;
    $('propFontSize').value = st.fontSize || 13;
    $('propVisible').checked = f.visible !== false;
    // 基站属性表
    var bsWrap = $('propBsWrap'), bsBox = $('propBs');
    var attrs = f.attrs || (f.bs ? f.bs : null);
    if (attrs && Object.keys(attrs).length) {
      bsWrap.classList.remove('hidden');
      var cgiShown = false;
      var rows = Object.keys(attrs).map(function (k) {
        if (String(k).charAt(0) === '_') return '';   // 内部字段（采样明细）不在此表显示
        var v = attrs[k] == null ? '' : String(attrs[k]);
        // CGI 在所有基站图层都要可见：字段名统一归到「CGI」，兼容旧模板错写的「小区ID/PCI」。
        if (/(^cgi$|cgi（|cgi\(|小区cgi|小区id[\/／]?pci|cellglobal)/i.test(k)) {
          if (cgiShown) return '';
          cgiShown = true;
          v = fixedCgi || v;
          return '<div class="prop-bs-row"><span class="prop-bs-key">CGI</span>' +
            '<span class="prop-bs-val">' + escHtml(v) + '</span></div>';
        }
        return '<div class="prop-bs-row"><span class="prop-bs-key">' + escHtml(k) + '</span>' +
          '<span class="prop-bs-val">' + escHtml(v) + '</span></div>';
      }).filter(Boolean).join('');
      // 属性里没有 CGI 同名列、但 sectorCgi 从 bs 取到了值时，补一行，保证任何图层都能看到。
      if (!cgiShown && fixedCgi) {
        rows = '<div class="prop-bs-row"><span class="prop-bs-key">CGI</span>' +
          '<span class="prop-bs-val">' + escHtml(fixedCgi) + '</span></div>' + rows;
      }
      bsWrap.classList.toggle('hidden', !rows);
      bsBox.innerHTML = rows;
    } else if (fixedCgi) {
      bsWrap.classList.remove('hidden');
      bsBox.innerHTML = '<div class="prop-bs-row"><span class="prop-bs-key">CGI</span>' +
        '<span class="prop-bs-val">' + escHtml(fixedCgi) + '</span></div>';
    } else bsWrap.classList.add('hidden');
    // 同址同方位多载波：把该方位上的全部小区列出来（颜色 + 频段 + CGI），点一下即切换选中
    var stkWrap = $('propStackWrap'), stkBox = $('propStack'), stkHint = $('propStackHint');
    if (stkWrap && stkBox) {
      var members = (f.kind === 'sector' || f.role === 'sector')
        ? omniSiteMembers(f).filter(function (x) { return x.kind === 'sector'; }) : [];
      if (members.length > 1) {
        stkWrap.classList.remove('hidden');
        if (stkHint) stkHint.textContent = (isOmniSector(f) ? '同心环 ' : '共 ') + members.length + ' 个频段 · 点击切换';
        stkBox.innerHTML = members.map(function (x) {
          var on = String(x.id) === String(f.id);
          var color = (x.style && x.style.color) || '#888888';
          var pci = (x.bs && x.bs.pci) ? String(x.bs.pci) : '';
          var cgi = sectorCgi(x);
          return '<button class="stk-chip' + (on ? ' active' : '') + '" data-fid="' + escAttr(String(x.id)) +
            '" title="' + escAttr((x.name || '') + (cgi ? ' · CGI ' + cgi : '') + (pci ? ' · PCI ' + pci : '')) + '">' +
            '<i style="background:' + color + '"></i>' +
            '<b>' + escHtml(sectorBandLabel(x)) + '</b>' +
            '<span>' + escHtml(cgi || pci) + '</span></button>';
        }).join('');
      } else stkWrap.classList.add('hidden');
    }
    // 栅格采样来源（弱覆盖格子 → 来源小区连线 + 列表）
    renderSamplePanel(f);
  }
  function featureGeometryText(f) {
    if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') {
      var c = displayCoord(f.lng, f.lat);
      return '纬度 ' + formatOne(c[1], true, state.coordFormat) + '\n经度 ' + formatOne(c[0], false, state.coordFormat) + '（' + state.crs + '）';
    }
    var pts = f.points || [];
    return pts.slice(0, 6).map(function (p, i) {
      var c = displayCoord(p.lng, p.lat);
      return 'P' + (i + 1) + ': ' + c[0].toFixed(6) + ', ' + c[1].toFixed(6);
    }).join('\n') + (pts.length > 6 ? '\n… 共 ' + pts.length + ' 个节点' : '');
  }

  // ---------- 右侧面板：复制 ----------
  // 统一复制入口：优先 Clipboard API，失败退回 textarea + execCommand
  function copyPlainText(text, msg) {
    var s = String(text == null ? '' : text);
    if (!s) return;
    function ok() { setStatus(msg || ('已复制：' + s), true); }
    function fallback() {
      var ta = document.createElement('textarea'), done = false;
      ta.value = s; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      try { done = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      if (done) ok(); else setStatus('复制失败，请手动选中文本后按 Ctrl+C', false);
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(s).then(ok, fallback);
      } else fallback();
    } catch (e) { fallback(); }
  }
  function flashCopied(el) {
    if (!el) return;
    el.classList.remove('copied-flash');
    void el.offsetWidth;
    el.classList.add('copied-flash');
    setTimeout(function () { el.classList.remove('copied-flash'); }, 950);
  }
  // 汇总当前图元全部属性为纯文本（基站属性用制表符分隔，可直接粘进表格）
  function propTextBlock(f) {
    if (!f) return '';
    var out = [];
    out.push('名称：' + (f.name || ''));
    var kind = $('propKindText') ? $('propKindText').textContent.trim() : '';
    if (kind) out.push('类型：' + kind);
    if (f.id) out.push('编号：' + f.id);
    var cgi = sectorCgi(f);
    if (cgi) out.push('CGI：' + cgi);
    var coord = $('propCoord') ? $('propCoord').textContent.trim() : '';
    if (coord && coord !== '—') out.push('坐标：' + coord.replace(/\s*\n\s*/g, ' | '));
    var rows = $('propBs') ? $('propBs').querySelectorAll('.prop-bs-row') : [];
    if (rows.length) {
      out.push('基站属性：');
      Array.prototype.forEach.call(rows, function (r) {
        var k = r.querySelector('.prop-bs-key'), v = r.querySelector('.prop-bs-val');
        out.push((k ? k.textContent.trim() : '') + '\t' + (v ? v.textContent.trim() : ''));
      });
    }
    return out.join('\n');
  }

  // ---------- 搜索 / 定位（移动地图工作台风格五模式） ----------
  var FIND_MODES = {
    locate: '定位查找', category: '分类搜索', route: '路径规划', transit: '公交路线', admin: '行政区划', fav: '我的收藏'
  };
  // 解析 "115.85,28.68" 或 "115.85 28.68" 形式的坐标，返回 {lng,lat} 或 null
  function parseCoordInput(s) {
    var m = String(s).trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    var lng = parseFloat(m[1]), lat = parseFloat(m[2]);
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
    return { lng: lng, lat: lat };
  }

  // 把搜索结果渲染到就近浮层（顶部工具栏搜索框）
  function renderTopResults(results, msg) {
    var box = $('topSearchResults'); if (!box) return;
    if (msg) {
      box.innerHTML = '<div class="sr-empty">' + escHtml(msg) + '</div>';
      positionFloat(box, $('topSearchInput'), 360);
      box.classList.remove('hidden'); return;
    }
    if (!results || !results.length) { box.classList.add('hidden'); return; }
    positionFloat(box, $('topSearchInput'), 360);
    box.innerHTML = '';
    results.forEach(function (r) {
      var item = document.createElement('div'); item.className = 'sr-item';
      item.innerHTML = '<div class="sr-name">' + escHtml(r.name) + '</div>' +
        (r.address && r.address !== r.name ? '<div class="sr-addr">' + escHtml(r.address) + '</div>' : '');
      item.addEventListener('click', function () { flyTo(r, true); addFav({ name: r.name, lng: r.lng, lat: r.lat, level: r.level }, false); });
      box.appendChild(item);
    });
    var foot = document.createElement('div'); foot.className = 'sr-foot'; foot.textContent = '共 ' + results.length + ' 个结果 · 点击定位';
    box.appendChild(foot);
    box.classList.remove('hidden');
  }

  async function doSearch() {
    var tsi = $('topSearchInput');
    var kw = tsi ? tsi.value.trim() : '';
    var box = $('topSearchResults');
    if (!kw) { renderTopResults(null, '请输入城市、地点名称或经纬度'); return; }
    // 坐标直达
    var c = parseCoordInput(kw);
    if (c) {
      // 标签用规范化后的坐标（而不是输入原文），便于核对
      flyTo({ lng: c.lng, lat: c.lat, level: 15, name: '坐标点' }, false, { label: '' });
      box.classList.add('hidden'); return;
    }
    // 行政区划模式：真正按名称/代码查询行政区（不走"回车打开面板"）
    if (state.findMode === 'admin') { adminSearchFromTop(kw); return; }
    // 其它模式交给工作台
    if (state.findMode !== 'locate') { openWorkbench(state.findMode); return; }
    renderTopResults(null, '搜索中…');
    var resp;
    try { resp = await window.desktop.searchPlace(kw); }
    catch (e) { renderTopResults(null, '搜索失败：' + (e.message || String(e))); return; }
    if (!resp.ok) { renderTopResults(null, resp.msg); return; }
    if (!state.map) { renderTopResults(null, '地图尚未加载，请先配置密钥'); return; }
    renderTopResults(resp.results);
    flyTo(resp.results[0], true);
  }

  // ---------- 搜索模式菜单 ----------
  // 把浮层定位到对应控件下方（body 层 fixed 定位，避免被工具栏 overflow 裁剪）
  function positionFloat(el, anchor, minW) {
    if (!el || !anchor) return;
    var r = anchor.getBoundingClientRect();
    el.style.top = (r.bottom + 3) + 'px';
    el.style.left = Math.min(r.left, window.innerWidth - minW - 12) + 'px';
    if (el.id === 'topSearchResults') el.style.width = Math.max(r.width, minW) + 'px';
  }
  function bindFindUI() {
    var btn = $('findTypeBtn'), menu = $('findModeMenu');
    if (btn && menu) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        positionFloat(menu, btn, 154);
        menu.classList.toggle('hidden');
        $('topSearchResults').classList.add('hidden');
      });
      menu.querySelectorAll('[data-mode]').forEach(function (it) {
        it.addEventListener('click', function (e) {
          e.stopPropagation();
          var mode = it.getAttribute('data-mode');
          setFindMode(mode);
          menu.classList.add('hidden');
          if (mode === 'fav') openWorkbench('fav');
          else if (mode === 'admin') { openAdminModal(); setStatus('行政区划弹窗：逐级选择洲 / 国家 / 省 / 市 / 区县', true); $('topSearchInput').blur(); }
          else if (mode === 'category' || mode === 'route' || mode === 'transit') openWorkbench(mode);
          else $('topSearchInput').focus();
        });
      });
      document.addEventListener('click', function (e) {
        if (!e.target.closest('.find-mode-wrap')) menu.classList.add('hidden');
        if (!e.target.closest('#tfind')) $('topSearchResults').classList.add('hidden');
      });
    }
    var tsi = $('topSearchInput');
    if (tsi) {
      tsi.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    }
    $('btnTopSearch').addEventListener('click', doSearch);
    $('btnFav').addEventListener('click', function () { openWorkbench('fav'); });
    bindWorkbench();
    loadFavs();
  }
  function setFindMode(mode) {
    state.findMode = mode;
    if ($('findTypeBtn')) $('findTypeBtn').textContent = (FIND_MODES[mode] || '定位查找') + ' ▾';
    if ($('findModeMenu')) $('findModeMenu').querySelectorAll('[data-mode]').forEach(function (it) {
      it.classList.toggle('active', it.getAttribute('data-mode') === mode);
    });
    if ($('topSearchInput')) $('topSearchInput').placeholder = mode === 'locate'
      ? '请输入城市、地点或经纬度'
      : mode === 'admin' ? '输入省 / 市 / 区县名称或行政区划代码，回车查询'
        : (FIND_MODES[mode] || '请输入关键字') + '（回车打开面板）';
  }

  // ---------- 搜索工作台 ----------
  function openWorkbench(which) {
    var p = $('searchWorkbench'); if (!p) return;
    p.classList.remove('hidden');
    p.querySelectorAll('.sw-body').forEach(function (b) { b.classList.toggle('hidden', b.getAttribute('data-sw') !== which); });
    $('swTitle').textContent = FIND_MODES[which] || '搜索';
    $('swResult').classList.add('hidden');
    if (which === 'fav') renderFavList();
  }
  function closeWorkbench() { var p = $('searchWorkbench'); if (p) p.classList.add('hidden'); clearPickMode(); }
  function swShowResult(html) { var r = $('swResult'); r.innerHTML = html; r.classList.remove('hidden'); }

  function bindWorkbench() {
    $('swClose').addEventListener('click', closeWorkbench);
    // 分类搜索
    $('swCatScope').addEventListener('change', function () {
      $('swCatAdmin').classList.toggle('hidden', this.value !== 'admin');
    });
    document.querySelectorAll('.sw-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        $('swCatKw').value = chip.getAttribute('data-cat');
        document.querySelectorAll('.sw-chip').forEach(function (c) { c.classList.remove('on'); });
        chip.classList.add('on');
      });
    });
    $('swCatBtn').addEventListener('click', doCategorySearch);
    // 路径规划 / 公交
    $('swRouteBtn').addEventListener('click', doRoute);
    $('swTransBtn').addEventListener('click', doTransit);
    document.querySelectorAll('.sw-pick').forEach(function (b) {
      b.addEventListener('click', function () {
        var target = b.getAttribute('data-pick');
        if (state.swPickTarget === target) { clearPickMode(); return; }
        document.querySelectorAll('.sw-pick').forEach(function (x) { x.classList.remove('picking'); });
        b.classList.add('picking');
        state.swPickTarget = target;
        setStatus('请在地图上单击选择' + (target.indexOf('dest') >= 0 ? '终点' : '起点'), true);
      });
    });
  }
  function clearPickMode() {
    state.swPickTarget = null;
    document.querySelectorAll('.sw-pick').forEach(function (x) { x.classList.remove('picking'); });
  }
  // 由 onMapClick 调用：拾取起终点坐标
  function handleSwMapPick(lng, lat) {
    if (!state.swPickTarget) return false;
    var val = lng.toFixed(6) + ',' + lat.toFixed(6);
    var map = { orig: 'swRouteOrig', dest: 'swRouteDest', transorig: 'swTransOrig', transdest: 'swTransDest' };
    var id = map[state.swPickTarget];
    if (id && $(id)) $(id).value = val;
    setStatus('已拾取' + (state.swPickTarget.indexOf('dest') >= 0 ? '终点' : '起点') + '：' + val, true);
    clearPickMode();
    return true;
  }

  // 起终点输入：地名先搜索取第一个结果，坐标直接返回
  async function resolveEndpoint(text) {
    text = (text || '').trim();
    var c = parseCoordInput(text);
    if (c) return { ok: true, lng: c.lng, lat: c.lat };
    var resp = await window.desktop.searchPlace(text);
    if (!resp.ok || !resp.results.length) return { ok: false, msg: '无法识别位置：' + text };
    return { ok: true, lng: resp.results[0].lng, lat: resp.results[0].lat, name: resp.results[0].name };
  }

  async function doCategorySearch() {
    var kw = $('swCatKw').value.trim();
    if (!kw) { setStatus('请输入检索关键字', false); return; }
    var scope = $('swCatScope').value;
    var opts = { keyWord: kw };
    if (scope === 'view' && state.map) {
      var b = state.map.getBounds();
      var sw = b.getSouthWest(), ne = b.getNorthEast();
      opts.mapBound = sw.getLng() + ',' + sw.getLat() + ',' + ne.getLng() + ',' + ne.getLat();
      opts.level = state.map.getZoom();
    } else {
      var admin = $('swCatAdmin').value.trim();
      if (admin) opts.specify = admin;
    }
    swShowResult('<div class="sw-res-head"><span>检索中…</span></div>');
    try {
      var resp = await window.desktop.searchCategory(opts);
      if (!resp.ok) { swShowResult('<div class="sw-res-head"><span>' + escHtml(resp.msg) + '</span></div>'); return; }
      renderPoResults('分类搜索：' + kw, resp.results);
      setStatus('分类搜索找到 ' + resp.results.length + ' 个结果', true);
    } catch (e) { swShowResult('<div class="sw-res-head"><span>搜索失败：' + escHtml(e.message) + '</span></div>'); }
  }

  function renderPoResults(title, results) {
    var html = '<div class="sw-res-head"><span>' + escHtml(title) + ' · ' + results.length + ' 个</span><button class="sw-load" id="swLoadAll">全部加载</button></div>';
    results.forEach(function (r, i) {
      html += '<div class="sw-res-item" data-ri="' + i + '"><div class="sri-name">📍 ' + escHtml(r.name) +
        '<button class="sw-load" data-add="' + i + '">加载</button></div>' +
        (r.address ? '<div class="sri-addr">' + escHtml(r.address) + '</div>' : '') + '</div>';
    });
    swShowResult(html);
    $('swLoadAll').addEventListener('click', function () {
      results.forEach(function (r) { addFeature({ kind: 'point', name: r.name, lng: r.lng, lat: r.lat }, { history: false }); });
      zoomAllFeatures();
      setStatus('已加载 ' + results.length + ' 个点到图层', true);
    });
    $('swResult').querySelectorAll('[data-add]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var r = results[Number(b.getAttribute('data-add'))];
        addFeature({ kind: 'point', name: r.name, lng: r.lng, lat: r.lat });
        flyTo(r, false);
      });
    });
    $('swResult').querySelectorAll('[data-ri]').forEach(function (it) {
      it.addEventListener('click', function () { flyTo(results[Number(it.getAttribute('data-ri'))], false); });
    });
  }

  async function doRoute() {
    var o = $('swRouteOrig').value.trim(), d = $('swRouteDest').value.trim();
    if (!o || !d) { setStatus('请填写起点和终点', false); return; }
    swShowResult('<div class="sw-res-head"><span>正在解析起终点…</span></div>');
    var a = await resolveEndpoint(o), b = await resolveEndpoint(d);
    if (!a.ok || !b.ok) { swShowResult('<div class="sw-res-head"><span>' + escHtml(a.msg || b.msg) + '</span></div>'); return; }
    swShowResult('<div class="sw-res-head"><span>正在规划路线…</span></div>');
    try {
      var resp = await window.desktop.searchRoute({ orig: a.lng + ',' + a.lat, dest: b.lng + ',' + b.lat, style: $('swRouteStyle').value });
      if (!resp.ok) { swShowResult('<div class="sw-res-head"><span>' + escHtml(resp.msg) + '</span></div>'); return; }
      var f = addFeature({ kind: 'line', name: '驾车路线 ' + (a.name || o) + ' → ' + (b.name || d), points: resp.points,
        measure: '距离 ' + resp.distance + ' km' });
      swShowResult('<div class="sw-res-head"><span>驾车路线已生成 · 约 ' + escHtml(resp.distance) + ' km</span><button class="sw-load" id="swLoadRoute">已加载到图层</button></div>');
      $('swLoadRoute').addEventListener('click', function () { selectFeature(f.id, true); });
      zoomAllFeatures();
      setStatus('驾车路线已规划：约 ' + resp.distance + ' km，' + resp.points.length + ' 个节点', true);
    } catch (e) { swShowResult('<div class="sw-res-head"><span>规划失败：' + escHtml(e.message) + '</span></div>'); }
  }

  async function doTransit() {
    var o = $('swTransOrig').value.trim(), d = $('swTransDest').value.trim();
    if (!o || !d) { setStatus('请填写起点和终点', false); return; }
    swShowResult('<div class="sw-res-head"><span>正在解析起终点…</span></div>');
    var a = await resolveEndpoint(o), b = await resolveEndpoint(d);
    if (!a.ok || !b.ok) { swShowResult('<div class="sw-res-head"><span>' + escHtml(a.msg || b.msg) + '</span></div>'); return; }
    swShowResult('<div class="sw-res-head"><span>正在查询公交线路…</span></div>');
    try {
      var resp = await window.desktop.searchTransit({ orig: a.lng + ',' + a.lat, dest: b.lng + ',' + b.lat, lineType: $('swTransType').value });
      if (!resp.ok) { swShowResult('<div class="sw-res-head"><span>' + escHtml(resp.msg) + '</span></div>'); return; }
      var html = '<div class="sw-res-head"><span>公交方案 · ' + resp.lines.length + ' 条</span></div>';
      resp.lines.forEach(function (ln, i) {
        html += '<div class="sw-res-item" data-li="' + i + '"><div class="sri-name">🚇 ' + escHtml(ln.name) +
          '<button class="sw-load" data-ladd="' + i + '">加载</button></div><div class="sri-addr">' + ln.points.length + ' 个线路节点</div></div>';
      });
      swShowResult(html);
      $('swResult').querySelectorAll('[data-ladd]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var ln = resp.lines[Number(btn.getAttribute('data-ladd'))];
          if (ln.points.length > 1) { addFeature({ kind: 'line', name: '公交 ' + ln.name, points: ln.points }); zoomAllFeatures(); }
        });
      });
      $('swResult').querySelectorAll('[data-li]').forEach(function (it) {
        it.addEventListener('click', function () {
          var ln = resp.lines[Number(it.getAttribute('data-li'))];
          if (ln.points.length) flyTo(ln.points[0], false);
        });
      });
      setStatus('找到 ' + resp.lines.length + ' 条公交换乘方案', true);
    } catch (e) { swShowResult('<div class="sw-res-head"><span>查询失败：' + escHtml(e.message) + '</span></div>'); }
  }

  // ---------- 本地书签 ----------
  function loadFavs() {
    try { state.favs = JSON.parse(state.config.favorites || '[]'); } catch (e) { state.favs = []; }
    if (!Array.isArray(state.favs)) state.favs = [];
  }
  function saveFavs() {
    state.config.favorites = JSON.stringify(state.favs);
    window.desktop.configWrite(state.config);
  }
  function addFav(p, silent) {
    if (!p || !p.lng || !p.lat) return;
    var dup = state.favs.some(function (f) { return Math.abs(f.lng - p.lng) < 0.0001 && Math.abs(f.lat - p.lat) < 0.0001; });
    if (dup) { if (!silent) setStatus('该位置已在收藏夹中', false); return; }
    state.favs.push({ name: p.name || ('收藏点 ' + (state.favs.length + 1)), lng: p.lng, lat: p.lat, level: p.level || 15 });
    saveFavs();
    if ($('btnFav')) $('btnFav').classList.add('on');
    if (!silent) setStatus('已收藏：' + (p.name || '位置'), true);
    if (!$('searchWorkbench').classList.contains('hidden')) renderFavList();
  }
  function renderFavList() {
    var box = $('swFavList'); if (!box) return;
    if (!state.favs.length) { box.innerHTML = '<div class="sw-fav-empty">暂无收藏。搜索结果或地图拾取后可收藏。</div>'; return; }
    box.innerHTML = '';
    state.favs.forEach(function (f, i) {
      var row = document.createElement('div'); row.className = 'sw-fav-item';
      row.innerHTML = '<span>⭐</span><span class="sf-name">' + escHtml(f.name) + '<br><small style="color:var(--muted)">' +
        f.lng.toFixed(5) + ', ' + f.lat.toFixed(5) + '</small></span><button class="sf-del" title="删除">✕</button>';
      row.querySelector('.sf-name').addEventListener('click', function () { flyTo(f, false); });
      row.querySelector('.sf-del').addEventListener('click', function () { state.favs.splice(i, 1); saveFavs(); renderFavList(); });
      box.appendChild(row);
    });
  }
  // ---------- 定位标记 📍 ----------
  // 定位类操作（经纬度查找 / 搜索结果 / 收藏 / 行政区划）都会在被定位点落一个 📍。
  // 用 DOM 浮层而非地图覆盖物：emoji 由系统字体渲染（彩色、清晰），且不进入要素集合，
  // 不会被图层树列出来、不会被"另存"写进项目文件。
  function syncLocatePin() {
    var el = $('locatePin');
    if (!el || el.classList.contains('hidden')) return;
    var p = state._locPin;
    if (!p || !state.map || !window.T) return;
    var pt;
    try { pt = state.map.lngLatToContainerPoint(new T.LngLat(p.lng, p.lat)); } catch (e) { return; }
    if (!pt) return;
    // 容器内可能滚出视野：仍在跟随，避免闪烁
    el.style.transform = 'translate3d(' + Math.round(pt.x) + 'px,' + Math.round(pt.y) + 'px,0)';
  }
  function showLocatePin(lng, lat, label, opts) {
    if (!isFinite(lng) || !isFinite(lat)) return;
    var el = $('locatePin');
    if (!el) return;
    var txt = $('lpTxt');
    var text = label || (Number(lng).toFixed(6) + ', ' + Number(lat).toFixed(6));
    // 定位打点本身也是一次操作：状态确实变化时才入栈，撤销/重做恢复时不重复入栈。
    var prev = state._locPin, prevText = txt ? String(txt.textContent || '') : '';
    var changed = el.classList.contains('hidden') || !prev ||
      Math.abs(Number(prev.lng) - Number(lng)) > 1e-9 ||
      Math.abs(Number(prev.lat) - Number(lat)) > 1e-9 ||
      prevText !== String(text);
    if (changed && !(opts && opts.history === false)) pushHistory();
    if (txt) { txt.textContent = text; txt.title = '点击复制坐标'; }
    state._locPin = { lng: Number(lng), lat: Number(lat) };
    var img = $('lpPin'); if (img) img.src = pinDataUri(currentPinStyleId());
    el.classList.remove('hidden');
    el.classList.remove('drop');
    el.classList.remove('dragging');
    _pinDrag = null;
    void el.offsetWidth;        // 强制回流，让落点动画每次都重播
    el.classList.add('drop');
    syncLocatePin();
    // centerAndZoom 之后瓦片/视图尺寸可能还没完全落定，补两帧再对一次位
    requestAnimationFrame(syncLocatePin);
    setTimeout(syncLocatePin, 160);
  }
  function hideLocatePin() {
    state._locPin = null;
    var el = $('locatePin');
    if (el) { el.classList.add('hidden'); el.classList.remove('dragging'); }
    if (_pinDrag) stopPinDrag();
  }
  // ---------- 定位点拖动（按住图钉拖到想要的位置） ----------
  // 图钉是 DOM 浮层，用地图的 containerPointToLngLat 反算经纬度，拖动过程实时刷新标签。
  var _pinDrag = null;
  // 拖图钉时若鼠标在窗口外松开，mouseup 收不到，底图拖动会一直处于禁用态。
  // 窗口失焦时补一刀，避免「地图拖不动」因为一次意外松手变成永久状态。
  window.addEventListener('blur', function () { if (_pinDrag) { try { stopPinDrag(); } catch (e) {} } });
  // 从别的窗口切回来看地图时，也顺手对一次拖动状态的账（成本为一次属性判断）
  window.addEventListener('focus', function () { try { applyMapDragLock(); } catch (e) {} });
  function pinCoordText(p) { return Number(p.lng).toFixed(6) + ', ' + Number(p.lat).toFixed(6); }
  function setPinCardText(t) { var b = $('lpTxt'); if (b) b.textContent = t; }
  function pinLngLatFromClient(cx, cy) {
    var mapEl = $('map'); if (!mapEl) return null;
    var r = mapEl.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    // 拖出画布就贴边，别让点跳飞
    var x = Math.max(2, Math.min(r.width - 2, cx - r.left));
    var y = Math.max(2, Math.min(r.height - 2, cy - r.top));
    return pinLngLatFromContainer(x, y);
  }
  function pinLngLatFromContainer(x, y) {
    if (!state.map || !window.T) return null;
    try {
      var ll = state.map.containerPointToLngLat(new T.Point(x, y));
      if (ll) return { lng: ll.getLng(), lat: ll.getLat() };
    } catch (e) {}
    return null;
  }
  function syncPinToInputs(p) {
    if (!p) return;
    var s = pinCoordText(p), lngS = Number(p.lng).toFixed(6), latS = Number(p.lat).toFixed(6);
    var cp = $('coordPanel');
    if (cp && !cp.classList.contains('hidden')) {
      if ($('cpLng')) $('cpLng').value = lngS;
      if ($('cpLat')) $('cpLat').value = latS;
    }
    if ($('locLng')) $('locLng').value = lngS;
    if ($('locLat')) $('locLat').value = latS;
    // 顶部搜索框里本来就是坐标串时，跟着改成新坐标，方便再搜一次
    var si = $('topSearchInput');
    if (si && parseCoordInput(si.value)) si.value = s;
  }
  function stopPinDrag() {
    if (!_pinDrag) return;
    var d = _pinDrag; _pinDrag = null;
    // 图钉上的按下/抬起别被地图当成"点击选图元"（点在钉子上却选中了底下的点要素）
    state._overlayClickAt = Date.now();
    window.removeEventListener('mousemove', onPinDragMove, true);
    window.removeEventListener('mouseup', onPinDragEnd, true);
    var el = $('locatePin'); if (el) el.classList.remove('dragging');
    applyMapDragLock(true);
    if (!d.moved) return;
    var p = state._locPin; if (!p) return;
    setPinCardText(pinCoordText(p));
    syncPinToInputs(p);
    setStatus('定位点已移动到：' + pinCoordText(p), true);
  }
  function onPinDragMove(e) {
    if (!_pinDrag) return;
    if (!_pinDrag.moved) {
      if (Math.abs(e.clientX - _pinDrag.sx) + Math.abs(e.clientY - _pinDrag.sy) < 3) return;
      _pinDrag.moved = true;
    }
    var ll = null;
    if (_pinDrag.hasAnchor) {
      // 按"光标位移"搬动图钉：抓哪儿就从哪儿拖，钉尖不会跳到光标底下
      var mapEl = $('map');
      var r = mapEl ? mapEl.getBoundingClientRect() : null;
      if (r) {
        var x = Math.max(2, Math.min(r.width - 2, _pinDrag.ox + (e.clientX - _pinDrag.sx)));
        var y = Math.max(2, Math.min(r.height - 2, _pinDrag.oy + (e.clientY - _pinDrag.sy)));
        ll = pinLngLatFromContainer(x, y);
      }
    } else {
      ll = pinLngLatFromClient(e.clientX, e.clientY);
    }
    if (!ll) return;
    state._locPin = ll;
    // 坐标面板的「保存为标注点」跟着用拖动后的位置
    if (state.coordPanel && state.coordPanel.lastPoint) state.coordPanel.lastPoint = { lng: ll.lng, lat: ll.lat };
    setPinCardText(pinCoordText(ll));
    syncLocatePin();
    e.preventDefault(); e.stopPropagation();
  }
  function onPinDragEnd(e) {
    if (e) e.stopPropagation();
    stopPinDrag();
  }
  function startPinDrag(e) {
    if (e.button !== 0 || !state._locPin || !state.map) return;
    e.preventDefault(); e.stopPropagation();
    var cp = null;
    try { cp = state.map.lngLatToContainerPoint(new T.LngLat(state._locPin.lng, state._locPin.lat)); } catch (er) { cp = null; }
    _pinDrag = {
      sx: e.clientX, sy: e.clientY, moved: false,
      ox: cp ? cp.x : 0, oy: cp ? cp.y : 0, hasAnchor: !!cp
    };
    var el = $('locatePin');
    if (el) { el.classList.remove('drop'); el.classList.add('dragging'); }
    // 拖动图钉时别让底图跟着平移
    applyMapDragLock(true);
    window.addEventListener('mousemove', onPinDragMove, true);
    window.addEventListener('mouseup', onPinDragEnd, true);
  }
  function bindLocatePin() {
    var el = $('locatePin');
    if (!el) return;
    if (!el._bound) {
      el._bound = true;
      var close = $('lpClose');
      if (close) close.addEventListener('click', function (e) {
        e.stopPropagation(); e.preventDefault(); hideLocatePin();
      });
      var pin = $('lpPin');
      if (pin) {
        pin.addEventListener('mousedown', startPinDrag);
        pin.addEventListener('dragstart', function (e) { e.preventDefault(); });
        pin.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      }
      var txt = $('lpTxt');
      if (txt) txt.addEventListener('click', function (e) {
        e.stopPropagation();
        var p = state._locPin; if (!p) return;
        var s = pinCoordText(p);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(s).then(function () { setStatus('已复制坐标：' + s, true); }, function () {});
        }
      });
      window.addEventListener('resize', syncLocatePin);
    }
    // 地图平移 / 缩放 / 容器尺寸变化时，让 📍 始终贴住地理坐标。
    // bindUI 阶段地图可能还没建（等密钥/网络），所以 initMap 后会再调一次补绑。
    if (state.map && !state.map._pinBound) {
      state.map._pinBound = true;
      ['move', 'moveend', 'zoomend', 'resize', 'dragend'].forEach(function (n) {
        try { state.map.addEventListener(n, syncLocatePin); } catch (e) {}
      });
    }
  }
  function flyTo(r, keepList, opts) {
    if (!state.map || !r) return;
    var lv = Number(r.level || r.z || 12);
    state.map.centerAndZoom(new T.LngLat(r.lng, r.lat), lv);
    if (!keepList) { var sr = $('topSearchResults'); if (sr) sr.classList.add('hidden'); }
    setStatus('已定位：' + (r.name || '坐标点') + ' · 缩放 ' + lv + ' · 图钉可拖动微调', true);
    // 落标记：opts.label 显式指定标签（空串=只显示坐标），opts.noPin 可跳过
    if (!(opts && opts.noPin) && state.map) {
      var lbl = (opts && opts.label !== undefined) ? opts.label
        : (r.name === '坐标点' ? '' : (r.name || ''));
      showLocatePin(r.lng, r.lat, lbl, { history: !(opts && opts.history === false) });
    }
  }
  function openLocate() {
    buildPinPickers();
    if (state.map) {
      var c = state.map.getCenter();
      $('locLng').value = c.getLng().toFixed(6); $('locLat').value = c.getLat().toFixed(6);
    }
    $('locateModal').classList.remove('hidden'); $('locLng').focus();
  }
  function doLocate() {
    var lng = parseFloat($('locLng').value.trim()), lat = parseFloat($('locLat').value.trim());
    var z = parseInt($('locZoom').value, 10) || 14;
    if (!isFinite(lng) || !isFinite(lat)) { setStatus('请输入有效经纬度', false); return; }
    $('locateModal').classList.add('hidden');
    flyTo({ lng: lng, lat: lat, level: Math.max(1, Math.min(18, z)), name: '坐标点' }, false);
  }

  // ---------- 行政边界 ----------
  var ADMIN_PLACES = [
    { name: '北京', lng: 116.407, lat: 39.904, z: 10 }, { name: '天津', lng: 117.200, lat: 39.084, z: 10 },
    { name: '上海', lng: 121.474, lat: 31.230, z: 10 }, { name: '重庆', lng: 106.551, lat: 29.563, z: 10 },
    { name: '河北', lng: 114.502, lat: 38.045, z: 8 }, { name: '山西', lng: 112.549, lat: 37.857, z: 8 },
    { name: '内蒙古', lng: 111.751, lat: 40.842, z: 7 }, { name: '辽宁', lng: 123.431, lat: 41.805, z: 8 },
    { name: '吉林', lng: 125.324, lat: 43.886, z: 8 }, { name: '黑龙江', lng: 126.642, lat: 45.756, z: 8 },
    { name: '江苏', lng: 118.797, lat: 32.060, z: 8 }, { name: '浙江', lng: 120.155, lat: 30.274, z: 8 },
    { name: '安徽', lng: 117.227, lat: 31.820, z: 8 }, { name: '福建', lng: 119.296, lat: 26.074, z: 8 },
    { name: '江西', lng: 115.858, lat: 28.682, z: 8 }, { name: '山东', lng: 117.010, lat: 36.651, z: 8 },
    { name: '河南', lng: 113.625, lat: 34.746, z: 8 }, { name: '湖北', lng: 114.306, lat: 30.585, z: 8 },
    { name: '湖南', lng: 112.938, lat: 28.228, z: 8 }, { name: '广东', lng: 113.264, lat: 23.129, z: 8 },
    { name: '广西', lng: 108.366, lat: 22.817, z: 8 }, { name: '海南', lng: 110.332, lat: 20.023, z: 8 },
    { name: '四川', lng: 104.066, lat: 30.572, z: 8 }, { name: '贵州', lng: 106.630, lat: 26.647, z: 8 },
    { name: '云南', lng: 102.833, lat: 24.880, z: 8 }, { name: '西藏', lng: 91.140, lat: 29.645, z: 7 },
    { name: '陕西', lng: 108.940, lat: 34.341, z: 8 }, { name: '甘肃', lng: 103.834, lat: 36.061, z: 8 },
    { name: '青海', lng: 101.778, lat: 36.617, z: 8 }, { name: '宁夏', lng: 106.278, lat: 38.487, z: 8 },
    { name: '新疆', lng: 87.617, lat: 43.793, z: 7 }, { name: '中国香港', lng: 114.169, lat: 22.319, z: 11 },
    { name: '中国澳门', lng: 113.544, lat: 22.199, z: 12 }, { name: '中国台湾', lng: 121.509, lat: 25.033, z: 8 },
    { name: '南昌', lng: 115.853, lat: 28.686, z: 11 }, { name: '九江', lng: 115.992, lat: 29.712, z: 11 },
    { name: '赣州', lng: 114.935, lat: 25.831, z: 10 }, { name: '武汉', lng: 114.306, lat: 30.585, z: 10 },
    { name: '长沙', lng: 112.939, lat: 28.228, z: 10 }, { name: '广州', lng: 113.264, lat: 23.129, z: 10 },
    { name: '深圳', lng: 114.058, lat: 22.543, z: 11 }, { name: '杭州', lng: 120.155, lat: 30.274, z: 10 },
    { name: '南京', lng: 118.797, lat: 32.060, z: 10 }, { name: '苏州', lng: 120.585, lat: 31.299, z: 11 },
    { name: '成都', lng: 104.066, lat: 30.572, z: 10 }, { name: '西安', lng: 108.940, lat: 34.341, z: 10 },
    { name: '郑州', lng: 113.625, lat: 34.746, z: 10 }, { name: '济南', lng: 117.010, lat: 36.651, z: 10 },
    { name: '青岛', lng: 120.383, lat: 36.067, z: 11 }, { name: '福州', lng: 119.296, lat: 26.074, z: 10 },
    { name: '厦门', lng: 118.089, lat: 24.480, z: 11 }, { name: '昆明', lng: 102.833, lat: 24.880, z: 10 },
    { name: '贵阳', lng: 106.630, lat: 26.647, z: 10 }, { name: '南宁', lng: 108.366, lat: 22.817, z: 10 },
    { name: '海口', lng: 110.332, lat: 20.023, z: 11 }, { name: '兰州', lng: 103.834, lat: 36.061, z: 10 },
    { name: '西宁', lng: 101.778, lat: 36.617, z: 10 }, { name: '银川', lng: 106.278, lat: 38.487, z: 10 },
    { name: '乌鲁木齐', lng: 87.617, lat: 43.793, z: 9 }, { name: '拉萨', lng: 91.140, lat: 29.645, z: 10 },
    { name: '呼和浩特', lng: 111.751, lat: 40.842, z: 10 }, { name: '哈尔滨', lng: 126.642, lat: 45.756, z: 10 },
    { name: '长春', lng: 125.324, lat: 43.886, z: 10 }, { name: '沈阳', lng: 123.431, lat: 41.805, z: 10 },
    { name: '大连', lng: 121.615, lat: 38.914, z: 11 }, { name: '石家庄', lng: 114.502, lat: 38.045, z: 10 },
    { name: '太原', lng: 112.549, lat: 37.857, z: 10 }, { name: '合肥', lng: 117.227, lat: 31.820, z: 10 },
    { name: '东京', lng: 139.692, lat: 35.690, z: 10 }, { name: '首尔', lng: 126.978, lat: 37.566, z: 10 },
    { name: '新加坡', lng: 103.820, lat: 1.352, z: 11 }, { name: '曼谷', lng: 100.502, lat: 13.756, z: 10 },
    { name: '新德里', lng: 77.209, lat: 28.614, z: 9 }, { name: '迪拜', lng: 55.271, lat: 25.205, z: 10 },
    { name: '伦敦', lng: -0.128, lat: 51.507, z: 10 }, { name: '巴黎', lng: 2.353, lat: 48.857, z: 10 },
    { name: '柏林', lng: 13.405, lat: 52.520, z: 10 }, { name: '莫斯科', lng: 37.618, lat: 55.756, z: 9 },
    { name: '纽约', lng: -74.006, lat: 40.713, z: 10 }, { name: '洛杉矶', lng: -118.244, lat: 34.052, z: 10 },
    { name: '旧金山', lng: -122.419, lat: 37.775, z: 11 }, { name: '悉尼', lng: 151.209, lat: -33.869, z: 10 },
    { name: '开罗', lng: 31.236, lat: 30.044, z: 10 }, { name: '圣保罗', lng: -46.633, lat: -23.551, z: 9 }
  ];
  // 行政区划弹窗（移动地图工作台风格：洲→国家→省→市→区县→乡镇 六级级联，逐级展示区域轮廓）
  var ADMIN_ROOT_GB = '156000000'; // 中华人民共和国行政区划代码
  var ADMIN_LEVEL_NAME = { 5: '国家', 4: '省级', 3: '市级', 2: '区/县', 1: '乡镇' };
  // 洲 / 国家两级：天地图行政区划服务仅覆盖中国，洲与国家用内置数据（国家下钻由中国走在线服务）
  var ADMIN_CONTINENTS = ['亚洲', '欧洲', '非洲', '北美洲', '南美洲', '大洋洲'];
  var ADMIN_COUNTRIES = {
    '亚洲': ['中国', '日本', '韩国', '印度', '新加坡', '泰国', '越南', '马来西亚', '印度尼西亚', '菲律宾', '蒙古', '哈萨克斯坦'],
    '欧洲': ['英国', '法国', '德国', '意大利', '西班牙', '俄罗斯', '荷兰', '瑞士', '瑞典', '波兰'],
    '非洲': ['埃及', '南非', '尼日利亚', '肯尼亚', '摩洛哥', '埃塞俄比亚'],
    '北美洲': ['美国', '加拿大', '墨西哥', '古巴'],
    '南美洲': ['巴西', '阿根廷', '智利', '秘鲁', '哥伦比亚'],
    '大洋洲': ['澳大利亚', '新西兰', '斐济']
  };
  var ADMIN_COUNTRY_CENTER = {
    '中国': [104.195, 35.862, 4], '日本': [138.253, 36.204, 6], '韩国': [127.766, 35.907, 7],
    '印度': [78.963, 20.594, 5], '美国': [-98.579, 39.828, 4], '加拿大': [-106.347, 56.130, 4],
    '英国': [-3.436, 55.378, 6], '法国': [2.214, 46.227, 6], '德国': [10.452, 51.166, 6],
    '俄罗斯': [91.738, 61.524, 3], '澳大利亚': [133.775, -25.274, 4], '巴西': [-51.925, -14.235, 4]
  };
  function adminDisplayName(d) {
    var n = d.name || '';
    if (d.gb === '156810000') return '中国香港';
    if (d.gb === '156820000') return '中国澳门';
    if (d.gb === '156710000') return '中国台湾';
    return n;
  }
  function adminStatus(msg, err) {
    var el = $('adminModalStatus'); if (el) { el.textContent = msg || ''; el.classList.toggle('err', !!err); }
    var s = $('adminStatus'); if (s) s.textContent = msg || '';
  }
  function adminZoomForLevel(lv) { return ({ 5: 4, 4: 7, 3: 9, 2: 11, 1: 13 })[Number(lv)] || 9; }
  function adminQuery(opts) {
    if (!window.desktop || !window.desktop.adminQuery) return Promise.resolve({ ok: false, msg: '当前版本不支持行政区划服务' });
    return window.desktop.adminQuery(opts || {});
  }
  // 六级下拉：0 洲 1 国家 2 省 3 市 4 区县 5 乡镇；state.admin.levels 存每级 district 列表
  function adminFillSelect(idx, items, placeholder, selectedGb) {
    var sel = $('adminSel' + idx); if (!sel) return;
    var html = '<option value="">' + escHtml(placeholder) + '</option>';
    items.forEach(function (d, i) {
      html += '<option value="' + i + '"' + (selectedGb && String(d.gb) === String(selectedGb) ? ' selected' : '') + '>' +
        escHtml(adminDisplayName(d)) + '</option>';
    });
    sel.innerHTML = html;
    sel.disabled = !items.length;
    state.admin.levels[idx] = items;
  }
  function adminClearFrom(idx) {
    for (var i = idx; i < 6; i++) {
      var ph = ['选择洲', '选择国家', '选择省 / 直辖市', '选择市 / 地区', '选择区 / 县', '选择乡镇 / 街道'][i];
      adminFillSelect(i, [], ph);
    }
  }
  // ---------- 本地乡镇 / 街道边界 ----------
  // 天地图行政区划服务分级只有 4 省 / 3 市 / 2 区县，区县之下官方不提供数据。
  // 这里用随程序附带的 GeoJSON（data/townships-nanchang.geojson，按区县 parent 归组）补第 6 级。
  var _townIndex = null, _townLoadPromise = null;
  function townshipRings(g) {
    if (!g) return [];
    var out = [];
    if (g.type === 'Polygon') { if (g.coordinates && g.coordinates[0]) out.push(g.coordinates[0]); }
    else if (g.type === 'MultiPolygon') {
      (g.coordinates || []).forEach(function (p) { if (p && p[0]) out.push(p[0]); });
    }
    return out;
  }
  function townshipIndex() {
    if (_townIndex) return Promise.resolve(_townIndex);
    if (_townLoadPromise) return _townLoadPromise;
    _townLoadPromise = (function () {
      var idx = {};
      if (!window.desktop || !window.desktop.townshipRead) return Promise.resolve(null);
      return window.desktop.townshipRead().then(function (r) {
        if (!r || !r.ok) return null;
        var fc = JSON.parse(r.content || r.text || '{}');
        (fc.features || []).forEach(function (f) {
          var pr = f.properties || {}, rings = townshipRings(f.geometry);
          if (!rings.length) return;
          var key = pr.parent || '';
          if (!key) return;
          (idx[key] = idx[key] || []).push({ name: pr.name || '未命名', area: pr.area_km2, rings: rings });
        });
        Object.keys(idx).forEach(function (k) {
          idx[k].sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'zh'); });
        });
        _townIndex = idx;
        return idx;
      }).catch(function (e) { console.warn('[township] 读取失败', e); return null; });
    })();
    return _townLoadPromise;
  }
  // 把选中的乡镇面画到「行政边界」图层（替换上一个边界，与区县选择行为一致）
  function townshipShow(t, parentName) {
    if (!t || !t.rings || !t.rings.length) return;
    var cn = ensureAdminLayer();
    var old = state.features.filter(function (f) { return String(f.layerId) === String(cn.id); });
    // 切换行政区时，若选中态还指向即将移除的旧边界，一并清掉高亮叠层，避免留下孤儿黄线。
    if (old.some(function (f) { return String(f.id) === String(state.layers.selected); })) {
      state.layers.selected = null; state.layers.selectedLayerId = null; state.layers.selectedNode = null;
      state.multiSel = [];
      (state.selOverlays || []).forEach(function (o) { try { if (state.map) state.map.removeOverLay(o); } catch (e) {} });
      state.selOverlays = [];
      if (state.selOverlay) { try { state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    }
    old.forEach(removeOverlays);
    state.features = state.features.filter(function (f) { return String(f.layerId) !== String(cn.id); });
    var color = LAYER_PALETTE[(state.features.length + 2) % LAYER_PALETTE.length];
    var allPts = [];
    t.rings.forEach(function (ring, ri) {
      var pts = ring.map(function (p) { return { lng: p[0], lat: p[1] }; });
      if (pts.length < 3) return;
      allPts = allPts.concat(pts);
      addFeature({
        kind: 'polygon', layerId: cn.id, name: t.name + (t.rings.length > 1 ? ' #' + (ri + 1) : ''),
        points: pts, adminLevel: 8,
        measure: formatArea(window.Geo.polygonArea(pts)),
        style: { color: color, fillColor: color, fillOpacity: 0.22, weight: 2 }
      }, { history: false, silent: true });
    });
    bumpFeatVer(); applyLayerVisibility();
    if (state.canvasMode) scheduleCanvasRender();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
    if (allPts.length && state.map) {
      var lngs = allPts.map(function (p) { return p.lng; }), lats = allPts.map(function (p) { return p.lat; });
      flyTo({
        lng: (Math.min.apply(null, lngs) + Math.max.apply(null, lngs)) / 2,
        lat: (Math.min.apply(null, lats) + Math.max.apply(null, lats)) / 2,
        level: 12, name: t.name
      }, false, { noPin: true });
    }
    setStatus('乡镇边界：' + (parentName ? parentName + ' · ' : '') + t.name +
      (t.area ? '（' + t.area + ' km²）' : ''), true);
    adminStatus('已显示「' + t.name + '」边界' + (t.area ? '，面积约 ' + t.area + ' km²' : '') +
      '；数据来源：随程序附带的本地乡镇边界（OSM 派生）');
  }
  // 选择洲：填国家列表，默认中国；初始化时(default=true)继续默认江西省 / 南昌市
  function adminPickContinent(name, applyDefault) {
    adminClearFrom(1);
    var countries = (ADMIN_COUNTRIES[name] || []).map(function (n) { return { name: n, gb: n }; });
    adminFillSelect(1, countries, '选择国家', name === '亚洲' ? '中国' : '');
    if (name === '亚洲') adminPickCountry('中国', applyDefault === true);
    else { adminStatus('已选择「' + name + '」；天地图行政区服务仅覆盖中国，其它国家可定位不能下钻'); }
  }
  // 选择国家：中国则在线加载省级列表；其它国家仅定位
  // applyDefault=true：初始化时把省默认设为江西省；市只加载列表，不预选（不画边界、不移动地图）
  async function adminPickCountry(name, applyDefault) {
    adminClearFrom(2);
    state.admin.selected = null;
    if (name !== '中国') {
      var c = ADMIN_COUNTRY_CENTER[name];
      if (c && state.map) flyTo({ lng: c[0], lat: c[1], level: c[2], name: name }, false);
      adminStatus('已定位「' + name + '」；天地图行政区划仅支持中国逐级下钻');
      return;
    }
    adminStatus('正在加载中国省级行政区…');
    var seq = ++state.admin.querySeq;
    var resp;
    try { resp = await adminQuery({ keyword: ADMIN_ROOT_GB, childLevel: 1, extensions: false }); }
    catch (e) { adminStatus('加载失败：' + (e.message || e), true); return; }
    if (seq !== state.admin.querySeq) return;
    if (!resp.ok) { adminStatus(resp.msg || '加载失败', true); return; }
    var ds = resp.districts || [], kids = (ds[0] && ds[0].children) || ds;
    adminFillSelect(2, kids, '选择省 / 直辖市');
    adminStatus('中国 · 共 ' + kids.length + ' 个省级行政区，请继续选择省 / 直辖市');
    if (ds[0] && ds[0].center && state.map && !state.admin.everPicked) flyTo({ lng: ds[0].center.lng, lat: ds[0].center.lat, level: 4, name: '中国' }, false, { noPin: true });
    if (applyDefault === true) {
      var jx = -1;
      for (var pi = 0; pi < kids.length; pi++) {
        // 天地图实际返回 9 位代码（江西省 156360000）；保留 12 位写法兼容旧数据。
        if (adminDisplayName(kids[pi]) === '江西省' ||
            String(kids[pi].gb) === '156360000' || String(kids[pi].gb) === '360000000000') { jx = pi; break; }
      }
      if (jx >= 0) {
        var sel2 = $('adminSel2'); if (sel2) sel2.value = String(jx);
        state.admin.selected = kids[jx];
        await adminDefaultCity(kids[jx], seq);
      }
    }
  }
  // 静默加载市列表：保持「选择市 / 地区」占位，不预选、不显示轮廓、不触发定位
  async function adminDefaultCity(prov, seq) {
    var resp;
    try { resp = await adminQuery({ keyword: prov.gb, childLevel: 1, extensions: false }); }
    catch (e) { return; }
    if (seq !== state.admin.querySeq) return; // 用户已改动，放弃默认
    var ds = (resp && resp.ok && resp.districts) || [], kids = (ds[0] && ds[0].children) || ds;
    if (!kids.length) return;
    adminFillSelect(3, kids, '选择市 / 地区'); // 不设置 value，维持原来的占位项
    adminStatus('默认：亚洲 - 中国 - 江西省；请选择市 / 地区，再选择区 / 县显示轮廓。');
  }
  // 选择省/市/区县：加载其下级列表 + 把该级轮廓显示为矢量面（MobileMap「展示对应区域缩略图」）
  async function adminPickLevel(idx, d) {
    adminClearFrom(idx + 1);
    state.admin.selected = d;
    state.admin.everPicked = true;
    var seq = ++state.admin.querySeq;
    var nm = adminDisplayName(d);
    adminStatus('已选择「' + nm + '」，正在显示该区域轮廓…');
    // 1) 立即加载并显示该行政区轮廓（核心：选南昌市就出现南昌市边界）
    await adminShowBoundary(d, seq);
    if (seq !== state.admin.querySeq) return;
    // 2) 下级列表
    var childLevel = idx >= 5 ? 0 : 1;
    var resp = null, qerr = '';
    try { resp = await adminQuery({ keyword: d.gb, childLevel: childLevel, extensions: false }); }
    catch (e) { qerr = '下级加载失败：' + (e.message || e); }
    if (seq !== state.admin.querySeq) return;
    var ds = (resp && resp.ok && resp.districts) || [], kids = (ds[0] && ds[0].children) || [];
    // 天地图行政区划服务分级只有 4 省 / 3 市 / 2 区县，区县之下（乡镇 / 街道）官方不提供数据。
    // 区县级统一走本地乡镇边界：不论天地图查询成功与否，先看本地数据有没有该区县。
    if (idx === 4) {
      var tIdx = await townshipIndex();
      if (seq !== state.admin.querySeq) return;
      var list = (tIdx && tIdx[nm]) || [];
      if (list.length) {
        adminFillSelect(5, list.map(function (t) { return { name: t.name, gb: '', _town: t }; }),
          '选择乡镇 / 街道（本地数据 ' + list.length + ' 个）');
        adminStatus('「' + nm + '」· 天地图无乡镇数据，已启用本地乡镇边界：' + list.length +
          ' 个，选择后即在地图显示该乡镇轮廓');
        return;
      }
      if (!resp || !resp.ok) { adminStatus(qerr || (resp && resp.msg) || '下级加载失败', true); return; }
      adminFillSelect(5, [], '乡镇 / 街道（无本地数据）');
      adminStatus('「' + nm + '」是区县级：天地图官方行政区划只到区县，没有乡镇 / 街道边界；' +
        '本地乡镇数据也未覆盖该区县，可把自备的乡镇边界文件用「导入」挂成图层');
      return;
    }
    if (!resp || !resp.ok) { adminStatus(qerr || (resp && resp.msg) || '下级加载失败', true); return; }
    if (idx < 5) {
      var ph = ['选择洲', '选择国家', '选择省 / 直辖市', '选择市 / 地区', '选择区 / 县', '选择乡镇 / 街道'][idx + 1];
      adminFillSelect(idx + 1, kids, ph);
    }
    adminStatus('「' + nm + '」' + (kids.length ? ' · 下级 ' + kids.length + ' 个，可继续选择' : ' · 无下级数据') +
      '；轮廓已显示在地图（Shift+A 显示名称）');
  }
  // 加载行政区轮廓为矢量面图层，并缩放定位。每次选择替换上一个边界要素，避免层层叠加。
  async function adminShowBoundary(d, seq) {
    if (!d || !d.gb) { adminStatus('该级无行政区划代码，无法加载轮廓', true); return; }
    adminStatus('正在获取「' + adminDisplayName(d) + '」轮廓…');
    var resp;
    try { resp = await adminQuery({ keyword: d.gb, childLevel: 0, extensions: true }); }
    catch (e) { adminStatus('轮廓获取失败：' + (e.message || e), true); return; }
    if (seq != null && seq !== state.admin.querySeq) return;
    if (!resp.ok) { adminStatus(resp.msg || '轮廓获取失败', true); return; }
    var dd = (resp.districts || [])[0], rings = dd && dd.rings;
    var cn = ensureAdminLayer();
    // 先移除上一个边界要素（同图层内）
    var old = state.features.filter(function (f) { return String(f.layerId) === String(cn.id); });
    // 切换行政区时，若选中态还指向即将移除的旧边界，一并清掉高亮叠层，避免留下孤儿黄线。
    if (old.some(function (f) { return String(f.id) === String(state.layers.selected); })) {
      state.layers.selected = null; state.layers.selectedLayerId = null; state.layers.selectedNode = null;
      state.multiSel = [];
      (state.selOverlays || []).forEach(function (o) { try { if (state.map) state.map.removeOverLay(o); } catch (e) {} });
      state.selOverlays = [];
      if (state.selOverlay) { try { state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    }
    old.forEach(function (f) { removeOverlays(f); });
    state.features = state.features.filter(function (f) { return String(f.layerId) !== String(cn.id); });
    if (!rings || !rings.length) {
      bumpFeatVer(); refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
      if (d.center && state.map) flyTo({ lng: d.center.lng, lat: d.center.lat, level: adminZoomForLevel(d.level), name: adminDisplayName(d) }, false, { noPin: true });
      return; // 国家级无轮廓，仅定位
    }
    var color = LAYER_PALETTE[(state.features.length + 2) % LAYER_PALETTE.length];
    rings.forEach(function (ring, ri) {
      var pts = ring.map(function (p) { return { lng: p[0], lat: p[1] }; });
      addFeature({
        kind: 'polygon', layerId: cn.id, name: adminDisplayName(d) + (rings.length > 1 ? ' #' + (ri + 1) : ''),
        points: pts, adminGb: d.gb, adminLevel: d.level,
        measure: formatArea(window.Geo.polygonArea(pts)),
        style: { color: color, fillColor: color, fillOpacity: 0.22, weight: 2 }
      }, { history: false, silent: true });
    });
    bumpFeatVer(); applyLayerVisibility();
    if (state.canvasMode) scheduleCanvasRender();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
    var cc = (dd.center || d.center);
    if (cc && state.map) flyTo({ lng: cc.lng, lat: cc.lat, level: adminZoomForLevel(d.level), name: adminDisplayName(d) }, false, { noPin: true });
    setStatus('行政区域：' + adminDisplayName(d) + '（' + rings.length + ' 个轮廓）', true);
  }
  async function adminLoadBoundary(d) { return adminShowBoundary(d); }
  function adminClearBoundary() {
    var id = state.admin.boundaryLayerId;
    if (!id || !findLayerNode(id)) { adminStatus('暂无行政边界图层'); return; }
    var before = state.features.length;
    var victims = state.features.filter(function (f) { return String(f.layerId) === String(id); });
    if (victims.some(function (f) { return String(f.id) === String(state.layers.selected); })) {
      state.layers.selected = null;
      if (state.selOverlay) { try { state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    }
    victims.forEach(removeOverlays);
    state.features = state.features.filter(function (f) { return String(f.layerId) !== String(id); });
    bumpFeatVer();
    redrawAll();
    if (state.canvasMode) scheduleCanvasRender();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
    setStatus('已清除行政边界轮廓', true);
    adminStatus('已清除行政边界轮廓（' + (before - state.features.length) + ' 个面要素）');
  }
  // 打开 / 关闭弹窗
  function openAdminModal() {
    var m = $('adminModal'); if (!m) return;
    var card = m.querySelector('.modal-card'); if (card) { card.style.transform = ''; card.classList.remove('drag-no-anim'); }
    m.classList.remove('hidden');
    adminResetModal();
  }
  function closeAdminModal() { var m = $('adminModal'); if (m) m.classList.add('hidden'); }
  function adminResetModal() {
    state.admin.querySeq++;
    state.admin.everPicked = false;
    state.admin.selected = null;
    adminFillSelect(0, ADMIN_CONTINENTS.map(function (n) { return { name: n, gb: n }; }), '选择洲', '亚洲');
    adminClearFrom(1);
    adminPickContinent('亚洲', true); // 默认亚洲-中国-江西省-南昌市
    adminStatus('默认：亚洲 - 中国 - 江西省。逐级选择即在地图显示对应行政区轮廓。');
  }
  function bindAdminUI() {
    ['adminModalX', 'adminModalClose'].forEach(function (id) {
      var b = $(id); if (b) b.addEventListener('click', closeAdminModal);
    });
    var m = $('adminModal');
    if (m) m.addEventListener('click', function (e) { if (e.target === m) closeAdminModal(); });
    // 标题栏拖动弹窗
    var card = m && m.querySelector('.modal-card'), head = m && m.querySelector('.am-head');
    if (card && head) {
      var dragging = false, startX = 0, startY = 0, baseX = 0, baseY = 0;
      head.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || e.target.closest('.am-x')) return; // 关闭按钮不触发拖动
        dragging = true; startX = e.clientX; startY = e.clientY;
        var tr = getComputedStyle(card).transform;
        baseX = 0; baseY = 0;
        if (tr && tr !== 'none') {
          try { var mt = new DOMMatrixReadOnly(tr); baseX = mt.m41; baseY = mt.m42; }
          catch (e2) { var mm = /matrix\([^,]+,[^,]+,[^,]+,[^,]+,\s*(-?[\d.]+),\s*(-?[\d.]+)\)/.exec(tr); if (mm) { baseX = parseFloat(mm[1]); baseY = parseFloat(mm[2]); } }
        }
        card.classList.add('drag-no-anim'); head.classList.add('dragging');
        e.preventDefault();
      });
      document.addEventListener('mousemove', function (e) {
        if (!dragging) return;
        card.style.transform = 'translate(' + (baseX + e.clientX - startX) + 'px,' + (baseY + e.clientY - startY) + 'px)';
      });
      document.addEventListener('mouseup', function () {
        if (!dragging) return;
        dragging = false; head.classList.remove('dragging');
      });
    }
    var handlers = [
      function () { adminPickContinent($('adminSel0').value); },
      function () { adminPickCountry($('adminSel1').value); },
      function () { var i = $('adminSel2').value; if (i !== '') adminPickLevel(2, state.admin.levels[2][Number(i)]); },
      function () { var i = $('adminSel3').value; if (i !== '') adminPickLevel(3, state.admin.levels[3][Number(i)]); },
      function () { var i = $('adminSel4').value; if (i !== '') adminPickLevel(4, state.admin.levels[4][Number(i)]); },
      function () {
        var i = $('adminSel5').value; if (i === '') return;
        var d = state.admin.levels[5][Number(i)];
        if (d && d._town) {
          var pn = state.admin.selected ? adminDisplayName(state.admin.selected) : '';
          townshipShow(d._town, pn);
        } else adminPickLevel(5, d);
      }
    ];
    handlers.forEach(function (fn, idx) {
      var sel = $('adminSel' + idx); if (sel) sel.addEventListener('change', fn);
    });
    // 右侧快捷区
    var rh = $('rightAdmin');
    if (rh) {
      var head = rh.querySelector('.ra-head'); if (head) head.addEventListener('click', openAdminModal);
      $$('#rightAdmin .ra-items button').forEach(function (b) {
        b.addEventListener('click', function () {
          var n = b.getAttribute('data-admin');
          // 行政边界是系统叠加层，不进图层管理，所以这里给一个明确的清除入口
          if (n === '清除') { adminClearBoundary(); closeAdminModal(); return; }
          openAdminModal();
          if (n === '中国') adminPickCountry('中国', true);
          else adminStatus('天地图行政区划覆盖中国；全球定位请用「定位查找」输入地名或经纬度');
        });
      });
    }
  }
  // 顶部搜索模式「行政区划」：打开弹窗（按名称简易匹配到省级）
  async function adminSearchFromTop(kw) {
    openAdminModal();
    state.admin.querySeq++; // 作废弹窗初始化时的默认省/市异步加载，避免覆盖搜索结果
    adminStatus('正在查询「' + kw + '」…');
    var resp;
    try { resp = await adminQuery({ keyword: kw, childLevel: 1, extensions: false }); }
    catch (e) { adminStatus('查询失败：' + (e.message || e), true); return; }
    if (!resp.ok) { adminStatus(resp.msg || '查询失败', true); return; }
    var ds = resp.districts || [];
    if (!ds.length) { adminStatus('未找到「' + kw + '」，可试试完整名称（如 南昌市）', true); return; }
    var d = ds[0];
    if (d.level === 4) { // 省级：直接定位到省下拉
      var sel = $('adminSel2'), items = state.admin.levels[2] || [];
      for (var i = 0; i < items.length; i++) if (String(items[i].gb) === String(d.gb)) { sel.value = String(i); break; }
      adminPickLevel(2, d);
    } else {
      state.admin.selected = d;
      if (d.center && state.map) flyTo({ lng: d.center.lng, lat: d.center.lat, level: adminZoomForLevel(d.level), name: adminDisplayName(d) }, false);
      adminStatus('找到「' + adminDisplayName(d) + '」；请在弹窗中逐级选择以显示其轮廓');
    }
  }
  function adminGoRoot() { openAdminModal(); adminResetModal(); }

  // ---------- 数据分析 ----------
  function renderAnalysis() {
    var sum = $('analysisSummary'), bars = $('analysisBars'); if (!sum || !bars) return;
    var groups = featureGroups();
    var totalLen = 0, totalArea = 0;
    state.features.forEach(function (f) {
      if ((f.kind === 'line' || f.kind === 'arrow') && f.points) totalLen += window.Geo.pathLength(f.points);
      if ((f.kind === 'polygon' || f.kind === 'rect' || f.kind === 'circle') && f.points) totalArea += window.Geo.polygonArea(f.points);
    });
    sum.innerHTML =
      '<div class="analysis-card"><span>要素总数</span><b>' + state.features.length + '</b></div>' +
      '<div class="analysis-card"><span>点 / 线 / 面</span><b>' + groups.marker.length + ' / ' + groups.line.length + ' / ' + groups.polygon.length + '</b></div>' +
      '<div class="analysis-card"><span>总长度</span><b>' + formatLength(totalLen) + '</b></div>' +
      '<div class="analysis-card"><span>总面积</span><b>' + formatArea(totalArea) + '</b></div>';
    var max = Math.max(1, groups.marker.length, groups.line.length, groups.polygon.length);
    bars.innerHTML = [['点 / 标注', groups.marker.length], ['线 / 箭头', groups.line.length], ['面 / 圆 / 矩形', groups.polygon.length]].map(function (x) {
      return '<div class="analysis-bar"><label><span>' + x[0] + '</span><span>' + x[1] + '</span></label><div class="bar-track"><div class="bar-fill" style="width:' + (x[1] / max * 100) + '%"></div></div></div>';
    }).join('');
  }
  function analysisExtent() {
    var pts = [];
    state.features.forEach(function (f) {
      if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') pts.push({ lng: f.lng, lat: f.lat });
      else if (f.points) pts = pts.concat(f.points);
    });
    return pts;
  }
  function analysisCenter() {
    var pts = analysisExtent(); if (!pts.length) { setStatus('暂无可计算要素', false); return; }
    var lng = 0, lat = 0;
    pts.forEach(function (p) { lng += p.lng; lat += p.lat; });
    lng /= pts.length; lat /= pts.length;
    addFeature({ kind: 'point', name: '中心点 ' + (++state.seq), lng: lng, lat: lat });
    flyTo({ lng: lng, lat: lat, level: 14, name: '中心点' }, false);
    setStatus('已计算并标注中心点：' + lng.toFixed(6) + ', ' + lat.toFixed(6), true);
  }

  // ---------- 坐标格式 / 单位 / 状态栏 ----------
  function displayCoord(lng, lat) {
    if (state.crs === 'GCJ-02') return window.Geo.wgs84ToGcj02(lng, lat);
    if (state.crs === 'BD-09') {
      var g = window.Geo.wgs84ToGcj02(lng, lat);
      return window.Geo.gcj02ToBd09(g[0], g[1]);
    }
    return [lng, lat];
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function formatOne(v, isLat, fmt) {
    var dir = isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W');
    v = Math.abs(v);
    if (fmt === 'dms') {
      var d = Math.floor(v), mf = (v - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
      return d + '°' + pad2(m) + '′' + s.toFixed(2) + '″' + dir;
    }
    if (fmt === 'dm') {
      var d2 = Math.floor(v), m2 = (v - d2) * 60;
      return d2 + '°' + m2.toFixed(3) + '′' + dir;
    }
    return v.toFixed(6) + '°' + dir;
  }
  function formatLatLngPair(lng, lat) {
    var c = displayCoord(lng, lat);
    return formatOne(c[1], true, state.coordFormat) + ', ' + formatOne(c[0], false, state.coordFormat);
  }
  function applyCoordFormatLabels() {
    var f = FMT_LIST.find(function (x) { return x.id === state.coordFormat; }) || FMT_LIST[0];
    $('stFmt').textContent = f.name + ' ▾';
  }
  function cycleCoordFormat() {
    var i = FMT_LIST.findIndex(function (x) { return x.id === state.coordFormat; });
    setCoordFormat(FMT_LIST[(i + 1) % FMT_LIST.length].id);
  }
  function setCoordFormat(fmt) {
    state.coordFormat = fmt; state.config.coordFormat = fmt;
    applyCoordFormatLabels(); window.desktop.configWrite(state.config);
    if (state.lastMouseLngLat) updateStatusCoord(state.lastMouseLngLat);
    renderProperty(); hint('坐标格式切换为：' + (FMT_LIST.find(function (x) { return x.id === fmt; }) || {}).name);
  }
  function cycleCrs() {
    var i = CRS_LIST.indexOf(state.crs);
    state.crs = CRS_LIST[(i + 1) % CRS_LIST.length];
    state.config.crs = state.crs; window.desktop.configWrite(state.config);
    $('stCrs').textContent = ({ CGCS2000: 'WGS 84 / CGCS2000', 'GCJ-02': 'GCJ-02', 'BD-09': 'BD-09' })[state.crs] + ' ▾';
    if (state.lastMouseLngLat) updateStatusCoord(state.lastMouseLngLat);
    renderProperty(); setStatus('坐标系切换为 ' + state.crs, true);
  }
  function formatLength(m) {
    var u = state.config.lengthUnit || 'auto';
    if (u === 'm') return m.toFixed(1) + ' m';
    if (u === 'km') return (m / 1000).toFixed(3) + ' km';
    return window.Geo.fmtDist(m);
  }
  function formatArea(m2) {
    var u = state.config.areaUnit || 'auto';
    if (u === 'm2') return m2.toFixed(0) + ' m²';
    if (u === 'km2') return (m2 / 1e6).toFixed(4) + ' km²';
    if (u === 'ha') return (m2 / 10000).toFixed(3) + ' ha';
    if (u === 'mu') return (m2 / 666.6667).toFixed(3) + ' 亩';
    return window.Geo.fmtArea(m2);
  }
  function applyUnitLabel() {
    var lm = { auto: 'auto', m: 'm', km: 'km' }, am = { auto: 'auto', m2: 'm²', km2: 'km²', ha: 'ha', mu: '亩' };
    $('stUnit').textContent = lm[state.config.lengthUnit || 'auto'] + ' / ' + am[state.config.areaUnit || 'auto'];
    $('stCrs').textContent = ({ CGCS2000: 'WGS 84 / CGCS2000', 'GCJ-02': 'GCJ-02', 'BD-09': 'BD-09' })[state.crs] + ' ▾';
  }
  function applyStatusVisibility() {
    $('statusbar').classList.toggle('hidden', state.config.statusVisible === false);
    Object.keys(state.config.statusItems).forEach(function (k) {
      $$( '[data-status="' + k + '"]', $('statusbar')).forEach(function (el) { el.style.display = state.config.statusItems[k] ? '' : 'none'; });
    });
    $$('#statusChecks input[data-status-item]').forEach(function (c) { c.checked = !!state.config.statusItems[c.getAttribute('data-status-item')]; });
  }
  function bindMapMouse() {
    if (!state.map || state._mouseBound) return;
    state._mouseBound = true;
    var lastCoordAt = 0;
    state.map.addEventListener('mousemove', function (e) {
      if (!e.lnglat) return;
      state.lastMouseLngLat = { lng: e.lnglat.getLng(), lat: e.lnglat.getLat() };
      var now = Date.now();
      if (now - lastCoordAt >= 80) { updateStatusCoord(state.lastMouseLngLat); lastCoordAt = now; }
      // 测距/测面进行中：橡皮筋跟着光标走
      if (measureActive()) scheduleRubber(state.lastMouseLngLat);
      // 线 / 面标注进行中：草稿末段同样跟随光标，实时显示正在画的线
      else if (drawDraftActive()) scheduleDrawRubber(state.lastMouseLngLat);
    });
    ['zoomend', 'moveend'].forEach(function (evt) {
      try {
        state.map.addEventListener(evt, function () {
          updateScaleSel(); if (state.gridOn) redrawGrid(); updateScaleBar();
          // 图层属性里设了「显示范围」的图层，缩放后要重新判定是否可见
          refreshScaleVisibility();
          if (!state.canvasMode && state.layers.textCluster !== false && state.features.length) { applyTextCluster(); redrawAll(); }
          rescaleSectors();
          syncSelectionOverlay();
          // 扇区视觉中心随缩放变化，采样连线的线头要重新贴一次
          refreshSampleLinkGeometry();
          repositionTip();   // 测量读数跟着线尾重新投影
        });
      } catch (e) {}
    });
    // 拖动过程中也让读数跟着线尾走（线本身是地理覆盖物，会自动跟随）
    try { state.map.addEventListener('move', repositionTip); } catch (e) {}
    state.map.addEventListener('dblclick', function () {
      if (state.tool === 'polySelect') { finishPolySelect(); return; }
      if (state.drawing && MULTI_DRAW_TOOLS[state.tool]) finishDraw();
    });
    // 框选（拖矩形）需要在地图容器上自己听鼠标事件
    initBoxSelect();
  }
  function wgs84ToWebMercator(lng, lat) {
    var R = 6378137;
    return [R * lng * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
  }
  function updateStatusCoord(ll) {
    $('stCoord').textContent = formatLatLngPair(ll.lng, ll.lat) + ' [' + state.crs + ']';
    var m = wgs84ToWebMercator(ll.lng, ll.lat);
    var pe = $('stProj');
    if (pe) pe.textContent = '(' + Math.round(m[0]).toLocaleString('en-US') + ', ' + Math.round(m[1]).toLocaleString('en-US') + ')';
  }
  function updateScaleBar() {
    var el = $('scaleBar'); if (!el || !state.map || !state.map.getZoom) return;
    var z = state.map.getZoom();
    // Web Mercator 在纬度 28° 附近的米/像素，按 2 的 (18-z) 次方估算
    var metersPerPx = 156543.03392 * Math.cos(28.68 * Math.PI / 180) / Math.pow(2, z);
    var targetPx = 105;
    var raw = metersPerPx * targetPx;
    var pow = Math.pow(10, Math.floor(Math.log10(raw)));
    var nice = [1, 2, 5, 10].reduce(function (best, n) { return Math.abs(n * pow - raw) < Math.abs(best - raw) ? n * pow : best; }, pow);
    var label = nice >= 1000 ? (nice / 1000) + ' 公里' : Math.round(nice) + ' 米';
    $('scaleBarLabel').textContent = label;
  }
  var SCALE_LEVELS = [
    { z: 18, label: '1:2,000' }, { z: 17, label: '1:5,000' }, { z: 16, label: '1:10,000' },
    { z: 15, label: '1:20,000' }, { z: 14, label: '1:40,000' }, { z: 13, label: '1:80,000' },
    { z: 12, label: '1:150,000' }, { z: 11, label: '1:300,000' }, { z: 10, label: '1:600,000' },
    { z: 9, label: '1:1,200,000' }, { z: 8, label: '1:2,400,000' }, { z: 7, label: '1:5,000,000' },
    { z: 6, label: '1:10,000,000' }, { z: 5, label: '1:20,000,000' }
  ];
  function initScaleSel() {
    var sel = $('scaleSel'); if (sel.options.length) return;
    SCALE_LEVELS.forEach(function (s) { var o = document.createElement('option'); o.value = s.z; o.textContent = s.label; sel.appendChild(o); });
  }
  function updateScaleSel() {
    if (!state.map || !state.map.getZoom) return;
    var z = Math.round(state.map.getZoom()), best = SCALE_LEVELS[0];
    SCALE_LEVELS.forEach(function (s) { if (Math.abs(s.z - z) < Math.abs(best.z - z)) best = s; });
    $('scaleSel').value = best.z;
  }

  // ---------- 经纬网 / 指北针 ----------
  function updateMapDecor() {
    var dec = $('mapDecor');
    dec.classList.toggle('hidden', !state.gridOn && !state.northOn);
    dec.querySelector('.compass').classList.toggle('hidden', !state.northOn);
    $('gridBadge').classList.toggle('hidden', !state.gridOn);
  }
  function toggleCoordGrid() {
    state.gridOn = !state.gridOn; state.config.coordGrid = state.gridOn; window.desktop.configWrite(state.config);
    updateMapDecor();
    if (state.gridOn) redrawGrid(); else clearGrid();
    setStatus('经纬网已' + (state.gridOn ? '显示' : '隐藏'), true);
  }
  function toggleNorthArrow() {
    state.northOn = !state.northOn; state.config.northArrow = state.northOn; window.desktop.configWrite(state.config);
    updateMapDecor(); setStatus('指北针已' + (state.northOn ? '显示' : '隐藏'), true);
  }
  function clearGrid() {
    if (!state.map) return;
    state.gridOverlays.forEach(function (o) { try { state.map.removeOverLay(o); } catch (e) {} });
    state.gridOverlays = [];
  }
  function redrawGrid() {
    if (!state.map || !state.gridOn) return;
    clearGrid();
    var b = state.map.getBounds(); if (!b) return;
    var sw = b.getSouthWest(), ne = b.getNorthEast();
    var span = Math.max(ne.getLng() - sw.getLng(), ne.getLat() - sw.getLat());
    var step = span > 80 ? 10 : span > 30 ? 5 : span > 10 ? 1 : span > 3 ? 0.5 : span > 1 ? 0.1 : span > 0.3 ? 0.05 : span > 0.08 ? 0.01 : 0.005;
    var style = { color: '#8a94a3', weight: 1, opacity: 0.35 };
    var lng = Math.ceil(sw.getLng() / step) * step, guard = 0;
    while (lng <= ne.getLng() && guard++ < 40) {
      state.gridOverlays.push(new T.Polyline([new T.LngLat(lng, sw.getLat()), new T.LngLat(lng, ne.getLat())], style)); lng += step;
    }
    var lat = Math.ceil(sw.getLat() / step) * step; guard = 0;
    while (lat <= ne.getLat() && guard++ < 40) {
      state.gridOverlays.push(new T.Polyline([new T.LngLat(sw.getLng(), lat), new T.LngLat(ne.getLng(), lat)], style)); lat += step;
    }
    state.gridOverlays.forEach(function (o) { state.map.addOverLay(o); });
  }

  // ---------- 设置 ----------
  // 设置页显示「当前实际生效的密钥」：用户自己填的、随程序分发的、还是示例模板。
  // 只显示脱敏值（前 4 位 + 后 4 位），完整密钥不回到渲染进程。
  function refreshTkState() {
    var el = $('tkState'); if (!el) return;
    el.className = 'tk-state';
    el.textContent = '读取中…';
    if (!window.desktop || !window.desktop.keyInfo) { el.textContent = ''; return; }
    window.desktop.keyInfo().then(function (r) {
      if (!r || !r.ok) { el.className = 'tk-state'; el.textContent = '当前无可用密钥'; return; }
      var src = r.source === 'user' ? '自己填写' : (r.source === 'app' ? '随程序分发' : '示例模板');
      el.className = 'tk-state' + (r.source === 'user' ? ' user' : '');
      el.textContent = '当前生效：' + (r.masked || '') + ' · ' + src;
    }).catch(function () { el.textContent = ''; });
  }
  // 用输入框里的密钥真连一次天地图：底图瓦片 + 行政区划接口分别反馈
  function testTk() {
    var key = $('tkInput').value.trim();
    var w = $('tkWarn'), btn = $('btnTestTk');
    if (!key) { w.className = 'warn'; w.textContent = '请先填入要测试的 Key'; return; }
    if (!window.desktop || !window.desktop.testKey) {
      w.className = 'warn'; w.textContent = '当前版本不支持密钥测试'; return;
    }
    btn.disabled = true; btn.textContent = '测试中…';
    w.className = 'warn'; w.textContent = '正在用该 Key 连接天地图…';
    var done = function (r) {
      btn.disabled = false; btn.textContent = '测试';
      if (!r) { w.className = 'warn'; w.textContent = '测试失败：没有拿到返回结果'; return; }
      w.className = 'warn' + (r.ok ? ' ok' : '');
      w.textContent = (r.tile ? '✓' : '✗') + ' 底图瓦片　' + (r.api ? '✓' : '✗') + ' 服务接口　' + (r.msg || '');
    };
    window.desktop.testKey(key).then(done).catch(function (e) {
      done({ ok: false, tile: false, api: false, msg: '测试请求失败：' + ((e && e.message) || e) });
    });
  }
  function openSettings(tab) {
    var c = state.config;
    $('tkInput').value = isPlaceholderKeyLocal(state.tk) ? '' : state.tk;
    var ak = c.amap || {};
    if ($('amapKeyInput')) $('amapKeyInput').value = ak.key || '';
    if ($('amapSecInput')) $('amapSecInput').value = ak.securityJsCode || '';
    $('tkWarn').className = 'warn';
    $('tkWarn').textContent = '';
    refreshTkState();
    $('setTheme').value = c.theme || 'dark';
    $('setCoordFmt').value = c.coordFormat || 'deg';
    $('setLenUnit').value = c.lengthUnit || 'auto';
    $('setAreaUnit').value = c.areaUnit || 'auto';
    $('setWorkDir').value = c.workDir || '由软件自动管理（本机用户配置目录）';
    $('setElevDatum').value = c.elevDatum || 'CGCS2000';
    $('setPointColor').value = c.style.color || '#1a73e8';
    $('setFillColor').value = c.style.fillColor || '#1a73e8';
    $('setFillOpacity').value = Math.round((c.style.fillOpacity != null ? c.style.fillOpacity : 0.18) * 100);
    $('setLineWeight').value = c.style.weight || 3;
    $('setFontColor').value = normalizeTextColor(c.style.fontColor) || '#ffffff';
    $('setFontSize').value = c.style.fontSize || 13;
    $('setProxy').value = c.proxy || '';
    $('setOffline').checked = !!c.offline;
    applyStatusVisibility();
    switchSettingsTab(tab || 'general');
    $('settingsModal').classList.remove('hidden');
  }
  function switchSettingsTab(tab) {
    $$('.mtab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-stab') === tab); });
    $$('.modal-pane[data-spane]').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-spane') !== tab); });
  }
  async function saveSettings(closeAfter) {
    var rawKey = $('tkInput').value.trim();
    var key = isPlaceholderKeyLocal(rawKey) ? '' : rawKey;
    var c = state.config, oldTk = state.tk;
    // 留空不再阻断其它设置保存：已有有效密钥时保留，没有则明确提示在线功能不可用。
    var nextTk = key || (isPlaceholderKeyLocal(oldTk) ? '' : oldTk);
    c.tk = nextTk; state.tk = nextTk;
    if (!c.sources) c.sources = {};
    if (!c.sources.tianditu) c.sources.tianditu = {};
    c.sources.tianditu.key = PLACEHOLDER;
    // 高德 Key / 安全密钥：留占位符状态等价于未配置，不写入明文占位串
    var rawAmapKey = ($('amapKeyInput') && $('amapKeyInput').value.trim()) || '';
    var rawAmapSec = ($('amapSecInput') && $('amapSecInput').value.trim()) || '';
    var amapKey = (rawAmapKey.indexOf('占位符') >= 0 || rawAmapKey.length < 8) ? '' : rawAmapKey;
    var oldAmap = c.amap || {}, oldAmapKey = oldAmap.key || '', oldAmapSec = oldAmap.securityJsCode || '';
    var nextAmapKey = amapKey || oldAmapKey;
    var nextAmapSec = (rawAmapSec.length >= 8 ? rawAmapSec : '') || oldAmapSec;
    c.amap = { key: nextAmapKey, securityJsCode: nextAmapSec };
    c.theme = $('setTheme').value;
    c.themeChosen = true;
    c.coordFormat = $('setCoordFmt').value;
    c.lengthUnit = $('setLenUnit').value;
    c.areaUnit = $('setAreaUnit').value;
    c.elevDatum = $('setElevDatum').value;
    c.proxy = $('setProxy').value.trim();
    c.offline = $('setOffline').checked;
    c.style = {
      color: $('setPointColor').value, fillColor: $('setFillColor').value,
      fillOpacity: Number($('setFillOpacity').value) / 100, weight: Number($('setLineWeight').value),
      fontColor: $('setFontColor').value, fontSize: Number($('setFontSize').value)
    };
    $$('#statusChecks input[data-status-item]').forEach(function (i) { c.statusItems[i.getAttribute('data-status-item')] = i.checked; });
    state.coordFormat = c.coordFormat;
    await window.desktop.configWrite(c);
    applyTheme(); applyCoordFormatLabels(); applyStatusVisibility(); applyUnitLabel(); renderProperty();
    if (oldTk !== nextTk) {
      if (nextTk) {
        $('placeholder').classList.add('hidden');
        // 用户手动填了新 Key，重试次数重新计算，否则之前失败过的会直接判死刑
        _tdtTry = 0;
        // 当前是高德图源时，改天地图 Key 不该打断高德底图
        if (isAMapSource(state.source)) { /* 高德底图不受天地图 Key 影响 */ }
        else if (state.map) applySource(state.source); else loadTMap(nextTk);
      } else {
        $('placeholder').classList.remove('hidden');
        setStatus('设置已保存，但未配置有效天地图密钥，底图与在线服务不可用', false);
      }
    }
    // 高德密钥变更：若当前是高德图源，密钥已生效，重载底图让它用新 Key
    if (isAMapSource(state.source) && (oldAmapKey !== nextAmapKey || oldAmapSec !== nextAmapSec)) {
      _amapTry = 0;
      if (nextAmapKey) {
        $('placeholder').classList.add('hidden');
        if (_amapScriptLoaded) switchEngine(state.source); else loadAMap();
      } else {
        $('placeholder').classList.remove('hidden');
        setStatus('设置已保存，但未配置有效高德密钥，高德底图不可用', false);
      }
    }
    $('tkWarn').className = 'warn' + (nextTk ? '' : ' ok'); $('tkWarn').textContent = nextTk ? '' : '设置已保存；未配置有效密钥，底图与在线行政区划/搜索暂不可用。';
    refreshTkState();
    if (closeAfter) $('settingsModal').classList.add('hidden');
    if (nextTk || oldTk === nextTk) setStatus('设置已保存' + (oldTk !== nextTk ? '，天地图密钥已更新并重新加载底图' : ''), true);
  }
  function applyTheme() {
    document.body.classList.toggle('theme-dark', state.config.theme !== 'light');
  }

  // ---------- 文件导入 / 导出 ----------
  function stripFeature(f) {
    var o = cloneFeature(f);
    delete o.isMeasure; return o;
  }
  // 项目内容构造 / 恢复抽成纯函数：便于验证图层结构确实随项目文件持久化
  function buildProjectPayload() {
    var view = state.map ? { lng: state.map.getCenter().getLng(), lat: state.map.getCenter().getLat(), zoom: state.map.getZoom() } : START_VIEW;
    var L = state.layers;
    // 系统叠加层（行政边界）只是临时查看态：不写进项目文件，避免重开工程后留下幽灵图层
    var sysIds = {};
    L.customNodes.forEach(function (c) { if (isSysLayer(c)) sysIds[String(c.id)] = 1; });
    var userCreatedAtive = sysIds[String(L.activeLayerId)] ? null : L.activeLayerId;
    if (userCreatedAtive == null) {
      var firstUser = L.customNodes.filter(function (c) { return !isSysLayer(c) && c.type === 'layer'; })[0];
      userCreatedAtive = firstUser ? firstUser.id : null;
    }
    var layerData = {
      customNodes: L.customNodes.filter(function (c) { return !isSysLayer(c); })
        .map(function (c) { return Object.assign({}, c, { style: Object.assign({}, c.style || {}) }); }),
      activeLayerId: userCreatedAtive, groups: Object.assign({}, L.groups),
      vectorVisible: L.vectorVisible, rasterVisible: L.rasterVisible, baseVisible: L.baseVisible,
      baseGroup: L.baseGroup, subImage: L.subImage, subLabels: L.subLabels,
      vectorRoot: L.vectorRoot, rasterRoot: L.rasterRoot, rasterMigrated: L.rasterMigrated !== false,
      textCluster: L.textCluster, sectorClamp: L.sectorClamp,
      sectorSize: L.sectorSize || 'normal',
      sectorStack: L.sectorStack !== false,
      bandHidden: Object.assign({}, L.bandHidden || {}),
      rootOrder: L.rootOrder.slice(),
      bsRootId: L.bsRootId, bsMigrated: L.bsMigrated !== false,
      viewClipMask: L.viewClipMask ? { points: L.viewClipMask.points.map(function (p) { return { lng: p.lng, lat: p.lat }; }), name: L.viewClipMask.name } : null,
      searchOpts: Object.assign({}, L.searchOpts), pinned: L.pinned, floating: L.floating
    };
    return {
      app: 'GeoMapperDesktop', version: 3, source: state.source, view: view,
      features: state.features.filter(function (f) { return !sysIds[String(f.layerId)]; }).map(stripFeature),
      layers: layerData
    };
  }
  function applyProjectPayload(obj) {
    resetHistoryBaseline();
    detachClipMaskOverlay(state.layers.viewClipMask);
    if (state.canvasMode) disableCanvasMode();
    else state.features.forEach(removeOverlays);
    state.features = obj.features.map(function (f) {
      var o = cloneFeature(f); o.id = 'f' + (++state.fidSeq); return o;
    });
    bumpFeatVer();
    // 载入要素超过阈值时同样启用 Canvas 渲染；
    // 成片的面要素（网格 / 分级着色）即便没到总阈值也先切 Canvas，
    // 与导入路径保持一致，否则上千个原生面会把地图拖到卡顿。
    var polyN = 0;
    for (var pi = 0; pi < state.features.length; pi++) {
      if (state.features[pi] && state.features[pi].kind === 'polygon') polyN++;
    }
    if ((state.features.length > state.BIG_DATA_THRESHOLD || polyN >= 800) && !state.canvasMode) enableCanvasMode();
    state.layers.selected = null; state.layers.selectedNode = null; state.layers.selectedLayerId = null;
    state.multiSel = []; state.shiftDown = false; state.swPickTarget = null;
    (state.selOverlays || []).forEach(function (o) { try { if (state.map) state.map.removeOverLay(o); } catch (e) {} });
    state.selOverlays = [];
    if (state.selOverlay) { try { if (state.map) state.map.removeOverLay(state.selOverlay); } catch (e) {} state.selOverlay = null; }
    // 恢复图层结构（v3 项目文件）；旧项目无 layers 时保留默认图层
    var LD = obj.layers;
    if (LD) {
      if (Array.isArray(LD.customNodes)) state.layers.customNodes = LD.customNodes.map(function (c) { return Object.assign({}, c); });
      ['activeLayerId', 'groups', 'vectorVisible', 'rasterVisible', 'baseVisible', 'baseGroup',
        'subImage', 'subLabels', 'vectorRoot', 'rasterRoot', 'rasterMigrated', 'textCluster', 'sectorClamp', 'sectorSize',
        'sectorStack', 'bandHidden', 'rootOrder', 'bsRootId', 'bsMigrated', 'searchOpts', 'pinned', 'floating']
        .forEach(function (k) { if (LD[k] !== undefined) state.layers[k] = LD[k]; });
    }
    if (LD && LD.viewClipMask) {
      var vm = LD.viewClipMask;
      state.layers.viewClipMask = { points: (vm.points || []).map(function (p) { return { lng: p.lng, lat: p.lat }; }), name: vm.name || '视图裁剪', overlay: null };
    } else state.layers.viewClipMask = null;
    ensureDefaultLayer(); syncLayerPanelUI();
    attachClipMaskOverlay(state.layers.viewClipMask);
    state.features.forEach(function (f) { if (!findLayerNode(f.layerId)) f.layerId = state.layers.activeLayerId; });
    if (obj.source) { state.config.defaultSource = obj.source; window.desktop.configWrite(state.config); applySource(obj.source); }
    if (obj.view) {
      // 底图还没加载完时 map 为 null，此前这一句直接被跳过，重开工程会停在上次视角
      if (state.map) flyTo({ lng: obj.view.lng, lat: obj.view.lat, level: obj.view.zoom, name: '项目视图' }, false, { noPin: true });
      else state._pendingView = { lng: obj.view.lng, lat: obj.view.lat, level: obj.view.zoom, name: '项目视图' };
    }
    // 打开旧项目时统一频段配色（历史项目里各图层可能按不同顺序分配了颜色）
    autoIndoorSectorScale();
    unifyBandColors(true);
    redrawAll(); refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); applyLayerVisibility(); renderBandLegend();
    // 保存工程时如果图层是取消勾选的（总表导入默认不勾选），重开后会一个图元都看不到，
    // 用户容易以为「图层没加载」。这里自动勾选回来，并在状态栏说明，不让人再手动翻图层树。
    var visibleNow = 0;
    for (var vi = 0; vi < state.features.length; vi++) { if (featureVisible(state.features[vi])) { visibleNow++; break; } }
    if (state.features.length && !visibleNow) {
      var shown = 0;
      state.layers.vectorVisible = true;
      state.layers.customNodes.forEach(function (c) {
        if (c.type !== 'layer' || isSysLayer(c)) return;
        if (c.visible === false && layerFeaturesDeep(c.id).length) { c.visible = true; shown++; }
      });
      state.features.forEach(function (f) { if (f.visible === false) { f.visible = true; shown++; } });
      applyLayerVisibility(); renderLayerTree();
      state._projectNotice = '项目已打开：' + state.features.length + ' 个要素（原为隐藏状态，已自动勾选 ' + shown + ' 项显示）';
      setStatus(state._projectNotice, true);
      return true;
    }
    state._projectNotice = '项目已打开：' + state.features.length + ' 个要素';
    setStatus(state._projectNotice, true);
    // 项目里的基站可能上万条，空闲时先建好 CGI 索引，首次点选栅格不卡
    setTimeout(function () { try { cgiSectorMap(); } catch (e) {} }, 900);
    return true;
  }
  // ---------- 项目 / 图层文件：另存为 + 双击打开 ----------
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function projectStamp() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
  }
  function safeFileName(s) { return String(s == null ? '' : s).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || '未命名'; }
  function baseNameOf(p) {
    var s = String(p || '').replace(/\\/g, '/');
    s = s.slice(s.lastIndexOf('/') + 1);
    return s.replace(/\.[^.]+$/, '');
  }
  function extOf(p) {
    var s = String(p || ''), i = s.lastIndexOf('.');
    return i < 0 ? '' : s.slice(i).toLowerCase();
  }
  async function saveProjectAs() {
    // 先弹路径对话框（不序列化十几万图元），避免同步序列化卡住主线程、让弹框迟迟不出
    var r = await window.desktop.filePickSave({
      defaultName: '基站项目_' + projectStamp() + '.gmproj',
      filters: [{ name: 'MobileMap 项目', extensions: ['gmproj', 'json'] }, { name: '所有文件', extensions: ['*'] }]
    });
    if (!r || !r.ok) return;
    setStatus('正在保存项目…', true);
    // 让状态文字先绘制一帧，再做重序列化（紧凑 JSON，省磁盘也更快）
    await new Promise(function (res) { setTimeout(res, 20); });
    var text = JSON.stringify(buildProjectPayload());
    var w = await window.desktop.fileWritePath({ filePath: r.filePath, content: text });
    if (w && w.ok) {
      state._projectPath = r.filePath;
      setStatus('已另存为：' + r.filePath + '（此后 Ctrl+S 直接覆盖，双击该文件可打开）', true);
    } else setStatus((w && w.msg) || '另存为失败', false);
  }
  async function saveProject() {
    if (state._projectPath) {
      var text = JSON.stringify(buildProjectPayload());
      var w = await window.desktop.fileWritePath({ filePath: state._projectPath, content: text });
      if (w && w.ok) { setStatus('项目已保存：' + state._projectPath, true); return; }
    }
    await saveProjectAs();
  }
  async function openProject() {
    var r = await window.desktop.fileOpen(); if (!r || !r.ok) return;
    if (r.tooLarge) r = await readLargePath(r.filePath);
    if (!r || !r.ok) { setStatus('打开失败：' + ((r && r.msg) || '未知错误'), false); return; }
    await openPath(r.filePath, r);
  }
  // 单图层导出：连同子分组一起打包，双击后作为新图层加进来
  function layerSubtreeIds(rootId) {
    var seen = {}, out = [String(rootId)], grew = true;
    seen[String(rootId)] = 1;
    while (grew) {
      grew = false;
      state.layers.customNodes.forEach(function (n) {
        var id = String(n.id), pid = n.parentId == null ? '' : String(n.parentId);
        if (!seen[id] && seen[pid]) { seen[id] = 1; out.push(id); grew = true; }
      });
    }
    return out;
  }
  async function saveLayerAs(cn) {
    if (!cn) { setStatus('请先选择图层', false); return; }
    var ids = layerSubtreeIds(cn.id);
    var nodes = state.layers.customNodes.filter(function (n) { return ids.indexOf(String(n.id)) >= 0; })
      .map(function (n) { return Object.assign({}, n, { style: Object.assign({}, n.style || {}) }); });
    var feats = state.features.filter(function (f) { return ids.indexOf(String(f.layerId)) >= 0; });
    // 空图层同样可另存，保留图层结构（下次打开就是清理后的样子）
    var payload = {
      app: 'GeoMapperDesktop', version: 3, type: 'layer', name: cn.name,
      view: state.map ? { lng: state.map.getCenter().getLng(), lat: state.map.getCenter().getLat(), zoom: state.map.getZoom() } : START_VIEW,
      nodes: nodes, features: feats.map(stripFeature)
    };
    var r = await window.desktop.filePickSave({
      defaultName: safeFileName(cn.name) + '_' + feats.length + '个图元.gmlyr',
      filters: [{ name: 'MobileMap 图层', extensions: ['gmlyr', 'json'] }, { name: '所有文件', extensions: ['*'] }]
    });
    if (!r || !r.ok) return;
    setStatus('正在保存图层…', true);
    await new Promise(function (res) { setTimeout(res, 20); });
    var w = await window.desktop.fileWritePath({ filePath: r.filePath, content: JSON.stringify(payload) });
    if (w && w.ok) {
      setStatus('图层已另存：' + w.filePath + '（' + feats.length + ' 个图元，双击该文件即可加载）', true);
    } else setStatus((w && w.msg) || '图层另存失败', false);
  }
  // 同名图层自动加序号，避免加载后满屏“新建图层”
  function uniqueNodeName(base) {
    var names = {};
    state.layers.customNodes.forEach(function (n) { names[n.name] = 1; });
    if (!names[base]) return base;
    for (var i = 2; i < 999; i++) if (!names[base + ' (' + i + ')']) return base + ' (' + i + ')';
    return base + ' (' + Date.now() + ')';
  }
  function loadLayerPayload(obj, fileName) {
    var nodes = (obj.nodes || []).filter(function (n) { return n && n.id != null; });
    if (!nodes.length) { setStatus('图层文件缺少图层结构，无法加载', false); return false; }
    // 双击打开（含继续叠加）的图层文件都作为历史基线，不能撤销掉刚加载的图层
    resetHistoryBaseline();
    var wasEmpty = state.features.length === 0;
    var idMap = {}, made = [];
    nodes.forEach(function (n, i) {
      var nid = 'c' + (++state.fidSeq);
      idMap[String(n.id)] = nid;
      made.push({
        id: nid, type: n.type === 'group' ? 'group' : 'layer',
        name: i === 0 ? uniqueNodeName(n.name || '导入图层') : (n.name || '导入图层'),
        visible: n.visible !== false, open: n.open !== false, parentId: null,
        opacity: n.opacity == null ? 100 : n.opacity, style: Object.assign({}, n.style || {}),
        colorBy: n.colorBy || 'single', showText: !!n.showText, labelField: n.labelField || 'name',
        expr: n.expr || '', fontColor: normalizeTextColor(n.fontColor) || '#ffffff', fontSize: n.fontSize || 12,
        // 图层属性三页签的扩展字段：随图层文件一起带过来
        label: Object.assign(defaultLayerLabel(), n.label || {}, {
          flags: Object.assign({}, defaultLayerLabel().flags, (n.label && n.label.flags) || {})
        }),
        scaleMode: n.scaleMode === 'fixed' ? 'fixed' : 'auto',
        minScale: Number(n.minScale) || 0, maxScale: Number(n.maxScale) || 0,
        encoding: n.encoding || 'UTF-8',
        renderMode: n.renderMode === 'symbol' ? 'symbol' : 'feature',
        blendMode: n.blendMode || 'normal',
        symbol: n.symbol ? Object.assign({}, n.symbol) : null,
        lastModified: n.lastModified || Date.now(),
        filter: n.filter || '', createdAt: Date.now(), _op: n.parentId == null ? null : String(n.parentId)
      });
    });
    made.forEach(function (n) {
      var op = n._op; delete n._op;
      n.parentId = op && idMap[op] ? idMap[op] : null;
      state.layers.customNodes.push(n);
    });
    // 冷启动打开单个图层文件时，清掉软件自建、没有任何图元也没有子节点的空图层
    if (wasEmpty) {
      var imported = {};
      made.forEach(function (n) { imported[String(n.id)] = 1; });
      var usedIds = {};
      state.features.forEach(function (f) { usedIds[String(f.layerId)] = 1; });
      var hasChildOf = {};
      state.layers.customNodes.forEach(function (n) { if (n.parentId != null) hasChildOf[String(n.parentId)] = 1; });
      state.layers.customNodes = state.layers.customNodes.filter(function (n) {
        var id = String(n.id);
        if (imported[id] || usedIds[id] || hasChildOf[id]) return true;
        return false;
      });
    }
    var rootId = idMap[String(nodes[0].id)];
    if (rootId) { state.layers.activeLayerId = rootId; state.layers.selectedLayerId = rootId; }
    var list = (obj.features || []).map(function (f) {
      var o = cloneFeature(f);
      o.id = 'f' + (++state.fidSeq);
      o.layerId = idMap[String(f.layerId)] || rootId;
      return o;
    });
    state.features = state.features.concat(list);
    bumpFeatVer();
    redrawAll(); refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); applyLayerVisibility(); renderBandLegend();
    setStatus('已加载图层「' + (obj.name || baseNameOf(fileName)) + '」：' + list.length + ' 个图元（可继续叠加其他文件）', true);
    return true;
  }
  // 大文件（几百 MB 的项目）分块读取：每块 4MB，解码时保留 UTF-8 跨块状态
  async function readLargePath(p) {
    if (!window.desktop || !window.desktop.fileStreamOpen) return { ok: false, msg: '当前版本不支持大文件读取' };
    var s = await window.desktop.fileStreamOpen(p);
    if (!s || !s.ok) return s || { ok: false, msg: '打开失败' };
    var parts = [], dec = new TextDecoder('utf-8');
    try {
      for (var k = 0; k < s.total + 2; k++) {
        var c = await window.desktop.fileStreamRead(s.token);
        if (!c || !c.ok) return { ok: false, msg: ((c && c.msg) || '分块读取失败') };
        if (c.bytes && c.bytes.byteLength) parts.push(dec.decode(c.bytes, { stream: true }));
        if (k % 12 === 0) setStatus('正在读取 ' + Math.round((c.progress || 0) * 100) + '%：' + baseNameOf(p), true);
        if (c.done) break;
      }
      parts.push(dec.decode());
      var content = parts.join('');
      parts = null;
      return { ok: true, filePath: p, content: content };
    } catch (e) {
      try { await window.desktop.fileStreamAbort(); } catch (e2) {}
      return { ok: false, msg: '读取失败：' + (e.message || e) };
    }
  }
  // 双击 / 启动参数统一入口：按内容与扩展名分派
  async function openPath(p, preloaded) {
    if (!p) return;
    var r = preloaded || await window.desktop.fileReadPath(p);
    if (r && r.tooLarge && window.desktop.fileStreamOpen) r = await readLargePath(p);
    if (!r || !r.ok) { setStatus('打开失败：' + ((r && r.msg) || p), false); return; }
    if (r.isTable && Array.isArray(r.rows)) {
      openBSWizard();
      state.bsWizard.fileName = p;
      $('bsFileName').textContent = p;
      $('bsText').value = '';
      parseBSMatrix(r.rows, r.sheet || 'Sheet1');
      setStatus('已读取基站表：' + baseNameOf(p) + '，请确认列映射后导入', true);
      return;
    }
    var text = r.content || '', obj = null;
    try { obj = JSON.parse(text); } catch (e) {}
    var ext = extOf(p);
    if (obj && obj.app === 'GeoMapperDesktop') {
      if (obj.type === 'layer') { loadLayerPayload(obj, p); return; }
      if (Array.isArray(obj.features)) {
        applyProjectPayload(obj);
        state._projectPath = p;
        // 不要覆盖加载函数写的提示：那里可能包含「已自动勾选」「要素为空」等用户必须看到的信息
        var notice = state._projectNotice || ('已打开项目：' + p);
        state._projectNotice = null;
        // 底图还没就绪时明确告知，避免「打开了但地图空白」被当成文件没加载
        if (!state.map && !isPlaceholderKeyLocal(state.tk)) notice += '（底图尚未就绪，恢复后自动显示）';
        setStatus(notice, true);
        return;
      }
    }
    if (ext === '.csv' || ext === '.txt') {
      // 统一模板的基站表：双击即进基站向导并自动识别，不走通用地理数据导入
      if (text.trim()) {
        var bsTable = window.TableKit.parseTable(text);
        if (window.TableKit.isUnifiedTemplate(bsTable.headers)) {
          openBSWizard();
          state.bsWizard.fileName = p;
          $('bsFileName').textContent = p;
          $('bsText').value = '';
          applyBSTable(bsTable, baseNameOf(p));
          setStatus('已按统一模板识别基站表：' + baseNameOf(p) + '，点「导入到图层」完成', true);
          return;
        }
      }
    }
    if (ext === '.geojson' || ext === '.json' || ext === '.kml' || ext === '.csv' || ext === '.txt') {
      openImportModal('导入地理数据');
      $('importText').value = text;
      setStatus('已读取文件，请确认导入', true);
      return;
    }
    setStatus('无法识别的文件：' + p, false);
  }
  var _openFileBusy = false, _openFilePending = false;
  async function pullOpenFiles() {
    if (!window.desktop || !window.desktop.takeOpenFiles) return;
    if (_openFileBusy) { _openFilePending = true; return; }
    _openFileBusy = true;
    try {
      do {
        _openFilePending = false;
        var list = (await window.desktop.takeOpenFiles()) || [];
        for (var i = 0; i < list.length; i++) {
          // 队列取走即清空：这里必须逐条兜底，否则一个文件抛错就静默什么都不加载
          try {
            await openPath(list[i]);
          } catch (err) {
            var msg = '打开失败：' + ((err && err.message) || err) + '（' + baseNameOf(list[i]) + '）';
            setStatus(msg, false);
            console.error('[openPath]', list[i], err);
          }
        }
      } while (_openFilePending);
    } finally { _openFileBusy = false; }
  }
  async function registerAssoc() {
    if (!window.desktop || !window.desktop.assocSet) return;
    var r = await window.desktop.assocSet();
    if (!r || !r.ok) { setStatus('注册失败：' + ((r && r.msg) || '未知错误'), false); return; }
    if (r.method === 'silent') {
      setStatus('已注册：双击 .gmproj / .gmlyr 文件由本软件打开（移动程序目录后需重新注册）', true);
    } else {
      var opened = r.opened !== false;
      setStatus((opened ? '已生成注册表文件并在系统中打开，请在弹窗中点「是」完成关联：' : '已生成注册表文件（未能自动打开），请手动双击导入：') + (r.file || ''), true);
      showInfo('注册双击打开', '<p>' + (opened ? '请在打开的弹窗中点击「是」完成关联。' : '系统未能自动打开注册表文件，请手动双击下面的文件并点「是」。') + '</p>' +
        '<p><code>' + escHtml(r.file || '') + '</code></p>' +
        '<p class="hint">只写入当前用户（HKCU），不需要管理员权限；软件目录移动后需重新注册。</p>');
    }
  }
  async function unregisterAssoc() {
    if (!window.desktop || !window.desktop.assocClear) return;
    var r = await window.desktop.assocClear();
    if (!r || !r.ok) { setStatus('取消失败：' + ((r && r.msg) || '未知错误'), false); return; }
    if (r.method === 'silent') setStatus('已取消 .gmproj / .gmlyr 的双击关联', true);
    else setStatus('已生成删除关联的注册表文件并在系统中打开，请点「是」确认：' + (r.file || ''), true);
  }
  async function exportMapImage() {
    var r = await window.desktop.exportMapImage();
    if (!r || !r.ok) setStatus((r && r.msg) || '导出图片失败', false);
    else setStatus('图片已导出：' + (r.filePath || '本地文件'), true);
  }
  async function doExport(format) {
    var exportFeatures = state.features.filter(function (f) { return !isSysLayer(findLayerNode(f.layerId)); });
    if (!exportFeatures.length) { setStatus('没有可导出的要素', false); return; }
    var fc = exportFeatures.map(featureToGeoJSON), content, name, msg;
    if (format === 'kml') { content = window.Formats.toKML(fc); name = 'MobileMap.kml'; msg = 'KML'; }
    else if (format === 'csv') { content = window.Formats.toCSV(fc); name = 'MobileMap.csv'; msg = 'CSV'; }
    else { content = window.Formats.toGeoJSON(fc); name = 'MobileMap.geojson'; msg = 'GeoJSON'; }
    var r = await window.desktop.fileSave({ content: content, defaultName: name });
    if (r && r.ok) setStatus('已导出 ' + msg + '（CRS84 / WGS-84）', true);
  }
  function featureToGeoJSON(f) {
    var g;
    if (f.kind === 'point' || f.kind === 'text' || f.kind === 'label') g = { type: 'Point', coordinates: [f.lng, f.lat] };
    else if (f.kind === 'line' || f.kind === 'arrow') g = { type: 'LineString', coordinates: f.points.map(function (p) { return [p.lng, p.lat]; }) };
    else {
      var ring = f.points.concat([f.points[0]]).map(function (p) { return [p.lng, p.lat]; });
      g = { type: 'Polygon', coordinates: [ring] };
    }
    var props = { name: f.name, text: f.text || '', measure: f.measure || '' };
    // 保留导入的全部字段与基站元数据（导出不丢失属性）
    if (f.attrs) Object.keys(f.attrs).forEach(function (k) {
      // 下划线开头的是内部字段（如采样明细），不写进导出属性
      if (String(k).charAt(0) === '_') return;
      if (!(k in props)) props[k] = f.attrs[k];
    });
    if (f.bs) props.bs = f.bs;
    if (f.group) props.layer = f.group;
    return { type: 'Feature', properties: props, geometry: g };
  }
  function openImportModal(title) {
    var h = $('importModal').querySelector('h2');
    if (h) h.textContent = title || '导入经纬度 / 矢量数据';
    $('importModal').classList.remove('hidden');
  }
  async function pickFile() {
    // 导入弹窗里可能要选 .geojson 等地理数据文件，默认筛选放到「所有文件」以免列表里看不到
    var r = await window.desktop.fileOpen({ allFilesFirst: true });
    if (r && r.ok) $('importText').value = r.content || '';
  }
  async function doImport() {
    var text = $('importText').value.trim(); if (!text) { setStatus('请先粘贴数据', false); return; }
    var items;
    try { items = window.Formats.parse(text); }
    catch (err) { setStatus('解析失败：' + err.message, false); return; }
    var added = applyImportItems(items);
    if (added) { $('importModal').classList.add('hidden'); $('importText').value = ''; }
  }
  // 把解析好的 items 落到地图：新建图层、切 Canvas、批量加图元、统一刷新、缩放定位。
  // opt.layerName 指定图层名，opt.doneMsg 覆盖完成提示（栅格导入走这里）。
  function applyImportItems(items, opt) {
    opt = opt || {};
    if (!items || !items.length) { setStatus('未识别到有效要素', false); return 0; }
    // 先看规模：成片的网格数据要单独建图层并切 Canvas 渲染，否则上千个面会拖慢地图
    var polyN = 0;
    items.forEach(function (it) {
      if (it.kind === 'polygon' && it.points && it.points.length > 2) polyN++;
    });
    pushHistory();
    var targetLayerId = null;
    if (polyN >= 100) {
      // 栅格导入挂到「我的栅格图层」；其它批量导入仍挂矢量根
      var toRaster = opt.parentId === RASTER_PARENT;
      if (toRaster) state.layers.rasterVisible = true;
      else state.layers.vectorVisible = true;
      var usedNames = {};
      state.layers.customNodes.forEach(function (c) { usedNames[c.name] = true; });
      var baseName = opt.layerName || '栅格网格图层', layerName = baseName, seq = 2;
      while (usedNames[layerName]) { layerName = baseName + ' ' + seq++; }
      var newCn = newLayerNode('layer', layerName, toRaster ? RASTER_PARENT : null, { history: false });
      newCn.visible = true; newCn.open = true;
      if (toRaster) newCn.rasterLayer = true;
      state.layers.activeLayerId = newCn.id;
      targetLayerId = newCn.id;
    }
    if (polyN >= 800 && !state.canvasMode) enableCanvasMode();
    var added = 0, minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
    items.forEach(function (it) {
      // 属性与逐要素样式一并落到图元上：网格/分级着色数据导入后才能保留原配色与字段
      var base = { name: it.name };
      if (targetLayerId) base.layerId = targetLayerId;
      if (it.props) base.attrs = Object.assign({}, it.props);
      if (it.style) base.style = Object.assign({}, it.style);
      if (it.kind === 'marker' && isFinite(it.lng) && isFinite(it.lat)) {
        addFeature(Object.assign({ kind: 'point', lng: it.lng, lat: it.lat }, base), { history: false, silent: true, select: false });
        minLng = Math.min(minLng, it.lng); maxLng = Math.max(maxLng, it.lng);
        minLat = Math.min(minLat, it.lat); maxLat = Math.max(maxLat, it.lat);
        added++;
      } else if (it.kind === 'line' && it.points && it.points.length > 1) {
        addFeature(Object.assign({ kind: 'line', points: it.points, measure: formatLength(window.Geo.pathLength(it.points)) }, base), { history: false, silent: true, select: false });
        it.points.forEach(function (p) {
          minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
          minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
        });
        added++;
      } else if (it.kind === 'polygon' && it.points && it.points.length > 2) {
        addFeature(Object.assign({ kind: 'polygon', points: it.points, measure: formatArea(window.Geo.polygonArea(it.points)) }, base), { history: false, silent: true, select: false });
        it.points.forEach(function (p) {
          minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
          minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
        });
        added++;
      }
    });
    // 批量导入后统一刷新一次：上千个格子逐条全量刷新会把界面卡住
    if (added) {
      applyLayerVisibility();
      if (state.canvasMode) scheduleCanvasRender();
      refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis(); renderBandLegend();
      // 网格数据导入后自动缩放到数据范围，省得自己找
      if (targetLayerId && state.map && minLng <= maxLng && state.map.setViewport) {
        try {
          var padX = Math.max((maxLng - minLng) * 0.05, 0.002);
          var padY = Math.max((maxLat - minLat) * 0.05, 0.002);
          state.map.setViewport(new T.LngLatBounds(
            new T.LngLat(minLng - padX, minLat - padY),
            new T.LngLat(maxLng + padX, maxLat + padY)
          ));
        } catch (e) {}
      }
    }
    setStatus(opt.doneMsg || ('已导入 ' + added + ' 个要素' + (items.length > added ? '（跳过 ' + (items.length - added) + ' 条无效数据）' : '')), true);
    return added;
  }

  // ---------- 导入栅格：5G / 4G 弱覆盖 50m 网格表 → 着色面图层 ----------
  // 表结构：每行一个 50m 网格，带 lon / lat 与 WKT POLYGON 边界，指标在 *_cm_5g 组列里。
  // 分档表兜底（gridBand 未传 ramp 时使用）；当前 5G / 4G 弱覆盖各有专用分档
  var GRID_RAMP = [
    [0.05, '#43a047', '＜5%'],
    [0.10, '#fdd835', '5%~10%'],
    [0.20, '#fb8c00', '10%~20%'],
    [0.35, '#e53935', '20%~35%'],
    [9.99, '#8e0000', '≥35%']
  ];
  // 弱覆盖栅格：按平均 RSRP 着色，低于门限深红、其余橙；5G 门限 -110，4G 门限 -105
  function gridRsrpRamp(threshold) {
    return [
      [threshold, '#8e0000', '＜' + threshold],
      [999, '#fb8c00', '≥' + threshold]
    ];
  }
  var GRID_RAMP_RSRP_5G = gridRsrpRamp(-110);
  // 4G 弱覆盖聚类数据全部落在门限以下，不再分档，统一一个红色
  var GRID_RAMP_RSRP_4G = [[999, '#8e0000', '4G弱覆盖']];
  // 平均 RSRP（dBm）；5G 表列名带 _5g 后缀，4G 表带 _4g 后缀
  function gridRsrpCalc(suffix) {
    return function (get) { return gridNum(get('rsrp_avg_cm_' + suffix)); };
  }
  var GRID_KIND = {
    weak: {
      label: '5G弱覆盖', layer: '5G弱覆盖栅格', suffix: '5g',
      metric: '平均RSRP', metricProp: '', metricKey: 'rsrp_avg_cm_5g',
      ramp: GRID_RAMP_RSRP_5G, rampName: '平均 RSRP 两色，-110 为界',
      pathId: 'gridWeakPath',
      calc: gridRsrpCalc('5g')
    },
    weak4g: {
      label: '4G弱覆盖', layer: '4G弱覆盖栅格', suffix: '4g',
      metric: '平均RSRP', metricProp: '', metricKey: 'rsrp_avg_cm_4g',
      ramp: GRID_RAMP_RSRP_4G, rampName: '统一红色（不分档）',
      pathId: 'gridWeak4gPath',
      calc: gridRsrpCalc('4g')
    }
  };
  function gridNum(v) { var f = parseFloat(String(v == null ? '' : v).replace(/[^\d.eE+-]/g, '')); return isFinite(f) ? f : null; }
  // 采样来源明细：源表把每格的 top10 小区压成 4 个「/」分隔的等长列表
  // （eci / earfcn / 采样数 / 平均RSRP），这里再压成 "eci,arfcn,count,rsrp;…" 挂到隐藏属性上。
  // 键名以下划线开头，属性面板、属性表、导出都会跳过，不会污染用户可见字段。
  function gridSampleList(v) { var s = String(v == null ? '' : v).trim(); return s ? s.split('/') : []; }
  function gridSampleField(eci, arfcn, cnt, rsrp) {
    var a = gridSampleList(eci), b = gridSampleList(arfcn), c = gridSampleList(cnt), d = gridSampleList(rsrp);
    var out = [];
    for (var i = 0; i < a.length; i++) {
      var e = String(a[i] || '').trim();
      if (!e) continue;
      var n = parseFloat(String(c[i] == null ? '' : c[i]).replace(/[^\d.eE+-]/g, ''));
      var r = parseFloat(String(d[i] == null ? '' : d[i]).replace(/[^\d.eE+-]/g, ''));
      out.push(e + ',' + String(b[i] == null ? '' : b[i]).trim() + ',' +
        (isFinite(n) ? n : 0) + ',' + (isFinite(r) ? r : ''));
    }
    return out.join(';');
  }
  // 还原采样明细 → [{eci, arfcn, count, rsrp}]，按采样数降序（源表已是该顺序，这里只做兜底）
  function gridParseSamples(raw) {
    var s = String(raw == null ? '' : raw);
    if (!s) return [];
    var out = [];
    s.split(';').forEach(function (seg) {
      if (!seg) return;
      var p = seg.split(',');
      var eci = String(p[0] || '').trim();
      if (!eci) return;
      var arfcn = String(p[1] || '').trim();
      var count = parseFloat(p[2]);
      var r = parseFloat(p[3]);
      out.push({
        eci: eci, arfcn: arfcn,
        count: isFinite(count) ? count : 0,
        rsrp: isFinite(r) ? r : null
      });
    });
    out.sort(function (x, y) { return y.count - x.count; });
    return out;
  }
  // ARFCN → 频段简称（NR-ARFCN × 5kHz 得到中心频点）
  function arfcnBandLabel(arfcn) {
    var n = parseFloat(arfcn);
    if (!isFinite(n) || n <= 0) return '';
    var mhz = n * 0.005;
    if (mhz >= 700 && mhz < 1000) return '700M';
    if (mhz >= 1700 && mhz < 2200) return '2.1G';
    if (mhz >= 2300 && mhz < 2700) return '2.6G';
    if (mhz >= 3300 && mhz < 3800) return '3.5G';
    if (mhz >= 4800 && mhz < 5000) return '4.9G';
    return mhz >= 1000 ? (Math.round(mhz / 100) / 10) + 'G' : Math.round(mhz) + 'M';
  }
  // LTE EARFCN 不是单纯乘 5kHz（那是 NR 的算法）；按 3GPP TS 36.101 的频段区间归到中文频段，
  // 否则 3590 会被算成 17.95MHz 这种一眼假的数字。
  function lteArfcnBandLabel(earfcn) {
    var n = parseFloat(earfcn);
    if (!isFinite(n) || n <= 0) return '';
    if (n <= 599) return '2.1G';                  // band1
    if (n >= 600 && n <= 1199) return '1.9G';     // band2
    if (n >= 1200 && n <= 1949) return '1.8G';    // band3
    if (n >= 2400 && n <= 2649) return '850M';    // band5
    if (n >= 3450 && n <= 3799) return '900M';    // band8
    if (n >= 36000 && n <= 36349) return '2.0G';   // band33/34
    if (n >= 37750 && n <= 38249) return '2.6G';  // band38
    if (n >= 38250 && n <= 38649) return '1.9G';  // band39
    if (n >= 38650 && n <= 39649) return '2.3G';  // band40
    if (n >= 39650 && n <= 41589) return '2.6G';  // band41
    return '4G';
  }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function gridSplit(text) {
    var s = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var head = s.slice(0, Math.min(s.length, 4000)).split(/\r?\n/)[0] || '';
    var delim = ',';
    if (head.indexOf('\t') >= 0 && head.indexOf(',') < 0) delim = '\t';
    else if (head.indexOf(';') >= 0 && head.indexOf(',') < 0) delim = ';';
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (q) {
        if (c === '"') { if (s.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else if (c !== '\r') cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (v) { return String(v).trim() !== ''; }); });
  }
  function gridWktRing(wkt) {
    var t = String(wkt == null ? '' : wkt).trim();
    if (!/^POLYGON/i.test(t)) return null;
    var a = t.indexOf('(('), b = t.lastIndexOf('))');
    if (a < 0 || b <= a + 2) return null;
    var parts = t.slice(a + 2, b).split(',');
    var ring = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim().split(/\s+/);
      var x = parseFloat(p[0]), y = parseFloat(p[1]);
      if (isFinite(x) && isFinite(y)) ring.push({ lng: x, lat: y });
    }
    if (ring.length > 1) {
      var f = ring[0], l = ring[ring.length - 1];
      if (Math.abs(f.lng - l.lng) < 1e-12 && Math.abs(f.lat - l.lat) < 1e-12) ring.pop();
    }
    return ring.length >= 3 ? ring : null;
  }
  function gridSquare(lng, lat, side) {
    var half = (side || 50) / 2, dlat = half / 111320;
    var dlon = half / (111320 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
    return [{ lng: lng - dlon, lat: lat - dlat }, { lng: lng + dlon, lat: lat - dlat },
      { lng: lng + dlon, lat: lat + dlat }, { lng: lng - dlon, lat: lat + dlat }];
  }
  function gridBand(v, ramp) {
    if (v == null) return ['#9e9e9e', '无数据'];
    var R = (ramp && ramp.length) ? ramp : GRID_RAMP;
    for (var i = 0; i < R.length; i++) if (v < R[i][0]) return [R[i][1], R[i][2]];
    var last = R[R.length - 1];
    return [last[1], last[2]];
  }
  // 解析一张栅格表 → items（与矢量导入同结构，直接交给 applyImportItems 落地）
  function gridBuildItems(text, kind) {
    var cfg = GRID_KIND[kind];
    var rows = gridSplit(text);
    if (rows.length < 2) throw new Error('文件内容为空或不是表格');
    var head = rows[0].map(function (h) { return String(h).trim(); });
    var idx = {};
    head.forEach(function (h, i) { if (idx[h] === undefined) idx[h] = i; });
    var hasGeom = idx['geom'] !== undefined;
    if (!hasGeom && (idx['lon'] === undefined || idx['lat'] === undefined)) {
      throw new Error('未找到 geom 或 lon / lat 列，不是 50m 栅格明细表');
    }
    var sfx = cfg.suffix || '5g';
    var items = [], dist = {}, skipped = 0, noData = 0;
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      var get = (function (rw) {
        return function (key) { var i = idx[key]; return i === undefined ? undefined : rw[i]; };
      })(row);
      var ring = gridWktRing(get('geom'));
      if (!ring) {
        var lng = gridNum(get('lon')), lat = gridNum(get('lat'));
        if (lng == null || lat == null) { skipped++; continue; }
        ring = gridSquare(lng, lat, 50);
      }
      var v = cfg.calc(get);
      if (v == null) noData++;
      var band = gridBand(v, cfg.ramp);
      dist[band[1]] = (dist[band[1]] || 0) + 1;
      var gid = String(get('grid_id') || '').trim() || ('网格' + r);
      var props = {};
      props['网格ID'] = gid;
      if (v != null && cfg.metricProp) props[cfg.metricProp] = Math.round(v * 1000) / 10;
      props['等级'] = band[1];
      props['采样数'] = gridNum(get('num_all_cm_' + sfx));
      props['SINR采样数'] = gridNum(get('num_sinr_all_cm_' + sfx));
      props['平均RSRP(dBm)'] = gridNum(get('rsrp_avg_cm_' + sfx));
      props['平均SINR(dB)'] = gridNum(get('sinr_avg_cm_' + sfx));
      props['质差采样数'] = gridNum(get('sinr_less_than_neg3_cm_' + sfx));
      props['弱覆盖采样数'] = gridNum(get('rsrp_less_than_120_cm_' + sfx));
      props['用户数'] = gridNum(get('users_cm_' + sfx));
      // 采样来源明细：该格 top10 小区（ECI/频点/采样数/平均RSRP），供选中时画连线与来源列表
      var eciRaw = get('eci_cm_' + sfx);
      if (eciRaw) {
        var packedEci = gridSampleField(eciRaw, get('eci_earfcn_cm_' + sfx),
          get('rsrp_count_cm_' + sfx), get('eci_avgrsrp_cm_' + sfx));
        if (packedEci) {
          props['_eciSamples'] = packedEci;
          // 4G 的 ECI 是 eNB×256+Cell，和 5G 的 gNB×4096 不同，导入时就把口径一起存下来
          props['_nciKind'] = sfx === '4g' ? '4g' : '5g';
        }
      }
      var comp = String(get('是否劣于竞对') || '').trim();
      if (comp) props['是否劣于竞对'] = comp;
      var cl = String(get('聚类编号') || '').trim();
      if (cl) props['聚类编号'] = cl;
      var mon = String(get('pt_month') || '').trim();
      if (mon) props['月份'] = mon;
      Object.keys(props).forEach(function (k) { if (props[k] === null || props[k] === '') delete props[k]; });
      items.push({
        kind: 'polygon', name: gid, points: ring, props: props,
        style: { fillColor: band[0], fillOpacity: 0.7, color: band[0], weight: 0.4 }
      });
    }
    return { items: items, dist: dist, skipped: skipped, noData: noData, cfg: cfg };
  }
  // ---------- 为已导入的栅格图层补齐采样明细 ----------
  // 早期版本导入栅格时只读网格级汇总列，图元上没有 _eciSamples，选中时就出不了
  // 「栅格采样来源」表和来源连线。这里按「网格ID」把总表里已压成 / 分隔的 top10 明细
  // 回填到既有图元：不改几何、不改样式、不新增图层，保存项目后永久生效。
  function hasGridFeatures(layerId) {
    for (var i = 0; i < state.features.length; i++) {
      var f = state.features[i];
      if (f && String(f.layerId) === String(layerId) && f.attrs && f.attrs['网格ID']) return true;
    }
    return false;
  }
  function gridSampleSuffixOf(head) {
    // 从表头识别统计口径：eci_cm_5g / eci_cm_4g
    for (var i = 0; i < head.length; i++) {
      var m = /^eci_cm_(5g|4g)$/i.exec(String(head[i]).trim());
      if (m) return m[1].toLowerCase();
    }
    return '5g';
  }
  // 纯数据部分（与文件选择解耦，便于自检直接调用）
  function applyGridSamplesToLayer(layerId, text) {
    var rows = gridSplit(text);
    if (rows.length < 2) return { ok: false, msg: '文件内容为空或不是表格' };
    var head = rows[0].map(function (h) { return String(h).trim(); });
    var idx = {};
    head.forEach(function (h, i) { if (idx[h] === undefined) idx[h] = i; });
    if (idx['grid_id'] === undefined) return { ok: false, msg: '表头里没有 grid_id 列，不是 50m 栅格总表' };
    var sfx = gridSampleSuffixOf(head);
    var eciCol = idx['eci_cm_' + sfx];
    if (eciCol === undefined) return { ok: false, msg: '表头里没有 eci_cm_' + sfx + ' 列，取不到采样明细' };
    var gidCol = idx['grid_id'];
    var arfCol = idx['eci_earfcn_cm_' + sfx]
      , cntCol = idx['rsrp_count_cm_' + sfx]
      , rCol = idx['eci_avgrsrp_cm_' + sfx];
    var map = Object.create(null), listN = 0;
    for (var i = 1; i < rows.length; i++) {
      var row = rows[i];
      var gid = String(row[gidCol] || '').trim();
      if (!gid) continue;
      var packed = gridSampleField(row[eciCol],
        arfCol === undefined ? '' : row[arfCol],
        cntCol === undefined ? '' : row[cntCol],
        rCol === undefined ? '' : row[rCol]);
      if (packed) { map[gid] = packed; listN++; }
    }
    if (!listN) return { ok: false, msg: '总表里没有可用的采样明细' };
    var feats = layerFeaturesDeep(layerId).filter(function (f) {
      return f && f.attrs && f.attrs['网格ID'];
    });
    if (!feats.length) return { ok: false, msg: '该图层不是栅格图层：图元里没有「网格ID」字段' };
    // 用「浅快照 + 写时复制」而非 snapshotAll：这个项目动辄十几万图元，
    // 全量深拷贝要多占几百 MB；这里只复制真正被改动的那两千多个图元。
    pushHistoryShallow();
    var pos = Object.create(null);
    for (var q = 0; q < state.features.length; q++) {
      var ff = state.features[q];
      if (ff && ff.id != null) pos[ff.id] = q;
    }
    var hit = 0, overwrite = 0, miss = [];
    feats.forEach(function (f) {
      var gid = String(f.attrs['网格ID'] || f.name || '').trim();
      var packed = map[gid];
      if (!packed) { if (miss.length < 3) miss.push(gid); return; }
      var at = pos[f.id];
      if (at === undefined) return;                 // 图层内但不在主数组（异常数据），跳过
      if (f.attrs._eciSamples) overwrite++;
      try { removeOverlays(f); } catch (e) {}        // 旧叠层先摘掉，否则替换对象后会留下孤儿标记
      var nf = Object.assign({}, f);
      nf.attrs = Object.assign({}, f.attrs, {
        _eciSamples: packed,
        // 记下这份明细是 4G 还是 5G，选中时才能用对 ECI 解码位数
        _nciKind: sfx === '4g' ? '4g' : '5g'
      });
      nf._ov = null; nf._extra = [];
      state.features[at] = nf;
      hit++;
    });
    // 明细变了，当前面板和画布都要重算（选中态可能就在这个图层里）
    if (state.layers.selected) renderProperty();
    if (state.canvasMode) scheduleCanvasRender(); else redrawAll();
    return {
      ok: hit > 0, hit: hit, total: feats.length, overwrite: overwrite,
      gidCount: Object.keys(map).length, listN: listN, miss: miss, suffix: sfx,
      msg: hit ? '' : '总表的网格 ID 与本图层一个都对不上'
    };
  }
  async function backfillGridSamples(cn) {
    if (!cn || cn.type !== 'layer') { setStatus('请先选中一个栅格图层再补齐明细', false); return; }
    if (!window.desktop || !window.desktop.fileOpen) { setStatus('当前环境不支持选择文件', false); return; }
    var r = await window.desktop.fileOpen({ allFilesFirst: true });
    if (!r || !r.ok) return;                       // 用户取消
    setStatus('正在读取栅格总表…', true);
    if (r.tooLarge) r = await readLargePath(r.filePath);
    if (!r || !r.ok) { setStatus('读取失败：' + ((r && r.msg) || ''), false); return; }
    if (typeof r.content !== 'string' || !r.content) {
      setStatus('请选择 CSV / TXT 格式的栅格总表', false); return;
    }
    var res = applyGridSamplesToLayer(cn.id, r.content);
    if (!res.ok) { setStatus((res.msg || '补齐失败') + '（未做任何修改）', false); return; }
    var brief = '已补齐「' + cn.name + '」' + res.hit + ' / ' + res.total + ' 个栅格';
    if (res.overwrite) brief += '（覆盖原有 ' + res.overwrite + ' 格）';
    brief += '。按 Ctrl+S 保存项目后生效';
    setStatus(brief, true);
    showInfo('补齐栅格采样明细',
      '<p>图层：<b>' + escHtml(cn.name) + '</b>　统计口径：' + escHtml(res.suffix.toUpperCase()) + '</p>' +
      '<p>匹配 <b>' + res.hit + '</b> / ' + res.total + ' 个栅格；总表里 ' + res.gidCount + ' 个网格有采样明细。</p>' +
      (res.overwrite ? '<p>其中 ' + res.overwrite + ' 格覆盖了原有明细。</p>' : '') +
      (res.hit < res.total
        ? '<p style="color:#b45309">有 ' + (res.total - res.hit) + ' 格在总表里找不到（示例：' +
          escHtml(res.miss.join('、')) + '），这些格子不会有来源表和连线。</p>'
        : '') +
      '<p><b>需要按 Ctrl+S 保存项目</b>才会永久生效；本次操作可用 Ctrl+Z 撤销。</p>');
  }
  function openGridImportModal() {
    state.gridFiles = { weak: null, weak4g: null };
    $('gridWeakPath').textContent = '未选择';
    if ($('gridWeak4gPath')) $('gridWeak4gPath').textContent = '未选择';
    $('gridImportStatus').textContent = '';
    $('gridImportLoad').disabled = false;
    $('gridImportCancel').disabled = false;
    $('gridImportModal').classList.remove('hidden');
  }
  async function pickGridFile(kind) {
    var cfg = GRID_KIND[kind];
    var r = await window.desktop.fileOpen({ allFilesFirst: true });
    if (!r || !r.ok) { if (r && r.msg) $('gridImportStatus').textContent = r.msg; return; }
    if (!state.gridFiles) state.gridFiles = {};
    state.gridFiles[kind] = r;
    $(cfg.pathId).textContent = r.filePath || '已选择文件';
    // 选完先探一下表头，避免选错文件到最后一步才报错
    try {
      var text = r.content || '';
      if (!text.trim() && r.filePath) {
        var big = await readLargePath(r.filePath);
        if (big && big.ok) text = big.content || '';
      }
      if (!text.trim()) { $('gridImportStatus').textContent = '文件读取失败，请重新选择'; return; }
      var rows = gridSplit(text);
      var head = (rows[0] || []).map(function (h) { return String(h).trim(); });
      var okGeom = head.indexOf('geom') >= 0 || (head.indexOf('lon') >= 0 && head.indexOf('lat') >= 0);
      if (!okGeom) {
        $('gridImportStatus').textContent = '未识别到 geom / lon、lat 列，请确认选的是 50m 栅格明细表';
      } else {
        var metricKey = cfg.metricKey;
        var tip = head.indexOf(metricKey) >= 0 ? '' : ('（缺少 ' + metricKey + ' 列，' + cfg.metric + '将按无数据着色）');
        $('gridImportStatus').textContent = '已识别 ' + Math.max(0, rows.length - 1) + ' 行栅格数据' + tip;
      }
    } catch (e) {
      $('gridImportStatus').textContent = '文件预检失败：' + (e && e.message ? e.message : e);
    }
  }
  async function runGridImport() {
    var kinds = ['weak', 'weak4g'].filter(function (k) { return state.gridFiles && state.gridFiles[k]; });
    if (!kinds.length) { $('gridImportStatus').textContent = '请先选择 5G 或 4G 弱覆盖栅格文件'; return; }
    var loadBtn = $('gridImportLoad'), cancelBtn = $('gridImportCancel');
    loadBtn.disabled = true; cancelBtn.disabled = true;
    try {
      for (var i = 0; i < kinds.length; i++) {
        var kind = kinds[i], r = state.gridFiles[kind], cfg = GRID_KIND[kind];
        $('gridImportStatus').textContent = '正在解析' + cfg.label + '栅格 …';
        await new Promise(function (res) { setTimeout(res, 20); });
        var text = r.content || '';
        if (!text.trim() && r.filePath) {
          var big = await readLargePath(r.filePath);
          if (big && big.ok) text = big.content || '';
        }
        if (!text.trim()) throw new Error(cfg.label + '栅格文件读取失败');
        var built = gridBuildItems(text, kind);
        if (!built.items.length) throw new Error('未识别到有效网格：' + cfg.label);
        $('gridImportStatus').textContent = '正在生成图层：' + cfg.layer + ' …';
        await new Promise(function (res) { setTimeout(res, 20); });
        var msg = '已导入 ' + built.items.length + ' 个' + cfg.label + '栅格（' + cfg.rampName + '）';
        applyImportItems(built.items, { layerName: cfg.layer, doneMsg: msg, parentId: RASTER_PARENT });
      }
      $('gridImportModal').classList.add('hidden');
    } catch (e) {
      var err = '导入失败：' + (e && e.message ? e.message : e);
      $('gridImportStatus').textContent = err; setStatus(err, false);
    } finally {
      loadBtn.disabled = false; cancelBtn.disabled = false;
    }
  }

  // ---------- 位置导入：名称 / 经度 / 纬度 三项模板批量打点 ----------
  var POS_TEMPLATE_CSV = '\ufeff名称,经度,纬度\r\n'
    + '南昌八一广场,115.853241,28.685801\r\n'
    + '滕王阁,115.878900,28.670900\r\n';
  function setPosWarn(msg, ok) {
    var el = $('posWarn'); if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('ok', !!ok);
  }
  function openPosImport() {
    $('posImportModal').classList.remove('hidden');
    $('posText').value = '';
    $('posFileName').textContent = '未选择文件（也可在下方直接粘贴表格内容）';
    state.posImport = { rows: null, fileName: '' };
    setPosWarn('');
  }
  // 全角数字/标点归一，兼容从网页、微信、Excel 复制时带来的格式
  function posNormalizeCell(v) {
    return String(v == null ? '' : v)
      .replace(/[\uFEFF\u200B-\u200D\u2060]/g, '')
      .replace(/[\uFF10-\uFF19]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0xFEE0); })
      .replace(/[．。]/g, '.')
      .replace(/[－—–]/g, '-')
      .replace(/＋/g, '+')
      .replace(/\u00A0/g, ' ')
      .trim();
  }
  function posSplitLine(line) {
    var s = posNormalizeCell(line);
    var out = [], cur = '', inQ = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '"' || c === '\u201C' || c === '\u201D') { inQ = !inQ; continue; }
      // 英文逗号、中文逗号、制表符、英文/中文分号均作为列分隔
      if ((c === ',' || c === '\uFF0C' || c === '\t' || c === ';' || c === '\uFF1B') && !inQ) { out.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function posMatrixFromText(text) {
    return String(text == null ? '' : text)
      .replace(/^\uFEFF/, '')
      .split(/\r\n|\n|\r/)
      .map(posSplitLine)
      .filter(function (r) { return r.some(function (v) { return v !== ''; }); });
  }
  function posParseMatrix(matrix) {
    var rows = (matrix || []).filter(function (r) { return Array.isArray(r) && r.some(function (v) { return String(v == null ? '' : v).trim() !== ''; }); });
    if (!rows.length) return { points: [], skipped: 0 };
    // 表头与单元格都先归一化，避免全角标点/零宽字符干扰识别
    rows = rows.map(function (r) { return r.map(posNormalizeCell); });
    var heads = rows[0].map(function (v) { return posNormalizeCell(v); });
    function findCol(re) {
      for (var i = 0; i < heads.length; i++) if (re.test(heads[i])) return i;
      return -1;
    }
    var lngIdx = findCol(/经度|东经|lng|lon|longitude/i);
    var latIdx = findCol(/纬度|北纬|lat|latitude/i);
    // 必须同时出现经度列和纬度列才认为是表头，避免把「站名A,115,28」这类首行数据误当表头
    var headerLike = lngIdx >= 0 && latIdx >= 0;
    var dataRows = headerLike ? rows.slice(1) : rows;
    var nameIdx = headerLike ? findCol(/名称|名字|站名|name|位置|站点|地点/i) : 0;
    // 表头只有「经度,纬度」两列时，没有名称列
    if (headerLike && nameIdx === lngIdx && nameIdx === 0 && heads.length === 2) nameIdx = -1;
    var twoCols = !headerLike && heads.length === 2 && isFinite(parseFloat(heads[0])) && isFinite(parseFloat(heads[1]));
    if (lngIdx < 0 || latIdx < 0) {
      if (twoCols) { nameIdx = -1; lngIdx = 0; latIdx = 1; }
      else { nameIdx = 0; lngIdx = 1; latIdx = 2; }
    }
    var points = [], skipped = 0;
    dataRows.forEach(function (row, i) {
      var lng = parseFloat(row[lngIdx]);
      var lat = parseFloat(row[latIdx]);
      if (!isFinite(lng) || !isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) { skipped++; return; }
      var nm = nameIdx >= 0 ? posNormalizeCell(row[nameIdx]) : '';
      points.push({ name: nm || ('位置点 ' + (i + 1)), lng: lng, lat: lat });
    });
    return { points: points, skipped: skipped };
  }
  async function posPickFile() {
    var r = await window.desktop.fileOpen();
    if (!r || !r.ok) return;
    if (r.msg) { setPosWarn(r.msg, false); return; }
    state.posImport = state.posImport || { rows: null, fileName: '' };
    state.posImport.fileName = r.filePath || '';
    state.posImport.rows = (r.isTable && Array.isArray(r.rows)) ? r.rows : null;
    $('posFileName').textContent = r.filePath || '已选择文件';
    if (!state.posImport.rows) {
      $('posText').value = r.content || '';
      if (!(r.content || '').trim()) setPosWarn('文件为空', false);
      else setPosWarn('已读取文件，点击「导入并打点」生成点位', true);
    } else setPosWarn('已读取表格 ' + state.posImport.rows.length + ' 行，点击「导入并打点」生成点位', true);
  }
  async function exportPosTemplate() {
    try {
      var r = await window.desktop.fileSave({
        content: POS_TEMPLATE_CSV,
        defaultName: '位置导入模板.csv',
        filters: [
          { name: 'CSV 表格（Excel 可直接打开）', extensions: ['csv'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      });
      if (!r || !r.ok) return;
      setPosWarn('模板已导出：' + r.filePath, true);
      setStatus('位置导入模板已导出：' + r.filePath, true);
    } catch (err) {
      setPosWarn('模板导出失败：' + (err && err.message ? err.message : err), false);
    }
  }
  // ---------- 图元属性弹窗：对齐常用地图交互「图元信息」六分页 ----------
  var fpFeatureId = null, fpSnapshot = null, fpAttachItems = [], fpAttachIndex = 0;
  var fpLabelFlags = { bold: false, italic: false, underline: false }, fpLabelAlign = 'center';
  // 记录打开弹窗时「显示标注」的实际状态：只改图标样式时不能顺手把名称标注打开
  var fpLabelShowInitial = false;
  function fpEnsureOption(sel, value) {
    if (!sel) return;
    var v = String(value);
    if (!sel.querySelector('option[value="' + v.replace(/"/g, '\\"') + '"]')) {
      var o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o);
    }
    sel.value = v;
  }
  function detachSymbolEditor() {
    var sm = $('symbolModal'); if (!sm) return;
    if (sm.parentElement !== document.body) document.body.appendChild(sm);
    sm.classList.add('hidden');
    var h = sm.querySelector('.bm-head'), t = sm.querySelector('.bm-tabs'), a = sm.querySelector('.bm-actions');
    if (h) h.classList.remove('hidden');
    if (t) t.classList.remove('hidden');
    if (a) a.classList.remove('hidden');
    symbolModalTarget.mode = 'position'; symbolModalTarget.id = null;
  }
  function embedSymbolEditorForFeature(f) {
    var sm = $('symbolModal'), host = $('fpStyleHost'); if (!sm || !host) return;
    if (sm.parentElement !== host) host.appendChild(sm);
    var h = sm.querySelector('.bm-head'), t = sm.querySelector('.bm-tabs'), a = sm.querySelector('.bm-actions');
    if (h) h.classList.add('hidden');
    if (t) t.classList.add('hidden');
    if (a) a.classList.add('hidden');
    openSymbolModal({ mode: 'feature', id: f.id });
  }
  function restoreFeatureFromSnapshot(f, snap) {
    if (!f || !snap) return;
    Object.keys(f).forEach(function (k) {
      if (k.charAt(0) !== '_' && !(k in snap)) delete f[k];
    });
    Object.keys(snap).forEach(function (k) {
      if (k.charAt(0) === '_') return;
      f[k] = JSON.parse(JSON.stringify(snap[k]));
    });
  }
  function openFeaturePropModal(f) {
    if (!$('featurePropModal') || !f) return;
    selectFeature(f.id, false);
    fpFeatureId = f.id;
    fpSnapshot = cloneFeature(f);
    $('fpTitle').textContent = '图元信息 - ' + (f.name || '点位');
    embedSymbolEditorForFeature(f);
    fpFill(f);
    fpSwitchTab('info');
    $('featurePropModal').classList.remove('hidden');
  }
  function fpFill(f) {
    var cn = findLayerNode(f.layerId);
    $('fpLayer').textContent = cn ? cn.name : '—';
    $('fpLabelText').textContent = f.text || layerLabelText(f) || '—';
    $('fpCoord').textContent = ctxIsPoint(f)
      ? Number(f.lng).toFixed(6) + ', ' + Number(f.lat).toFixed(6)
      : ((f.points || []).length + ' 个节点');
    var ls = f.labelStyle || {};
    // 默认值继承图层「标注」页设置：以前这里写死 12px / 白色，点一次确定就把白色写进图元，
    // 于是图层改颜色、字号都传不下去，白字压白底看起来就是“标注没显示”。
    var fcn = findLayerNode(f.layerId);
    var flb = Object.assign(defaultLayerLabel(), (fcn && fcn.label) || {});
    var flbSize = Number((fcn && fcn.fontSize) || flb.size || 12);
    var flbColor = String(normalizeTextColor((fcn && fcn.fontColor) || flb.color) || '#ffffff');
    // 用「地图上实际有没有名称标注」回填，而不是 ls.show !== false：
    // 图元没有 labelStyle 时后者恒为 true，点一次确定就会凭空给图元加上名称标注。
    fpLabelShowInitial = !!layerLabelText(f);
    $('fpLabelShow').checked = fpLabelShowInitial;
    fpEnsureOption($('fpLabelFont'), ls.font || flb.font || 'Microsoft YaHei UI');
    fpEnsureOption($('fpLabelSize'), ls.size || flbSize);
    // 直接按图元自己的颜色回填。以前这里做过「白字+默认模板 => 历史残留，改成深色」的兼容，
    // 但用户主动把颜色选成白色、模板保持默认时会被同样误判，一点应用就被改回深色。
    // 白字在浅色底图上的可见性由渲染层的自动描边保证，不需要在回填时篡改用户选择。
    $('fpLabelColor').value = normalizeTextColor(ls.color) || flbColor;
    $('fpLabelTemplate').value = ls.template != null ? ls.template : (flb.template || '');
    $('fpLabelHalo').checked = ls.halo != null ? !!ls.halo : !!flb.halo;
    $('fpLabelRotation').value = ls.rotation || Number(flb.rotation) || 0;
    $('fpLabelOffsetX').value = ls.offsetX || Number(flb.offsetX) || 0;
    $('fpLabelOffsetY').value = ls.offsetY || Number(flb.offsetY) || 0;
    $('fpLabelWrap').checked = ls.autoWrap != null ? !!ls.autoWrap : !!flb.autoWrap;
    fpLabelFlags = Object.assign({ bold: false, italic: false, underline: false }, ls.flags || {});
    fpLabelAlign = ls.align || 'center';
    $$('.fp-align-btns button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-fpalign') === fpLabelAlign); });
    $('fpLng').value = isFinite(f.lng) ? f.lng : '';
    $('fpLat').value = isFinite(f.lat) ? f.lat : '';
    var elev = f.elevation != null ? f.elevation : ((f.attrs || {})['海拔']);
    $('fpElev').value = elev == null ? '' : elev;
    fpRenderAttr(f);
    fpAttachItems = Array.isArray(f.attachments) ? f.attachments.slice() : [];
    fpAttachIndex = 0;
    fpRenderAttach();
    fpUpdateLabelPreview();
  }
  function fpSwitchTab(name) {
    var active = $('fpTabs').querySelector('.fp-tab.active');
    if (active && active.getAttribute('data-fptab') === 'style' && name !== 'style' && symbolModalTarget.mode === 'feature') {
      applySymbol(false, true);
    }
    $$('#fpTabs .fp-tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-fptab') === name); });
    $$('#featurePropModal .fp-pane').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-fppane') !== name); });
    if (name === 'style') {
      var f = findFeature(fpFeatureId); if (f) embedSymbolEditorForFeature(f);
    }
  }
  function fpUpdateLabelPreview() {
    var el = $('fpLabelPreview'); if (!el) return;
    var f = findFeature(fpFeatureId) || {};
    el.textContent = f.text || f.name || '标注Abc';
    el.style.fontFamily = $('fpLabelFont').value || 'sans-serif';
    el.style.fontSize = (Number($('fpLabelSize').value) || 12) + 'px';
    el.style.color = $('fpLabelColor').value || '#ffffff';
    el.style.fontWeight = fpLabelFlags.bold ? '700' : '400';
    el.style.fontStyle = fpLabelFlags.italic ? 'italic' : 'normal';
    el.style.textDecoration = fpLabelFlags.underline ? 'underline' : 'none';
    el.style.transform = 'rotate(' + (Number($('fpLabelRotation').value) || 0) + 'deg)';
    el.style.textAlign = fpLabelAlign;
    el.style.whiteSpace = $('fpLabelWrap').checked ? 'normal' : 'nowrap';
    var template = $('fpLabelTemplate').value, halo = $('fpLabelHalo').checked;
    // 与地图渲染同一口径：白字 + 默认模板自动补描边，避免预览清楚、地图却看不见。
    if (isNearWhiteTextColor($('fpLabelColor').value) && !halo && !template) template = 'outline';
    el.style.textShadow = (halo || template === 'outline') ? '0 0 3px #000,0 0 3px #000' : (template === 'shadow' ? '1px 2px 3px #000' : 'none');
    el.style.background = template === 'plate' ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.28)';
  }
  function fpFontStyleDialog() {
    openCtxDialog('字体样式',
      '<div class="cd-note">设置标注文字的字形；应用后写入该图元的标注样式。</div>' +
      '<label class="fp-check"><input id="cdFsBold" type="checkbox"' + (fpLabelFlags.bold ? ' checked' : '') + '> 粗体</label>' +
      '<label class="fp-check"><input id="cdFsItalic" type="checkbox"' + (fpLabelFlags.italic ? ' checked' : '') + '> 斜体</label>' +
      '<label class="fp-check"><input id="cdFsUnderline" type="checkbox"' + (fpLabelFlags.underline ? ' checked' : '') + '> 下划线</label>',
      function () {
        fpLabelFlags = { bold: $('cdFsBold').checked, italic: $('cdFsItalic').checked, underline: $('cdFsUnderline').checked };
        fpUpdateLabelPreview();
      }, { okText: '应用字形' });
  }
  function fpRenderAttr(f) {
    var rows = [
      { key: 'BM_Name', value: f.name || '' },
      { key: 'BM_Time', value: new Date(f.createdAt || Date.now()).toLocaleString('zh-CN') }
    ];
    Object.keys(f.attrs || {}).forEach(function (k) { rows.push({ key: k, value: String(f.attrs[k] == null ? '' : f.attrs[k]) }); });
    $('fpAttrBody').innerHTML = rows.map(function (r, i) {
      return '<tr><td>' + (i + 1) + '</td><td><input data-fp-key="' + i + '" value="' + ctxAttr(r.key) + '"></td>' +
        '<td><input data-fp-val="' + i + '" value="' + ctxAttr(r.value) + '"></td></tr>';
    }).join('');
  }
  function fpRenderAttach() {
    var box = $('fpAttachList'); if (!box) return;
    if (!fpAttachItems.length) { box.innerHTML = '<div class="fp-attach-empty">（暂无附件）</div>'; return; }
    box.innerHTML = fpAttachItems.map(function (path, i) {
      return '<div class="fp-attach-item' + (i === fpAttachIndex ? ' sel' : '') + '" data-fp-attach="' + i + '">' +
        escHtml(path) + '</div>';
    }).join('');
  }
  async function fpAttachAdd() {
    try {
      var r = await window.desktop.fileOpen({ allFilesFirst: true });
      if (!r || !r.ok || !r.filePath) return;
      fpAttachItems.push(r.filePath);
      fpAttachIndex = fpAttachItems.length - 1;
      fpRenderAttach();
      setStatus('已添加附件（保存后生效）：' + r.filePath, true);
    } catch (err) { setStatus('添加附件失败：' + (err && err.message ? err.message : err), false); }
  }
  function fpAttachAction(act) {
    var path = fpAttachItems[fpAttachIndex];
    if (act === 'open') {
      if (path) copyPlainText(path, '附件路径已复制，可粘贴到资源管理器打开');
      else setStatus('当前没有附件', false);
    } else if (act === 'remove') {
      if (!path) { setStatus('当前没有附件', false); return; }
      fpAttachItems.splice(fpAttachIndex, 1);
      fpAttachIndex = Math.max(0, fpAttachIndex - 1);
      fpRenderAttach();
    } else if (act === 'clear') {
      fpAttachItems = []; fpAttachIndex = 0; fpRenderAttach();
    }
  }
  function fpDataPayload(f) {
    var fmt = $('fpDataFmt').value, fc = featureToGeoJSON(f);
    if (fmt === 'csv') return { content: window.Formats.toCSV([fc]), ext: 'csv' };
    if (fmt === 'kml') return { content: window.Formats.toKML([fc]), ext: 'kml' };
    return { content: window.Formats.toGeoJSON([fc]), ext: fmt === 'json' ? 'json' : 'geojson' };
  }
  async function fpDataExport() {
    var f = findFeature(fpFeatureId); if (!f) return;
    var p = fpDataPayload(f);
    var r = await window.desktop.fileSave({ content: p.content, defaultName: safeFileName(f.name || '图元') + '.' + p.ext });
    if (r && r.ok) setStatus('已导出图元数据：' + r.filePath, true);
  }
  function fpDataCopy() {
    var f = findFeature(fpFeatureId); if (!f) return;
    copyPlainText(fpDataPayload(f).content, '已复制图元数据');
  }
  function fpCollectAttr(f) {
    if (!f.attrs) f.attrs = {};
    Object.keys(f.attrs).forEach(function (k) { delete f.attrs[k]; });
    Array.prototype.slice.call($('fpAttrBody').querySelectorAll('tr')).forEach(function (tr, i) {
      var keyEl = tr.querySelector('[data-fp-key]'), valEl = tr.querySelector('[data-fp-val]');
      if (!keyEl || !valEl) return;
      var key = keyEl.value.trim(), val = valEl.value;
      if (i === 0) { if (val) f.name = val; }
      else if (i === 1) { if (val) f.createdAt = Date.parse(val) || f.createdAt; }
      else if (key) f.attrs[key] = val;
    });
  }
  function fpApply(close) {
    var f = findFeature(fpFeatureId); if (!f) return;
    pushHistory();
    // 「显示标注」没被用户改动时保留原值：图元原本没有 labelStyle.show 就不写入，
    // 否则仅改图标样式也会把 f.labelStyle.show 变成 true，地图上凭空多出名称。
    var prevLs = f.labelStyle || {}, showNow = $('fpLabelShow').checked;
    var showChanged = showNow !== fpLabelShowInitial;
    var ls = {
      show: showChanged ? showNow : prevLs.show,
      showUser: showChanged ? true : (prevLs.showUser || undefined),
      font: $('fpLabelFont').value,
      size: Number($('fpLabelSize').value) || 12,
      color: $('fpLabelColor').value,
      template: $('fpLabelTemplate').value,
      halo: $('fpLabelHalo').checked,
      rotation: Number($('fpLabelRotation').value) || 0,
      offsetX: Number($('fpLabelOffsetX').value) || 0,
      offsetY: Number($('fpLabelOffsetY').value) || 0,
      align: fpLabelAlign,
      autoWrap: $('fpLabelWrap').checked,
      flags: Object.assign({}, fpLabelFlags)
    };
    if (ls.show === undefined) delete ls.show;
    if (ls.showUser === undefined) delete ls.showUser;
    if (f.text) ls.text = f.text; else delete ls.text;
    // 与图层「标注」页相同的项直接不写：既避免把图层默认值固化成图元的私有样式，
    // 也让图层以后改字体/字号/颜色/偏移时能继续下发到这些点。
    var lcn = findLayerNode(f.layerId);
    var lbase = Object.assign(defaultLayerLabel(), (lcn && lcn.label) || {});
    var lSize = Number((lcn && lcn.fontSize) || lbase.size || 12);
    var lColor = String(normalizeTextColor((lcn && lcn.fontColor) || lbase.color) || '#ffffff');
    var layerVals = {
      font: lbase.font || 'Microsoft YaHei UI', size: lSize, color: lColor,
      template: lbase.template || '', halo: !!lbase.halo,
      rotation: Number(lbase.rotation) || 0, offsetX: Number(lbase.offsetX) || 0,
      offsetY: Number(lbase.offsetY) || 0, align: lbase.align || 'c', autoWrap: !!lbase.autoWrap
    };
    Object.keys(layerVals).forEach(function (k) { if (ls[k] === layerVals[k]) delete ls[k]; });
    if (ls.flags && JSON.stringify(ls.flags) === JSON.stringify(Object.assign({ bold: false, italic: false, underline: false }, lbase.flags || {}))) delete ls.flags;
    var customKeys = ['font', 'size', 'color', 'template', 'halo', 'rotation', 'offsetX', 'offsetY', 'align', 'autoWrap', 'flags'];
    if (customKeys.some(function (k) { return ls[k] !== undefined; })) ls.user = true; else delete ls.user;
    f.labelStyle = ls;
    // 「文字显示」勾上就固定显示该图元标注，不参与文本聚类隐藏。
    // 同址多载波扇区共用一个站点中心，聚类会把除首个外的载波全隐藏；
    // 以前这里只 refreshFeatureOnMap、不重算聚类，所以勾了文字显示地图依然没字。
    // 写进 labelStyle.pinned 可随项目保存，重开/缩放后依然固定显示。
    var pinNow = !!$('fpLabelShow').checked;
    var pinChanged = ls.pinned !== (pinNow ? true : undefined);
    if (pinNow) { ls.pinned = true; f._labelHidden = false; }
    else delete ls.pinned;
    var lngRaw = $('fpLng').value.trim(), latRaw = $('fpLat').value.trim();
    var lng = lngRaw === '' ? NaN : Number(lngRaw), lat = latRaw === '' ? NaN : Number(latRaw);
    if (isFinite(lng)) f.lng = lng;
    if (isFinite(lat)) f.lat = lat;
    var elev = $('fpElev').value.trim();
    if (elev !== '') {
      var ev = Number(elev); if (isFinite(ev)) { f.elevation = ev; if (!f.attrs) f.attrs = {}; f.attrs['海拔'] = ev; }
    }
    fpCollectAttr(f);
    f.attachments = fpAttachItems.slice();
    if (symbolModalTarget.mode === 'feature' && String(symbolModalTarget.id) === String(f.id)) applySymbol(false, true);
    bumpFeatVer();
    // 标注显示状态变了要重算聚类再整体重绘，否则该图元的 _labelHidden 刚清掉，
    // 下一次聚类/重绘又把它隐藏回去，看起来就是"勾了没反应"。
    if (pinChanged) { applyTextCluster(); redrawAll(); }
    else refreshFeatureOnMap(f);
    renderLayerTree(); renderProperty(); renderAnalysis();
    fpSnapshot = cloneFeature(f);
    setStatus('图元属性已应用：' + (f.name || '未命名'), true);
    if (close) $('featurePropModal').classList.add('hidden');
    else fpFill(f); // 同步信息页坐标 / 标注，避免仍显示旧值
  }
  function fpCancelModal() {
    var f = findFeature(fpFeatureId);
    if (f && fpSnapshot) {
      restoreFeatureFromSnapshot(f, fpSnapshot);
      bumpFeatVer(); refreshFeatureOnMap(f); renderLayerTree(); renderProperty(); renderAnalysis();
      setStatus('已取消图元属性修改', true);
    }
    $('featurePropModal').classList.add('hidden');
    if ($('fpAttachMenu')) $('fpAttachMenu').classList.add('hidden');
  }

  // 图标样式选择器（符号编辑器，支持图标与颜色选择）
  var SYMBOL_DEFAULT_COLOR = '#ea4335';
  var lastSymbolShape = null; // 记住已选图标，切换分组/搜索重建网格后仍保持选中
  var symbolModalTarget = { mode: 'position', id: null }; // 位置导入默认样式 / 点位右键单独改样式
  function symbolDraft() {
    var s = normalizeSymbol(state.posSymbol);
    return s ? Object.assign({}, s) : { shape: 'pin-red', color: SYMBOL_DEFAULT_COLOR, size: 30, opacity: 100, fill: true, rotation: 0, offsetX: 0, offsetY: 0 };
  }
  function symbolLabel(sym) {
    var s = normalizeSymbol(sym);
    return s ? symbolById(s.shape).name : '默认';
  }
  function updatePosSymbolButton() {
    var b = $('posSymbolBtn'); if (!b) return;
    b.textContent = '图标样式：' + symbolLabel(state.posSymbol);
  }
  function symbolPreviewUri(draft) {
    var s = normalizeSymbol(draft);
    if (!s) return null;
    return symbolSvgDataUri(Object.assign({}, s, { size: Math.max(42, Math.min(60, s.size * 1.6)) }));
  }
  function renderSymbolPreview(draft) {
    var box = $('symbolPreview'); if (!box) return;
    var uri = symbolPreviewUri(draft);
    box.innerHTML = uri
      ? '<div class="bm-crosshair"></div><img src="' + uri + '" alt="符号预览">'
      : '<span class="bm-empty-hint">天地图默认点</span>';
  }
  function filteredSymbols() {
    var group = $('symbolGroup') ? $('symbolGroup').value : 'all';
    var kw = ($('symbolSearch') ? $('symbolSearch').value : '').trim().toLowerCase();
    return SYMBOL_SHAPES.filter(function (s) {
      if (group !== 'all' && s.group !== group) return false;
      if (kw && (s.name + ' ' + s.id).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
  }
  function renderSymbolGrid() {
    var grid = $('symbolGrid'); if (!grid) return;
    var list = $('symbolListView') && $('symbolListView').classList.contains('on');
    grid.className = 'bm-grid' + (list ? ' list' : '');
    var items = filteredSymbols();
    grid.innerHTML = items.length ? items.map(function (s) {
      var uri = symbolSvgDataUri({ shape: s.id, color: s.color || SYMBOL_DEFAULT_COLOR, size: 26, opacity: 100, fill: true, rotation: 0 });
      return '<button type="button" class="bm-sym" data-symbol="' + s.id + '" title="' + s.name + '">' +
        '<img src="' + uri + '" alt="' + s.name + '"><span>' + s.name + '</span></button>';
    }).join('') : '<div class="bm-empty-hint">没有匹配的符号</div>';
    var sel = normalizeSymbol(currentSymbolDraft());
    if (sel) markSymbolGrid(sel.shape);
  }
  function markSymbolGrid(shape) {
    document.querySelectorAll('#symbolGrid .bm-sym').forEach(function (b) {
      var on = b.getAttribute('data-symbol') === shape;
      b.classList.toggle('sel', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function currentSymbolDraft() {
    var sel = document.querySelector('#symbolGrid .bm-sym.sel');
    var shape = sel ? sel.getAttribute('data-symbol') : (lastSymbolShape || 'pin-red');
    return {
      shape: shape,
      color: $('symbolColor').value || SYMBOL_DEFAULT_COLOR,
      size: Math.max(8, Math.min(64, Number($('symbolSize').value) || 30)),
      opacity: Math.max(0, Math.min(100, Number($('symbolOpacity').value))),
      fill: !!$('symbolFill').checked,
      rotation: Number($('symbolRotation').value) || 0,
      offsetX: Math.max(-20, Math.min(20, Number($('symbolOffsetX').value) || 0)),
      offsetY: Math.max(-20, Math.min(20, Number($('symbolOffsetY').value) || 0))
    };
  }
  function setSymbolDraft(d) {
    if (d && d.shape) lastSymbolShape = d.shape;
    $('symbolColor').value = d.color || SYMBOL_DEFAULT_COLOR;
    $('symbolSize').value = d.size || 30;
    $('symbolOpacity').value = typeof d.opacity === 'number' ? d.opacity : 100;
    $('symbolFill').checked = d.fill !== false;
    $('symbolRotation').value = d.rotation || 0;
    $('symbolOffsetX').value = d.offsetX || 0;
    $('symbolOffsetY').value = d.offsetY || 0;
    markSymbolGrid(d.shape);
    renderSymbolPreview(d);
  }
  function openSymbolModal(opts) {
    opts = opts || {};
    symbolModalTarget.mode = opts.mode || 'position';
    symbolModalTarget.id = opts.id || null;
    // 图元属性会把符号编辑器搬进自己的样式页（隐藏标题/页签/按钮）；
    // 图层属性或位置点调用时要搬回 body 并恢复这些部件，否则弹窗会被嵌在隐藏面板里。
    if (symbolModalTarget.mode !== 'feature') {
      var smEl = $('symbolModal'), hostEl = $('fpStyleHost');
      if (smEl && hostEl && smEl.parentElement === hostEl) document.body.appendChild(smEl);
      if (smEl) {
        ['.bm-head', '.bm-tabs', '.bm-actions'].forEach(function (sel) {
          var el = smEl.querySelector(sel); if (el) el.classList.remove('hidden');
        });
      }
    }
    var targetFeature = symbolModalTarget.mode === 'feature' ? findFeature(symbolModalTarget.id) : null;
    var targetLayer = symbolModalTarget.mode === 'layer' ? findLayerNode(symbolModalTarget.id) : null;
    var d = targetFeature ? (normalizeSymbol(targetFeature.symbol) || symbolDraft())
      : (targetLayer ? (normalizeSymbol(targetLayer.symbol) || symbolDraft()) : symbolDraft());
    var head = $('symbolModal').querySelector('.bm-head span:nth-child(2)');
    if (head) head.textContent = targetFeature ? ('图元信息 - ' + (targetFeature.name || '点位'))
      : (targetLayer ? ('图层符号 - ' + targetLayer.name) : '图元信息 - 位置点');
    // 打开时定位到当前图标所在分类，避免切换分类后丢失已选符号
    if ($('symbolGroup')) $('symbolGroup').value = (symbolById(d.shape).group || 'all');
    renderSymbolGrid();
    if ($('symbolSearch')) $('symbolSearch').value = '';
    if ($('symbolAdvanced')) $('symbolAdvanced').classList.add('hidden');
    if ($('symbolGridIconView')) $('symbolGridIconView').classList.add('on');
    if ($('symbolListView')) $('symbolListView').classList.remove('on');
    renderSymbolGrid();
    setSymbolDraft(d);
    $('symbolModal').classList.remove('hidden');
  }
  function applySymbol(close, skipHistory) {
    var d = currentSymbolDraft();
    if (symbolModalTarget.mode === 'feature') {
      var f = findFeature(symbolModalTarget.id);
      if (!f) { setStatus('图元已不存在，无法应用样式', false); if (close) $('symbolModal').classList.add('hidden'); return; }
      if (!skipHistory) pushHistory();
      f.symbol = normalizeSymbol(d);
      bumpFeatVer();
      refreshFeatureOnMap(f); renderLayerTree(); renderProperty(); renderAnalysis();
      setStatus(f.symbol ? ('图元图标样式已设为：' + symbolLabel(f.symbol)) : '图元图标样式已恢复默认', true);
    } else if (symbolModalTarget.mode === 'layer') {
      var cn = findLayerNode(symbolModalTarget.id);
      if (!cn) { setStatus('图层已不存在，无法应用符号', false); if (close) $('symbolModal').classList.add('hidden'); return; }
      if (!skipHistory) pushHistory();
      cn.symbol = normalizeSymbol(d);
      cn.lastModified = Date.now();
      syncLayerSymbolToFeatures(cn);
      redrawAll(); renderLayerTree();
      // 图层属性弹窗开着时同步样式页的当前符号
      if (String(state.layerPropTarget) === String(cn.id) && lppSymbolDraft !== null) {
        lppSetSymbolDraft(cn.symbol);
        lppRenderSymbolPreview();
      }
      setStatus('图层「' + cn.name + '」符号已设为：' + symbolLabel(cn.symbol), true);
    } else {
      state.posSymbol = normalizeSymbol(d);
      updatePosSymbolButton();
      setStatus(state.posSymbol ? ('位置图标样式已设为：' + symbolLabel(state.posSymbol)) : '位置图标样式已恢复默认', true);
    }
    if (close) $('symbolModal').classList.add('hidden');
  }
  function confirmSymbol() { applySymbol(true); }
  function posConfirm() {
    var pi = state.posImport || {};
    // 文本框里有新内容时，以粘贴内容为准；只有文本框为空才使用之前读入的文件表格
    var pasted = $('posText').value || '';
    var matrix = pasted.trim() ? posMatrixFromText(pasted) : (pi.rows && pi.rows.length ? pi.rows : []);
    var parsed = posParseMatrix(matrix);
    if (!parsed.points.length) {
      setPosWarn('未识别到有效位置，请检查模板表头：名称,经度,纬度；或确认经纬度数值正确', false);
      return;
    }
    // 每次导入都新建一个「位置图层」，把点挂到该图层下，方便在图层树里直接找到和管理
    pushHistory(); // 早于图层/总开关改动，撤销后整层和点一起消失
    state.layers.vectorVisible = true; // 确保矢量总开关打开，否则新图层的点不显示
    var usedNames = {};
    state.layers.customNodes.forEach(function (c) { usedNames[c.name] = true; });
    var layerName = '位置图层', seq = 2;
    while (usedNames[layerName]) { layerName = '位置图层 ' + seq++; }
    var targetCn = newLayerNode('layer', layerName, null, { history: false });
    targetCn.visible = true;
    targetCn.open = true;
    state.layers.activeLayerId = targetCn.id;
    var pts = parsed.points;
    var sym = normalizeSymbol(state.posSymbol);
    if (!sym) sym = { shape: 'pin-red', color: '#ea4335', size: 30, opacity: 100, fill: true, rotation: 0, offsetX: 0, offsetY: 0 };
    var minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
    if (state.features.length + pts.length > state.BIG_DATA_THRESHOLD && !state.canvasMode) enableCanvasMode();
    pts.forEach(function (p) {
      addFeature({ kind: 'point', name: p.name, lng: p.lng, lat: p.lat, layerId: targetCn.id, symbol: sym }, { history: false, silent: true });
      minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
      minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
    });
    applyLayerVisibility();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis();
    if (state.canvasMode) canvasRender();
    if (state.map && minLng <= maxLng) {
      try {
        if (minLng === maxLng && minLat === maxLat) {
          state.map.panTo(new T.LngLat(minLng, minLat));
          if (state.map.setZoom) state.map.setZoom(15);
        } else if (state.map.setViewport) {
          var pad = Math.max((maxLng - minLng) * 0.05, (maxLat - minLat) * 0.05, 0.002);
          state.map.setViewport(new T.LngLatBounds(
            new T.LngLat(minLng - pad, minLat - pad),
            new T.LngLat(maxLng + pad, maxLat + pad)
          ));
        }
      } catch (e) {}
    }
    $('posImportModal').classList.add('hidden');
    $('posText').value = '';
    state.posImport = { rows: null, fileName: '' };
    $('posFileName').textContent = '未选择文件（也可在下方直接粘贴表格内容）';
    setStatus('位置导入完成：已打点 ' + pts.length + ' 个' + (parsed.skipped ? '，跳过 ' + parsed.skipped + ' 行无效数据' : '') + '（图层：' + targetCn.name + '）', true);
  }

  // ---------- 基站专用导入向导 ----------
  function openBSWizard(targetLayerId) {
    $('bsModal').classList.remove('hidden');
    $('bsConfig').classList.add('hidden');
    $('bsPreviewWrap').classList.add('hidden');
    $('bsDoImport').classList.add('hidden');
    $('bsWarn').textContent = '';
    $('bsNewLayerName').value = '';
    state.bsWizard = { table: null, mapping: null, fileName: '', targetLayerId: targetLayerId || null };
    syncBSTargetUI();
  }
  // 导入目标：默认新建图层；从图层右键进入时锁定到该图层，避免误并入别的图层
  function syncBSTargetUI() {
    var tid = state.bsWizard && state.bsWizard.targetLayerId;
    var cn = tid ? findLayerNode(tid) : null;
    var locked = !!(cn && cn.type === 'layer');
    state.bsWizard.targetLayerId = locked ? cn.id : null;
    var lockEl = $('bsTargetLocked');
    lockEl.classList.toggle('hidden', !locked);
    if (locked) lockEl.textContent = '将导入到图层「' + cn.name + '」（由图层右键进入，目标已锁定）';
    ['bsModeNew', 'bsModeMerge', 'bsNewLayerName'].forEach(function (id) {
      var el = $(id); if (el) el.disabled = locked;
    });
    if (locked) {
      $('bsModeMerge').checked = true;
    } else {
      $('bsModeNew').checked = true;
      var act = findLayerNode(state.layers.activeLayerId);
      $('bsTargetName').textContent = act ? act.name : '（无活动图层，将自动新建）';
    }
  }
  function bsDefaultLayerName(srcName) {
    var s = state.bsWizard.fileName || srcName || '';
    var base = String(s).split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim();
    if (!base || /^sheet\d+$/i.test(base) || base === '粘贴内容') base = '基站图层';
    if (base.length > 40) base = base.slice(0, 40) + '…';
    var used = state.layers.customNodes.map(function (c) { return c.name; });
    var nm = base, i = 2;
    while (used.indexOf(nm) >= 0) nm = base + ' (' + (i++) + ')';
    return nm;
  }
  // 导出统一模板：10 列表头 + 两行示例，UTF-8 BOM 保证 Excel 打开中文不乱码
  var BS_TEMPLATE_CSV = '\ufeff基站名称,经度,纬度,方位角,频段,PCI,CGI,运营商,波束宽度(°),挂高/海拔\r\n'
    + '示例宏站-南昌八一广场-D3-1,115.853241,28.685801,30,D3,12,460-00-914811-141,中国移动,65,35\r\n'
    + '示例室分-某酒店indr1,115.874400,28.653680,0,E1,318,460-00-967780-138,中国移动,360,0\r\n';
  async function exportBSTemplate() {
    try {
      var r = await window.desktop.fileSave({
        content: BS_TEMPLATE_CSV,
        defaultName: '统一基站导入模板.csv',
        filters: [
          { name: 'CSV 表格（Excel 可直接打开）', extensions: ['csv'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      });
      if (!r || !r.ok) return; // 用户取消，不提示
      setBswWarn('模板已导出：' + r.filePath, true);
      setStatus('基站导入模板已导出：' + r.filePath, true);
    } catch (err) {
      setBswWarn('模板导出失败：' + (err && err.message ? err.message : err), false);
    }
  }
  async function bsPickFile() {
    var r = await window.desktop.fileOpen();
    if (!r || !r.ok) return;
    if (r.msg) { setBswWarn(r.msg, false); return; }
    state.bsWizard.fileName = r.filePath || '';
    $('bsFileName').textContent = r.filePath || '已选择文件';
    if (r.isTable && Array.isArray(r.rows)) {
      // xlsx：主进程已解析为行列矩阵
      parseBSMatrix(r.rows, r.sheet || 'Sheet1');
    } else {
      // CSV / TXT：读入后直接按统一模板解析，免去再点一次「解析表格」
      var text = r.content || '';
      $('bsText').value = text;
      if (!text.trim()) { setBswWarn('文件为空', false); return; }
      var table = window.TableKit.parseTable(text);
      applyBSTable(table, r.filePath || '文件');
    }
  }
  function bsParseText() {
    var text = $('bsText').value.trim();
    if (!text) { setBswWarn('请先粘贴表格内容或选择文件', false); return; }
    var table = window.TableKit.parseTable(text);
    applyBSTable(table, '粘贴内容');
  }
  function parseBSMatrix(rows, sheet) {
    if (!rows || !rows.length) { setBswWarn('表格为空', false); return; }
    var head = rows[0].map(function (v, i) { return String(v || '').trim() || ('列' + (i + 1)); });
    var table = { headers: head, rows: rows.slice(1), hasHeader: true, delimiter: '' };
    applyBSTable(table, sheet || 'Excel');
  }
  function applyBSTable(table, srcName) {
    if (!table.headers.length || !table.rows.length) { setBswWarn('未识别到有效数据', false); return; }
    var mapping = window.TableKit.guessMapping(table.headers);
    state.bsWizard.table = table;
    state.bsWizard.mapping = mapping;
    // 渲染列映射下拉
    var opts = table.headers.map(function (h, i) { return '<option value="' + i + '">' + escHtml(h) + '</option>'; }).join('') +
      '<option value="-1">（不使用）</option>';
    $('bsFields').innerHTML = window.TableKit.FIELDS.map(function (f) {
      var select = '<select data-bsfield="' + f.key + '">' + opts + '</select>';
      return '<div class="bs-field"><label class="' + (f.required ? 'req' : '') + '">' + f.label + '</label>' + select + '</div>';
    }).join('');
    $$('#bsFields select').forEach(function (sel) {
      var mk = sel.getAttribute('data-bsfield'), mv = mapping[mk];
      sel.value = String(mv == null ? -1 : mv);
      sel.addEventListener('change', function () {
        state.bsWizard.mapping[sel.getAttribute('data-bsfield')] = Number(sel.value);
        refreshBSPreview();
      });
    });
    var uni = window.TableKit.isUnifiedTemplate(table.headers);
    $('bsParseInfo').textContent = '共 ' + table.rows.length + ' 行 · ' + table.headers.length + ' 列 · ' + (srcName || '') +
      (uni ? ' · 已按统一模板识别' : '');
    if (!$('bsNewLayerName').value.trim()) $('bsNewLayerName').value = bsDefaultLayerName(srcName);
    $('bsConfig').classList.remove('hidden');
    refreshBSPreview();
    setBswWarn(uni ? '已按统一模板自动识别列（无需手工挑列），核对数量后点「导入到图层」' : '列已自动识别，请核对后导入', true);
  }
  function bsParams() {
    return {
      srcCrs: $('bsSrcCrs').value,
      beamwidth: Number($('bsBeam').value) || 65,
      radius: Number($('bsRadius').value) || 350,
      colorMode: $('bsColorMode').value,
      makeSector: $('bsMakeSector').checked,
      addStation: $('bsAddStation').checked
    };
  }
  function refreshBSPreview() {
    var t = state.bsWizard.table, map = state.bsWizard.mapping;
    if (!t || !map) return;
    var errs = window.TableKit.validateMapping(map, t.headers);
    if (errs.length) {
      $('bsWarn').textContent = errs.join('；');
      $('bsDoImport').classList.add('hidden');
      $('bsPreviewWrap').classList.add('hidden');
      return;
    }
    var p = bsParams();
    var built = window.TableKit.buildFeatures(t, map, p);
    state.bsWizard.built = built;
    // 预览前 8 行原始数据 + 转换后坐标
    var show = t.rows.slice(0, 8);
    var headHtml = '<tr>' + t.headers.map(function (h) { return '<th>' + escHtml(h) + '</th>'; }).join('') + '</tr>';
    var rowsHtml = show.map(function (row) {
      return '<tr>' + row.map(function (v) { return '<td>' + escHtml(v) + '</td>'; }).join('') + '</tr>';
    }).join('');
    $('bsPreview').innerHTML = headHtml + rowsHtml;
    $('bsPreviewWrap').classList.remove('hidden');

    var stationCount = built.items.filter(function (it) { return it.feature.role === 'station'; }).length;
    var sectorCount = built.items.filter(function (it) { return it.feature.role === 'sector'; }).length;
    var info = '将生成 ' + stationCount + ' 个站点';
    if (sectorCount) info += ' · ' + sectorCount + ' 个扇区';
    if (built.skipped) info += ' · 跳过 ' + built.skipped + ' 行无效坐标';
    if (built.converted) info += ' · 已转换 ' + built.converted + ' 个坐标';
    if (built.items.length > 8000) info += ' · 大数据将自动启用高性能渲染（拖动流畅）；站点密集时扇区会在放大后显示';
    // CGI 体检：栅格「采样来源」只认 CGI。缺了不会导入失败，而是静默关联不上，必须提前讲清。
    var cg = built.cgi || { total: 0, ok: 0, bad: 0, synth: 0 };
    var cgMiss = cg.total ? (cg.total - cg.ok) : 0;
    if (cg.total) {
      info += ' · CGI 可用 ' + cg.ok + '/' + cg.total;
      if (cg.synth) info += '（' + cg.synth + ' 个由 gNBID+CellID 拼出）';
      if (cgMiss) info += ' · ' + cgMiss + ' 个无法关联栅格';
    }
    $('bsPreviewInfo').textContent = info;
    $('bsDoImport').classList.toggle('hidden', built.items.length === 0);
    if (!built.items.length) {
      setBswWarn('没有可导入的要素，请检查列映射', false);
    } else if (cg.total && cgMiss / cg.total > 0.1) {
      setBswWarn('注意：' + cgMiss + ' / ' + cg.total + ' 个小区没有可用的 CGI' +
        (cg.bad ? '（其中 ' + cg.bad + ' 个是 NC-001 这类占位符或格式不对）' : '（该列为空）') +
        '。导入后这些小区不会与弱覆盖栅格的采样来源连上；补上 CGI（460-00-gNBID-CellID）或 gNBID/CellID 两列即可解决。', false);
    } else {
      setBswWarn('预览正常，点击「导入到图层」完成', true);
    }
  }
  function doBSImport() {
    var built = state.bsWizard.built;
    if (!built || !built.items.length) { setBswWarn('没有可导入的要素', false); return; }
    // 关联栅格的前置条件：扇区要有 CGI。缺失比例高时先问一句，避免导入完才发现点栅格没反应。
    var cg = built.cgi;
    if (cg && cg.total) {
      var miss = cg.total - cg.ok;
      if (miss > 0 && miss / cg.total > 0.1) {
        var okGo = window.confirm('这批基站里 ' + miss + ' / ' + cg.total + ' 个小区没有可用的 CGI。\n\n' +
          '导入后它们不会与弱覆盖栅格的采样来源关联（点栅格时显示「工参无记录」）。\n\n' +
          '解决办法：在表里补一列 CGI（格式 460-00-gNBID-CellID），或补 gNBID / CellID 两列由程序自动拼。\n\n' +
          '仍然导入吗？');
        if (!okGo) return;
      }
    }
    var p = bsParams();
    pushHistory(); // 早于新建图层、基站根容器、归属调整与要素写入
    // 决定导入目标图层：右键入口锁定 > 用户选择（新建 / 合并到当前）> 兜底新建
    var tid = state.bsWizard.targetLayerId;
    var targetCn = tid ? findLayerNode(tid) : null;
    if (!targetCn && $('bsModeMerge') && $('bsModeMerge').checked) {
      targetCn = findLayerNode(state.layers.activeLayerId);
    }
    if (!targetCn) {
      var nm = ($('bsNewLayerName').value || '').trim() || bsDefaultLayerName('');
      targetCn = newLayerNode('layer', nm, ensureBsRootLayer().id, { history: false });
    }
    // 无论是新建、合并还是右键入口导入，基站图元统一归属「我的基站图层」
    if (!targetCn.bsRoot && String(targetCn.parentId || '') !== String(state.layers.bsRootId)) {
      targetCn.parentId = ensureBsRootLayer().id;
    }
    var targetId = targetCn.id;
    // 「不区分频段」导入的图层打标记：后续频段配色统一时跳过，保持整层单色
    targetCn.uniformColor = !!(state.bsWizard && state.bsWizard.uniformColor);
    state.layers.activeLayerId = targetId;
    var count = 0, minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
    // 过滤出真正要导入的要素，避免对整表做 O(n²) 的逐条全量刷新
    var toAdd = built.items.filter(function (it) {
      var role = it.feature.role;
      return !(role === 'sector' && !p.makeSector) && !(role === 'station' && !p.addStation);
    });
    // 超过阈值自动切换 Canvas 渲染模式：不创建天地图原生叠层，改用批量 canvas 绘制，
    // 保证数万要素时拖动/缩放流畅。小数据量仍走原生叠层以保留完整点选交互。
    if (state.features.length + toAdd.length > state.BIG_DATA_THRESHOLD && !state.canvasMode) {
      enableCanvasMode();
    }
    // 先批量 silent 添加（canvas 模式下 drawFeature 自动跳过原生绘制），最后统一刷新一次 UI
    toAdd.forEach(function (it) {
      var f = it.feature;
      f.layerId = targetId;
      addFeature(f, { history: false, silent: true });
      if (f.role === 'station' && typeof f.lng === 'number') {
        minLng = Math.min(minLng, f.lng); maxLng = Math.max(maxLng, f.lng);
        minLat = Math.min(minLat, f.lat); maxLat = Math.max(maxLat, f.lat);
      }
      count++;
    });
    applyLayerVisibility();
    refreshFeatures(); renderLayerTree(); renderProperty(); renderAnalysis();
    $('bsModal').classList.add('hidden');
    $('bsText').value = '';
    openLeftTab('layers');
    // 导入后自动缩放到站点范围，让扇区可见
    if (count && minLng <= maxLng && state.map) {
      try {
        var pad = 0.004;
        var bounds = new T.LngLatBounds(
          new T.LngLat(minLng - pad, minLat - pad),
          new T.LngLat(maxLng + pad, maxLat + pad)
        );
        if (state.map.setViewport) state.map.setViewport(bounds);
        else state.map.panTo(bounds.getCenter());
      } catch (e) {}
    }
    // 新导入的图层也对齐到同一套频段色表，避免与已有图层撞色；全向室分扇区缩到 50%
    autoIndoorSectorScale();
    unifyBandColors(true);
    if (state.canvasMode) canvasRender();
    renderBandLegend();
    var modeTip = state.canvasMode ? ' · 高性能渲染已启用（拖动流畅；放大后显示扇区）' : '';
    setStatus('已导入基站：' + count + ' 个图元 → 图层「' + targetCn.name + '」' + (built.converted ? '（已转换 ' + built.converted + ' 个坐标）' : '') + modeTip, true);
  }
  // ---------- 南昌基站总表导入（用户自己选文件路径） ----------
  function openNcQuickModal() {
    state.ncFiles = { '5g': null, '4g': null };
    $('nc5gPath').textContent = '未选择';
    $('nc4gPath').textContent = '未选择';
    $('ncQuickStatus').textContent = '';
    $('ncQuickModal').classList.remove('hidden');
  }
  async function pickNcFile(kind) {
    var r = await window.desktop.fileOpen({ allFilesFirst: true });
    if (!r || !r.ok) return;
    if (r.msg) { $('ncQuickStatus').textContent = r.msg; return; }
    state.ncFiles[kind] = r;
    $(kind === '5g' ? 'nc5gPath' : 'nc4gPath').textContent = r.filePath || '已选择文件';
    $('ncQuickStatus').textContent = '';
  }
  function mergeBSTables(a, b) {
    if (!a) return b;
    if (!b) return a;
    return { headers: a.headers.slice(), rows: a.rows.concat(b.rows), hasHeader: true, delimiter: '' };
  }
  async function tableFromPickedFile(r, name) {
    if (r.isTable && Array.isArray(r.rows) && r.rows.length) {
      var head = r.rows[0].map(function (v, j) { return String(v == null ? '' : v).trim() || ('列' + (j + 1)); });
      return { headers: head, rows: r.rows.slice(1), hasHeader: true, delimiter: '' };
    }
    var text = r.content || '';
    if (r.tooLarge) {
      var big = await readLargePath(r.filePath);
      if (!big || !big.ok) throw new Error((big && big.msg) || '大文件读取失败');
      text = big.content || '';
    }
    if (!text.trim()) throw new Error('文件为空：' + name);
    return window.TableKit.parseTable(text);
  }
  async function loadNcFiles() {
    var picked = ['5g', '4g'].filter(function (k) { return state.ncFiles[k]; });
    if (!picked.length) { $('ncQuickStatus').textContent = '请先选择 5G 或 4G 总表文件'; return; }
    var bandOn = (document.querySelector('input[name="ncSplitBand"]:checked') || {}).value === 'yes';
    var typeOn = (document.querySelector('input[name="ncSplitType"]:checked') || {}).value === 'yes';
    var loadBtn = $('ncQuickLoad'), cancelBtn = $('ncQuickCancel');
    loadBtn.disabled = true; cancelBtn.disabled = true;
    var savedColorMode = $('bsColorMode').value;
    try {
      for (var i = 0; i < picked.length; i++) {
        var kind = picked[i], r = state.ncFiles[kind];
        var label = kind.toUpperCase();
        var name = r.filePath || (label + '总表');
        var groups = [];
        // 原始工参 xlsb：用内置 xlsx 引擎按前期模板口径转成宏站/室分两张统一模板（无需外部环境）
        if (extOf(r.filePath || '') === '.xlsb') {
          $('ncQuickStatus').textContent = '正在转换原始总表 ' + name + ' …';
          await new Promise(function (res) { setTimeout(res, 20); });
          var cv = await window.desktop.ncRawConvert({ filePath: r.filePath, kind: kind });
          if (!cv || !cv.ok) throw new Error((cv && cv.msg) || '原始表转换失败');
          var tm = await readLargePath(cv.macro), ti = await readLargePath(cv.indoor);
          if (!tm || !tm.ok || !ti || !ti.ok) throw new Error('转换结果读取失败');
          var tableM = window.TableKit.parseTable(tm.content);
          var tableI = window.TableKit.parseTable(ti.content);
          // 区分宏站室分 = 拆成两层层；不区分 = 合并成一层，直接以「5G / 4G」命名
          groups = typeOn
            ? [{ name: label + '宏站', table: tableM }, { name: label + '室分', table: tableI }]
            : [{ name: label, table: mergeBSTables(tableM, tableI) }];
        } else {
          // 已是统一模板 / Excel：一个文件一个图层（按波束宽度判断宏站或室分）
          $('ncQuickStatus').textContent = '正在读取 ' + name + ' …';
          await new Promise(function (res) { setTimeout(res, 20); });
          var table = await tableFromPickedFile(r, name);
          var bwCol = table.headers.findIndex(function (h) { return String(h).indexOf('波束') >= 0; });
          var indoorFile = bwCol >= 0 && table.rows.length && Number(table.rows[0][bwCol]) === 360;
          groups = [{
            name: typeOn ? (label + (indoorFile ? '室分' : '宏站')) : label,
            table: table
          }];
        }
        for (var j = 0; j < groups.length; j++) {
          var g = groups[j];
          if (!g.table || !g.table.rows.length) continue;
          $('ncQuickStatus').textContent = '正在生成图层：' + g.name + ' …';
          await new Promise(function (res) { setTimeout(res, 20); });
          // 区分频段 = 按频段配色；不区分 = 整层统一单色（与运营商无关）
          $('bsColorMode').value = bandOn ? 'mobile' : 'uniform';
          var mapping = window.TableKit.guessMapping(g.table.headers);
          var built = window.TableKit.buildFeatures(g.table, mapping, bsParams());
          if (!built || !built.items.length) throw new Error('没有可导入的图元：' + g.name);
          // 复用导入向导的落地逻辑：新建图层、大数据自动 canvas、缩放定位、频段配色统一
          state.bsWizard = {
            table: g.table, mapping: mapping, built: built, fileName: name, targetLayerId: null,
            uniformColor: !bandOn
          };
          $('bsModeNew').checked = true;
          // 图层名按「5G宏站/5G室分/4G宏站/4G室分」，不区分宏站室分时直接叫「5G」「4G」；
          // 不能用 bsDefaultLayerName，
          // 它优先取 state.bsWizard.fileName（原始工参文件名），会覆盖这里传入的分组名。
          var used = state.layers.customNodes.map(function (c) { return c.name; });
          var nm = g.name, seq = 2;
          while (used.indexOf(nm) >= 0) nm = g.name + ' (' + (seq++) + ')';
          $('bsNewLayerName').value = nm;
          doBSImport();

          // 总表生成的图层先不勾选、不展开，加载好即可，由用户自己决定看哪个
          var created = findLayerNode(state.layers.activeLayerId);
          if (created) {
            created.visible = false;
            created.open = false;
            // 图层未勾选时清单里的图元也默认不勾选，由用户逐个勾选查看
            layerFeaturesDeep(created.id).forEach(function (f) { f.visible = false; });
            applyLayerVisibility();
            renderLayerTree();
          }
        }
      }
      $('ncQuickModal').classList.add('hidden');
    } catch (e) {
      var err = '生成图层失败：' + (e && e.message ? e.message : e);
      $('ncQuickStatus').textContent = err; setStatus(err, false);
    } finally {
      $('bsColorMode').value = savedColorMode;
      loadBtn.disabled = false; cancelBtn.disabled = false;
      if (window.desktop.ncRawCleanup) window.desktop.ncRawCleanup();
    }
  }
  // 室内分布（室分）图层：扇区全是 360° 全向圆，或图层名带"室分/室内"字样。
  // 扇区配色图例只展示宏站（室外）的频段构成，室分图层不生成卡片（地图上的扇区颜色照旧保留）。
  function isIndoorSectorLayer(cn, stat) {
    if (stat && stat.total > 0 && stat.omni >= stat.total) return true;
    var nm = cn ? String(cn.name || '') : '';
    return /室分|室内/.test(nm);
  }
  // 图例只列「有代表性」的配色：某频段扇区数少于这个值就不出现在图例里（地图上的颜色照常绘制）。
  // 这些长尾频段往往只有个位数样本，列出来会把图例撑得很长却看不出规律。
  var LEGEND_MIN_COUNT = 100;
  function renderBandLegend() {
    var el = $('bandLegend'); if (!el) return;
    var box = $('blItems'); if (!box) return;
    // 按「当前勾选可见的图层」分别统计扇区：一个图层一张卡片，跟图层树同步。
    // 组顺序与图层树一致；没归属图层的扇区统一放最后一组。
    var groups = [], byId = {};
    state.layers.customNodes.forEach(function (cn) {
      var g = { name: cn.name || '未命名图层', items: {}, order: [], count: 0, key: String(cn.id), cn: cn };
      byId[String(cn.id)] = g;
      groups.push(g);
    });
    // 先对全部扇区（不受频段隐藏影响）统计每层的全向占比，用于判定室分图层
    var omniStat = Object.create(null);
    state.features.forEach(function (f) {
      if (!f || f.role !== 'sector') return;
      var k = String(f.layerId == null ? '' : f.layerId);
      var s = omniStat[k] || (omniStat[k] = { total: 0, omni: 0 });
      s.total++;
      if (Number(f.bs && f.bs.beamwidth) >= 360) s.omni++;
    });
    var orphans = null;
    state.features.forEach(function (f) {
      if (!f || f.role !== 'sector' || !featureVisible(f)) return;
      var g = byId[String(f.layerId == null ? '' : f.layerId)];
      if (!g) {
        if (!orphans) {
          orphans = { name: '未归层扇区', items: {}, order: [], count: 0, key: '', cn: null };
          groups.push(orphans);
        }
        g = orphans;
      }
      var label = sectorBandLabel(f);
      var color = f.style.color;
      var k = label + '|' + color;
      if (!g.items[k]) { g.items[k] = { label: label, color: color, count: 0 }; g.order.push(k); }
      g.items[k].count++;
      g.count++;
    });
    groups = groups.filter(function (g) {
      if (g.count <= 0) return false;
      // 室分图层不进图例（只显示宏站），但它的扇区颜色和可见性完全不受影响
      return !isIndoorSectorLayer(g.cn, omniStat[g.key]);
    });
    if (!groups.length) { el.classList.add('hidden'); return; }
    var bh = state.layers.bandHidden || {}, hiddenN = 0;
    // 已隐藏的频段总数与是否列进图例无关：即使它样本数不足被略去，"全部"按钮也要能出现
    groups.forEach(function (g) {
      g.order.forEach(function (k) { if (bh[g.items[k].label]) hiddenN++; });
    });
    var html = groups.map(function (g) {
      var dropped = [], droppedN = 0;
      var rows = [];
      // 整层只有一个配色（不区分频段）时必须显示，否则小图层会连卡片都消失
      var singleTone = g.order.length === 1;
      g.order.forEach(function (k) {
        var it = g.items[k];
        // 样本数太少的长尾配色不列，但地图上照旧按它自己的颜色绘制
        if (!singleTone && it.count < LEGEND_MIN_COUNT) { dropped.push(it.label + ' ' + it.count); droppedN += it.count; return; }
        var off = !!bh[it.label];
        rows.push('<div class="bl-item' + (off ? ' off' : '') + '" data-band="' + escAttr(it.label) +
          '" title="点击' + (off ? '在地图上显示' : '在地图上隐藏') + '该频段（作用于全部基站图层）">' +
          '<span class="bl-swatch" style="background:' + it.color + '"></span>' +
          '<span class="bl-name">' + escHtml(it.label) + '</span>' +
          '<span class="bl-count">' + it.count + '</span></div>');
      });
      if (!rows.length) return '';
      var foot = dropped.length
        ? '<div class="bl-foot" title="' + escAttr('已略频段：' + dropped.join('、')) + '">另 ' +
          dropped.length + ' 个频段 &lt;' + LEGEND_MIN_COUNT + ' 已略（共 ' + droppedN + ' 个扇区）</div>'
        : '';
      return '<section class="bl-group">' +
        '<div class="bl-group-head" title="' + escAttr(g.name) + ' · 扇区 ' + g.count + '">' +
        '<span class="bl-group-name">' + escHtml(g.name) + '</span>' +
        '<span class="bl-group-count">' + g.count + '</span></div>' +
        '<div class="bl-group-items">' + rows.join('') + foot + '</div></section>';
    }).filter(Boolean).join('');
    if (!html) { el.classList.add('hidden'); return; }
    box.innerHTML = html;
    var rst = $('blReset');
    if (rst) rst.classList.toggle('hidden', hiddenN === 0);
    el.classList.remove('hidden');
  }
  // 图例点击：按"频段标签"全局隐藏/恢复。设置存在 state.layers.bandHidden，
  // 对所有基站图层（含之后导入的）统一生效，并随项目 v3 持久化。
  function toggleBandHidden(label) {
    if (!label) return;
    pushHistory();
    var bh = state.layers.bandHidden || (state.layers.bandHidden = {});
    var off = !bh[label];
    if (off) bh[label] = true; else delete bh[label];
    applyBandFilter();
    setStatus((off ? '已隐藏' : '已显示') + '频段：' + label + '（作用于全部基站图层）', true);
  }
  function resetBandHidden() {
    pushHistory();
    state.layers.bandHidden = {};
    applyBandFilter();
    setStatus('已恢复显示全部频段', true);
  }
  function applyBandFilter() {
    ensureSectorStacks();
    applyLayerVisibility();
    if (state.canvasMode) scheduleCanvasRender(); else syncSelectionOverlay();
    renderBandLegend();
  }
  function setBswWarn(msg, ok) {
    var el = $('bsWarn');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('ok', !!ok);
  }

  // ---------- 面板切换 / 菜单命令 ----------
  function openLeftTab(name) {
    $$('#leftTabs .dtab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-ltab') === name); });
    $$('[data-lpane]').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-lpane') !== name); });
    $('leftDock').classList.remove('collapsed'); $('btnLayerOpen').classList.add('hidden');
    if (name === 'analysis') renderAnalysis();
  }
  function openRightTab(name) {
    $$('#rightTabs .dtab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-rpane') === name); });
    $$('.dock-pane[data-rpane]').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-rpane') !== name); });
    $('rightDock').classList.remove('collapsed');
  }
  // 左面板宽度：拖动分隔条调整并记住（localStorage，不写入项目文件）；双击恢复 300px。
  // 名称长时把面板拉宽，比在 270px 里硬挤更实用。
  var LEFT_DOCK_W = 300, LEFT_DOCK_MIN = 220, LEFT_DOCK_MAX = 680;
  function applyLeftDockWidth(w) {
    var d = $('leftDock'); if (!d) return LEFT_DOCK_W;
    w = Math.max(LEFT_DOCK_MIN, Math.min(LEFT_DOCK_MAX, Math.round(w)));
    d.style.flex = '0 0 ' + w + 'px';
    d.style.width = w + 'px';
    return w;
  }
  function initLeftResizer() {
    var rz = $('leftResizer'), d = $('leftDock');
    if (!rz || !d) return;
    var saved = 0;
    try { saved = parseInt(localStorage.getItem('gm.leftDockW') || '', 10); } catch (e) {}
    if (saved >= LEFT_DOCK_MIN && saved <= LEFT_DOCK_MAX) applyLeftDockWidth(saved);

    var drag = null, raf = 0, want = 0;
    function flush() {
      raf = 0;
      if (!drag) return;
      d.style.flex = '0 0 ' + want + 'px';
      d.style.width = want + 'px';
      // 天地图 Map 没有公开 checkSize，实际方法名是 checkResize（约 0.8ms/次），拖拽时让底图实时跟随宽度
      try { if (state.map && state.map.checkResize) state.map.checkResize(); } catch (e) {}
      syncLocatePin();
    }
    function syncMap() {
      try {
        if (state.map && state.map.checkResize) state.map.checkResize();
        else if (state.map && state.map.getSize) state.map.getSize();
      } catch (e) {}
      if (state.canvasMode) canvasResize();
      scheduleCanvasRender();
      syncLocatePin();
      // checkResize 之后尺寸可能下一帧才完全生效，补一帧
      requestAnimationFrame(syncLocatePin);
    }
    rz.addEventListener('mousedown', function (e) {
      e.preventDefault(); e.stopPropagation();
      drag = { x: e.clientX, w: d.getBoundingClientRect().width };
      rz.classList.add('dragging'); document.body.classList.add('resizing-left');
    });
    window.addEventListener('mousemove', function (e) {
      if (!drag) return;
      want = Math.max(LEFT_DOCK_MIN, Math.min(LEFT_DOCK_MAX, Math.round(drag.w + (e.clientX - drag.x))));
      if (!raf) raf = requestAnimationFrame(flush);
    });
    window.addEventListener('mouseup', function () {
      if (!drag) return;
      drag = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      rz.classList.remove('dragging'); document.body.classList.remove('resizing-left');
      // 松开时以最后一次记录的目标宽度为准：rAF 可能还没落盘，直接读 DOM 会拿到旧值
      var w = want > 0 ? applyLeftDockWidth(want) : Math.round(d.getBoundingClientRect().width);
      want = 0;
      try { localStorage.setItem('gm.leftDockW', String(w)); } catch (e) {}
      syncMap();
    });
    rz.addEventListener('dblclick', function () {
      applyLeftDockWidth(LEFT_DOCK_W);
      try { localStorage.removeItem('gm.leftDockW'); } catch (e) {}
      syncMap();
    });
    // 面板折叠时隐藏拖拽条
    var syncBar = function () {
      rz.classList.toggle('collapsed', d.classList.contains('collapsed'));
    };
    syncBar();
    new MutationObserver(syncBar).observe(d, { attributes: true, attributeFilter: ['class'] });
  }
  function toggleLeftDock(which) {
    var d = $('leftDock');
    if (d.classList.contains('collapsed') || d.querySelector('[data-lpane="' + which + '"]').classList.contains('hidden')) {
      d.classList.remove('collapsed'); openLeftTab(which);
    } else { d.classList.add('collapsed'); $('btnLayerOpen').classList.remove('hidden'); }
  }
  function toggleRightDock() {
    var d = $('rightDock'); d.classList.toggle('collapsed');
    if (!d.classList.contains('collapsed')) openRightTab('props');
  }
  function showInfo(title, html) { $('infoTitle').textContent = title; $('infoBody').innerHTML = html; $('infoModal').classList.remove('hidden'); }

  // 自动升级：启动时静默检查，帮助菜单可手动检查并展示失败原因
  async function checkUpdate(interactive) {
    if (!window.desktop || !window.desktop.updateCheck || state._updating) return;
    state._updating = true;
    try {
      var r = await window.desktop.updateCheck();
      if (!r || !r.ok) {
        if (interactive) window.alert('检查更新失败：' + ((r && (r.msg || r.reason)) || '未配置升级地址'));
        return;
      }
      if (!r.available) {
        if (interactive) window.alert('当前已是最新版本（' + r.currentVersion + '）。');
        return;
      }
      var notes = r.notes ? ('\n\n' + r.notes) : '';
      var date = r.date ? ('（' + r.date + '）') : '';
      if (!window.confirm('发现新版本 ' + r.latestVersion + date + '，当前版本 ' + r.currentVersion + '。' + notes + '\n\n现在下载并安装吗？')) return;
      setStatus('正在下载并安装升级包…', true);
      var a = await window.desktop.updateApply();
      if (!a || !a.ok) {
        window.alert('升级失败：' + ((a && a.msg) || '未知错误'));
        setStatus('升级失败', true);
        return;
      }
      setStatus('版本 ' + a.version + ' 已安装，等待重启', true);
      if (window.confirm('版本 ' + a.version + ' 已安装，重启后生效。现在重启吗？')) {
        await window.desktop.updateRestart();
      }
    } catch (e) {
      if (interactive) window.alert('检查更新异常：' + ((e && e.message) || e));
    } finally {
      state._updating = false;
    }
  }

  function runCmd(cmd) {
    if (cmd.indexOf('src_') === 0) {
      var src = { src_vec: 'tianditu_vec', src_img: 'tianditu_img', src_ter: 'tianditu_ter' }[cmd];
      if (src) { state.config.defaultSource = src; window.desktop.configWrite(state.config); applySource(src); renderLayerTree(); }
      return;
    }
    if (cmd.indexOf('tool_') === 0) { pickTool(cmd.slice(5)); return; }
    if (cmd === 'adminModal' || cmd === 'tab_admin') { openAdminModal(); return; }
    if (cmd.indexOf('tab_') === 0) {
      var p = cmd.slice(4);
      if (p === 'props' || p === 'features') openRightTab(p);
      else openLeftTab(p === 'tools' ? 'tools' : p === 'analysis' ? 'analysis' : 'layers');
      return;
    }
    switch (cmd) {
      case 'new': if (window.confirm('新建项目将清空当前所有要素，确定继续吗？')) { clearAll(); state._projectPath = null; setStatus('已新建项目', true); } break;
      case 'open': openProject(); break;
      case 'save': saveProject(); break;
      case 'saveAs': saveProjectAs(); break;
      case 'assocOn': registerAssoc(); break;
      case 'assocOff': unregisterAssoc(); break;
      case 'import': openImportModal('导入经纬度 / 矢量数据'); break;
      case 'bsImport': openBSWizard(); break;
      case 'ncQuickImport': openNcQuickModal(); break;
      case 'gridImport': openGridImportModal(); break;
      case 'batchImport': openImportModal('批量经纬度定位 / 导入'); break;
      case 'exportGeoJSON': doExport(); break;
      case 'exportKML': doExport('kml'); break;
      case 'exportCSV': doExport('csv'); break;
      case 'exportPng': exportMapImage(); break;
      case 'print': window.desktop.printApp(); break;
      case 'gotoNanchang': flyTo({ lng: START_VIEW.lng, lat: START_VIEW.lat, level: START_VIEW.zoom, name: '南昌' }, false, { noPin: true }); break;
      case 'locate': openLocate(); break;
      case 'measureLocate': openCoordPanel('locate'); break;
      case 'measurePanel': openMeasurePanel(state.measure.tool, false); renderMeasurePanel(); break;
      case 'coordConvert': openCoordPanel('convert'); break;
      case 'zoomIn': if (state.map) state.map.zoomIn(); break;
      case 'zoomOut': if (state.map) state.map.zoomOut(); break;
      case 'zoomAll': zoomAllFeatures(); break;
      case 'coordGrid': toggleCoordGrid(); break;
      case 'northArrow': toggleNorthArrow(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'cut': cutSelected(); break;
      case 'copy': copySelected(); break;
      case 'paste': pasteClipboard(); break;
      case 'deleteSelected':
        var delIds = selectionIdList();
        if (delIds.length > 1) { deleteFeaturesByIds(delIds); break; }
        var i = featureIndex(state.layers.selected); if (i >= 0) removeFeature(i); else setStatus('请先选中一个图元', false); break;
      case 'selectAll':
        if (!state.features.length) { setStatus('暂无要素', false); break; }
        // 按常用地图操作习惯：Ctrl+A 全选当前可见图元（被隐藏的图层 / 频段不参与）
        applySelectionIds(state.features.filter(function (f) { return featureVisible(f) && sectorBandShown(f); }).map(function (f) { return f.id; }), false);
        break;
      case 'clear': if (window.confirm('确定清空所有要素吗？')) clearAll(); break;
      case 'layerNew': ctxTarget = { kind: 'tree' }; ctxNewNode('layer'); break;
      case 'layerNewGroup': ctxTarget = { kind: 'tree' }; ctxNewNode('group'); break;
      case 'layerProp': openLayerProp(null, 'info'); break;
      case 'layerStyle': openLayerProp(null, 'style'); break;
      case 'layerAttrTable': openAttrTable(state.layers.selectedLayerId || state.layers.activeLayerId); break;
      case 'layerToggleText': toggleLayerText(); break;
      // 底图注记（天地图 cva/cia/cta 层）里自带地名与 POI 名称，和自己图层画的标注容易重名叠字。
      // 给一个一键开关，不必再到图层树里逐级找子图层。
      case 'toggleBaseLabels':
        state.layers.subLabels = state.layers.subLabels === false;
        applyLayerVisibility(); renderLayerTree();
        setStatus('底图地名注记已' + (state.layers.subLabels ? '显示' : '隐藏（只保留自己图层的标注）'), true);
        break;
      case 'unifyBandColors': unifyBandColors(false); break;
      case 'layerZoomActive': zoomToLayer(state.layers.activeLayerId); break;
      case 'layerDelete': deleteCurrent(); break;
      case 'toggleLayerPanel': toggleLeftDock('layers'); break;
      case 'toggleAdminPanel': toggleLeftDock('admin'); break;
      case 'toggleToolboxPanel': toggleLeftDock('tools'); break;
      case 'toggleAnalysisPanel': toggleLeftDock('analysis'); break;
      case 'toggleRightPanel': toggleRightDock(); break;
      case 'toggleTaskList': $('taskPanel').classList.toggle('hidden'); break;
      case 'fmtDegree': setCoordFormat('deg'); break;
      case 'fmtDM': setCoordFormat('dm'); break;
      case 'fmtDMS': setCoordFormat('dms'); break;
      case 'toggleStatusBar': state.config.statusVisible = state.config.statusVisible === false; window.desktop.configWrite(state.config); applyStatusVisibility(); break;
      case 'fullscreen': toggleFullscreen(); break;
      case 'finishDraw': finishDraw(); break;
      case 'cancelDraw': cancelDraw(); break;
      case 'tdtKey': openSettings('general'); setTimeout(function () { var el = $('tkInput'); if (el) { el.focus(); el.select(); } }, 60); break;
      case 'amapKey': openSettings('general'); setTimeout(function () { var el = $('amapKeyInput'); if (el) { el.focus(); el.select(); } }, 60); break;
      case 'styleDefault': openSettings('style'); break;
      case 'gridSettings': toggleCoordGrid(); setStatus('经纬网间距随视野自动调整', true); break;
      case 'clearCache': clearCache(); break;
      case 'workspace': openSettings('general'); break;
      case 'advancedTools': showInfo('高级工具说明', '<p>等高线生成、高程重构、矢量拓扑转换、数据纠偏、七参数计算等高级工具需要专业栅格 / 高程数据或服务端计算，不属于当前纯本地合规版本的范围。</p><p>本软件已实现这些工具中最常用的本地部分：经纬度 / CGCS2000 XY 坐标定位、高斯投影正反算（CGCS2000 / WGS84 / 西安80 / 北京54，3 / 6 度带）、测量距离 / 面积 / 方位角 / 夹角（椭球距离、分段表、标注、保存与复制）、要素统计、中心点计算、批量坐标导入、GeoJSON / KML / CSV 互转。</p><p class="hint">如后续接入自有数据与本地计算模块，可在本面板继续扩展，不会引入第三方在线瓦片缓存。</p>'); break;
      case 'analysisLength':
        var l = 0; state.features.forEach(function (f) { if ((f.kind === 'line' || f.kind === 'arrow') && f.points) l += window.Geo.pathLength(f.points); });
        setStatus('线要素总长度：' + formatLength(l), true); openLeftTab('analysis'); break;
      case 'analysisArea':
        var a = 0; state.features.forEach(function (f) { if ((f.kind === 'polygon' || f.kind === 'rect' || f.kind === 'circle') && f.points) a += window.Geo.polygonArea(f.points); });
        setStatus('面要素总面积：' + formatArea(a), true); openLeftTab('analysis'); break;
      case 'analysisCenter': analysisCenter(); break;
      case 'bufferInfo': showInfo('缓冲区分析', '<p>缓冲区分析需要对每个矢量要素按指定距离生成外扩多边形，并可进一步做相交、合并、裁剪等拓扑运算。</p><p>当前本地版提供点 / 线 / 面标绘、测距测面、中心点与统计功能；缓冲区与拓扑运算保留为后续扩展点。</p>'); break;
      case 'overlayInfo': showInfo('相交 / 合并 / 裁剪', '<p>相交、合并、裁剪属于矢量拓扑分析。当前版本支持通过右键菜单的「视图裁剪」按当前视野裁剪要素，并支持复制 / 粘贴 / 删除 / 图层排序。</p>'); break;
      case 'routeInfo': showInfo('路径规划说明', '<p>路径规划需要接入合规的路径服务与路网数据。当前版本通过天地图地名搜索提供城市 / 地点定位，可先在搜索框输入目的地，再使用点标注记录途经点。</p>'); break;
      case 'focusSearch': var si = $('topSearchInput'); if (si) { si.focus(); si.select(); } break;
      case 'checkUpdate': checkUpdate(true); break;
      case 'about': showInfo('关于 MobileMap', '<p><b>MobileMap v1.0 · 桌面本地版</b></p><p>基于 Electron + 天地图 JS API 4.0 / 高德 JS API 2.0 构建，采用移动地图工作台布局，把地图浏览、图层管理、空间量算、数据编辑和成果导出集中在同一个桌面界面中。</p><p>功能：三底图切换、五模式搜索（定位 / 分类 / 路径 / 公交 / 行政区划 / 收藏）、经纬度与 CGCS2000 高斯 XY 坐标定位、投影正反算、测量距离 / 面积 / 方位角 / 夹角（单位切换、椭球距离、分段表、地图标注、保存为矢量、复制结果）、点 / 线 / 矩形 / 圆 / 面 / 箭头标注、坐标拾取与三坐标系转换、基站表导入与频段分色扇区、图层树与右键菜单、图元属性、撤销重做、导入导出、要素统计、经纬网与指北针。</p><p>行政边界：按名称 / 代码查询天地图官方行政区划，国家→省→市→区县→乡镇逐级下钻，可把轮廓加载为矢量面图层并分类配色、显示名称。</p><p class="hint">合规：底图与行政边界数据均来自天地图 / 高德官方服务；不内置任何密钥，首次使用请在「设置」中填写自己的 Key；不缓存第三方瓦片，不依赖后端。</p>'); break;
      case 'manual': showInfo('使用说明', '<h4>快速上手</h4><p>① 在「地图」菜单选择底图，必要时在「天地图密钥设置」中填入自己的 Key。</p><p>② 用工具栏「导入」组读取基站表、经纬度表、栅格表或矢量文件。</p><p>③ 用「标注」组绘制点、线、矩形、圆、面和箭头；用「元素选取」组进行点选、框选和多边形选择。</p><p>④ 在左侧图层树右键图层，可重命名、分组、设置样式、打开属性表、裁剪、导出或另存图层。</p><p>⑤ 点击「帮助 → 快捷键」查看完整按键列表；程序目录中的「使用说明.txt」包含更详细的操作步骤和注意事项。</p>'); break;
      case 'shortcuts': showInfo('快捷键', '<h4>文件 / 编辑</h4><p><code>Ctrl+N</code> 新建　<code>Ctrl+O</code> 打开　<code>Ctrl+S</code> 保存　<code>Ctrl+Shift+S</code> 另存为　<code>Ctrl+P</code> 打印</p><p><code>Ctrl+Z</code> 撤销　<code>Ctrl+Y</code> 重做　<code>Ctrl+C/X/V</code> 复制 / 剪切 / 粘贴　<code>Delete</code> 删除</p><p class="hint">另存为的 .gmproj（整个项目）/ .gmlyr（单个图层）注册关联后可直接双击打开。</p><h4>视图 / 搜索</h4><p><code>Ctrl+F</code> 聚焦搜索　<code>Ctrl+A</code> 全选可见图元　<code>F5</code> 清除缓存　<code>F11</code> 全屏</p><p><code>Delete / Backspace</code> 删除选中　<code>Ctrl+D</code> 删除当前图层/图元　<code>Ctrl+U</code> 清空　<code>Shift+O/P/S/A</code> 样式 / 属性 / 标注字段 / 图层文字</p><h4>绘图</h4><p><code>Esc</code> 取消绘制　双击结束折线 / 多边形 / 测距 / 测面</p>'); break;
      case 'compliance': showInfo('合规说明', '<p>1. 底图使用天地图官方 API 与 Web 服务，Key 由用户自行申请并仅保存在本机配置目录。</p><p>2. 本软件不缓存、不分发、不预下载天地图瓦片；离线模式仅表示数据编辑在本地完成。</p><p>3. 行政区划名称、代码与轮廓均来自天地图官方行政区划服务，按需在线查询、不缓存不分发；港澳台按国家主权表述正确显示（中国香港 / 中国澳门 / 中国台湾）。</p><p>4. 文件导出使用 GeoJSON / KML / CSV 等标准开放格式，CGCS2000 / WGS-84 坐标。</p>'); break;
      default: setStatus('命令尚不可用：' + cmd, false);
    }
  }
  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
    } catch (e) { setStatus('当前环境不支持全屏', false); }
  }
  // 地图专用全屏：只把地图工作区（#stage）填满整屏，工具栏/侧栏自动隐藏；再点或 Esc 退出
  function toggleMapFullscreen() {
    try {
      var stage = $('stage'); if (!stage) return;
      if (document.fullscreenElement === stage) document.exitFullscreen();
      else if (document.fullscreenElement) document.exitFullscreen().then(function () { stage.requestFullscreen(); }).catch(function () { stage.requestFullscreen(); });
      else stage.requestFullscreen();
    } catch (e) { setStatus('当前环境不支持全屏', false); }
  }
  function onMapFullscreenChange() {
    var btn = $('mapFullBtn'); if (!btn) return;
    var on = !!(document.fullscreenElement && document.fullscreenElement.id === 'stage');
    var ico = btn.querySelector('.mf-ico'), txt = btn.querySelector('.mf-txt');
    if (ico) ico.textContent = on ? '⤡' : '⛶';
    if (txt) txt.textContent = on ? '退出全屏' : '全屏';
    btn.title = on ? '退出全屏（Esc）' : '全屏查看地图';
    // 全屏切换会改变地图容器尺寸，重算底图与 canvas，并同步定位图钉
    setTimeout(function () {
      try { if (state.map && state.map.checkResize) state.map.checkResize(); } catch (e) {}
      if (state.canvasMode) { canvasResize(); canvasRender(); }
      else if (state.map) rescaleSectors();
      syncLocatePin();
    }, 120);
    setStatus(on ? '地图全屏 · 按 Esc 或点「退出全屏」返回' : '已退出地图全屏', true);
  }
  function onGlobalKey(e) {
    var tag = (e.target.tagName || '').toLowerCase();
    var typing = RT.isTypingTarget ? RT.isTypingTarget(e.target) : (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable);
    var ctrl = e.ctrlKey || e.metaKey, k = (e.key || '').toLowerCase();
    if (e.key === 'Escape') {
      // 全屏状态优先交给浏览器退出，不清选择、不取消绘制。
      if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (err) {} return; }
      // 导出弹窗优先只关弹窗，别顺手把选择也清掉
      var em = $('selExportModal');
      if (em && !em.classList.contains('hidden')) { closeSelExportDialog(); return; }
      // 其他弹窗只关闭自身，避免按键穿透到地图。
      var openModal = document.querySelector('.modal:not(.hidden)');
      if (openModal) { openModal.classList.add('hidden'); return; }
      var wasDrawing = state.drawing;
      cancelDraw(); hideCtxMenu(); var sr = $('topSearchResults'); if (sr) sr.classList.add('hidden');
      // 采样连线：Esc 就是「关掉这些红线」的专用键（即使当前选中的是来源扇区也一并收掉）
      clearSampleLinkState();
      // 不在绘制 / 圈选过程里时，Esc 取消框选与多选（按常用地图操作习惯）
      if (!wasDrawing && selectionIdList().length) clearMapSelection();
      // 框选 / 多边形选择这两个工具会主动关掉底图拖动，Esc 一并退回平移。
      // 否则用户在这两个工具下做了任何操作后，都会觉得「地图再也拖不动了」，
      // 而 Esc 只清选择、不恢复拖动，等于没有逃生通道。
      if (state.tool === 'boxSelect' || state.tool === 'polySelect') pickTool('pan');
      return;
    }
    // 输入控件内保留原生编辑行为；但 Ctrl+S / Ctrl+Shift+S 仍保存项目，避免误触浏览器保存。
    if (typing) {
      if (ctrl && k === 's') { e.preventDefault(); e.shiftKey ? saveProjectAs() : saveProject(); }
      return;
    }
    // 弹窗打开时屏蔽全局快捷键，避免 Delete / F2 等误伤弹窗背后的数据。
    if (document.querySelector('.modal:not(.hidden)')) return;
    // 长按只触发一次，避免撤销/删除/打开弹窗被连续重复执行。
    if (e.repeat && e.key !== '+' && e.key !== '=' && e.key !== '-') { e.preventDefault(); return; }
    // 多边形选择：回车闭合（等同于双击 / 「完成」）
    if (e.key === 'Enter' && state.tool === 'polySelect' && (state.drawPts || []).length >= 3) {
      e.preventDefault(); finishPolySelect(); return;
    }
    if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (ctrl && k === 'y') { e.preventDefault(); redo(); }
    else if (ctrl && k === 'n') { e.preventDefault(); runCmd('new'); }
    else if (ctrl && k === 'o') { e.preventDefault(); runCmd('open'); }
    else if (ctrl && k === 's' && e.shiftKey) { e.preventDefault(); runCmd('saveAs'); }
    else if (ctrl && k === 's') { e.preventDefault(); runCmd('save'); }
    else if (ctrl && k === 'p') { e.preventDefault(); window.desktop.printApp(); }
    else if (ctrl && k === 'f') { e.preventDefault(); runCmd('focusSearch'); }
    else if (ctrl && k === 'a') { e.preventDefault(); runCmd('selectAll'); }
    else if (ctrl && k === 'c') { e.preventDefault(); copyLayerOrFeature(state.layers.selected ? { kind: 'feat', id: state.layers.selected } : { kind: 'layer', id: state.layers.selectedLayerId }); }
    else if (ctrl && k === 'x') { e.preventDefault(); cutSelected(); }
    else if (ctrl && k === 'v') { e.preventDefault(); pasteAnyClipboard(); }
    else if (ctrl && k === 'k') { e.preventDefault(); runCmd('toggleLayerPanel'); }
    else if (ctrl && k === 'd') { e.preventDefault(); deleteCurrent(); }
    else if (ctrl && k === 'u') { e.preventDefault(); runCmd('clear'); }
    else if (!ctrl && !e.shiftKey && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); runCmd('deleteSelected'); }
    else if (!ctrl && !e.altKey && e.key === 'F5') { e.preventDefault(); clearCache(); }
    else if (!ctrl && !e.altKey && e.key === 'F11') { e.preventDefault(); toggleFullscreen(); }
    else if (!ctrl && !e.altKey && e.key === 'F2') { e.preventDefault(); quickRename(); }
    else if (!ctrl && !e.altKey && e.shiftKey && k === 'o') {
      e.preventDefault();
      var sfStyle = findFeature(state.layers.selected);
      if (sfStyle) openFeatureStyleDialog(sfStyle); else openLayerProp(null, 'style');
    }
    else if (!ctrl && !e.altKey && e.shiftKey && k === 'p') {
      e.preventDefault();
      var sfProp = findFeature(state.layers.selected);
      if (sfProp) openFeatureProps(sfProp); else openLayerProp(null, 'info');
    }
    else if (!ctrl && !e.altKey && e.shiftKey && k === 's') { e.preventDefault(); chooseLabelField(null); }
    else if (!ctrl && !e.altKey && e.shiftKey && k === 'a') { e.preventDefault(); toggleLayerText(state.layers.selectedLayerId || state.layers.activeLayerId); }
    else if (!ctrl && !e.altKey && (e.key === '+' || e.key === '=')) { e.preventDefault(); runCmd('zoomIn'); }
    else if (!ctrl && !e.altKey && e.key === '-') { e.preventDefault(); runCmd('zoomOut'); }
  }

  // 调试 / 自动化验证入口
  window.GMApp = {
    state: state, runCmd: runCmd, pickTool: pickTool, flyTo: flyTo,
    addFeature: addFeature, renderLayerTree: renderLayerTree, renderProperty: renderProperty,
    ensureDefaultLayer: ensureDefaultLayer, findLayerNode: findLayerNode,
    layerFeaturesDeep: layerFeaturesDeep, featureVisible: featureVisible,
    layerStyleOf: layerStyleOf, layerLabelText: layerLabelText,
    selectionIdList: selectionIdList, applySelectionIds: applySelectionIds,
    featuresInRing: featuresInRing, applyRingSelection: applyRingSelection,
    newLayerNode: newLayerNode, openLayerProp: openLayerProp, saveLayerProp: saveLayerProp,
    applyLayerStyleToFeatures: applyLayerStyleToFeatures,
    openAttrTable: openAttrTable, renderAttrTable: renderAttrTable,
    zoomToLayer: zoomToLayer, exportLayer: exportLayer, toggleLayerText: toggleLayerText,
    askName: askName, confirmAskName: confirmAskName, moveTarget: moveTarget,
    syncLayerPanelUI: syncLayerPanelUI, renderMeasurePanel: renderMeasurePanel,
    buildProjectPayload: buildProjectPayload, applyProjectPayload: applyProjectPayload,
    saveProject: saveProject, saveProjectAs: saveProjectAs, saveLayerAs: saveLayerAs,
    loadLayerPayload: loadLayerPayload, openPath: openPath, pullOpenFiles: pullOpenFiles,
    registerAssoc: registerAssoc, unregisterAssoc: unregisterAssoc,
    ctxLayerOf: ctxLayerOf, mergeLayerInto: mergeLayerInto, copyLayerOrFeature: copyLayerOrFeature,
    pasteAnyClipboard: pasteAnyClipboard, openFilterDialog: openFilterDialog, chooseLabelField: chooseLabelField,
    georeferenceLayer: georeferenceLayer, clipLayerDialog: clipLayerDialog, exportVectorDialog: exportVectorDialog,
    exportRasterImage: exportRasterImage, exportLayerArchive: exportLayerArchive,
    renderLayerCanvas: renderLayerCanvas, buildLayerArchivePayload: buildLayerArchivePayload,
    openCtxDialog: openCtxDialog, onCtxDialogOk: onCtxDialogOk, mergeSubItems: mergeSubItems,
    hideSubItems: hideSubItems, filterFeatureMatches: filterFeatureMatches,
    rootCtxMenuActs: function () {
      return Array.prototype.map.call(document.querySelectorAll('#vectorRootCtxMenu .ctx-item'), function (el) {
        return { act: el.getAttribute('data-act'), text: el.textContent.trim(), disabled: el.classList.contains('disabled'), checked: el.classList.contains('checked') };
      });
    },
    toggleTextCluster: toggleTextCluster, applyTextCluster: applyTextCluster, redrawAll: redrawAll, applyLayerVisibility: applyLayerVisibility,
    canvasRender: canvasRender, enableCanvasMode: enableCanvasMode, disableCanvasMode: disableCanvasMode,
    toggleSectorClamp: toggleSectorClamp, rescaleSectors: rescaleSectors,
    toggleTreeWrapName: toggleTreeWrapName, applyTreeWrapName: applyTreeWrapName,
    applyLeftDockWidth: applyLeftDockWidth,
    toggleMapFullscreen: toggleMapFullscreen,
    toggleSectorStack: toggleSectorStack, stackScale: stackScale, ensureSectorStacks: ensureSectorStacks,
    isOmniSector: isOmniSector, stackMembers: stackMembers, omniSiteMembers: omniSiteMembers, cycleSectorSelection: cycleSectorSelection,
    selectFromMapWithCycle: selectFromMapWithCycle,
    sectorBandLabel: sectorBandLabel, sectorBandShown: sectorBandShown,
    toggleBandHidden: toggleBandHidden, resetBandHidden: resetBandHidden, renderBandLegend: renderBandLegend,
    unifyBandColors: unifyBandColors, unifiedBandColor: unifiedBandColor,
    featureSectorScale: featureSectorScale, autoIndoorSectorScale: autoIndoorSectorScale,
    sectorScaleK: sectorScaleK, sectorGeoRadius: sectorGeoRadius, sectorMaxPxForZoom: sectorMaxPxForZoom,
    moveRoot: moveRoot, applyClipMask: applyClipMask, cancelClipMask: cancelClipMask,
    viewClipDialog: viewClipDialog, ctxTargetKind: function () { return ctxTarget ? ctxTarget.kind : null; },
    ctxMenuActs: function () {
      return Array.prototype.map.call(document.querySelectorAll('#layerCtxMenu .ctx-item'), function (el) {
        return { act: el.getAttribute('data-act'), text: el.textContent.trim(), disabled: el.classList.contains('disabled') };
      });
    },
    refreshFeatures: refreshFeatures, selectFeature: selectFeature, focusFeature: focusFeature,
    pickFeatureAt: pickFeatureAt, selectFeatureFromMap: selectFeatureFromMap, clearMapSelection: clearMapSelection,
    revealTreeFeature: revealTreeFeature, syncSelectionOverlay: syncSelectionOverlay,
    adminQuery: adminQuery, adminPickContinent: adminPickContinent, adminPickCountry: adminPickCountry,
    adminPickLevel: adminPickLevel, adminShowBoundary: adminShowBoundary,
    adminGoRoot: adminGoRoot, openAdminModal: openAdminModal, closeAdminModal: closeAdminModal,
    adminSearchFromTop: adminSearchFromTop, adminLoadBoundary: adminLoadBoundary,
    adminClearBoundary: adminClearBoundary,
    featureCount: function () { return state.features.length; }
  };

  boot();
})();
