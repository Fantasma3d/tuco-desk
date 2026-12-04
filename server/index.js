'use strict';
// Tuco Desk - servidor do PC. Entrega o painel ao celular e executa os comandos (volume, mídia).
// Uso: node server/index.js   (no Linux/macOS roda em modo simulado, útil para mexer na tela)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RpcWorker, PsWorker } = require('./workers');
const { Discovery, Pairing, isPrivateV4, isLoopback, plainIp } = require('./net');
const crypto = require('crypto');
const { MockAudio, MockMedia } = require('./mock');
const { GpuMonitor, MockGpu } = require('./gpu');
const { Equalizer } = require('./eq');

// rodando pela bandeja (sem janela): manda o que seria impresso para um arquivo de log
if (process.env.TUCO_LOG) {
  const out = fs.createWriteStream(process.env.TUCO_LOG, { flags: 'a' });
  const w = (lvl) => (...a) => out.write(`[${new Date().toLocaleTimeString()}] ${lvl}${a.map((x) => (typeof x === 'string' ? x : require('util').inspect(x))).join(' ')}\n`);
  console.log = w(''); console.warn = w('aviso: '); console.error = w('erro: ');
}

const PORT = Number(process.env.TUCO_PORT) || 8770;
const IS_WIN = process.platform === 'win32';
const MOCK = !IS_WIN || process.env.TUCO_MOCK === '1';
const PUBLIC = path.join(__dirname, '..', 'public');
const DATA_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'TucoDesk');

// ---------- estado compartilhado com o celular ----------
const state = { audio: null, media: null, phone: null, gpu: null, todos: [], eq: null, server: { mock: MOCK, startedAt: Date.now() } };
const clients = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
function setState(key, value) { state[key] = value; broadcast(key, key === 'media' ? mediaNow() : value); }
// posição da música corrigida para "agora" (o estado guardado pode ter alguns segundos)
function mediaNow() {
  const m = state.media; if (!m) return m;
  const out = Object.assign({}, m);
  if (m.playing && m.recv) out.pos = Math.min((m.pos || 0) + (Date.now() - m.recv) / 1000, m.dur || Infinity);
  delete out.recv;
  return out;
}
function snapshot() { return Object.assign({}, state, { media: mediaNow() }); }

// ---------- áudio ----------
const audio = MOCK ? new MockAudio() : new RpcWorker('audio-worker.ps1');
audio.on('exit', (code, err) => console.warn('[audio] worker saiu', code, err && err.slice(-300)));
audio.start();
// teclas de mídia num worker separado: não esperam a leitura de volume terminar
const keys = MOCK ? audio : new RpcWorker('keys-worker.ps1');
if (!MOCK) keys.start();
// lê o volume assim que o worker fica pronto (e de novo se ele reiniciar)
audio.on('message', (m) => { if (m.ready) audioCall('state'); });

async function audioCall(op, args) {
  const r = await audio.call(op, args);
  if (r.ok && r.result && r.result.master !== undefined) setState('audio', r.result);
  return r;
}
// atualiza a lista de apps e o volume (caso mudem pelo próprio Windows)
let audioPolling = false;
setInterval(async () => {
  if (audioPolling || clients.size === 0) return;
  audioPolling = true;
  try {
    const r = await audio.call('state');
    if (r.ok && JSON.stringify(r.result) !== JSON.stringify(state.audio)) setState('audio', r.result);
  } finally { audioPolling = false; }
}, 1500).unref();

// ---------- tocando agora ----------
const media = MOCK ? new MockMedia() : new RpcWorker('media-worker.ps1');
media.on('message', (m) => {
  if ('id' in m) return;                     // resposta de comando (seek), não é estado
  if (m.error) { console.warn('[media]', m.error); return; }
  m.recv = Date.now();
  const prev = state.media || {};
  const next = Object.assign({}, m);
  if (!('cover' in m)) next.cover = prev.cover || ''; // a capa só vem quando muda
  setState('media', next);
});
media.start();
if (MOCK) audio.on('mediaKey', (k) => media.skip && media.skip(k));

// ---------- GPU ----------
const gpu = MOCK ? new MockGpu() : new GpuMonitor();
gpu.on('sample', (g) => { state.gpu = g; if (clients.size) broadcast('gpu', g); });
gpu.start();

