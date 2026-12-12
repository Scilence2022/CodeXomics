'use strict';

const path = require('node:path');

// Match the renderer fallback's stable launch slot. Keep the first window's
// legacy file, and never use a renderer-provided path or timestamp.
function chatFileForSender(directory, registry, sender) {
  for (const [id, entry] of registry) {
    if (entry.window?.webContents !== sender) continue;
    const slot = /^win_(\d+)_\d+$/.exec(id)?.[1];
    if (slot) return path.join(directory, slot === '1' ? 'chat-history.json' : `chat-history-${slot}.json`);
  }
  throw new Error('Cannot resolve chat storage for this genome window');
}

// Apply only fields edited since this renderer loaded or last saved. Values in
// both arguments already have their on-disk credential representation.
function mergeEditedFields(stored, incoming, changes) {
  if (changes === true || stored === undefined) return incoming;
  if (!changes) return stored;
  const merged = { ...stored };
  for (const [key, change] of Object.entries(changes)) {
    if (!Object.hasOwn(incoming, key)) {
      delete merged[key];
      continue;
    }
    const before = Object.hasOwn(merged, key) ? merged[key] : undefined;
    Object.defineProperty(merged, key, {
      value: mergeEditedFields(before, incoming[key], change),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return merged;
}

module.exports = { chatFileForSender, mergeEditedFields };
