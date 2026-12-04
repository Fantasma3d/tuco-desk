'use strict';
// Tuco Desk - painel do celular
const $ = (id) => document.getElementById(id);
const app = window.TucoApp || null; // existe quando aberto pelo APK
const S = { audio: null, media: null, gpu: null, todos: [] };

// ---------- comandos ----------
function cmd(o) {
  poke();
  return fetch('/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) })
    .then((r) => r.json()).catch(() => ({ ok: false }));
}
const throttles = {};
// manda no máximo a cada 70 ms enquanto arrasta, e sempre o último valor
function throttle(key, fn) {
  const t = throttles[key] || (throttles[key] = { busy: false, pending: null });
  t.pending = fn;
  if (t.busy) return;
  const run = () => { const f = t.pending; t.pending = null; if (!f) { t.busy = false; return; } t.busy = true; f(); setTimeout(run, 70); };
  run();
}
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function svg(path) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', path); s.append(p); return s; }
const ICON = {
  vol: 'M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z',
  mute: 'M3 9v6h4l5 5V4L7 9zm18.4 3-2.9-2.9-1.4 1.4 2.9 2.9-2.9 2.9 1.4 1.4 2.9-2.9 2.9 2.9 1.4-1.4-2.9-2.9 2.9-2.9-1.4-1.4z',
  check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  x: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
};
function setRange(r, v) { r.value = v; r.style.setProperty('--p', v + '%'); }

// ---------- preferências (ficam salvas no celular) ----------
const PREF_DEF = { theme: 'glass', accent: 'cover', corners: 'g2', backdrop: true, blur: 'full', anim: 'full' };
let prefs = {}; try { prefs = JSON.parse(localStorage.getItem('prefs') || '{}'); } catch (_) { /* */ }
const pref = (k) => (k in prefs ? prefs[k] : PREF_DEF[k]);
function setPref(k, v) {
  prefs[k] = v; try { localStorage.setItem('prefs', JSON.stringify(prefs)); } catch (_) { /* */ }
  applyPrefs();
  if (k === 'blur' && lastCover) { const c = lastCover; lastCover = null; applyCover(c); } // refaz o fundo no tamanho certo
}
function applyPrefs() {
  const c = document.documentElement.classList;
  [...c].forEach((x) => { if (/^(theme|blur|anim|corners)-/.test(x)) c.remove(x); });
  c.add('theme-' + pref('theme'), 'blur-' + pref('blur'), 'anim-' + pref('anim'), 'corners-' + pref('corners'));
  c.toggle('no-backdrop', pref('backdrop') === false);
  document.querySelectorAll('[data-pref]').forEach((g) => {
    const v = pref(g.dataset.pref);
    if (g.type === 'checkbox') g.checked = v !== false;
    else g.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  });
  if (typeof applyAccent === 'function') applyAccent();
}
document.querySelectorAll('[data-pref]').forEach((g) => {
  if (g.type === 'checkbox') g.onchange = () => setPref(g.dataset.pref, g.checked);
  else g.querySelectorAll('button').forEach((b) => { b.onclick = () => setPref(g.dataset.pref, b.dataset.v); });
});
$('ecoBtn').onclick = () => { Object.assign(prefs, { theme: 'amoled', blur: 'off', anim: 'off', backdrop: false }); setPref('anim', 'off'); };
{
  const g2 = window.CSS && CSS.supports && CSS.supports('corner-shape', 'squircle');
  const wv = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1];
  $('g2Info').textContent = g2 ? 'Curva contínua (squircle), como no iOS' : 'Este WebView não suporta G2' + (wv ? ' (Chrome ' + wv + '; precisa do 139+)' : '') + ': usa redondo';
  $('aboutLine').textContent = 'Tuco Desk' + (wv ? ' · WebView ' + wv : '') + (g2 ? ' · G2 ativo' : '');
}
applyPrefs();

