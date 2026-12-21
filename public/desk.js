'use strict';
// Tuco Desk - janela do PC (só abre em localhost): celular e button box.
(function () {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props, kids) => {
    const e = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) { if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v); }
    for (const k of kids || []) if (k) e.append(k);
    return e;
  };

  async function cmd(op, args) {
    try {
      const r = await fetch('/api/local/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ op }, args || {})) });
      return await r.json();
    } catch (_) { return { ok: false, error: 'sem conexão' }; }
  }

  // ---------- navegação ----------
  function show(page) {
    for (const b of document.querySelectorAll('.nav')) b.classList.toggle('on', b.dataset.page === page);
    for (const s of document.querySelectorAll('.page')) s.hidden = s.id !== 'page-' + page;
    try { localStorage.setItem('deskPage', page); } catch (_) { /* */ }
  }
  for (const b of document.querySelectorAll('.nav')) b.addEventListener('click', () => show(b.dataset.page));
  show((() => { try { return localStorage.getItem('deskPage') || 'phone'; } catch (_) { return 'phone'; } })());

  // ---------- celular ----------
  const fmtDate = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function renderLocal(s) {
    const n = s.clients || 0;
    $('phoneStatus').textContent = n > 0 ? (n === 1 ? '1 celular conectado' : `${n} celulares conectados`) : 'Nenhum celular conectado';
    $('phoneDot').className = 'dot big ' + (n > 0 ? 'ok' : 'warn');
    $('navPhoneDot').className = 'dot ' + (n > 0 ? 'ok' : '');
    $('srvLine').textContent = s.mock ? 'modo simulado' : 'servidor rodando';
    $('pcIps').textContent = (s.ips || []).map((i) => i.address).join(', ') || 'sem rede local (o tethering está ligado?)';
    $('pcPort').textContent = s.port;
    $('upSince').textContent = s.startedAt ? fmtDate(s.startedAt) : '–';
    $('pairCode').textContent = s.code || '····';
    $('restart').disabled = !s.canRestart;
    $('restart').title = s.canRestart ? '' : 'Só funciona com o Tuco aberto pela bandeja';
    const ul = $('devices'); ul.replaceChildren();
    if (!s.devices || !s.devices.length) ul.append(el('li', { class: 'empty', text: 'Nenhum celular pareado ainda.' }));
    for (const d of (s.devices || []).slice().reverse()) {
      const forget = el('button', { class: 'btn ghost danger', text: 'Desparear' });
      forget.addEventListener('click', async () => { if (confirmBox(`Desparear "${d.name}"? Ele vai pedir o código de novo.`)) await cmd('forgetOne', { id: d.id }); });
      ul.append(el('li', null, [el('div', { class: 'name' }, [el('b', { text: d.name }), el('small', { text: 'pareado em ' + fmtDate(d.at) })]), forget]));
    }
    $('forgetAll').disabled = !(s.devices || []).length;
  }
  function confirmBox(msg) { return window.confirm(msg); }

  $('newCode').addEventListener('click', () => cmd('newCode'));
  $('forgetAll').addEventListener('click', async () => { if (confirmBox('Desparear todos os celulares? Eles vão pedir o código de novo.')) await cmd('forget'); });
  $('autostart').addEventListener('change', async (e) => { const r = await cmd('autostart', { value: e.target.checked }); e.target.checked = !!r.result; });
  $('openLog').addEventListener('click', () => cmd('openLog'));
  $('restart').addEventListener('click', async () => { $('srvLine').textContent = 'reiniciando…'; await cmd('restart'); });

  // ---------- microfone ----------
  function renderMic(m) {
    const has = m && m.present;
    const muted = has && m.muted;
    const text = !m ? '…' : !has ? 'Nenhum microfone' : muted ? 'Mudo' : 'Ligado';
    $('micBigText').textContent = text; $('micSideText').textContent = 'Microfone: ' + text.toLowerCase();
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
  const MEDIA = [['playpause', 'Tocar / pausar'], ['next', 'Próxima música'], ['prev', 'Música anterior'], ['stop', 'Parar'],
    ['volup', 'Volume +'], ['voldown', 'Volume -'], ['volmute', 'Mutar o som']];
  const MIC = [['toggle', 'Alternar mudo'], ['ptt', 'Falar só segurando'], ['muteWhileOn', 'Mudo enquanto ligado']];
  const TYPES = [['key', 'Tecla'], ['media', 'Mídia / volume'], ['mic', 'Microfone'], ['none', 'Nada']];
  const KEY_MODES = [['hold', 'Segura junto'], ['tapOn', 'Toque ao acionar'], ['tapBoth', 'Toque a cada virada']];
  const TAP_MODES = [['tapOn', 'Ao acionar'], ['tapBoth', 'A cada virada']];

  let box = null;          // { config, status, bits }
  let bits = null;
  const rows = [];

  const select = (opts, value) => {
    const s = el('select');
    for (const [v, t] of opts) { const o = el('option', { value: String(v), text: t }); if (String(v) === String(value)) o.selected = true; s.append(o); }
    return s;
  };

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const r = await cmd('bboxConfig', { config: { inputs: box.config.inputs } });
      if (r.ok) { flashSaved(); }
    }, 250);
  }
  function flashSaved() { const s = $('saved'); s.classList.add('show'); setTimeout(() => s.classList.remove('show'), 1200); }

  function buildMap() {
    const map = $('map'); map.replaceChildren(); rows.length = 0;
    map.append(el('div', { class: 'map-head' }, [el('span'), el('span', { text: 'Pino' }), el('span', { text: 'Nome' }), el('span', { text: 'Tipo' }), el('span', { text: 'Faz' }), el('span', { text: 'Detalhe' })]));
    box.config.inputs.forEach((inp, i) => {
      const name = el('input', { type: 'text', maxlength: '40', value: inp.name });
      name.addEventListener('change', () => { inp.name = name.value.trim() || inp.name; name.value = inp.name; save(); });
      const kind = select([['button', 'Botão'], ['switch', 'Interruptor']], inp.kind);
      kind.addEventListener('change', () => { inp.kind = kind.value; renderDetail(); save(); });
      const type = select(TYPES, inp.action.type);
      const detail = el('div', { class: 'detail' });
      type.addEventListener('change', () => {
        const t = type.value;
        inp.action = t === 'key' ? { type: 'key', vk: 0x61, mods: [] } : t === 'media' ? { type: 'media', key: 'playpause' } : t === 'mic' ? { type: 'mic', mic: 'toggle' } : { type: 'none' };
        inp.mode = t === 'key' ? 'hold' : 'tapOn';
        renderDetail(); save();
      });
      function renderDetail() {
        detail.replaceChildren();
        const a = inp.action;
        if (a.type === 'key') {
          const k = select(KEYS, a.vk); k.classList.add('key');
          k.addEventListener('change', () => { a.vk = Number(k.value); save(); });
          const mods = el('div', { class: 'mods' });
          for (const [m, t] of [['ctrl', 'Ctrl'], ['shift', 'Shift'], ['alt', 'Alt']]) {
            const cb = el('input', { type: 'checkbox' }); cb.checked = a.mods.includes(m);
            cb.addEventListener('change', () => { a.mods = cb.checked ? a.mods.concat(m) : a.mods.filter((x) => x !== m); save(); });
            mods.append(el('label', { title: 'Apertar junto com ' + t }, [cb, el('span', { text: t })]));
          }
          const mode = select(KEY_MODES, inp.mode);
          mode.addEventListener('change', () => { inp.mode = mode.value; save(); });
          detail.append(k, mods, mode);
        } else if (a.type === 'media') {
          const m = select(MEDIA, a.key);
          m.addEventListener('change', () => { a.key = m.value; save(); });
          detail.append(m);
          if (inp.kind === 'switch') {
            const mode = select(TAP_MODES, inp.mode === 'tapBoth' ? 'tapBoth' : 'tapOn');
            mode.addEventListener('change', () => { inp.mode = mode.value; save(); });
            detail.append(mode);
          }
        } else if (a.type === 'mic') {
          const m = select(MIC, a.mic);
          m.addEventListener('change', () => { a.mic = m.value; save(); });
          detail.append(m);
        }
      }
      renderDetail();
      const row = el('div', { class: 'inp' }, [el('i', { class: 'led' }), el('span', { class: 'pin', text: inp.pin }), name, kind, type, detail]);
      rows.push(row); map.append(row);
    });
    paintBits();
  }

  function paintBits() { rows.forEach((r, i) => r.classList.toggle('on', !!bits && bits[i] === '1')); }

  const STATUS = {
    connected: ['ok', (s) => `Conectada em ${s.port}`],
    searching: ['warn', () => 'Procurando a Arduino… (o cabo está ligado?)'],
    busy: ['bad', (s) => `A porta ${s.port} está ocupada por outro programa`],
    error: ['bad', (s) => `Problema na porta ${s.port || ''}`.trim()],
    off: ['', () => 'Desligada'],
  };
  function renderBoxStatus() {
    const s = box.status; const [cls, fn] = STATUS[s.status] || STATUS.error;
    $('boxDot').className = 'dot big ' + cls; $('navBoxDot').className = 'dot ' + cls;
    $('boxStatus').textContent = fn(s);
    $('boxDetail').textContent = s.status === 'searching' ? (s.detail ? 'Portas vistas: ' + s.detail : 'Nenhuma porta serial encontrada.')
      : s.status === 'busy' ? 'Feche o Arduino IDE / Monitor Serial ou o buttonbox.exe antigo; o Tuco conecta sozinho.' : (s.detail || '');
    $('boxEnabled').checked = !!box.config.enabled;
    if (s.status === 'busy') checkOldBox();
  }

  function renderBox(s, rebuild) {
    const first = !box;
    // a tabela edita box.config direto; de fora só entram status, leitura e liga/desliga
    if (first || rebuild) box = s; else { box.status = s.status; box.config.enabled = s.config.enabled; }
    bits = s.bits;
    renderBoxStatus();
    // não redesenha a tabela enquanto alguém digita nela (as mudanças vêm desta própria janela)
    if (first || rebuild) buildMap(); else paintBits();
  }

  $('boxEnabled').addEventListener('change', async (e) => { const r = await cmd('bboxConfig', { config: { enabled: e.target.checked } }); if (r.ok) renderBox(r.result); });
  $('resetMap').addEventListener('click', async () => {
    if (!confirmBox('Voltar ao mapa do buttonbox.exe antigo (Num 1 a Num 9)?')) return;
    const r = await cmd('bboxReset'); if (r.ok) { renderBox(r.result, true); flashSaved(); }
  });

  async function checkOldBox(st) {
    const o = st || (await cmd('oldBox')).result;
    if (!o) return;
    $('oldBox').hidden = !(o.running || o.registered);
    $('oldBoxWhat').textContent = o.running ? 'está aberto' : 'abre junto com o Windows';
  }
  $('oldBoxOff').addEventListener('click', async () => { const r = await cmd('oldBoxOff'); if (r.ok) checkOldBox(r.result); });

  // ---------- tempo real ----------
  async function load() {
    const r = await cmd('status');
    if (!r.ok) { $('offline').hidden = false; return; }
    $('offline').hidden = true;
    renderLocal(r.result); renderMic(r.result.mic); renderBox(r.result.bbox, true);
    $('autostart').checked = !!r.result.autostart;
    checkOldBox(r.result.oldBox);
  }
  function connect() {
    const es = new EventSource('/api/local/events');
    es.addEventListener('open', () => { $('offline').hidden = true; load(); });
    es.addEventListener('error', () => { $('offline').hidden = false; $('srvLine').textContent = 'sem conexão'; });
    es.addEventListener('local', (e) => renderLocal(JSON.parse(e.data)));
    es.addEventListener('mic', (e) => renderMic(JSON.parse(e.data)));
    es.addEventListener('bbox', (e) => renderBox(JSON.parse(e.data)));
    es.addEventListener('bboxIn', (e) => { bits = JSON.parse(e.data); paintBits(); });
  }
  connect();
})();
