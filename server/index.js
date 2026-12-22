'use strict';
// Tuco Desk - servidor do PC. Entrega o painel ao celular e executa os comandos (volume, mídia).
// Uso: node server/index.js   (no Linux/macOS roda em modo simulado, útil para mexer na tela)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RpcWorker, PsWorker } = require('./workers');
const { Discovery, Pairing, isPrivateV4, isLoopback, plainIp, lanInterfaces } = require('./net');
const { ButtonBox, MockBoxWorker } = require('./buttonbox');
const { System } = require('./system');
const crypto = require('crypto');
const { MockAudio, MockMedia } = require('./mock');
const { GpuMonitor, MockGpu } = require('./gpu');
const { Equalizer } = require('./eq');

// as últimas linhas do log ficam na memória (vão no relatório de diagnóstico); rodando pela bandeja/app,
// também vão para o arquivo do TUCO_LOG
const LOG_RING = [];
const logState = { file: process.env.TUCO_LOG || '', fileError: '' };
{
  const util = require('util');
  let out = null;
  if (logState.file) {
    try {
      out = fs.createWriteStream(logState.file, { flags: 'a' });
      out.on('error', (e) => { logState.fileError = e.message; out = null; });
    } catch (e) { logState.fileError = e.message; }
  }
  const orig = { log: console.log, warn: console.warn, error: console.error };
  const w = (lvl, k) => (...a) => {
    const line = `[${new Date().toLocaleTimeString('pt-BR')}] ${lvl}${a.map((x) => (typeof x === 'string' ? x : util.inspect(x))).join(' ')}`;
    LOG_RING.push(line); if (LOG_RING.length > 400) LOG_RING.splice(0, LOG_RING.length - 400);
    if (out) out.write(line + '\n'); else if (!logState.file) orig[k](...a);
  };
  console.log = w('', 'log'); console.warn = w('aviso: ', 'warn'); console.error = w('erro: ', 'error');
}

const PORT = Number(process.env.TUCO_PORT) || 8770;
const IS_WIN = process.platform === 'win32';
const MOCK = !IS_WIN || process.env.TUCO_MOCK === '1';
const PUBLIC = path.join(__dirname, '..', 'public');
const DATA_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'TucoDesk');

// ---------- estado compartilhado com o celular ----------
const state = { audio: null, media: null, phone: null, gpu: null, todos: [], eq: null, mic: null, server: { mock: MOCK, startedAt: Date.now() } };
const clients = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
// janela do Tuco no PC (só localhost): eventos próprios, não conta como celular conectado
const localClients = new Set();
function broadcastLocal(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of localClients) res.write(msg);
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
  if (m.coverErr) console.warn('[media] capa:', m.coverErr, '-', m.app, '-', m.title);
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

// ---------- microfone (padrão do Windows) ----------
async function micCall(value) {
  if (value === 'toggle') {
    const cur = await audio.call('mic');
    if (!cur.ok) return cur;
    value = !cur.result.muted;
  }
  const r = await audio.call('mic', value === undefined ? {} : { value: !!value });
  if (r.ok && JSON.stringify(r.result) !== JSON.stringify(state.mic)) { setState('mic', r.result); broadcastLocal('mic', r.result); }
  return r;
}
audio.on('message', (m) => { if (m.ready) micCall(); });

// ---------- button box (Arduino na serial) ----------
const boxWorker = MOCK ? new MockBoxWorker() : new PsWorker('buttonbox-worker.ps1');
boxWorker.on('exit', (code, err) => { if (err) console.warn('[buttonbox] leitor saiu', code, err.slice(-300)); });
const box = new ButtonBox({
  dataDir: DATA_DIR, worker: boxWorker,
  io: {
    key: (vk, down) => keys.call('key', { vk, down }).then((r) => { if (!r.ok) console.warn('[buttonbox] tecla', vk, r.error); }),
    media: (key) => keys.call('media', { key }),
    mic: (v) => micCall(v),
  },
});
box.on('change', (s) => broadcastLocal('bbox', s));
box.on('inputs', (bits) => broadcastLocal('bboxIn', bits));
box.start();
const system = new System({ mock: MOCK, logFile: process.env.TUCO_LOG });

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
function updatePhone() { setState('phone', { connected: clients.size }); broadcastLocal('local', localStatus()); }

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

