// 验证选中 4G / 5G 扇区时属性面板固定显示 CGI
const fs = require('fs');
(async () => {
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  const t = list.find(x => x.type === 'page');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const w = {};
  const call = (m, p, ms) => new Promise((ok, no) => {
    const i = ++id; const tm = setTimeout(() => { delete w[i]; no(new Error('timeout ' + m)); }, ms || 120000);
    w[i] = { ok: v => { clearTimeout(tm); ok(v); }, no: e => { clearTimeout(tm); no(e); } };
    ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
  });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && w[m.id]) { const x = w[m.id]; delete w[m.id]; m.error ? x.no(new Error(JSON.stringify(m.error))) : x.ok(m.result); } };
  await new Promise(r => ws.onopen = r);
  const ev = async x => { const r = await call('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, 180000); if (r.exceptionDetails) return 'EX:' + JSON.stringify(r.exceptionDetails).slice(0, 250); return r.result.value; };

  for (const which of ['4G', '5G']) {
    const r = await ev(`(()=>{
      const fs=window.GMApp.state.features;
      const f=fs.find(x=>(x.role==='sector'||x.kind==='sector') && (${which==='4G'}
        ? (x.attrs && !!x.attrs.CGI)
        : (x.attrs && !x.attrs.CGI && x.attrs['小区ID/PCI'] && /^460-/.test(x.attrs['小区ID/PCI']))));
      if(!f) return 'NOT_FOUND';
      window.GMApp.selectFeature(f.id);
      const w=document.getElementById('propCgiWrap'), b=document.getElementById('propCgi');
      return JSON.stringify({name:f.name, attrCgi:f.attrs.CGI||'', oldCgi:f.attrs['小区ID/PCI']||'', bsCgi:(f.bs||{}).cgi||'', shown:!w.classList.contains('hidden'), text:b.textContent, copied:b.getAttribute('data-cgi')});
    })()`);
    console.log(which, r);
  }
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('D://workbuddy-output//4g-import//CGI属性面板.png', Buffer.from(shot.data, 'base64'));
  console.log('saved screenshot');
  setTimeout(() => process.exit(0), 200);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
