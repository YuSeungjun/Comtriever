const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readGait, buildGait, distanceAt, walkingLimits, createChaseGait } = require('../src/sunny-gait');

function fixture() {
  const counts = { sit: 6, walk: 14, rise: 3, sitDown: 4 };
  const clips = Object.fromEntries(Object.entries(counts).map(([key, length]) => [key, { frames: Array(length) }]));
  const photo = { rest: 2, stopFrom: 8, riseSteps: [0, 1, 2], sitSteps: [2, 1, 0, 0],
    script: [[0, 0], [1, 2], [6, 1, 2, -0.75, 0.75], [7, 2, 3, -0.75, 0.5], [8, 2, 4, -0.75, 0.25], [9, 2]],
    exits: [[0, 0], [1, -0.5], [9, 0.5]] };
  return { clips, photo, gait: readGait(photo, clips) };
}

test('the same source-frame timeline drives the displayed pose and the window, including rise and settle', () => {
  const { gait } = fixture();
  const plan = buildGait(gait, { artWidth: 280, distance: 31, seat: 5, random: () => 0.99 });
  assert.deepEqual(plan.frames.slice(0, 4).map(f => [f.clip, f.index, f.distance]),
    [['sit', 5, 0], ['sit', 4, 0], ['sit', 3, 0], ['sit', 2, 0]]);
  assert.deepEqual(plan.frames.filter(f => f.clip === 'rise').map(f => f.distance), [0, 2, 6]);
  const walk = plan.frames.filter(f => f.clip === 'walk');
  assert.deepEqual(walk.map(f => f.index), [0, 1, 6, 7, 8, 9]);
  assert.deepEqual(walk[2].blend, { index: 2, nudge: -0.75, opacity: 0.75 });
  const settle = plan.frames.filter(f => f.clip === 'sitDown');
  assert.deepEqual(settle.map(f => f.distance), [29, 31, 31, 31]);
  assert.deepEqual(settle.map(f => f.blend?.index), [10, 11, 12, undefined]);
  assert.deepEqual(settle.slice(0, 3).map(f => [f.blend.nudge, f.blend.opacity]), [[-.5, .75], [-.5, .5], [-.5, .25]]);
  for (let i = 1; i < plan.frames.length; i++) {
    const frame = plan.frames[i];
    if (frame.clip === 'sitDown') {
      assert.ok(Math.abs(frame.at - plan.frames[i - 1].at - 1000 / 24) < 1e-8, 'settling keeps the walking cadence');
    }
    assert.equal(distanceAt(plan, frame.at - 0.001), plan.frames[i - 1].distance);
    assert.equal(distanceAt(plan, frame.at), frame.distance);
  }
  assert.equal(distanceAt(plan, plan.durationMs + 1000), 31);
});

test('exit selection includes remaining steps and avoids crossing the physical support edge', () => {
  const { gait } = fixture();
  assert.equal(buildGait(gait, { artWidth: 140, distance: 2, room: 5 }), null);
  const limited = buildGait(gait, { artWidth: 140, distance: 15.5, room: 14, random: () => .99 });
  assert.equal(limited.distance, 7.5);
  assert.ok(limited.frames.every(f => f.distance <= 14));
  assert.deepEqual(walkingLimits({ left: 200, right: 600 }, { left: 100, right: 428, y: 30 }, 200),
    { left: 128, right: 412, y: 30 });
  const home = buildGait(gait, { artWidth: 140, distance: 12, reach: true, random: () => .99 });
  assert.ok(home.distance >= 12);
  const faster = buildGait(gait, { artWidth: 140, distance: 12, reach: true, rate: 2, random: () => .99 });
  assert.equal(faster.durationMs * 2, home.durationMs);
});

test('incomplete or malformed optional gait metadata leaves the legacy clips usable', () => {
  const { clips, photo } = fixture();
  for (const change of [{ script: [] }, { riseSteps: [] }, { exits: [[1, 0], [1, 2]] },
    { script: [[-1, 1]] }, { script: [[0, 2, 99, 0, 1]] }, { script: [[0, NaN]] }, { rest: 25 }]) {
    assert.equal(readGait({ ...photo, ...change }, clips), null);
  }
  assert.equal(readGait(undefined, clips), null);
  assert.equal(createChaseGait(null, 280), null);
});

test('chase cadence only advances when called and emits exactly the stride of each entered frame', () => {
  const { gait } = fixture();
  const chase = createChaseGait(gait, 280, 24 * gait.averageStride * 2);
  const start = chase.currentFrame();
  assert.equal(start.index, 0);
  for (const index of [1, 6, 2]) assert.ok(start.upcoming.includes(index), 'preloads path and join overlay');
  assert.deepEqual(chase.advance(0), { frame: null, distance: 0 });
  assert.deepEqual(chase.advance(1 / 48), { frame: null, distance: 0 });
  const first = chase.advance(1 / 48);
  assert.equal(first.frame.index, 1);
  assert.equal(first.distance, 4);
  const joined = chase.advance(1 / 24);
  assert.deepEqual(joined.frame.blend, { index: 2, nudge: -.75, opacity: .75 });
  assert.equal(joined.distance, 2);
});
