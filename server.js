// Máy chủ game Ma Sói. Chạy: npm install && npm start
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/healthz', (req, res) => res.send('ok'));
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 8e5 });

const rid = () => crypto.randomBytes(6).toString('hex');
const TEAM = { wolf: 'wolf', alpha: 'wolf', seer: 'village', guard: 'village', witch: 'village', hunter: 'village', villager: 'village' };
const REVEAL_ON_DEATH = true; // true: người chết lộ vai ngay
const NCHAR = 12;
const DUR = { intro: 10, night: 30, witch: 15, day: 120, vote: 30, hunter: 15 };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

/* ---------- người dùng ---------- */
const users = new Map(); // token -> {id, name, joined, sockets:Set}
const byId = new Map();  // id -> user
let lobbyChat = [];
let G = null;

const online = u => u && u.sockets.size > 0;
const lobbyList = () => [...users.values()].filter(u => u.joined && u.name && online(u)).map(u => ({ id: u.id, name: u.name, av: u.av }));
function freeAv(u, want) {
  const taken = new Set(lobbyList().filter(p => p.id !== u.id).map(p => p.av));
  if (Number.isInteger(want) && want >= 0 && want < NCHAR && !taken.has(want)) return want;
  if (Number.isInteger(u.av) && !taken.has(u.av)) return u.av;
  for (let i = 0; i < NCHAR; i++) if (!taken.has(i)) return i;
  return Math.floor(Math.random() * NCHAR);
}
const onlineIds = () => [...users.values()].filter(online).map(u => u.id);
const toUser = (id, ev, data) => { const u = byId.get(id); if (u) for (const s of u.sockets) s.emit(ev, data); };
const active = () => G && G.ph !== 'end';

function sendLobby() { io.emit('lobby', { list: lobbyList(), online: onlineIds() }); }

/* ---------- game ---------- */
const pById = id => G.players.find(p => p.id === id);
const RN = { wolf: 'Sói thường', alpha: 'Sói đầu đàn', seer: 'Tiên tri', guard: 'Bảo vệ', witch: 'Phù thủy', hunter: 'Thợ săn', villager: 'Dân làng' };
const nm = id => { const p = pById(id); return p ? p.name : '?'; };
const nmr = id => { const p = pById(id); return p ? p.name + (REVEAL_ON_DEATH ? ' (' + RN[p.role] + ')' : '') : '?'; };
const aliveP = () => G.players.filter(p => p.alive);
const isWolf = p => TEAM[p.role] === 'wolf';
const pk = () => G.gid + '.' + G.ph + '.' + G.day + '.' + G.rv;

