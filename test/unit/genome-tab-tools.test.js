import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');

describe('genome tab and display tools', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requires an existing ID and human confirmation before closing a tab', async () => {
    const manager = Object.create(ChatManager.prototype);
    manager.listGenomeTabs = async () => ({ tabs: [{ windowId: 'b', genomeName: 'sample.gbk' }] });
    const invoke = vi.fn().mockResolvedValue({ success: true, closed: true });
    vi.stubGlobal('ipcRenderer', { invoke });
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('NotificationService', { confirmAction: confirm });
    const close = windowId => manager.executeLocalTool('close_genome_tab', { windowId });
    expect((await close('unknown')).success).toBe(false);
    expect(await close('b')).toMatchObject({ success: false, status: 'cancelled' });
    expect(invoke).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('sample.gbk'), expect.any(Object));
    expect((await close('b')).closed).toBe(true);
    expect(invoke).toHaveBeenCalledWith('window-tabs:close', 'b');
  });

  it('targets the receiving renderer after gateway routing and checks final positions', async () => {
    const manager = Object.create(ChatManager.prototype);
    const invoke = vi.fn(async channel =>
      channel === 'window-tabs:list'
        ? { windowId: 'b', tabs: [{ windowId: 'a' }, { windowId: 'b' }] }
        : { success: true }
    );
    vi.stubGlobal('ipcRenderer', { invoke });
    for (const position of [0, 3, 1.5]) {
      expect((await manager.executeLocalTool('reorder_genome_tabs', { position })).success).toBe(false);
    }
    expect((await manager.executeLocalTool('detach_genome_tab', { windowId: 'missing' })).success).toBe(false);
    expect(invoke.mock.calls.every(([name]) => name === 'window-tabs:list')).toBe(true);
    await manager.executeLocalTool('reorder_genome_tabs', { position: 1 });
    expect(invoke).toHaveBeenLastCalledWith('window-tabs:reorder', 'b', 0);
    await manager.executeLocalTool('detach_genome_tab', {});
    expect(invoke).toHaveBeenLastCalledWith('window-tabs:detach', 'b');
  });

  it('reports PNG download initiation without claiming a completed write', async () => {
    const manager = Object.create(ChatManager.prototype);
    const exportPng = vi.fn(async () => ({ success: true, action: 'download_started' }));
    manager.app = { plasmidView: { active: true, circular: true, exportPng } };
    const run = format => manager.executeLocalTool('export_plasmid_map', { format });
    expect(await run('png')).toMatchObject({ action: 'download_started', format: 'png' });
    expect((await run('jpg')).success).toBe(false);
    manager.app.plasmidView.circular = false;
    expect((await run('png')).success).toBe(false);
    expect(exportPng).toHaveBeenCalledTimes(1);
  });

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
    const genomeName = params.filePath ? 'canonical.gbk' : undefined;
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ success: true, windowId: 'new' })
      .mockResolvedValueOnce({ success: true, result: { success: true, result: { success: true, action, genomeName } } });
    vi.stubGlobal('ipcRenderer', { invoke });
    expect(await manager.executeLocalTool('create_genome_tab', params)).toMatchObject({
      success: true,
      windowId: 'new',
      action,
      genomeName,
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
