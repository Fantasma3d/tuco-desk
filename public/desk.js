'use strict';
// Tuco Desk - janela do PC (só abre em localhost): celular, button box e opções.
// Dentro do TucoDesk.exe (Tauri) usa os botões próprios de minimizar/fechar; no navegador eles somem.
(function () {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props, kids) => {
    const e = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) { if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v); }
    for (const k of kids || []) if (k) e.append(k);
    return e;
  };
  const svgChevron = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'chev');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M9 5.5 15.5 12 9 18.5 7.6 17.1l5.1-5.1-5.1-5.1z'); s.append(p); return s; };

  async function cmd(op, args) {
    try {
      const r = await fetch('/api/local/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ op }, args || {})) });
      return await r.json();
    } catch (_) { return { ok: false, error: 'sem conexão' }; }
  }

  // ---------- janela do app ----------
  const tauri = window.__TAURI__;
  if (tauri && tauri.window) {
    const w = tauri.window.getCurrentWindow();
    $('winctl').hidden = false;
    $('winMin').addEventListener('click', () => w.hide()); // minimizar = esconder na bandeja (ícones ocultos)
    $('winClose').addEventListener('click', () => w.hide()); // continua rodando na bandeja
  }
  if (tauri && tauri.app) tauri.app.getVersion().then((v) => { $('appVersion').textContent = v; }).catch(() => {});
  else $('appVersion').textContent = 'servidor';

  // ---------- navegação ----------
  function show(page) {
    for (const b of document.querySelectorAll('.nav')) b.classList.toggle('on', b.dataset.page === page);
    for (const s of document.querySelectorAll('.page')) s.hidden = s.id !== 'page-' + page;
    try { localStorage.setItem('deskPage', page); } catch (_) { /* */ }
  }
  for (const b of document.querySelectorAll('.nav')) b.addEventListener('click', () => show(b.dataset.page));
  show((() => { try { return localStorage.getItem('deskPage') || 'phone'; } catch (_) { return 'phone'; } })());

  const setDot = (id, cls) => { $(id).className = 'dot ' + (cls || ''); };

  // ---------- celular ----------
  const fmtDate = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function renderLocal(s) {
    const n = s.clients || 0;
    $('phoneTitle').textContent = n > 0 ? 'Celular conectado' : 'Nenhum celular conectado';
    $('phoneSub').textContent = n > 0 ? 'O painel está aberto no celular agora.' : 'Ligue o tethering USB e abra o app no celular.';
    $('navPhone').textContent = n > 0 ? (n === 1 ? 'conectado' : `${n} conectados`) : 'desconectado';
    $('srvLine').textContent = s.mock ? 'modo simulado' : 'servidor rodando'; setDot('srvDot', 'ok');
    $('rowSrv').textContent = 'Rodando'; setDot('rowSrvDot', 'ok');
    $('rowClients').textContent = String(n); setDot('rowClientsDot', n > 0 ? 'ok' : 'warn');
    $('pcIps').textContent = (s.ips || []).map((i) => i.address).join(', ') || 'sem rede local';
    $('pcPort').textContent = s.port;
    $('upSince').textContent = s.startedAt ? fmtDate(s.startedAt) : '–';
    $('pairCode').textContent = s.code || '····';
    $('restart').disabled = !s.canRestart;
    const list = $('devices'); list.replaceChildren();
    if (!s.devices || !s.devices.length) list.append(el('div', { class: 'row' }, [el('span', { text: 'Nenhum celular pareado ainda.' })]));
    for (const d of (s.devices || []).slice().reverse()) {
      const forget = el('button', { class: 'link', text: 'Desparear' });
      forget.style.color = 'var(--red)';
      forget.addEventListener('click', async () => { if (confirm(`Desparear "${d.name}"? Ele vai pedir o código de novo.`)) await cmd('forgetOne', { id: d.id }); });
      list.append(el('div', { class: 'row' }, [el('span', null, [el('b', { text: d.name }), el('small', { text: 'pareado em ' + fmtDate(d.at) })]), forget]));
    }
    $('forgetAll').disabled = !(s.devices || []).length;
  }
  $('newCode').addEventListener('click', () => cmd('newCode'));
  $('forgetAll').addEventListener('click', async () => { if (confirm('Desparear todos os celulares? Eles vão pedir o código de novo.')) await cmd('forget'); });
  $('autostart').addEventListener('change', async (e) => { const r = await cmd('autostart', { value: e.target.checked }); e.target.checked = !!r.result; });
  $('openLog').addEventListener('click', () => cmd('openLog'));
  $('restart').addEventListener('click', async () => { $('srvLine').textContent = 'reiniciando…'; setDot('srvDot', 'warn'); await cmd('restart'); });

  // ---------- microfone ----------
  function renderMic(m) {
    const has = m && m.present;
    const muted = has && m.muted;
    const text = !m ? '…' : !has ? 'Nenhum microfone' : muted ? 'Mudo' : 'Ligado';
    $('micBigText').textContent = !has ? text : muted ? 'Microfone mudo' : 'Microfone ligado';
    $('micSideText').textContent = 'Microfone ' + (has ? text.toLowerCase() : '–');
    for (const b of [$('micBig'), $('micSide')]) { b.classList.toggle('muted', !!muted); b.classList.toggle('live', !!has && !muted); b.disabled = !has; }
  }
  for (const b of [$('micBig'), $('micSide')]) b.addEventListener('click', async () => { const r = await cmd('mic', { value: 'toggle' }); if (r.ok) renderMic(r.result); });

  // ---------- button box ----------
  const KEYS = [];
  for (let i = 0; i <= 9; i++) KEYS.push([0x60 + i, 'Num ' + i]);
  KEYS.push([0x6B, 'Num +'], [0x6D, 'Num -'], [0x6A, 'Num *'], [0x6F, 'Num /'], [0x6E, 'Num ,']);
  for (let i = 1; i <= 24; i++) KEYS.push([0x6F + i, 'F' + i]);
  for (let c = 65; c <= 90; c++) KEYS.push([c, String.fromCharCode(c)]);
  for (let c = 48; c <= 57; c++) KEYS.push([c, String.fromCharCode(c)]);
  KEYS.push([0x20, 'Espaço'], [0x0D, 'Enter'], [0x1B, 'Esc'], [0x09, 'Tab'], [0x08, 'Backspace'],
    [0x26, 'Seta ↑'], [0x28, 'Seta ↓'], [0x25, 'Seta ←'], [0x27, 'Seta →'],
    [0x2D, 'Insert'], [0x2E, 'Delete'], [0x24, 'Home'], [0x23, 'End'], [0x21, 'Page Up'], [0x22, 'Page Down'],
    [0x13, 'Pause'], [0x91, 'Scroll Lock'], [0x14, 'Caps Lock']);
  const keyName = (vk) => (KEYS.find((k) => k[0] === vk) || [0, 'tecla ' + vk])[1];
  const MEDIA = [['playpause', 'Tocar / pausar'], ['next', 'Próxima música'], ['prev', 'Música anterior'], ['stop', 'Parar'],
    ['volup', 'Volume +'], ['voldown', 'Volume -'], ['volmute', 'Mutar o som']];
  const MIC = [['toggle', 'Alternar mudo'], ['ptt', 'Falar só segurando'], ['muteWhileOn', 'Mudo enquanto ligado']];
  const TYPES = [['key', 'Tecla'], ['media', 'Mídia'], ['mic', 'Microfone'], ['none', 'Nada']];
  const KEY_MODES = [['hold', 'Segura junto'], ['tapOn', 'Toque ao acionar'], ['tapBoth', 'Toque a cada virada']];
  const TAP_MODES = [['tapOn', 'Ao acionar'], ['tapBoth', 'A cada virada']];
  const label = (list, v) => (list.find((x) => x[0] === v) || [0, ''])[1];

  function summary(inp) {
    const a = inp.action;
    if (a.type === 'key') {
      const mods = a.mods.map((m) => m[0].toUpperCase() + m.slice(1)).join(' + ');
      const mode = inp.mode === 'hold' ? 'segura' : inp.mode === 'tapBoth' ? 'toque a cada virada' : 'toque';
      return `${mods ? mods + ' + ' : ''}${keyName(a.vk)} · ${mode}`;
    }
    if (a.type === 'media') return label(MEDIA, a.key);
    if (a.type === 'mic') return 'Microfone · ' + label(MIC, a.mic).toLowerCase();
    return 'Nada';
  }

  let box = null;           // { config, status, bits }
  let bits = null;
  const rows = [];
  let openIdx = -1;

  const select = (opts, value, onChange) => {
    const s = el('select');
    for (const [v, t] of opts) { const o = el('option', { value: String(v), text: t }); if (String(v) === String(value)) o.selected = true; s.append(o); }
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const seg = (opts, value, onChange) => {
    const s = el('div', { class: 'seg' });
    for (const [v, t] of opts) {
      const b = el('button', { text: t, class: v === value ? 'on' : '' });
      b.addEventListener('click', () => { for (const x of s.children) x.classList.toggle('on', x === b); onChange(v); });
      s.append(b);
    }
    return s;
  };

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => { const r = await cmd('bboxConfig', { config: { inputs: box.config.inputs } }); if (r.ok) flashSaved(); }, 250);
  }
  function flashSaved() { const s = $('saved'); s.classList.add('show'); setTimeout(() => s.classList.remove('show'), 1200); }

  function buildMap() {
    const map = $('map'); map.replaceChildren(); rows.length = 0;
    box.config.inputs.forEach((inp, i) => {
      const sum = el('span', { class: 'inp-sum' });
      const nameEl = el('b');
      const head = el('button', { class: 'inp-head' }, [el('i', { class: 'led' }), el('span', { class: 'inp-name' }, [nameEl, el('small', { text: inp.pin })]), sum, svgChevron()]);
      const edit = el('div', { class: 'inp-edit' });
      const row = el('div', { class: 'inp' }, [head, edit]);
      const refresh = () => { nameEl.textContent = inp.name; sum.textContent = summary(inp); };
      head.addEventListener('click', () => { openIdx = openIdx === i ? -1 : i; paintOpen(); });

      function renderEdit() {
        edit.replaceChildren();
        const name = el('input', { type: 'text', maxlength: '40', value: inp.name });
        name.addEventListener('change', () => { inp.name = name.value.trim() || inp.name; name.value = inp.name; refresh(); save(); });
        edit.append(el('span', { text: 'Nome' }), name);
        edit.append(el('span', { text: 'Na caixa é' }), el('div', { class: 'fields' }, [seg([['button', 'Botão'], ['switch', 'Interruptor']], inp.kind, (v) => { inp.kind = v; renderEdit(); save(); })]));
        edit.append(el('span', { text: 'Faz' }), el('div', { class: 'fields' }, [seg(TYPES, inp.action.type, (t) => {
          inp.action = t === 'key' ? { type: 'key', vk: 0x61, mods: [] } : t === 'media' ? { type: 'media', key: 'playpause' } : t === 'mic' ? { type: 'mic', mic: 'toggle' } : { type: 'none' };
          inp.mode = t === 'key' ? 'hold' : 'tapOn';
          renderEdit(); refresh(); save();
        })]));
        const a = inp.action;
        if (a.type === 'key') {
          const mods = ['ctrl', 'shift', 'alt'].map((m) => {
            const c = el('button', { class: 'chip' + (a.mods.includes(m) ? ' on' : ''), text: m[0].toUpperCase() + m.slice(1) });
            c.addEventListener('click', () => { a.mods = a.mods.includes(m) ? a.mods.filter((x) => x !== m) : a.mods.concat(m); c.classList.toggle('on'); refresh(); save(); });
            return c;
          });
          edit.append(el('span', { text: 'Tecla' }), el('div', { class: 'fields' }, [select(KEYS, a.vk, (v) => { a.vk = Number(v); refresh(); save(); }), ...mods]));
          edit.append(el('span', { text: 'Como' }), el('div', { class: 'fields' }, [select(KEY_MODES, inp.mode, (v) => { inp.mode = v; refresh(); save(); })]));
        } else if (a.type === 'media') {
          edit.append(el('span', { text: 'Ação' }), el('div', { class: 'fields' }, [select(MEDIA, a.key, (v) => { a.key = v; refresh(); save(); })]));
          if (inp.kind === 'switch') edit.append(el('span', { text: 'Quando' }), el('div', { class: 'fields' }, [seg(TAP_MODES, inp.mode === 'tapBoth' ? 'tapBoth' : 'tapOn', (v) => { inp.mode = v; save(); })]));
        } else if (a.type === 'mic') {
          edit.append(el('span', { text: 'Microfone' }), el('div', { class: 'fields' }, [select(MIC, a.mic, (v) => { a.mic = v; refresh(); save(); })]));
        }
      }
      renderEdit(); refresh();
      rows.push(row); map.append(row);
    });
    paintOpen(); paintBits();
  }
  function paintOpen() { rows.forEach((r, i) => { r.classList.toggle('open', i === openIdx); r.lastChild.hidden = i !== openIdx; }); }
  function paintBits() { rows.forEach((r, i) => r.classList.toggle('on', !!bits && bits[i] === '1')); }

  const STATUS = {
    connected: ['ok', 'Conectada', (s) => `Lendo a Arduino em ${s.port}`],
    searching: ['warn', 'Procurando', () => 'Procurando a Arduino'],
    busy: ['bad', 'Porta ocupada', (s) => `A porta ${s.port} está ocupada por outro programa`],
    error: ['bad', 'Com problema', () => 'Problema na porta da Arduino'],
    off: ['', 'Desligada', () => 'Desligada'],
  };
  function renderBoxStatus() {
    const s = box.status; const [cls, short, long] = STATUS[s.status] || STATUS.error;
    $('boxTitle').textContent = s.status === 'connected' ? 'Button box conectada' : 'Button box';
    $('boxSub').textContent = long(s) + '.';
    $('boxStatus').textContent = short; setDot('boxDot', cls);
    $('boxPort').textContent = s.port || '–';
    $('navBox').textContent = s.status === 'connected' ? s.port : short.toLowerCase();
    const detail = s.status === 'searching' ? (s.detail ? 'Portas vistas: ' + s.detail : 'Nenhuma porta serial encontrada. O cabo está ligado?')
      : s.status === 'busy' ? 'Feche o Arduino IDE / Monitor Serial ou o buttonbox.exe antigo; o Tuco conecta sozinho.' : (s.detail || '');
    $('boxDetail').hidden = !detail; $('boxDetail').lastChild.textContent = detail;
    $('boxEnabled').checked = !!box.config.enabled;
    if (s.status === 'busy') checkOldBox();
  }
  function renderBox(s, rebuild) {
    const first = !box;
    // as linhas editam box.config direto; de fora só entram status, leitura e liga/desliga
    if (first || rebuild) box = s; else { box.status = s.status; box.config.enabled = s.config.enabled; }
    bits = s.bits;
    renderBoxStatus();
    if (first || rebuild) buildMap(); else paintBits();
  }
  $('boxEnabled').addEventListener('change', async (e) => { const r = await cmd('bboxConfig', { config: { enabled: e.target.checked } }); if (r.ok) renderBox(r.result); });
  $('resetMap').addEventListener('click', async () => {
    if (!confirm('Voltar ao mapa do buttonbox.exe antigo (Num 1 a Num 9)?')) return;
    const r = await cmd('bboxReset'); if (r.ok) { renderBox(r.result, true); flashSaved(); }
  });

  async function checkOldBox(st) {
    const o = st || (await cmd('oldBox')).result;
    if (!o) return;
    $('oldBox').hidden = !(o.running || o.registered);
    $('oldBoxWhat').textContent = o.running ? 'está aberto' : 'abre junto com o Windows';
  }
  $('oldBoxOff').addEventListener('click', async () => { const r = await cmd('oldBoxOff'); if (r.ok) checkOldBox(r.result); });

  // ---------- diagnóstico ----------
  let appVersion = '';
  if (tauri && tauri.app) tauri.app.getVersion().then((v) => { appVersion = v; }).catch(() => {});
  async function runDebug(op) {
    $('debugInfo').textContent = 'Gerando… (testa a capa da música atual, leva alguns segundos)';
    const r = await cmd(op || 'debug', { appVersion });
    if (!r.ok) { $('debugInfo').textContent = 'Não deu: ' + (r.error || 'erro'); return; }
    $('debugText').value = r.result.text;
    $('debugInfo').textContent = r.result.file ? 'Salvo em ' + r.result.file : 'Copie e cole no chat, ou salve como arquivo.';
  }
  $('debugBtn').addEventListener('click', () => { $('debugModal').hidden = false; $('debugText').value = ''; runDebug(); });
  $('debugAgain').addEventListener('click', () => runDebug());
  $('debugSave').addEventListener('click', () => runDebug('debugSave'));
  $('debugClose').addEventListener('click', () => { $('debugModal').hidden = true; });
  $('debugCopy').addEventListener('click', async () => {
    const t = $('debugText');
    try { await navigator.clipboard.writeText(t.value); } catch (_) { t.select(); document.execCommand('copy'); }
    $('debugInfo').textContent = 'Copiado. Cole no chat do Tuco Desk.';
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('debugModal').hidden = true; });

  // ---------- tempo real ----------
  async function load() {
    const r = await cmd('status');
    if (!r.ok) { $('offline').hidden = false; return; }
    $('offline').hidden = true;
    renderLocal(r.result); renderMic(r.result.mic); renderBox(r.result.bbox, true);
    $('autostart').checked = !!r.result.autostart;
    checkOldBox(r.result.oldBox);
  }
  const es = new EventSource('/api/local/events');
  es.addEventListener('open', () => { $('offline').hidden = true; load(); });
  es.addEventListener('error', () => { $('offline').hidden = false; $('srvLine').textContent = 'sem conexão'; setDot('srvDot', 'bad'); });
  es.addEventListener('local', (e) => renderLocal(JSON.parse(e.data)));
  es.addEventListener('mic', (e) => renderMic(JSON.parse(e.data)));
  es.addEventListener('bbox', (e) => renderBox(JSON.parse(e.data)));
  es.addEventListener('bboxIn', (e) => { bits = JSON.parse(e.data); paintBits(); });
})();
