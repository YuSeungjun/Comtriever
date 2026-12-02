// Bake the interval between two registered photographs. Flow is measured in the
// intermediate pose's coordinates on a 2-unit grid of the 168-unit artboard.
async function transitionExposure(first, last, tracks, phases, keepFirstAtMiddle) {
  const edge = 560, grid = 85;
  function canvas(w, h) {
    const surface = document.createElement('canvas');
    surface.width = w;
    surface.height = h;
    return surface.getContext('2d', { willReadFrequently: true });
  }
  async function photograph({ url, crop, maskAt }) {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ctx = canvas(edge, edge);
    if (crop) {
      const [x, y, w, h] = crop;
      const cut = canvas(w, h);
      cut.drawImage(image, 0, 0);
      const rgb = cut.getImageData(0, 0, w, h);
      cut.drawImage(image, 0, -maskAt);
      const matte = cut.getImageData(0, 0, w, h).data;
      for (let p = 0; p < matte.length; p += 4) rgb.data[p+3] = matte[p] < 8 ? 0 : matte[p];
      cut.putImageData(rgb, 0, 0);
      ctx.drawImage(cut.canvas, x * edge/840, (y+12) * edge/840, w * edge/840, h * edge/840);
    } else {
      ctx.drawImage(image, 0, 0, edge, edge);
    }
    const rgba = ctx.getImageData(0, 0, edge, edge).data;
    // Interpolate premultiplied colour to preserve fine fur against transparency.
    for (let p = 0; p < rgba.length; p += 4) {
      for (let c = 0; c < 3; c++) rgba[p+c] *= rgba[p+3]/255;
    }
    return rgba;
  }
  const [a, b] = await Promise.all([photograph(first), photograph(last)]);
  const flows = tracks.map(encoded => new Int16Array(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer));
  function sample(rgba, flow, x, y, out) {
    const gx = x * 84 / edge, gy = y * 84 / edge;
    const ixGrid = Math.floor(gx), iyGrid = Math.floor(gy);
    const uGrid = gx - ixGrid, vGrid = gy - iyGrid;
    const off = (iyGrid * grid + ixGrid) * 2, rowGrid = 2 * grid;
    const delta = p => (1-vGrid)*((1-uGrid)*flow[p]+uGrid*flow[p+2]) +
      vGrid*((1-uGrid)*flow[p+rowGrid]+uGrid*flow[p+rowGrid+2]);
    let sx = x + delta(off) * edge / (168 * 64);
    let sy = y + delta(off+1) * edge / (168 * 64);
    sx = Math.max(0, Math.min(edge - 1.001, sx));
    sy = Math.max(0, Math.min(edge - 1.001, sy));
    const ix = Math.floor(sx), iy = Math.floor(sy), u = sx-ix, v = sy-iy;
    const p = (iy*edge+ix)*4, row=edge*4;
    for (let c = 0; c < 4; c++) out[c] = (1-v)*((1-u)*rgba[p+c]+u*rgba[p+c+4]) +
      v*((1-u)*rgba[p+row+c]+u*rgba[p+row+c+4]);
  }
  const ctx = canvas(edge, edge), out = ctx.createImageData(edge, edge);
  const ca = new Float64Array(4), cb = new Float64Array(4);
  return phases.map((t, i) => {
    const mix = t*t*(3-2*t);
    const useFirst = t < .5 || (t === .5 && keepFirstAtMiddle);
    for (let y = 0; y < edge; y++) {
      for (let x = 0; x < edge; x++) {
        sample(a, flows[i*2], x, y, ca);
        sample(b, flows[i*2+1], x, y, cb);
        // Take edges, eyes and paws from one exposure. Only blend interior
        // fur whose two registered samples agree in both colour and opacity.
        const p = (y*edge+x)*4;
        const chosen = useFirst ? ca : cb;
        const alpha = chosen[3];
        const similar = Math.max(Math.abs(ca[0]-cb[0]), Math.abs(ca[1]-cb[1]), Math.abs(ca[2]-cb[2]));
        const agreement = Math.max(0, 1-similar/35) * Math.min(ca[3],cb[3])/255;
        const weight = (useFirst ? 0 : 1)*(1-agreement) + mix*agreement;
        for (let c = 0; c < 3; c++) {
          const rgb = (ca[c] / Math.max(1, ca[3])) * (1-weight) + (cb[c] / Math.max(1, cb[3])) * weight;
          out.data[p+c] = rgb * 255;
        }
        out.data[p+3] = alpha;
      }
    }
    ctx.putImageData(out, 0, 0);
    return ctx.canvas.toDataURL('image/png').split(',')[1];
  });
}

module.exports = { transitionExposure };
