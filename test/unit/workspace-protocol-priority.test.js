import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const Schema = require('../../src/shared/protocol-schema');
const ProtocolService = require('../../src/renderer/modules/chat/services/ProtocolService');
const References = require('../../src/renderer/modules/chat/services/WorkspaceProtocolReferences');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const manager = require('../../src/main/workspace-host-manager');

const link = id => ({ id, version: '1.0', source: 'user' });
function setup(invoke) {
  vi.stubGlobal('ProtocolSchema', Schema);
  vi.stubGlobal('ipcRenderer', { invoke });
  document.body.innerHTML =
    '<div id="chatInputWrapper"><textarea id="chatInput"></textarea><button id="chatAttachBtn"></button></div>';
  const protocols = ['lab', 'first', 'second', 'message', 'other'].map(id => ({
    ...link(id),
    category: id === 'other' ? 'other' : 'example',
    name: 'Record ' + id,
    notes: 'PRIVATE',
    sourceFile: '/secret.yaml',
  }));
  const snapshot = {
    success: true,
    protocols,
    protocolsById: Object.fromEntries(protocols.map(p => [p.id, p])),
    builtinPresets: [{ id: 'lab', protocols: { example: 'lab', other: 'other' } }],
  };
  const chat = {
    configManager: { config: { chat: { workspaceProjects: [{ id: 'study' }] } } },
    services: {},
    activeTurnTarget: {},
  };
  const service = Object.assign(Object.create(ProtocolService.prototype), { snapshot, chatManager: chat });
  chat.services.protocol = service;
  const refs = new References(chat);
  return { chat, service, refs, snapshot };
}

