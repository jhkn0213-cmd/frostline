// Frostline 설원 기지 — game server
// Serves the game page and relays each player's "presence" (position, shots, hits...) to everyone else.
// The server is a dumb relay: it never decides hits. Clients send changed fields only; the server
// batches what changed and broadcasts it 20 times a second.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MAX_PLAYERS = 64;          // connections, lobby included
const MAX_PRESENCE = 6000;       // bytes of JSON per player
const TICK_MS = 50;              // 20 broadcasts a second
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
const peers = new Map(); // id -> { ws, pres, dirty:Set, rm:Set, n, alive }
const left = [];
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,15}$/;
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const send = (ws, o) => { if (ws.readyState === 1) ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };

wss.on('connection', ws => {
  if (peers.size >= MAX_PLAYERS) { ws.close(1013, 'server full'); return; }
  const id = crypto.randomBytes(8).toString('hex');
  const P = { id, ws, pres: {}, dirty: new Set(), rm: new Set(), n: 0, alive: true };
  peers.set(id, P);
  send(ws, { t: 'w', id, peers: [...peers.values()].filter(q => q !== P).map(q => [q.id, q.pres]) });
  ws.on('message', buf => {
    if (++P.n > 90) return;                      // more than 90 messages in a second: drop the rest
    let m; try { m = JSON.parse(buf); } catch (e) { return; }
    if (!m || m.t !== 'p' || !m.f || typeof m.f !== 'object' || Array.isArray(m.f)) return;
    const keys = Object.keys(m.f); if (keys.length > 32) return;
    const next = Object.assign({}, P.pres);
    for (const k of keys) { if (!KEY.test(k)) continue; if (m.f[k] === null) delete next[k]; else next[k] = m.f[k]; }
    if (Buffer.byteLength(JSON.stringify(next)) > MAX_PRESENCE) return;
    for (const k of keys) {
      if (!KEY.test(k)) continue;
      if (m.f[k] === null) { P.rm.add(k); P.dirty.delete(k); } else { P.dirty.add(k); P.rm.delete(k); }
    }
    P.pres = next;
  });
  ws.on('pong', () => { P.alive = true; });
  ws.on('close', () => { if (peers.get(id) === P) { peers.delete(id); left.push(id); } });
  ws.on('error', () => {});
});

setInterval(() => { // broadcast what changed
  const u = [];
  for (const P of peers.values()) {
    P.n = Math.max(0, P.n - 90 * TICK_MS / 1000);
    if (!P.dirty.size && !P.rm.size) continue;
    const f = {}; for (const k of P.dirty) f[k] = P.pres[k];
    u.push([P.id, f, [...P.rm]]); P.dirty.clear(); P.rm.clear();
  }
  const l = left.splice(0);
  if (!u.length && !l.length) return;
  const msg = JSON.stringify({ t: 'u', u, l });
  for (const P of peers.values()) if (P.ws.bufferedAmount < 2e6) send(P.ws, msg);
}, TICK_MS);

setInterval(() => { // drop dead connections
  for (const P of peers.values()) {
    if (!P.alive) { P.ws.terminate(); continue; }
    P.alive = false; try { P.ws.ping(); } catch (e) {}
  }
}, 15000);

server.listen(PORT, () => console.log(`Frostline running on http://localhost:${PORT}`));