// ---------- equalizador (Equalizer APO) ----------
const eq = new Equalizer({ dataDir: DATA_DIR, mock: MOCK });
eq.on('change', () => setState('eq', eq.state()));
state.eq = eq.state();
eq.init().catch((e) => console.warn('[eq]', e.message));
async function eqCmd(c) {
  if (c.op === 'eqSet') return { ok: true, result: eq.set(c) };
  if (c.op === 'eqCheck') { await eq.init(); return { ok: true, result: eq.state() }; }
  if (c.op === 'eqFix') return eq.fixPermission();
  if (c.op === 'eqOpen') return eq.openOnPc(c.what);
  return bad();
}

// ---------- to-do (salvo no PC) ----------
const TODO_FILE = path.join(DATA_DIR, 'todos.json');
try { state.todos = JSON.parse(fs.readFileSync(TODO_FILE, 'utf8')); } catch (_) { state.todos = []; }
function saveTodos() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(TODO_FILE + '.tmp', JSON.stringify(state.todos, null, 1));
  fs.renameSync(TODO_FILE + '.tmp', TODO_FILE);
  broadcast('todos', state.todos);
}
function todoCmd(c) {
  const list = state.todos;
  const find = () => list.find((t) => t.id === String(c.id || ''));
  if (c.op === 'todoAdd') {
    const text = String(c.text || '').trim().slice(0, 200);
    if (!text) return bad();
    list.unshift({ id: crypto.randomBytes(6).toString('hex'), text, done: false, at: Date.now() });
    if (list.length > 200) list.length = 200;
  } else if (c.op === 'todoToggle') { const t = find(); if (!t) return bad(); t.done = !t.done; t.doneAt = t.done ? Date.now() : undefined; }
  else if (c.op === 'todoDelete') { const i = list.findIndex((t) => t.id === String(c.id || '')); if (i < 0) return bad(); list.splice(i, 1); }
  else if (c.op === 'todoClearDone') { state.todos = list.filter((t) => !t.done); }
  saveTodos();
  return { ok: true, result: state.todos };
}

// ---------- celular (rede do tethering USB) ----------
const SERVER_ID = crypto.randomBytes(6).toString('hex');
const pairing = new Pairing({ dataDir: DATA_DIR });
const discovery = new Discovery({ port: PORT, id: SERVER_ID, name: os.hostname() });
if (process.env.TUCO_DISCOVERY !== '0') discovery.start();
state.phone = { connected: 0 };
function updatePhone() { setState('phone', { connected: clients.size }); }

// ---------- comandos vindos do celular ----------
const MEDIA_KEYS = new Set(['playpause', 'next', 'prev', 'stop']);
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };

async function handleCmd(c) {
  switch (c && c.op) {
    case 'setMaster': { const v = int(c.value, 0, 100); return v === null ? bad() : audioCall('setMaster', { value: v }); }
    case 'muteMaster': return audioCall('muteMaster', { value: !!c.value });
    case 'setApp': {
      const pid = int(c.pid, 0, 2 ** 31), v = int(c.value, 0, 100);
      return pid === null || v === null ? bad() : audioCall('setApp', { pid, value: v });
    }
    case 'muteApp': { const pid = int(c.pid, 0, 2 ** 31); return pid === null ? bad() : audioCall('muteApp', { pid, value: !!c.value }); }
    case 'media': return MEDIA_KEYS.has(c.key) ? keys.call('media', { key: c.key }) : bad();
    case 'seek': {
      const v = Number(c.value), dur = (state.media && state.media.dur) || 0;
      if (!Number.isFinite(v) || v < 0 || (dur && v > dur)) return bad();
      return media.call('seek', { value: v }, 4000);
    }
    case 'eqSet': case 'eqCheck': case 'eqFix': case 'eqOpen': return eqCmd(c);
    case 'todoAdd': case 'todoToggle': case 'todoDelete': case 'todoClearDone': return todoCmd(c);
    default: return bad();
  }
}
function bad() { return { ok: false, error: 'comando inválido' }; }

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
};

