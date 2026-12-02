// Exercise the displayed photographic frames, including cold and delayed decodes.
const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-sunny-rest-'));
app.setPath('userData', directory);
fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({
  profileVersion: 1, adopted: true, appearance: 'ribbontriever', petName: '써니',
  wanderEnabled: false, windowWalking: false, launchAtLogin: false,
}));
process.env.COMTRIEVER_TEST_MODE = '1';
require('../src/main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, message) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    if (await test()) return;
    await delay(35);
  }
  throw Error(message);
}

app.whenReady().then(async () => {
  const find = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/' + name + '.html'));
  await until(() => find('pet') && find('settings'), 'windows');
  const pet = find('pet');
  const run = js => pet.webContents.executeJavaScript(js);
  const ui = js => find('settings').webContents.executeJavaScript(js);
  find('settings').hide();
  const area = screen.getPrimaryDisplay().workArea;
  pet.setPosition(area.x + 40, area.y + 40);
  screen.getCursorScreenPoint = () => ({ x: -10000, y: -10000 });
  pet.webContents.setBackgroundThrottling(false);
  await until(() => run('typeof animator !== "undefined" && animator?.image?.complete'), 'present first frame');
  assert.equal(await run('animator.manifest.skin'), 'ribbontriever');
  await pet.webContents.insertCSS('.stage { pointer-events: none; } .stage > :not(#pet) { visibility: hidden !important; }');
  await run('clearIdleTimers(); playIdle()');
  const screenHeight = screen.getPrimaryDisplay().bounds.height;
  const shownHeight = async () => {
    const size = pet.getContentBounds();
    const shot = (await pet.webContents.capturePage()).resize({ width: size.width, height: size.height });
    const rgba = shot.toBitmap();
    let top = size.height, bottom = -1;
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        if (rgba[(y * size.width + x) * 4 + 3] >= 128) {
          top = Math.min(top, y); bottom = y; break;
        }
      }
    }
    return bottom - top + 1;
  };
  for (const [preset, fraction] of [['small', .2], ['large', .4], ['medium', .3]]) {
    await ui('window.comtriever.setPetSize(' + JSON.stringify(preset) + ')');
    await until(() => run('companionState.petSize === ' + JSON.stringify(preset)), 'apply preset');
    await delay(120);
    const height = await shownHeight();
    assert.ok(height > screenHeight * fraction * .93 && height < screenHeight * fraction * 1.02, preset + ' silhouette ' + height);
  }

  const end = Date.now() + Number(process.env.COMTRIEVER_REST_MS ?? 4500);
  let samples = 0, minHeight = Infinity, maxHeight = 0;
  const poses = new Set();
  while (Date.now() < end) {
    const pose = await run('({frame:animator.frame, name:animator.currentName, exact:sprite.firstElementChild === animator.image})');
    assert.ok(pose.name === 'idle' && pose.exact, JSON.stringify(pose));
    poses.add(pose.frame);
    const height = await shownHeight();
    assert.ok(height > screenHeight * .27 && height < screenHeight * .31, 'idle silhouette height ' + height);
    minHeight = Math.min(minHeight, height); maxHeight = Math.max(maxHeight, height); samples++;
    await delay(105);
  }
  assert.ok(poses.size > 1, 'idle changes posture');
  console.log('Seated captures', { samples, minHeight, maxHeight, poses: poses.size });
  await run(`window.lastGood = animator.image;
    const originalDecode = HTMLImageElement.prototype.decode;
    const gate = new Promise(resolve => window.releaseDecode = resolve);
    HTMLImageElement.prototype.decode = function () {
      const ready = originalDecode.call(this);
      return this.src.includes('/greet/') ? Promise.all([ready,gate]) : ready;
    };
    animator.play('greet'); void 0`);
  for (let i = 0; i < 6; i++) {
    await delay(45);
    assert.ok(await run('animator.presentedSource.includes("/sit/") && sprite.firstElementChild === animator.image'),
      'while greeting frames decode, the last available seated pose remains visible');
    assert.ok(await shownHeight() > screenHeight * .27);
  }
  await run('releaseDecode()');
  await until(() => run('animator.presentedSource.includes("/greet/") && animator.image !== lastGood'), 'present delayed frame');
  for (const motion of ['walk', 'sitDown', 'idle', 'lieDown', 'sleep', 'wake', 'happy', 'idle']) {
    await run('animator.play(' + JSON.stringify(motion) + '); void 0');
    await until(() => run('animator.frame >= 0 && sprite.firstElementChild === animator.image'), 'present ' + motion);
    assert.ok(await shownHeight() > screenHeight * .09, motion + ' remains visible');
  }
  await ui('window.comtriever.saveProfile({name:"픽셀",appearance:"pixel"})');
  await until(() => run('animator.manifest.skin === "pixel"'), 'switch to Pixel');
  for (const [preset, px] of [['small',156], ['medium',188], ['large',220]]) {
    await ui('window.comtriever.setPetSize(' + JSON.stringify(preset) + ')');
    await until(() => run('pet.offsetWidth === ' + px), 'pixel size ' + preset);
    assert.deepEqual(pet.getSize(), [px + 66, px + 74]);
  }
  console.log('PASS all sizes, frame hold during delayed decode, resting and action transitions, Pixel geometry');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
