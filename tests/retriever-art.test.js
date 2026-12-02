const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pixelManifest, sunnyManifest } = require('../src/retriever-art');
const { loadSunny, DEVELOPMENT_PACK } = require('../src/sunny-pack');
const packagedFrames = require('../src/assets/frame-geometry.json');

test('every pixel behavior has a Sunny animation and every packaged pose exists', () => {
  const names = ['sit', 'walk', 'trot', 'greet', 'jump', 'rise', 'sitDown', 'lieDown'];
  const pack = { photoHost: 'photo.test', clips: Object.fromEntries(names.map(name => [name, { frames: [[0, 20]] }])) };
  const pixel = pixelManifest(), sunny = sunnyManifest(pack);
  for (const name of Object.keys(pixel.animations)) assert.ok(sunny.animations[name], name);
  for (const route of sunny.routes) {
    for (const src of route.frames) {
      const url = new URL(src);
      if (url.hostname !== pack.photoHost) continue;
      const file = path.join(path.dirname(DEVELOPMENT_PACK), 'poses', url.pathname.slice('/assets/poses/ribbontriever/'.length));
      assert.ok(fs.existsSync(file) && fs.existsSync(file + '.mask'), src);
    }
  }
  for (const manifest of [pixel, sunny]) {
    for (const animation of Object.values(manifest.animations)) {
      assert.ok(animation.fps > 0 && animation.frameCount > 0);
      for (const frame of animation.frames) {
        if (frame.startsWith('retriever-art:')) continue;
        assert.ok(fs.existsSync(path.resolve(__dirname, '../src', frame)), frame);
        assert.ok(packagedFrames[frame]?.geometry, 'packaged contour: ' + frame);
      }
    }
  }
});

test('a missing or damaged optional Sunny pack leaves the pixel catalog usable', t => {
  const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'retriever-pack-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const cache = path.join(directory, 'ribbontriever.pack');
  assert.equal(loadSunny(cache, cache), null);
  fs.writeFileSync(cache, Buffer.from([0, 0, 0, 1]));
  assert.equal(loadSunny(cache, cache), null);
  assert.equal(pixelManifest().skin, 'pixel');
});

test('changing walk speed retains the current footstep and accepts an earlier display timestamp', async () => {
  let now = 0, draw;
  class TestImage {
    complete = true;
    naturalWidth = 10;
    decode() { return Promise.resolve(); }
  }
  const context = vm.createContext({
    document: { querySelector: () => null }, window: { comtriever: { setActivity() {} } },
    Image: TestImage, performance: { now: () => now },
    requestAnimationFrame: fn => { draw = fn; return 1; }, cancelAnimationFrame() {}, clearTimeout, setTimeout,
  });
  const code = fs.readFileSync(path.join(__dirname, '../src/pet-animation.js'), 'utf8');
  const Animator = vm.runInContext(code + '\nPetAnimator', context);
  const element = { style: {}, dataset: {}, replaceChildren(img) { this.firstChild = img; }, classList: { remove() {}, toggle() {} } };
  const animator = new Animator(element, pixelManifest());
  await animator.ready;
  animator.play('walk', { rate: 1 });
  draw(-0.5);
  assert.equal(animator.frame, 0);
  now = 210; draw(now);
  assert.equal(animator.frame, 2);
  animator.play('walk', { rate: 1.25 });
  draw(now);
  assert.equal(animator.frame, 2);
  now = 290; draw(now);
  assert.equal(animator.frame, 3);
});

test('Sunny rests between photographic poses and traverses frames without wrapping', () => {
  const math = Object.create(Math);
  math.random = () => 0.99;
  const code = fs.readFileSync(path.join(__dirname, '../src/pet-animation.js'), 'utf8');
  const Rest = vm.runInNewContext(code + '\nSunnyRest', { Math: math });
  const seat = new Rest('seated', 20, 7);
  const sleep = new Rest('lying', 6, 0);
  let previousSeat = 7;
  for (let tick = 1; tick <= 720; tick++) {
    const frame = seat.advance(1 / 60);
    if (tick <= 180) assert.ok(frame >= 5 && frame <= 9, 'head motion stays near the held posture');
    assert.ok(Math.abs(frame - previousSeat) <= 1, 'no last-to-first jump');
    assert.ok(frame >= 0 && frame < 20);
    previousSeat = frame;
    assert.equal(sleep.advance(1 / 60), 0, 'the sleeping pose holds through the first 12 seconds');
  }
  assert.equal(seat.position, 19);
});

