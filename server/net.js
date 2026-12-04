'use strict';
// Conexão pela rede do tethering USB: anúncio do PC (UDP), pareamento por código e tokens.
const dgram = require('dgram');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DISCOVERY_PORT = 8771;

// redes privadas (tethering do Android usa 192.168.x.x ou 10.x.x.x; alguns usam 172.16-31)
function isPrivateV4(ip) {
  return /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^169\.254\./.test(ip);
}
function isLoopback(ip) { return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'; }
function plainIp(ip) { return String(ip || '').replace(/^::ffff:/, ''); }

// interfaces IPv4 privadas do PC, com o endereço de broadcast de cada uma
function lanInterfaces() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || !isPrivateV4(a.address)) continue;
      const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
      const bcast = ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.');
      out.push({ name, address: a.address, netmask: a.netmask, broadcast: bcast });
    }
  }
  return out;
}

class Discovery {
  constructor({ port, id, name }) {
    this.port = port; this.id = id; this.name = name;
    this.sock = null; this.timer = null;
  }
  start(everyMs = 2000) {
    this.sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.sock.on('error', (e) => console.warn('[descoberta]', e.message));
    // o app no celular também pode perguntar: responde direto para quem perguntou
    this.sock.on('message', (msg, rinfo) => {
      if (String(msg).trim() !== 'TUCO?') return;
      this.sock.send(this.payload(), rinfo.port, rinfo.address);
    });
    this.sock.bind(DISCOVERY_PORT, () => {
      try { this.sock.setBroadcast(true); } catch (_) { /* */ }
      this.timer = setInterval(() => this.announce(), everyMs);
      this.timer.unref();
      this.announce();
    });
  }
  payload() { return Buffer.from(JSON.stringify({ app: 'tuco-desk', v: 1, id: this.id, name: this.name, port: this.port })); }
  announce() {
    for (const i of lanInterfaces()) {
      this.sock.send(this.payload(), DISCOVERY_PORT, i.broadcast, () => {});
    }
  }
  stop() { clearInterval(this.timer); try { this.sock.close(); } catch (_) { /* */ } }
}

// Pareamento: o PC mostra um código de 4 dígitos; o celular digita uma vez e recebe um token guardado.
class Pairing {
  constructor({ dataDir }) {
    this.file = path.join(dataDir, 'devices.json');
    this.devices = [];
    try { this.devices = JSON.parse(fs.readFileSync(this.file, 'utf8')).devices || []; } catch (_) { /* primeira vez */ }
    this.newCode();
  }
  newCode() {
    this.code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    this.tries = 0;
    console.log(`\n  Código de pareamento do Tuco Desk: ${this.code}\n`);
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ devices: this.devices }, null, 2));
  }
  hash(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
  // devolve um token novo ou null; 5 erros seguidos trocam o código (impede chute)
  pair(code, name) {
    const ok = typeof code === 'string' && code.length === 4 &&
      crypto.timingSafeEqual(Buffer.from(code.padEnd(4)), Buffer.from(this.code));
    if (!ok) { if (++this.tries >= 5) this.newCode(); return null; }
    const token = crypto.randomBytes(32).toString('hex');
    this.devices.push({ name: String(name || 'Celular').slice(0, 60), hash: this.hash(token), at: Date.now() });
    this.devices = this.devices.slice(-5);
    this.save();
    this.newCode();
    return token;
  }
  valid(token) {
    if (!token || typeof token !== 'string') return false;
    const h = this.hash(token);
    return this.devices.some((d) => crypto.timingSafeEqual(Buffer.from(d.hash), Buffer.from(h)));
  }
}

module.exports = { Discovery, Pairing, lanInterfaces, isPrivateV4, isLoopback, plainIp, DISCOVERY_PORT };
