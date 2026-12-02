// Coordinates are normalized to the bitmap, before scaling, mirroring or blending.
function measureFrame(width, height, alphaAt) {
  const tops = new Int32Array(width).fill(height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alphaAt(x, y) <= 16) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
      if (tops[x] === height) tops[x] = y;
    }
  }
  if (right < left) return null;
  const from = Math.floor(left + (right - left) * 0.46);
  const headY = Math.min(...tops.subarray(from, right + 1));
  let sum = 0, count = 0;
  for (let x = from; x <= right; x++) {
    if (tops[x] < headY + 4) { sum += x; count++; }
  }
  return { left: left / width, right: (right + 1) / width, top: top / height, bottom: (bottom + 1) / height,
    headX: sum / count / width, headY: headY / height };
}

module.exports = { measureFrame };
