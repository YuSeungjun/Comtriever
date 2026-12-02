const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pngFiles, setupGeometry, frameArtwork, writeRibbonGeometry } = require('./frame-artwork.cjs');

const assets = path.resolve(__dirname, '../src/assets');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-frame-geometry-'));
app.setPath('userData', temporary);
app.dock?.hide();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  await setupGeometry(win);
  await writeRibbonGeometry(win, path.resolve(__dirname, '../local-assets/ribbontriever'));
  const rows = [];
  const masks = [];
  let offset = 0;
  for (const file of ['poses', 'retriever'].flatMap(dir => pngFiles(path.join(assets, dir))).sort()) {
    const { entry: { geometry, width, height }, compressed } = await frameArtwork(win, file);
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