// ---------- abas ----------
const main = $('shift');
const tabs = [...document.querySelectorAll('.tab')];
function go(i, smooth = true) { main.scrollTo({ left: i * main.clientWidth, behavior: smooth && pref('anim') !== 'off' ? 'smooth' : 'auto' }); }
function markTab() {
  const i = Math.round(main.scrollLeft / main.clientWidth);
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', +b.dataset.go === i));
  try { localStorage.setItem('tab', i); } catch (_) { /* */ }
}
document.querySelectorAll('.tabbar button').forEach((b) => { b.onclick = () => { poke(); go(+b.dataset.go); }; });
main.addEventListener('scroll', () => requestAnimationFrame(markTab), { passive: true });
window.addEventListener('resize', () => go(+(localStorage.getItem('tab') || 1), false));
let startTab = 1; try { startTab = +(localStorage.getItem('tab') ?? 1); } catch (_) { /* */ }
requestAnimationFrame(() => { go(startTab, false); markTab(); });

// ---------- mídia ----------
// resposta imediata na tela; o PC confirma depois
let optimistic = null; // { playing, until }
document.querySelectorAll('[data-key]').forEach((b) => {
  b.onclick = () => {
    const k = b.dataset.key;
    if (k === 'playpause') {
      const now = !document.body.classList.contains('playing');
      optimistic = { playing: now, until: Date.now() + 2000 };
      document.body.classList.toggle('playing', now);
      if (S.media) { S.media.pos = curPos(); S.media.at = Date.now(); S.media.playing = now; }
    } else carouselOut(k === 'next' ? 1 : -1);
    if (navigator.vibrate) navigator.vibrate(8);
    cmd({ op: 'media', key: k });
  };
});
function curPos() { const m = S.media || {}; let p = m.pos || 0; if (m.playing && m.at) p += (Date.now() - m.at) / 1000; return Math.min(p, m.dur || p); }

var coverAccent = null; // var: applyPrefs() roda antes desta linha
function applyAccent() {
  const a = pref('accent');
  document.documentElement.style.setProperty('--accent', a !== 'cover' ? a : coverAccent || '160 200 255');
}
// com desfoque leve/sem desfoque a capa do fundo é reduzida para poucos pixels: esticada, ela já fica borrada sem custo de GPU
function backdropSrc(cover) {
  const b = pref('blur'); if (b === 'full') return Promise.resolve(cover);
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => { const n = b === 'light' ? 24 : 10; const c = document.createElement('canvas'); c.width = c.height = n;
      c.getContext('2d').drawImage(img, 0, 0, n, n); res(c.toDataURL()); };
    img.onerror = () => res(cover); img.src = cover;
  });
}
function accentFrom(dataUrl) {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 24;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
    const d = x.getImageData(0, 0, 24, 24).data;
    // média ponderada pela saturação: pega a cor "viva" da capa, não o cinza
    let r = 0, g = 0, b = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      const k = (mx - mn) / 255 * (mx / 255) + 0.02; r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
    }
    r /= w; g /= w; b /= w;
    // clareia até ficar legível no preto
    const l = Math.max(r, g, b) || 1, f = Math.max(1, 200 / l);
    const c3 = [r, g, b].map((v) => Math.min(255, Math.round(v * f)));
    coverAccent = c3.join(' '); applyAccent();
  };
  img.src = dataUrl;
}

