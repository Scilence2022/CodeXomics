import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');

describe('genome tab and display tools', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sets the display explicitly and respects unavailable or declined maps', async () => {
    const manager = Object.create(ChatManager.prototype);
    const view = { available: false, setOpen: vi.fn(open => open) };
    manager.app = { plasmidView: view };
    const set = mode => manager.executeLocalTool('set_display_mode', { mode });
    expect((await set('plasmid')).success).toBe(false);
    expect((await set('unknown')).success).toBe(false);
    expect(view.setOpen).not.toHaveBeenCalled();
    view.available = true;
    view.setOpen.mockReturnValueOnce(false);
    expect((await set('plasmid')).success).toBe(false);
    for (const mode of ['plasmid', 'plasmid', 'genome']) {
      expect(await set(mode)).toMatchObject({ success: true, mode });
      expect(view.setOpen).toHaveBeenLastCalledWith(mode === 'plasmid', { revealControls: mode === 'plasmid' });
    }
  });

  it.each([
    [{ filePath: '/tmp/a.gbk' }, 'loaded'],
    [{ showFileDialog: true }, 'dialog_opened'],
  ])('dispatches %j through the gateway to the returned ID', async (params, action) => {
    const manager = Object.create(ChatManager.prototype);
    manager.activeTurnTarget = { mode: 'active', activeWindowId: 'original' };
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ success: true, windowId: 'new' })
      .mockResolvedValueOnce({ success: true, result: { success: true, result: { success: true, action } } });
    vi.stubGlobal('ipcRenderer', { invoke });
    expect(await manager.executeLocalTool('create_genome_tab', params)).toMatchObject({
      success: true,
      windowId: 'new',
      action,
    });
    expect(invoke).toHaveBeenNthCalledWith(1, 'window-tabs:new-tab', { waitForTools: true });
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      'workspace-chat:execute-tool',
      expect.objectContaining({
        windowId: 'new',
        toolName: 'load_genome_file',
        parameters: params,
      })
    );
  });

  it('never falls back to the original tab and preserves load errors', async () => {
    const manager = Object.create(ChatManager.prototype);
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValue({ success: true, windowId: 'new' });
    vi.stubGlobal('ipcRenderer', { invoke });
    manager.executeToolViaWorkspaceGateway = vi
      .fn()
      .mockResolvedValue({ success: false, result: { success: false, error: 'Missing file' } });
    const create = params => manager.executeLocalTool('create_genome_tab', params);
    expect((await create({ filePath: 'a.gbk' })).success).toBe(false);
    expect((await create({})).success).toBe(true);
    expect(manager.executeToolViaWorkspaceGateway).not.toHaveBeenCalled();
    expect(await create({ filePath: 'a.gbk' })).toMatchObject({
      success: false,
      windowId: 'new',
      error: 'Missing file',
    });
  });
});
