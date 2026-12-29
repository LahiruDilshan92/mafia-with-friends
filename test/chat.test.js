const { test } = require('node:test'), assert = require('node:assert');
const { server, io, DEF } = require('../server'), connect = require('socket.io-client');
Object.assign(DEF, { roleRevealTimeSec:0.05, nightTimeSec:0.05, morningRecapTimeSec:0.05 });

test('every player receives every chat message', { timeout:10000 }, async () => {
  await new Promise(ok => server.listen(0, ok));
  const url = 'http://localhost:' + server.address().port, clients = [], inbox = [];
  const until = (c, fn) => new Promise(ok => { const h = s => { if (fn(s)) { c.off('state', h); ok(s); } }; c.on('state', h); });
  try {
    let code;
    for (let i = 0; i < 6; i++) {
      const c = connect(url, { forceNew:true }); clients.push(c); inbox.push([]);
      c.on('msg', m => inbox[i].push(m.name));
      const joined = until(c, () => true);
      c.emit('join', { name:'P' + i, token:'test-session-token-' + i, code, create: i === 0 });
      code = (await joined).code;
    }
    const talking = clients.map(c => until(c, s => s.phase === 'DAY_DISCUSSION'));
    clients[0].emit('act', { type:'start' });
    await Promise.all(talking);
    clients.forEach((c, i) => c.emit('act', { type:'chat', text:'hello from ' + i }));
    await new Promise(ok => setTimeout(ok, 300));
    const replaced = new Promise(ok => clients[1].once('replaced', ok));
    const twin = connect(url, { forceNew:true }); clients.push(twin);
    twin.emit('join', { name:'P1', token:'test-session-token-1', code });
    await replaced;
    for (const got of inbox) assert.deepEqual([...got].sort(), ['P0','P1','P2','P3','P4','P5']);
    const state = (type, fn) => { const got = until(clients[2], fn); clients[0].emit('act', { type }); return got; };
    const paused = await state('pause', s => s.paused);
    assert.ok(paused.left > 0);
    assert.equal((await state('resume', s => !s.paused)).phase, 'DAY_DISCUSSION');
    const lobby = await state('stop', s => s.phase === 'LOBBY');
    assert.equal(lobby.me.role, null);
  } finally {
    clients.forEach(c => c.close());
    io.close();
  }
});