// ---------- carrossel ao trocar de música ----------
// toque em próxima/anterior: a capa sai para o lado na hora; quando o PC confirma a música nova, ela entra pelo outro lado
const carousel = { phase: 'idle', dir: 1, out: null, timer: null };
const slideEls = () => [document.querySelector('.cover-wrap'), document.querySelector('.now-text')];
const EASE_OUT = 'cubic-bezier(.4, 0, .9, .6)', EASE_IN = 'cubic-bezier(.15, .9, .3, 1.15)';
function carouselOut(dir) {
  if (pref('anim') !== 'full') return Promise.resolve(); // reduzidas/sem: troca direto
  if (carousel.phase === 'out') return carousel.out;
  carousel.phase = 'out'; carousel.dir = dir;
  const anims = slideEls().map((el, i) => el.animate([
    { transform: 'translateX(0) rotateY(0) scale(1)', opacity: 1 },
    { transform: `translateX(${-dir * 75}%) rotateY(${dir * 35}deg) scale(.78)`, opacity: 0 },
  ], { duration: 240 + i * 40, easing: EASE_OUT, fill: 'forwards' }));
  carousel.out = Promise.all(anims.map((x) => x.finished.catch(() => {})));
  // a música não mudou (ex.: player sem próxima)? volta pelo mesmo lado
  clearTimeout(carousel.timer);
  carousel.timer = setTimeout(() => { if (carousel.phase === 'out') carouselIn(-dir); }, 2200);
  return carousel.out;
}
function carouselIn(fromDir) {
  clearTimeout(carousel.timer);
  if (pref('anim') !== 'full') { carousel.phase = 'idle'; if (pref('anim') === 'reduced') slideEls().forEach((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 })); return; }
  carousel.phase = 'in';
  slideEls().forEach((el, i) => {
    el.getAnimations().forEach((x) => x.cancel());
    const a = el.animate([
      { transform: `translateX(${fromDir * 75}%) rotateY(${-fromDir * 35}deg) scale(.78)`, opacity: 0 },
      { transform: 'translateX(0) rotateY(0) scale(1)', opacity: 1 },
    ], { duration: 420 + i * 60, delay: i * 30, easing: EASE_IN, fill: 'backwards' });
    a.finished.then(() => { carousel.phase = 'idle'; }).catch(() => {});
  });
}

let lastCover = null, bdFlip = false;
function applyCover(cover) {
  if (cover === lastCover) return;
  lastCover = cover;
  $('cover').src = cover; $('miniCover').src = cover;
  if (cover) {
    // fundo: a camada nova aparece por cima da antiga (fade), sem piscar preto
    bdFlip = !bdFlip;
    const on = $(bdFlip ? 'bdA' : 'bdB'), off = $(bdFlip ? 'bdB' : 'bdA');
    backdropSrc(cover).then((src) => {
      on.style.backgroundImage = `url("${src}")`; on.style.zIndex = 1; off.style.zIndex = 0;
      on.classList.remove('show'); void on.offsetWidth; on.classList.add('show');
      setTimeout(() => off.classList.remove('show'), 1100);
    });
    accentFrom(cover);
  } else applyAccent();
}
function applyText(m, has) {
  $('title').textContent = has ? m.title : 'Nada tocando';
  $('artist').textContent = has ? (m.artist || '') : '';
  $('miniTitle').textContent = has ? m.title : 'Nada tocando';
  $('miniArtist').textContent = has ? (m.artist || '') : '';
}

let shownSong = null;
function renderMedia() {
  const m = S.media || {};
  const has = !!(m.title && !m.none);
  // enquanto o PC não confirma o play/pausa, mantém o que o toque mostrou
  if (optimistic && Date.now() < optimistic.until && m.playing !== optimistic.playing) m.playing = optimistic.playing;
  else optimistic = null;
  document.body.classList.toggle('playing', !!m.playing);
  $('nowSource').textContent = has ? 'Tocando no ' + appName(m.app) : 'Tocando agora';
  const cover = m.cover ? 'data:image/jpeg;base64,' + m.cover : '';
  const song = has ? m.title + '|' + (m.artist || '') : '';
  if (shownSong !== null && song !== shownSong && has) {
    // música mudou: carrossel (se a troca veio do PC, sai para a esquerda como "próxima")
    shownSong = song;
    const dir = carousel.phase === 'out' ? carousel.dir : 1;
    carouselOut(dir).then(() => { applyText(S.media || m, true); applyCover(S.media && S.media.cover ? 'data:image/jpeg;base64,' + S.media.cover : cover); carouselIn(dir); });
  } else {
    shownSong = song;
    if (carousel.phase !== 'out') { applyText(m, has); applyCover(cover); }
  }
  $('backdrop').classList.toggle('on', !!cover);
  tickProgress();
}
function appName(id) {
  const s = String(id || '').toLowerCase();
  if (s.includes('spotify')) return 'Spotify';
  if (s.includes('chrome')) return 'Chrome';
  if (s.includes('edge')) return 'Edge';
  if (s.includes('firefox')) return 'Firefox';
  if (s.includes('vlc')) return 'VLC';
  return String(id || 'PC').replace(/\.exe$/i, '').split(/[!\\.]/).pop() || 'PC';
}
function tickProgress() {
  const m = S.media || {};
  if (seek.dragging) return;
  if (!m.dur) { $('prog').style.width = '0'; $('miniProg').style.width = '0'; $('tPos').textContent = '0:00'; $('tDur').textContent = '0:00'; return; }
  const pos = curPos();
  const pct = (pos / m.dur * 100).toFixed(2) + '%';
  $('prog').style.width = pct; $('miniProg').style.width = pct; $('thumb').style.left = pct;
  $('tPos').textContent = fmt(pos); $('tDur').textContent = fmt(m.dur);
}
setInterval(tickProgress, 500);

