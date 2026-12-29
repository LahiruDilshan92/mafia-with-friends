// Many rooms at once: join, start, reach discussion, everyone chats
const { spawn } = require('child_process'), connect = require('socket.io-client'), path = require('path');
const ROOMS = +process.env.ROOMS || 100, SIZE = 10, PORT = 3222;
const srv = spawn(process.execPath, ['-e', `const g=require(${JSON.stringify(path.join(__dirname, '../server'))});Object.assign(g.DEF,{roleRevealTimeSec:1,nightTimeSec:1,morningRecapTimeSec:1});g.server.listen(${PORT})`]);
const all = [], lat = [];
const until = (c, fn) => new Promise((ok, no) => { const t = setTimeout(() => no(Error('timeout')), 60000); const h = s => { if (fn(s)) { clearTimeout(t); c.off('state', h); ok(s); } }; c.on('state', h); });
async function room(n) {
  const cs = []; let code;
  for (let i = 0; i < SIZE; i++) {
    const c = connect('http://localhost:' + PORT, { forceNew:true, transports:['websocket'] }); cs.push(c); all.push(c);
    c.on('msg', m => lat.push(Date.now() - +m.text));
    const s = until(c, () => true);
    c.emit('join', { name:'P' + i, token:`stress-token-${n}-${i}-xxxx`, code, create:!i });
    code = (await s).code;
  }
  const talk = cs.map(c => until(c, s => s.phase === 'DAY_DISCUSSION'));
  cs[0].emit('act', { type:'start' });
  await Promise.all(talk);
  cs.forEach(c => c.emit('act', { type:'chat', text:String(Date.now()) }));
}
setTimeout(async () => {
  const t0 = Date.now();
  const res = await Promise.allSettled(Array.from({ length:ROOMS }, (_, n) => room(n)));
  await new Promise(ok => setTimeout(ok, 5000));
  lat.sort((a, b) => a - b);
  const mem = require('fs').readFileSync(`/proc/${srv.pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)?.[1];
  console.log({ rooms:ROOMS, players:all.length, failedRooms:res.filter(x => x.status === 'rejected').length, delivered:lat.length, expected:ROOMS * SIZE * SIZE,
    p50ms:lat[lat.length >> 1], p95ms:lat[Math.floor(lat.length * .95)], maxMs:lat.at(-1), serverMB:Math.round(mem / 1024), seconds:(Date.now() - t0) / 1000 });
  all.forEach(c => c.close()); srv.kill(); process.exit();
}, 1000);
