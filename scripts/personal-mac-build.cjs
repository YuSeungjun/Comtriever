const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../package.json');
const { DEVELOPMENT_PACK } = require('../src/sunny-pack');

const candidates = process.env.COMTRIEVER_SUNNY_PACK
  ? [path.resolve(process.env.COMTRIEVER_SUNNY_PACK)]
  : [DEVELOPMENT_PACK, path.join(__dirname, '../build/retrievers/sunny.pack')];
const pack = candidates.find(file => fs.existsSync(file));
if (!pack) throw new Error('개인용 빌드에 넣을 sunny.pack 경로를 COMTRIEVER_SUNNY_PACK으로 지정해 주세요.');

module.exports = {
  ...build,
  artifactName: 'Comtriever-${version}-personal.${ext}',
  directories: { ...build.directories, output: 'dist/personal' },
  extraResources: [...build.extraResources, { from: pack, to: 'retrievers/sunny.pack' }],
  forceCodeSigning: false,
  mac: { ...build.mac, identity: '-', notarize: false, hardenedRuntime: false },
};
