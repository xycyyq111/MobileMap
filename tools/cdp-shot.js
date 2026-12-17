// CDP 截图 + 关键状态采样：node cdp-shot.js 输出.png [等待毫秒]
const fs = require('fs');

(async () => {
  const out = process.argv[2] || 'D:/workbuddy-temp/shot.png';
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  const t = list.find(x => x.type === 'page');
  if (!t) throw new Error('未找到页面');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let seq = 0;
  const call = (method, params, ms) => new Promise((ok, no) => {
    const id = ++seq;
    const tm = setTimeout(() => no(new Error('timeout ' + method)), ms || 90000);
    const h = e => {
      const m = JSON.parse(e.data);
      if (m.id === id) { clearTimeout(tm); ws.removeEventListener('message', h); ok(m); }
    };
    ws.addEventListener('message', h);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  await new Promise(r => ws.addEventListener('open', r));

  const ev = await call('Runtime.evaluate', {
    expression: `(()=>{const s=document.getElementById('statusText');
      const lt=document.getElementById('layerTree');
      return JSON.stringify({
        status: s?s.textContent:'',
        placeholder: document.getElementById('placeholder')&&document.getElementById('placeholder').classList.contains('hidden')?'hidden':'visible',
        layers: lt?lt.innerText.replace(/\\n+/g,' | ').slice(0,200):'',
        featCount: window.__geomap&&window.__geomap.featureCount?window.__geomap.featureCount():'n/a'
      })})()`, returnByValue: true
  });
  console.log('STATE', ev.result && ev.result.result ? ev.result.result.value : '');

  const shot = await call('Page.captureScreenshot', { format: 'png' });
  const b64 = shot.result && shot.result.data;
  if (!b64) throw new Error('截图失败');
  fs.mkdirSync(require('path').dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log('SHOT', out, (fs.statSync(out).size / 1024).toFixed(0) + 'KB');
  process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
