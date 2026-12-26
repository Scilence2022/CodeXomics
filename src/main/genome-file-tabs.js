'use strict';

const fs = require('node:fs/promises');
const { genomeSourceId, isGenomeSource } = require('./genome-source');

function createGenomeFileTabs(windowRegistry) {
  function findSender(sender) {
    return [...windowRegistry.values()].find(entry => entry.window.webContents === sender);
  }

  function finish(sender) {
    const entry = findSender(sender);
    if (entry) entry.pendingGenomeId = null;
  }

  async function open(filePath, createTarget, sender = null) {
    const id = isGenomeSource(filePath) ? genomeSourceId(await fs.realpath(filePath)) : null;
    // No await between lookup and reservation, even when two opens race.
    if (id) {
      for (const [windowId, entry] of windowRegistry) {
        const target = entry.window;
        if (target.isDestroyed()) continue;
        if (entry.genomeId !== id && entry.pendingGenomeId !== id) continue;
        // The newly created renderer is accepting its own reserved import.
        if (target.webContents === sender && entry.genomeId !== id) break;
        target.focus();
        return { success: true, reused: true, windowId };
      }
    }
    const target = sender ? findSender(sender)?.window : createTarget();
    if (!target || target.isDestroyed()) throw new Error('Genome tab unavailable');
    // Only the renderer can commit genomeId after a successful import.
    if (id) windowRegistry.get(target.windowId).pendingGenomeId = id;
    return { success: true, reused: false, windowId: target.windowId };
  }

  return { open, finish, findSender };
}

module.exports = { createGenomeFileTabs };
