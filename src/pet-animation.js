// Bisqit's seated footage wanders between neighboring poses with pauses.
// Sleeping uses the same clock, with longer pauses and no seated head movement.
class SunnyRest {
  constructor(kind, count, initial = 0) {
    this.seated = kind === 'seated';
    this.count = count;
    this.position = this.target = initial;
    this.elapsed = 0;
    this.hold = this.holdDuration();
  }

  holdDuration() {
    return this.seated ? 0.6 + Math.random() * 2.9 : 6 + Math.random() * 19;
  }

  advance(seconds) {
    const dt = Math.min(0.05, Math.max(0, seconds));
    this.elapsed += dt;
    if (this.hold > 0) this.hold -= dt;
    else {
      if (this.position === this.target) {
        this.target = Math.floor(Math.random() * this.count);
        this.speed = this.seated ? 8 + 12 * Math.random() : 6 + 6 * Math.random();
      }
      const delta = this.target - this.position;
      if (Math.abs(delta) <= this.speed * dt) {
        this.position = this.target;
        this.hold = this.holdDuration();
      } else this.position += Math.sign(delta) * this.speed * dt;
    }
    const sway = this.seated ? 2 * Math.sin(this.elapsed * 2 * Math.PI / 2.2) : 0;
    return Math.min(this.count - 1, Math.max(0, Math.round(this.position + sway)));
  }
}

// Keep only the nearby decoded walking photos. Each layer paints into one reusable
// surface so neither Chromium's image cache nor the GPU needs a texture per step.
class SunnyWalkFrames {
  constructor(host, decoded) {
    this.host = host;
    this.decoded = decoded;
    this.frames = new Map();
    this.layers = [];
  }

  remove(source) {
    const frame = this.frames.get(source);
    this.frames.delete(source);
    this.decoded.delete(frame);
    frame.bitmap?.close();
  }

  load(source) {
    let frame = this.frames.get(source);
    if (frame) return frame;
    // Four lookahead slots, up to eight previous slots and a transition overlay.
    if (this.frames.size >= 16) this.remove(this.frames.keys().next().value);
    frame = { source };
    this.frames.set(source, frame);
    const url = source.replace('://ribbontriever/', '://' + this.host + '/');
    window.comtriever.getFrameInfo(url, true).then(async info => {
      if (!info || this.frames.get(source) !== frame) return;
      const blob = new Blob([info.png], { type: 'image/png' });
      const { x, y, width, height, fromArtboard } = info.view;
      const bitmap = fromArtboard ? await createImageBitmap(blob, x, y, width, height) : await createImageBitmap(blob);
      if (this.frames.get(source) !== frame) { bitmap.close(); return; }
      Object.assign(frame, { bitmap, view: info.view, geometry: info.geometry, mask: info.mask });
      this.decoded.add(frame);
    }).catch(() => {}); // Retain the last presented pose if a frame cannot decode.
    return frame;
  }

  paint(frame, layer) {
    const canvas = this.layers[layer] ??= document.createElement('canvas');
    if (canvas.dataset.source === frame.source) return canvas;
    const { edge, x, y } = frame.view;
    if (canvas.width !== edge) canvas.width = canvas.height = edge;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(frame.bitmap, x, y);
    canvas.dataset.source = frame.source;
    canvas.frameGeometry = frame.geometry;
    canvas.hitMask = frame.mask;
    return canvas;
  }

  clear() {
    for (const source of this.frames.keys()) this.remove(source);
    // A stopped pose can still be visible. Its canvas lives until the next pose replaces it.
    this.layers.length = 0;
  }
}

