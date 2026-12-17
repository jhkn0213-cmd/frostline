// Frostline 설원 기지 — game server
// Serves the game page and relays each player's "presence" (position, shots, hits...) to everyone else.
// The server is a dumb relay: it never decides hits. Clients send changed fields only, and the server
// passes each change on within a few milliseconds. It also passes on the short handshake messages
// that let players in the same game open direct WebRTC links to each other (the game data then
// flows both ways at once, and each browser keeps whichever copy arrives first).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MAX_PLAYERS = 64;          // connections, lobby included
const MAX_PRESENCE = 6000;       // bytes of JSON per player
const TICK_MS = 33;              // housekeeping tick
const GAP_MS = 4;                // changes from several players that arrive within 4 ms go out together (8 ms past 6 players, to spare the CPU)
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain' };

// ---------- static files ----------
const cache = new Map();
function file(p) {
  if (!cache.has(p)) cache.set(p, fs.readFileSync(p));
  return cache.get(p);
}
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok ' + peers.size); }
  if (p.endsWith('/')) p += 'index.html';
  const f = path.normalize(path.join(PUB, p));
  if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('not found'); }
  let body = file(f);
  const ext = path.extname(f);
  if (ext === '.html') { // absolute address for link previews (KakaoTalk, Discord...)
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/[^A-Za-z0-9.:\-\[\]]/g, '');
    body = Buffer.from(body.toString('utf8').split('%ORIGIN%').join(`${proto === 'https' ? 'https' : 'http'}://${host}`));
  }
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
});

// ---------- realtime relay ----------
const peers = new Map(); // id -> { ws, pres, q, sz (bytes per field), total, dirty:Set, rm:Set, n, alive }
const left = [];
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,15}$/;
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const send = (ws, o) => { if (ws.readyState === 1) ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };

wss.on('connection', ws => {
  if (peers.size >= MAX_PLAYERS) { ws.close(1013, 'server full'); return; }
  const id = crypto.randomBytes(8).toString('hex');
  const P = { id, ws, pres: {}, q: 0, sz: {}, total: 2, dirty: new Set(), rm: new Set(), n: 0, alive: true };
  peers.set(id, P);
  send(ws, { t: 'w', id, peers: [...peers.values()].filter(o => o !== P).map(o => [o.id, o.pres, o.q]) });
  ws.on('message', buf => {
    if (++P.n > 120) return;                      // more than 120 messages in a second: drop the rest
    let m; try { m = JSON.parse(buf); } catch (e) { return; }
    if (m && m.t === 'ping' && typeof m.c === 'number') { send(ws, { t: 'pong', c: m.c }); return; }
    if (m && m.t === 's') { // direct-link handshake (offer, answer, network candidates) for one other player
      const to = typeof m.to === 'string' && m.to !== id && peers.get(m.to);
      if (to && m.d && typeof m.d === 'object' && Buffer.byteLength(JSON.stringify(m.d)) < 6000) send(to.ws, { t: 's', from: id, d: m.d });
      return;
    }
    if (!m || m.t !== 'p' || !m.f || typeof m.f !== 'object' || Array.isArray(m.f)) return;
    const keys = Object.keys(m.f).filter(k => KEY.test(k)); if (keys.length > 32) return;
    const sz = {}; let total = P.total; // size of this player's whole state, kept per field so nothing is re-measured
    for (const k of keys) { sz[k] = m.f[k] === null ? 0 : Buffer.byteLength(JSON.stringify(m.f[k])) + k.length + 4; total += sz[k] - (P.sz[k] || 0); }
    if (total > MAX_PRESENCE) return;
    for (const k of keys) {
      if (m.f[k] === null) { delete P.pres[k]; delete P.sz[k]; P.rm.add(k); P.dirty.delete(k); }
      else { P.pres[k] = m.f[k]; P.sz[k] = sz[k]; P.dirty.add(k); P.rm.delete(k); }
    }
    P.total = total;
    if (Number.isSafeInteger(m.q) && m.q > P.q) P.q = m.q; // the sender's update counter: browsers use it to keep the newest copy
    castSoon();
  });
  ws.on('pong', () => { P.alive = true; });
  ws.on('close', () => { if (peers.get(id) === P) { peers.delete(id); left.push(id); } });
  ws.on('error', () => {});
});

let lastCast = 0, castT = null;
function broadcast() { // send everyone what changed since the last broadcast
  if (castT) { clearTimeout(castT); castT = null; }
  lastCast = Date.now();
  const u = [];
  for (const P of peers.values()) {
    if (!P.dirty.size && !P.rm.size) continue;
    const f = {}; for (const k of P.dirty) f[k] = P.pres[k];
    u.push([P.id, f, [...P.rm], P.q]); P.dirty.clear(); P.rm.clear();
  }
  const l = left.splice(0);
  if (!u.length && !l.length) return;
  const msg = Buffer.from(JSON.stringify({ t: 'u', u, l })), only = u.length === 1 && !l.length ? u[0][0] : null; // encoded once; nobody gets their own lone update back
  for (const P of peers.values()) if (P.id !== only && P.ws.readyState === 1 && P.ws.bufferedAmount < 2e6) P.ws.send(msg, { binary: false });
}
function castSoon() { if (!castT) castT = setTimeout(broadcast, Math.max(0, (peers.size > 6 ? 2 * GAP_MS : GAP_MS) - (Date.now() - lastCast))); }
setInterval(() => {
  for (const P of peers.values()) P.n = Math.max(0, P.n - 120 * TICK_MS / 1000);
  broadcast();
}, TICK_MS);

setInterval(() => { // drop dead connections
  for (const P of peers.values()) {
    if (!P.alive) { P.ws.terminate(); continue; }
    P.alive = false; try { P.ws.ping(); } catch (e) {}
  }
}, 15000);

server.listen(PORT, () => console.log(`Frostline running on http://localhost:${PORT}`));
