// Artwork-space landmarks pair both loop folds, the knot and the hanging ends.
// Warp each photograph to the same silhouette before mixing its fabric texture.
function poseTexture(turn) {
  const step = Math.round(turn * 64);
  if (step === 0) return window.bow;
  if (step === 64) return window.walkBow;
  const atlas = window.poseTextures ??= new Map();
  if (atlas.has(step)) return atlas.get(step);
  const t = step / 64;
  const interpolate = (a, b) => a + (b - a) * t;
  const frontY = [0, .16, .34, .51, .60, .78, 1];
  const sideY = [0, .17, .31, .46, .58, .77, 1];
  const frontX = [0, .17, .395, .50, .60, .85, 1];
  const sideX = [0, .29, .71, .80, .93, .97, 1];
  const lowerX = [0, .28, .53, .68, .78, .91, 1];
  const warp = (img, side) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    const srcY = side ? sideY : frontY;
    for (let y = 0; y < canvas.height; y++) {
      const v = (y + .5) / canvas.height;
      let k = 0;
      while (k < frontY.length - 2 && interpolate(frontY[k+1], sideY[k+1]) < v) k++;
      const start = interpolate(frontY[k], sideY[k]);
      const span = interpolate(frontY[k+1], sideY[k+1]) - start;
      const sample = srcY[k] + (v - start) / span * (srcY[k+1] - srcY[k]);
      const free = Math.max(0, Math.min(1, (v - .47) / .34));
      let last = 0, previous = 0;
      for (let col = 1; col < frontX.length; col++) {
        const sideU = sideX[col] + free * (lowerX[col] - sideX[col]);
        const u = side ? sideU : frontX[col];
        const target = Math.round(interpolate(frontX[col], sideU) * canvas.width);
        const sourceHeight = img.height / canvas.height * (srcY[k+1] - srcY[k]) / span;
        ctx.drawImage(img, previous * img.width, Math.max(0, sample * img.height - sourceHeight / 2),
          (u - previous) * img.width, sourceHeight, last, y, target - last, 1);
        previous = u;
        last = target;
      }
    }
    return canvas;
  };
  const front = warp(window.bow, false), profile = warp(window.walkBow, true);
  const result = document.createElement('canvas');
  result.width = front.width;
  result.height = front.height;
  const ctx = result.getContext('2d');
  // Interpolate the edges of the folds as solid cloth. A simple dissolve would
  // show two translucent tail tips where the profile hides the far tail.
  function fabric(surface) {
    const w = surface.width, h = surface.height;
    const rgba = surface.getContext('2d').getImageData(0, 0, w, h).data;
    const inside = i => rgba[i * 4 + 3] >= 128;
    const dist = new Float32Array(w * h);
    dist.fill(w);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, solid = inside(i);
      if ([i-1, i+1, i-w, i+w].some(j => inside(j) !== solid)) dist[i] = .5;
    }
    for (const step of [1, -1]) {
      for (let y = step > 0 ? 1 : h - 2; y > 0 && y < h - 1; y += step) {
        for (let x = step > 0 ? 1 : w - 2; x > 0 && x < w - 1; x += step) {
          const i = y * w + x, prev = i - step * w;
          dist[i] = Math.min(dist[i], dist[i-step]+1, dist[prev]+1, dist[prev-1]+1.414, dist[prev+1]+1.414);
        }
      }
    }
    for (let i = 0; i < dist.length; i++) if (!inside(i)) dist[i] *= -1;
    return { rgba, dist };
  }
  const a = fabric(front), b = fabric(profile);
  const mixed = ctx.createImageData(result.width, result.height);
  for (let i = 0; i < a.dist.length; i++) {
    const p = i * 4;
    const alpha = Math.max(0, Math.min(1, interpolate(a.dist[i], b.dist[i]) + .5));
    if (!alpha) continue;
    const wa = (1 - t) * a.rgba[p+3], wb = t * b.rgba[p+3];
    for (let c = 0; c < 3; c++) mixed.data[p+c] = (wa*a.rgba[p+c] + wb*b.rgba[p+c]) / (wa+wb);
    mixed.data[p+3] = alpha * 255;
  }
  ctx.putImageData(mixed, 0, 0);
  atlas.set(step, result);
  return result;
}

