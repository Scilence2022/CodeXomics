'use strict';
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const { statement } = require('../packages/marketplace-server/publisher');
const { inspectPluginPackage } = require('../src/main/plugin-package-inspector');

async function publish([endpoint, publisherId, keyFile, archive]) {
  if (!archive) {
    throw new Error('Usage: node scripts/publish-plugin.js <api-base> <publisher-id> <private-key.pem> <package.zip>');
  }
  const url = new URL(endpoint.replace(/\/$/, '') + '/plugins/submit');
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  ) {
    throw new Error('HTTPS required');
  }
  const data = await fs.readFile(archive);
  const zip = new AdmZip(data);
  const metadata = JSON.parse(zip.readAsText(zip.getEntry('plugin.json') || 'manifest.json'));
  const { id, version } = metadata;
  inspectPluginPackage({ data, pluginId: id, version });
  const key = crypto.createPrivateKey(await fs.readFile(keyFile));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 key required');
  const digest = crypto.createHash('sha256').update(data).digest('hex');
  const signature = crypto.sign(null, statement(publisherId, id, version, digest), key).toString('base64');
  const form = new FormData();
  form.append('metadata', JSON.stringify({ ...metadata, publisherId, signature }));
  form.append('files', new Blob([data]), 'plugin.zip');
  const response = await fetch(url, {
    method: 'POST',
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || body.error || 'Submission failed');
  console.log(JSON.stringify(body.data));
}
if (require.main === module) {
  publish(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = publish;
