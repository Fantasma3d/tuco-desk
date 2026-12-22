'use strict';
// Coisas do Windows que a janela do Tuco no PC liga e desliga: iniciar com o Windows,
// o buttonbox.exe antigo (que ocupa a porta da Arduino) e abrir o log.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const APP_EXE = process.env.TUCO_APP_EXE || '';   // rodando dentro do TucoDesk.exe
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: 10000 }, (err, stdout) => resolve({ ok: !err, out: String(stdout || ''), err }));
});

function startupLink() {
  const appData = process.env.APPDATA || '';
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Tuco Desk.lnk');
}

class System {
  constructor({ mock, logFile }) { this.mock = mock; this.logFile = logFile; this.fake = { autostart: true, oldBox: { registered: true, running: true } }; }

  async getAutostart() {
    if (this.mock) return this.fake.autostart;
    if (APP_EXE) return (await run('reg.exe', ['query', RUN_KEY, '/v', 'TucoDesk'])).ok;
    return fs.existsSync(startupLink());
  }

  // TucoDesk.exe: chave Run do registro abrindo escondido; versão antiga: atalho da bandeja (wscript + "Tuco Desk.vbs")
  async setAutostart(on) {
    if (this.mock) { this.fake.autostart = !!on; return true; }
    const lnk = startupLink();
    if (APP_EXE) {
      try { fs.unlinkSync(lnk); } catch (_) { /* atalho antigo */ }
      if (on) await run('reg.exe', ['add', RUN_KEY, '/v', 'TucoDesk', '/t', 'REG_SZ', '/d', `"${APP_EXE}" --hidden`, '/f']);
      else await run('reg.exe', ['delete', RUN_KEY, '/v', 'TucoDesk', '/f']);
      return true;
    }
    if (!on) { try { fs.unlinkSync(lnk); } catch (_) { /* já não existia */ } return true; }
    const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
    const ps = `$s = New-Object -ComObject WScript.Shell; $l = $s.CreateShortcut(${q(lnk)}); ` +
      `$l.TargetPath = ${q(path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'wscript.exe'))}; ` +
      `$l.Arguments = ${q('"' + path.join(ROOT, 'Tuco Desk.vbs') + '"')}; $l.WorkingDirectory = ${q(ROOT)}; $l.Description = 'Tuco Desk'; $l.Save()`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    return r.ok && fs.existsSync(lnk);
  }

  // o buttonbox.exe antigo se registra em HKCU\...\Run com o nome "ButtonBox"
  async oldBox() {
    if (this.mock) return Object.assign({}, this.fake.oldBox);
    const reg = await run('reg.exe', ['query', RUN_KEY, '/v', 'ButtonBox']);
    const task = await run('tasklist.exe', ['/FI', 'IMAGENAME eq buttonbox.exe', '/FO', 'CSV', '/NH']);
    const m = reg.out.match(/ButtonBox\s+REG_\w+\s+(.+)/i);
    return { registered: reg.ok && !!m, command: m ? m[1].trim() : '', running: /buttonbox\.exe/i.test(task.out) };
  }

  // tira da inicialização e fecha; o .exe continua na pasta (abrir ele de novo o recoloca na inicialização)
  async disableOldBox() {
    if (this.mock) { this.fake.oldBox = { registered: false, running: false }; return this.oldBox(); }
    await run('reg.exe', ['delete', RUN_KEY, '/v', 'ButtonBox', '/f']);
    await run('taskkill.exe', ['/F', '/IM', 'buttonbox.exe']);
    return this.oldBox();
  }

  // salva o relatório em Downloads\TucoDesk (se existir) ou em Downloads, e mostra no Explorer
  saveReport(text) {
    const home = require('os').homedir();
    const dirs = [path.join(home, 'Downloads', 'TucoDesk'), path.join(home, 'Downloads'), path.join(home, 'Desktop'), require('os').tmpdir()];
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    for (const d of dirs) {
      if (!fs.existsSync(d)) continue;
      const file = path.join(d, `tuco-diagnostico-${stamp}.txt`);
      try { fs.writeFileSync(file, '\ufeff' + text.replace(/\n/g, '\r\n')); } catch (_) { continue; }
      if (IS_WIN && !this.mock) spawn('explorer.exe', ['/select,' + file], { detached: true, stdio: 'ignore' }).unref();
      return file;
    }
    return null;
  }

  openLog() {
    if (this.mock || !this.logFile || !fs.existsSync(this.logFile)) return false;
    spawn('notepad.exe', [this.logFile], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    return true;
  }
}

module.exports = { System, IS_WIN };
