const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../package.json');
const { DEVELOPMENT_PACK } = require('../src/sunny-pack');

const candidates = process.env.COMTRIEVER_SUNNY_PACK
  ? [path.resolve(process.env.COMTRIEVER_SUNNY_PACK)]
  : [DEVELOPMENT_PACK, path.join(__dirname, '../build/retrievers/sunny.pack')];
const pack = candidates.find(file => fs.existsSync(file));
if (!pack) throw new Error('개인용 빌드에 넣을 sunny.pack 경로를 COMTRIEVER_SUNNY_PACK으로 지정해 주세요.');
const photos = [{ from: pack, to: 'retrievers/sunny.pack' }];
const bytes = fs.readFileSync(pack);
const header = JSON.parse(bytes.toString('utf8', 4, 4 + bytes.readUInt32LE(0)));
if (header.design === 'ribbontriever-v1') {
  const poses = path.join(path.dirname(pack), 'poses');
  if (!fs.existsSync(poses)) throw new Error('리본트리버 팩 옆의 poses 폴더를 찾지 못했습니다.');
  photos.push({ from: poses, to: 'retrievers/poses' });
}

module.exports = {
  ...build,
  artifactName: 'Comtriever-${version}-personal.${ext}',
  directories: { ...build.directories, output: 'dist/personal' },
  extraResources: [...build.extraResources.filter(resource => resource.to !== 'retrievers'), ...photos],
  forceCodeSigning: false,
  mac: { ...build.mac, identity: '-', notarize: false, hardenedRuntime: false },
};
