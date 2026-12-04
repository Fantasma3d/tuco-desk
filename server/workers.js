'use strict';
// Processos PowerShell persistentes que falam JSON por linha. Reiniciam sozinhos se caírem.
const { spawn } = require('child_process');
const path = require('path');
const EventEmitter = require('events');

const PS_DIR = path.join(__dirname, 'ps');

function lineReader(stream, onLine) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
    if (buf.length > 4 * 1024 * 1024) buf = ''; // proteção contra lixo sem quebra de linha
  });
}

class PsWorker extends EventEmitter {
  constructor(script, { spawnFn = spawn, restartMs = 3000 } = {}) {
    super();
    this.script = path.join(PS_DIR, script);
    this.spawnFn = spawnFn;
    this.restartMs = restartMs;
    this.proc = null;
    this.stopped = false;
  }

  start() {
    this.stopped = false;
    const p = this.spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-MTA', '-ExecutionPolicy', 'Bypass', '-File', this.script], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = p;
    lineReader(p.stdout, (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch (_) { return; }
      this.emit('message', msg);
    });
    let errText = '';
    p.stderr.on('data', (d) => { errText = (errText + d).slice(-2000); });
    p.on('error', (e) => this.emit('fail', e.message));
    p.on('exit', (code) => {
      if (this.proc === p) this.proc = null;
      this.emit('exit', code, errText);
      if (!this.stopped) setTimeout(() => this.start(), this.restartMs).unref();
    });
  }

  send(obj) {
    if (!this.proc || !this.proc.stdin.writable) return false;
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
    return true;
  }

  stop() {
    this.stopped = true;
    if (this.proc) { try { this.proc.kill(); } catch (_) { /* */ } }
  }
}

// Worker de pedido/resposta: cada comando leva um id e espera a resposta com o mesmo id.
class RpcWorker extends PsWorker {
  constructor(script, opts) {
    super(script, opts);
    this.seq = 0;
    this.pending = new Map();
    this.on('message', (m) => {
      if (m.id == null || !this.pending.has(m.id)) return;
      const { resolve, timer } = this.pending.get(m.id);
      clearTimeout(timer);
      this.pending.delete(m.id);
      resolve(m);
    });
    this.on('exit', () => {
      for (const { resolve, timer } of this.pending.values()) { clearTimeout(timer); resolve({ ok: false, error: 'worker reiniciou' }); }
      this.pending.clear();
    });
  }

  call(op, args = {}, timeoutMs = 5000) {
    return new Promise((resolve) => {
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: 'tempo esgotado' }); }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      if (!this.send(Object.assign({ id, op }, args))) {
        clearTimeout(timer); this.pending.delete(id);
        resolve({ ok: false, error: 'worker não está rodando' });
      }
    });
  }
}

module.exports = { PsWorker, RpcWorker, lineReader };
