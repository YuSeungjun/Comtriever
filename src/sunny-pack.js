// Bisqit stores each cropped RGB frame and its grayscale matte in one JPEG.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { crc32, deflate, inflate } = require('node:zlib');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const compress = promisify(deflate);
const unpackMask = promisify(inflate);
const { app, nativeImage } = require('electron');
const { readGait } = require('./sunny-gait');
const { measureFrame } = require('./frame-geometry');
const { encodeMask } = require('./frame-mask');
const { cachedPhoto } = require('./sunny-frame-cache');
const { packagedFrame } = require('./packaged-frame');

const MOTION_CLIPS = ['walk', 'rise', 'sitDown', 'sit', 'lieDown', 'jump', 'greet'];
const CLIPS = [...MOTION_CLIPS, 'trot'];
const COMPACT_PACK = path.join(__dirname, '../local-assets/sunny-motion.pack');
const ribbonPack = path.join(__dirname, '../local-assets/ribbontriever/sunny.pack');
const DEVELOPMENT_PACK = fs.existsSync(ribbonPack) ? ribbonPack : COMPACT_PACK;
const WANDER_CLIPS = new Set(['sit', 'rise', 'walk', 'walkJoin', 'sitDown']);
const EDGE = 840;
const FRAME_CACHE_SIZE = 48;
const PACK_LIMIT = 64 * 1024 * 1024;
// These in-betweens are registered to the crop and paws in this particular recording.
const SETTLE_PACKS = new Set([
  '1e38d0cc799ae13e123fe77a564967d072432242f7bdd651e39f4fb614634a80', // Original recording.
  '6d2061cc2fa7c5b84aad875330114fb6eabd788da6aac899d45d4527b36a7715', // Same seven motions, compacted.
]);
const SETTLE_FRAMES = new Set([4, 7, 10]);

function readSunny(file, cachePath = file) {
  if (fs.statSync(file).size > PACK_LIMIT) throw Error('써니 파일이 너무 큽니다.');
  const bytes = fs.readFileSync(file);
  const headerLength = bytes.readUInt32LE(0);
  if (headerLength > 1024 * 1024 || headerLength + 4 >= bytes.length) throw Error('잘못된 써니 헤더');
  const base = headerLength + 4;
  const header = JSON.parse(bytes.toString('utf8', 4, base));
  if (header.width !== 840 || header.height !== 780) throw Error('지원하지 않는 써니 프레임 크기');
  // The compact pack omits the unused trot alias. Keep its URL working.
  header.clips.trot ??= header.clips.walk;
  const poseDirectory = header.design === 'ribbontriever-v1' ? path.join(path.dirname(file), 'poses') : null;
  let joinFile, joinSize;
  if (header.clips.walkJoin) {
    const name = header.clips.walkJoin.file;
    if (!poseDirectory || !/^walk-joins-[0-9a-f]{32}\.pack$/.test(name)) throw Error('잘못된 걷기 전환 파일');
    joinFile = path.join(poseDirectory, name);
    joinSize = fs.statSync(joinFile).size;
    if (joinSize > PACK_LIMIT) throw Error('걷기 전환 파일이 너무 큽니다.');
  }
  const clipNames = header.clips.walkJoin ? [...CLIPS, 'walkJoin'] : CLIPS;
  for (const name of clipNames) {
    const { frames, crop, maskAt } = header.clips[name];
    if (!Array.isArray(crop) || crop.length !== 4 || !crop.every(Number.isInteger) ||
        !Array.isArray(frames) || !frames.length || frames.length > 2000) throw Error('잘못된 써니 클립');
    const [x, y, w, h] = crop;
    if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > header.width || y + h > header.height ||
        !Number.isInteger(maskAt) || maskAt < h || maskAt > header.height + 32) throw Error('잘못된 써니 마스크');
    for (const [offset, size] of frames) {
      const length = name === 'walkJoin' ? joinSize : bytes.length - base;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 8 ||
          offset + size > length) throw Error('손상된 써니 프레임');
      if (name !== 'walkJoin' && (bytes.readUInt16BE(base + offset) !== 0xffd8 ||
          bytes.readUInt16BE(base + offset + size - 2) !== 0xffd9)) throw Error('손상된 써니 프레임');
    }
  }
  const seated = header.photo?.seated ?? header.clips.sit.box?.[3] ?? 79.67;
  const rest = header.photo?.rest ?? 0;
  const asleep = header.photo?.asleep ?? header.clips.lieDown.frames.length - 1;
  if (!Number.isFinite(seated) || seated <= 0 || seated > header.height / 6 ||
      !Number.isInteger(rest) || !header.clips.sit.frames[rest] ||
      !Number.isInteger(asleep) || !header.clips.lieDown.frames[asleep]) throw Error('잘못된 써니 휴식 자세');
  const fingerprint = createHash('sha256').update(bytes).digest();
  if (poseDirectory && !fs.existsSync(path.join(poseDirectory, 'motion', 'settle-step-4.png'))) throw Error('리본트리버 자세 파일을 찾지 못했습니다.');
  const hasSettleFrames = Boolean(poseDirectory) || SETTLE_PACKS.has(fingerprint.toString('hex'));
  return { bytes, base, clips: header.clips, joinFile, seated, rest, asleep, gait: readGait(header.photo, header.clips), cache: new Map(),
    fingerprint, hasSettleFrames, poseDirectory, poseGeometry: poseDirectory ? header.poseGeometry : null, photoHost: 'photo.' + fingerprint.toString('hex').slice(0, 32) + (hasSettleFrames ? '.settle1' : ''),
    frameDirectory: cachePath + '.frames-v1' };
}