// ---------- escolher o momento da música ----------
// toque na barra: aparece a bolinha; arrasta e solta para pular. Some sozinha depois de 3 s parada.
const seek = { dragging: false, target: 0, hideT: null };
const progEl = $('progress');
function seekAt(e) {
  const r = progEl.querySelector('.track').getBoundingClientRect();
  const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const m = S.media || {}; seek.target = f * (m.dur || 0);
  const pct = (f * 100).toFixed(2) + '%';
  $('prog').style.width = pct; $('thumb').style.left = pct; $('tPos').textContent = fmt(seek.target);
}
function armHide() { clearTimeout(seek.hideT); seek.hideT = setTimeout(() => progEl.classList.remove('seek'), 3000); }
progEl.addEventListener('pointerdown', (e) => {
  const m = S.media || {};
  if (!m.dur || m.canSeek === false) { progEl.classList.add('noseek'); setTimeout(() => progEl.classList.remove('noseek'), 600); return; }
  if (!progEl.classList.contains('seek')) { progEl.classList.add('seek'); tickProgress(); armHide(); return; } // 1º toque só mostra
  seek.dragging = true; progEl.classList.add('dragging'); progEl.setPointerCapture(e.pointerId); clearTimeout(seek.hideT); seekAt(e);
});
progEl.addEventListener('pointermove', (e) => { if (seek.dragging) seekAt(e); });
function endSeek() {
  if (!seek.dragging) return;
  seek.dragging = false; progEl.classList.remove('dragging');
  const m = S.media || {};
  m.pos = seek.target; m.at = Date.now(); // a barra já fica no lugar novo
  if (navigator.vibrate) navigator.vibrate(8);
  cmd({ op: 'seek', value: +seek.target.toFixed(2) });
  tickProgress(); armHide();
}
progEl.addEventListener('pointerup', endSeek); progEl.addEventListener('pointercancel', endSeek);

// ---------- volume ----------
const dragging = new Set();
// a bolinha do slider só aparece com o dedo em cima (classe .touching) e some logo depois de soltar
let touchingEl = null, touchT = null;
document.addEventListener('pointerdown', (e) => {
  if (e.target.type !== 'range') return;
  dragging.add(e.target); clearTimeout(touchT);
  if (touchingEl && touchingEl !== e.target) touchingEl.classList.remove('touching');
  touchingEl = e.target; touchingEl.classList.add('touching');
});
const endDrag = () => {
  setTimeout(() => dragging.clear(), 400);
  clearTimeout(touchT); touchT = setTimeout(() => { if (touchingEl) touchingEl.classList.remove('touching'); touchingEl = null; }, 600);
};
document.addEventListener('pointerup', endDrag); document.addEventListener('pointercancel', endDrag);

const master = $('master');
master.oninput = () => { setRange(master, master.value); $('masterNum').textContent = master.value; throttle('m', () => cmd({ op: 'setMaster', value: +master.value })); };
$('muteMaster').onclick = () => cmd({ op: 'muteMaster', value: !(S.audio && S.audio.muted) });

function renderAudio() {
  const a = S.audio; if (!a) return;
  if (!dragging.has(master)) { setRange(master, a.master); $('masterNum').textContent = a.master; }
  $('muteMaster').classList.toggle('muted', !!a.muted);
  renderApps();
}

