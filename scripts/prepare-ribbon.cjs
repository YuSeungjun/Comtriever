// Local artwork build. The player receives ordinary, finished frames.
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { deflateSync, inflateSync } = require('node:zlib');
const { measureFrame } = require('../src/frame-geometry');
const { encodeMask } = require('../src/frame-mask');
const { transitionExposure } = require('./ribbon-transition-art.cjs');
const { poseTexture, drawPoseBow } = require('./ribbon-pose-art.cjs');
const { drawWalkBow, renderWalkJoin } = require('./ribbon-walk-art.cjs');

const root = path.resolve(__dirname, '..');
const local = path.join(root, 'local-assets');
const design = path.join(local, 'ribbon-design');
const destination = path.join(local, 'ribbontriever');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-bake-ribbon-'));
const stage = fs.mkdtempSync(path.join(local, '.ribbon-build-'));
app.setPath('userData', temp);
app.dock?.hide();

// Runs in Chromium's offline canvas during the art build. Registration uses
// the 168-unit reference board for every resolution; the neck rotates around the knot.
async function render(input, registration, crop, size, walkMark, extendMatte) {
  const img = new Image();
  img.src = input;
  await img.decode();
  const [cx, cy] = walkMark ?? registration;
  const scale = size / 168;
  const x = cx * scale - (crop?.[0] || 0), y = cy * scale - (crop ? crop[1] + 12 : 0);
  const maxWidth = crop ? crop[2] : size, maxHeight = crop ? crop[3] : size;
  const left = Math.max(0, 16 * Math.floor((x - 19 * scale) / 16));
  const top = Math.max(0, 16 * Math.floor((y - 17 * scale) / 16));
  const right = Math.min(maxWidth, 16 * Math.ceil((x + 16 * scale) / 16));
  const bottom = Math.min(maxHeight, 16 * Math.ceil((y + 11 * scale) / 16));
  const canvas = document.createElement('canvas');
  canvas.width = crop ? right - left : maxWidth;
  canvas.height = crop ? bottom - top : maxHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, crop ? -left : 0, crop ? -top : 0);
  ctx.globalCompositeOperation = 'source-atop';
  if (walkMark) window.drawWalkBow(ctx, walkMark, x - left, y - top, scale);
  else window.drawPoseBow(ctx, registration, x - (crop ? left : 0), y - (crop ? top : 0), scale);
  let matte;
  if (extendMatte) {
    const surface = document.createElement('canvas');
    surface.width = canvas.width;
    surface.height = canvas.height;
    const layer = surface.getContext('2d', { willReadFrequently: true });
    window.drawPoseBow(layer, registration, x - left, y - top, scale, true);
    const cloth = layer.getImageData(0, 0, surface.width, surface.height).data;
    layer.clearRect(0, 0, surface.width, surface.height);
    layer.drawImage(img, -left, -top - extendMatte);
    const mask = layer.getImageData(0, 0, surface.width, surface.height);
    const color = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let changed = false;
    for (let p = 0; p < cloth.length; p += 4) {
      const fur = mask.data[p] / 255;
      const fabric = cloth[p + 3] / 255 * (1 - fur);
      if (fabric < 1 / 255) continue;
      const alpha = fur + fabric;
      for (let c = 0; c < 3; c++) {
        color.data[p+c] = (color.data[p+c] * fur + cloth[p+c] * fabric) / alpha;
        mask.data[p+c] = 255 * alpha;
      }
      changed = true;
    }
    if (changed) {
      ctx.putImageData(color, 0, 0);
      layer.putImageData(mask, 0, 0);
      matte = surface.toDataURL('image/png').split(',')[1];
    }
  }
  return { left, top, matte, png: canvas.toDataURL('image/png').split(',')[1] };
}

// Keep the approved walking exposures pixel-identical when only another motion is
// rebaked. The source recording is checked separately; edited walk art uses the renderer.
function approvedWalkingJoins() {
  const metadata = path.join(design, 'approved-walk.json');
  if (!fs.existsSync(metadata)) return null;
  const record = JSON.parse(fs.readFileSync(metadata));
  const input = createHash('sha256').update(fs.readFileSync(path.join(design, 'walk-bow.png')))
    .update(fs.readFileSync(path.join(design, 'walk.json'))).update(drawWalkBow.toString()).digest('hex');
  if (input !== record.input) return null;
  const bytes = fs.readFileSync(path.join(design, 'approved-walk.pack'));
  if (createHash('sha256').update(bytes).digest('hex') !== record.sha) throw Error('승인한 걸음 전환 원본이 손상되었습니다.');
  return { bytes, frames: record.frames, slots: record.slots };
}

