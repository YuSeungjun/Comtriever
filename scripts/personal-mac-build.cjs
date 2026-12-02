const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../package.json');

const pack = process.env.COMTRIEVER_SUNNY_PACK
  ? path.resolve(process.env.COMTRIEVER_SUNNY_PACK)
  : path.join(__dirname, '../build/retrievers/sunny.pack');
if (!fs.existsSync(pack)) throw new Error('개인용 빌드에 넣을 sunny.pack 경로를 COMTRIEVER_SUNNY_PACK으로 지정해 주세요.');

module.exports = {
  ...build,
  artifactName: 'Comtriever-${version}-personal.${ext}',
  directories: { ...build.directories, output: 'dist/personal' },
  extraResources: [...build.extraResources, { from: pack, to: 'retrievers/sunny.pack' }],
  forceCodeSigning: false,
  mac: { ...build.mac, identity: '-', notarize: false, hardenedRuntime: false },
};