class PetAnimator {
  constructor(element, manifest) {
    this.element = element;
    this.motionElement = document.querySelector('#spriteMotion');
    this.manifest = manifest;
    this.sunny = manifest.routes ? new SunnyMotion(manifest) : null;
    this.timer = null;
    this.completionTimer = null;
    this.currentName = null;
    this.pose = { tilt: 0, lift: 0 };
    this.drawnPose = { tilt: 0, lift: 0 };
    this.imageBySource = new Map();
    this.decoding = new WeakMap();
    this.decoded = new WeakSet();
    this.walkFrames = manifest.photoHost ? new SunnyWalkFrames(manifest.photoHost, this.decoded) : null;
    const first = manifest.animations.idle.frames[0];
    const preload = manifest.skin === 'pixel'
      ? new Set(Object.values(manifest.animations).flatMap(animation => animation.frames))
      : [first];
    this.ready = Promise.all([...preload].map(source => this.decoding.get(this.loadImage(source))));
    if (this.sunny) this.ready.then(() => {
      // Keep the first stride ready even after a long greeting or sleep.
      this.firstStride = this.loadImage(manifest.standingSource);
      if (manifest.animations.holdBall) this.catchEntry = this.loadImage(manifest.animations.holdBall.frames[0]);
    }, () => {});
  }

  get images() { return [...this.imageBySource.values()]; }

  loadImage(source) {
    if (this.gait && this.walkFrames && /^retriever-art:\/\/ribbontriever\/(sit|rise|walk|walkJoin|sitDown)\//.test(source)) {
      return this.walkFrames.load(source);
    }
    if (this.firstStride && source === this.manifest.standingSource) return this.firstStride;
    if (this.catchEntry && source === this.manifest.animations.holdBall.frames[0]) return this.catchEntry;
    let img = this.imageBySource.get(source);
    if (img) return img;
    img = new Image();
    img.draggable = false;
    img.alt = '';
    let url = source;
    if (source.startsWith('retriever-art:')) {
      img.crossOrigin = 'anonymous';
      if (this.manifest.photoHost) url = source.replace('://ribbontriever/', '://' + this.manifest.photoHost + '/');
    }
    img.src = url;
    const ready = Promise.all([img.decode(), window.comtriever.getFrameInfo?.(url)]).then(([, info]) => {
      img.frameGeometry = info?.geometry;
      img.hitMask = info?.mask;
      this.decoded.add(img);
    });
    ready.catch(() => {}); // A missing frame leaves the last presented image in place.
    this.decoding.set(img, ready);
    if (this.manifest.skin === 'ribbontriever' && this.imageBySource.size >= 36) this.imageBySource.delete(this.imageBySource.keys().next().value);
    this.imageBySource.set(source, img);
    return img;
  }

  queueChaseFrame(shot) {
    if (!this.sunny || !shot) return;
    const walk = this.manifest.animations.walk.frames;
    this.pendingSteps.push({ shot, image: this.loadImage(SunnyMotion.imageSource(shot)) });
    if (this.pendingSteps.length > 8) this.pendingSteps.shift();
    for (const index of shot.upcoming ?? []) this.loadImage(walk[index]);
    for (const join of shot.upcomingJoins ?? []) this.loadImage(SunnyMotion.imageSource({ join }));
  }

