// These two functions run in the offline canvas used by prepare-ribbon.
// The knot is registered to the throat. Only the loose fabric below it lags a step.
function drawWalkBow(ctx, mark, x, y, scale) {
  const [, , roll, lagX, lagY] = mark;
  const cloth = window.walkBow;
  const width = 8.2, height = 9.8;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(roll * Math.PI / 180);
  const band = ctx.createLinearGradient(-11, -6, 0, 0);
  band.addColorStop(0, 'rgba(108,53,33,0)');
  band.addColorStop(.22, 'rgba(110,50,33,.18)');
  band.addColorStop(.52, 'rgba(111,42,28,.73)');
  band.addColorStop(1, '#853021');
  ctx.fillStyle = band;
  ctx.beginPath();
  ctx.moveTo(-11.7, -6.9);
  ctx.quadraticCurveTo(-7.4, -3.6, -.1, -1);
  ctx.lineTo(-.1, .9);
  ctx.quadraticCurveTo(-6.9, -.7, -11.7, -6.9);
  ctx.fill();

  // Warp only the tails. Render into one layer before painting its contact shadow.
  const tile = document.createElement('canvas');
  const density = 12;
  tile.width = 14 * density;
  tile.height = 15 * density;
  const paint = tile.getContext('2d');
  const top = 1, left = 2;
  const heightPx = Math.round(height * density);
  for (let row = 0; row < heightPx; row++) {
    const t = row / heightPx;
    const free = Math.max(0, (t - .49) / .51);
    const dx = lagX * free * free;
    // Vertical displacement is sampled inversely to keep neighboring strips joined.
    const sourceY = (t - lagY / height * free * free) * cloth.height;
    paint.drawImage(cloth, 0, Math.max(0, sourceY), cloth.width, cloth.height / heightPx,
      (left + dx) * density, top * density + row, width * density, 1);
  }
  ctx.shadowColor = 'rgba(71,36,18,.34)';
  ctx.shadowBlur = scale * .46;
  ctx.shadowOffsetY = scale * .34;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tile, -left - width * .80, -top - height * .31, 14, 15);
  ctx.restore();
}

// The player blends two offset, transparent photos. Match that composition at
// artwork resolution first, then paint one registered bow onto the result.
async function renderWalkJoin(a, b, crop, maskAt, nudge, opacity, mark, firstPhoto) {
  const [x, y, w, h] = crop;
  function canvas(width, height) {
    const surface = document.createElement('canvas');
    surface.width = width;
    surface.height = height;
    return surface.getContext('2d', { willReadFrequently: true });
  }
  async function photo(url, shape, matteY) {
    const [, , w, h] = shape;
    const img = new Image();
    img.src = url;
    await img.decode();
    const ctx = canvas(w, matteY + h);
    ctx.drawImage(img, 0, 0);
    const rgb = ctx.getImageData(0, 0, w, h);
    const matte = ctx.getImageData(0, matteY, w, h).data;
    for (let p = 0; p < matte.length; p += 4) rgb.data[p + 3] = matte[p + 2] < 8 ? 0 : matte[p + 2];
    const surface = canvas(w, h);
    surface.putImageData(rgb, 0, 0);
    return surface.canvas;
  }
  const first = firstPhoto?.crop ?? crop;
  const [base, overlay] = await Promise.all([photo(a, first, firstPhoto?.maskAt ?? maskAt), photo(b, crop, maskAt)]);
  const pad = 16;
  const ctx = canvas(w + pad * 2, h);
  ctx.drawImage(base, pad + first[0] - x, first[1] - y);
  ctx.globalAlpha = opacity;
  ctx.drawImage(overlay, pad + nudge * 6, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-atop';
  const draw = firstPhoto ? window.drawPoseBow : window.drawWalkBow;
  draw(ctx, mark, mark[0] * 5 - x + pad, mark[1] * 5 - y - 12, 5);
  // Use lossless RGB and matte planes so the join follows the existing decode/cache path.
  const width = ctx.canvas.width;
  const pixels = ctx.getImageData(0, 0, width, h);
  const packed = canvas(width, h * 2);
  const planes = packed.createImageData(width, h * 2);
  const out = planes.data, src = pixels.data;
  for (let i = 0; i < src.length; i += 4) {
    out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = 255;
    const m = src.length + i;
    out[m] = out[m + 1] = out[m + 2] = src[i + 3];
    out[m + 3] = 255;
  }
  packed.putImageData(planes, 0, 0);
  return packed.canvas.toDataURL('image/png').split(',')[1];
}
module.exports = { drawWalkBow, renderWalkJoin };
