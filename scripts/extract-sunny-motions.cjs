const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { MOTION_CLIPS } = require('../src/sunny-pack');

const COMPACT_PACK = path.join(__dirname, '../local-assets/sunny-motion.pack');

// Frame indices carry timing, foot placement and sit-down transitions. Share
// identical JPEG payloads but preserve every index in every motion.
function extractMotions(bytes) {
  const base = 4 + bytes.readUInt32LE(0);
  if (base > bytes.length || base > 1024 * 1024 + 4) throw Error('잘못된 촬영 팩 헤더');
  const { width, height, clips, photo } = JSON.parse(bytes.toString('utf8', 4, base));
  const header = { width, height, clips: {}, photo: {} };
  for (const key of ['seated', 'rest', 'asleep', 'riseSteps', 'sitSteps', 'script', 'exits', 'stopFrom']) {
    header.photo[key] = photo[key];
  }
  const chunks = [], ranges = new Map();
  let length = 0;
  for (const name of MOTION_CLIPS) {
    const { frames, crop, maskAt } = clips[name];
    const remapped = frames.map(([offset, size]) => {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 4 ||
          base + offset + size > bytes.length) throw Error('잘못된 프레임 위치: ' + name);
      const jpeg = bytes.subarray(base + offset, base + offset + size);
      if (jpeg.readUInt16BE(0) !== 0xffd8 || jpeg.readUInt16BE(size - 2) !== 0xffd9) throw Error('손상된 JPEG: ' + name);
      const hash = createHash('sha256').update(jpeg).digest('hex');
      if (!ranges.has(hash)) {
        ranges.set(hash, [length, size]);
        chunks.push(jpeg);
        length += size;
      }
      return ranges.get(hash);
    });
    header.clips[name] = { crop, maskAt, frames: remapped };
  }
  const json = Buffer.from(JSON.stringify(header));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(json.length);
  return Buffer.concat([prefix, json, ...chunks]);
}

if (require.main === module) {
  const source = process.argv[2];
  if (!source) throw Error('원본 sunny.pack 경로를 지정해 주세요.');
  if (fs.statSync(source).size > 64 * 1024 * 1024) throw Error('써니 파일이 너무 큽니다.');
  const result = extractMotions(fs.readFileSync(source));
  fs.mkdirSync(path.dirname(COMPACT_PACK), { recursive: true });
  const temporary = COMPACT_PACK + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, result);
    fs.renameSync(temporary, COMPACT_PACK);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  console.log(COMPACT_PACK, result.length + ' bytes');
}
