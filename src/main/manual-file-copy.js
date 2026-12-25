'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { assertAllowedFileAccess, FILE_CAPABILITIES } = require('./security-utils');

// This operation is available only through the native main-process menu. Both
// paths come from separate dialogs, not from a renderer, workspace or AI tool.
async function saveExistingFileCopy({ app, dialog, parentWindow, translate = text => text }) {
  const t = translate;
  const title = t('Existing File Copy…');
  const show = (method, options) =>
    parentWindow ? dialog[method](parentWindow, options) : dialog[method](options);
  // Limit access to each exact native-selected path for this operation only;
  // do not widen the shared permission broker or persist grants.
  const resolve = (selected, capability, mustExist) =>
    assertAllowedFileAccess(app, selected, {
      operation: 'manual file copy',
      capability,
      allowedRoots: [path.resolve(selected)],
      allowApproved: false,
      mustExist,
      resolvePhysical: true,
    });

  try {
    const open = await show('showOpenDialog', {
      title: t('Choose an existing file on disk'),
      properties: ['openFile'],
    });
    if (open.canceled || open.filePaths?.length !== 1) return { status: 'canceled' };
    const selectedSource = open.filePaths[0];
    const source = resolve(selectedSource, FILE_CAPABILITIES.READ, true);
    const sourceStat = fs.statSync(source);
    if (!sourceStat.isFile()) throw new Error(t('Choose a regular file on disk.'));

    const destinationDialog = await show('showSaveDialog', {
      title: t('Save a disk copy (not unsaved viewer changes)'),
      defaultPath: path.basename(selectedSource),
    });
    if (destinationDialog.canceled || !destinationDialog.filePath) return { status: 'canceled' };
    const selectedDestination = destinationDialog.filePath;
    const destination = resolve(selectedDestination, FILE_CAPABILITIES.WRITE, false);
    const currentSource = resolve(selectedSource, FILE_CAPABILITIES.READ, true);
    const currentStat = fs.statSync(currentSource);
    if (
      currentSource !== source ||
      !currentStat.isFile() ||
      currentStat.dev !== sourceStat.dev ||
      currentStat.ino !== sourceStat.ino ||
      currentStat.size !== sourceStat.size ||
      currentStat.mtimeMs !== sourceStat.mtimeMs ||
      currentStat.ctimeMs !== sourceStat.ctimeMs
    ) {
      throw new Error(t('The source file changed. No copy was saved.'));
    }
    if (source === destination) throw new Error(t('Choose a different destination. The source was not changed.'));

    // Never replace an existing file, including a hard-link to the source.
    // Exclusive creation also covers a destination appearing after the dialog.
    await fs.promises.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    const message =
      error.code === 'EEXIST'
        ? t('That destination already exists. Choose a new filename; no file was overwritten.')
        : error.message || t('Unable to copy the file.');
    await show('showMessageBox', { type: 'error', title, message }).catch(() => {});
    return { status: 'failed' };
  }
  await show('showMessageBox', {
    type: 'info',
    title,
    message: t('Existing file copied. The original file was not changed.'),
    detail: t('The copy contains only the saved disk file, not unsaved viewer changes.'),
  }).catch(() => {});
  return { status: 'saved' };
}

module.exports = { saveExistingFileCopy };
