const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const input = require('../src/typing-avoidance');
const ledges = require('../src/window-perch');
let monitor, perch;
input.InteractionMonitor = class extends input.InteractionMonitor {
  constructor(...args) { super(...args); monitor = this; }
};
ledges.WindowPerch = class extends ledges.WindowPerch {
  constructor(...args) { super(...args); perch = this; }
};
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-input-layout-'));
app.setPath('userData', directory);
fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({ profileVersion: 1, adopted: true, petName: '테스트',
  appearance: 'pixel', windowWalking: false, launchAtLogin: false, wanderEnabled: false }));
process.env.COMTRIEVER_TEST_MODE = '1';
require('../src/main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(35);
  }
  throw Error(label);
}

app.whenReady().then(async () => {
  const find = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/' + name + '.html'));
  await until(() => find('settings') && find('pet'), 'windows');
  const pet = find('pet'), settings = find('settings');
  pet.webContents.setBackgroundThrottling(false);
  const run = code => pet.webContents.executeJavaScript(code);
  const ui = code => settings.webContents.executeJavaScript(code);
  settings.hide();
  const area = screen.getPrimaryDisplay().workArea;
  screen.getCursorScreenPoint = () => ({ x: -10000, y: -10000 });
  const sample = target => monitor.sample({ trusted: true, fileDrag: false, target });
  const body = async () => {
    const b = await run('layout.body'), origin = pet.getContentBounds();
    return { x: origin.x + b.left, y: origin.y + b.top, width: b.right - b.left, height: b.bottom - b.top };
  };
  const inside = async () => {
    const b = await body();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, width: 1, height: 17 };
  };
  const visible = await ui('window.comtriever.getState()');
  const skins = visible.sunnyAvailable ? ['pixel', 'ribbontriever'] : ['pixel'];
  for (const skin of skins) {
    await ui('window.comtriever.saveProfile({name:"테스트", appearance:' + JSON.stringify(skin) + '})');
    await until(() => run('sprite.dataset.skin === ' + JSON.stringify(skin) + ' && !!layout.body && !busy'), 'loaded ' + skin);
    for (const size of ['small', 'medium', 'large']) {
      await ui('window.comtriever.setPetSize(' + JSON.stringify(size) + ')');
      await until(() => run('companionState.petSize === ' + JSON.stringify(size)), 'resized');
      const b = pet.getBounds();
      pet.setPosition(area.x + Math.round((area.width - b.width) / 2), area.y + area.height - b.height);
      await run('playIdle(); clearIdleTimers(); setDirection("right")');
      await delay(240);
      if (skin === 'ribbontriever') {
        const poseMetrics = await run(`(async () => {
          animator.stop();
          const rows = [];
          for (const source of [animator.manifest.restSource, animator.manifest.standingSource, animator.manifest.animations.sleep.frames[0]]) {
            const image = animator.loadImage(source);
            await animator.decoding.get(image);
            animator.present(image);
            for (const face of ['left', 'right']) {
              setDirection(face); layout.pose = null;
              showBubble('같이 쉴까?'); layout.update();
              const buttons = [...petTools.children].map(button => button.getBoundingClientRect());
              rows.push({
                speechError: Math.abs(layout.head.y - bubble.offsetTop - bubble.offsetHeight - 9 - 8),
                clearance: buttons[0].top - layout.body.bottom,
                sameRow: buttons.every((b, i) => b.top === buttons[0].top && (!i || buttons[i - 1].right <= b.left)),
              });
            }
          }
          animator.present(animator.loadImage(animator.manifest.restSource));
          return rows;
        })()`);
        assert.ok(poseMetrics.every(pose => pose.speechError <= 2), 'seated, walking and lying speech anchor');
        assert.ok(poseMetrics.every(pose => pose.sameRow && pose.clearance >= 2), size + ' toolbar fits below the paws: ' + JSON.stringify(poseMetrics));
        for (const facing of ['left', 'right']) {
          const metrics = await run(`(() => {
            setDirection("${facing}");
            showBubble("손이 따뜻해서 기분이 좋아. 여기에 조금 더 같이 앉아 있어도 돼?", {variant:"actionResult"});
            layout.update();
            const b = layout.body, f = layout.frame(sprite.firstElementChild), r = sprite.getBoundingClientRect();
            const w = parseInt(stage.style.getPropertyValue('--drop-width')), h = parseInt(stage.style.getPropertyValue('--drop-height'));
            return { w, h, bodyWidth:b.right-b.left, bodyHeight:b.bottom-b.top, gap:r.top + r.height*f.headY - bubble.offsetTop - bubble.offsetHeight - 9,
              inside:layout.accepts({x:b.left-7,y:b.top}), outside:layout.accepts({x:b.left-10,y:b.top}),
              textWidth:bubble.clientWidth, height:bubble.clientHeight };
          })()`);
          assert.ok(Math.abs(metrics.w - metrics.bodyWidth - 16) < 1 && Math.abs(metrics.h - metrics.bodyHeight - 16) < 1);
          assert.ok(metrics.gap >= 6 && metrics.gap <= 10 && metrics.inside && !metrics.outside, JSON.stringify(metrics));
          assert.ok(metrics.height > 38, 'two lines grow upwards');
          if (facing === 'right') console.log(size, 'drop', metrics.w, metrics.h, 'speech gap', metrics.gap.toFixed(1));
        }
      }
      await run('playIdle(); clearIdleTimers()');
      await delay(160);
      const start = pet.getBounds().x, target = await inside();
      monitor.sample({ trusted: false, fileDrag: false });
      assert.equal(await ui('window.comtriever.getState().then(s => s.typingPermission)'), false);
      sample({ ...target, x: area.x - 1000 });
      await delay(160);
      assert.equal(pet.getBounds().x, start, 'distant caret');
      if (size === 'medium') {
        // A single keystroke during a short reaction must survive until the dog is free.
        await run('window.comtriever.setActivity("busy")');
        await delay(60);
        sample(target);
        await delay(200);
        assert.equal(pet.getBounds().x, start, 'short reaction finishes before dodging');
        await run('window.comtriever.setActivity("idle")');
        await delay(60);
        monitor.sample({ trusted: true, fileDrag: false });
      } else sample(target);
      await until(() => Math.abs(pet.getBounds().x - start) > 4, skin + '/' + size + ' dodge with wander disabled');
      await until(() => run('!busy && animator.currentName === "idle"'), 'settled after dodge');
      assert.equal(input.overlapsTyping(await body(), target), false, 'arrival clears caret');
      const arrived = pet.getBounds().x;
      sample(target);
      await delay(350);
      assert.equal(pet.getBounds().x, arrived, 'stays at new position');
    }
    if (skin === 'ribbontriever') {
      const origin = pet.getBounds();
      await run(`(async () => {
        animator.stop();
        const image = animator.loadImage(animator.manifest.animations.jump.frames.at(-2));
        await animator.decoding.get(image); animator.present(image);
      })()`);
      for (const side of ['left', 'right']) {
        const overscan = Math.round(origin.width * .14);
        pet.setPosition(side === 'left' ? area.x - overscan : area.x + area.width - origin.width + overscan, area.y);
        await delay(100);
        const fit = await run(`(() => {
          setDirection("${side}"); layout.pose = null;
          showBubble("파일을 잘 가져왔어. 오늘 같이 산책도 하고 공놀이도 해서 정말 기분이 좋아. 잠깐만 여기서 함께 있어 줘.", {variant: "actionResult"});
          layout.update();
          return { left: window.screenX + bubble.offsetLeft, right: window.screenX + bubble.offsetLeft + bubble.offsetWidth,
            top: window.screenY + bubble.offsetTop, side: bubble.dataset.side, headX: layout.head.x,
            coversHead: layout.head.x >= bubble.offsetLeft && layout.head.x < bubble.offsetLeft + bubble.offsetWidth };
        })()`);
        assert.ok(fit.left >= area.x && fit.right <= area.x + area.width && fit.top >= area.y, JSON.stringify(fit));
        assert.ok(fit.side !== 'above' && !fit.coversHead, 'side bubble clears face at ' + side + ' corner ' + JSON.stringify(fit));
      }
      pet.setPosition(origin.x, origin.y);
      await run('playIdle(); clearIdleTimers()');
      await delay(220);
      console.log('PASS long speech at both top corners');
    }
    await ui('window.comtriever.setCompanionOption("typingAvoidance",false)');
    await until(async () => !(await ui('window.comtriever.getState()')).typingAvoidance, 'preference saved');
    const off = pet.getPosition();
    sample(await inside()); await delay(600);
    assert.deepEqual(pet.getPosition(), off);
    await ui('window.comtriever.setCompanionOption("typingAvoidance",true)');
    console.log('PASS', skin, 'typing, all sizes and disabled preference');
  }
  // A narrow ledge cannot accommodate either destination. Exercise the normal landing path.
  const b = pet.getContentBounds(), y = b.y - 125;
  pet.setPosition(b.x, y);
  const { footGeometry } = require('../src/surfaces');
  const state = await ui('window.comtriever.getState()'), foot = footGeometry(b, state.petSizePx, state.appearance);
  perch.attach({ id: 9001, left: b.x + foot.left, right: b.x + foot.right, y: y + foot.y, windowX: b.x, windowY: y });
  sample(await inside());
  await until(() => pet.getBounds().y >= b.y - 1 && !perch.current, 'drop from narrow ledge');
  console.log('PASS narrow ledge to floor');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
