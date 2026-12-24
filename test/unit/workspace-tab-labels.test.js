import { expect, it, vi } from 'vitest';
import '../../src/renderer/modules/WorkspaceTabLabels.js';
import '../../src/renderer/modules/WorkspaceChatHost.js';

it('keeps localized scope names distinct and routes clicks with the original IDs', () => {
  document.body.innerHTML = `<div id="workspaceScopeBar"><div id="workspaceScopePills"></div>
    <div id="workspaceScopeHint"></div><div id="workspaceChatProjects"></div>
    <button id="saveGenomeSummary"></button></div>`;
  const windows = [
    { windowId: 'doc', documentKind: 'project', title: '项目管理器 - CodeXomics' },
    { windowId: 'win_1', title: 'CodeXomics v0.800 [win_1]' },
    { windowId: 'win_2', title: 'New Tab' },
    { windowId: 'win_3', genomeName: 'sample.gbk' },
    { windowId: 'win_4', genomeName: 'sample.gbk' },
  ];
  const scope = { windows, mode: 'active', activeWindowId: 'win_2', windowIds: ['win_1'] };
  const host = Object.create(window.WorkspaceChatHost.prototype);
  host.chatManager = { getWorkspaceScope: () => scope, setWorkspaceScope: vi.fn() };
  host.projectPicker = { names: () => '', copy: text => text };
  host.configManager = { config: { chat: {} }, saveChatCheckpoint: vi.fn() };
  vi.stubGlobal('i18nManager', { copy: () => '新标签页' });
  try {
    host.renderScopeBar();
    expect(document.querySelector('#workspaceScopeHint').textContent).toContain('2 · 新标签页');
    scope.mode = 'selected';
    host.renderScopeBar();
    const pills = [...document.querySelectorAll('.workspace-genome-pill')];
    expect(pills.map(pill => pill.querySelector('.workspace-genome-pill-name').textContent)).toEqual([
      '项目管理器',
      '新标签页',
      '2 · 新标签页',
      'sample.gbk',
      '2 · sample.gbk',
    ]);
    for (const pill of pills) expect(pill.title).not.toMatch(/win_|CodeXomics/);
    pills[4].click();
    expect(host.chatManager.setWorkspaceScope).toHaveBeenCalledWith({
      mode: 'selected',
      windowIds: ['win_1', 'win_4'],
    });
  } finally {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  }
});
