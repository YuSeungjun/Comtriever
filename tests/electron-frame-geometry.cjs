const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, nativeImage, protocol } = require('electron');
const { loadSunny, packedFrame, sunnyPoseInfo } = require('../src/sunny-pack');
const { packagedFrame } = require('../src/packaged-frame');
const packagedIndex = require('../src/assets/frame-geometry.json');
const { measureFrame } = require('../src/frame-geometry');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-geometry-test-'));
app.setPath('userData', directory);
app.dock?.hide();
protocol.registerSchemesAsPrivileged([{ scheme: 'contour-test', privileges: { standard: true, secure: true } }]);

function verifyMask(mask, image, label) {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  const { runs } = mask;
  for (let y = 0; y < height; y++) {
    const row = y - mask.y;
    let run = runs[row];
    for (let x = 0; x < width; x++) {
      const col = x - mask.x;
      let alpha = 0;
      if (row >= 0 && row < mask.height && col >= 0 && col < mask.width) {
        while ((runs[run] >>> 8) <= col) run++;
        alpha = runs[run] & 255;
      }
      const actual = bitmap[(y * width + x) * 4 + 3];
      if (alpha !== actual) assert.fail(label + ' click mask at ' + [x, y] + ': ' + alpha + ' != ' + actual);
    }
  }
}

