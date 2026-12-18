'use strict';
// @ts-check

/**
 * Keyboard shortcuts for the workspace host title bar toggles. The main process
 * matches key events and the title bar formats hints from the same definitions.
 */

const MODIFIER_KEYS = ['control', 'alt', 'shift', 'meta'];
const SHORTCUT_BINDINGS = Object.freeze({
  chat: Object.freeze([{ key: 'b', darwin: ['meta'], other: ['control'] }]),
  devTools: Object.freeze([{ key: 'f12' }, { key: 'i', darwin: ['alt', 'meta'], other: ['control', 'shift'] }]),
});
const MAC_MODIFIER_SYMBOLS = { control: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' };
const OTHER_MODIFIER_LABELS = { control: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' };

function resolvePlatform(platform) {
  if (platform) return platform;
  return typeof process !== 'undefined' ? process.platform : '';
}

function isMacPlatform(platform) {
  const value = String(resolvePlatform(platform));
  return value === 'darwin' || /^mac/i.test(value);
}

function getModifiers(binding, platform) {
  return binding[isMacPlatform(platform) ? 'darwin' : 'other'] || [];
}

function hasExactModifiers(input, expected) {
  const active = MODIFIER_KEYS.filter(key => input[key]);
  return active.length === expected.length && expected.every(key => input[key]);
}

function matchWorkspaceShortcut(input = {}, platform) {
  if (!input || input.type !== 'keyDown' || input.isAutoRepeat) return null;
  const key = String(input.key || '').toLowerCase();
  for (const [action, bindings] of Object.entries(SHORTCUT_BINDINGS)) {
    for (const binding of bindings) {
      if (binding.key === key && hasExactModifiers(input, getModifiers(binding, platform))) return action;
    }
  }
  return null;
}

function describeWorkspaceShortcut(action, platform) {
  const bindings = SHORTCUT_BINDINGS[action];
  if (!bindings) return '';
  const mac = isMacPlatform(platform);
  return bindings
    .map(binding => {
      const modifiers = MODIFIER_KEYS.filter(key => getModifiers(binding, platform).includes(key));
      const labels = modifiers.map(key => (mac ? MAC_MODIFIER_SYMBOLS[key] : OTHER_MODIFIER_LABELS[key]));
      return [...labels, binding.key.toUpperCase()].join(mac ? '' : '+');
    })
    .join(' / ');
}

const WorkspaceShortcuts = { matchWorkspaceShortcut, describeWorkspaceShortcut };
if (typeof module !== 'undefined' && module.exports) module.exports = WorkspaceShortcuts;
else window.WorkspaceShortcuts = WorkspaceShortcuts;