let dir;
afterEach(async () => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  manager.workspaces.delete('protocol-test');
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('Workspace protocol preference tiers', () => {
  it('updates project and lab badges independently without replacing the open editor', async () => {
    const { snapshot } = setup(vi.fn().mockResolvedValue(null));
    document.body.innerHTML = '<div id="pmProtocolList"></div><div id="pmDetailBody"><input value="unsaved"></div>';
    vi.stubGlobal('electronAPI', { getProtocolRegistrySnapshot: async () => snapshot });
    require('../../src/renderer/modules/ProtocolManagerUI');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    const ui = window.protocolManagerUI;
    await vi.waitFor(() => expect(ui.snapshot).toBe(snapshot));
    ui.setProjectRefs([link('lab'), link('first'), { ...link('second'), version: 'old' }]);
    const card = id => document.querySelector('[data-protocol-id="' + id + '"]');
    expect(card('lab').textContent).toContain('Lab Default');
    expect(card('lab').textContent).toContain('Project linked');
    expect(card('first').textContent).toContain('Project linked');
    expect(card('second').textContent).not.toContain('Project linked');
    ui.setProjectRefs([]);
    expect(card('lab').textContent).toContain('Lab Default');
    expect(document.querySelector('.pm-pill-project')).toBeNull();
    expect(document.querySelector('#pmDetailBody input').value).toBe('unsaved');
    delete window.protocolManagerUI;
  });

  it('keeps the highest tier in each category, preserves ties and never alters the lab preset or draft', async () => {
    const { chat, service, refs } = setup(
      vi
        .fn()
        .mockResolvedValue([
          link('first'),
          link('second'),
          link('first'),
          link('missing'),
          { ...link('lab'), version: 'old' },
          { ...link('other'), source: 'builtin' },
        ])
    );
    chat.activeTurnTarget.projectProtocols = await refs.forTurn();
    expect(chat.activeTurnTarget.projectProtocols).toEqual([link('first'), link('second')]);
    expect(refs.prepare()).toEqual([]);
    refs.add('message');
    expect(refs.bar.querySelector('.protocol-chip small').textContent).toBe('This message');
    refs.clear();
    const groups = () =>
      service.workspacePreferences().groups.map(group => [group.source, group.candidates.map(p => p.id)]);
    expect(groups()).toEqual([
      ['project', ['first', 'second']],
      ['lab', ['other']],
    ]);
    const transcript = new Transcript({}, chat);
    const message = transcript.createTurnStartMessage('question').content;
    expect(message).toContain('Record first');
    expect(message).toContain('Record second');
    expect(message).toContain('ask the user');
    expect(message).not.toMatch(/PRIVATE|secret.yaml|Record lab/);
    expect(service.getProtocolsContextForPrompt()).toContain('project links');
    chat.activeTurnProtocolReferences = ['message'];
    expect(groups()).toEqual([
      ['message', ['message']],
      ['lab', ['other']],
    ]);
    expect((await service.listProtocols({ category: 'example' })).protocols.map(p => p.id)).toEqual([
      'message',
      'first',
      'second',
      'lab',
    ]);
    expect(service.getActiveProtocolSelection().protocols.example).toBe('lab');
    chat.activeTurnProtocolReferences = [];
    chat.isBenchmarkMode = () => true;
    expect(await refs.forTurn()).toEqual([]);
    expect(service.workspacePreferences()).toBeNull();
    expect(transcript.createTurnStartMessage('question').content).not.toContain('Record first');
    chat.isBenchmarkMode = () => false;
    service.snapshot.protocolsById.first.version = '2.0';
    service.snapshot.protocolsById.second.source = 'builtin';
    expect(groups()).toEqual([
      ['lab', ['lab']],
      ['lab', ['other']],
    ]);
  });

  it('ignores late responses on project switches and clears picker badges on unlink', async () => {
    let resolveOld;
    const invoke = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveOld = resolve;
          })
      )
      .mockResolvedValueOnce([link('second'), link('lab')])
      .mockResolvedValueOnce([]);
    const { chat, refs } = setup(invoke);
    const old = refs.syncProjects();
    chat.configManager.config.chat.workspaceProjects = [{ id: 'different' }];
    await refs.syncProjects();
    resolveOld([link('first')]);
    await old;
    refs.showPicker();
    const labels = () => [...refs.results.querySelectorAll('.protocol-label')].map(el => el.textContent);
    expect(labels()[0]).toContain('Project linked · Lab Default');
    expect(labels()[1]).toContain('Record second');
    expect(labels()[2]).toContain('Lab Default');
    expect(labels().find(label => label.includes('Record first'))).not.toContain('Project linked');
    chat.configManager.config.chat.workspaceProjects = [];
    await refs.syncProjects();
    expect(labels().join(' ')).not.toContain('Project linked');
    expect(await refs.forTurn()).toEqual([]);
  });

  it('refreshes links in place for the next message and leaves the current turn unchanged', async () => {
    const invoke = vi.fn().mockResolvedValueOnce([link('first')]).mockResolvedValueOnce([link('second')]);
    const { chat, refs, service } = setup(invoke);
    chat.activeTurnTarget.projectProtocols = await refs.forTurn();
    refs.showPicker();
    expect(refs.results.firstChild.textContent).toContain('Record first');
    await refs.syncProjects(true);
    expect(refs.results.firstChild.textContent).toContain('Record second');
    expect(service.workspacePreferences().groups[0].candidates[0].id).toBe('first');
    chat.activeTurnTarget = { projectProtocols: await refs.forTurn() };
    expect(service.workspacePreferences().groups[0].candidates[0].id).toBe('second');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('shares only versioned catalog identities between the owning chat and its protocol tab', async () => {
    dir = await mkdtemp(join(tmpdir(), 'cx-project-protocols-'));
    const project = {
      name: 'Study',
      protocolReferences: [
        { ...link('first'), name: 'Untrusted name', notes: 'PRIVATE', path: dir },
        link('../bad'),
        { id: 'noversion', source: 'user' },
        { ...link('second'), source: 'invalid' },
      ],
    };
    await writeFile(join(dir, 'projects.json'), JSON.stringify({ projects: { one: project, two: project } }));
    const event = file => {
      const senderFrame = { url: pathToFileURL(join(process.cwd(), 'src', file)).href };
      return { senderFrame, sender: { mainFrame: senderFrame, send: vi.fn(), isDestroyed: () => false } };
    };
    const chat = event('renderer/workspace-chat.html');
    const tab = event('protocol-manager.html');
    const host = { documents: new Map(), chatView: { webContents: chat.sender } };
    host.documents.set(1, { kind: 'protocol', webContents: tab.sender, isDestroyed: () => false, workspace: host });
    manager.workspaces.set('protocol-test', host);
    const handlers = new Map();
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      app: { getPath: () => dir },
      windowRegistry: new Map(),
      toolGateway: {},
      sessionStore: {},
    });
    const request = handlers.get('workspace-chat:project-protocols');
    expect(await request({ sender: chat.sender }, ['one'])).toEqual([]);
    expect(await request(tab, ['one'])).toEqual([]);
    expect(await request(chat, ['one', 'two'])).toEqual([link('first')]);
    expect(tab.sender.send).toHaveBeenCalledWith('workspace-chat:project-protocols-updated', [link('first')]);
    expect(await request(tab)).toEqual([link('first')]);
    expect(await request(event('protocol-manager.html'))).toEqual([]);
    await request(chat, []);
    expect(await request(tab)).toEqual([]);
  });
});
