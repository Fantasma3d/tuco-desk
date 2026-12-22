'use strict';
// Simulação do Windows para desenvolver a tela fora do PC (Linux/macOS ou TUCO_MOCK=1).
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const rd = (f) => { try { return fs.readFileSync(path.join(__dirname, f)).toString('base64'); } catch (_) { return ''; } };
const COVERS = [rd('mock-cover.jpg'), rd('mock-cover2.jpg')];

class MockAudio extends EventEmitter {
  constructor() {
    super();
    this.s = { master: 42, muted: false, apps: [
      { id: 'a', pid: 1200, name: 'Spotify', title: 'Spotify Premium', volume: 80, muted: false, active: true, system: false },
      { id: 'b', pid: 3400, name: 'Google Chrome', title: 'YouTube', volume: 100, muted: false, active: true, system: false },
      { id: 'c', pid: 5600, name: 'Discord', title: '', volume: 65, muted: false, active: false, system: false },
      { id: 'd', pid: 0, name: 'Sons do sistema', title: '', volume: 50, muted: false, active: false, system: true },
    ] };
  }
  start() {}
  stop() {}
  async call(op, a = {}) {
    const app = (pid) => this.s.apps.find((x) => x.pid === pid);
    switch (op) {
      case 'state': break;
      case 'setMaster': this.s.master = a.value; break;
      case 'muteMaster': this.s.muted = a.value; break;
      case 'setApp': if (app(a.pid)) app(a.pid).volume = a.value; break;
      case 'muteApp': if (app(a.pid)) app(a.pid).muted = a.value; break;
      case 'media': this.emit('mediaKey', a.key); return { ok: true, result: { ok: true } };
      case 'key': (this.keyLog = this.keyLog || []).push([a.vk, a.down]); return { ok: true };
      case 'mic': if (a.value !== undefined) this.mic = !!a.value; return { ok: true, result: { present: true, muted: !!this.mic } };
      default: return { ok: false, error: 'comando desconhecido' };
    }
    return { ok: true, result: JSON.parse(JSON.stringify(this.s)) };
  }
}

class MockMedia extends EventEmitter {
  async call(op, a) { if (op === 'probeCover') return { ok: true, probe: { mock: true } }; if (op === 'seek') { this.pos = a.value; this.emitNow(false); return { ok: true }; } return { ok: false }; }
  start() {
    const songs = [
      { title: 'Música de Exemplo', artist: 'Artista Teste', album: 'Álbum', dur: 214 },
      { title: 'Outra Faixa', artist: 'Banda Simulada', album: 'Single', dur: 187 },
    ];
    let i = 0; this.pos = 0;
    const emit = (cover) => this.emit('message', Object.assign({ app: 'Spotify.exe', playing: true, status: 'Playing', pos: this.pos, canSeek: true },
      songs[i], cover ? { cover: COVERS[i] } : {}));
    this.emitNow = emit;
    // simula o player: próxima/anterior trocam de música depois de ~300 ms
    this.skip = (k) => { if (k !== 'next' && k !== 'prev') return; setTimeout(() => { i = (i + (k === 'next' ? 1 : songs.length - 1)) % songs.length; this.pos = 0; emit(true); }, 300); };
    emit(true);
    this.t = setInterval(() => { this.pos += 3; if (this.pos > songs[i].dur) { this.pos = 0; i = (i + 1) % songs.length; emit(true); } else emit(false); }, 3000);
    this.t.unref();
  }
  stop() { clearInterval(this.t); }
}

module.exports = { MockAudio, MockMedia };