async function sunnyPoseInfo(pack, name) {
  const entry = pack.poseGeometry?.[name];
  if (!entry) return packagedFrame('./assets/poses/sunny/' + name);
  const compressed = await fs.promises.readFile(path.join(pack.poseDirectory, name + '.mask'));
  const bytes = await unpackMask(compressed);
  const runs = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  return { geometry: entry.geometry, mask: { x: 0, y: 0, width: entry.width, height: entry.height, runs } };
}

function installedPack(bundle) {
  return path.join(bundle, 'Contents', 'Resources', 'Dogs', 'sunny.pack');
}

function importSunny(bundle, cachePath) {
  const pack = readSunny(installedPack(bundle), cachePath);
  // Decode a frame before replacing a previously usable local copy.
  decodePhoto(pack, pack.clips.sit, pack.clips.sit.frames[0]);
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath + '.tmp', pack.bytes);
  fs.renameSync(cachePath + '.tmp', cachePath);
  return pack;
}

function loadSunny(cachePath, bundles = ['/Applications/Bisqit.app', path.join(os.homedir(), 'Applications', 'Bisqit.app')],
  bundledFile = app?.isPackaged ? path.join(process.resourcesPath, 'retrievers', 'sunny.pack') : DEVELOPMENT_PACK) {
  const sources = bundledFile === DEVELOPMENT_PACK ? [bundledFile, COMPACT_PACK, cachePath] : [bundledFile, cachePath];
  for (const file of sources) {
    if (!file) continue;
    try {
      const pack = readSunny(file, cachePath);
      decodePhoto(pack, pack.clips.sit, pack.clips.sit.frames[0]);
      return pack;
    } catch { /* Try the next source if this copy is missing or damaged. */ }
  }
  for (const bundle of bundles) {
    try { return importSunny(bundle, cachePath); } catch { /* Optional skin. */ }
  }
  return null;
}

function decodePhoto(pack, clip, [offset, length], extraBytes) {
  const image = nativeImage.createFromBuffer(extraBytes ?? pack.bytes.subarray(pack.base + offset, pack.base + offset + length));
  const [, , width, height] = clip.crop;
  if (image.isEmpty() || image.getSize().width !== width || image.getSize().height !== clip.maskAt + height) {
    throw Error('손상된 써니 이미지');
  }
  return image.toBitmap();
}

