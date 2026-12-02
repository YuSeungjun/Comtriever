// Exercise repeated fetch through the real pet/settings/toy renderers and IPC.
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const model = require('../src/companion-model');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-fetch-'));
app.setPath('userData', directory);
fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({
  profileVersion: 1, adopted: true, petName: '픽셀', appearance: process.env.COMTRIEVER_TEST_SKIN || 'pixel',
  petSize: process.env.COMTRIEVER_TEST_SIZE || 'medium',
  wanderEnabled: false, windowWalking: false, launchAtLogin: false,
  progress: { fullness: 18, fedAt: Date.now() },
}));
process.env.COMTRIEVER_TEST_MODE = '1';
// Observe the production controller without adding test IPC to the app.
const controllerModule = require('../src/companion-controller');
const OriginalController = controllerModule.CompanionController;
let controller;
let observeCatch;
const catches = [];
const grips = [];
controllerModule.CompanionController = class extends OriginalController {
  constructor(host) { super(host); controller = this; }
  catchBall(session) {
    const position = this.host.pet().getBounds();
    super.catchBall(session);
    catches.push({ session, catchId: session.catchId, round: session.rounds, position });
    observeCatch?.(session);
    observeCatch = null;
  }
  setBallMuzzle(catchId, point, sender) {
    const previous = this.play?.muzzle;
    super.setBallMuzzle(catchId, point, sender);
    if (this.play?.muzzle && this.play.muzzle !== previous) {
      grips.push({ catchId, point, body: { ...this.play.body }, viewport: this.host.pet().getContentBounds(),
        toy: this.play.window.getContentBounds() });
    }
  }
};
let clockOffset = 0;
const realNow = Date.now;
Date.now = () => realNow() + clockOffset;
require('../src/main');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeout = 15000) {
  const end = realNow() + timeout;
  while (realNow() < end) { if (await fn()) return; await delay(30); }
  throw new Error(`Timed out: ${label}`);
}
const errors = [];
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_e, level, message, line, source) => { if (level === 3) errors.push(`${source}:${line} ${message}`); });
});

