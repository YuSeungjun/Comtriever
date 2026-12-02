const pixel = require('./assets/retriever/manifest.json');
// Grip point below the jaw, normalized to each registered fetch frame.
const sunnyFetchMuzzle = [
  [0.7648, 0.6428], [0.7401, 0.7741], [0.7026, 0.8917], [0.7469, 0.6584],
];

// Lip positions in the 840px Sunny sit-down footage, from hindquarters lowering to seated.
const catchPoses = [
  [42, 460, 536], [44, 463, 525], [46, 465, 518], [48, 474, 493], [50, 474, 477],
  [52, 475, 470], [54, 466, 445], [56, 459, 432], [58, 455, 423], [60, 443, 415],
  [62, 436, 406], [64, 435, 403], [68, 426, 396], [72, 425, 396],
];
const sunnyCatchX = catchPoses[0][1] / 840;

function poseFrames(skin, action, count = 4) {
  return Array.from({ length: count }, (_, i) => './assets/poses/' + skin + '/' + action + '-' + (i + 1) + '.png');
}
function clip(frames, fps = 10, loop = false) {
  return { frames, frameCount: frames.length, frameWidth: 360, frameHeight: 360, fps, loop, groundY: 0.91 };
}

function pixelManifest() {
  const sit = poseFrames('pixel', 'sitDown');
  return { ...pixel, skin: 'pixel', animations: { ...pixel.animations,
    greet: clip(poseFrames('pixel', 'greet'), 9),
    jump: clip(poseFrames('pixel', 'jump'), 9),
    rise: clip(sit.slice().reverse(), 14), sitDown: clip(sit, 12),
    lieDown: clip(poseFrames('pixel', 'lieDown'), 10),
  } };
}