function pngChunk(type, data) {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

// Single 8-bit RGBA image with a zero filter byte before each scanline.
// zlib compresses on its worker pool while Electron continues drawing and handling input.
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = pngChunk('IEND', Buffer.alloc(0));

// Sit photographs share a crop. Feather the moving region into the original
// posture in both the color and matte planes so the outline stays continuous.
function keepSeatedPose(moving, base, clip, top) {
  const width = clip.crop[2], height = clip.crop[3];
  const stride = width * 4;
  for (let row = 0; row < height; row++) {
    const y = top + row;
    const weight = (478 - y) / 32;
    if (weight >= 1) continue;
    for (const plane of [0, clip.maskAt]) {
      const offset = (plane + row) * stride;
      if (weight <= 0) {
        base.copy(moving, offset, offset, offset + stride);
      } else {
        for (let i = offset; i < offset + stride; i++) moving[i] = Math.round(base[i] + (moving[i] - base[i]) * weight);
      }
    }
  }
}

async function settleFrame(pack, clip, index, cropped) {
  const source = './assets/poses/sunny/motion/settle-step-' + index + '.png';
  const file = pack.poseDirectory ? path.join(pack.poseDirectory, 'motion', 'settle-step-' + index + '.png') : path.join(__dirname, source);
  const [png, info] = await Promise.all([fs.promises.readFile(file), packagedFrame(source)]);
  const [x, y, width, height] = clip.crop;
  // Baked PNGs and their masks use the full artboard. Decode only the occupied
  // rectangle for the walking canvas, just like the neighboring recorded frames.
  const view = cropped ? { x, y: Math.round(EDGE * 0.91) + y - 752, width, height, edge: EDGE, fromArtboard: true } : null;
  return { png, ...info, view };
}

async function encodeFrame(pack, clip, range, bodyRange, cropped) {
  let extraBytes;
  if (clip === pack.clips.walkJoin) {
    // Keep only the chosen join resident. Opening on demand also lets the OS release
    // resources when a play session ends or a local pack is replaced.
    const [offset, size] = range;
    const file = await fs.promises.open(pack.joinFile, 'r');
    try {
      extraBytes = Buffer.allocUnsafe(size);
      let done = 0;
      while (done < size) {
        const { bytesRead } = await file.read(extraBytes, done, size - done, offset + done);
        if (!bytesRead) throw Error('손상된 걷기 전환 프레임');
        done += bytesRead;
      }
    } finally { await file.close(); }
  }
  const data = decodePhoto(pack, clip, range, extraBytes);
  const [x, y, width, height] = clip.crop;
  const matteOffset = 4 * width * clip.maskAt;
  // Keep the original pixels. Both photographic and illustrated actions plant their paws at 91%.
  const top = Math.round(EDGE * 0.91) + y - 752;
  if (bodyRange) keepSeatedPose(data, decodePhoto(pack, clip, bodyRange), clip, top);
  // Leave transparent texels for filtering. Even edges keep the 2:1 layout
  // sampling grid registered to the full artboard, including its odd crop offsets.
  const left = cropped ? Math.max(0, 2 * Math.floor((x - 1) / 2)) : 0;
  const upper = cropped ? Math.max(0, 2 * Math.floor((top - 1) / 2)) : 0;
  const right = cropped ? Math.min(EDGE, 2 * Math.ceil((x + width + 1) / 2)) : EDGE;
  const bottom = cropped ? Math.min(EDGE, 2 * Math.ceil((top + height + 1) / 2)) : EDGE;
  const storedWidth = right - left, storedHeight = bottom - upper;
  const stride = 1 + storedWidth * 4;
  const pixels = Buffer.alloc(storedHeight * stride);
  for (let row = 0; row < height; row++) {
    let dest = (top - upper + row) * stride + 1 + (x - left) * 4;
    for (let col = 0; col < width; col++, dest += 4) {
      const src = 4 * (row * width + col);
      const alpha = data[src + matteOffset];
      if (alpha < 8) continue;
      pixels[dest] = data[src + 2];
      pixels[dest + 1] = data[src + 1];
      pixels[dest + 2] = data[src];
      pixels[dest + 3] = alpha;
    }
  }
  const compressed = await compress(pixels, { level: 1 });
  // The layout samples the final 840px alpha plane at half size. Include the
  // filter byte at the start of each PNG row and sample the four source pixels.
  const geometry = measureFrame(EDGE / 2, EDGE / 2, (x, y) => {
    const col = x * 2 - left, row = y * 2 - upper;
    if (col < 0 || row < 0 || col >= storedWidth || row >= storedHeight) return 0;
    const at = row * stride + col * 4 + 4;
    const sum = pixels[at] + pixels[at + 4] + pixels[at + stride] + pixels[at + stride + 4];
    return sum >> 2; // Skia truncates the box average for an exact 2:1 reduction.
  });
  const runs = encodeMask(width, height, (col, row) => pixels[(top - upper + row) * stride + 4 + (x - left + col) * 4]);
  const mask = { x, y: top, width, height, runs };
  const dimensions = Buffer.alloc(13);
  dimensions.writeUInt32BE(storedWidth);
  dimensions.writeUInt32BE(storedHeight, 4);
  dimensions[8] = 8;
  dimensions[9] = 6;
  const view = cropped ? { x: left, y: upper, width: storedWidth, height: storedHeight, edge: EDGE } : null;
  return { png: Buffer.concat([pngSignature, pngChunk('IHDR', dimensions), pngChunk('IDAT', compressed), pngEnd]), geometry, mask, view };
}

function packedFrame(pack, name, index, bodyIndex, forPet = false) {
  if ((!CLIPS.includes(name) && !(name === 'walkJoin' && pack.clips.walkJoin)) || !Number.isInteger(index)) return null;
  const clip = pack.clips[name];
  const range = clip.frames[index];
  if (!range) return null;
  const bodyRange = clip.frames[bodyIndex];
  if (bodyIndex !== undefined && (name !== 'sit' || !Number.isInteger(bodyIndex) || !bodyRange)) return null;
  const cropped = forPet && WANDER_CLIPS.has(name);
  const key = [name, index, bodyIndex ?? '', cropped ? 'crop' : 'full'].join(':');
  if (!pack.cache.has(key)) {
    if (pack.cache.size >= FRAME_CACHE_SIZE) pack.cache.delete(pack.cache.keys().next().value);
    let frame;
    if (pack.hasSettleFrames && name === 'sitDown' && SETTLE_FRAMES.has(index)) {
      frame = settleFrame(pack, clip, index, cropped);
    } else {
      const create = () => encodeFrame(pack, clip, range, bodyRange, cropped);
      frame = cropped && !bodyRange ? cachedPhoto(pack, name, index, create) : create();
    }
    pack.cache.set(key, frame);
    frame.catch(() => { if (pack.cache.get(key) === frame) pack.cache.delete(key); });
  }
  return pack.cache.get(key);
}

module.exports = { sunnyPoseInfo, MOTION_CLIPS, COMPACT_PACK, DEVELOPMENT_PACK, loadSunny, importSunny, packedFrame };
