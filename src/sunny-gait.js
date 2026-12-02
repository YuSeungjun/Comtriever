'use strict';

// Bisqit's photographed poses share a 140-unit artboard. Each displacement
// belongs to the source frame that is about to appear.
const ART_WIDTH = 140;
const FPS = 24;

function readGait(photo, clips) {
  if (!photo) return null;
  const { script, exits, riseSteps, sitSteps, stopFrom, rest } = photo;
  const walkCount = clips.walk.frames.length, sitCount = clips.sit.frames.length;
  const indexIn = (index, count) => Number.isInteger(index) && index >= 0 && index < count;
  const offset = n => Number.isFinite(n) && Math.abs(n) <= ART_WIDTH;
  const step = n => offset(n) && n >= 0;
  const stepsFor = (steps, count) => Array.isArray(steps) && steps.length === count && steps.every(step);
  if (!indexIn(rest, sitCount) || !stepsFor(riseSteps, clips.rise.frames.length) ||
      !stepsFor(sitSteps, clips.sitDown.frames.length) || !step(stopFrom) ||
      !Array.isArray(script) || !script.length || script.length > 12000 ||
      !Array.isArray(exits) || !exits.length || exits.length > walkCount) return null;
  for (const row of script) {
    if (!Array.isArray(row) || ![2, 5].includes(row.length) || !indexIn(row[0], walkCount) || !step(row[1])) return null;
    if (row.length === 5 && (!indexIn(row[2], walkCount) || !offset(row[3]) ||
        !Number.isFinite(row[4]) || row[4] < 0 || row[4] > 1)) return null;
  }
  const joins = new Map();
  const joinClip = clips.walkJoin;
  if (joinClip) {
    if (joinClip.slots?.length !== script.length) return null;
    for (const [slot, row] of script.entries()) {
      if (row.length !== 5) continue;
      const index = joinClip.slots[slot];
      if (!indexIn(index, joinClip.frames.length)) return null;
      joins.set(row, index);
    }
  }
  if (!exits.every(row => Array.isArray(row) && row.length === 2 && indexIn(row[0], walkCount) && offset(row[1]))) return null;
  const exitOffsets = new Map(exits);
  if (exitOffsets.size !== exits.length || !script.some(row => exitOffsets.has(row[0]))) return null;
  const settleJoins = new Map();
  if (joinClip?.settle) {
    if (!Array.isArray(joinClip.settle) || joinClip.settle.length !== exits.length) return null;
    for (const row of joinClip.settle) {
      if (!Array.isArray(row) || row.length !== 2) return null;
      const [exit, start] = row;
      const count = Math.min(3, walkCount - exit - 1, sitSteps.length);
      if (!exitOffsets.has(exit) || settleJoins.has(exit) || !Number.isInteger(start) || start < 0 ||
          start + count > joinClip.frames.length) return null;
      settleJoins.set(exit, start);
    }
  }
  const total = steps => steps.reduce((sum, next) => sum + next, 0);
  const averageStride = total(script.map(row => row[1])) / script.length;
  if (averageStride <= 0) return null;
  const continuations = new Map();
  // A different occurrence of the same recorded frame can continue a walk.
  for (let slot = 0; slot + 1 < script.length; slot++) {
    const source = script[slot][0];
    if (!continuations.has(source)) continuations.set(source, []);
    continuations.get(source).push(slot + 1);
  }
  return { script, joins, settleJoins, exits: exitOffsets, riseSteps, sitSteps, stopFrom, rest, walkCount, sitCount,
    riseDistance: total(riseSteps), sitDistance: total(sitSteps), averageStride, continuations };
}

function walkPose(row, gait) {
  const frame = { clip: 'walk', index: row[0] };
  if (gait.joins.has(row)) frame.join = gait.joins.get(row);
  else if (row.length === 5) frame.blend = { index: row[2], nudge: row[3], opacity: row[4] };
  return frame;
}

function scriptCursor(gait, random) {
  let slot = 0, remaining = 4 + Math.floor(random() * 36);
  return {
    get row() { return gait.script[slot]; },
    next() {
      const row = gait.script[slot];
      remaining--;
      if (slot + 1 === gait.script.length || (remaining <= 0 && row.length === 2)) {
        const choices = gait.continuations.get(row[0]);
        slot = choices?.length ? choices[Math.floor(random() * choices.length)] : Math.min(1, gait.script.length - 1);
        remaining = 60 + Math.floor(random() * 180);
      } else slot++;
    },
  };
}