test('Sunny prepares from the displayed height and continues from the last visible contact frame', () => {
  const clips = Object.fromEntries(['sit', 'walk', 'trot', 'greet', 'jump', 'rise', 'sitDown', 'lieDown']
    .map(name => [name, { frames: Array(73).fill([0, 20]) }]));
  const manifest = sunnyManifest({ clips, photoHost: 'photo.test', rest: 7, asleep: 67 });
  const code = fs.readFileSync(path.join(__dirname, '../src/sunny-motion.js'), 'utf8');
  const Motion = vm.runInNewContext(code + '\nSunnyMotion');
  const motion = new Motion(manifest);
  const { land, jump, brace, released, holdBall } = manifest.animations;
  assert.equal(motion.landingFrom(manifest.liftFrames[0], 'land', land).frames[0], land.frames.at(-1));
  assert.equal(motion.landingFrom(released.frames[0], 'land', land).frames[0], land.frames[0]);
  assert.deepEqual([...motion.landingFrom(jump.frames[11], 'land', land).frames], [...jump.frames.slice(0, 12).reverse(), manifest.restSource]);
  assert.equal(motion.landingFrom(brace.frames.at(-1), 'land', land).frames[0], land.frames[0]);
  assert.equal(motion.landingFrom(manifest.restSource, 'land', land).frames[0], manifest.restSource);
  assert.equal(land.frames.at(-1), manifest.animations.idle.frames[manifest.animations.idle.entryFrame]);
  assert.ok(land.frames.slice(0, -1).every(f => f.includes('/descent-') && f.endsWith('.png')));
  assert.ok(land.frames.length >= 6);
  for (const shown of land.frames.slice(1, -1)) {
    assert.deepEqual([...motion.landingFrom(shown, 'brace', brace).frames], [shown]);
    assert.equal(motion.landingFrom(shown, 'land', land).frames[0], shown);
  }
  assert.ok(holdBall.frames.every(f => manifest.muzzle[f] && /\/(sitDown|sit)\//.test(f)));
  assert.equal(holdBall.frames.at(-1), manifest.restSource);
  assert.ok(motion.between(released.frames[0], manifest.restSource).includes(land.frames[4]));
});

test('both head directions and the belly return from the visible exposure to the original seat', () => {
  const clips = Object.fromEntries(['sit', 'walk', 'trot', 'greet', 'jump', 'rise', 'sitDown', 'lieDown']
    .map(name => [name, { frames: Array(73).fill([0, 20]) }]));
  const manifest = sunnyManifest({ clips, photoHost: 'photo.test', rest: 7, asleep: 67 });
  const Motion = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/sunny-motion.js'), 'utf8') + '\nSunnyMotion');
  const motion = new Motion(manifest);
  const { strokeHead, strokeBelly } = manifest.animations;
  for (const action of [strokeHead, strokeHead.left, strokeBelly]) {
    assert.equal(action.frames[0], manifest.restSource);
    assert.equal(action.frames.at(-1), manifest.restSource);
    for (const source of action.frames.slice(1, -1)) {
      const recovered = [...motion.releaseFrames(source, action)];
      assert.equal(recovered[0], source);
      assert.equal(recovered.at(-1), manifest.restSource);
      assert.ok(recovered.every(f => action.frames.includes(f)));
    }
  }
  for (const [action, first, second] of [[strokeHead, 'right', 'left'], [strokeHead.left, 'left', 'right']]) {
    const peak = action.frames.find(f => f.endsWith('head-' + first + '-4.png'));
    const other = action.frames.find(f => f.endsWith('head-' + second + '-3.png'));
    assert.ok(peak && other && action.frames.indexOf(peak) < action.frames.indexOf(other));
    for (const [source, opposite] of [[peak, second], [other, first]]) {
      const recovery = motion.releaseFrames(source, action);
      assert.ok(recovery.some(f => f.endsWith('/smile-2.png')));
      assert.ok(recovery.every(f => !f.includes('head-' + opposite)));
    }
  }
  assert.ok(!motion.releaseFrames(strokeBelly.frames[4], strokeBelly).includes(strokeBelly.frames[8]));
});

test('a chase presents a ready footstep while later and earlier frames are still decoding', async () => {
  const walk = Array.from({ length: 4 }, (_, i) => 'retriever-art://ribbontriever/walk/' + i);
  const waiting = new Map();
  class DeferredImage {
    decode() {
      if (this.src === walk[1] || this.src === walk[3]) return new Promise(resolve => waiting.set(this.src, resolve));
      return Promise.resolve();
    }
  }
  let draw;
  const context = vm.createContext({
    Image: DeferredImage, document: { querySelector: () => null }, window: { comtriever: { setActivity() {} } },
    performance: { now: () => 0 }, requestAnimationFrame: fn => { draw = fn; return 1; },
    cancelAnimationFrame() {}, clearTimeout, setTimeout,
  });
  for (const file of ['sunny-motion.js', 'pet-animation.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), context);
  }
  const Animator = vm.runInContext('PetAnimator', context);
  const element = { style: {}, dataset: {}, replaceChildren(img) { this.firstChild = img; }, classList: { toggle() {} } };
  const animator = new Animator(element, { skin: 'ribbontriever', standingSource: walk[0], routes: [], animations: {
    idle: { frames: ['sit.png'] }, walk: { frames: walk, frameCount: 4, frameWidth: 840, frameHeight: 840, fps: 24, loop: true },
  } });
  await animator.ready;
  animator.play('walk', { skipTransition: true, gaitFrame: { clip: 'walk', index: 0, upcoming: [1, 2, 3] } });
  assert.ok(waiting.has(walk[1]) && waiting.has(walk[3]), 'decoding started before the movement event');
  for (const index of [1, 2, 3]) animator.queueChaseFrame({ clip: 'walk', index });
  await animator.decoding.get(animator.imageBySource.get(walk[2]));
  draw(40);
  assert.equal(element.firstChild.src, walk[2]);
  waiting.get(walk[1])();
  await animator.decoding.get(animator.imageBySource.get(walk[1]));
  draw(50);
  assert.equal(element.firstChild.src, walk[2], 'late earlier steps cannot rewind the gait');
  waiting.get(walk[3])();
  await animator.decoding.get(animator.imageBySource.get(walk[3]));
  draw(60);
  assert.equal(element.firstChild.src, walk[3]);
});

test('wandering reuses its paint surfaces and releases evicted and interrupted decodes', async () => {
  const pending = [];
  const ctx = vm.createContext({ Blob,
    window: { comtriever: { getFrameInfo: async () => ({ png: [], view: { edge: 840, x: 0, y: 0 } }) } },
    createImageBitmap: () => new Promise(resolve => pending.push(resolve)),
    document: { createElement: () => ({ dataset: {}, getContext: () => ({ drawImage() {} }) }) },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/pet-animation.js'), 'utf8'), ctx);
  const decoded = new WeakSet();
  const WalkFrames = vm.runInContext('SunnyWalkFrames', ctx);
  const store = new WalkFrames('test', decoded);
  const frames = [], bitmaps = [];
  const tick = () => new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 18; i++) {
    frames.push(store.load('retriever-art://ribbontriever/walk/' + i));
    await tick();
    const bitmap = { closed: false, close() { this.closed = true; } };
    bitmaps.push(bitmap);
    if (i < 17) pending.shift()(bitmap);
    await tick();
  }
  assert.equal(store.frames.size, 16);
  assert.ok(bitmaps[0].closed && bitmaps[1].closed);
  const base = store.paint(frames[14], 0);
  assert.equal(store.paint(frames[15], 0), base);
  assert.notEqual(store.paint(frames[16], 1), base);
  store.clear();
  pending.shift()(bitmaps[17]);
  await tick();
  assert.ok(bitmaps.every(b => b.closed));
  assert.ok(frames.every(f => !decoded.has(f)));
  assert.equal(store.layers.length, 0);
});

test('click and pickup transitions use the sitting join belonging to the last visible stride', () => {
  const clips = Object.fromEntries(['sit', 'walk', 'greet', 'jump', 'rise', 'sitDown', 'lieDown']
    .map(name => [name, { frames: Array(73).fill([0, 20]) }]));
  const gait = { exits: new Map([[3, 0], [71, 0]]), settleJoins: new Map([[3, 8], [71, 11]]) };
  const manifest = sunnyManifest({ clips, photoHost: 'photo.test', rest: 7, asleep: 67, gait });
  const Motion = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/sunny-motion.js'), 'utf8') + '\nSunnyMotion');
  const motion = new Motion(manifest);
  const walk = manifest.animations.walk.frames, sit = manifest.animations.sitDown.frames;
  const sources = motion.seatingImages(walk[2], '', [walk[3], sit[0], sit[1]], sit[2]);
  assert.equal(sources.get(sit[0]), 'retriever-art://ribbontriever/walkJoin/8');
  assert.equal(sources.get(sit[2]), 'retriever-art://ribbontriever/walkJoin/10');
  assert.deepEqual([...motion.seatingImages(sit[1], sources.get(sit[1]), [], sit[2])], [...sources]);
  const end = motion.seatingImages(walk[71], '', [], sit[0]);
  assert.equal(end.size, 1);
  assert.equal(motion.seatingImages(sit[0], end.get(sit[0]), [], sit[1]).size, 1);
  assert.equal(motion.seatingImages(manifest.restSource, '', [], sit[0]), undefined);
});

test('each planted step leads into the requested photo action and interrupted bridges can recover', () => {
  const clips = Object.fromEntries(['sit', 'walk', 'rise', 'sitDown', 'greet', 'jump', 'lieDown']
    .map(name => [name, { frames: Array(name === 'walk' ? 136 : 73).fill([0, 20]) }]));
  const plants = [5, 20, 35, 48, 61, 80, 95, 110, 128];
  const poseGeometry = { 'motion/nod-middle-1.png': {} };
  for (const index of plants) for (const action of ['fetch', 'sniff']) {
    for (const frame of [1, 2, 3]) poseGeometry['motion/plant-'+index+'-'+action+'-'+frame+'.png'] = {};
  }
  const Motion = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/sunny-motion.js'), 'utf8') + '\nSunnyMotion');
  for (const registered of [false, true]) {
    const manifest = sunnyManifest({ clips, photoHost: 'photo.test', rest: 7, asleep: 67, poseGeometry: registered ? poseGeometry : null });
    const motion = new Motion(manifest);
    for (const [name, action] of [['retrieveCopy', 'fetch'], ['trashPickup', 'fetch'], ['sniffSearch', 'sniff']]) {
      const target = manifest.animations[name].frames[0];
      for (const index of plants) {
        const start = manifest.animations.walk.frames[index];
        const paths = motion.lead(start, name, target);
        assert.equal(paths.length, 3);
        assert.ok(paths[0].endsWith(registered ? '/plant-'+index+'-'+action+'-1.png' : '/'+action+'-entry-1.png'));
        assert.deepEqual([...motion.lead(manifest.animations.walk.frames[index-1], name, target)], [start, ...paths]);
        if (registered) assert.deepEqual([...motion.between(paths[0], target)], [...paths.slice(1)]);
      }
    }
    const nod = manifest.animations.nod;
    assert.equal(nod.frameCount / nod.fps, .5);
    assert.equal(nod.frames.filter(frame => frame.endsWith('/nod-middle-1.png')).length, registered ? 2 : 0);
  }
});
