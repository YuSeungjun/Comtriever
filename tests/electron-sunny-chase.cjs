// Sample the actually displayed image and native window position while a toy is out.
const { app, BrowserWindow, screen, powerMonitor } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { DEVELOPMENT_PACK } = require('../src/sunny-pack');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-sunny-chase-'));
app.setPath('userData', directory);
fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({
  profileVersion: 1, adopted: true, appearance: 'sunny', petName: '써니',
  wanderEnabled: false, windowWalking: false, launchAtLogin: false,
  progress: { fullness: 35, fedAt: Date.now() },
}));
process.env.COMTRIEVER_TEST_MODE = '1';
powerMonitor.getSystemIdleTime = () => 0;
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const controllers = require('../src/companion-controller');
let controller;
controllers.CompanionController = class extends controllers.CompanionController {
  constructor(host) { super(host); controller = this; }
};
require('../src/main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await delay(20);
  }
  throw Error(label);
}

app.whenReady().then(async () => {
  let pet;
  await until(() => pet = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/pet.html')), 'pet');
  const run = code => pet.webContents.executeJavaScript(code);
  for (const win of BrowserWindow.getAllWindows()) if (win !== pet) win.hide();
  await until(() => run('typeof animator !== "undefined" && animator?.image?.complete'), 'ready');
  assert.equal(await run('animator.manifest.skin'), 'sunny');
  screen.getCursorScreenPoint = () => ({ x: -10000, y: -10000 });
  pet.webContents.setBackgroundThrottling(false);
  const area = screen.getPrimaryDisplay().workArea;
  const floor = area.y + area.height - pet.getBounds().height;
  // A native move through x=0 must succeed when the fractional stride rounds to -0.
  controller.host.move(-0.25, floor);
  assert.equal(pet.getBounds().x, 0);
  pet.setPosition(area.x + 50, floor);
  // A third of the photographed walk frames repeat the previous image under
  // another URL. Count distinct artwork, including a visible join overlay.
  const pack = fs.readFileSync(fs.existsSync(DEVELOPMENT_PACK) ? DEVELOPMENT_PACK : path.join(directory, 'retrievers', 'sunny.pack'));
  const headerEnd = 4 + pack.readUInt32LE(0);
  const header = JSON.parse(pack.toString('utf8', 4, headerEnd));
  const images = header.clips.walk.frames.map(([offset, length]) =>
    createHash('sha256').update(pack.subarray(headerEnd + offset, headerEnd + offset + length)).digest('hex'));
  await run(`window.samples = []; window.launch = 0; window.landAt = 0;
    window.comtriever.onPlay(({phase}) => {
      if (phase === 'start' || phase === 'thrown') { samples = []; launch = performance.now(); landAt = 0; }
    });
    window.comtriever.onFlight(({phase}) => { if (phase === 'land') landAt = performance.now(); });
    function sample(now) {
      if (playingWithToy && ['start','chase','thrown'].includes(toyPhase)) {
        samples.push({time:now, x:screenX, motion:animator.currentName, source:sprite.firstElementChild?.src, overlay:sprite.children[1]?.src, airborne});
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample); void 0`);
  async function report(label, elevated = false) {
    const [samples, start, land] = await run('[window.samples, launch, landAt]');
    const walks = samples.filter(s => s.motion === 'walk' && s.source?.includes('/walk/') && (!elevated || s.time >= land));
    assert.ok(walks.length, label + ' displays a stride');
    let longest = 0, sliding = 0, held = walks[0], previousKey;
    const distinct = new Set();
    for (const sample of walks) {
      const key = images[Number(sample.source.split('/').at(-1))] + (sample.overlay ?? '');
      distinct.add(key);
      const duration = sample.time - held.time;
      longest = Math.max(longest, duration);
      if (Math.abs(sample.x - held.x) > 10) sliding = Math.max(sliding, duration);
      if (key !== previousKey) held = sample;
      previousKey = key;
    }
    const firstMs = Math.max(0, Math.round(walks[0].time - (elevated ? land : start)));
    console.log(label, { firstMs, movingHoldMs: Math.round(sliding), maxHoldMs: Math.round(longest), distinct: distinct.size });
    assert.ok(samples.every(s => !s.source?.includes('/rise/')), 'no stand-up transition during play');
    assert.equal(samples.some(s => s.airborne), elevated, 'only a real drop interrupts the grounded chase');
    if (elevated) {
      const flight = samples.filter(s => s.airborne);
      assert.ok(flight.some(s => s.motion === 'braceToChase'), 'paws extend before contact');
      assert.ok(flight.some(s => s.source?.includes('/motion/play-drop-')), 'shows the side-facing airborne photos');
      assert.ok(samples.some(s => !s.airborne && s.motion === 'landToChase' && s.source?.includes('/motion/play-drop-')),
        'plants the leading paw before resuming the chase');
    }
    assert.ok(distinct.size > 5 && firstMs < 220 && longest < 220, 'responsive launch and continuous playback');
  }
  assert.ok((await run('window.comtriever.startPlay("ball")')).ok);
  await until(() => controller.play?.stage === 'waiting', 'first catch');
  await report('ball');
  const session = controller.play;
  const toy = session.window.webContents;
  const grip = { screenX: session.body.x + 32, screenY: session.body.y + 32 };
  controller.toyPointer('start', grip, toy);
  const point = { screenX: area.x + 36, screenY: area.y + area.height - 50 };
  controller.toyPointer('move', point, toy);
  await delay(190);
  const gauge = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank');
  assert.ok(gauge?.isVisible(), 'catch gauge is visible before the next throw');
  const startX = pet.getPosition()[0];
  const offset = gauge.getPosition()[0] - startX;
  controller.toyPointer('end', point, toy);
  await until(() => {
    const x = pet.getPosition()[0];
    return session.rounds === 1 && Math.abs(x - startX) > 24 && !gauge.isDestroyed() && gauge.getPosition()[0] - x === offset;
  }, 'the existing gauge follows Sunny through the running frames of the next chase');
  await until(() => session.rounds === 2, 'rethrow');
  await report('rethrow');
  controller.stop();
  await until(() => run('!playingWithToy && animator.presentedSource.includes("/sit/")'), 'sit before snack');
  assert.ok((await run('window.comtriever.startPlay("snack")')).ok);
  await until(() => !controller.play, 'snack');
  await report('snack');
  await until(() => run('!busy && animator.presentedSource.includes("/sit/")'), 'ready after snack');
  pet.setPosition(area.x + 50, floor - 150);
  assert.ok((await run('window.comtriever.startPlay("ball")')).ok);
  await until(() => controller.play?.stage === 'waiting', 'catch after dropping from above the floor');
  await report('elevated ball', true);
  controller.stop();
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
