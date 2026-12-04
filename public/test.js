'use strict';
const $ = (id) => document.getElementById(id);
const cmd = (o) => fetch('/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) }).then((r) => r.json());
let dragging = null;

function renderAudio(a) {
  if (!dragging) $('master').value = a.master;
  $('mv').textContent = a.master + '%';
  $('mute').classList.toggle('on', a.muted);
  $('mute').onclick = () => cmd({ op: 'muteMaster', value: !a.muted });
  if (dragging) return; // não redesenha no meio de um arrasto
  const box = $('apps'); box.textContent = '';
  for (const app of a.apps) {
    const row = document.createElement('div'); row.className = 'app';
    const name = document.createElement('span'); name.textContent = app.name; name.title = app.title;
    const r = document.createElement('input'); r.type = 'range'; r.min = 0; r.max = 100; r.value = app.volume;
    r.oninput = () => throttle('app' + app.pid, () => cmd({ op: 'setApp', pid: app.pid, value: +r.value }));
    const m = document.createElement('button'); m.textContent = app.muted ? '🔇' : '🔊'; m.classList.toggle('on', app.muted);
    m.onclick = () => cmd({ op: 'muteApp', pid: app.pid, value: !app.muted });
    row.append(name, r, m); box.append(row);
  }
}

const timers = {};
function throttle(k, fn) { if (timers[k]) return; fn(); timers[k] = setTimeout(() => { timers[k] = null; fn(); }, 80); }

document.addEventListener('pointerdown', (e) => { if (e.target.type === 'range') dragging = e.target.id || 'app'; });
document.addEventListener('pointerup', () => { dragging = null; });
document.addEventListener('pointercancel', () => { dragging = null; });
$('master').oninput = () => throttle('master', () => cmd({ op: 'setMaster', value: +$('master').value }));
document.querySelectorAll('[data-key]').forEach((b) => { b.onclick = () => cmd({ op: 'media', key: b.dataset.key }); });

const app = window.TucoApp || null; // existe quando aberto pelo APK

async function pair() {
  const r = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: $('code').value.trim(), name: app ? 'Tuco Desk (Android)' : navigator.userAgent.slice(0, 60) }) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) { $('pairMsg').textContent = 'Código errado. Confira no PC.'; return; }
  if (app) app.saveToken(j.token);
  location.reload();
}
$('pairBtn').onclick = pair;

let lastOk = Date.now();
function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => { lastOk = Date.now(); };
  es.onerror = async () => {
    const r = await fetch('/api/hello').then((x) => x.json()).catch(() => null);
    if (r && !r.paired) { es.close(); if (app) app.forgetToken(); $('pair').hidden = false; document.querySelectorAll('header,section').forEach((e) => { e.hidden = true; }); }
    // PC sumiu por mais de 10 s: o app procura de novo (o IP do tethering pode ter mudado)
    else if (!r && app && Date.now() - lastOk > 10000) app.reconnect();
  };
  es.addEventListener('ping', () => { lastOk = Date.now(); });
  attach(es);
}
setInterval(() => { if (document.visibilityState === 'visible') fetch('/api/hello').then(() => { lastOk = Date.now(); }).catch(() => {}); }, 5000);

function attach(es) {
es.addEventListener('audio', (e) => renderAudio(JSON.parse(e.data)));
es.addEventListener('media', (e) => {
  const m = JSON.parse(e.data);
  $('title').textContent = m.title || 'Nada tocando';
  $('artist').textContent = m.artist || '';
  $('cover').src = m.cover ? 'data:image/jpeg;base64,' + m.cover : '';
});
es.addEventListener('phone', (e) => { $('phone').textContent = JSON.parse(e.data).connected + ' conectado(s)'; });
}
connect();
