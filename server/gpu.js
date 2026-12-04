'use strict';
// Monitor da GPU NVIDIA: nvidia-smi imprime uma linha por segundo (uso, consumo, temperatura, VRAM, ventoinha).
const { spawn } = require('child_process');
const EventEmitter = require('events');
const { lineReader } = require('./workers');

const FIELDS = ['name', 'utilization.gpu', 'power.draw', 'power.limit', 'temperature.gpu', 'memory.used', 'memory.total', 'fan.speed'];
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

function parseLine(line) {
  const p = line.split(',').map((s) => s.trim());
  if (p.length < FIELDS.length) return null;
  return { name: p[0].replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, ''), util: num(p[1]), power: num(p[2]), powerLimit: num(p[3]),
    temp: num(p[4]), memUsed: num(p[5]), memTotal: num(p[6]), fan: num(p[7]), at: Date.now() };
}

class GpuMonitor extends EventEmitter {
  constructor({ spawnFn = spawn } = {}) { super(); this.spawnFn = spawnFn; this.proc = null; this.stopped = false; this.fails = 0; }
  start() {
    this.stopped = false;
    const p = this.spawnFn('nvidia-smi', ['--query-gpu=' + FIELDS.join(','), '--format=csv,noheader,nounits', '-lms', '1000'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    this.proc = p;
    lineReader(p.stdout, (line) => { const g = parseLine(line); if (g) { this.fails = 0; this.emit('sample', g); } });
    p.on('error', () => { this.emit('sample', { error: 'nvidia-smi não encontrado' }); });
    p.on('exit', () => {
      this.proc = null;
      if (this.stopped) return;
      this.fails++;
      setTimeout(() => this.start(), Math.min(60000, 3000 * this.fails)).unref();
    });
  }
  stop() { this.stopped = true; if (this.proc) try { this.proc.kill(); } catch (_) { /* */ } }
}

class MockGpu extends EventEmitter {
  start() {
    let u = 20, w = 30;
    this.t = setInterval(() => {
      u = Math.max(0, Math.min(100, u + (Math.random() - 0.45) * 15)); w = 15 + u * 1.0 + Math.random() * 5;
      this.emit('sample', { name: 'GTX 1660 SUPER', util: Math.round(u), power: +w.toFixed(1), powerLimit: 125, temp: Math.round(38 + u / 3),
        memUsed: 1400 + Math.round(u * 20), memTotal: 6144, fan: Math.round(25 + u / 3), at: Date.now() });
    }, 1000);
    this.t.unref();
  }
  stop() { clearInterval(this.t); }
}

module.exports = { GpuMonitor, MockGpu, parseLine };
