/**
 * 清理常驻无头浏览器里遗留的页面 target（开发工具）
 *   CDP_PORT=9222 node scripts/cdp-clean.mjs
 */

const port = Number(process.env.CDP_PORT || 9222);

const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);

let nextId = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }
});

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', () => reject(new Error('ws error')), { once: true });
});

const { targetInfos } = await send('Target.getTargets');
let closed = 0;
for (const t of targetInfos) {
  if (t.type === 'page') {
    try {
      await send('Target.closeTarget', { targetId: t.targetId });
      closed++;
    } catch {}
  }
}
console.log(`closed ${closed} page target(s)`);
ws.close();
setTimeout(() => process.exit(0), 100);
