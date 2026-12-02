const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { measureFrame } = require('../src/frame-geometry');
const { encodeMask } = require('../src/frame-mask');
const { deflateSync } = require('node:zlib');

const assets = path.resolve(__dirname, '../src/assets');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-frame-geometry-'));
app.setPath('userData', temporary);
app.dock?.hide();

function pngFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return pngFiles(file);
    return entry.name.endsWith('.png') ? [file] : [];
  });
}

async function sampleImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(420, image.naturalWidth);
  canvas.height = Math.round(canvas.width * image.naturalHeight / image.naturalWidth);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return measureFrame(canvas.width, canvas.height, (x, y) => data[(y * canvas.width + x) * 4 + 3]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  await win.webContents.executeJavaScript(measureFrame.toString() + '\n' + sampleImage.toString());
  const rows = [];
  const masks = [];
  let offset = 0;
  for (const file of ['poses', 'retriever'].flatMap(dir => pngFiles(path.join(assets, dir))).sort()) {
    const url = 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
    const geometry = await win.webContents.executeJavaScript('sampleImage(' + JSON.stringify(url) + ')');
    const image = nativeImage.createFromPath(file);
    const { width, height } = image.getSize();
    const bitmap = image.toBitmap();
    const runs = encodeMask(width, height, (x, y) => bitmap[(y * width + x) * 4 + 3]);
    const compressed = deflateSync(Buffer.from(runs.buffer));
    const key = './assets/' + path.relative(assets, file).split(path.sep).join('/');
    rows.push('  ' + JSON.stringify(key) + ': ' + JSON.stringify({ geometry, width, height, offset, length: compressed.length }));
    masks.push(compressed);
    offset += compressed.length;
  }
  fs.writeFileSync(path.join(assets, 'frame-masks.bin'), Buffer.concat(masks));
  fs.writeFileSync(path.join(assets, 'frame-geometry.json'), '{\n' + rows.join(',\n') + '\n}\n');
  console.log('Prepared geometry for', rows.length, 'packaged frames');
  win.destroy();
}).then(() => finish(0), error => { console.error(error); finish(1); });

function finish(status) {
  fs.rmSync(temporary, { recursive: true, force: true });
  app.exit(status);
}
