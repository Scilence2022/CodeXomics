'use strict';
const { BigWig } = require('@gmod/bbi');
const { LocalFile } = require('generic-filehandle2');

// The IPC handler owns sender and path authorization.
async function readBigWig(filePath, region) {
  const filehandle = new LocalFile(filePath);
  try {
    const reader = new BigWig({ filehandle });
    const header = await reader.getHeader();
    if (header.fileType !== 'bigwig') throw new Error('Expected a BigWig file');
    if (region === undefined) return { references: header.refsByNumber.length };
    const { chromosome, start, end } = region;
    if (typeof chromosome !== 'string' || !Object.hasOwn(header.refsByName, chromosome)) {
      throw new Error('Unknown BigWig chromosome');
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
      throw new Error('Invalid BigWig interval');
    }
    const features = await reader.getFeatures(chromosome, start, end, { scale: 1 });
    return features.map(({ start, end, score }) => ({ start, end, value: score }));
  } finally {
    await filehandle.close();
  }
}
module.exports = { readBigWig };
