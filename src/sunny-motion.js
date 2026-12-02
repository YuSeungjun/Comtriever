// Nodes are actual image sources, so an interrupted transition resumes from the visible pose.
class SunnyMotion {
  constructor(manifest) {
    this.manifest = manifest;
    this.neighbors = new Map();
    for (const { frames, forward } of manifest.routes) {
      for (let i = 1; i < frames.length; i++) {
        this.connect(frames[i - 1], frames[i]);
        if (!forward) this.connect(frames[i], frames[i - 1]);
      }
    }
  }

  connect(a, b) {
    if (a === b) return;
    if (!this.neighbors.has(a)) this.neighbors.set(a, new Set());
    this.neighbors.get(a).add(b);
  }

  between(from, to) {
    if (!from || from === to) return [];
    const via = new Map([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      for (const next of this.neighbors.get(queue[i]) ?? []) {
        if (via.has(next)) continue;
        if (next === to) {
          const path = [];
          for (let node = queue[i]; node !== from; node = via.get(node)) path.push(node);
          return path.reverse();
        }
        via.set(next, queue[i]);
        queue.push(next);
      }
    }
    return [];
  }

  landingFrom(source, name, clip) {
    if (name !== 'land' && name !== 'brace') return clip;
    const rest = this.manifest.restSource;
    let frames;
    if (name === 'land' && source?.includes('/jump/')) {
      const index = Number(source.split('/').at(-1));
      frames = [...this.manifest.animations.jump.frames.slice(0, index + 1).reverse(), rest];
    } else if (clip.frames.includes(source)) {
      frames = clip.frames.slice(clip.frames.indexOf(source));
    } else if (name === 'brace' && this.manifest.animations.land.frames.includes(source)) {
      frames = [source];
    } else if (source?.includes('/sit/') || source?.includes('/held-entry-')) {
      // A short release may touch down while the seated or pickup photo is still visible.
      frames = name === 'brace' ? [source] : [source, ...this.between(source.split('?')[0], rest), rest];
    } else {
      const lift = this.manifest.liftFrames;
      const index = lift.indexOf(source);
      if (index >= 0 && index < lift.length - 1) {
        frames = name === 'brace' ? [source] : clip.frames.slice(Math.round((1 - index / (lift.length - 1)) * (clip.frames.length - 1)));
      }
    }
    return frames ? { ...clip, frames, frameCount: frames.length,
      fps: source?.includes('/jump/') ? Math.max(clip.fps, frames.length / 0.48) : clip.fps } : clip;
  }

  releaseFrames(source, clip) {
    if (source === this.manifest.restSource) return null;
    const path = clip.release.find(frames => frames.includes(source));
    return path ? path.slice(path.indexOf(source)) : null;
  }

  seatedReactionFrom(source, clip) {
    const sit = this.manifest.animations.idle.frames;
    const [photo, query] = source?.split('?') ?? [];
    const shown = sit.indexOf(photo);
    let position = shown < 0 ? sit.indexOf(this.manifest.restSource) : shown;
    const body = new URLSearchParams(query).get('body');
    const base = body === null ? position : Number(body);
    const peak = base < (sit.length - 1) / 2 ? sit.length - 1 : 0;
    const frames = [shown < 0 ? sit[base] : source];
    const moveTo = target => {
      while (position !== target) {
        position += Math.sign(target - position);
        frames.push(position === base ? sit[base] : sit[position] + '?body=' + base);
      }
    };
    moveTo(peak);
    frames.push(...Array(5).fill(frames.at(-1)));
    moveTo(base);
    return { ...clip, frames, frameCount: frames.length };
  }

  lead(from, name, target) {
    // An interrupted glance continues from the photographic head pose on screen.
    from = from?.split('?')[0];
    const entry = this.manifest.sideEntries?.[target];
    if (entry && from?.includes('/walk/')) {
      const walk = this.manifest.animations.walk.frames;
      const index = walk.indexOf(from);
      // At these source frames the fore and hind paws are close to the planted pickup pose.
      if (index === 0) return entry;
      const planted = Object.keys(this.manifest.sidePlants).map(Number);
      const count = planted.length ? Math.min(...planted.map(i => (i - index + walk.length) % walk.length)) : 0;
      const finishStep = Array.from({ length: count }, (_, i) => walk[(index + i + 1) % walk.length]);
      const stop = (index + count) % walk.length;
      const bridge = this.manifest.sidePlants[stop]?.[target] ?? entry;
      return [...finishStep, ...bridge];
    }
    if (target?.includes('/walk/') && from && !from.includes('/walk/')) {
      return this.between(from, this.manifest.standingSource);
    }
    const path = this.between(from, target);
    if (name.startsWith('pressed') || name === 'released') {
      // Direct manipulation can interrupt a long wake or greeting. Shorten the recovery,
      // reserving the time after it for the weight shift and the paws leaving the ground.
      const lift = path.findIndex(source => source.includes('/held-'));
      if (lift > 10) {
        const recovery = Array.from({ length: 10 }, (_, i) => path[Math.round(i * (lift - 1) / 9)]);
        return recovery.concat(path.slice(lift));
      }
    }
    return path;
  }

  static source(shot) {
    return 'retriever-art://ribbontriever/' + shot.clip + '/' + shot.index;
  }

  // Clicks and interrupted gestures traverse the pose graph independently of a
  // scheduled walk. They still need the same first three sitting exposures.
  seatingImages(from, shown, lead, target) {
    const { settleJoins, animations } = this.manifest;
    if (!settleJoins || !from) return;
    const seats = animations.sitDown.frames;
    const path = [from, ...lead, target];
    const cut = path.indexOf(seats[0], 1);
    let exit = cut > 0 ? animations.walk.frames.indexOf(path[cut - 1]) : -1;
    const position = seats.indexOf(from);
    if (settleJoins[exit] === undefined && position >= 0 && position < 3) {
      const match = /\/walkJoin\/(\d+)$/.exec(shown);
      if (match) exit = Object.keys(settleJoins).find(key => settleJoins[key] === Number(match[1]) - position);
    }
    const start = settleJoins[exit];
    if (start === undefined) return;
    const available = animations.walk.frames.length - Number(exit) - 1;
    return new Map(seats.slice(0, Math.min(3, available)).map((source, i) =>
      [source, SunnyMotion.imageSource({ join: start + i })]));
  }

  static imageSource(shot) {
    return shot.join === undefined ? SunnyMotion.source(shot) : 'retriever-art://ribbontriever/walkJoin/' + shot.join;
  }

  static slotAt(frames, elapsed) {
    let lo = 0, hi = frames.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (frames[mid].at <= elapsed) lo = mid;
      else hi = mid;
    }
    return lo;
  }
}
