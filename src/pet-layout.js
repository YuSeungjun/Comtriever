class PetLayout {
  constructor(sprite) {
    this.sprite = sprite;
    this.nextReport = 0;
  }

  frame(image) { return image.frameGeometry; }

  update() {
    const sprite = this.sprite, image = sprite.firstElementChild;
    if (!image) return;
    const frame = this.frame(image);
    if (!frame) return;
    const rect = sprite.getBoundingClientRect();
    const flip = stage.dataset.facing === 'left';
    let { left, right, top, bottom } = frame;
    const overlay = sprite.children[1];
    if (overlay?.frameGeometry) {
      const other = this.frame(overlay), shift = parseFloat(sprite.style.getPropertyValue('--blend-nudge')) / 100;
      if (other) {
        left = Math.min(left, other.left + shift); right = Math.max(right, other.right + shift);
        top = Math.min(top, other.top); bottom = Math.max(bottom, other.bottom);
      }
    }
    const width = sprite.offsetWidth, height = sprite.offsetHeight;
    const matrix = spriteMatrix(sprite, rect, width, height);
    const project = (u, v) => ({ x: matrix.e + matrix.a * u * width + matrix.c * v * height,
      y: matrix.f + matrix.b * u * width + matrix.d * v * height });
    const corners = [project(left, top), project(left, bottom), project(right, top), project(right, bottom)];
    const body = { left: Math.min(...corners.map(p => p.x)), right: Math.max(...corners.map(p => p.x)),
      top: Math.min(...corners.map(p => p.y)), bottom: Math.max(...corners.map(p => p.y)) };
    this.body = body;
    if (performance.now() >= this.nextReport) {
      const values = [body.left, body.right, body.top, body.bottom].map(Math.round);
      const key = [sprite.dataset.skin, flip, innerWidth, ...values].join(',');
      if (this.reported !== key) {
        this.reported = key;
        window.comtriever.reportBody({ skin: sprite.dataset.skin, flip, width: innerWidth, left: values[0], right: values[1], top: values[2], bottom: values[3] });
      }
      this.nextReport = performance.now() + 100;
    }
    if (sprite.dataset.skin !== 'ribbontriever') { this.pose = null; return; }
    const css = (name, value) => {
      const formatted = Math.round(value) + 'px';
      if (stage.style.getPropertyValue(name) !== formatted) stage.style.setProperty(name, formatted);
    };
    css('--drop-left', body.left - 8); css('--drop-top', body.top - 8);
    css('--drop-width', body.right - body.left + 16); css('--drop-height', body.bottom - body.top + 16);

    const view = { left: Math.max(0, screen.availLeft - window.screenX) + 4,
      right: Math.min(innerWidth, screen.availLeft + screen.availWidth - window.screenX) - 4,
      top: Math.max(0, screen.availTop - window.screenY) + 4 };
    css('--view-left', view.left); css('--view-right', innerWidth - view.right); css('--view-top', view.top);
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
    if (sprite.dataset.motion === 'sleep') {
      // In the lying photographs the forehead rests just above the two front paws.
      const brow = project(frame.left + (frame.right - frame.left) * .86, frame.top + (frame.bottom - frame.top) * .36);
      const drift = clamp(width * .075, 20, 40);
      const x = clamp(brow.x, view.left + 12, view.right - 12);
      let sign = flip ? -1 : 1;
      if (x + sign * drift < view.left + 12 || x + sign * drift > view.right - 12) sign *= -1;
      css('--sleep-x', x);
      css('--sleep-y', brow.y - 4);
      css('--sleep-drift', sign * drift);
    }
    if (!bubble.classList.contains('visible')) { this.pose = null; return; }

    const head = project(frame.headX, frame.headY);
    const source = image.dataset.source ?? image.src;
    const clip = source.startsWith('retriever-art:') ? new URL(source).pathname.split('/')[1] : sprite.dataset.motion;
    const pose = [clip, flip, innerWidth].join('/');
    // Keep a single anchor through seated reactions and the walking stride. Follow large posture changes during transitions.
    if (pose !== this.pose || (!['walk', 'trot', 'sit', 'greet', 'strokeHead', 'strokeBelly'].includes(clip)
        && Math.hypot(head.x - this.head.x, head.y - this.head.y) > 6)) this.head = head;
    this.pose = pose;
    const onRight = view.right - this.head.x >= this.head.x - view.left;
    const sideWidth = onRight ? view.right - this.head.x : this.head.x - view.left;
    // First measure the normal wrapping. On a top edge, reserve space for the face before rewrapping.
    const available = view.right - view.left;
    const normalWidth = Math.min(202, available);
    const textKey = [bubble.textContent, bubble.classList.contains('action-result'), normalWidth].join('/');
    if (this.textKey !== textKey) {
      css('--speech-width', normalWidth);
      this.normalHeight = bubble.offsetHeight;
      this.textKey = textKey;
    }
    const above = this.head.y - 8 - 9 - this.normalHeight;
    const side = above < view.top;
    const faceGap = Math.min(32, sideWidth * .22);
    css('--speech-width', side ? Math.min(202, Math.max(46, sideWidth - faceGap)) : normalWidth);
    const w = bubble.offsetWidth, h = bubble.offsetHeight;
    bubble.dataset.side = side ? (onRight ? 'right' : 'left') : 'above';
    const x = clamp(side ? (onRight ? this.head.x + faceGap : this.head.x - w - faceGap) : this.head.x - w / 2, view.left, view.right - w);
    css('--speech-x', x);
    css('--speech-y', side ? clamp(this.head.y + 8, view.top, innerHeight - h - 4) : above);
    css('--tail-x', clamp(this.head.x - x - 7, 7, w - 21));
  }

  accepts(point) {
    const b = this.body;
    return Boolean(b && point && point.x >= b.left - 8 && point.x < b.right + 8 && point.y >= b.top - 8 && point.y < b.bottom + 8);
  }
}
