// Row offsets are followed by runs packed as [exclusive end column, 8-bit alpha].
// Solid coat and transparent padding usually need only one run per row.
function encodeMask(width, height, alphaAt) {
  const rows = [];
  const runs = [];
  for (let y = 0; y < height; y++) {
    rows.push(height + 1 + runs.length);
    let alpha = alphaAt(0, y);
    for (let x = 1; x < width; x++) {
      const next = alphaAt(x, y);
      if (alpha === next) continue;
      runs.push(x * 256 + alpha);
      alpha = next;
    }
    runs.push(width * 256 + alpha);
  }
  rows.push(height + 1 + runs.length);
  return Uint32Array.from(rows.concat(runs));
}

module.exports = { encodeMask };