function drawPoseBow(ctx, mark, x, y, scale, clothOnly = false) {
  const [, , turn, roll, cover, lagX, lagY, maskTurn, maskX = 0] = mark;
  const width = 17.6 - 9.4 * turn, height = 11.8 - 2 * turn;
  const transform = ctx.getTransform();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const outline = mark[9];
  if (outline) {
    ctx.beginPath();
    ctx.rect(-48, -48, 96, 96);
    const points = outline.map(([u, v]) => [u - mark[0], v - mark[1]]);
    const last = points.at(-1);
    ctx.moveTo((last[0] + points[0][0]) / 2, (last[1] + points[0][1]) / 2);
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      ctx.quadraticCurveTo(a[0], a[1], (a[0]+b[0])/2, (a[1]+b[1])/2);
    }
    ctx.closePath();
    ctx.clip('evenodd');
  }
  ctx.rotate(roll * Math.PI / 180);
  // Rotate a single chin edge continuously from the front of the chest to its side.
  if (cover > 0 && (!outline || mark[10])) {
    const angle = maskTurn * Math.PI / 2;
    const edge = -13 + cover * 22;
    ctx.translate(maskX, 0);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-34, -30);
    ctx.lineTo(-width * .54, edge - 6);
    ctx.bezierCurveTo(-width * .31, edge + .5, width * .02, edge + 2.7, width * .29, edge);
    ctx.quadraticCurveTo(width * .49, edge - 2, 34, -30);
    ctx.lineTo(34, 34); ctx.lineTo(-34, 34); ctx.closePath();
    ctx.clip();
    ctx.rotate(-angle);
    ctx.translate(-maskX, 0);
  }
  if (turn >= 1) {
    ctx.setTransform(transform);
    window.drawWalkBow(ctx, [0, 0, roll, lagX, lagY], x, y, scale);
    ctx.restore();
    return;
  }
  const left = -12.6 + .9 * turn, right = 12.4 * (1 - turn);
  const top = -4.6 - 2.3 * turn;
  const band = ctx.createLinearGradient(left, top, right, 0);
  band.addColorStop(0, 'rgba(108,53,33,0)');
  band.addColorStop(.22, 'rgba(110,50,33,.28)');
  band.addColorStop(.52, 'rgba(111,42,28,.77)');
  band.addColorStop(.79, '#853021');
  band.addColorStop(1, 'rgba(100,39,28,' + turn + ')');
  ctx.fillStyle = band;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.quadraticCurveTo(left * .63, top + 3.3, 0, -1.1);
  ctx.quadraticCurveTo(right * .65, -1.7, right, -4.7 * (1 - turn));
  ctx.lineTo(right, -3 * (1 - turn));
  ctx.quadraticCurveTo(right * .63, 1.1, 0, 1);
  ctx.quadraticCurveTo(left * .62, -.7, left, top);
  if (!clothOnly) ctx.fill();
  const cloth = window.poseTexture(turn);
  const pivotX = .50 + .30 * turn, pivotY = .34 - .03 * turn;
  const tile = document.createElement('canvas');
  const density = 12;
  tile.width = Math.ceil((width + 4) * density);
  tile.height = Math.ceil((height + 3) * density);
  const paint = tile.getContext('2d');
  const rows = Math.round(height * density);
  for (let i = 0; i < rows; i++) {
    const v = i / rows;
    const free = Math.max(0, (v - .49) / .51);
    const sy = Math.max(0, v - lagY / height * free * free);
    paint.drawImage(cloth, 0, sy * cloth.height, cloth.width, cloth.height / rows,
      (2 + lagX * free * free) * density, density + i, width * density, 1);
  }
  ctx.shadowColor = clothOnly ? 'transparent' : 'rgba(71,36,18,.34)';
  ctx.shadowBlur = .46 * scale;
  ctx.shadowOffsetY = .34 * scale;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tile, -width * pivotX - 2, -height * pivotY - 1, tile.width / density, tile.height / density);
  ctx.restore();
}

module.exports = { poseTexture, drawPoseBow };
