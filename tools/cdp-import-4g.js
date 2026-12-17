// 通过 CDP 驱动已运行的程序：导入 4G 室外扇区 CSV，验证列映射与实际渲染
const fs = require('fs');
const HTTP = 'http://127.0.0.1:9223';

async function target() {
  const r = await fetch(HTTP + '/json/list');
  const list = await r.json();
  return list.find(t => t.type === 'page');
}

function conn(url) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url);
    let id = 0; const waiters = {};
    ws.onopen = () => res({
      call(method, params) {
        return new Promise((ok, no) => {
          const i = ++id; waiters[i] = { ok, no };
          ws.send(JSON.stringify({ id: i, method, params: params || {} }));
        });
      },
      close() { try { ws.close(); } catch (e) {} }
    });
    ws.onerror = e => rej(new Error('ws error'));
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && waiters[m.id]) {
        const w = waiters[m.id]; delete waiters[m.id];
        if (m.error) w.no(new Error(JSON.stringify(m.error))); else w.ok(m.result);
      }
    };
  });
}

async function evalJs(c, expr) {
  const r = await c.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result.value;
}

(async () => {
  const t = await target();
  const c = await conn(t.webSocketDebuggerUrl);
  await c.call('Runtime.enable');
  await c.call('Page.enable');

  const csvPath = 'D:\\workbuddy-output\\4g-import\\4G-室外扇区.csv';
  const step1 = await evalJs(c, `(async()=>{
    document.querySelectorAll('.modal').forEach(m=>{ if(m.id!=='bsModal') m.classList.add('hidden'); });
    document.querySelector('[data-cmd="bsImport"]').click();
    const r = await window.desktop.fileReadPath(${JSON.stringify(csvPath)});
    if(!r||!r.ok) return 'READ_FAIL:'+JSON.stringify(r).slice(0,200);
    const ta=document.getElementById('bsText');
    ta.value=r.content;
    document.getElementById('bsParse').click();
    await new Promise(s=>setTimeout(s,1500));
    return document.getElementById('bsPreviewInfo').textContent;
  })()`);
  console.log('[预览]', step1);

  const map = await evalJs(c, `(()=>{
    const o={};
    document.querySelectorAll('#bsFields select').forEach(s=>{
      const lab=s.closest('.bs-field').querySelector('label').textContent;
      o[lab]=s.options[s.selectedIndex]?s.options[s.selectedIndex].text:'';
    });
    return JSON.stringify(o);
  })()`);
  console.log('[列映射]', map);

  const t0 = Date.now();
  const after = await evalJs(c, `(async()=>{
    const btn=document.getElementById('bsDoImport');
    if(btn.classList.contains('hidden')) return 'BTN_HIDDEN:'+document.getElementById('bsWarn').textContent;
    btn.click();
    await new Promise(s=>setTimeout(s,6000));
    return document.getElementById('statusText')?document.getElementById('statusText').textContent:'(no status)';
  })()`);
  console.log('[导入后]', after, '耗时', ((Date.now() - t0) / 1000).toFixed(1) + 's');

  const stat = await evalJs(c, `(()=>{
    const tx=document.body.innerText;
    const m=tx.match(/我的矢量图层[^\\n]{0,60}/);
    const n=tx.match(/图元[^\\n]{0,40}/g);
    return JSON.stringify({layer:m?m[0]:'',yms:n?n.slice(0,4):[]});
  })()`);
  console.log('[面板]', stat);

  const shot = await c.call('Page.captureScreenshot', { format: 'png' });
  const out = 'D:\\workbuddy-output\\4g-import\\导入效果-4G室外扇区.png';
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('[截图]', out, fs.statSync(out).size);

  c.close();
  setTimeout(() => process.exit(0), 300);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