  play(name, options = {}) {
    const catalog = this.manifest.animations[name];
    const action = options.handSide === 'left' && catalog?.left ? catalog.left : catalog;
    if (!action) return false;
    let clip = action.seatedReaction ? this.sunny.seatedReactionFrom(this.presentedSource, action) : action;
    const recovery = this.gesture && this.sunny.releaseFrames(this.presentedSource, this.gesture);
    if (options.release && action.release) {
      const frames = recovery ?? [this.manifest.restSource];
      clip = { ...action, frames, frameCount: frames.length };
    }
    const animation = this.sunny?.landingFrom(this.presentedSource, name, clip) ?? clip;
    const rate = options.rate ?? 1;
    if (!options.restart && name === this.currentName && animation.loop && this.timer !== null && !options.gait && !this.gait && this.skipTransition === Boolean(options.skipTransition)) {
      this.queueChaseFrame(options.gaitFrame);
      if (this.rate === rate) return true;
      const now = performance.now();
      this.phase += (now - this.lastRateChange) * this.rate;
      this.lastRateChange = now;
      this.rate = rate;
      return true;
    }
    const previous = this.currentName;
    this.gesture = action.release ? action : null;
    this.stop();
    this.currentName = name;
    this.handSide = options.handSide;
    this.carrying = false;
    const restEntry = previous && animation.rest === 'seated' ? animation.entryFrame : 0;
    const lastSeat = this.manifest.animations[previous]?.seatedReaction && animation.rest === 'seated'
      ? animation.frames.indexOf(this.presentedSource?.split('?')[0]) : -1;
    this.rest = animation.rest ? new SunnyRest(animation.rest, animation.frameCount, lastSeat >= 0 ? lastSeat : restEntry) : null;
    const gait = options.gait;
    this.gait = gait;
    this.skipTransition = Boolean(options.skipTransition);
    this.pendingSteps = [];
    this.queueChaseFrame(options.gaitFrame);
    const target = gait ? SunnyMotion.source(gait.frames[0])
      : this.pendingSteps.length ? SunnyMotion.source(options.gaitFrame) : animation.frames[this.rest?.position ?? 0];
    let lead = this.skipTransition || animation !== clip ? [] : this.sunny?.lead(this.presentedSource, name, target) ?? [];
    if (recovery && action.release && !options.release) lead = recovery;
    if (options.release && recovery) lead = [];
    const seatImages = this.sunny?.seatingImages(this.presentedSource, this.image?.dataset?.source ?? this.image?.src, lead, target);
    const artwork = source => seatImages?.get(source) ?? source;
    // Keep physical input prompt. Sample the same path more quickly during a pickup.
    const quickStroke = action.release && this.presentedSource?.includes('/sit/');
    const maxLead = quickStroke ? 110 : name.startsWith('pressed') || name === 'released' ? 620 : name === 'holdBall' ? 700 : 1500;
    const photoEntry = !gait && this.manifest.registeredEntries
      ? lead.findIndex(src => /\/(?:plant-\d+-(?:sniff|fetch)|(?:tilt|wag|nod|sniff|fetch)-entry)-1\.png$/.test(src)) : -1;
    const leadFps = photoEntry >= 0 ? 24 : 36;
    const leadMs = !lead.length ? 0 : gait ? Math.max(0, gait.startedAt - Date.now()) : Math.min(lead.length * 1000 / leadFps, maxLead);
    const entryAt = photoEntry < 0 ? 0 : photoEntry * leadMs / lead.length;
    const decodeBudget = photoEntry < 0 ? 0 : 140;
    let entryReadyAt = 0;
    if (photoEntry >= 0) {
      // Keep the planted photograph visible on a cold decode. Only the selected
      // three exposures are requested; other stride exits stay on disk.
      entryReadyAt = Infinity;
      const ready = lead.slice(photoEntry, photoEntry+3).map(src => this.decoding.get(this.loadImage(src)));
      Promise.allSettled(ready).then(() => { entryReadyAt = performance.now(); });
    }
    // The small authored lift frames can decode while the preceding photographic pose settles.
    if (name.startsWith('pressed') || name === 'released') {
      for (const source of lead) if (source.includes('/held-')) this.loadImage(source);
    }
    if (name === 'released' || name === 'fallFront' || name === 'fallToChase') {
      const prepare = this.manifest.animations[name === 'fallToChase' ? 'braceToChase' : 'brace'];
      for (const source of prepare.frames) this.loadImage(source);
    }
    if (this.sunny && (name.startsWith('pressed') || name === 'released' || name === 'fallFront')) {
      for (const source of this.manifest.animations.land.frames) this.loadImage(source);
    }
    if (name === 'fallToChase') {
      for (const source of this.manifest.animations.landToChase.frames) this.loadImage(source);
    }
    const gaitSources = gait ? gait.frames.map(SunnyMotion.imageSource) : null;
    this.rate = rate;
    this.frame = -1;
    this.onComplete = options.onComplete;
    this.startedAt = performance.now();
    this.lastRateChange = this.startedAt;
    this.phase = 0;
    this.lastAt = this.startedAt;
    this.element.style.aspectRatio = `${animation.frameWidth} / ${animation.frameHeight}`;
    this.element.dataset.motion = name;
    this.activity = options.activity ?? (name === 'idle' ? 'idle' : name === 'walk' ? 'walk' : 'busy');
    window.comtriever.setActivity(this.activity);
    const complete = () => {
      if (this.timer !== null) cancelAnimationFrame(this.timer);
      this.timer = null;
      clearTimeout(this.completionTimer);
      this.completionTimer = null;
      const done = this.onComplete;
      this.onComplete = null;
      done?.();
    };
    // macOS pauses animation frames when another app fully covers the pet.
    // Logical completion must still release busy/landing state in that case.
    if (!animation.loop) {
      const count = animation.frames?.length ?? animation.frameCount;
      this.completionTimer = setTimeout(complete, Math.ceil(leadMs + decodeBudget + count * 1000 / (animation.fps * rate)) + 50);
    }
    let lastShownSlot = -1, lastSection;
    const draw = (now) => {
      const wallElapsed = Math.max(0, now - this.startedAt);
      const decodeWait = Math.max(0, Math.min(decodeBudget, wallElapsed-entryAt, entryReadyAt-this.startedAt-entryAt));
      const elapsed = wallElapsed - decodeWait;
      // An animation frame timestamp can precede a play/rate change in the same refresh.
      const phase = this.phase + (Math.max(0, now - this.lastRateChange) - decodeWait) * this.rate;
      const inLead = leadMs > 0 && elapsed < leadMs;
      const dt = Math.max(0, (now - this.lastAt) / 1000);
      const streaming = !inLead && this.pendingSteps.length > 0;
      const looping = !inLead && !gait && !streaming && animation.loop && !animation.holdLast && !this.rest;
      let sources = animation.frames;
      let slot = Math.floor(Math.max(0, phase - leadMs * this.rate) * animation.fps / 1000);
      let shot, streamedImage;
      if (inLead) {
        sources = lead;
        slot = Math.min(lead.length - 1, Math.floor(elapsed / leadMs * lead.length));
      } else if (gait) {
        slot = SunnyMotion.slotAt(gait.frames, Date.now() - gait.startedAt);
        sources = gaitSources;
        shot = gait.frames[slot];
      } else if (streaming) {
        // Consume the newest decoded step. Slower decodes may finish after a
        // newer one but can never send the feet backwards along the script.
        const ready = this.pendingSteps.findLastIndex(step => this.decoded.has(step.image));
        if (ready > 0) this.pendingSteps.splice(0, ready);
        const step = this.pendingSteps[0];
        shot = step.shot;
        streamedImage = step.image;
        slot = shot.index;
      } else if (this.rest) slot = this.rest.advance(dt);
      const count = sources.length;
      const finished = !inLead && !gait && !animation.loop && slot >= count;
      const wanted = looping ? slot % count : Math.min(count - 1, slot);
      let nextFrame = wanted;
      let image = streamedImage ?? this.loadImage(artwork(sources[nextFrame]));
      for (let ahead = 1; !streaming && ahead <= 4; ahead++) {
        const index = looping ? (wanted + ahead) % count : Math.min(count - 1, wanted + ahead);
        this.loadImage(artwork(sources[index]));
        const blend = !inLead && gait?.frames[index]?.blend;
        if (blend) this.loadImage(this.manifest.animations.walk.frames[blend.index]);
        if (this.rest && !inLead) this.loadImage(sources[Math.max(0, wanted - ahead)]);
      }
      if (inLead && wanted + 4 >= count) this.loadImage(artwork(target));
      let shownSlot = looping ? slot : Math.min(slot, count - 1);
      if (lastSection !== sources) lastShownSlot = -1;
      lastSection = sources;
      if (!streaming && !this.rest && !this.decoded.has(image)) {
        const oldest = Math.max(0, lastShownSlot + 1, shownSlot - 8);
        while (--shownSlot >= oldest) {
          nextFrame = shownSlot % count;
          const source = artwork(sources[nextFrame]);
          image = this.walkFrames?.frames.get(source) ?? this.imageBySource.get(source);
          if (this.decoded.has(image)) break;
        }
      }
      if (this.decoded.has(image)) {
        this.frame = nextFrame;
        // Gesture routes refer to the recorded stride even when its join is precomposed.
        this.presentedSource = !inLead && gait ? SunnyMotion.source(gait.frames[nextFrame]) : sources[nextFrame];
        lastShownSlot = shownSlot;
        this.element.dataset.skin = this.manifest.skin;
        this.element.style.transform = `translateY(${(0.91 - (animation.groundY ?? 0.91)) * 100}%)`;
        const blend = !inLead && (gait ? gait.frames[nextFrame]?.blend : shot?.blend);
        this.present(image, blend);
        this.carrying = !inLead && name === 'holdBall' && Boolean(this.manifest.muzzle?.[this.presentedSource]);
        const paper = !inLead && ['retrieveCopy', 'trashPickup'].includes(name) && this.manifest.muzzle?.[this.presentedSource];
        this.element.classList.toggle('holding-paper', Boolean(paper));
        if (paper) {
          this.element.style.setProperty('--paper-x', (100 * paper[0]) + '%');
          this.element.style.setProperty('--paper-y', (100 * paper[1]) + '%');
        }
      }
      this.drawMotion(name, elapsed, Math.max(0, Math.min(0.1, (now - this.lastAt) / 1000)), phase);
      if (this.sunny && this.presentedSource) this.onPresent?.(this.presentedSource, this);
      this.lastAt = now;
      if (finished) complete();
      else this.timer = requestAnimationFrame(draw);
    };
    draw(this.startedAt);
    return true;
  }

