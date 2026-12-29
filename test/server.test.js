// Drives the real socket handlers with fake sockets and fake timers
const { test, mock } = require('node:test'), assert = require('node:assert');
mock.timers.enable({ apis:['setTimeout', 'Date'] });
const g = require('../server');
const states = {}, sent = {};
g.io.to = id => ({ emit:(e, d) => { if (e === 'state') states[id] = d; else (sent[id] ||= []).push(e); } });
let n = 0;
function client() {
  const h = {}, c = { id:'s' + ++n, errors:[], token:'token-for-client-' + n };
  g.io.listeners('connection')[0]({ id:c.id, on:(e, f) => h[e] = f, emit:(e, m) => c.errors.push(m || e) });
  c.join = d => h.join({ token:c.token, name:'N' + c.id, ...d });
  c.act = (type, x = {}) => h.act({ type, ...x });
  c.leave = () => h.leaveLobby();
  c.drop = () => h.disconnect();
  Object.defineProperty(c, 's', { get:() => states[c.id] });
  return c;
}
function lobby(size) {
  const cs = [client()];
  cs[0].join({ create:true });
  while (cs.length < size) { const c = client(); c.join({ code:cs[0].s.code.toLowerCase() }); cs.push(c); }
  return cs;
}
const byRole = (cs, role) => cs.find(c => c.s.me.role === role);

test('joining is validated', () => {
  const [host, second] = lobby(2), code = host.s.code;
  assert.deepEqual([host.s.me.host, second.s.me.host], [true, false]);
  const bad = (d, msg) => { const c = client(); c.join(d); assert.match(c.errors.at(-1), msg); };
  bad({ code, name:'  ' }, /name/i);
  bad({ code, token:'short' }, /name/i);
  bad({ code, name:'ns' + host.id.slice(1) }, /taken/);
  bad({ code:'ZZZZ' }, /gone/);
  lobby(16);
  const full = lobby(16)[0];
  bad({ code:full.s.code }, /full/);
});
test('day discussion defaults to 10 minutes', () => {
  const [host] = lobby(1);
  assert.equal(host.s.settings.discussionTimeSec, 600);
});
test('offline lobby players leave after 10 seconds and host passes on', () => {
  const [host, second] = lobby(2);
  host.drop();
  mock.timers.tick(9000);
  assert.equal(second.s.players.length, 2);
  mock.timers.tick(1500);
  assert.equal(second.s.players.length, 1);
  assert.equal(second.s.me.host, true);
});
test('leaving a lobby removes the player and transfers host', () => {
  const [host, second, third] = lobby(3), code = host.s.code;
  second.leave();
  assert.equal(host.s.players.length, 2);
  second.join({ create:true });
  assert.equal(second.s.me.host, true);
  assert.notEqual(second.s.code, code);
  host.leave();
  assert.deepEqual([third.s.players.length, third.s.me.host], [1, true]);
  third.leave();
  const newcomer = client();
  newcomer.join({ code });
  assert.equal(newcomer.errors.at(-1), 'gone');
});
test('leaving after a game starts is rejected', () => {
  const [host] = lobby(6);
  host.act('start');
  host.leave();
  assert.equal(host.errors.at(-1), 'You can only leave while in the lobby.');
  assert.equal(host.s.phase, 'ROLE_REVEAL');
});
test('only the host configures, within limits', () => {
  const [host, other] = lobby(6);
  other.act('time', { key:'votingTimeSec', delta:1 }); other.act('start');
  assert.deepEqual([host.s.settings.votingTimeSec, host.s.phase], [45, 'LOBBY']);
  for (let i = 0; i < 20; i++) host.act('time', { key:'votingTimeSec', delta:1 });
  assert.equal(host.s.settings.votingTimeSec, 120);
  host.act('toggle', { key:'notifyRoleblockedTarget' });
  assert.equal(host.s.settings.notifyRoleblockedTarget, false);
  host.act('count', { key:'JESTER', delta:1 }); host.act('count', { key:'JESTER', delta:1 }); host.act('start');
  assert.match(host.errors.at(-1), /counts/);
});
test('a full round: night rules, pause, chat, voting, stop', () => {
  const cs = lobby(8);
  cs[0].act('start');
  mock.timers.tick(10000);
  const prostitute = byRole(cs, 'PROSTITUTE'), villager = byRole(cs, 'VILLAGER');
  prostitute.act('night', { target:prostitute.s.me.id });
  assert.match(prostitute.errors.at(-1), /can’t target/);
  villager.act('night', { target:prostitute.s.me.id });
  assert.equal(cs[0].s.turn, 'PROSTITUTE');
  cs[0].act('pause');
  mock.timers.tick(100000);
  prostitute.act('night', { target:villager.s.me.id });
  assert.match(prostitute.errors.at(-1), /paused/);
  assert.deepEqual([cs[0].s.turn, cs[0].s.left], ['PROSTITUTE', 30000]);
  cs[0].act('resume');
  prostitute.act('night', { target:villager.s.me.id });
  assert.equal(cs[0].s.turn, 'MAFIA');
  const mob = cs.filter(c => ['MAFIA','GODFATHER'].includes(c.s.me.role));
  mob[0].act('night', { target:mob[1].s.me.id });
  assert.match(mob[0].errors.at(-1), /can’t target/);
  mob[0].act('chat', { text:'psst' });
  assert.ok(cs.every(c => mob.includes(c) === !!sent[c.id]?.includes('msg')));
  for (let i = 0; i < 4; i++) mock.timers.tick(30000);
  while (cs[0].s.phase !== 'DAY_DISCUSSION') mock.timers.tick(1000);
  cs.slice(0, 4).forEach(c => c.act('ready'));
  assert.equal(cs[0].s.phase, 'DAY_DISCUSSION');
  cs[4].act('ready');
  assert.equal(cs[0].s.phase, 'DAY_VOTING');
  cs[0].act('vote', { target:cs[0].s.me.id });
  assert.deepEqual(cs[0].s.votes, {});
  cs[1].act('stop');
  assert.equal(cs[0].s.phase, 'DAY_VOTING');
  cs[0].act('stop');
  assert.deepEqual([cs[0].s.phase, cs[0].s.me.role], ['LOBBY', null]);
});
test('Town wins if every Mafia stays offline for 60 seconds', () => {
  const cs = lobby(6);
  cs[0].act('start');
  const mob = cs.filter(c => ['MAFIA','GODFATHER'].includes(c.s.me.role)), watcher = cs.find(c => !mob.includes(c));
  cs[0].act('time'); mob.forEach(c => c.drop());
  mock.timers.tick(61000);
  assert.equal(watcher.s.winner, 'TOWN');
});
