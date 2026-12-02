const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { serialize, deserialize } = require('node:v8');
const { crc32 } = require('node:zlib');

// Each entry replaces one clip/index, including after a pack change. The fingerprint
// identifies its source and the checksum covers the PNG, layout and alpha runs together.
async function cachedPhoto(pack, name, index, create) {
  const file = path.join(pack.frameDirectory, name + '-' + index);
  const hash = pack.fingerprint;
  try {
    const data = await fs.readFile(file);
    const record = data.subarray(hash.length + 4);
    if (data.subarray(0, hash.length).equals(hash) && data.readUInt32LE(hash.length) === crc32(record)) {
      const frame = deserialize(record);
      const runs = frame.mask.runs;
      // IPC copies the backing buffer. A deserialized view can share the entire PNG record.
      if (runs.byteLength !== runs.buffer.byteLength) frame.mask.runs = runs.slice();
      return frame;
    }
  } catch { /* First visit, a damaged entry or a different serialization version. */ }

  const frame = await create();
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.mkdir(pack.frameDirectory, { recursive: true });
    const record = serialize(frame);
    const checksum = Buffer.allocUnsafe(4);
    checksum.writeUInt32LE(crc32(record));
    await fs.writeFile(temporary, Buffer.concat([hash, checksum, record]));
    await fs.rename(temporary, file);
  } catch {
    await fs.rm(temporary, { force: true }).catch(() => {});
    // An unwritable or full disk still allows this frame to play.
  }
  return frame;
}

module.exports = { cachedPhoto };