  present(image, blend) {
    let overlay;
    if (blend) {
      const candidate = this.loadImage(SunnyMotion.source({ clip: 'walk', index: blend.index }));
      if (candidate !== image && this.decoded.has(candidate)) overlay = candidate;
    }
    if (overlay) {
      this.element.style.setProperty('--blend-nudge', (blend.nudge / 140 * 100) + '%');
      this.element.style.setProperty('--blend-opacity', blend.opacity);
    }
    if (image.bitmap) image = this.walkFrames.paint(image, 0);
    if (overlay?.bitmap) overlay = this.walkFrames.paint(overlay, 1);
    this.image = image;
    if (this.element.firstChild !== image || this.overlay !== overlay) {
      this.element.replaceChildren(...(overlay ? [image, overlay] : [image]));
    }
    this.overlay = overlay;
  }

  drawMotion(name, elapsed, dt, phase) {
    if (!this.motionElement) return;
    const smoothing = 1 - Math.exp(-14 * dt);
    for (const key of ['tilt', 'lift']) this.drawnPose[key] += (this.pose[key] - this.drawnPose[key]) * smoothing;
    let lift = 0;
    let tilt = 0;
    let stretch = 1;
    if (!document.hidden) {
      const t = elapsed / 1000;
      if ((name === 'idle' || name === 'sleep') && this.manifest.skin !== 'ribbontriever') {
        const breath = Math.sin(t * (name === 'sleep' ? 1.6 : 2.1));
        lift = breath * 0.7;
        stretch = 1 + breath * 0.008;
      } else if ((name === 'walk' || name === 'goHome') && this.manifest.skin !== 'ribbontriever') {
        const stride = phase / 1000 * 2 * Math.PI * 2.5;
        lift = -Math.abs(Math.sin(stride)) * 2;
        tilt = Math.sin(stride) * 0.7;
      } else if (name.startsWith('pressed') && this.heldMood) {
        if (this.heldMood === 'comfy') { lift = Math.sin(t * 2) * 1.1; tilt = Math.sin(t * 2) * 1.2; }
        if (this.heldMood === 'startled') tilt = Math.sin(t * 22) * 2;
        if (this.heldMood === 'restless') tilt = Math.sin(t * 5) * 3;
      }
    }
    this.motionElement.style.transform = `translateY(${lift + this.drawnPose.lift}px) rotate(${tilt + this.drawnPose.tilt}deg) scaleY(${stretch})`;
  }

  stop() {
    this.walkFrames?.clear();
    if (this.timer !== null) cancelAnimationFrame(this.timer);
    clearTimeout(this.completionTimer);
    this.completionTimer = null;
    this.timer = null;
    this.onComplete = null;
  }
}