function startGame() {
  const pl = shuffle(lobbyList());
  if (pl.length < 6 || pl.length > 12 || active()) return;
  const roles = ['wolf', 'wolf'];
  if (pl.length >= 9) roles.push('alpha');
  roles.push('seer', 'guard', 'hunter');
  if (pl.length >= 9) roles.push('witch');
  while (roles.length < pl.length) roles.push('villager');
  shuffle(roles);
  G = {
    gid: rid(), ph: 'intro', day: 1, rv: 0, until: Date.now() + DUR.intro * 1000,
    players: pl.map((p, i) => ({ id: p.id, name: p.name, av: p.av, role: roles[i], alive: true })),
    acts: {}, guardLast: null, guarded: null, heal: true, poison: true, seer: [], victim: null,
    log: [], tied: null, hq: [], after: null, win: null, chat: { pub: [], wolf: [], dead: [] }
  };
  addLog('Ván mới bắt đầu với ' + pl.length + ' người. Mọi người có 10 giây để xem vai của mình.');
  for (const s of io.sockets.sockets.values()) sendHistory(s);
  broadcast();
}
function pushChat(ch, m) {
  const list = G.chat[ch]; list.push(m); if (list.length > 150) list.shift();
  const vs = list.filter(x => x.voice); if (vs.length > 15) { const old = vs[0]; old.voice = null; old.t = '(tin thoại cũ đã xóa)'; }
  const d = { gid: G.gid, ch, ...m };
  if (ch === 'pub') io.emit('chat', d);
  else if (ch === 'wolf') for (const p of G.players.filter(isWolf)) toUser(p.id, 'chat', d);
  else if (ch === 'dead') for (const p of G.players.filter(p => !p.alive)) toUser(p.id, 'chat', d);
}
function addLog(t) { G.log.push(t); if (G.log.length > 6) G.log.shift(); pushChat('pub', { mid: rid(), sys: 1, t }); }
function setPhase(ph, sec) { G.ph = ph; G.acts = {}; G.until = Date.now() + sec * 1000; broadcast(); }
function checkWin() { const w = aliveP().filter(isWolf).length, o = aliveP().length - w; if (w === 0) return 'village'; if (w >= o) return 'wolf'; return null; }
function endGame(win, msg) { G.ph = 'end'; G.win = win; G.acts = {}; addLog(msg); broadcast(); sendLobby(); }
function kill(ids, after) {
  const newly = [];
  for (const id of ids) { const p = pById(id); if (p && p.alive) { p.alive = false; newly.push(p); if (p.role === 'hunter') G.hq.push(p.id); } }
  // người mới chết thấy lịch sử chat của người chết
  for (const p of newly) toUser(p.id, 'history', { gid: G.gid, ch: 'dead', list: G.chat.dead });
  const w = checkWin();
  if (w) { G.hq = []; return endGame(w, w === 'village' ? 'Tất cả Sói đã bị tiêu diệt. Dân làng thắng!' : 'Số Sói đã bằng số người còn lại. Phe Sói thắng!'); }
  if (G.hq.length) { G.after = after; addLog('Thợ săn ' + nm(G.hq[0]) + ' có 15 giây để bắn một người.'); setPhase('hunter', DUR.hunter); }
  else next(after);
}
function next(after) {
  if (after === 'day') return setPhase('day', DUR.day);
  if (G.day >= 7 && aliveP().some(isWolf)) return endGame('wolf', 'Đã hết 7 ngày mà Sói vẫn còn sống. Phe Sói thắng!');
  G.day++; G.rv = 0; G.tied = null; addLog('Đêm ' + G.day + ' buông xuống.'); setPhase('night', DUR.night);
}
function maxPick(cnt) { const ks = Object.keys(cnt); if (!ks.length) return null; const m = Math.max(...ks.map(k => cnt[k])); const top = ks.filter(k => cnt[k] === m); return top[Math.floor(Math.random() * top.length)]; }
function resolveNight() {
  const a = G.acts;
    const w = G.players.find(p => p.role === 'witch' && p.alive); let healed = false, pois = null;
    if (w) {
      const v = a[w.id] || {};
      if (v.heal && G.heal && G.victim) { healed = true; G.heal = false; }
      const t = pById(v.poison); if (t && G.poison && t.alive && t.id !== w.id) { pois = t.id; G.poison = false; }
    }
    const d = []; if (G.victim && G.victim !== G.guarded && !healed) d.push(G.victim); if (pois && !d.includes(pois)) d.push(pois);
    G.victim = null; G.guarded = null;
    addLog(d.length ? 'Sáng ngày ' + G.day + ': ' + d.map(nmr).join(', ') + ' đã chết đêm qua.' : 'Sáng ngày ' + G.day + ': đêm qua bình yên, không ai chết.');
    kill(d, 'day');
}
function advance() {
  const a = G.acts;
  if (G.ph === 'intro') {
    addLog('Đêm 1 buông xuống, mọi người nhắm mắt.'); setPhase('night', DUR.night);
  } else if (G.ph === 'night') {
    const cnt = {};
    for (const w of aliveP().filter(isWolf)) { const t = pById(a[w.id]); if (t && t.alive && !isWolf(t)) cnt[t.id] = (cnt[t.id] || 0) + 1; }
    G.victim = maxPick(cnt);
    const seer = G.players.find(p => p.role === 'seer' && p.alive);
    if (seer) { const t = pById(a[seer.id]); if (t && t.alive && t.id !== seer.id) G.seer.push({ id: t.id, w: t.role === 'wolf' ? 1 : 0, d: G.day }); }
    const guard = G.players.find(p => p.role === 'guard' && p.alive); G.guarded = null;
    if (guard) { const t = pById(a[guard.id]); if (t && t.alive && t.id !== G.guardLast) G.guarded = t.id; }
    G.guardLast = G.guarded;
    if (G.players.some(p => p.role === 'witch')) setPhase('witch', DUR.witch); else resolveNight();
  } else if (G.ph === 'witch') {
    resolveNight();
  } else if (G.ph === 'hunter') {
    const h = G.hq.shift(); const t = pById(a[h]);
    if (t && t.alive && t.id !== h) { addLog('Thợ săn ' + nm(h) + ' đã bắn chết ' + nmr(t.id) + '.'); kill([t.id], G.after); }
    else { addLog('Thợ săn ' + nm(h) + ' không bắn ai.'); if (G.hq.length) setPhase('hunter', DUR.hunter); else next(G.after); }
  } else if (G.ph === 'day') {
    G.tied = null; setPhase('vote', DUR.vote);
  } else if (G.ph === 'vote') {
    const cnt = {};
    for (const p of aliveP()) {
      const v = a[p.id]; if (v == null) continue;
      if (v === 'none') { cnt.none = (cnt.none || 0) + 1; continue; }
      const t = pById(v); if (t && t.alive && (!G.tied || G.tied.includes(v))) cnt[v] = (cnt[v] || 0) + 1;
    }
    const ks = Object.keys(cnt), m = ks.length ? Math.max(...ks.map(k => cnt[k])) : 0, top = ks.filter(k => cnt[k] === m);
    if (!m || (top.length === 1 && top[0] === 'none')) { addLog('Không ai bị treo cổ hôm nay.'); next('vote'); }
    else if (top.length > 1) {
      if (G.rv === 0) {
        G.rv = 1; G.tied = top.filter(k => k !== 'none');
        addLog('Hòa phiếu giữa ' + G.tied.map(nm).join(', ') + (top.includes('none') ? ' và "không treo ai"' : '') + '. Bỏ phiếu lại.');
        setPhase('vote', DUR.vote);
      } else { addLog('Lại hòa phiếu. Không ai bị treo cổ hôm nay.'); next('vote'); }
    } else { addLog(nmr(top[0]) + ' đã bị dân làng treo cổ.'); kill([top[0]], 'vote'); }
  }
}
function canAct(p) {
  const ph = G.ph;
  if (ph === 'night') return p.alive && ['wolf', 'alpha', 'seer', 'guard'].includes(p.role);
  if (ph === 'witch') return p.alive && p.role === 'witch';
  if (ph === 'day' || ph === 'vote') return p.alive;
  if (ph === 'hunter') return G.hq[0] === p.id;
  return false;
}
function viewFor(p) {
  const wolf = isWolf(p);
  const wv = {}; if (wolf && G.ph === 'night') for (const w of aliveP().filter(isWolf)) if (G.acts[w.id]) wv[w.id] = G.acts[w.id];
  return {
    gid: G.gid, pk: pk(), role: p.role, alive: p.alive, act: G.acts[p.id] ?? null,
    mates: wolf ? G.players.filter(isWolf).map(x => ({ id: x.id, r: x.role })) : null, wv: wolf ? wv : null,
    seer: p.role === 'seer' ? G.seer : null,
    witch: p.role === 'witch' ? { heal: G.heal, poison: G.poison, victim: G.ph === 'witch' ? G.victim : null } : null,
    guardLast: p.role === 'guard' ? G.guardLast : null, hunt: G.ph === 'hunter' && G.hq[0] === p.id
  };
}
function pubState() {
  if (!G) return null;
  const end = G.ph === 'end'; const votes = {};
  if (G.ph === 'vote') for (const k in G.acts) if (typeof G.acts[k] === 'string') votes[k] = G.acts[k];
  return {
    gid: G.gid, ph: G.ph, day: G.day, rv: G.rv, left: Math.max(0, G.until - Date.now()),
    pl: G.players.map(p => (end || (REVEAL_ON_DEATH && !p.alive)) ? { id: p.id, n: p.name, av: p.av, a: p.alive ? 1 : 0, r: p.role } : { id: p.id, n: p.name, av: p.av, a: p.alive ? 1 : 0 }),
    votes, tied: G.tied, skip: G.ph === 'day' ? Object.values(G.acts).filter(v => v === 'skip').length : 0,
    log: G.log, win: G.win, hq: G.ph === 'hunter' ? G.hq[0] : null
  };
}
function broadcast() {
  if (!G) return;
  io.emit('pub', pubState());
  for (const p of G.players) toUser(p.id, 'view', viewFor(p));
}
function sendHistory(s) {
  const u = s.data.user;
  s.emit('history', { gid: 'lobby', ch: 'pub', list: lobbyChat });
  if (!G) return;
  s.emit('history', { gid: G.gid, ch: 'pub', list: G.chat.pub });
  const p = pById(u.id); if (!p) return;
  if (isWolf(p) || G.ph === 'end') s.emit('history', { gid: G.gid, ch: 'wolf', list: isWolf(p) ? G.chat.wolf : [] });
  if (!p.alive) s.emit('history', { gid: G.gid, ch: 'dead', list: G.chat.dead });
}
setInterval(() => { if (active() && Date.now() >= G.until) advance(); }, 400);
setInterval(() => { if (active()) io.emit('pub', pubState()); }, 3000);

