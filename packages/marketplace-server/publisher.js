'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');

function statement(publisher, id, version, digest) {
  return Buffer.from(JSON.stringify(['codexomics-release-v1', publisher, id, version, digest]));
}

async function authenticate(release, current, file, allowUnsigned) {
  const { publisherId, signature, id, version, packageSha256 } = release;
  const reject = () => {
    throw Object.assign(new Error('Publisher not authorized for this release'), { statusCode: 403 });
  };
  if (current?.publisherId && current.publisherId !== publisherId) reject();
  if (!file && allowUnsigned && publisherId === undefined && signature === undefined) return;
  if (
    !file ||
    typeof publisherId !== 'string' ||
    !/^[a-z0-9_-]{1,64}$/.test(publisherId) ||
    typeof signature !== 'string' ||
    !/^[a-zA-Z0-9+/]{86}==$/.test(signature)
  )
    reject();
  // Re-read at approval so removing an authorization also cancels pending submissions.
  let publishers;
  try {
    publishers = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!publishers || typeof publishers !== 'object' || Array.isArray(publishers)) reject();
  } catch {
    throw Object.assign(new Error('Publisher directory unavailable'), { statusCode: 503 });
  }
  const owners = Object.entries(publishers).filter(
    ([, entry]) => Array.isArray(entry?.plugins) && entry.plugins.includes(id)
  );
  if (owners.length !== 1 || owners[0][0] !== publisherId) reject();
  let key;
  try {
    const pem = owners[0][1].publicKey;
    if (typeof pem !== 'string' || !pem.startsWith('-----BEGIN PUBLIC KEY-----')) reject();
    key = crypto.createPublicKey(pem);
  } catch {
    reject();
  }
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !crypto.verify(null, statement(publisherId, id, version, packageSha256), key, Buffer.from(signature, 'base64'))
  )
    reject();
}
module.exports = { statement, authenticate };
