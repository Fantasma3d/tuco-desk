'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const EventEmitter = require('events');
const { ButtonBox, clean, defaults } = require('../server/buttonbox');

function make(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbox-'));
  if (config) fs.writeFileSync(path.join(dir, 'buttonbox.json'), JSON.stringify(config));
  const worker = new EventEmitter(); worker.start = () => {}; worker.stop = () => {};
  const log = [];
  const io = { key: (vk, d) => log.push(['key', vk, d]), media: (k) => log.push(['media', k]), mic: (v) => log.push(['mic', v]) };
  const box = new ButtonBox({ dataDir: dir, worker, io });
  box.start();
  const feed = (bits) => worker.emit('message', { in: bits });
  return { box, worker, log, feed, dir };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('padrão = buttonbox.exe antigo: D9 segura Num1, D2 toca Num2 nas duas viradas, botões seguram', async () => {
  const { log, feed, worker } = make();
  worker.emit('message', { status: 'connected', port: 'COM6' });
  feed('110000000');                       // 1ª leitura: D9 ligado segura Num1, D2 ligado não toca
  assert.deepStrictEqual(log, [['key', 0x61, true]]);
  log.length = 0;
  feed('100000000');                       // D2 desligou: um toque no Num2
  feed('101000000');                       // D3 apertou: Num3 desce
  feed('100000000');                       // soltou
  await wait(400);
  assert.deepStrictEqual(log, [['key', 0x63, true], ['key', 0x63, false], ['key', 0x62, true], ['key', 0x62, false]]);
  log.length = 0;
  worker.emit('message', { status: 'searching' }); // cabo saiu: solta o Num1
  assert.deepStrictEqual(log, [['key', 0x61, false]]);
});

test('mídia, microfone e atalhos com Ctrl', async () => {
  const cfg = defaults();
  cfg.inputs[2] = { kind: 'button', mode: 'tapOn', action: { type: 'media', key: 'playpause' } };
  cfg.inputs[3] = { kind: 'button', mode: 'hold', action: { type: 'mic', mic: 'ptt' } };
  cfg.inputs[4] = { kind: 'switch', mode: 'hold', action: { type: 'mic', mic: 'muteWhileOn' } };
  cfg.inputs[5] = { kind: 'button', mode: 'tapOn', action: { type: 'mic', mic: 'toggle' } };
  cfg.inputs[6] = { kind: 'button', mode: 'hold', action: { type: 'key', vk: 0x4D, mods: ['ctrl', 'shift', 'bogus'] } };
  const { log, feed } = make(cfg);
  feed('000000000');
  assert.deepStrictEqual(log, [['mic', true], ['mic', false]], 'PTT solto = mudo; interruptor desligado = microfone ligado');
  log.length = 0;
  feed('001000000'); feed('000000000');   // play/pause só ao apertar
  feed('000100000'); feed('000000000');   // PTT
  feed('000010000');                      // interruptor de mudo
  feed('000011000');                      // alternar
  feed('000011100'); feed('000011000');   // Ctrl+Shift+M
  assert.deepStrictEqual(log, [['media', 'playpause'], ['mic', false], ['mic', true], ['mic', true], ['mic', 'toggle'],
    ['key', 0x11, true], ['key', 0x10, true], ['key', 0x4D, true], ['key', 0x4D, false], ['key', 0x10, false], ['key', 0x11, false]]);
});

test('config inválida volta ao padrão e é salva limpa', () => {
  const c = clean({ inputs: [{ name: '  Farol  ', kind: 'x', mode: 'nope', action: { type: 'key', vk: 999 } }, { action: { type: 'exec', cmd: 'calc' } }] });
  assert.strictEqual(c.inputs[0].name, 'Farol');
  assert.strictEqual(c.inputs[0].kind, 'switch');
  assert.deepStrictEqual(c.inputs[0].action, defaults().inputs[0].action);
  assert.deepStrictEqual(c.inputs[1].action, defaults().inputs[1].action);
  assert.strictEqual(c.inputs.length, 9);
  const { box, dir } = make();
  box.setConfig({ inputs: c.inputs.map((x, i) => (i === 8 ? Object.assign({}, x, { action: { type: 'none' } }) : x)) });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'buttonbox.json'), 'utf8')).inputs[8].action.type, 'none');
});