const appRows = new Map();
function hue(name) { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function renderApps() {
  const a = S.audio; const box = $('apps');
  const apps = (a.apps || []).filter((x) => x.volume >= 0)
    .sort((x, y) => (y.active - x.active) || (x.system - y.system) || x.name.localeCompare(y.name));
  const seen = new Set();
  apps.forEach((x, idx) => {
    const key = String(x.pid); seen.add(key);
    let row = appRows.get(key);
    if (!row) {
      row = { root: el('div', 'app glass') };
      const head = el('div', 'app-head');
      row.badge = el('div', 'badge');
      const nm = el('div', 'app-name'); row.n = el('div', 'n'); row.s = el('div', 's'); nm.append(row.n, row.s);
      row.live = el('i', 'live');
      head.append(row.badge, nm, row.live);
      const r = el('div', 'app-row');
      row.mute = el('button', 'icon-btn'); row.mute.append(svg(ICON.vol));
      row.range = el('input'); row.range.type = 'range'; row.range.min = 0; row.range.max = 100;
      row.num = el('span', 'vol-num');
      r.append(row.mute, row.range, row.num);
      row.root.append(head, r);
      row.range.oninput = () => { setRange(row.range, row.range.value); row.num.textContent = row.range.value; throttle('a' + key, () => cmd({ op: 'setApp', pid: row.pid, value: +row.range.value })); };
      row.mute.onclick = () => cmd({ op: 'muteApp', pid: row.pid, value: !row.muted });
      appRows.set(key, row);
    }
    row.pid = x.pid; row.muted = x.muted;
    row.badge.textContent = (x.name || '?').trim().charAt(0).toUpperCase();
    row.badge.style.setProperty('--h', hue(x.name || ''));
    row.n.textContent = x.name; row.s.textContent = x.title || (x.system ? 'Avisos do Windows' : '');
    row.live.style.visibility = x.active ? 'visible' : 'hidden';
    row.mute.classList.toggle('muted', !!x.muted);
    row.mute.firstChild.firstChild.setAttribute('d', x.muted ? ICON.mute : ICON.vol);
    if (!dragging.has(row.range)) { setRange(row.range, x.volume); row.num.textContent = x.volume; }
    if (box.children[idx] !== row.root) box.insertBefore(row.root, box.children[idx] || null);
  });
  for (const [k, row] of appRows) if (!seen.has(k)) { row.root.remove(); appRows.delete(k); }
  $('mixHint').textContent = apps.length ? '' : 'Nenhum app tocando som agora.';
}

// ---------- GPU ----------
const hist = { util: [], power: [] };
function spark(canvas, data, max) {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w) return;
  if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  const x = canvas.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
  if (data.length < 2) return;
  const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().split(/\s+/).join(',');
  const pts = data.map((v, i) => [i / 59 * w, h - 4 - (v / max) * (h - 8)]);
  const off = w - pts[pts.length - 1][0]; pts.forEach((p) => { p[0] += off; });
  x.beginPath(); pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
  x.strokeStyle = `rgba(${acc},.9)`; x.lineWidth = 2; x.lineJoin = 'round'; x.stroke();
  x.lineTo(pts[pts.length - 1][0], h); x.lineTo(pts[0][0], h); x.closePath();
  const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, `rgba(${acc},.28)`); g.addColorStop(1, `rgba(${acc},0)`);
  x.fillStyle = g; x.fill();
}
function renderGpu() {
  const g = S.gpu; if (!g) return;
  if (g.error) { $('gpuName').textContent = 'GPU: ' + g.error; return; }
  $('gpuName').textContent = g.name || 'GPU';
  $('gUtil').textContent = g.util ?? '–';
  $('gPower').textContent = g.power != null ? Math.round(g.power) : '–';
  $('gPowerLim').textContent = g.powerLimit ? 'de ' + Math.round(g.powerLimit) + ' W' : '';
  $('gTemp').textContent = g.temp ?? '–';
  $('gTemp').parentElement.className = 'mid' + (g.temp >= 83 ? ' very-hot' : g.temp >= 75 ? ' hot' : '');
  $('gMem').textContent = g.memUsed != null ? (g.memUsed / 1024).toFixed(1) : '–';
  $('gMemBar').style.width = g.memTotal ? (g.memUsed / g.memTotal * 100) + '%' : '0';
  for (const [k, v] of [['util', g.util], ['power', g.power]]) { if (v != null) { hist[k].push(v); if (hist[k].length > 60) hist[k].shift(); } }
  spark($('sparkUtil'), hist.util, 100);
  spark($('sparkPower'), hist.power, g.powerLimit || Math.max(...hist.power, 1));
}

