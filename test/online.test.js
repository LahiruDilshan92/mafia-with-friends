const { test } = require('node:test'), assert = require('node:assert');
const { server, io } = require('../server'), connect = require('socket.io-client');

test('six players create, join and start a game', { timeout:10000 }, async () => {
  await new Promise(ok => server.listen(0, ok));
  const url = 'http://localhost:' + server.address().port, clients = [];
  const until = (c, fn) => new Promise(ok => { const h = s => { if (fn(s)) { c.off('state', h); ok(s); } }; c.on('state', h); });
  try {
    let code;
    for (let i = 0; i < 6; i++) {
      const c = connect(url, { forceNew:true }); clients.push(c);
      const joined = until(c, () => true);
      c.emit('join', { name:'P' + i, token:'test-session-token-' + i, code, create: i === 0 });
      code = (await joined).code;
    }
    const started = clients.map(c => until(c, s => s.phase === 'ROLE_REVEAL'));
    clients[0].emit('act', { type:'start' });
    for (const s of await Promise.all(started)) {
      assert.ok(s.me.role);
      const visible = s.players.filter(p => p.role).length;
      assert.equal(visible, ['MAFIA','GODFATHER'].includes(s.me.role) ? 2 : 1);
    }
  } finally {
    clients.forEach(c => c.close());
    io.close();
  }
});