function buildGait(gait, { artWidth, distance, room = Infinity, seat = gait.rest, rate = 1, reach = false, random = Math.random }) {
  const scale = artWidth / ART_WIDTH;
  const goal = distance / scale, limit = room / scale;
  if (!(Number.isFinite(scale) && scale > 0 && Number.isFinite(distance) && distance >= 0 && Number.isFinite(rate) && rate > 0)) return null;
  // Choose an authored exit before starting. The exit registration and the
  // following sit steps count towards the destination just like the walk.
  let walkDistance = gait.riseDistance, exitSlot = -1, error = Infinity;
  const cursor = scriptCursor(gait, random), route = [];
  for (let slot = 0; slot < 2000; slot++) {
    const [index, step] = cursor.row;
    walkDistance += step;
    if (walkDistance > limit) break;
    route.push(cursor.row);
    const nudge = gait.exits.get(index);
    if (nudge !== undefined) {
      const end = walkDistance + nudge + gait.sitDistance;
      const difference = Math.abs(end - goal);
      const firstSeatedStep = walkDistance + nudge + gait.sitSteps[0];
      if (firstSeatedStep >= 0 && end >= (reach ? goal : 0) && end <= limit && difference < error) {
        exitSlot = slot;
        error = difference;
      }
    }
    if (exitSlot >= 0 && walkDistance > goal + gait.stopFrom) break;
    cursor.next();
  }
  if (exitSlot < 0) return null;

  const frames = [];
  let at = 0, position = 0;
  function append(pose, step = 0) {
    position += step;
    frames.push({ ...pose, at, distance: position * scale });
    at += 1000 / (FPS * rate);
  }
  if (!Number.isInteger(seat) || seat < 0 || seat >= gait.sitCount) seat = gait.rest;
  for (let i = seat; i !== gait.rest; i += Math.sign(gait.rest - seat)) append({ clip: 'sit', index: i });
  append({ clip: 'sit', index: gait.rest });
  gait.riseSteps.forEach((step, index) => append({ clip: 'rise', index }, step));
  for (let slot = 0; slot <= exitSlot; slot++) append(walkPose(route[slot], gait), route[slot][1]);

  const exit = route[exitSlot][0], nudge = gait.exits.get(exit);
  gait.sitSteps.forEach((step, index) => {
    const pose = { clip: 'sitDown', index };
    if (index < 3 && exit + index + 1 < gait.walkCount) {
      if (gait.settleJoins.has(exit)) pose.join = gait.settleJoins.get(exit) + index;
      else pose.blend = { index: exit + index + 1, nudge: -nudge, opacity: (3 - index) / 4 };
    }
    // The recorded strides shorten as the dog settles. Keep the last walking beat.
    append(pose, step + (index === 0 ? nudge : 0));
  });
  return { frames, durationMs: at, distance: position * scale };
}

function distanceAt(gait, elapsed) {
  let low = 0, high = gait.frames.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (gait.frames[mid].at <= elapsed) low = mid;
    else high = mid - 1;
  }
  return gait.frames[low].distance;
}

function walkingLimits(surface, seatedLimits, artWidth) {
  if (!surface || !seatedLimits) return seatedLimits;
  // Across Sunny's rise, script joins and settle, the visible soles occupy
  // 25.0–78.1% of the image. Reserve the mirrored span for turns as well.
  return {
    left: Math.max(seatedLimits.left, surface.left - 30 - artWidth * .21),
    right: Math.min(seatedLimits.right, surface.right - 30 - artWidth * .79),
    y: seatedLimits.y,
  };
}

// A moving toy can reverse direction at any time. Keep its stride clock only
// while the controller requests movement and apply each pack step once.
function createChaseGait(gait, artWidth, speed = 290) {
  if (!gait) return null;
  const scale = artWidth / ART_WIDTH;
  const fps = Math.min(60, speed / (gait.averageStride * scale));
  const cursor = scriptCursor(gait, Math.random);
  let fraction = 0;
  // Buffer the real path, including its random joins. Previewing must never
  // select a different continuation from the one subsequently used for travel.
  const rows = [cursor.row];
  function appendStep() {
    cursor.next();
    rows.push(cursor.row);
  }
  for (let i = 0; i < 8; i++) appendStep();
  function currentFrame() {
    const upcoming = new Set();
    const upcomingJoins = new Set();
    for (const row of rows) {
      if (gait.joins.has(row)) upcomingJoins.add(gait.joins.get(row));
      else {
        upcoming.add(row[0]);
        if (row.length === 5) upcoming.add(row[2]);
      }
    }
    return { ...walkPose(rows[0], gait), upcoming: [...upcoming], upcomingJoins: [...upcomingJoins] };
  }
  return { currentFrame, advance(seconds) {
    fraction += Math.min(Math.max(seconds, 0), 0.1) * fps;
    let distance = 0, changed = false;
    while (fraction >= 1) {
      fraction -= 1;
      rows.shift();
      appendStep();
      distance += rows[0][1] * scale;
      changed = true;
    }
    return { distance, frame: changed ? currentFrame() : null };
  } };
}

module.exports = { ART_WIDTH, readGait, buildGait, distanceAt, walkingLimits, createChaseGait };
