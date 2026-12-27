import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const References = require('../../src/renderer/modules/chat/services/WorkspaceProtocolReferences');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
const Schema = require('../../src/shared/protocol-schema');

let prevProtocolSchema;
let prevElectronAPI;
beforeEach(() => {
  prevProtocolSchema = window.ProtocolSchema;
  prevElectronAPI = window.electronAPI;
});
afterEach(() => {
  if (prevProtocolSchema === undefined) delete window.ProtocolSchema;
  else window.ProtocolSchema = prevProtocolSchema;
  if (prevElectronAPI === undefined) delete window.electronAPI;
  else window.electronAPI = prevElectronAPI;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function setup() {
  document.body.innerHTML =
    '<div id="chatInputWrapper"><textarea id="chatInput"></textarea><button id="chatAttachBtn"></button></div>';
  window.ProtocolSchema = Schema;
  const protocols = ['alpha', 'beta'].map(id => ({
    id,
    name: 'Record ' + id,
    version: '1.0',
    source: 'user',
    notes: 'PRIVATE',
    sourceFile: 'secret.yaml',
  }));
  const snapshot = { success: true, protocols, protocolsById: Object.fromEntries(protocols.map(p => [p.id, p])) };
  const registry = { snapshot, getFavoriteIds: () => ['beta'], ensureSnapshot: async () => snapshot };
  const chat = { services: { protocol: registry }, showNotification: vi.fn() };
  const refs = new References(chat);
  const type = (text, index = text.length) => {
    refs.input.value = text;
    refs.input.setSelectionRange(index, index);
    refs.input.dispatchEvent(new Event('input'));
  };
  const key = (key, isComposing = false) => refs.onKey(new KeyboardEvent('keydown', { key, isComposing }));
  return { chat, refs, protocols, type, key };
}

describe('Workspace AI protocol references', () => {
  it('keeps email and IME input intact, ranks favorites and removes just the selected mention', () => {
    const { refs, type, key } = setup();
    type('a@example.net');
    expect(refs.panel.hidden).toBe(true);
    type('对比@ 后文', 3);
    expect(refs.results.firstChild.textContent).toContain('beta');
    expect(key('Enter', true)).toBe(false);
    expect(refs.draft.size).toBe(0);
    expect(key('ArrowDown')).toBe(true);
    expect(key('Enter')).toBe(true);
    expect(refs.input.value).toBe('对比 后文');
    expect(refs.prepare().map(p => p.id)).toEqual(['alpha']);
    type('text @beta');
    key('Escape');
    expect(refs.input.value).toBe('text @beta');
    expect(refs.panel.hidden).toBe(true);
    type('compare @protocol Record beta');
    key('Enter');
    expect(refs.input.value).toBe('compare ');
    expect(refs.prepare().map(p => p.id)).toEqual(['alpha', 'beta']);
  });

  it('preserves file access and shares the same draft between search and explicit references', () => {
    const { refs, type } = setup();
    const file = { click: vi.fn() };
    refs.toggleMenu(file);
    refs.panel.firstChild.click();
    expect(file.click).toHaveBeenCalledOnce();
    refs.toggleMenu(file);
    refs.panel.lastChild.click();
    refs.search.value = 'alpha';
    refs.search.dispatchEvent(new Event('input'));
    refs.results.firstChild.click();
    type('unfinished @b');
    refs.add('alpha');
    refs.add('beta');
    expect(refs.input.value).toBe('unfinished @b');
    expect(refs.draft.size).toBe(2);
    refs.bar.querySelector('.protocol-remove').click();
    expect(refs.prepare().map(p => p.id)).toEqual(['beta']);
    refs.clear();
    expect(refs.prepare()).toEqual([]);
  });

  it('keeps the current selection out of the request until referenced, including on file turns', () => {
    const { chat, refs, protocols } = setup();
    const transcript = new Transcript({}, chat);
    refs.setCurrent('alpha');
    expect(refs.prepare()).toEqual([]);
    refs.bar.querySelector('.protocol-current').click();
    refs.setCurrent('beta');
    const data = refs.prepare();
    const message = transcript.createTurnStartMessage('question', [{ dataUrl: 'data:image/png;base64,AAAA' }], data);
    expect(message.content[0].text).toContain('Record alpha');
    expect(message.content[0].text).not.toMatch(/beta|PRIVATE|secret.yaml/);
    expect(message.content[1].type).toBe('image_url');
    expect(transcript.createTurnStartMessage('next').content).toBe('next');
    chat.isBenchmarkMode = () => true;
    expect(transcript.createTurnStartMessage('test', [], data).content).toBe('test');
    protocols[0].version = '2.0';
    expect(refs.prepare()).toBeNull();
    expect(refs.draft.size).toBe(1);
    expect(chat.showNotification).toHaveBeenCalled();
  });

  it('renders only real registry results, deduplicates and refuses stale links', () => {
    const { refs, protocols, chat } = setup();
    const sources = new Map();
    refs.collect(sources, [
      { success: false, tool: 'get_protocol', result: { protocol: protocols[1] } },
      { success: true, tool: 'list_protocols', result: { protocols: [protocols[0], { id: 'missing' }] } },
      { success: true, tool: 'get_protocol', result: { protocol: protocols[0] } },
    ]);
    expect([...sources.keys()]).toEqual(['alpha']);
    const container = document.createElement('div');
    window.electronAPI = { openProtocolManager: vi.fn().mockResolvedValue({ success: true }) };
    refs.renderCards(container, [...sources.values()], 'assistant');
    container.querySelector('.protocol-open').click();
    expect(window.electronAPI.openProtocolManager).toHaveBeenCalledWith({ protocolId: 'alpha', tab: 'overview' });
    container.querySelector('.protocol-reuse').click();
    expect(refs.prepare()[0].id).toBe('alpha');
    delete refs.registry.snapshot.protocolsById.alpha;
    container.querySelector('.protocol-open').click();
    expect(window.electronAPI.openProtocolManager).toHaveBeenCalledOnce();
    expect(chat.showNotification).toHaveBeenCalled();
    delete window.electronAPI;
  });
});
