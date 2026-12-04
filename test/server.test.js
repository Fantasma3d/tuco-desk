'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
process.env.TUCO_MOCK = '1';
process.env.TUCO_PORT = '18770';
process.env.TUCO_DISCOVERY = '0';
process.env.LOCALAPPDATA = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tuco-'));
const { server, handleCmd, pairing } = require('../server/index');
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
  server.close();
  setImmediate(() => process.exit(0));
});
