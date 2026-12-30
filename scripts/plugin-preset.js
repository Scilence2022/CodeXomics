'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { inspectPluginPackage } = require('../src/main/plugin-package-inspector');
const readTrackPresets = require('../src/shared/plugin-track-presets');
const readUiThemes = require('../src/shared/plugin-ui-themes');

async function main([command, dir, output]) {
  if (!dir || !['create', 'validate', 'preview', 'pack'].includes(command) || (command === 'pack' && !output)) {
    throw new Error('Usage: node scripts/plugin-preset.js create|validate|preview|pack <directory> [output.zip]');
  }
  const file = path.join(dir, 'plugin.json');
  if (command === 'create') {
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(
      path.join(__dirname, '../examples/plugins/lab-contrast/plugin.json'),
      file,
      fs.constants.COPYFILE_EXCL
    );
    return;
  }
  const zip = new AdmZip();
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    if (!item.isFile() || !['plugin.json', 'README.txt', 'README.md', 'LICENSE'].includes(item.name)) {
      throw new Error('Unsupported preset file: ' + item.name);
    }
    zip.addFile(item.name, await fs.readFile(path.join(dir, item.name)));
  }
  const manifest = JSON.parse(zip.readAsText('plugin.json'));
  const data = zip.toBuffer();
  const evidence = inspectPluginPackage({ data, pluginId: manifest.id, version: manifest.version });
  const presets = readTrackPresets(manifest);
  const uiThemes = readUiThemes(manifest);
  if (!presets.length && !uiThemes.length) throw new Error('Expected a data-only track preset or UI theme plugin');
  if (command === 'preview') {
    if (presets.length) {
      console.table(
        presets.map(({ name, light, dark }) => ({
          name,
          light: light.fill,
          lightOutline: light.outline,
          dark: dark.fill,
          darkOutline: dark.outline,
        }))
      );
    }
    if (uiThemes.length) {
      console.table(
        uiThemes.map(({ id, name, variables }) => ({
          id,
          name,
          primary: variables['--primary-color'],
          button: variables['--button-primary-bg'],
          bg: variables['--bg-primary'],
          text: variables['--text-primary'],
        }))
      );
    }
  }
  if (command === 'pack') await fs.writeFile(output, data, { flag: 'wx' });
  console.log(manifest.id, manifest.version, evidence.sha256);
}
main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
