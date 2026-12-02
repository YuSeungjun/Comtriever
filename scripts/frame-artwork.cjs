const fs = require('node:fs');
const path = require('node:path');
const { nativeImage } = require('electron');
const { deflateSync } = require('node:zlib');
const { measureFrame } = require('../src/frame-geometry');
const { encodeMask } = require('../src/frame-mask');

function pngFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return pngFiles(file);
    return entry.name.endsWith('.png') ? [file] : [];
  });
}

async function sampleImage(url, width) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round(canvas.width * image.naturalHeight / image.naturalWidth);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return measureFrame(canvas.width, canvas.height, (x, y) => data[(y * canvas.width + x) * 4 + 3]);
}

async function setupGeometry(win) {
  await win.webContents.executeJavaScript(measureFrame.toString() + '\n' + sampleImage.toString());
}

async function frameArtwork(win, file, layoutWidth) {
  const bytes = fs.readFileSync(file);
  const image = nativeImage.createFromBuffer(bytes);
  const { width, height } = image.getSize();
  const pixels = image.toBitmap();
  const alpha = (x, y) => pixels[(y * width + x) * 4 + 3];
  layoutWidth ??= Math.min(420, width);
  const url = 'data:image/png;base64,' + bytes.toString('base64');
  const geometry = layoutWidth === width ? measureFrame(width, height, alpha)
    : await win.webContents.executeJavaScript('sampleImage(' + JSON.stringify(url) + ',' + layoutWidth + ')');
  const runs = encodeMask(width, height, alpha);
  return { entry: { geometry, width, height, layoutWidth }, compressed: deflateSync(Buffer.from(runs.buffer)) };
}

async function writeRibbonGeometry(win, directory) {
  const file = path.join(directory, 'ribbontriever.pack');
  const bytes = fs.readFileSync(file);
  const start = 4 + bytes.readUInt32LE();
  const header = JSON.parse(bytes.toString('utf8', 4, start));
  const poses = path.join(directory, 'poses');
  const entries = {};
  for (const pose of pngFiles(poses).sort()) {
    const name = path.relative(poses, pose);
    const previous = header.poseGeometry[name];
    const { entry, compressed } = await frameArtwork(win, pose, previous?.layoutWidth);
    entries[name] = entry;
    fs.writeFileSync(pose + '.mask', compressed);
  }
  header.poseGeometry = entries;
  const json = Buffer.from(JSON.stringify(header));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(json.length);
  fs.writeFileSync(file + '.tmp', Buffer.concat([prefix, json, bytes.subarray(start)]));
  fs.renameSync(file + '.tmp', file);
  console.log('Prepared ribbon click masks for', Object.keys(entries).length, 'poses');
}

module.exports = { pngFiles, setupGeometry, frameArtwork, writeRibbonGeometry };