async function build() {
  const raw = fs.readFileSync(path.join(local, 'sunny-motion.pack'));
  if (createHash('sha256').update(raw).digest('hex') !== '6d2061cc2fa7c5b84aad875330114fb6eabd788da6aac899d45d4527b36a7715') throw Error('등록한 자세와 촬영 팩이 일치하지 않습니다.');
  const base = 4 + raw.readUInt32LE(0);
  const header = JSON.parse(raw.toString('utf8', 4, base));
  const marks = JSON.parse(fs.readFileSync(path.join(design,'registration.json')));
  const walkMarks = JSON.parse(fs.readFileSync(path.join(design, 'walk.json')));
  const walking = header.clips.walk;
  const originals = Object.fromEntries(Object.entries(header.clips).map(([name, clip]) => [name, clip.frames.slice()]));
  const originalWalk = originals.walk;
  const originalSitDown = header.clips.sitDown.frames.slice();
  if (walkMarks.length !== originalWalk.length) throw Error('걸음 자세 수가 일치하지 않습니다.');
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const run = source => win.webContents.executeJavaScript(source);
  const url = (type, bytes) => 'data:image/' + type + ';base64,' + bytes.toString('base64');
  await run('window.bow=new Image(); bow.src='+JSON.stringify(url('png',fs.readFileSync(path.join(design,'bow.png'))))+';bow.decode()');
  await run('window.renderBow=' + render.toString() + ';void 0');
  await run('window.walkBow=new Image();walkBow.src=' + JSON.stringify(url('png', fs.readFileSync(path.join(design, 'walk-bow.png')))) + ';walkBow.decode()');
  await run('window.drawWalkBow=' + drawWalkBow.toString() + ';window.renderWalkJoin=' + renderWalkJoin.toString() + ';void 0');
  await run('window.poseTexture=' + poseTexture.toString() + ';window.drawPoseBow=' + drawPoseBow.toString() + ';void 0');
  const paint = (...params) => run('renderBow(...' + JSON.stringify(params) + ')');
  const chunks = [];
  const remapped = new Map();
  const patch = path.join(temp, 'patch.jpg');
  let offset = 0;
  for (const [name, clip] of Object.entries(header.clips)) {
    const frames = [];
    if (marks.clips[name].length !== clip.frames.length) throw Error('촬영 프레임 개수 불일치: ' + name);
    for (const [i,[at,len]] of clip.frames.entries()) {
      if (!remapped.has(at)) {
        const jpeg = raw.subarray(base+at,base+at+len);
        const { left, top, png, matte } = await paint(url('jpeg',jpeg),marks.clips[name][i],clip.crop,840, name === 'walk' ? walkMarks[i] : null,
          name === 'sitDown' && i >= 12 && i <= 40 ? clip.maskAt : null);
        // Replace only MCU-aligned colour blocks. Copy the original JPEG's
        // remaining coefficients. The turning bow can extend the local matte as well.
        const patchPNG = path.join(temp, 'patch.png'), original = path.join(temp, 'photo.jpg');
        fs.writeFileSync(patchPNG, Buffer.from(png,'base64'));
        fs.writeFileSync(original, jpeg);
        execFileSync('magick',[patchPNG,'-sampling-factor','2x2','-quality','97',patch],{stdio:'ignore'});
        let baked = execFileSync('jpegtran',['-trim','-drop','+'+left+'+'+top,patch,original]);
        if (matte) {
          fs.writeFileSync(original, baked);
          fs.writeFileSync(patchPNG, Buffer.from(matte, 'base64'));
          execFileSync('magick', [patchPNG, '-sampling-factor', '2x2', '-quality', '100', patch]);
          baked = execFileSync('jpegtran', ['-trim', '-drop', '+'+left+'+'+(top+clip.maskAt), patch, original]);
        }
        remapped.set(at,[offset,baked.length]);
        chunks.push(baked); offset += baked.length;
      }
      frames.push(remapped.get(at));
    }
    clip.frames = frames;
  }
  const [x, y, w, h] = walking.crop;
  const joins = { crop: [x - 16, y, w + 32, h], maskAt: h, frames: [], slots: [] };
  const joinImages = [];
  let joinOffset = 0;
  const uniqueJoins = new Map();
  const photograph = (index, frames = originalWalk) => {
    const [at, length] = frames[index];
    return url('jpeg', raw.subarray(base + at, base + at + length));
  };
  const appendJoin = async (args, compact = false) => {
    let png = Buffer.from(await run('renderWalkJoin(...' + JSON.stringify(args) + ')'), 'base64');
    if (compact) {
      // Both colour and matte planes are opaque. Store the seating joins as lossless
      // RGB to fit in the same streamed artwork budget as the walking pack.
      const file = path.join(temp, 'settling.png');
      fs.writeFileSync(file, png);
      png = execFileSync('magick', [file, '-alpha', 'off', '-strip', '-define', 'png:include-chunk=sRGB',
        '-define', 'png:color-type=2', '-define', 'png:compression-level=8', 'png:-']);
    }
    const slot = joins.frames.length;
    joins.frames.push([joinOffset, png.length]);
    joinImages.push(png);
    joinOffset += png.length;
    return slot;
  };
  const approved = approvedWalkingJoins();
  if (approved) {
    joins.frames = approved.frames.slice();
    joins.slots = approved.slots;
    joinImages.push(approved.bytes);
    joinOffset = approved.bytes.length;
  } else {
    for (const [first, , second, shift, opacity] of header.photo.script) {
      if (second === undefined) {
        joins.slots.push(-1);
        continue;
      }
      const key = [first, second, shift, opacity].join(',');
      if (!uniqueJoins.has(key)) {
        const mark = walkMarks[first].map((value, i) => {
          const other = walkMarks[second][i] + (i === 0 ? shift * 168 / 140 : 0);
          return value + (other - value) * opacity;
        });
        const args = [photograph(first), photograph(second), walking.crop, walking.maskAt, shift, opacity, mark];
        uniqueJoins.set(key, await appendJoin(args));
      }
      joins.slots.push(uniqueJoins.get(key));
    }
  }
  // The first three seated frames overlap a different final stride at each authored exit.
  // Retain their world-space offset and opacity, with one bow on the blended throat.
  joins.settle = [];
  const seat = header.clips.sitDown;
  for (const [exit, shift] of header.photo.exits) {
    const start = joins.frames.length;
    for (let i = 0; i < 3 && exit + i + 1 < originalWalk.length; i++) {
      const next = exit + i + 1, opacity = (3 - i) / 4;
      const side = walkMarks[next];
      const walkPose = [side[0] - shift * 168 / 140, side[1], 1, side[2], 0, side[3], side[4], 1];
      const mark = marks.clips.sitDown[i].map((v, j) => v + (walkPose[j] - v) * opacity);
      const args = [photograph(i, originalSitDown), photograph(next), walking.crop, walking.maskAt,
        -shift, opacity, mark, { crop: seat.crop, maskAt: seat.maskAt }];
      await appendJoin(args, true);
    }
    joins.settle.push([exit, start]);
  }
  if (joinOffset > 64 * 1024 * 1024) throw Error('합성한 전환 팩이 용량 제한을 넘었습니다.');
  const joinBytes = Buffer.concat(joinImages);
  joins.file = 'walk-joins-' + createHash('sha256').update(joinBytes).digest('hex').slice(0, 32) + '.pack';
  fs.mkdirSync(path.join(stage, 'poses'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'poses', joins.file), joinBytes);
  header.clips.walkJoin = joins;
  const poseHash = createHash('sha256');
  const photoDirectory = path.join(root, 'src/assets/poses/sunny');
  const tracks = JSON.parse(fs.readFileSync(path.join(design, 'transition-motion.json')));
  await run('window.transitionExposure=' + transitionExposure.toString() + ';void 0');
  const rebuilt = new Map();
  function endpoint(key) {
    if (key === 'sit' || key.startsWith('walk-')) {
      const side = key !== 'sit', name = side ? 'walk' : 'sit';
      const index = side ? Number(key.slice(5)) : header.photo.rest;
      const { crop, maskAt } = header.clips[name];
      const w = walkMarks[index];
      return { photo: { url: photograph(index, originals[name]), crop, maskAt },
        mark: side ? [w[0], w[1], 1, w[2], 0, w[3], w[4], 1] : marks.clips.sit[index] };
    }
    return { photo: { url: url('png', fs.readFileSync(path.join(photoDirectory, key+'.png'))) }, mark: marks.poses[key] };
  }
  for (const [pair, fields] of Object.entries(tracks)) {
    const [first, last] = pair.split('>');
    const a = endpoint(first), b = endpoint(last);
    const nodMiddle = first === 'nod-2';
    const phases = nodMiddle ? [.5] : [.25, .5, .75];
    const action = last.slice(0, -2);
    const planted = first.startsWith('walk-') && first !== 'walk-0';
    const prefix = nodMiddle ? 'motion/nod-middle' : planted ? 'motion/plant-'+first.slice(5)+'-'+action : action+'-entry';
    const flow = fields.map(field => {
      const bytes = inflateSync(Buffer.from(field, 'base64'));
      if (bytes.length !== 85*85*4) throw Error('Invalid registration grid: '+pair);
      return bytes.toString('base64');
    });
    const exposures = await run('transitionExposure(...'+JSON.stringify([a.photo, b.photo, flow, phases, first === 'sit'])+')');
    for (const [i, t] of phases.entries()) {
      const name = prefix+'-'+(i+1);
      const mark = Array.from({ length: 9 }, (_, j) => (a.mark[j] ?? 0)*(1-t) + (b.mark[j] ?? 0)*t);
      if (nodMiddle) {
        // Corresponding points along the near ear, jaw and muzzle. The lowest
        // photograph has one extra point on the far side of the cheek.
        const lower = b.mark[9].filter((_, index) => index !== 10);
        mark[9] = a.mark[9].map((pt,j) => pt.map((v,c) => v*(1-t)+lower[j][c]*t));
      }
      marks.poses[name] = mark;
      rebuilt.set(name, Buffer.from(exposures[i], 'base64'));
    }
  }
  header.poseGeometry = {};
  for (const [name, registration] of Object.entries(marks.poses)) {
    const source = rebuilt.get(name) ?? fs.readFileSync(path.join(photoDirectory,name+'.png'));
    const { png } = await paint(url('png',source),registration,null,source.readUInt32BE(16));
    const file = path.join(stage,'poses',name+'.png');
    fs.mkdirSync(path.dirname(file),{recursive:true});
    // Canvas tags its PNG as sRGB. Match the untagged source photography so a
    // color-managed display uses the same interpretation on both sides of a cut.
    const baked = Buffer.from(png,'base64');
    const pngChunks = [baked.subarray(0, 8)];
    for (let at = 8; at < baked.length;) {
      const end = at + 12 + baked.readUInt32BE(at);
      if (baked.toString('ascii',at+4,at+8) !== 'sRGB') pngChunks.push(baked.subarray(at, end));
      at = end;
    }
    const pose = Buffer.concat(pngChunks);
    fs.writeFileSync(file, pose);
    if (rebuilt.has(name)) {
      const img = nativeImage.createFromBuffer(pose);
      const { width, height } = img.getSize();
      const pixels = img.toBitmap();
      const alpha = (x, y) => pixels[(y * width + x) * 4 + 3];
      const geometry = measureFrame(width, height, alpha);
      const runs = encodeMask(width, height, alpha);
      fs.writeFileSync(file+'.mask', deflateSync(Buffer.from(runs.buffer)));
      header.poseGeometry[name+'.png'] = { geometry, width, height };
    }
    poseHash.update(name).update('\0').update(pose);
  }
  // The cache key also covers PNG-only revisions, including walking in-betweens.
  header.design = 'ribbontriever-v1';
  header.posesHash = poseHash.digest('hex');
  const json = Buffer.from(JSON.stringify(header));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(json.length);
  fs.writeFileSync(path.join(stage, 'sunny.pack'), Buffer.concat([prefix, json, ...chunks]));
  const backup = stage+'-previous';
  if (fs.existsSync(destination)) fs.renameSync(destination,backup);
  try { fs.renameSync(stage,destination); }
  catch (error) { if (fs.existsSync(backup)) fs.renameSync(backup,destination); throw error; }
  fs.rmSync(backup,{recursive:true,force:true});
  console.log('Baked', remapped.size,'photographs and',Object.keys(marks.poses).length,'poses into',destination);
  win.destroy();
}

app.whenReady().then(build).then(()=>finish(0),error=>{console.error(error);finish(1)});
function finish(code) {
  fs.rmSync(stage,{recursive:true,force:true});
  fs.rmSync(temp,{recursive:true,force:true});
  app.exit(code);
}