app.whenReady().then(async () => {
  for (const source of Object.keys(packagedIndex)) {
    const { mask } = await packagedFrame(source);
    verifyMask(mask, nativeImage.createFromPath(path.resolve(__dirname, '../src', source)), source);
  }
  console.log('PASS exact alpha for', Object.keys(packagedIndex).length, 'packaged click masks');
  const pack = loadSunny(path.join(directory, 'ribbontriever.pack'));
  assert.ok(pack, 'bundled ribbontriever pack');
  const poses = fs.readdirSync(pack.poseDirectory, { recursive: true }).filter(name => name.endsWith('.png')).sort();
  assert.deepEqual(Object.keys(pack.poseGeometry).sort(), poses);
  for (const name of Object.keys(pack.poseGeometry ?? {})) {
    const image = nativeImage.createFromPath(path.join(pack.poseDirectory, name));
    const { mask, geometry } = await sunnyPoseInfo(pack, name);
    verifyMask(mask, image, name);
    assert.ok(geometry.left < geometry.right && geometry.top < geometry.bottom);
  }
  console.log('PASS exact alpha for', poses.length, 'ribbon poses');
  let current;
  protocol.handle('contour-test', request => new URL(request.url).pathname === '/'
    ? new Response('<canvas width="420" height="420"></canvas>', { headers: { 'Content-Type': 'text/html' } })
    : new Response(current.png, { headers: { 'Content-Type': 'image/png' } }));
  const win = new BrowserWindow({ show: false });
  await win.loadURL('contour-test://frames/');
  await win.webContents.executeJavaScript(measureFrame.toString());
  let checked = 0;
  async function compare(name, index, body) {
    current = await packedFrame(pack, name, index, body);
    if (index === 0 || body === pack.rest) verifyMask(current.mask, nativeImage.createFromBuffer(current.png), name);
    const reference = await win.webContents.executeJavaScript('(' + (async function sample(url) {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.querySelector('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, 420, 420);
      ctx.drawImage(img, 0, 0, 420, 420);
      const { data } = ctx.getImageData(0, 0, 420, 420);
      return measureFrame(420, 420, (x, y) => data[4 * (y * 420 + x) + 3]);
    }).toString() + ')("/' + (++checked) + '")');
    assert.deepEqual(current.geometry, reference, name + '/' + index + ' body=' + body);
    if (['sit', 'rise', 'walk', 'sitDown'].includes(name) && (body === undefined || index === 0)) {
      const cropped = await packedFrame(pack, name, index, body, true);
      const { edge, width, height, x, y } = cropped.view;
      const source = nativeImage.createFromBuffer(cropped.png);
      const image = cropped.view.fromArtboard ? source.crop({ x, y, width, height }) : source;
      assert.deepEqual(image.getSize(), { width, height });
      const pixels = image.toBitmap();
      const full = Buffer.alloc(edge * edge * 4);
      for (let row = 0; row < height; row++) {
        pixels.copy(full, 4 * ((y + row) * edge + x), 4 * row * width, 4 * (row + 1) * width);
      }
      assert.ok(full.equals(nativeImage.createFromBuffer(current.png).toBitmap()), 'registered pixels ' + name + '/' + index);
      assert.deepEqual(cropped.geometry, current.geometry);
      assert.deepEqual(cropped.mask, current.mask);
    }
  }
  for (const [clip, { frames }] of Object.entries(pack.clips)) {
    for (let index = 0; index < frames.length; index++) await compare(clip, index);
  }
  const seats = pack.clips.sit.frames;
  // Exercise every head/body combination in the original twenty-pose pack.
  const bases = seats.length <= 20 ? seats.keys() : new Set([0, pack.rest, seats.length - 1]);
  for (const body of bases) {
    for (let index = 0; index < seats.length; index++) await compare('sit', index, body);
  }
  console.log('PASS', checked, 'photographic frame contours match the original canvas');
  if (pack.hasSettleFrames) {
    // Prime the same cache slots as an earlier install that only had the duplicate photos.
    const legacy = { ...pack, hasSettleFrames: false, cache: new Map() };
    pack.cache.clear();
    for (const index of [4, 7, 10]) {
      const before = await packedFrame(legacy, 'sitDown', index, undefined, true);
      const previous = await packedFrame(pack, 'sitDown', index - 1, undefined, true);
      assert.deepEqual(before.png, previous.png);
      const middle = await packedFrame(pack, 'sitDown', index, undefined, true);
      const image = nativeImage.createFromBuffer((await packedFrame(pack, 'sitDown', index)).png);
      for (const neighbor of [index - 1, index + 1]) {
        const frame = await packedFrame(pack, 'sitDown', neighbor);
        assert.ok(!image.toBitmap().equals(nativeImage.createFromBuffer(frame.png).toBitmap()), 'distinct in-between ' + index);
      }
      verifyMask(middle.mask, image, 'settle ' + index);
    }
    console.log('PASS three distinct sit-down in-betweens replace the old cached repeats');
  }
  const reopened = loadSunny(path.join(directory, 'ribbontriever.pack'));
  const reference = await packedFrame(pack, 'walk', 0, undefined, true);
  const originalBytes = reopened.bytes;
  reopened.bytes = Buffer.alloc(0);
  assert.deepEqual(await packedFrame(reopened, 'walk', 0, undefined, true), reference, 'restart serves the disk entry without decoding a JPEG');
  reopened.bytes = originalBytes;
  reopened.cache.clear();
  fs.writeFileSync(path.join(reopened.frameDirectory, 'walk-0'), 'incomplete');
  assert.deepEqual(await packedFrame(reopened, 'walk', 0, undefined, true), reference, 'rebuild a damaged cache entry');
  const header = JSON.parse(originalBytes.toString('utf8', 4, reopened.base));
  const steps = header.clips.walk.frames;
  const jpeg = ([at, size]) => originalBytes.subarray(reopened.base + at, reopened.base + at + size);
  // Adjacent slots can hold the same photograph and share its byte range.
  const other = steps.findIndex(range => !jpeg(range).equals(jpeg(steps[0])));
  if (other >= 0) {
    [steps[0], steps[other]] = [steps[other], steps[0]];
    const updated = Buffer.from(JSON.stringify(header));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(updated.length);
    const localPack = path.join(directory, 'ribbontriever.pack');
    fs.writeFileSync(localPack, Buffer.concat([length, updated, originalBytes.subarray(reopened.base)]));
    if (reopened.poseDirectory) fs.symlinkSync(reopened.poseDirectory, path.join(directory, 'poses'), 'dir');
    const replacement = loadSunny(localPack, localPack);
    assert.notEqual(replacement.photoHost, reopened.photoHost);
    const first = await packedFrame(replacement, 'walk', 0, undefined, true);
    assert.deepEqual(first, await packedFrame(pack, 'walk', other, undefined, true), 'replacement pack supplies the new photo at the same index');
  }
  console.log('PASS registered walk pixels, click masks, disk reuse, recovery and source replacement');
  win.destroy();
}).then(() => finish(0), error => { console.error(error); finish(1); });

function finish(status) {
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  } finally {
    app.exit(status);
  }
}
