const fs = require('node:fs');
const path = require('node:path');
const { inflate } = require('node:zlib');
const { promisify } = require('node:util');
const index = require('./assets/frame-geometry.json');
const unpack = promisify(inflate);
let masks;

async function packagedFrame(source) {
  if (!Object.hasOwn(index, source)) return null;
  const { geometry, width, height, offset, length } = index[source];
  masks ??= fs.readFileSync(path.join(__dirname, 'assets/frame-masks.bin'));
  const bytes = await unpack(masks.subarray(offset, offset + length));
  const runs = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  return { geometry, mask: { x: 0, y: 0, width, height, runs } };
}

module.exports = { packagedFrame };
