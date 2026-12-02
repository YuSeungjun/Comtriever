// Drive actual pointer input while interrupting the photographic clips.
const { app, BrowserWindow, screen, powerMonitor } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-sunny-motion-'));
app.setPath('userData', directory);
fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({
  profileVersion: 1, adopted: true, petName: '써니', appearance: 'ribbontriever',
  wanderEnabled: false, launchAtLogin: false, windowWalking: false,
}));
process.env.COMTRIEVER_TEST_MODE = '1';
powerMonitor.getSystemIdleTime = () => 0;
const errors = [];
let diagnostic;
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_e, level, message) => { if (level === 3) errors.push(message); });
});
require('../src/main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, label) {
  const end = Date.now() + 9000;
  while (Date.now() < end) {
    if (await test()) return;
    await delay(15);
  }
  throw Error('Timed out waiting for ' + label + ' ' + JSON.stringify(await diagnostic?.()));
}

app.whenReady().then(async () => {
  let pet;
  await until(() => (pet = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/pet.html'))), 'pet');
  for (const win of BrowserWindow.getAllWindows()) if (win !== pet) win.hide();
  const run = code => pet.webContents.executeJavaScript(code);
  await until(() => run('typeof animator !== "undefined" && animator?.image?.complete').catch(() => false), 'first frame');
  assert.equal(await run('animator.manifest.skin'), 'ribbontriever');
  pet.webContents.setBackgroundThrottling(false);
  screen.getCursorScreenPoint = () => ({ x: -10000, y: -10000 });
  const area = screen.getPrimaryDisplay().workArea;
  pet.setPosition(area.x + 50, area.y + 80);
  await run(`window.trace = [];
    const original = animator.onPresent;
    animator.onPresent = (source, player) => {
      original(source, player);
      const width = player.image instanceof HTMLCanvasElement ? player.image.width : player.image.naturalWidth;
      if (sprite.firstElementChild !== player.image || !width) throw Error('empty gesture frame');
      if (trace.at(-1)?.source !== source) trace.push({source, name:player.currentName, facing:stage.dataset.facing});
    }; void 0`);
  diagnostic = () => run('({busy,sleeping,airborne,playingWithToy,name:animator.currentName,source:animator.presentedSource, tail:trace.slice(-4)})');
  const point = () => run(`(() => {
    const r = pet.getBoundingClientRect();
    for (let y = 0.62; y < .93; y += .025) for (let x = .35; x <= .65; x += .025) {
      const p = {x:Math.round(r.x + x*r.width), y:Math.round(r.y + y*r.height)};
      if (hitTest.spriteContains(p)) return p;
    }
    throw Error('no visible fur to click');
  })()`);
  const input = (type, position) => {
    const b = pet.getBounds();
    pet.webContents.sendInputEvent({ type, ...position, globalX: b.x + position.x, globalY: b.y + position.y,
      button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
  };
  const click = async () => {
    const p = await point();
    input('mouseDown', p);
    await until(() => run('Boolean(pointerDrag)'), 'pointer down');
    input('mouseUp', p);
    await until(() => run('!pointerDrag'), 'pointer up');
  };
  const seen = part => until(() => run('trace.some(f => f.source.includes(' + JSON.stringify(part) + '))'), part);
  const idle = () => until(() => run('!busy && animator.currentName === "idle" && animator.presentedSource.includes("/sit/")'), 'seated rest');
  const box = await run('sprite.getBoundingClientRect().toJSON()');
  const snap = async (facing = 'right') => {
    const image = (await pet.webContents.capturePage()).resize({width: pet.getContentBounds().width});
    const band = (top, bottom, left = .18, width = .64) => image.crop({
      x: Math.round(box.x + box.width * left), y: Math.round(box.y + box.height * top),
      width: Math.round(box.width * width), height: Math.round(box.height * (bottom - top)) }).toBitmap();
    const centerOfFur = (top, bottom, left, width, axis) => {
      const rgba = band(top, bottom, left, width);
      const columns = Math.round(box.width * width);
      let sum = 0, count = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] < 180) continue;
        const pixel = i / 4;
        sum += axis === 'x' ? pixel % columns : Math.floor(pixel / columns);
        count++;
      }
      assert.ok(count, 'region contains visible fur');
      return sum / count;
    };
    const muzzle = band(.416, .535, facing === 'left' ? .405 : .415, .18);
    let pinkPixels = 0;
    for (let i = 0; i < muzzle.length; i += 4) {
      const blue = muzzle[i], green = muzzle[i + 1], red = muzzle[i + 2];
      if (muzzle[i + 3] > 220 && red > green + 24 && blue > green - 3 && red > blue + 15) pinkPixels++;
    }
    return {
      pinkPixels,
      face: band(.33, .51, .36, .29), body: band(.58, .92), belly: band(.63, .78, .41, .18),
      paws: band(.86, .90, facing === 'left' ? .365 : .44, .195),
      crownX: centerOfFur(.34, .425, .31, .4, 'x'),
      tailY: centerOfFur(.74, .89, facing === 'left' ? .66 : .25, .09, 'y'),
    };
  };
  await run(`window.pickNormally = randomChoice;
    randomChoice = items => items.find(item => item?.type === 'welcome' || item === '나 보러 왔어?') ?? pickNormally(items); void 0`);
  for (const [facing, position] of [['right', 6], ['left', 17]]) {
    await idle();
    await run(`noteCursorLeft(); setDirection("${facing}"); trace.length = 0;
      animator.rest.position = animator.rest.target = ${position}; animator.rest.elapsed = 0`);
    const seat = 'retriever-art://ribbontriever/sit/' + position;
    await until(() => run(`animator.presentedSource === '${seat}'`), 'starting seat');
    await run('animator.stop()');
    const before = await snap(facing);
    const bounds = pet.getBounds();
    pet.webContents.send('pet:cursorNear');
    const peak = position === 6 ? 19 : 0;
    await until(() => run(`animator.presentedSource.endsWith('/sit/${peak}?body=${position}')`), 'head reaches the listening pose');
    assert.equal(await run('bubble.textContent'), '나 보러 왔어?');
    const during = await snap(facing);
    assert.ok(before.body.equals(during.body), 'chest, paws and tail stay in place');
    assert.ok(!before.face.equals(during.face), 'the photographed face moves');
    assert.deepEqual(pet.getBounds(), bounds);
    await idle();
    assert.equal(await run('animator.presentedSource'), seat, 'returns to the exact starting seat');
    assert.equal(await run('stage.dataset.facing'), facing);
  }
  await run('randomChoice = pickNormally; void 0');
  console.log('PASS cursor greeting moves the head and keeps the seated body fixed in both directions');
  for (const [region, facing, height, hand, early] of [
    ['head', 'left', .47, 1, false], ['belly', 'right', .73, 1, false],
    ['head', 'left', .47, -1, true], ['belly', 'left', .73, -1, true],
  ]) {
    await idle();
    await run(`setDirection('${facing}'); animator.play('idle', {restart:true,skipTransition:true}); trace.length = 0`);
    const seat = await run('animator.manifest.restSource');
    await until(() => run(`animator.presentedSource === '${seat}'`), 'canonical seat');
    await run('animator.stop(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const position = {x: Math.round(box.x + box.width * .5), y: Math.round(box.y + box.height * height)};
    assert.ok(await run('hitTest.spriteContains(' + JSON.stringify(position) + ')'), 'pointer starts on visible fur');
    const before = await snap(facing);
    const bounds = pet.getBounds();
    input('mouseDown', position);
    await until(() => run('Boolean(pointerDrag)'), 'start petting');
    for (const dx of [16, -16, 16]) {
      input('mouseMove', {...position, x: position.x + hand * dx});
      await delay(30);
    }
    const motion = region === 'head' ? 'strokeHead' : 'strokeBelly';
    await until(() => run(`animator.currentName === '${motion}'`), 'regional petting reaction');
    const heart = await run(`(() => {
      const h = document.querySelector('#petEffects > .stroke-heart:last-child');
      return h && { x: h.offsetLeft, y: h.offsetTop, animation: getComputedStyle(h).animationName };
    })()`);
    assert.ok(heart && Math.abs(heart.x - (position.x + hand * 16)) <= 10 && Math.abs(heart.y - position.y) <= 8,
      region + ' heart starts at the hand on ' + facing + ': ' + JSON.stringify(heart));
    const reducedMotion = await run('matchMedia("(prefers-reduced-motion: reduce)").matches');
    assert.equal(heart.animation, reducedMotion ? 'none' : 'strokeHeart');
    const toRight = facing === 'left' ? hand < 0 : hand > 0;
    const part = region === 'belly' ? 'belly' : toRight ? 'head-right' : 'head-left';
    const source = n => '/motion/' + part + '-' + n + '.png';
    await seen(source(early ? 2 : 4));
    if (!early) {
      const during = await snap(facing);
      assert.ok(before.paws.equals(during.paws), 'the seated paws stay registered');
      assert.ok(during.pinkPixels > 2 * before.pinkPixels, 'the rendered mouth opens into a smile');
      if (region === 'head') {
        assert.ok(!before.face.equals(during.face), 'the head moves');
        assert.ok(before.belly.equals(during.belly), 'chest stays still');
        assert.equal(before.tailY, during.tailY);
        const [startedAt, lastRubAt] = await run('[animator.startedAt, lastStrokeAt]');
        await until(() => run('performance.now() - lastStrokeAt > 905'), 'next pass of the same rub');
        for (const dx of [-16, 16, -16]) {
          input('mouseMove', {...position, x: position.x + hand * dx});
          await delay(20);
        }
        assert.ok(await run('lastStrokeAt') > lastRubAt, 'the next pass registered while the button was held');
        assert.equal(await run('animator.startedAt'), startedAt, 'changing hand direction continues the same tilt');
        await seen('/motion/head-' + (toRight ? 'left' : 'right') + '-3.png');
      } else {
        assert.ok(!before.belly.equals(during.belly), 'the chest moves');
        assert.ok(before.tailY - during.tailY > 5, 'the first tail wag visibly lifts');
        await seen(source(8));
        await seen(source(10));
      }
    }
    input('mouseUp', {...position, x: position.x + hand * 16});
    assert.equal(await run('bubble.textContent'), region === 'head' ? '머리 쓰다듬어주니까 좋아!' : '간지러워! 헤헤!');
    await idle();
    const shown = await run('trace');
    assert.ok(shown.some(f => f.source === seat && f.name === motion), 'the last reaction photograph is the original seat');
    const gestureSource = region === 'head' ? /\/motion\/(head-(left|right)|smile)-/ : /\/motion\/belly-/;
    assert.ok(shown.every(f => (f.source.includes('/sit/') || gestureSource.test(f.source)) && f.facing === facing));
    if (early) assert.ok(!shown.some(f => f.source.endsWith(source(4))), 'early release skips the rest of the outward stroke');
    assert.deepEqual(pet.getBounds(), bounds);
    await until(() => run('performance.now() - lastStrokeAt > 900'), 'petting cooldown');
  }
  console.log('PASS seated head and belly photographs, second wag, both hand directions, early release and exact resting seat');
  for (const facing of ['left', 'right']) {
    await run('trace.length = 0');
    pet.webContents.send('pet:wanderStarted', { direction: facing, gait: {
      startedAt: Date.now(), frames: [{ at: 0, clip: 'walk', index: 20 }], durationMs: 60000,
    } });
    await seen('/walk/20');
    await click();
    await seen('/greet/36');
    await idle();
    const events = await run('trace');
    const first = part => events.findIndex(e => e.source.includes(part));
    assert.ok(first('/sitDown/') >= 0 && first('/sitDown/') < first('/greet/'), 'finishes sitting before lifting a paw');
    const paw = events.filter(e => e.source.includes('/greet/')).map(e => Number(e.source.split('/').at(-1)));
    assert.ok(paw[0] <= 16 && Math.max(...paw) === 36 && paw.at(-1) <= 16, 'raises and lowers the same front paw');
    assert.ok(events.filter(e => e.name === 'pawHello').every(e => e.facing === facing));
  }
  console.log('PASS cold walk, sit, single-click paw raise and return in both directions');

  await run('trace.length = 0; enterSleep()');
  await until(() => run('sleeping && animator.currentName === "sleep" && animator.presentedSource.includes("/lieDown/")'), 'lying asleep');
  for (const facing of ['left', 'right']) {
    const effect = await run(`(() => {
      setDirection('${facing}'); layout.update();
      const z = document.querySelector('.sleep-effect'), r = sprite.getBoundingClientRect();
      return { visible: getComputedStyle(z).display !== 'none', x: (z.offsetLeft-r.x)/r.width,
        y: (z.offsetTop-r.y)/r.height, delays: [...z.children].map(s => getComputedStyle(s).animationDelay),
        through: getComputedStyle(z).pointerEvents };
    })()`);
    const x = facing === 'left' ? 1 - effect.x : effect.x;
    assert.ok(effect.visible && x > .65 && x < .79 && effect.y > .68 && effect.y < .83, JSON.stringify(effect));
    assert.equal(new Set(effect.delays).size, 3);
    assert.equal(effect.through, 'none');
  }
  await click();
  assert.equal(await run('getComputedStyle(document.querySelector(".sleep-effect")).display'), 'none', 'Zzz clears on wake');
  await seen('/greet/30');
  const waking = await run('trace.filter(f => f.name === "pawHello" || f.name === "wake").map(f => f.source)');
  assert.ok(waking.some(s => s.includes('/lieDown/')), 'wakes from the sleeping image before greeting');
  await run('trace.length = 0');
  const p = await point();
  input('mouseDown', p);
  await until(() => run('pointerDrag?.longPressed'), 'interrupt the greeting by holding');
  await seen('/held-4.png');
  input('mouseUp', p);
  await idle();
  const lift = await run('trace.map(f => f.source)');
  for (const part of ['/held-1.png', '/held-4.png', '/descent-5.png', '/descent-15.png', '/sit/']) assert.ok(lift.some(s => s.includes(part)), part);
  console.log('PASS sleeping click and greeting interrupted by lift, contact and seating');

  await run('trace.length = 0');
  await click();
  await click();
  await seen('/greet/50');
  await idle();
  assert.equal(await run('trace.some(f => f.name === "pawHello")'), false, 'double click triggers just the longer greeting');

  await run('trace.length = 0; playOneShotMotion("retrieveCopy", {force:true})');
  await until(() => run('sprite.classList.contains("holding-paper") && animator.manifest.muzzle[animator.presentedSource]'), 'file touches jaw');
  await idle();
  assert.ok(await run('trace.some(f => f.source.includes("/fetch-grip-rise-"))'), 'paper follows lifting muzzle');
  assert.deepEqual(errors, []);
  console.log('PASS double-click distinction, file pickup and visible-frame ownership');
  app.quit();
}).catch(error => { console.error(error, errors); app.exit(1); });
