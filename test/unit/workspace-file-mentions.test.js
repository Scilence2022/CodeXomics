import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const ChatManager = require('../../src/renderer/modules/ChatManager');
const References = require('../../src/renderer/modules/chat/services/WorkspaceProtocolReferences');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const manager = require('../../src/main/workspace-host-manager');

let dir;
afterEach(async () => {
  vi.unstubAllGlobals();
  manager.workspaces.delete('mentions');
  if (dir) await rm(dir, { recursive: true, force: true });
});

function setup(invoke) {
  vi.stubGlobal('ipcRenderer', { invoke });
  document.body.innerHTML =
    '<div id="chatInputWrapper"><textarea id="chatInput"></textarea><button id="chatAttachBtn"></button><div id="chatAttachmentsBar"></div></div>';
  const chat = Object.assign(Object.create(ChatManager.prototype), {
    configManager: { config: { chat: { workspaceProjects: [{ id: 'p', name: 'Study' }] } } },
    pendingAttachments: [],
    _attachmentSeq: 0,
    showNotification: vi.fn(),
    services: {
      protocol: {
        snapshot: { success: true, protocols: [{ name: 'Alpha', id: 'alpha' }] },
        getFavoriteIds: () => [],
        ensureSnapshot: async () => {},
      },
    },
  });
  const refs = new References(chat);
  function type(value, end = value.length) {
    refs.input.value = value;
    refs.input.setSelectionRange(end, end);
    refs.input.dispatchEvent(new Event('input'));
  }
  return { chat, refs, type };
}

describe('Workspace AI project file mentions', () => {
  it('filters linked files alongside protocols and attaches only the chosen content', async () => {
    const invoke = vi.fn(async (_, id, key) =>
      key
        ? { success: true, data: new TextEncoder().encode('Chosen content') }
        : { success: true, files: ['a', 'b'].map(folder => ({ key: folder, folder, name: '报告 1.txt' })) }
    );
    const { chat, refs, type } = setup(invoke);
    type('对比@');
    await vi.waitFor(() => expect(refs.results.children).toHaveLength(3));
    type('对比@报告 后文', 5);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(refs.results.children).toHaveLength(2);
    refs.onKey(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    refs.onKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(refs.input.value).toBe('对比 后文');
    expect(invoke).toHaveBeenLastCalledWith('workspace-chat:project-files', 'p', 'b', false);
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    const prompt = chat.buildComposedPrompt('Compare', chat.getReadyAttachments());
    expect(prompt.llmMessage).toContain('Chosen content');
    expect(prompt.llmMessage).not.toContain('path=');
    type('@file 报告 1');
    await vi.waitFor(() => expect(refs.results.querySelectorAll('[role=option]')).toHaveLength(1));
    expect(refs.results.textContent).toContain('Study / a');
    chat.removePendingAttachment(chat.pendingAttachments[0].id);
    expect(chat.getReadyAttachments()).toHaveLength(0);
  });

  it('ignores a late catalog after clearing the session and explains missing links', async () => {
    let resolve;
    const { refs, chat, type } = setup(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    type('@');
    refs.clear();
    chat.configManager.config.chat.workspaceProjects = [];
    type('@file ');
    resolve({ success: true, files: [{ key: 'stale', name: 'old.txt' }] });
    await new Promise(done => setTimeout(done, 0));
    expect(refs.results.textContent).toContain('Link a project');
    expect(refs.results.textContent).not.toContain('old.txt');
  });

  it('exposes no absolute paths and checks the sender, access and current catalog on read', async () => {
    dir = await mkdtemp(join(tmpdir(), 'cx-mentions-'));
    const senderFrame = { url: pathToFileURL(join(process.cwd(), 'src/renderer/workspace-chat.html')).href };
    const sender = { isDestroyed: () => false, mainFrame: senderFrame };
    const event = { sender, senderFrame };
    manager.workspaces.set('mentions', { chatView: { webContents: sender } });
    const calls = new Map();
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => calls.set(name, fn) },
      app: { getPath: () => dir },
      windowRegistry: new Map(),
      toolGateway: {},
      sessionStore: {},
    });
    const request = calls.get('workspace-chat:project-files');
    const save = files =>
      writeFile(
        join(dir, 'projects.json'),
        JSON.stringify({ projects: { p: { name: 'Study', dataFolderPath: dir, files } } })
      );
    await writeFile(join(dir, 'notes.txt'), 'sample');
    await save([{ path: 'notes.txt' }, { path: '../skip.txt' }, { absolutePath: join(process.cwd(), 'package.json') }]);
    expect((await request({}, 'p')).success).toBe(false);
    expect((await request({ sender }, 'p')).success).toBe(false);
    const { files } = await request(event, 'p');
    expect(files).toHaveLength(2);
    expect(JSON.stringify(files)).not.toContain(dir);
    expect(await request(event, 'p', files[0].key, true)).toEqual({ success: true, size: 6 });
    expect((await request(event, 'p', files[0].key)).data.toString()).toBe('sample');
    expect((await request(event, 'p', files[1].key)).success).toBe(false);
    await save([]);
    expect((await request(event, 'p', files[0].key)).success).toBe(false);
  });
});
