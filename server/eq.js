'use strict';
// Equalizador do sistema inteiro pelo Equalizer APO (gratuito, open source).
// O Windows não tem um equalizador global com API; o Equalizer APO entra no caminho do áudio do Windows
// e relê os arquivos da pasta config sozinho quando eles mudam. O Tuco Desk escreve o próprio arquivo
// (tuco-desk.txt) e garante uma linha "Include: tuco-desk.txt" no config.txt. Nada de ADB, nada no celular.
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const EQ = require('../public/eq');

const OUR_FILE = 'tuco-desk.txt';
const INCLUDE = `Include: ${OUR_FILE}`;
const DOWNLOAD_URL = 'https://sourceforge.net/projects/equalizerapo/';

function regConfigPath() {
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKLM\\SOFTWARE\\EqualizerAPO', '/v', 'ConfigPath'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      const m = !err && String(out).match(/ConfigPath\s+REG_\w+\s+(.+)/);
      resolve(m ? m[1].trim() : null);
    });
  });
}

class Equalizer extends EventEmitter {
  constructor({ dataDir, mock }) {
    super();
    this.dataDir = dataDir;
    this.mock = mock;
    this.file = path.join(dataDir, 'eq.json');
    this.s = { enabled: false, gains: [0, 0, 0, 0, 0, 0] };
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.s.enabled = !!j.enabled; this.s.gains = EQ.clean(j.gains); } catch (_) { /* primeira vez */ }
    this.apo = { installed: false, writable: false, configPath: null, error: null };
    this.timer = null;
  }

  // estado mandado ao celular
  state() {
    return { enabled: this.s.enabled, gains: this.s.gains, preset: EQ.presetOf(this.s.gains), preamp: +EQ.preamp(this.s.gains).toFixed(1),
      apo: Object.assign({ download: DOWNLOAD_URL }, this.apo) };
  }

  async detect() {
    let dir = process.env.TUCO_APO_DIR || null;
    if (!dir && this.mock) dir = path.join(this.dataDir, 'EqualizerAPO-simulado', 'config');
    if (!dir) dir = (await regConfigPath()) || path.join(process.env.ProgramFiles || 'C:\\Program Files', 'EqualizerAPO', 'config');
    if (this.mock) fs.mkdirSync(dir, { recursive: true });
    this.apo.configPath = dir;
    this.apo.installed = fs.existsSync(path.join(dir, 'config.txt')) || (this.mock && fs.existsSync(dir));
    this.apo.writable = false;
    if (this.apo.installed) {
      try { fs.accessSync(dir, fs.constants.W_OK); const t = path.join(dir, '.tuco-teste'); fs.writeFileSync(t, ''); fs.unlinkSync(t); this.apo.writable = true; } catch (_) { /* sem permissão */ }
    }
    return this.apo;
  }

  async init() { await this.detect(); if (this.apo.writable) this.write(); this.emit('change'); }

  set(c) {
    if ('enabled' in c) this.s.enabled = !!c.enabled;
    if (c.preset) { const p = EQ.PRESETS.find((x) => x.id === c.preset); if (p) this.s.gains = p.gains.slice(); }
    if (c.gains) this.s.gains = EQ.clean(c.gains);
    if (c.band != null) { const i = Math.round(Number(c.band)); if (i >= 0 && i < EQ.BANDS.length) { const g = this.s.gains.slice(); g[i] = Number(c.value); this.s.gains = EQ.clean(g); } }
    this.save();
    // enquanto arrasta, grava no máximo a cada 120 ms
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.write(); this.emit('change'); }, 120);
    return this.state();
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.s));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  // escreve o nosso arquivo e garante o Include no config.txt
  write() {
    const dir = this.apo.configPath;
    if (!this.apo.installed || !dir) return;
    try {
      fs.writeFileSync(path.join(dir, OUR_FILE), EQ.apoConfig(this.s.gains, this.s.enabled));
      const cfg = path.join(dir, 'config.txt');
      let text = ''; try { text = fs.readFileSync(cfg, 'utf8'); } catch (_) { /* novo */ }
      if (!text.split(/\r?\n/).some((l) => l.trim().toLowerCase() === INCLUDE.toLowerCase())) {
        fs.writeFileSync(cfg, text + (text && !/\n$/.test(text) ? '\r\n' : '') + INCLUDE + '\r\n');
      } else {
        const now = new Date(); fs.utimesSync(cfg, now, now); // garante que o Equalizer APO perceba e recarregue
      }
      this.apo.writable = true; this.apo.error = null;
    } catch (e) {
      this.apo.writable = false;
      this.apo.error = e.code === 'EPERM' || e.code === 'EACCES' ? 'sem permissão na pasta do Equalizer APO' : String(e.message || e).slice(0, 120);
    }
  }

  // uma vez só: o Windows pede confirmação (UAC) no PC e a pasta config passa a aceitar escrita deste usuário
  fixPermission() {
    if (this.mock || !this.apo.installed) return Promise.resolve({ ok: false, error: 'Equalizer APO não encontrado' });
    const dir = this.apo.configPath.replace(/'/g, "''");
    const who = `${process.env.USERDOMAIN || os.hostname()}\\${os.userInfo().username}`.replace(/'/g, "''");
    const inner = `icacls '${dir}' /grant '${who}:(OI)(CI)M'`;
    const outer = `Start-Process -FilePath powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-Command',"${inner.replace(/"/g, '`"')}")`;
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-Command', outer], { windowsHide: true, timeout: 120000 }, async (err) => {
        await this.init();
        resolve(this.apo.writable ? { ok: true, result: this.state() } : { ok: false, error: err ? 'permissão recusada no PC' : 'ainda sem permissão' });
      });
    });
  }

  // abre no PC: a página de download, ou o Configurator (escolher o dispositivo de som)
  openOnPc(what) {
    if (this.mock) return { ok: true };
    if (what === 'download') execFile('cmd.exe', ['/c', 'start', '', DOWNLOAD_URL], { windowsHide: true });
    else if (what === 'configurator' && this.apo.configPath) {
      const exe = path.join(path.dirname(this.apo.configPath), 'Configurator.exe').replace(/'/g, "''");
      execFile('powershell.exe', ['-NoProfile', '-Command', `Start-Process -FilePath '${exe}' -Verb RunAs`], { windowsHide: true });
    } else return { ok: false, error: 'comando inválido' };
    return { ok: true };
  }
}

module.exports = { Equalizer, OUR_FILE, INCLUDE };