// Host precisa ser localhost ou um IP privado (bloqueia sites tentando falar com o servidor por DNS)
function hostOk(req) {
  const h = String(req.headers.host || '').toLowerCase();
  if (h === `localhost:${PORT}` || h === `127.0.0.1:${PORT}` || h === `[::1]:${PORT}`) return true;
  const m = h.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/);
  return !!m && Number(m[2]) === PORT && isPrivateV4(m[1]);
}
// só a rede local (tethering) e o próprio PC
function sourceOk(req) {
  const ip = plainIp(req.socket.remoteAddress);
  return isLoopback(req.socket.remoteAddress) || isPrivateV4(ip);
}
function tokenOf(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)tuco=([a-f0-9]{64})/);
  return m ? m[1] : '';
}
// no próprio PC não precisa parear; de fora, precisa de token
const LOCAL_FREE = process.env.TUCO_LOCAL_FREE !== '0'; // 0 = exige pareamento até no PC (testes)
function authed(req) { return (LOCAL_FREE && isLoopback(req.socket.remoteAddress)) || pairing.valid(tokenOf(req)); }

function sendJson(res, code, obj) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, SECURITY));
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('muito grande')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, SECURITY); return res.end('não encontrado'); }
    res.writeHead(200, Object.assign({ 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }, SECURITY));
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  if (!hostOk(req) || !sourceOk(req)) { res.writeHead(421); return res.end(); }
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/api/hello') return sendJson(res, 200, { app: 'tuco-desk', id: SERVER_ID, name: os.hostname(), paired: authed(req) });
    if (req.method === 'POST' && p === '/api/pair') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 415, bad());
      let body; try { body = JSON.parse(await readBody(req, 1024)); } catch (_) { return sendJson(res, 400, bad()); }
      const token = pairing.pair(String(body.code || ''), body.name);
      if (!token) return sendJson(res, 403, { ok: false, error: 'código errado' });
      res.setHeader('Set-Cookie', `tuco=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=315360000`);
      return sendJson(res, 200, { ok: true, token });
    }
    // controle local, só do próprio PC (usado pelo ícone da bandeja)
    if (p.startsWith('/api/local/')) {
      if (!isLoopback(req.socket.remoteAddress)) return sendJson(res, 403, bad());
      if (req.method === 'GET' && p === '/api/local/status') return sendJson(res, 200, { ok: true, code: pairing.code, clients: clients.size, paired: pairing.devices.length, port: PORT });
      if (req.method === 'POST' && p === '/api/local/quit' && /^application\/json/.test(req.headers['content-type'] || '')) {
        sendJson(res, 200, { ok: true }); setTimeout(shutdown, 50); return;
      }
      if (req.method === 'POST' && p === '/api/local/forget' && /^application\/json/.test(req.headers['content-type'] || '')) {
        pairing.devices = []; pairing.save(); for (const c of clients) c.end(); return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 404, bad());
    }
    if (p.startsWith('/api/') && !authed(req)) return sendJson(res, 401, { ok: false, error: 'pareamento necessário' });
    if (req.method === 'GET' && p === '/api/state') { if (!state.audio) await audioCall('state'); return sendJson(res, 200, snapshot()); }
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive' }, SECURITY));
      res.write('retry: 1500\n\n');
      { const snap = snapshot(); for (const k of Object.keys(snap)) if (snap[k]) res.write(`event: ${k}\ndata: ${JSON.stringify(snap[k])}\n\n`); }
      clients.add(res); updatePhone();
      req.on('close', () => { clients.delete(res); updatePhone(); });
      if (!state.audio) audioCall('state');
      return;
    }
    if (req.method === 'POST' && p === '/api/cmd') {
      // exige JSON: um site comum não consegue mandar isso sem permissão (CORS)
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 415, bad());
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (_) { return sendJson(res, 400, bad()); }
      const r = await handleCmd(body);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'GET' && !p.startsWith('/api/')) return serveStatic(req, res, p);
    sendJson(res, 404, { ok: false, error: 'não encontrado' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'erro interno' });
  }
});

// mantém as conexões SSE vivas
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 15000).unref();

// escuta em todas as interfaces; quem não é do próprio PC ou da rede local é recusado acima
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Tuco Desk rodando em http://localhost:${PORT}/ ${MOCK ? '(modo simulado)' : ''}`);
});
// o túnel do ADB às vezes chega por IPv6 (::1); escuta lá também se o PC tiver IPv6
const server6 = http.createServer((req, res) => server.emit('request', req, res));
server6.on('error', () => { /* sem IPv6: tudo bem */ });
server6.listen(PORT, '::1');
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`A porta ${PORT} está ocupada. Feche o outro Tuco Desk ou use TUCO_PORT=outra_porta.`);
  else console.error(e);
  process.exit(1);
});

async function shutdown() {
  audio.stop(); if (keys !== audio) keys.stop(); media.stop(); gpu.stop(); discovery.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { server, handleCmd, state, pairing };
