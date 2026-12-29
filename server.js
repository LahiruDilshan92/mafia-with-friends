const express = require('express'), http = require('http'), crypto = require('crypto');
const app = express(), server = http.createServer(app), io = new (require('socket.io').Server)(server);
app.use(express.static(__dirname + '/public'));
const rooms = new Map();
const COLORS = ['#e5484d','#f5a524','#30a46c','#0091ff','#8e4ec6','#e93d82','#12a594','#f76b15'];
const DEF = { discussionTimeSec:600, votingTimeSec:45, nightTimeSec:30, roleRevealTimeSec:10, morningRecapTimeSec:20,
  doctorSelfSave:true, doctorConsecutiveSave:false, notifyRoleblockedTarget:true };
const isMafia = p => p.role === 'MAFIA' || p.role === 'GODFATHER';
const list = r => Object.values(r.players);
const alive = r => list(r).filter(p => p.isAlive);
const actors = r => alive(r).filter(p => !['VILLAGER','JESTER'].includes(p.role));

function preset(n) {
  return { MAFIA: n >= 11 ? 3 : n >= 8 ? 2 : 1, GODFATHER:1, DOCTOR:1, DETECTIVE:1, PROSTITUTE:1, JESTER: n >= 11 ? 1 : 0 };
}
function counts(r) {
  const n = list(r).length, c = { ...preset(n), ...r.custom };
  c.VILLAGER = n - Object.values(c).reduce((a, b) => a + b, 0);
  return c;
}

const mafiaChat = (r, p) => r.phase === 'NIGHT' && r.turn === 'MAFIA' && p.isAlive && isMafia(p) && list(r).filter(isMafia).length > 1;
function view(r, me) {
  const over = r.phase === 'GAME_OVER', mafia = isMafia(me);
  return { code:r.code, phase:r.phase, turn: r.phase === 'NIGHT' ? r.turn : null, round:r.round, paused: !!r.paused, left: r.paused ? r.paused.left : r.endsAt ? r.endsAt - Date.now() : 0, settings:r.settings, counts:counts(r),
    me: { id:me.id, role:me.role, alive:me.isAlive, host:me.isHost, target:r.actions[me.id] || null,
      banned: me.role === 'DOCTOR' && !r.settings.doctorConsecutiveSave ? me.lastSave : null },
    players: list(r).map(p => ({ id:p.id, name:p.name, color:p.color, host:p.isHost, alive:p.isAlive, on:p.isConnected,
      role: over || p === me || (mafia && isMafia(p)) ? p.role : null })),
    hovers: mafia && me.isAlive && r.phase === 'NIGHT' ? r.hovers : {},
    feedback: r.phase === 'MORNING_RECAP' ? r.feedback[me.id] || null : null,
    votes: r.phase === 'DAY_VOTING' ? r.votes : {}, mafiaChat: mafiaChat(r, me), chat: r.phase === 'DAY_DISCUSSION' ? r.chat || [] : mafiaChat(r, me) ? r.mchat || [] : [], skips:r.skips.size, news:r.news, winner:r.winner };
}
const push = r => list(r).forEach(p => p.socketId && io.to(p.socketId).emit('state', view(r, p)));

