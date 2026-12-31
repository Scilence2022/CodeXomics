'use strict';

// Launch the repository app with one disposable document and no user profile.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { record, summarize } = require('./fixture.cjs');
const { parseGenBankText } = require('../../src/main/headless-genome-parser');
const root = path.resolve(__dirname, '../..');

async function launch() {
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-review-')));
  const file = path.join(profile, 'fixture.gbk');
  const bootstrap = path.join(profile, 'start.cjs');
  const input = record('EDITED', 'misc_feature') + record('UNTOUCHED', "5'UTR");
  try {
    await fs.writeFile(file, input);
    await fs.writeFile(bootstrap, 'require(' + JSON.stringify(__filename) + ').observe(__dirname);');
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      CODEXOMICS_E2E: '1',
      CODEXOMICS_CLI_DIR: path.join(profile, 'cli'),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require('electron'), [bootstrap, '--disable-gpu', file], {
      env,
      stdio: 'ignore',
      timeout: 60000,
    });
    const [code] = await once(child, 'exit');
    const response = JSON.parse(await fs.readFile(path.join(profile, 'result.json'), 'utf8'));
    if (code !== 0 || response.error) throw Error(response.error || 'Electron failed');
    const saved = await fs.readFile(file, 'utf8');
    const disk = parseGenBankText(saved);
    return {
      ...response,
      backupMatches: await fs.readFile(file + '.bak', 'utf8').then(
        copy => copy === input,
        () => false
      ),
      original: summarize(parseGenBankText(input).annotations.UNTOUCHED),
      reopened: summarize(disk.annotations.UNTOUCHED),
      lengths: disk.chromosomes.map(name => disk.sequences[name].length),
      originalCommentRetained: saved.includes('Source note UNTOUCHED'),
    };
  } finally {
    await fs.rm(profile, { recursive: true, force: true });
  }
}

async function waitFor(fn) {
  const end = Date.now() + 15000;
  do {
    const value = await fn();
    if (value) return value;
    await delay(50);
  } while (Date.now() < end);
  throw Error('Timed out waiting for ' + fn);
}

async function observe(profile) {
  const { app, webContents, dialog, Menu, BrowserWindow } = require('electron');
  app.setPath('userData', profile);
  app.setPath('temp', profile);
  app.setAppPath(root);
  const file = path.join(profile, 'fixture.gbk');
  const output = {};
  try {
    require('../../src/main.js');
    await app.whenReady();
    if (app.getPath('userData') !== profile) throw Error('Unexpected profile');
    const view = await waitFor(() =>
      webContents
        .getAllWebContents()
        .find(page => new URL(page.getURL() || 'about:blank').pathname.endsWith('/renderer/index.html'))
    );
    await waitFor(() =>
      view.executeJavaScript(
        'Boolean(window.genomeBrowser?.currentSequence?.UNTOUCHED && window.genomeBrowser?.directEditSession && !window.genomeBrowser.directEditSession.busy())'
      )
    );
    const originalDialog = dialog.showMessageBox;
    try {
      dialog.showMessageBox = async (...args) => {
        const options = args.at(-1);
        const ours = options.title === 'Confirm Overwriting Original File' && options.detail.split('\n')[0] === file;
        return { response: ours ? 1 : 0 };
      };
      output.edit = await view.executeJavaScript(`(async () => {
        const b = window.genomeBrowser;
        if (b.loadedGenomePath !== ${JSON.stringify(file)} || b.currentChromosome !== 'EDITED') throw Error('Unexpected file');
        const before = b.currentAnnotations.UNTOUCHED.filter(f => f.type !== 'source').map(f => [f.type,f.location,f.qualifiers.note]);
        const session = b.directEditSession;
        session.setEditMode(true, { interactive: false });
        session.applyOperation({ type: 'insert', position: 21, sequence: 'C' }, { immediateRender: true });
        const saving = session.saveInPlace();
        document.querySelector('.direct-edit-overwrite-dialog .btn-danger')?.click();
        const receipt = await saving;
        return { before, success: receipt.success, verified: receipt.verified, dirty: session.hasAnyUnsavedEdits(), error: receipt.error };
      })()`);
    } finally {
      dialog.showMessageBox = originalDialog;
    }
    if (process.platform === 'darwin') {
      await view.executeJavaScript("void window.settingsCenter.open('blast')");
      const page = await waitFor(() =>
        webContents.getAllWebContents().find(p => p.getURL().includes('settingsDocument'))
      );
      await waitFor(() => page.executeJavaScript('Boolean(window.settingsCenter?.isOpen)'));
      page.focus();
      await waitFor(() => webContents.getFocusedWebContents() === page);
      const reset = () =>
        page.executeJavaScript(`(() => {
        const field = document.querySelector('#settingsCenterSearch');
        field.focus();
        field.value = 'BLAST';
        field.dispatchEvent(new Event('input', {bubbles:true}));
        field.setSelectionRange(0,0);
      })()`);
      const sample = async () => {
        await delay(300);
        return page.executeJavaScript(`(() => {
          const field = document.querySelector('#settingsCenterSearch');
          return {focused: document.activeElement === field, selection: [field.selectionStart,field.selectionEnd]};
        })()`);
      };
      await reset();
      const menu = Menu.getApplicationMenu().items.find(group => group.label === 'Edit');
      const item = menu.submenu.items.find(command => command.label === 'Select All');
      output.menu = { role: item.role, enabled: item.enabled };
      item.click(item, BrowserWindow.getFocusedWindow(), webContents.getFocusedWebContents());
      output.menu.programmaticClick = await sample();
      await reset();
      Menu.sendActionToFirstResponder('selectAll:');
      output.menu.nativeResponderAction = await sample();
      await reset();
      page.selectAll();
      output.menu.directSelectAll = await sample();
    }
  } catch (error) {
    output.error = error.message;
  } finally {
    await fs.writeFile(path.join(profile, 'result.json'), JSON.stringify(output));
    app.exit(output.error ? 1 : 0);
  }
}
module.exports = { observe };
if (require.main === module)
  launch()
    .then(data => console.log(JSON.stringify(data, null, 2)))
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