// ---------- equalizador ----------
// toca no PC inteiro pelo Equalizer APO; aqui só desenha e manda os valores
const EQ = window.TucoEQ;
const eqUi = { gains: [0, 0, 0, 0, 0, 0], drag: -1, bands: [] };
const RAIL = 150, RAIL_TOP = 10; // mesma medida do CSS (.band .rail)
const dbToY = (db) => RAIL_TOP + (1 - (db + EQ.MAX_DB) / (2 * EQ.MAX_DB)) * RAIL;
EQ.PRESETS.forEach((p) => {
  const b = el('button', '', p.name); b.dataset.id = p.id;
  b.onclick = () => { eqUi.gains = p.gains.slice(); drawEq(); if (navigator.vibrate) navigator.vibrate(8); cmd({ op: 'eqSet', preset: p.id, enabled: true }); };
  $('eqPresets').append(b);
});
EQ.BANDS.forEach((band, i) => {
  const col = el('div', 'band'), rail = el('div', 'rail'), knob = el('b', 'knob'), db = el('span', 'db');
  rail.append(knob); col.append(db, rail, el('span', 'hz', band.label));
  const at = (e) => { const r = rail.getBoundingClientRect(); const f = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    return Math.round((f * 2 * EQ.MAX_DB - EQ.MAX_DB) * 2) / 2; };
  const setG = (v) => { if (v === eqUi.gains[i]) return; eqUi.gains[i] = v; drawEq(); throttle('eq' + i, () => cmd({ op: 'eqSet', band: i, value: v, enabled: true })); };
  col.addEventListener('pointerdown', (e) => { eqUi.drag = i; col.classList.add('drag'); col.setPointerCapture(e.pointerId); setG(at(e)); });
  col.addEventListener('pointermove', (e) => { if (eqUi.drag === i) setG(at(e)); });
  const end = () => { if (eqUi.drag !== i) return; col.classList.remove('drag'); setTimeout(() => { eqUi.drag = -1; }, 400); };
  col.addEventListener('pointerup', end); col.addEventListener('pointercancel', end);
  col.addEventListener('dblclick', () => setG(0));
  eqUi.bands.push({ knob, db });
  $('eqBands').append(col);
});
$('eqOn').onchange = () => cmd({ op: 'eqSet', enabled: $('eqOn').checked });
$('eqReset').onclick = () => { eqUi.gains = [0, 0, 0, 0, 0, 0]; drawEq(); cmd({ op: 'eqSet', preset: 'flat' }); };
function drawEq() {
  const g = eqUi.gains;
  eqUi.bands.forEach((b, i) => { b.knob.style.top = (dbToY(g[i]) - RAIL_TOP) + 'px'; b.db.textContent = (g[i] > 0 ? '+' : '') + g[i]; });
  const id = EQ.presetOf(g);
  $('eqPresets').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
  $('eqPre').textContent = 'pré-ganho ' + EQ.preamp(g).toFixed(1) + ' dB (evita estourar)';
  // curva: o eixo segue as colunas das bandas (frequência em escala log entre elas)
  const cv = $('eqCurve'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
  const lf = EQ.BANDS.map((b) => Math.log10(b.f)), n = lf.length;
  const fx = (f) => { const l = Math.log10(f); let k = 0; while (k < n - 2 && l > lf[k + 1]) k++;
    return ((k + 0.5) + (l - lf[k]) / (lf[k + 1] - lf[k])) / n * w; };
  const pts = EQ.curve(g, 120).map(([f, db]) => [fx(f), dbToY(Math.max(-EQ.MAX_DB, Math.min(EQ.MAX_DB, db)))]).filter((p) => p[0] >= 0 && p[0] <= w);
  const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().split(/\s+/).join(',');
  x.beginPath(); pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
  x.strokeStyle = `rgba(${acc},.85)`; x.lineWidth = 2; x.lineJoin = 'round'; x.stroke();
  x.lineTo(pts[pts.length - 1][0], dbToY(0)); x.lineTo(pts[0][0], dbToY(0)); x.closePath();
  x.fillStyle = `rgba(${acc},.12)`; x.fill();
}
function renderEq() {
  const q = S.eq; if (!q) return;
  if (eqUi.drag < 0) eqUi.gains = q.gains.slice();
  $('eqOn').checked = q.enabled;
  $('eqBox').classList.toggle('off', !q.enabled);
  drawEq();
  const a = q.apo || {}, box = $('eqStatus'); box.textContent = ''; box.hidden = false;
  const btn = (txt, op, extra, ghost) => { const b = el('button', 'pill' + (ghost ? ' ghost' : ''), txt); b.onclick = () => { b.disabled = true; b.textContent = 'Aguarde…'; cmd(Object.assign({ op }, extra)).then(() => { b.disabled = false; b.textContent = txt; }); }; return b; };
  const acts = el('div', 'acts');
  if (!a.installed) {
    box.append(el('b', '', 'Falta o Equalizer APO no PC'),
      el('div', '', 'O Windows não tem equalizador para o som todo. O Equalizer APO (grátis, código aberto) faz isso, e o Tuco Desk controla ele daqui.'));
    const ol = el('ol'); ['Toque em "Baixar no PC" (abre a página no computador).', 'Instale. Na janela "Configurator", marque o fone ou caixa onde você ouve.', 'Reinicie o PC. Pronto: os ajustes daqui passam a valer.'].forEach((t) => ol.append(el('li', '', t)));
    box.append(ol);
    acts.append(btn('Baixar no PC', 'eqOpen', { what: 'download' }), btn('Verificar de novo', 'eqCheck', {}, true));
  } else if (!a.writable) {
    box.append(el('b', '', 'Falta uma permissão no PC'),
      el('div', '', 'O Windows protege a pasta do Equalizer APO. Toque em "Liberar" e confirme o aviso que aparece no PC. É uma vez só.'));
    if (a.error) box.append(el('div', 'rt', ''), el('small', '', a.error));
    acts.append(btn('Liberar', 'eqFix'), btn('Verificar de novo', 'eqCheck', {}, true));
  } else {
    box.append(el('div', '', q.enabled ? 'Valendo no PC inteiro pelo Equalizer APO.' : 'Desligado. Ligue no botão acima.'),
      el('small', '', 'Não mudou nada no som? Abra o Configurator e marque o dispositivo onde você ouve, depois reinicie o PC.'));
    acts.append(btn('Abrir Configurator no PC', 'eqOpen', { what: 'configurator' }, true));
  }
  box.append(acts);
}
window.addEventListener('resize', drawEq);

// ---------- tarefas ----------
$('todoForm').onsubmit = (e) => {
  e.preventDefault();
  const t = $('todoInput').value.trim(); if (!t) return;
  $('todoInput').value = ''; cmd({ op: 'todoAdd', text: t });
};
$('todoClear').onclick = () => cmd({ op: 'todoClearDone' });
function renderTodos() {
  const ul = $('todos'); ul.textContent = '';
  const list = [...(S.todos || [])].sort((a, b) => a.done - b.done);
  if (!list.length) { ul.append(el('li', 'empty', 'Nada pendente. 🎉')); return; }
  for (const t of list) {
    const li = el('li', t.done ? 'done' : '');
    const chk = el('button', 'chk'); chk.setAttribute('aria-label', 'Concluir'); chk.append(svg(ICON.check));
    chk.onclick = () => cmd({ op: 'todoToggle', id: t.id });
    const del = el('button', 'del'); del.setAttribute('aria-label', 'Apagar'); del.append(svg(ICON.x));
    del.onclick = () => cmd({ op: 'todoDelete', id: t.id });
    li.append(chk, el('span', 'txt', t.text), del); ul.append(li);
  }
}

// ---------- proteção do AMOLED ----------
// 1) a cada 2 min o layout anda alguns pixels (nada fica parado no mesmo lugar)
let shiftN = 0;
setInterval(() => {
  shiftN++;
  const dx = Math.round(Math.sin(shiftN * 1.7) * 4), dy = Math.round(Math.cos(shiftN * 1.3) * 4);
  main.style.transform = `translate(${dx}px, ${dy}px)`;
  $('tabbar').style.transform = `translate(${dx}px, ${dy}px)`;
}, 120000);
// 2) sem toque e sem música por 5 min: modo descanso (quase tudo preto, relógio andando, brilho baixo)
let lastTouch = Date.now();
function poke() {
  lastTouch = Date.now();
  if (!$('rest').hidden) { $('rest').hidden = true; if (app) app.setBrightness(-1); }
}
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, poke, { capture: true }));
setInterval(() => {
  const idle = Date.now() - lastTouch > 5 * 60000;
  const playing = S.media && S.media.playing;
  if (idle && !playing && $('rest').hidden) { $('rest').hidden = false; if (app) app.setBrightness(0.02); moveRest(); }
  if (!$('rest').hidden) {
    const d = new Date();
    $('restClock').textContent = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
    $('restSong').textContent = S.media && S.media.title ? S.media.title + ' · ' + (S.media.artist || '') : '';
    if (playing) poke(); // música voltou: acorda
  }
}, 1000);
function moveRest() { const b = $('restBox'); b.style.left = (20 + Math.random() * 60) + '%'; b.style.top = (20 + Math.random() * 60) + '%'; }
setInterval(() => { if (!$('rest').hidden) moveRest(); }, 60000);