app.whenReady().then(async () => {
  try {
    let pet, settings;
    await until(() => {
      pet = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/pet.html'));
      settings = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/settings.html'));
      return pet && settings;
    }, 'windows created');
    const run = (source) => pet.webContents.executeJavaScript(source);
    const ui = (source) => settings.webContents.executeJavaScript(source);
    await until(() => run('typeof animator !== "undefined" && animator?.images.every(i => i.complete) && !busy').catch(() => false), 'pet ready');
    await until(() => ui('typeof latestState !== "undefined" && Boolean(latestState)').catch(() => false), 'settings ready');
    settings.hide();
    pet.setIgnoreMouseEvents(true);
    const area = screen.getPrimaryDisplay().workArea;
    pet.setPosition(area.x + 120, area.y + area.height - pet.getBounds().height);
    const origin = pet.getBounds();
    await run('window.playEvents=[]; window.comtriever.onPlay(p => window.playEvents.push(p)); void 0');
    const state = () => controller.host.state();
    const sunny = process.env.COMTRIEVER_TEST_SKIN === 'ribbontriever';
    assert.equal(controller.host.appearance(), sunny ? 'ribbontriever' : 'pixel');
    const buttonsLocked = async () => {
      await until(() => run('document.querySelector("#snackButton").disabled && document.querySelector("#ballButton").disabled && !document.querySelector("#stopPlayButton").disabled'), 'pet controls locked');
      await until(() => ui('document.querySelector("#giveSnackButton").disabled && document.querySelector("#playBallButton").disabled && !document.querySelector("#stopCompanionButton").disabled'), 'settings controls locked');
    };
    const waitForCatch = async (round) => {
      await until(() => controller.play?.stage === 'waiting' && controller.play.rounds === round, `catch ${round} waits in place`);
      await until(() => run('playingWithToy && animator.currentName === (companionState.appearance === "ribbontriever" ? "holdBall" : "idle")'), 'dog waits with ball');
      const caught = catches.at(-1);
      assert.equal(caught.session, controller.play);
      assert.equal(caught.round, round);
      assert.equal(await run("window.playEvents.filter(p => p.phase === 'waiting').at(-1).catchId"), caught.catchId);
      assert.equal(new Set(catches.map(catchInfo => catchInfo.catchId)).size, catches.length, 'each catch has its own grip');
      if (sunny) {
        const samples = () => grips.filter(sample => sample.catchId === caught.catchId);
        await until(() => run('animator.carrying && animator.presentedSource === animator.manifest.restSource'), 'holds the ball seated');
        const waiting = await run("window.playEvents.filter(p => p.phase === 'waiting').at(-1)");
        assert.ok(samples().length >= 2, 'ball tracks the jaw as the haunches lower');
        assert.ok(samples()[0].point.x > 0.5 === (waiting.direction === 'right'), 'first sitting frame follows the chase direction');
        for (const { point, body, viewport, toy } of samples()) {
          assert.ok(Math.abs(toy.x + toy.width / 2 - (body.x + 32)) <= 1 && Math.abs(toy.y + toy.height / 2 - (body.y + 32)) <= 1,
            'native ball follows the seated jaw even near the display edge');
          assert.ok(Math.abs(body.x + 32 - (viewport.x + viewport.width * point.x)) < 0.001);
          assert.ok(Math.abs(body.y + 32 - (viewport.y + viewport.height * point.y)) < 0.001);
        }
        const { muzzle, catchId } = controller.play;
        controller.setBallMuzzle(catchId - 1, { x: 0.2, y: 0.3 }, pet.webContents);
        controller.setBallMuzzle(catchId, { x: 0.2, y: -1 }, pet.webContents);
        controller.setBallMuzzle(catchId, { x: 0.2, y: 0.3 }, settings.webContents);
        assert.equal(controller.play.muzzle, muzzle, 'ignores stale, out-of-bounds and non-pet reports');
      }
      assert.deepEqual(pet.getBounds(), caught.position, 'dog stays exactly where it picked up the ball');
      await buttonsLocked();
    };
    const checkLossGauge = async (round) => {
      await until(() => run(`window.playEvents.filter(p => p.kind === 'ball' && p.fullnessChange).length === ${round} && !fullnessGauge.hidden`), 'one gauge event per catch');
      const change = await run("window.playEvents.filter(p => p.kind === 'ball' && p.fullnessChange).at(-1).fullnessChange");
      assert.ok(Math.abs(change.to - Math.max(0, change.from - 5)) < 1e-9);
      assert.equal(await run('fullnessGauge.dataset.direction'), 'loss');
      const position = pet.getBounds();
      await until(() => run(`(() => { const value = new DOMMatrix(getComputedStyle(fullnessFill).transform).d; return value < ${change.from / 100} && value > ${change.to / 100}; })()`), 'gauge visibly moves downward', 1200);
      const liveGauge = () => run(`(() => {
        const win = fullnessGauge.ownerDocument.defaultView;
        const r = fullnessGauge.getBoundingClientRect();
        return { x: win.screenX + r.left, y: win.screenY + r.top, width: r.width, height: r.height };
      })()`);
      const gaugeWindow = sunny ? BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank') : pet;
      assert.ok(gaugeWindow?.isVisible(), 'native gauge is on screen');
      const badge = await liveGauge();
      const speechBottom = await run('window.screenY + bubble.getBoundingClientRect().bottom');
      assert.ok(badge.y > speechBottom + 7, 'gauge stays below speech ' + JSON.stringify({ badge, speechBottom, position, round }));
      if (sunny) {
        assert.equal(await run('fullnessGauge.ownerDocument.defaultView === fullnessPopup && !fullnessPopup.closed'), true);
        assert.equal(await run('fullnessPopup.getComputedStyle(fullnessGauge).pointerEvents'), 'none');
        assert.equal(badge.width, 42);
        if (round === 1) {
          const x = area.x + Math.round((area.width - position.width) / 2);
          const y = area.y + Math.round((area.height - position.height) / 2);
          pet.setPosition(x, y);
          await delay(100);
          const centered = await liveGauge();
          pet.setPosition(x + 32, y - 24);
          await until(async () => {
            const moved = await liveGauge();
            return moved.x === centered.x + 32 && moved.y === centered.y - 24;
          }, 'Sunny meter follows the pet on both axes', 750);
          const beforeTurn = await liveGauge();
          const facing = await run('stage.dataset.facing');
          await run(`setDirection("${facing === 'left' ? 'right' : 'left'}")`);
          await delay(150);
          assert.deepEqual(await liveGauge(), beforeTurn, 'turning in place keeps the meter steady');
          await run(`setDirection("${facing}")`);

          const left = centered.x + centered.width / 2 - x < position.width / 2;
          const edgeX = left ? area.x - 20 : area.x + area.width - centered.width + 20;
          pet.setPosition(Math.round(x + edgeX - centered.x), y);
          await until(async () => {
            const edge = await liveGauge();
            const inset = left ? edge.x - area.x : area.x + area.width - edge.x - edge.width;
            return inset >= 0 && inset <= 6;
          }, 'entire meter fits at the display edge', 750);
          pet.setPosition(position.x, position.y);
          await until(async () => {
            const restored = await liveGauge();
            return restored.x === badge.x && restored.y === badge.y;
          }, 'meter returns to its original offset after edge clamping', 750);
        }
      } else {
        assert.equal(await run('hitTest.hit({x:fullnessGauge.offsetLeft,y:fullnessGauge.offsetTop + 8})'), false, 'gauge passes clicks through');
      }
      await delay(250);
      fs.writeFileSync(path.join(directory, `energy-${round}.png`), (await gaugeWindow.webContents.capturePage()).toPNG());
      await until(() => run(`Math.abs(new DOMMatrix(getComputedStyle(fullnessFill).transform).d - ${change.to / 100}) < 0.000001`), 'gauge reaches remaining fullness');
      assert.equal(await run('fullnessValue.textContent'), `${Math.round(change.to)}%`);
      assert.deepEqual(pet.getBounds(), position, 'waiting dog does not drift back while the gauge animates');
    };
    const beforeFirst = structuredClone(state().progress);
    await ui('document.querySelector("#playBallButton").click()');
    await buttonsLocked();
    await waitForCatch(1);
    assert.ok(Math.abs(pet.getBounds().x - origin.x) > 60, 'first catch is away from the starting place');
    const session = controller.play;
    const toy = session.window;
    const toyRun = (source) => toy.webContents.executeJavaScript(source);
    await until(() => toyRun('toy.dataset.stage === "waiting" && carried && canPickUp'), 'caught ball is pickable');
    assert.equal(toy.getBounds().width, 128, 'native surface avoids the macOS small transparent window bug');
    assert.ok(Math.abs(state().progress.fullness - Math.max(0, model.fullness(beforeFirst, state().progress.fedAt) - 5)) < 1e-9);
    const firstReward = state().progress.xp;
    await checkLossGauge(1);
    await run('petTools.classList.add("pinned")');
    await delay(150);
    fs.writeFileSync(path.join(directory, 'waiting-pet.png'), (await pet.webContents.capturePage()).toPNG());
    fs.writeFileSync(path.join(directory, 'waiting-ball.png'), (await toy.webContents.capturePage()).toPNG());
    const waitingPosition = pet.getBounds();
    clockOffset += 61000;
    await delay(250);
    assert.equal(controller.play, session, 'waiting does not expire after one minute');
    assert.deepEqual(pet.getBounds(), waitingPosition, 'waiting dog stays still');
    assert.equal(session.rounds, 1, 'waiting does not consume another round');
    for (const kind of ['ball', 'snack']) {
      assert.equal((await ui(`window.comtriever.startPlay(${JSON.stringify(kind)})`)).ok, false);
      assert.equal(controller.play, session, 'another play request cannot replace the current ball');
    }
    console.log('PASS first fetch, stationary waiting beyond one minute, pickable ball and locked controls');

    const input = (type, x = 64, y = 64) => {
      const b = toy.getBounds();
      toy.webContents.sendInputEvent({ type, x, y, globalX: b.x + x, globalY: b.y + y,
        button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
    };
    for (const round of [2, 3, 4]) {
      const before = structuredClone(state().progress);
      input('mouseDown');
      await until(() => controller.play?.stage === 'aim' && session.dragging && toyRun('held !== null'), 'pick up held ball');
      controller.setBallMuzzle(session.catchId, { x: 0.2, y: 0.3 }, pet.webContents);
      assert.equal(session.muzzle, null, 'picking up the ball immediately detaches it from the dog');
      const stationary = pet.getBounds();
      await delay(100);
      assert.deepEqual(pet.getBounds(), stationary, 'dog waits while user holds the ball');
      assert.equal(state().progress.fullness, before.fullness, 'holding the ball does not charge energy');
      await buttonsLocked();
      if (round === 3) {
        const lastPosition = toy.getBounds();
        await toyRun('toy.dispatchEvent(new PointerEvent("pointercancel", {pointerId:held,screenX:0,screenY:0,bubbles:true}))');
        input('mouseUp');
        assert.ok(Math.abs(toy.getBounds().x - lastPosition.x) < 2, 'cancel keeps the last ball position');
      } else {
        const toward = round === 2 ? 48 : 80;
        for (let i = 0; i < 5; i++) { input('mouseMove', toward, 54); await delay(25); }
        input('mouseUp', toward, 54);
      }
      if (round < 4) {
        await waitForCatch(round);
        assert.equal(controller.play.window.id, toy.id, 'same ball survives repeated throws');
      } else await until(() => !controller.play && toy.isDestroyed(), 'hunger ends fourth fetch');
      await checkLossGauge(round);
      assert.ok(Math.abs(state().progress.fullness - Math.max(0, model.fullness(before, state().progress.fedAt) - 5)) < 1e-9,
        'one five-point cost per completed fetch, preserving elapsed hunger');
      if (round === 2) assert.ok(state().progress.xp > firstReward, 'new reward after cooldown');
      if (round === 3) assert.equal(state().progress.xp, model.normalizeProgress(before).xp, 'energy still spent during reward cooldown');
    }
    await until(() => run('!playingWithToy && !document.querySelector("#snackButton").disabled && document.querySelector("#ballButton").disabled && document.querySelector("#stopPlayButton").disabled'), 'hungry pet controls');
    await until(() => ui('!document.querySelector("#giveSnackButton").disabled && document.querySelector("#playBallButton").disabled && document.querySelector("#stopCompanionButton").disabled'), 'hungry settings controls');
    const phases = await run('window.playEvents.map(p => p.phase)');
    for (const phase of ['start', 'waiting', 'aim', 'thrown', 'hungry']) assert.ok(phases.includes(phase));
    assert.ok(await run('window.playEvents.find(p => p.phase === "hungry").message.includes("배고파")'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'state.json'), 'utf8')).progress.fullness, 0);
    assert.equal((await ui('window.comtriever.startPlay("ball")')).ok, false);
    console.log('PASS waiting at each catch, repeated throws, downward gauge every round through zero, cancel recovery, five-point costs and automatic stop');

    await until(() => run('!busy'), 'hunger reaction ends');
    assert.equal((await ui('window.comtriever.startPlay("snack")')).ok, true);
    await until(() => !controller.play && model.fullness(state().progress) > 20, 'snack restores energy');
    await until(() => ui('!document.querySelector("#playBallButton").disabled'), 'ball available after snack');
    await until(() => run("!fullnessGauge.hidden && fullnessGauge.dataset.direction === 'gain'"), 'snack shows the gain gauge');
    await until(() => run("fullnessValue.textContent === Math.round(window.playEvents.findLast(p => p.kind === 'snack' && p.fullnessChange).fullnessChange.to) + '%'"), 'snack gauge reaches restored fullness');
    await until(() => run('fullnessGauge.hidden && !fullnessPopup'), 'snack gauge fades and closes', 4500);
    const pickup = sunny ? new Promise(resolve => { observeCatch = resolve; }) : null;
    assert.equal((await ui('window.comtriever.startPlay("ball")')).ok, true);
    if (pickup) {
      const caught = await pickup;
      assert.equal(caught.muzzle, null, 'the new ball is still at its catch position');
      const throwAgain = type => caught.window.webContents.sendInputEvent({ type, x: 64, y: 64, button: 'left', clickCount: 1 });
      throwAgain('mouseDown');
      await until(() => caught.stage === 'aim', 'the native ball accepts input during pickup');
      const before = { ...caught.body };
      controller.setBallMuzzle(caught.catchId, { x: 0.9, y: 0.2 }, pet.webContents);
      assert.deepEqual(caught.body, before, 'a delayed grip never pulls the ball away from the pointer');
      const edge = { screenX: area.x + caught.dragging.x, screenY: area.y + area.height - 64 + caught.dragging.y };
      const ballInput = phase => caught.window.webContents.executeJavaScript(`window.comtriever.toyPointer(${JSON.stringify(phase)}, ${JSON.stringify(edge)})`);
      await ballInput('move');
      await delay(160);
      await ballInput('end');
      throwAgain('mouseUp');
    }
    await waitForCatch(sunny ? 2 : 1);
    if (sunny) {
      const b = pet.getBounds();
      assert.ok(b.x < area.x, 'native photo window can bring its muzzle to the left edge');
      assert.ok(b.x + 30 + 108 / 840 * controller.host.petSize() >= area.x - 1, 'only its transparent walking margin overhangs');
    }
    await ui('document.querySelector("#stopCompanionButton").click()');
    await until(() => !controller.busy && !BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith('/toy.html')), 'stop removes waiting ball');
    await until(() => run('!playingWithToy && !busy'), 'stop restores pet');
    if (sunny) {
      const b = pet.getBounds();
      const pointer = { screenX: b.x + b.width / 2, screenY: b.y + b.height / 2 };
      await run(`window.comtriever.startPetDrag(${JSON.stringify(pointer)})`);
      await run(`window.comtriever.movePetDrag(${JSON.stringify({ ...pointer, screenX: pointer.screenX + area.width / 4 })})`);
      await run('window.comtriever.endPetDrag({cancelled:true})');
      await until(() => pet.getBounds().x >= area.x && !controller.busy && run('!airborne && !busy'), 'edge dog can be dragged back onto the desktop');
    }
    assert.equal((await ui('window.comtriever.startPlay("ball")')).ok, true);
    await waitForCatch(1);
    clockOffset += 20 * 60000;
    await until(() => !controller.play && !controller.busy, 'natural hunger also stops a waiting session');
    await until(() => run('!playingWithToy && !busy'), 'natural hunger reaction ends');
    assert.deepEqual(errors, []);
    console.log(`PASS feeding permits replay, Stop cleans up and natural hunger ends waiting; artifacts: ${directory}`);
    app.exit(0);
  } catch (error) {
    console.error(error, 'Session:', controller?.play?.stage, 'Progress:', controller?.host.state().progress);
    console.error('Renderer errors:', errors, 'Test data:', directory);
    for (const w of BrowserWindow.getAllWindows()) {
      try { fs.writeFileSync(path.join(directory, `failure-${w.id}.png`), (await w.webContents.capturePage()).toPNG()); } catch {}
    }
    app.exit(1);
  }
});
