const fs = require('fs').promises;
const path = require('path');
const { parseArchive, MAX_PACKAGE_BYTES } = require('./plugin-package-inspector');

async function extractPluginArchive(zipPath, tempRoot) {
  const stat = await fs.stat(zipPath);
  if (!stat.isFile() || stat.size > MAX_PACKAGE_BYTES) throw new Error('Plugin archive exceeds size limit');
  const files = parseArchive(await fs.readFile(zipPath));
  const manifests = [...files.keys()].filter(name => path.posix.basename(name) === 'plugin.json');
  if (manifests.length !== 1) throw new Error('Plugin archive must contain one plugin.json root');
  const manifest = manifests[0];
  JSON.parse(files.get(manifest).toString('utf8'));
  const destination = await fs.mkdtemp(path.join(tempRoot, 'codexomics-plugin-'));
  try {
    for (const [name, bytes] of files) {
      const filename = path.join(destination, name);
      await fs.mkdir(path.dirname(filename), { recursive: true });
      await fs.writeFile(filename, bytes, { flag: 'wx' });
    }
    return { success: true, extractPath: path.join(destination, path.posix.dirname(manifest)) };
  } catch (error) {
    await fs.rm(destination, { recursive: true, force: true });
    throw error;
  }
}
module.exports = { extractPluginArchive };