function sunnyManifest(pack) {
  const original = (name) => pack.clips[name].frames.map((_, i) => 'retriever-art://sunny/' + name + '/' + i);
  const sit = original('sit'), walk = original('walk'), lie = original('lieDown'), greet = original('greet');
  const poses = (action, count = 4) => {
    const frames = poseFrames('sunny', action, count);
    return pack.poseDirectory ? frames.map(src => 'retriever-art://' + pack.photoHost + src.slice(1)) : frames;
  };
  const entry = name => poses(name + '-entry', 3);
  const staged = name => poses(name).flatMap((frame, i) =>
    i === 3 ? [frame] : [frame, ...poses(name + '-between-' + (i + 1), 2)]);
  const held = staged('held'), sniff = staged('sniff');
  const fall = poses('motion/descent', 16);
  const sideFall = poses('motion/play-drop', 6);
  const wag = poses('wag'), tilt = poses('tilt'), nod = poses('nod'), yawn = poses('yawn');
  const middle = poses('motion/nod-middle', 1)[0];
  const nodReturn = pack.poseGeometry?.['motion/nod-middle-1.png']
    ? [nod[0], nod[1], middle, nod[2], middle, nod[1], nod[3]]
    : nod;
  const jaw = poses('fetch');
  const sidePlants = {};
  for (const index of [5, 20, 35, 48, 61, 80, 95, 110, 128]) {
    if (index >= walk.length) continue;
    const paths = {};
    for (const [action, target] of [['fetch', jaw[0]], ['sniff', sniff[0]]]) {
      const prefix = 'motion/plant-' + index + '-' + action;
      if (pack.poseGeometry?.[prefix + '-1.png']) paths[target] = poses(prefix, 3);
    }
    sidePlants[index] = paths;
  }
  const gripRise = poses('fetch-grip-rise', 3), lifting = poses('fetch-lifting', 3);
  const fetch = [jaw[0], ...poses('fetch-between-1', 2), jaw[1], ...poses('fetch-between-2', 2),
    jaw[2], jaw[2], jaw[2], ...gripRise, ...lifting, jaw[3]];
  const mouthBetween = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
  const muzzle = { [jaw[2]]: sunnyFetchMuzzle[2], [jaw[3]]: sunnyFetchMuzzle[3] };
  for (const [i, t] of [0.28, 0.59, 0.91].entries()) muzzle[gripRise[i]] = mouthBetween(sunnyFetchMuzzle[2], sunnyFetchMuzzle[1], t);
  for (const [i, t] of [0.25, 0.5, 0.75].entries()) muzzle[lifting[i]] = mouthBetween(sunnyFetchMuzzle[1], sunnyFetchMuzzle[3], t);
  const asleep = pack.asleep ?? lie.length - 1;
  const rest = pack.rest ?? 0;
  const lying = lie.slice(0, asleep + 1);
  const rise = original('rise'), sitDown = original('sitDown'), jump = original('jump');
  // The original greeting ends with a raised paw. Return along the footage to put it down.
  const greeting = (peak, hold) => {
    const start = Math.min(12, greet.length - 1);
    const lift = greet.slice(start, peak + 1);
    return clip([...lift, ...Array(hold).fill(lift.at(-1)), ...lift.slice(0, -1).reverse()], 24);
  };
  const roundTrip = (poses, fps) => clip([...poses, ...poses.slice(0, -1).reverse()], fps);
  const seated = sit[rest], standing = walk[0];
  const catchFrames = [];
  for (const [index, x, y] of catchPoses) {
    if (!sitDown[index]) continue;
    catchFrames.push(sitDown[index]);
    muzzle[sitDown[index]] = [x / 840, y / 840];
  }
  catchFrames.push(seated);
  muzzle[seated] = [423 / 840, 396 / 840];
  const landing = [...fall.slice(4), seated];
  const smile = poses('motion/smile');
  const left = poses('motion/head-left'), right = poses('motion/head-right');
  const softenSmile = [...smile].reverse();
  const headStroke = (towardHand, otherSide) => {
    // Hold the first tilt, then make a smaller tilt in the opposite direction.
    const sway = frames => [...frames, frames.at(-1), ...frames.slice(0, -1).reverse()];
    const frames = [seated, ...smile, ...sway(towardHand), smile.at(-1),
      ...sway(otherSide.slice(0, 3)), ...softenSmile, seated];
    const release = [towardHand, otherSide].map(side => [...side].reverse().concat(softenSmile, seated));
    return { ...clip(frames, 17), release };
  };
  const headLeft = headStroke(left, right), headRight = headStroke(right, left);
  const wagFrames = poses('motion/belly', 14);
  // When the hand lifts, lower the tail from its visible height and soften the smile.
  const lowerTail = (...numbers) => [...numbers.map(n => wagFrames[n - 1]), ...wagFrames.slice(10), seated];
  const belly = { ...clip([seated, ...wagFrames, seated], 17), release: [
    lowerTail(4, 5, 6, 10), lowerTail(3, 10), lowerTail(7), lowerTail(8), lowerTail(9),
    [wagFrames[0], wagFrames[13], seated], [wagFrames[1], ...wagFrames.slice(12), seated],
  ] };
  const routes = [
    { frames: sit }, { frames: [seated, ...lie] }, { frames: [seated, ...greet.slice(Math.min(12, greet.length - 1))] },
    { frames: [seated, ...rise] }, { frames: [rise.at(-1), standing], forward: true },
    { frames: [standing, ...sitDown] }, { frames: [sitDown.at(-1), seated], forward: true },
    { frames: [...walk, standing], forward: true },
    { frames: [seated, ...jump] }, { frames: [seated, ...entry('held'), ...held.slice(0, -1)] },
    { frames: held.slice(-2), forward: true },
    { frames: [held.at(-1), ...fall, seated], forward: true },
    ...[headLeft, headRight, belly].map(action => ({ frames: action.frames, forward: true })),
    { frames: [seated, ...entry('nod'), ...nodReturn] },
    ...['wag', 'tilt', 'yawn'].map(name => ({ frames: [seated, ...entry(name), ...poses(name)] })),
    ...Object.values(sidePlants).flatMap(paths => Object.entries(paths).map(([target, frames]) =>
      ({ frames: [...frames, target], forward: true }))),
    { frames: [standing, ...entry('fetch'), ...fetch] }, { frames: [jaw[3], standing], forward: true },
    { frames: [standing, ...entry('sniff'), ...sniff] },
  ];
  // The pack lists the steps whose planted feet match the first sitting-down shot.
  for (const [index] of pack.gait?.exits ?? []) {
    if (walk[index]) routes.push({ frames: [walk[index], sitDown[0]], forward: true });
  }
  return { skin: 'sunny', photoHost: pack.photoHost, defaultAnimation: 'idle', routes, liftFrames: held, restSource: seated, standingSource: standing,
    settleJoins: Object.fromEntries(pack.gait?.settleJoins ?? []),
    registeredEntries: nodReturn !== nod, muzzle, sidePlants, sideEntries: { [jaw[0]]: entry('fetch'), [sniff[0]]: entry('sniff') }, animations: {
    idle: { ...clip(sit, 1, true), rest: 'seated', entryFrame: rest }, walk: clip(walk, 24, true), goHome: clip(walk, 24, true),
    rise: clip(rise, 24), sitDown: clip(sitDown, 24),
    lieDown: clip(lying, 24), sleep: { ...clip(lie.slice(asleep), 1, true), rest: 'lying' },
    wake: clip(lying.slice().reverse(), 45),
    pawHello: greeting(36, 5), greet: greeting(52, 16), celebrate: greeting(50, 17), cheerSit: greeting(46, 12),
    jump: clip(jump, 30), released: { ...clip(fall.slice(0, 2), 16, true), holdLast: true }, land: clip(landing, 23),
    fallFront: { ...clip([seated, ...fall.slice(1).reverse()], 42, true), holdLast: true },
    brace: { ...clip(fall.slice(2, 4), 25, true), holdLast: true },
    fallToChase: { ...clip(sideFall.slice(0, 2), 20, true), holdLast: true },
    braceToChase: { ...clip(sideFall.slice(2, 3), 24, true), holdLast: true },
    landToChase: clip(sideFall.slice(3), 32),
    popIn: greeting(36, 5), happy: roundTrip(wag, 10), tailWag: roundTrip(wag, 9),
    yawn: clip(yawn, 6), headTilt: roundTrip(tilt, 8), nod: clip(nodReturn, nodReturn.length * 2),
    lookAtVisitor: { ...clip([seated], 24), seatedReaction: 'head' },
    strokeHead: { ...headRight, left: headLeft }, strokeBelly: belly,
    pressedHold: clip([held.at(-1)], 1, true), pressedLeft: clip([held.at(-1)], 1, true), pressedRight: clip([held.at(-1)], 1, true),
    retrieveCopy: clip(fetch, 20), trashPickup: clip(fetch, 20), sniffSearch: roundTrip(sniff, 22),
    holdBall: { ...clip(catchFrames, 30, true), holdLast: true },
  } };
}
module.exports = { pixelManifest, sunnyManifest, sunnyCatchX };
