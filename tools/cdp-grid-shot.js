// 打开「导入栅格」弹窗并截图，同时检查按钮与弹窗状态
const fs = require('fs');

(async () => {
  const out = process.argv[2] || 'D:/workbuddy-temp/grid-modal.png';
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  const t = list.find(x => x.type === 'page');
  if (!t) throw new Error('未找到页面');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let seq = 0;
  const call = (method, params, ms) => new Promise((ok, no) => {
    const id = ++seq;
    const tm = setTimeout(() => no(new Error('timeout ' + method)), ms || 60000);
    const h = e => { const m = JSON.parse(e.data); if (m.id === id) { clearTimeout(tm); ws.removeEventListener('message', h); ok(m); } };
    ws.addEventListener('message', h);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const ev = async (expr, ms) => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true }, ms || 30000);
    return r.result && r.result.result ? r.result.result.value : null;
  };
  await new Promise(r => ws.addEventListener('open', r));

  console.log('BTN', await ev("(function(){var b=document.querySelector('[data-cmd=\\'gridImport\\']');return JSON.stringify({btn:!!b, txt:b?b.innerText.replace(/\\s+/g,'/'):'', title:b?b.title:'', svg:b?!!b.querySelector('svg'):false, prev:b&&b.previousElementSibling?b.previousElementSibling.innerText.replace(/\\s+/g,'/'):''})})()"));

  await ev("document.querySelector('[data-cmd=\\'gridImport\\']').click()");
  await new Promise(r => setTimeout(r, 800));
  console.log('MODAL', await ev("(function(){var m=document.getElementById('gridImportModal');return JSON.stringify({hidden:m.classList.contains('hidden'), text:m.innerText.replace(/\\s+/g,' ').slice(0,260)})})()"));

  const shot = await call('Page.captureScreenshot', { format: 'png' });
  const b64 = shot.result && shot.result.data;
  if (!b64) throw new Error('截图失败');
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log('SHOT', out, (fs.statSync(out).size / 1024).toFixed(0) + 'KB');
  process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });