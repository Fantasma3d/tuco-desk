'use strict';
// Button box (Arduino Nano pela serial): o worker só lê; aqui cada entrada vira tecla, mídia ou microfone,
// conforme o mapa salvo em buttonbox.json (editado pela janela do Tuco no PC).
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const PINS = ['D9', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D10']; // ordem em que a Arduino manda
const MODES = ['hold', 'tapOn', 'tapBoth'];          // segurar · toque ao acionar · toque ao ligar e ao desligar
const MEDIA = ['playpause', 'next', 'prev', 'stop', 'volup', 'voldown', 'volmute'];
const MIC = ['toggle', 'ptt', 'muteWhileOn'];         // alternar · falar só segurando · mudo enquanto ligado
const MODS = { ctrl: 0x11, shift: 0x10, alt: 0x12 };
const TAP_MS = 120;                                    // tempo da tecla apertada num "toque" (igual ao programa antigo)

// mapa igual ao buttonbox.exe antigo: D9 segura Num1, D2 dá um toque no Num2 a cada virada, D3..D10 = Num3..Num9
function defaults() {
  const vkNum = (n) => 0x60 + n;
  return {
    enabled: true,
    inputs: PINS.map((pin, i) => {
      if (i === 0) return { pin, name: 'Interruptor 1', kind: 'switch', mode: 'hold', action: { type: 'key', vk: vkNum(1), mods: [] } };
      if (i === 1) return { pin, name: 'Interruptor 2', kind: 'switch', mode: 'tapBoth', action: { type: 'key', vk: vkNum(2), mods: [] } };
      return { pin, name: `Botão ${i - 1}`, kind: 'button', mode: 'hold', action: { type: 'key', vk: vkNum(i + 1), mods: [] } };
    }),
  };
}

// aceita só o que a tela pode mandar; o resto vira o padrão daquela entrada
function clean(raw) {
  const d = defaults();
  const src = raw && typeof raw === 'object' ? raw : {};
  const inputs = Array.isArray(src.inputs) ? src.inputs : [];
  return {
    enabled: src.enabled === undefined ? d.enabled : !!src.enabled,
    inputs: d.inputs.map((def, i) => {
      const x = inputs[i] && typeof inputs[i] === 'object' ? inputs[i] : {};
      const a = x.action && typeof x.action === 'object' ? x.action : def.action;
      let action;
      if (a.type === 'key' && Number.isInteger(a.vk) && a.vk >= 1 && a.vk <= 254) {
        action = { type: 'key', vk: a.vk, mods: Array.isArray(a.mods) ? [...new Set(a.mods.filter((m) => m in MODS))] : [] };
      } else if (a.type === 'media' && MEDIA.includes(a.key)) action = { type: 'media', key: a.key };
      else if (a.type === 'mic' && MIC.includes(a.mic)) action = { type: 'mic', mic: a.mic };
      else if (a.type === 'none') action = { type: 'none' };
      else action = def.action;
      return {
        pin: def.pin,
        name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 40) : def.name,
        kind: x.kind === 'switch' || x.kind === 'button' ? x.kind : def.kind,
        mode: MODES.includes(x.mode) ? x.mode : def.mode,
        action,
      };
    }),
  };
}

class ButtonBox extends EventEmitter {
  // io: { key(vk, down), media(key), mic(muted|'toggle') } — quem executa de verdade (workers do Windows)
  constructor({ dataDir, worker, io }) {
    super();
    this.file = path.join(dataDir, 'buttonbox.json');
    this.worker = worker; this.io = io;
    this.status = { status: 'off', port: '', detail: '' };
    this.bits = null;            // último estado lido (string '010000000') ou null antes da 1ª leitura
    this.held = new Map();       // vk -> quantas entradas estão segurando essa tecla
    this.tapQueue = Promise.resolve();
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { /* primeira vez */ }
    this.config = clean(saved);
    worker.on('message', (m) => this.onMessage(m));
    worker.on('exit', () => this.disconnected({ status: this.config.enabled ? 'error' : 'off', port: '', detail: 'leitor reiniciando' }));
  }

  start() { if (this.config.enabled) { this.setStatus({ status: 'searching', port: '', detail: '' }); this.worker.start(); } else this.setStatus({ status: 'off', port: '', detail: '' }); }
  stop() { this.worker.stop(); this.releaseAll(); }

  state() { return { config: this.config, status: this.status, bits: this.bits }; }

  setConfig(raw) {
    const before = this.config.enabled;
    this.releaseAll();
    this.config = clean(Object.assign({}, this.config, raw));
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.config, null, 1));
    fs.renameSync(this.file + '.tmp', this.file);
    if (before !== this.config.enabled) {
      if (this.config.enabled) this.start();
      else { this.worker.stop(); this.disconnected({ status: 'off', port: '', detail: '' }); }
    } else if (this.bits) this.applyLevels(this.bits); // mapa novo: reaplica o que está ligado agora
    this.emit('change', this.state());
    return this.state();
  }

  reset() { return this.setConfig(defaults()); }

  setStatus(s) {
    this.status = { status: s.status, port: s.port || '', detail: s.detail || '' };
    this.emit('change', this.state());
  }

  disconnected(s) { this.releaseAll(); this.bits = null; this.setStatus(s); }

  onMessage(m) {
    if (m.status) {
      if (m.status !== 'connected') return this.disconnected(m);
      return this.setStatus(m);
    }
    if (typeof m.in === 'string' && /^[01]{9}$/.test(m.in)) this.onInputs(m.in);
  }

  onInputs(bits) {
    const prev = this.bits;
    this.bits = bits;
    if (!this.config.enabled) return;
    if (prev === null) this.applyLevels(bits); // primeira leitura: só o que é "enquanto ligado"; toques não disparam
    else {
      for (let i = 0; i < bits.length; i++) {
        if (bits[i] !== prev[i]) this.edge(this.config.inputs[i], bits[i] === '1');
      }
    }
    this.emit('inputs', bits);
  }

  // estado contínuo: teclas seguradas e microfone por nível
  applyLevels(bits) {
    this.releaseAll();
    this.config.inputs.forEach((inp, i) => {
      const on = bits[i] === '1';
      if (inp.action.type === 'key' && inp.mode === 'hold' && on) this.hold(inp.action, true);
      if (inp.action.type === 'mic' && inp.action.mic !== 'toggle') this.micLevel(inp.action.mic, on);
    });
  }

  edge(inp, on) {
    const a = inp.action;
    if (a.type === 'none') return;
    if (a.type === 'mic' && a.mic !== 'toggle') return this.micLevel(a.mic, on);
    if (a.type === 'key' && inp.mode === 'hold') return this.hold(a, on);
    const fire = inp.mode === 'tapBoth' || on; // tapOn (e "segurar" de mídia/microfone) dispara só ao acionar
    if (!fire) return;
    if (a.type === 'key') this.tap(a);
    else if (a.type === 'media') this.io.media(a.key);
    else if (a.type === 'mic') this.io.mic('toggle');
  }

  micLevel(kind, on) { this.io.mic(kind === 'ptt' ? !on : on); }

  hold(a, down) {
    const vk = a.vk;
    const n = this.held.get(vk) || 0;
    if (down) {
      this.held.set(vk, n + 1);
      if (n === 0) { for (const m of a.mods) this.io.key(MODS[m], true); this.io.key(vk, true); }
      this.heldMods = Object.assign(this.heldMods || {}, { [vk]: a.mods });
    } else if (n > 0) {
      this.held.set(vk, n - 1);
      if (n === 1) { this.held.delete(vk); this.io.key(vk, false); for (const m of [...a.mods].reverse()) this.io.key(MODS[m], false); }
    }
  }

  // toques entram numa fila: duas viradas rápidas viram dois toques separados
  tap(a) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    this.tapQueue = this.tapQueue.then(async () => {
      for (const m of a.mods) this.io.key(MODS[m], true);
      this.io.key(a.vk, true);
      await wait(TAP_MS);
      this.io.key(a.vk, false);
      for (const m of [...a.mods].reverse()) this.io.key(MODS[m], false);
      await wait(TAP_MS);
    });
  }

  releaseAll() {
    for (const vk of this.held.keys()) {
      this.io.key(vk, false);
      for (const m of ((this.heldMods || {})[vk] || []).slice().reverse()) this.io.key(MODS[m], false);
    }
    this.held.clear(); this.heldMods = {};
  }
}

// simulação para mexer na tela fora do Windows: "Arduino" conectada, entradas mudam pela API de teste
class MockBoxWorker extends EventEmitter {
  start() { setTimeout(() => { this.emit('message', { status: 'connected', port: 'COM6' }); this.emit('message', { in: '000000000' }); }, 300); }
  stop() {}
  simulate(bits) { this.emit('message', { in: bits }); }
}

module.exports = { ButtonBox, MockBoxWorker, clean, defaults, PINS, MODES, MEDIA, MIC };
