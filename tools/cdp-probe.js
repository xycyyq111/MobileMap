(async () => {
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  console.log('TARGETS', list.map(x => x.type + ':' + x.url.slice(0, 80)).join(' | '));
  const t = list.find(x => x.type === 'page');
  if (!t) { console.log('NO PAGE'); process.exit(0); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let seq = 0;
  const call = (method, params, ms) => new Promise((ok, no) => {
    const id = ++seq;
    const tm = setTimeout(() => no(new Error('timeout ' + method)), ms || 15000);
    const h = e => { const m = JSON.parse(e.data); if (m.id === id) { clearTimeout(tm); ws.removeEventListener('message', h); ok(m); } };
    ws.addEventListener('message', h);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  await new Promise(r => ws.addEventListener('open', r));
  const expr = [
    'JSON.stringify({',
    'rs:document.readyState,',
    'title:document.title,',
    'body:(document.body.innerText||"").replace(/\\s+/g," ").slice(0,240),',
    'gm:typeof window.__geomap,',
    'feats:(window.__geomap&&window.__geomap.featureCount)?window.__geomap.featureCount():"n/a",',
    'status:(document.getElementById("statusText")||{}).textContent||""',
    '})'
  ].join('');
  const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true }, 20000);
  console.log('EVAL', JSON.stringify(r.result && r.result.result ? r.result.result.value : r).slice(0, 900));
  process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
