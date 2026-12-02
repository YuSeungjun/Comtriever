// Interactive macOS integration test. This briefly focuses two disposable editors.
const { app, BrowserWindow, clipboard, screen } = require('electron');
const { execFileSync, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const input = require('../src/typing-avoidance');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-typing-native-'));
app.setPath('userData', directory);
fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({
  profileVersion: 1, adopted: true, petName: '입력 점검', appearance: 'pixel', typingAvoidance: true,
  wanderEnabled: false, windowWalking: false, launchAtLogin: false, petSize: 'medium',
}));
delete process.env.COMTRIEVER_TEST_MODE;
clipboard.readText = () => '';
let monitor, fixture, reply, target;
input.InteractionMonitor = class extends input.InteractionMonitor {
  constructor(executable, callback) {
    super(executable, sample => {
      if (sample.target) target = sample.target;
      callback(sample);
    });
    monitor = this;
  }
};
require('../src/main');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(40);
  }
  throw Error(label);
}
async function command(action, values = {}) {
  const response = new Promise(resolve => { reply = resolve; });
  fixture.stdin.write(JSON.stringify({ action, ...values }) + '\n');
  return response;
}
app.whenReady().then(async () => {
  const find = page => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/' + page + '.html'));
  await until(() => find('pet') && find('settings'), 'app windows');
  const pet = find('pet'), settings = find('settings');
  settings.hide();
  pet.webContents.setBackgroundThrottling(false);
  const run = js => pet.webContents.executeJavaScript(js);
  const body = async () => {
    const b = await run('layout.body'), p = pet.getContentBounds();
    return { x: p.x + b.left, y: p.y + b.top, width: b.right - b.left, height: b.bottom - b.top };
  };
  const ready = new Promise(resolve => { reply = resolve; });
  const fixturePath = path.join(directory, 'window-fixture');
  execFileSync('xcrun', ['clang', '-fobjc-arc', '-framework', 'Cocoa', '-framework', 'CoreGraphics',
    path.join(__dirname, 'native-window-fixture.m'), '-o', fixturePath]);
  fixture = spawn(fixturePath, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: fixture.stdout }).on('line', line => reply?.(JSON.parse(line)));
  assert.ok((await ready).postEventsAllowed, 'macOS event permission for fixture');
  const area = screen.getPrimaryDisplay().workArea;
  for (const [skin, editor] of [
    ['pixel', 'AppKit'], ['pixel', 'contenteditable'], ['ribbontriever', 'AppKit'], ['ribbontriever', 'contenteditable'],
  ]) {
    await settings.webContents.executeJavaScript('window.comtriever.saveProfile({ name: "입력 점검", appearance: ' + JSON.stringify(skin) + ' })');
    await until(() => run('typeof animator !== "undefined" && animator?.manifest.skin === ' + JSON.stringify(skin) + ' && !!layout.body && !busy').catch(() => false), 'load skin');
    const b = pet.getBounds();
    pet.setPosition(area.x + Math.round((area.width - b.width) / 2), area.y + area.height - b.height);
    await run('playIdle(); clearIdleTimers()');
    await wait(300);
    const before = await body(), start = pet.getBounds().x;
    const x = Math.round(before.x + before.width / 2), y = Math.round(before.y + before.height / 2);
    let page, pid = fixture.pid;
    if (editor === 'AppKit') await command('editor', { x, y });
    else {
      page = new BrowserWindow({ x: x - 16, y: y - 22, width: 280, height: 90, frame: false });
      await page.loadURL('data:text/html,' + encodeURIComponent('<div contenteditable="true" style="margin:8px;height:52px">QA</div>'));
      app.focus({ steal: true });
      page.focus();
      await page.webContents.executeJavaScript('document.querySelector("div").focus()');
      pid = process.pid;
    }
    await until(async () => (await command('status')).frontmostPID === pid, 'focus test editor');
    await until(() => settings.webContents.executeJavaScript('window.comtriever.getState().then(s => s.typingPermission === true)'), 'Accessibility permission');
    target = null;
    await until(async () => {
      await command('caret-key', { pid });
      await wait(160);
      return input.overlapsTyping(before, target);
    }, editor + ' native caret overlapping dog', 5000);
    const caret = target;
    await until(() => Math.abs(pet.getBounds().x - start) > 4, editor + ' dodge starts');
    await until(async () => !input.overlapsTyping(await body(), caret) && await run('!busy && animator.currentName === "idle"'), editor + ' dodge clears caret');
    assert.equal((await command('status')).frontmostPID, pid, 'editor keeps keyboard focus');
    console.log('PASS', editor, skin, 'native target', caret, 'window displacement', pet.getBounds().x - start);
    page?.destroy();
  }
}).then(() => finish(0), error => { console.error(error); finish(1); });
function finish(status) {
  monitor?.stop();
  fixture?.kill();
  app.exit(status);
}