// ---------- brilho (só no app Android com sensor de luz) ----------
// Automático = sensor de luz. Se você mexer no brilho pelo celular, o app solta o controle (vira "do celular").
function renderBright(auto) {
  $('brightChip').classList.toggle('on', auto);
  $('brightText').textContent = auto ? 'Brilho automático (sensor)' : 'Brilho do celular · toque p/ automático';
}
if (app && app.hasLightSensor && app.hasLightSensor()) {
  $('brightChip').hidden = false;
  renderBright(app.isAutoBrightness());
  $('brightChip').onclick = () => { const on = !app.isAutoBrightness(); app.setAutoBrightness(on); renderBright(on); };
  window.onBrightnessMode = renderBright;
}
if (app && app.setBrightness) app.setBrightness(-1); // página nova: nunca começa presa no brilho do descanso

// ---------- conexão ----------
async function pair() {
  const r = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: $('code').value.trim(), name: app ? 'Tuco Desk (Android)' : navigator.userAgent.slice(0, 60) }) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) { $('pairMsg').textContent = 'Código errado. Confira no PC.'; $('code').select(); return; }
  if (app) app.saveToken(j.token);
  location.reload();
}
$('pairBtn').onclick = pair;
$('code').addEventListener('input', () => { if ($('code').value.length === 4) pair(); });

let lastOk = Date.now();
function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => { lastOk = Date.now(); $('offline').hidden = true; };
  es.onerror = async () => {
    const r = await fetch('/api/hello').then((x) => x.json()).catch(() => null);
    if (r && !r.paired) { es.close(); if (app) app.forgetToken(); $('pair').hidden = false; setTimeout(() => $('code').focus(), 300); return; }
    $('offline').hidden = !!r;
    if (!r && app && Date.now() - lastOk > 10000) app.reconnect(); // o IP do tethering pode ter mudado
  };
  const on = (name, fn) => es.addEventListener(name, (e) => { lastOk = Date.now(); S[name] = JSON.parse(e.data); fn(); });
  on('audio', renderAudio);
  // o relógio do PC e o do celular podem não bater: conta o tempo a partir da chegada
  es.addEventListener('media', (e) => { lastOk = Date.now(); const m = JSON.parse(e.data); m.at = Date.now(); S.media = m; renderMedia(); });
  on('gpu', renderGpu);
  on('todos', renderTodos);
  on('eq', renderEq);
}
setInterval(() => { fetch('/api/hello').then(() => { lastOk = Date.now(); $('offline').hidden = true; }).catch(() => {}); }, 5000);
renderTodos();
drawEq();
connect();
