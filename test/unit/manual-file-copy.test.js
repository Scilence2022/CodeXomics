import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { saveExistingFileCopy } = require('../../src/main/manual-file-copy.js');
const { permissionBroker } = require('../../src/main/security-utils.js');

describe('native menu: existing file copy', () => {
  let root;
  let source;
  let destination;
  let app;
  let dialog;
  let parentWindow;
  let run;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-copy-menu-'));
    fs.mkdirSync(path.join(root, 'profile'));
    // Deliberately choose bytes that would change if read/reencoded as UTF-8.
    source = path.join(root, 'original.txt');
    fs.writeFileSync(source, Buffer.from([0xef, 0xbb, 0xbf, 0x41, 0x0d, 0x0a, 0xff]));
    destination = path.join(root, 'copy.txt');
    app = { getPath: () => path.join(root, 'profile') };
    parentWindow = {};
    dialog = {
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [source] })),
      showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: destination })),
      showMessageBox: vi.fn(async () => ({ response: 0 })),
    };
    run = () => saveExistingFileCopy({ app, dialog, parentWindow });
  });

  afterEach(() => fs.rmSync(root, { force: true, recursive: true }));

  it('copies only the explicitly selected saved bytes with no global path grants', async () => {
    const grants = permissionBroker.listGrants();
    const original = fs.readFileSync(source);
    expect(await run()).toEqual({ status: 'saved' });
    expect(dialog.showOpenDialog).toHaveBeenCalledExactlyOnceWith(parentWindow, {
      title: 'Choose an existing file on disk',
      properties: ['openFile'],
    });
    expect(dialog.showSaveDialog).toHaveBeenCalledExactlyOnceWith(parentWindow, {
      title: 'Save a disk copy (not unsaved viewer changes)',
      defaultPath: 'original.txt',
    });
    expect(fs.readFileSync(destination)).toEqual(original);
    expect(fs.readFileSync(source)).toEqual(original);
    expect(permissionBroker.listGrants()).toEqual(grants);
  });

  it('does nothing if the source dialog is canceled', async () => {
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await run()).toEqual({ status: 'canceled' });
    expect(dialog.showSaveDialog).not.toHaveBeenCalled();
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('does nothing if the destination dialog is canceled', async () => {
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true });
    expect(await run()).toEqual({ status: 'canceled' });
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('does not overwrite an existing destination even after affirmative native selection', async () => {
    fs.writeFileSync(destination, 'Existing output');
    expect(await run()).toEqual({ status: 'failed' });
    expect(fs.readFileSync(destination, 'utf8')).toBe('Existing output');
    expect(dialog.showMessageBox).toHaveBeenCalledWith(
      parentWindow,
      expect.objectContaining({ type: 'error', message: expect.stringContaining('no file was overwritten') })
    );
  });

  it('rejects selecting the source as the destination', async () => {
    destination = source;
    const original = fs.readFileSync(source);
    expect(await run()).toEqual({ status: 'failed' });
    expect(fs.readFileSync(source)).toEqual(original);
  });

  it('fails closed if the source changes while the destination dialog is open', async () => {
    dialog.showSaveDialog.mockImplementationOnce(async () => {
      fs.writeFileSync(source, 'Changed file data');
      return { canceled: false, filePath: destination };
    });
    expect(await run()).toEqual({ status: 'failed' });
    expect(fs.existsSync(destination)).toBe(false);
  });

  it('retains the existing protected workspace storage access boundary', async () => {
    const privateDir = path.join(root, 'profile', 'workspace-storage');
    fs.mkdirSync(privateDir);
    source = path.join(privateDir, 'fixture.txt');
    fs.writeFileSync(source, 'Private workspace fixture');
    expect(await run()).toEqual({ status: 'failed' });
    expect(dialog.showSaveDialog).not.toHaveBeenCalled();
    expect(fs.existsSync(destination)).toBe(false);
  });
});