/* ---------- kết nối ---------- */
io.on('connection', s => {
  s.on('hello', d => {
    if (s.data.user) return;
    let token = typeof d?.token === 'string' && /^[a-f0-9]{24}$/.test(d.token) ? d.token : null;
    if (!token) token = crypto.randomBytes(12).toString('hex');
    let u = users.get(token);
    if (!u) { u = { id: rid(), name: '', joined: false, sockets: new Set() }; users.set(token, u); byId.set(u.id, u); }
    const name = clean(d?.name, 20); if (name && !u.name) u.name = name;
    u.sockets.add(s); s.data.user = u;
    s.emit('hello', { token, id: u.id, name: u.name, joined: u.joined });
    sendHistory(s);
    if (G) { s.emit('pub', pubState()); const p = pById(u.id); if (p) s.emit('view', viewFor(p)); }
    sendLobby();
  });
  const me = () => s.data.user;
  s.on('join', d => { const u = me(); if (!u) return; const n = clean(d?.name, 20); if (!n) return; u.name = n; u.av = freeAv(u, d?.av); u.joined = true; sendLobby(); });
  s.on('avatar', d => { const u = me(); if (!u || !u.joined) return; const i = d?.i; if (!Number.isInteger(i) || i < 0 || i >= NCHAR) return; if (freeAv(u, i) === i) { u.av = i; sendLobby(); } });
  s.on('leave', () => { const u = me(); if (!u) return; u.joined = false; sendLobby(); });
  s.on('start', () => { const u = me(); if (!u || !u.joined) return; startGame(); });
  s.on('act', d => {
    const u = me(); if (!u || !active() || !d) return; const p = pById(u.id); if (!p) return;
    if (d.pk !== pk() || !canAct(p)) return;
    let v = d.v;
    if (G.ph === 'witch') v = { heal: !!(v && v.heal), poison: v && typeof v.poison === 'string' ? v.poison.slice(0, 20) : null };
    else v = typeof v === 'string' ? v.slice(0, 20) : null;
    G.acts[u.id] = v;
    const al = aliveP();
    if (G.ph === 'vote' && al.every(x => G.acts[x.id] != null)) G.until = Math.min(G.until, Date.now() + 1500);
    if (G.ph === 'day' && al.every(x => G.acts[x.id] === 'skip')) G.until = Date.now() + 1000;
    if (G.ph === 'hunter' && v) G.until = Date.now() + 1000;
    broadcast();
  });
  let lastChat = 0;
  function deliver(u, ch, m) {
    if (!active()) {
      if (!u.joined && !(G && pById(u.id))) return;
      const msg = { ...m, n: u.name }; lobbyChat.push(msg); if (lobbyChat.length > 100) lobbyChat.shift();
      const lv = lobbyChat.filter(x => x.voice); if (lv.length > 10) { lv[0].voice = null; lv[0].t = '(tin thoại cũ đã xóa)'; }
      io.emit('chat', { gid: 'lobby', ch: 'pub', ...msg }); return;
    }
    const p = pById(u.id); if (!p) return;
    if (ch === 'pub') { if (!p.alive || G.ph === 'night' || G.ph === 'witch') return; pushChat('pub', m); }
    else if (ch === 'wolf') { if (!p.alive || !isWolf(p)) return; pushChat('wolf', m); }
    else if (ch === 'dead') { if (p.alive) return; pushChat('dead', m); }
  }
  s.on('chat', d => {
    const u = me(); if (!u || !d) return;
    const now = Date.now(); if (now - lastChat < 400) return; lastChat = now;
    const t = clean(d.t, 200); if (!t) return;
    deliver(u, d.ch, { mid: rid(), from: u.id, t });
  });
  let lastVoice = 0;
  s.on('voice', d => {
    const u = me(); if (!u || !d) return;
    const now = Date.now(); if (now - lastVoice < 1500) return; lastVoice = now;
    const data = d.data; const mime = String(d.mime || '');
    if (!Buffer.isBuffer(data) || data.length < 200 || data.length > 700000 || !/^audio\/[a-z0-9.+-]+(;.*)?$/i.test(mime) || mime.length > 80) return;
    const dur = Math.max(1, Math.min(20, Math.round(+d.dur || 1)));
    deliver(u, d.ch, { mid: rid(), from: u.id, t: '', voice: { mime, dur, data } });
  });
  s.on('disconnect', () => { const u = me(); if (u) { u.sockets.delete(s); sendLobby(); } });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Ma Sói đang chạy ở cổng ' + PORT));