function go(r, phase, sec, next, fireSec = sec) {
  clearTimeout(r.timer);
  r.phase = phase; r.endsAt = sec ? Date.now() + sec * 1000 : null;
  r.paused = null; r.next = next; r.fireAt = sec ? Date.now() + fireSec * 1000 : null;
  if (sec) r.timer = setTimeout(() => next(r), fireSec * 1000);
  push(r);
}
function pause(r) {
  clearTimeout(r.timer); clearTimeout(r.forfeit);
  r.paused = { left:r.endsAt - Date.now(), fire:r.fireAt - Date.now() };
  push(r);
}
function resume(r) {
  r.endsAt = Date.now() + r.paused.left; r.fireAt = Date.now() + r.paused.fire;
  r.timer = setTimeout(() => r.next(r), r.paused.fire);
  r.paused = null; armForfeit(r); push(r);
}
// Town wins if every living Mafia stays offline for 60 s, unless the host has paused
function armForfeit(r) {
  const gone = () => !['LOBBY','GAME_OVER'].includes(r.phase) && !r.paused && !alive(r).some(x => isMafia(x) && x.isConnected);
  clearTimeout(r.forfeit);
  if (gone()) r.forfeit = setTimeout(() => gone() && end(r, 'TOWN'), 60000);
}
function night(r) {
  Object.assign(r, { actions:{}, hovers:{}, feedback:{}, votes:{}, skips:new Set(), news:[], chat:[], mchat:[] });
  r.queue = ['PROSTITUTE','MAFIA','DOCTOR','DETECTIVE'].filter(k => list(r).some(p => group(p) === k));
  nextTurn(r);
}
const group = p => isMafia(p) ? 'MAFIA' : p.role;
// A role with no living player still gets a turn, so nobody can tell it is gone
function nextTurn(r) {
  r.turn = r.queue.shift();
  if (!r.turn) return resolveNight(r);
  const sec = r.settings.nightTimeSec;
  go(r, 'NIGHT', sec, nextTurn, actors(r).some(p => group(p) === r.turn) ? sec : sec * (0.3 + Math.random() * 0.4));
}
function end(r, winner) { r.winner = winner; go(r, 'GAME_OVER'); }
function checkWin(r) {
  const m = alive(r).filter(isMafia).length;
  if (!m) end(r, 'TOWN'); else if (m >= alive(r).length - m) end(r, 'MAFIA'); else return false;
  return true;
}
const pick = a => a[crypto.randomInt(a.length)];
// Public story of the night: the only name it may ever contain is the victim's
function story(visit, attacked, deaths, probe, knives) {
  const count = knives === 1 ? 'Only 1 Mafia knife is still hidden in this town.' : `${knives} Mafia knives are still hidden in this town.`;
  // Two deaths: names (alphabetical) and knives only, so nobody can tell who caused which
  if (deaths.length > 1) return [`${deaths.map(p => p.name).sort().join(' and ')} did not survive the night.`, count];
  const dead = deaths[0];
  const out = [pick(['The rooster crows over a nervous town.', 'Dawn creeps through the foggy streets.', 'The church bell wakes a town that barely slept.'])];
  if (visit) out.push(pick(['Someone had a late visitor, and lost all track of their plans.', 'A trail of perfume led to one door, where the night took an unexpected turn.']));
  if (dead) out.push(pick([`Footsteps, a muffled cry, then silence. ${dead.name} never saw the sunrise.`, `The baker found ${dead.name}’s door swinging open. ${dead.name} is gone.`]));
  else if (attacked) out.push(pick(['Knives flashed in an alley, but a steady pair of healing hands got there first. Everyone survived.', 'Death came knocking, and someone with a medical bag sent it away.']));
  else out.push(pick(['The knives stayed sheathed. Nobody was eliminated.', 'Not a single scream. Everyone survived the night.']));
  if (probe) out.push(pick(['Elsewhere, a magnifying glass glinted as someone took careful notes.', 'A quiet figure peered through a window, searching for the truth.']));
  out.push(count);
  return out;
}
function resolveNight(r) {
  const s = r.settings, acts = alive(r).filter(p => r.actions[p.id]).map(p => [p, r.players[r.actions[p.id]]]);
  const blocked = new Set();
  let fatal = null; // the Prostitute's second visit to the same player
  const find = role => acts.find(([p]) => p.role === role && !blocked.has(p.id));
  const prostituteAction = find('PROSTITUTE');
  if (prostituteAction) {
    blocked.add(prostituteAction[1].id);
    const [who, t] = prostituteAction;
    who.visited = who.visited || [];
    if (who.visited.includes(t.id)) fatal = t;
    who.visited.push(t.id);
    if (s.notifyRoleblockedTarget && !['VILLAGER','JESTER'].includes(prostituteAction[1].role)) r.feedback[prostituteAction[1].id] = { blocked:true };
  }
  const doc = find('DOCTOR');
  list(r).forEach(p => { if (p.role === 'DOCTOR') p.lastSave = doc ? doc[1].id : null; });
  const tally = {}; let gf = null;
  acts.filter(([p]) => isMafia(p) && !blocked.has(p.id)).forEach(([p, t]) => {
    tally[t.id] = (tally[t.id] || 0) + 1;
    if (p.role === 'GODFATHER') gf = t.id;
  });
  const max = Math.max(0, ...Object.values(tally)), top = Object.keys(tally).filter(id => tally[id] === max);
  const hit = top.includes(gf) ? gf : top[crypto.randomInt(top.length || 1)];
  const dead = hit && hit !== doc?.[1].id ? r.players[hit] : null;
  if (dead) dead.isAlive = false;
  if (fatal) fatal.isAlive = false;
  const det = find('DETECTIVE');
  if (det) r.feedback[det[0].id] = { name:det[1].name, suspicious:det[1].role === 'MAFIA' };
  r.news = story(prostituteAction, hit, [...new Set([dead, fatal].filter(Boolean))], det, alive(r).filter(isMafia).length);
  go(r, 'MORNING_RECAP', s.morningRecapTimeSec, x => checkWin(x) || discuss(x));
}
const discuss = r => go(r, 'DAY_DISCUSSION', r.settings.discussionTimeSec, voting);
const voting = r => { r.votes = {}; go(r, 'DAY_VOTING', r.settings.votingTimeSec, tallyVotes); };
function tallyVotes(r) {
  const t = {};
  for (const [v, id] of Object.entries(r.votes)) if (r.players[v].isAlive) t[id] = (t[id] || 0) + 1;
  const [a, b] = Object.entries(t).sort((x, y) => y[1] - x[1]);
  const out = a && a[0] !== 'SKIP' && (!b || b[1] < a[1]) ? r.players[a[0]] : null;
  if (out) {
    out.isAlive = false;
    if (out.role === 'JESTER') return end(r, 'JESTER');
  }
  r.news = [out ? `The town voted out ${out.name}.` : 'No majority. Nobody was voted out.'];
  if (!checkWin(r)) {
    const news = r.news;
    r.round++; night(r); r.news = news; push(r);
  }
}

