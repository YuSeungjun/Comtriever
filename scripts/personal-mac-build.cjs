const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../package.json');
const { DEVELOPMENT_PACK } = require('../src/sunny-pack');

const pack = process.env.COMTRIEVER_RIBBON_PACK ? path.resolve(process.env.COMTRIEVER_RIBBON_PACK) : DEVELOPMENT_PACK;
const bytes = fs.readFileSync(pack);
const header = JSON.parse(bytes.toString('utf8', 4, 4 + bytes.readUInt32LE(0)));
const poses = path.join(path.dirname(pack), 'poses');
if (header.design !== 'ribbontriever-v1' || !fs.existsSync(poses)) throw Error('리본트리버 팩과 poses 폴더가 필요합니다.');
const photos = [{ from: pack, to: 'retrievers/ribbontriever.pack' }, { from: poses, to: 'retrievers/poses' }];

module.exports = {
  ...build,
  artifactName: 'Comtriever-${version}-personal.${ext}',
  directories: { ...build.directories, output: 'dist/personal' },
  extraResources: [...build.extraResources.filter(resource => resource.to !== 'retrievers'), ...photos],
  forceCodeSigning: false,
  mac: { ...build.mac, identity: '-', notarize: false, hardenedRuntime: false },
};
