/* runtime.js —— 渲染进程基础设施：DOM 缓存、防抖、rAF 节流、输入焦点判断 */
(function (global) {
  'use strict';

  var domCache = Object.create(null);

  // 只缓存仍挂在文档上的节点；动态弹窗内容被替换后，下次访问会自动重新查找。
  function $(id) {
    var el = domCache[id];
    if (el && el.isConnected !== false) return el;
    el = document.getElementById(id);
    if (el) domCache[id] = el;
    else delete domCache[id];
    return el;
  }

  function clearDomCache() { domCache = Object.create(null); }

  function debounce(fn, wait) {
    var timer = 0;
    function wrapped() {
      var args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, wait == null ? 120 : wait);
    }
    wrapped.cancel = function () { clearTimeout(timer); timer = 0; };
    return wrapped;
  }

  // 同一帧内多次调用只执行一次；传入 this / 参数与普通函数一致。
  function rafThrottle(fn) {
    var raf = 0, args = null, self = null;
    function wrapped() {
      args = arguments; self = this;
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        var a = args, s = self; args = null; self = null;
        fn.apply(s, a);
      });
    }
    wrapped.cancel = function () {
      if (raf) cancelAnimationFrame(raf);
      raf = 0; args = null; self = null;
    };
    return wrapped;
  }

  // 快捷键不应在输入控件或可编辑区域里抢走原生行为。
  function isTypingTarget(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    var tag = String(el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select';
  }

  global.AppRuntime = {
    $: $,
    clearDomCache: clearDomCache,
    debounce: debounce,
    rafThrottle: rafThrottle,
    isTypingTarget: isTypingTarget
  };
})(window);