io.on('connection', socket => {
  let r, me;
  const fail = m => socket.emit('oops', m);
  function enter(room, token, name) {
    let p = list(room).find(x => x.token === token);
    if (!p) {
      if (room.phase !== 'LOBBY') return fail('That game has already started.');
      if (list(room).length >= 16) return fail('Room is full.');
      if (list(room).some(x => x.name.toLowerCase() === name.toLowerCase())) return fail('That name is taken.');
      p = { id:crypto.randomUUID(), token, name, color:COLORS[list(room).length % 8], isAlive:true, role:null, isHost:!list(room).length };
      room.players[p.id] = p;
    }
    clearTimeout(p.drop); clearTimeout(room.gc);
    if (p.socketId && p.socketId !== socket.id) io.to(p.socketId).emit('replaced');
    p.socketId = socket.id; p.isConnected = true;
    if (isMafia(p)) clearTimeout(room.forfeit);
    r = room; me = p; push(r);
  }
  socket.on('join', d => {
    const name = String(d?.name || '').trim().slice(0, 16), token = String(d?.token || '');
    if (!name || token.length < 16 || me) return fail('Enter your name.');
    let room = rooms.get(String(d.code || '').toUpperCase());
    if (d.create) {
      let code; do code = Array.from({ length:4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); while (rooms.has(code));
      rooms.set(code, room = { code, phase:'LOBBY', round:1, players:{}, settings:{ ...DEF }, custom:{}, actions:{}, hovers:{}, feedback:{}, votes:{}, skips:new Set(), news:[] });
    }
    room ? enter(room, token, name) : socket.emit('gone');
  });
  socket.on('leaveLobby', () => {
    if (!me || me.socketId !== socket.id) return;
    if (r.phase !== 'LOBBY') return fail('You can only leave while in the lobby.');
    const room = r, player = me;
    clearTimeout(player.drop);
    player.socketId = null; player.isConnected = false;
    delete room.players[player.id];
    if (player.isHost) {
      const next = list(room).find(p => p.isConnected) || list(room)[0];
      if (next) next.isHost = true;
    }
    if (!list(room).length) {
      clearTimeout(room.gc); clearTimeout(room.timer);
      rooms.delete(room.code);
    } else {
      push(room);
      if (!list(room).some(p => p.isConnected)) {
        clearTimeout(room.gc);
        room.gc = setTimeout(() => { clearTimeout(room.timer); rooms.delete(room.code); }, 1800000);
      }
    }
    r = me = null;
    socket.emit('leftLobby');
  });
  socket.on('act', ({ type, target, key, delta, text } = {}) => {
    if (!me || me.socketId !== socket.id) return;
    const t = Object.hasOwn(r.players, target) ? r.players[target] : null;
    if (me.isHost && r.phase === 'LOBBY') {
      if (type === 'count' && Object.hasOwn(preset(6), key) && Math.abs(delta) === 1) r.custom[key] = Math.max(0, counts(r)[key] + delta);
      if (type === 'toggle' && typeof DEF[key] === 'boolean') r.settings[key] = !r.settings[key];
      const T = { discussionTimeSec:[30,30,600], votingTimeSec:[15,15,120], nightTimeSec:[5,10,90] };
      if (type === 'time' && Object.hasOwn(T, key) && Math.abs(delta) === 1) r.settings[key] = Math.min(T[key][2], Math.max(T[key][1], r.settings[key] + delta * T[key][0]));
      if (type === 'start') {
        const c = counts(r), n = list(r).length, m = c.MAFIA + c.GODFATHER;
        if (n < 6 || list(r).some(p => !p.isConnected)) return fail('Need at least 6 connected players.');
        if (c.VILLAGER < 0 || m < 1 || m >= n - m || ['GODFATHER','DOCTOR','DETECTIVE','PROSTITUTE','JESTER'].some(k => c[k] > 1)) return fail('Those role counts don’t work.');
        const deck = Object.entries(c).flatMap(([k, v]) => Array(v).fill(k));
        list(r).forEach(p => Object.assign(p, { role:deck.splice(crypto.randomInt(deck.length), 1)[0], isAlive:true, lastSave:null, visited:[] }));
        r.round = 1; r.winner = null; r.news = [];
        return go(r, 'ROLE_REVEAL', r.settings.roleRevealTimeSec, night);
      }
      return push(r);
    }
    const running = !['LOBBY','GAME_OVER'].includes(r.phase);
    if (me.isHost && running && type === 'pause' && !r.paused) return pause(r);
    if (me.isHost && type === 'resume' && r.paused) return resume(r);
    if (me.isHost && ((type === 'again' && r.phase === 'GAME_OVER') || (type === 'stop' && running))) {
      list(r).forEach(p => { if (!p.isConnected) delete r.players[p.id]; else Object.assign(p, { role:null, isAlive:true }); });
      r.winner = null; r.news = []; clearTimeout(r.forfeit);
      return go(r, 'LOBBY');
    }
    if (r.paused && type !== 'chat') return fail('The game is paused.');
    if (!me.isAlive) return fail('You are out of the game.');
    if (r.phase === 'NIGHT' && (type === 'hover' || type === 'night')) {
      if (group(me) !== r.turn || !actors(r).includes(me) || r.actions[me.id]) return;
      if (!t?.isAlive || (isMafia(me) && isMafia(t)) || (me.role === 'PROSTITUTE' && t === me)
        || (me.role === 'DOCTOR' && ((!r.settings.doctorSelfSave && t === me) || (!r.settings.doctorConsecutiveSave && me.lastSave === t.id)))) return fail('You can’t target that player.');
      if (isMafia(me)) r.hovers[me.id] = t.id;
      if (type === 'night') r.actions[me.id] = t.id;
      return actors(r).filter(p => group(p) === r.turn).every(p => r.actions[p.id]) ? nextTurn(r) : push(r);
    }
    if (type === 'chat' && (r.phase === 'DAY_DISCUSSION' || mafiaChat(r, me))) {
      const secret = r.phase === 'NIGHT', key = secret ? 'mchat' : 'chat';
      const body = String(text || '').trim().slice(0, 200);
      if (!body || Date.now() - (me.lastChat || 0) < 800) return;
      me.lastChat = Date.now();
      const msg = { name:me.name, color:me.color, text:body };
      r[key] = [...(r[key] || []), msg].slice(-100);
      return list(r).forEach(p => p.socketId && (!secret || mafiaChat(r, p)) && io.to(p.socketId).emit('msg', msg));
    }
    if (r.phase === 'DAY_DISCUSSION' && type === 'ready') {
      r.skips.add(me.id);
      return alive(r).filter(p => r.skips.has(p.id)).length > alive(r).length / 2 ? voting(r) : push(r);
    }
    if (r.phase === 'DAY_VOTING' && type === 'vote' && (target === 'SKIP' || (t?.isAlive && t !== me))) {
      r.votes[me.id] = target;
      return alive(r).every(p => r.votes[p.id]) ? tallyVotes(r) : push(r);
    }
  });
  socket.on('disconnect', () => {
    if (!me || me.socketId !== socket.id) return;
    const room = r, p = me;
    p.isConnected = false; p.socketId = null;
    if (room.phase === 'LOBBY') p.drop = setTimeout(() => {
      delete room.players[p.id];
      if (p.isHost) { const n = list(room).find(x => x.isConnected) || list(room)[0]; if (n) n.isHost = true; }
      push(room);
    }, 10000);
    else if (p.isHost) { const n = list(room).find(x => x.isConnected); if (n) { p.isHost = false; n.isHost = true; } }
    armForfeit(room);
    if (!list(room).some(x => x.isConnected)) room.gc = setTimeout(() => { clearTimeout(room.timer); rooms.delete(room.code); }, 1800000);
    push(room);
  });
});
if (require.main === module) server.listen(process.env.PORT || 3000, () => console.log('Mafia running on port ' + (process.env.PORT || 3000)));
module.exports = { server, io, DEF, counts, view, resolveNight, tallyVotes, checkWin, night };
