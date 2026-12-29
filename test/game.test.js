const { test, mock } = require('node:test'), assert = require('node:assert');
mock.timers.enable({ apis:['setTimeout'] }); // phase timers must not run on
const g = require('../server');
let r;

// Builds a room; player ids are m, g, e, d, t, v, w, j
const ROLES = { m:'MAFIA', g:'GODFATHER', e:'PROSTITUTE', d:'DOCTOR', t:'DETECTIVE', v:'VILLAGER', w:'VILLAGER', j:'JESTER' };
function room(ids, actions = {}, settings = {}) {
  r = { phase:'NIGHT', round:1, settings:{ ...g.DEF, ...settings }, custom:{}, actions, hovers:{}, feedback:{}, votes:{}, skips:new Set(), news:[], players:{} };
  for (const id of ids) r.players[id] = { id, name:id, role:ROLES[id], isAlive:true, isConnected:true };
  return r;
}
const night = (ids, actions, settings) => { room(ids, actions, settings); g.resolveNight(r); return r; };
const vote = (ids, votes) => { room(ids); r.votes = votes; g.tallyVotes(r); return r; };
const ALL = 'mgedtvwj';

test('Mafia kill succeeds', () => assert.equal(night(ALL, { m:'v', g:'v' }).players.v.isAlive, false));
test('Doctor prevents the kill', () => assert.equal(night(ALL, { m:'v', d:'v' }).players.v.isAlive, true));
test('blocked Doctor cannot save', () => assert.equal(night(ALL, { m:'v', d:'v', e:'d' }).players.v.isAlive, false));
test('blocking a solo Mafia cancels the kill', () => assert.equal(night('medtvw', { m:'v', e:'m' }).players.v.isAlive, true));
test('blocking one of two Mafia does not', () => assert.equal(night(ALL, { m:'v', g:'w', e:'m' }).players.w.isAlive, false));
test('Godfather breaks a tie', () => {
  const s = night(ALL, { m:'v', g:'w' });
  assert.deepEqual([s.players.v.isAlive, s.players.w.isAlive], [true, false]);
});
test('Mafia can kill the Prostitute, whose block still applies', () => {
  const s = night(ALL, { m:'e', e:'t', t:'m' });
  assert.equal(s.players.e.isAlive, false);
  assert.equal(s.feedback.t.name, undefined);
});
test('blocked player is told, if the setting is on', () => {
  assert.equal(night(ALL, { e:'t' }).feedback.t.blocked, true);
  assert.equal(night(ALL, { e:'t' }, { notifyRoleblockedTarget:false }).feedback.t, undefined);
});
test('Detective: Mafia is suspicious, Godfather is not', () => {
  assert.equal(night(ALL, { t:'m' }).feedback.t.suspicious, true);
  assert.equal(night(ALL, { t:'g' }).feedback.t.suspicious, false);
});

test('majority vote eliminates', () => assert.equal(vote(ALL, { v:'m', w:'m', d:'SKIP' }).players.m.isAlive, false));
test('tie or skip eliminates nobody', () => {
  for (const v of [{ v:'m', w:'g' }, { v:'m', w:'SKIP' }]) assert.ok(Object.values(vote(ALL, v).players).every(p => p.isAlive));
});
test('voting out the Jester wins for the Jester', () => assert.equal(vote(ALL, { v:'j' }).winner, 'JESTER'));
test('Town wins when the last Mafia is voted out', () => assert.equal(vote('mdtv', { v:'m' }).winner, 'TOWN'));
test('Mafia wins at parity', () => assert.equal(vote('mdv', { m:'d' }).winner, 'MAFIA'));

test('night turns run one role at a time, even for a dead role', () => {
  room(ALL);
  r.players.d.isAlive = false;
  g.night(r);
  for (const turn of ['PROSTITUTE','MAFIA','DOCTOR','DETECTIVE']) {
    assert.equal(r.turn, turn);
    mock.timers.tick(30000);
  }
  assert.equal(r.phase, 'MORNING_RECAP');
});
test('the morning story names only the dead', () => {
  room(ALL, { e:'t', m:'v', g:'v', t:'m' });
  for (const p of Object.values(r.players)) p.name = 'Name_' + p.id;
  g.resolveNight(r);
  assert.deepEqual([...new Set(r.news.join(' ').match(/Name_\w/g))], ['Name_v']);
  night(ALL, { m:'v', d:'v' });
  assert.ok(r.news.join(' ').match(/surviv|sent it away/));
});
test('the narrator counts the living Mafia, even when one is blocked', () => {
  assert.match(night(ALL, { e:'m', g:'v' }).news.at(-1), /^2 Mafia knives/);
  room(ALL);
  r.players.m.isAlive = false;
  g.resolveNight(r);
  assert.match(r.news.at(-1), /^Only 1 Mafia knife/);
});
test('chat history is only sent during discussion', () => {
  room(ALL);
  r.chat = [{ name:'v', text:'hi' }];
  assert.equal(g.view(r, r.players.v).chat.length, 0);
  r.phase = 'DAY_DISCUSSION';
  assert.equal(g.view(r, r.players.v).chat.length, 1);
});
test('a second visit kills, even after a gap and despite the Doctor', () => {
  night(ALL, { e:'v' });
  assert.equal(r.players.v.isAlive, true);
  for (const actions of [{ e:'w' }, { e:'v', d:'v', m:'v' }]) { r.actions = actions; g.resolveNight(r); }
  assert.equal(r.players.v.isAlive, false);
  assert.match(r.news.join(' '), /\bv\b/);
  assert.doesNotMatch(r.news.join(' '), /visit too many|healing|survived\./);
});
test('two deaths give only the names and the Mafia knives', () => {
  night(ALL, { e:'w' });
  r.actions = { e:'w', m:'v', g:'v' };
  g.resolveNight(r);
  assert.deepEqual(r.news, ['v and w did not survive the night.', '2 Mafia knives are still hidden in this town.']);
});
test('Mafia chat: 2 or more Mafia, living members, Mafia turn only', () => {
  room(ALL);
  Object.assign(r, { turn:'MAFIA', mchat:[{ text:'x' }] });
  const has = id => g.view(r, r.players[id]).mafiaChat;
  r.players.g.role = 'VILLAGER';
  assert.equal(has('m'), false); // a lone Mafia has nobody to talk to
  r.players.g.role = 'GODFATHER';
  assert.deepEqual([has('m'), has('g'), has('d')], [true, true, false]);
  assert.equal(g.view(r, r.players.d).chat.length, 0);
  r.players.m.isAlive = false;
  assert.equal(has('m'), false);
  r.turn = 'DOCTOR';
  assert.equal(has('g'), false);
});
test('players only see the roles they should', () => {
  room(ALL);
  const seen = id => g.view(r, r.players[id]).players.filter(p => p.role).map(p => p.id);
  assert.deepEqual(seen('v'), ['v']);
  assert.deepEqual(seen('m'), ['m', 'g']);
  r.players.d.isAlive = false;
  assert.deepEqual(seen('v'), ['v']); // death reveals nothing
  r.phase = 'GAME_OVER';
  assert.equal(seen('v').length, ALL.length);
});
test('default role counts add up for 6 to 16 players', () => {
  for (let n = 6; n <= 16; n++) {
    room([]);
    for (let i = 0; i < n; i++) r.players[i] = {};
    const c = g.counts(r);
    assert.equal(Object.values(c).reduce((a, b) => a + b), n);
    assert.ok(c.VILLAGER >= 0);
  }
});
