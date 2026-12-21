'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
process.env.TUCO_MOCK = '1';
process.env.TUCO_PORT = '18770';
process.env.TUCO_DISCOVERY = '0';
process.env.LOCALAPPDATA = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tuco-'));
const { server, handleCmd, localCmd, pairing, box } = require('../server/index');
const { lanInterfaces, isPrivateV4 } = require('../server/net');

function req(method, path, { host = 'localhost:18770', body, type } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: 18770, method, path, headers: Object.assign({ Host: host }, type ? { 'Content-Type': type } : {}) }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

test('pareamento: código certo dá token, errado não, 5 erros trocam o código', () => {
  const code = pairing.code;
  assert.strictEqual(pairing.pair('0000' === code ? '1111' : '0000', 'x'), null);
  const t = pairing.pair(code, 'A32');
  assert.match(t, /^[a-f0-9]{64}$/);
  assert.ok(pairing.valid(t));
  assert.ok(!pairing.valid('f'.repeat(64)));
  assert.notStrictEqual(pairing.code, code, 'código muda depois de usado');
  const c2 = pairing.code;
  for (let i = 0; i < 5; i++) pairing.pair(c2 === '9999' ? '9998' : '9999', 'x');
  assert.notStrictEqual(pairing.code, c2);
  assert.ok(isPrivateV4('192.168.25.18') && isPrivateV4('10.0.0.2') && !isPrivateV4('8.8.8.8'));
  assert.ok(Array.isArray(lanInterfaces()));
});

test('comandos validam e limitam valores', async () => {
  assert.strictEqual((await handleCmd({ op: 'setMaster', value: 150 })).result.master, 100);
  assert.strictEqual((await handleCmd({ op: 'setMaster', value: 'x' })).ok, false);
  assert.strictEqual((await handleCmd({ op: 'media', key: 'rm -rf' })).ok, false);
  assert.strictEqual((await handleCmd({ op: 'media', key: 'next' })).ok, true);
  assert.strictEqual((await handleCmd({ op: 'setApp', pid: 1200, value: 30 })).result.apps[0].volume, 30);
  assert.strictEqual((await handleCmd({ op: 'nada' })).ok, false);
});

test('equalizador: presets, pré-ganho e arquivo do Equalizer APO', async () => {
  const EQ = require('../public/eq');
  const fs = require('fs'), path = require('path');
  const gm = EQ.PRESETS.find((p) => p.id === 'grave-medio');
  assert.ok(gm.gains[2] > 0 && EQ.BANDS[2].f >= 280 && EQ.BANDS[2].f <= 350, 'médio entre 280 e 350 Hz com ganho');
  assert.strictEqual(EQ.preamp([0, 0, 0, 0, 0, 0]), -0);
  assert.ok(EQ.preamp(gm.gains) <= -3.5, 'pré-ganho cobre a soma das bandas');
  assert.deepStrictEqual(EQ.clean([99, -99, 'x', 1.26]), [12, -12, 0, 1.5, 0, 0]);
  assert.strictEqual((await handleCmd({ op: 'eqCheck' })).result.apo.writable, true);
  const r = await handleCmd({ op: 'eqSet', preset: 'grave-medio', enabled: true });
  assert.strictEqual(r.result.preset, 'grave-medio');
  await new Promise((ok) => setTimeout(ok, 200));
  const dir = r.result.apo.configPath;
  const ours = fs.readFileSync(path.join(dir, 'tuco-desk.txt'), 'utf8');
  assert.match(ours, /Preamp: -\d+\.\d dB/);
  assert.match(ours, /Filter: ON PK Fc 310 Hz Gain 3\.5 dB Q 1\.2/);
  assert.match(fs.readFileSync(path.join(dir, 'config.txt'), 'utf8'), /^Include: tuco-desk\.txt/m);
  assert.strictEqual((await handleCmd({ op: 'eqSet', band: 9, value: 3 })).result.preset, 'grave-medio', 'banda inválida é ignorada');
  assert.strictEqual((await handleCmd({ op: 'eqOpen', what: 'qualquer' })).ok, true); // simulado
  await handleCmd({ op: 'eqSet', enabled: false });
  await new Promise((ok) => setTimeout(ok, 200));
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'tuco-desk.txt'), 'utf8'), /Filter:/);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'config.txt'), 'utf8').match(/Include/g).length, 1, 'não repete o Include');
});

test('janela do PC: status, pareamento, button box e microfone', async () => {
  const st = (await localCmd({ op: 'status' })).result;
  assert.strictEqual(st.code, pairing.code);
  assert.ok(Array.isArray(st.devices) && st.devices.length >= 1 && st.devices[0].id.length === 12);
  assert.strictEqual(st.bbox.config.inputs.length, 9);
  assert.strictEqual((await localCmd({ op: 'newCode' })).ok, true); assert.match(pairing.code, /^\d{4}$/);
  const n = pairing.devices.length;
  assert.strictEqual((await localCmd({ op: 'forgetOne', id: st.devices[0].id })).ok, true);
  assert.strictEqual(pairing.devices.length, n - 1);
  assert.strictEqual((await localCmd({ op: 'forgetOne', id: 'nada' })).ok, false);
  assert.strictEqual((await localCmd({ op: 'mic', value: true })).result.muted, true);
  assert.strictEqual((await localCmd({ op: 'mic', value: 'toggle' })).result.muted, false);
  await new Promise((r) => setTimeout(r, 400)); // a Arduino simulada "conecta"
  assert.strictEqual(box.status.status, 'connected');
  assert.strictEqual((await localCmd({ op: 'bboxSim', bits: '000000001' })).ok, true);
  assert.strictEqual(box.bits, '000000001');
  assert.strictEqual((await localCmd({ op: 'bboxSim', bits: 'x' })).ok, false);
  assert.strictEqual((await localCmd({ op: 'restart' })).ok, false, 'sem bandeja não reinicia');
  assert.strictEqual((await localCmd({ op: 'oldBoxOff' })).result.registered, false);
});

test('HTTP: painel, API e bloqueios', async () => {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  assert.strictEqual((await req('GET', '/')).code, 200);
  assert.strictEqual((await req('GET', '/', { host: 'evil.com:18770' })).code, 421);
  assert.strictEqual((await req('GET', '/', { host: '192.168.25.18:18770' })).code, 200);
  assert.strictEqual((await req('GET', '/', { host: '8.8.8.8:18770' })).code, 421);
  assert.strictEqual(JSON.parse((await req('GET', '/api/hello')).body).app, 'tuco-desk');
  assert.strictEqual((await req('POST', '/api/pair', { body: '{"code":"abcd"}', type: 'application/json' })).code, 403);
  assert.strictEqual((await req('GET', '/../package.json')).code === 200, false);
  assert.strictEqual((await req('POST', '/api/cmd', { body: '{"op":"setMaster","value":10}', type: 'text/plain' })).code, 415);
  const ok = await req('POST', '/api/cmd', { body: '{"op":"setMaster","value":10}', type: 'application/json' });
  assert.strictEqual(JSON.parse(ok.body).result.master, 10);
  const st = JSON.parse((await req('GET', '/api/state')).body);
  assert.strictEqual(st.server.mock, true);
  assert.strictEqual((await req('POST', '/api/local/cmd', { body: '{"op":"status"}', type: 'text/plain' })).code, 415);
  assert.strictEqual(JSON.parse((await req('POST', '/api/local/cmd', { body: '{"op":"status"}', type: 'application/json' })).body).ok, true);
  assert.strictEqual((await req('GET', '/desk.html')).code, 200);
  server.close();
  setImmediate(() => process.exit(0));
});