// ---------- janela do PC (só localhost) ----------
const devId = (d) => d.hash.slice(0, 12);
function localStatus() {
  return {
    ok: true, code: pairing.code, clients: clients.size, paired: pairing.devices.length, port: PORT, mock: MOCK,
    devices: pairing.devices.map((d) => ({ id: devId(d), name: d.name, at: d.at })),
    ips: lanInterfaces().map((i) => ({ name: i.name, address: i.address })),
    canRestart: !!process.env.TUCO_LOG, startedAt: state.server.startedAt,
  };
}
async function localCmd(c) {
  switch (c && c.op) {
    case 'status': return { ok: true, result: Object.assign(localStatus(), { autostart: await system.getAutostart(), oldBox: await system.oldBox(), mic: state.mic, bbox: box.state() }) };
    case 'newCode': pairing.newCode(); broadcastLocal('local', localStatus()); return { ok: true };
    case 'forget': pairing.devices = []; pairing.save(); for (const r of clients) r.end(); broadcastLocal('local', localStatus()); return { ok: true };
    case 'forgetOne': {
      const before = pairing.devices.length;
      pairing.devices = pairing.devices.filter((d) => devId(d) !== String(c.id || ''));
      if (pairing.devices.length === before) return bad();
      pairing.save(); broadcastLocal('local', localStatus()); return { ok: true };
    }
    case 'autostart': return { ok: await system.setAutostart(!!c.value), result: await system.getAutostart() };
    case 'openLog': return { ok: system.openLog() };
    case 'restart':
      if (!process.env.TUCO_LOG) return { ok: false, error: 'só funciona com o Tuco aberto pela bandeja' };
      setTimeout(shutdown, 150); return { ok: true }; // a bandeja percebe e sobe o servidor de novo
    case 'mic': return micCall(c.value === 'toggle' ? 'toggle' : c.value === undefined ? undefined : !!c.value);
    case 'bboxConfig': return { ok: true, result: box.setConfig(c.config || {}) };
    case 'bboxReset': return { ok: true, result: box.reset() };
    case 'oldBoxOff': return { ok: true, result: await system.disableOldBox() };
    case 'oldBox': return { ok: true, result: await system.oldBox() };
    case 'debug': { const text = await debugReport(c.appVersion); return { ok: true, result: { text } }; }
    case 'debugSave': {
      const text = await debugReport(c.appVersion);
      const r = system.saveReport(text);
      return r ? { ok: true, result: { text, file: r } } : { ok: false, error: 'não consegui salvar o arquivo' };
    }
    case 'bboxSim': // só no modo simulado: finge que a Arduino mandou esse estado
      if (!MOCK || !/^[01]{9}$/.test(String(c.bits))) return bad();
      boxWorker.simulate(String(c.bits)); return { ok: true };
    default: return bad();
  }
}

// ---------- relatório de diagnóstico (botão em Opções) ----------
async function debugReport(appVersion) {
  const probe = MOCK ? { probe: { mock: true } } : await media.call('probeCover', {}, 10000);
  const m = mediaNow() || {};
  const mediaInfo = Object.assign({}, m, { cover: m.cover ? `(${m.cover.length} caracteres base64)` : '(nenhuma)' });
  const audioInfo = state.audio ? { master: state.audio.master, muted: state.audio.muted, apps: (state.audio.apps || []).map((x) => `${x.name} ${x.volume}%${x.muted ? ' mudo' : ''}${x.err ? ' erro: ' + x.err : ''} (${x.via || '?'})`) } : null;
  const st = localStatus();
  const sections = [
    ['Tuco Desk', { app: appVersion || '?', node: process.version, windows: `${os.type()} ${os.release()} ${os.arch()}`, simulado: MOCK,
      ligadoDesde: new Date(state.server.startedAt).toLocaleString('pt-BR'), agora: new Date().toLocaleString('pt-BR'),
      log: logState.file || '(sem arquivo)', erroNoLog: logState.fileError || '(nenhum)', exe: process.env.TUCO_APP_EXE || '(fora do app)' }],
    ['Celular', { conectados: st.clients, pareados: st.devices.map((d) => d.name), ips: st.ips.map((i) => `${i.name}: ${i.address}`), porta: st.port }],
    ['Tocando agora', mediaInfo],
    ['Teste da capa agora', probe.probe || probe],
    ['Volume', audioInfo],
    ['Microfone', state.mic],
    ['Button box', { status: box.status, leitura: box.bits, ligada: box.config.enabled }],
    ['GPU', state.gpu],
    ['Equalizador', state.eq && { ligado: state.eq.enabled, preset: state.eq.preset, apo: state.eq.apo }],
  ];
  const fmt = (v) => JSON.stringify(v, null, 2);
  return sections.map(([t, v]) => `=== ${t} ===\n${fmt(v)}`).join('\n\n') +
    `\n\n=== Últimas linhas do log (${LOG_RING.length}) ===\n${LOG_RING.join('\n')}\n`;
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' http://ipc.localhost ipc:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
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
        return sendJson(res, 200, await localCmd({ op: 'forget' }));
      }
      if (req.method === 'GET' && p === '/api/local/events') {
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive' }, SECURITY));
        res.write('retry: 1500\n\n');
        res.write(`event: local\ndata: ${JSON.stringify(localStatus())}\n\n`);
        res.write(`event: bbox\ndata: ${JSON.stringify(box.state())}\n\n`);
        if (state.mic) res.write(`event: mic\ndata: ${JSON.stringify(state.mic)}\n\n`);
        localClients.add(res);
        req.on('close', () => localClients.delete(res));
        return;
      }
      if (req.method === 'POST' && p === '/api/local/cmd') {
        if (!/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 415, bad());
        let body; try { body = JSON.parse(await readBody(req, 32 * 1024)); } catch (_) { return sendJson(res, 400, bad()); }
        const r = await localCmd(body);
        return sendJson(res, r.ok ? 200 : 400, r);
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
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); for (const r of localClients) r.write(': ping\n\n'); }, 15000).unref();
// com a janela do PC aberta, acompanha o microfone (pode ser mudado pelo próprio Windows ou pelo Discord)
setInterval(() => { if (localClients.size) micCall(); }, 2000).unref();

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
  box.stop(); audio.stop(); if (keys !== audio) keys.stop(); media.stop(); gpu.stop(); discovery.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { server, handleCmd, localCmd, state, pairing, box };
