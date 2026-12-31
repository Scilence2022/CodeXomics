import { readIpcSource } from '../helpers/ipc-source.js';
/**
 * Settings window (SettingsCenter).
 *
 * The window adopts the existing settings modals rather than copying them, so
 * these tests mount the real markup from index.html and check the contract the
 * managers rely on: ids survive the move, showing a modal from anywhere opens
 * its panel, a manager hiding its modal after Save does not take the panel
 * away, and only the window's own close ends the session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import NavigationManager from '../../src/renderer/modules/NavigationManager.js';
import SettingsCenter from '../../src/renderer/modules/SettingsCenter.js';
import I18nManager from '../../src/renderer/modules/I18nManager.js';

const indexHtml = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf8');
const parsedIndex = new DOMParser().parseFromString(indexHtml, 'text/html');

const STATIC_MODALS = [
  'generalSettingsModal',
  'plasmidSettingsModal',
  'llmConfigModal',
  'multiAgentSettingsModal',
  'skillsSettingsModal',
  'memorySettingsModal',
  'knowledgeSettingsModal',
  'aiSearchModal',
  'mcpSettingsModal',
  'searchSettingsModal',
  'geneDetailSettingsModal',
  'viewSettingsModal',
  'externalToolsModal',
  'pluginManagementModal',
];

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function mount() {
  document.body.innerHTML = [
    parsedIndex.getElementById('settingsCenterModal').outerHTML,
    ...STATIC_MODALS.map(id => parsedIndex.getElementById(id).outerHTML),
  ].join('\n');
  return new SettingsCenter().init();
}

let center;

beforeEach(() => {
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  center?.destroy();
  center = null;
  localStorage.removeItem(SettingsCenter.SIDEBAR_STORAGE_KEY);
  delete window.genomeBrowser;
  delete window.generalSettingsManager;
  document.body.innerHTML = '';
  document.body.className = '';
});

describe('SettingsCenter structure', () => {
  it('routes individual controls to their reorganized panels', () => {
    center = mount();
    for (const [query, id, paneId] of [
      ['ChatBox model requests', 'enableLLMIntegration', 'ai.access'],
      ['Deep Gene Research URL', 'extToolDeepGeneUrl', 'tools.external'],
      ['Persistent Long-Term Memory', 'longTermMemoryEnabled', 'ai.memory'],
      ['Knowledge injection scope', 'knowledgeBaseScope', 'ai.knowledge'],
      ['Reverse wheel direction', 'invertWheelZoom', 'general.navigation'],
      ['GC content ring', 'plasmidToggleGC', 'plasmid.layers'],
      ['Label layout', 'plasmidLabelStyle', 'plasmid.layout'],
      ['Feature colors', 'plasmidColorMode', 'plasmid.appearance'],
      ['Insertion marker style', 'plasmidInsertionStyle', 'plasmid.editing'],
      ['recent gene searches', 'enableAutoComplete', 'view.search'],
    ]) {
      expect(center.search(query).find(entry => entry.controlId === id)?.paneId).toBe(paneId);
    }
  });

  it('opens legacy plasmid links and isolates each pane without replacing its controls', async () => {
    center = mount();
    const panes = [...center.nav.querySelectorAll('[data-group="plasmid"] [data-pane]')].map(el => el.dataset.pane);
    expect(panes).toEqual(['plasmid.layers', 'plasmid.layout', 'plasmid.appearance', 'plasmid.editing']);
    const gc = document.getElementById('plasmidToggleGC');
    gc.checked = true;
    for (const id of panes) {
      center.open(id === 'plasmid.layers' ? 'view.plasmid' : id);
      await flush();
      expect(center.activePaneId).toBe(id);
      expect(center.sectionSelect.value).toBe(id);
      const visible = document.querySelectorAll('#plasmidSettingsModal [data-settings-pane]:not([hidden])');
      expect(visible).toHaveLength(1);
      expect(visible[0].dataset.settingsPane).toBe(id);
    }
    center.open('plasmid.layers');
    await flush();
    expect(document.getElementById('plasmidToggleGC')).toBe(gc);
    expect(gc.checked).toBe(true);
  });

  it('redirects legacy service URL routes to the single External Tools pane', () => {
    center = mount();
    expect(center.getPane('tools.urls').id).toBe('tools.external');
    expect(center.getPane('toolUrls').id).toBe('tools.external');
    expect(SettingsCenter.PANES.some(pane => pane.id === 'tools.urls')).toBe(false);
    expect(center.search('Service URLs').some(entry => entry.paneId === 'tools.external')).toBe(true);
    center.open('general.appearance', { tab: 'toolUrls' });
    expect(center.activePaneId).toBe('tools.external');
  });

  it('keeps the existing template host under the ChatBox page and preserves legacy routes', async () => {
    center = mount();
    const modal = document.getElementById('geneDetailSettingsModal');
    const control = document.getElementById('deepGeneResearchPrompt');
    expect(center.getPane('view.geneDetails').id).toBe('ai.promptTemplates');
    expect(center.paneForModal('geneDetailSettingsModal')).toBe('ai.promptTemplates');
    expect(center.nav.querySelector('[data-pane="ai.promptTemplates"]')).toBeNull();
    expect(center.sectionSelect.querySelector('option[value="ai.promptTemplates"]')).toBeNull();
    window.genomeBrowser = {
      showGeneDetailSettings: vi.fn(() => {
        control.value = 'Existing local preference';
        modal.classList.add('show');
      }),
    };

    center.open('view.geneDetails');
    await flush();
    expect(center.activePaneId).toBe('ai.promptTemplates');
    expect(center.paneTitle.textContent).toBe('ChatBox');
    expect(center.nav.querySelector('[data-pane="ai.chatbox"]').getAttribute('aria-current')).toBe('page');
    expect(center.sectionSelect.value).toBe('ai.chatbox');
    expect(center.subnav.hidden).toBe(false);
    expect(center.subnav.querySelector('[data-subpane="ai.promptTemplates"]').getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(center.search('Prompt Template').find(entry => entry.controlId === 'deepGeneResearchPrompt')?.paneId).toBe(
      'ai.promptTemplates'
    );
    control.value = 'Unsaved neutral preference';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    center.subnav.querySelector('[data-subpane="ai.chatbox"]').click();
    await flush();
    center.subnav.querySelector('[data-subpane="ai.promptTemplates"]').click();
    await flush();
    expect(control.value).toBe('Unsaved neutral preference');
    expect(center.hasUnsavedChanges()).toBe(true);
    expect(window.genomeBrowser.showGeneDetailSettings).toHaveBeenCalledTimes(1);
    center.open('ai.memory');
    await flush();
    expect(center.subnav.hidden).toBe(true);
    // The old feature-panel gear still opens the same adopted host.
    center.close();
    window.genomeBrowser.showGeneDetailSettings();
    await flush();
    expect(center.activePaneId).toBe('ai.promptTemplates');
    expect(center.isModalShown('geneDetailSettingsModal')).toBe(true);
  });

  it('keeps unsaved template changes dirty unless persistence succeeds', async () => {
    center = mount();
    window.genomeBrowser = { saveGeneDetailSettings: vi.fn(async () => false) };
    center.open('ai.promptTemplates');
    await flush();
    const control = document.getElementById('deepGeneResearchPrompt');
    control.value = 'Neutral preference';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    expect(await center.saveAllDirtyHosts()).toBe(false);
    expect(center.hasUnsavedChanges()).toBe(true);
    expect(control.value).toBe('Neutral preference');
    window.genomeBrowser.saveGeneDetailSettings.mockResolvedValue(true);
    expect(await center.saveAllDirtyHosts()).toBe(true);
    expect(center.hasUnsavedChanges()).toBe(false);
  });

  it('gives every panel a group and a host, and every host at least one panel', () => {
    const groups = SettingsCenter.GROUPS.map(group => group.id);
    const ids = new Set();
    for (const pane of SettingsCenter.PANES) {
      expect(groups).toContain(pane.group);
      expect(SettingsCenter.HOSTS[pane.host]).toBeDefined();
      expect(ids.has(pane.id)).toBe(false);
      ids.add(pane.id);
    }
    for (const hostId of Object.keys(SettingsCenter.HOSTS)) {
      expect(SettingsCenter.PANES.some(pane => pane.host === hostId)).toBe(true);
    }
  });

  it('splits General Settings into one panel per tab, covering every tab', () => {
    const tabs = [...parsedIndex.querySelectorAll('#generalSettingsModal .llm-provider-tabs .tab-button')].map(
      button => button.dataset.tab
    );
    const paneTabs = SettingsCenter.PANES.filter(pane => pane.host === 'general').map(pane => pane.tab);
    expect([...paneTabs].sort()).toEqual([...tabs].sort());
  });

  it('ships the window markup and loads its script before the renderer', () => {
    expect(parsedIndex.getElementById('settingsCenterModal')).not.toBeNull();
    expect(indexHtml).toContain('href="css/settings-center.css"');
    expect(indexHtml.indexOf('modules/SettingsCenter.js')).toBeGreaterThan(0);
    expect(indexHtml.indexOf('modules/SettingsCenter.js')).toBeLessThan(indexHtml.indexOf('renderer-modular.js'));
  });

  it('every static host modal exists in index.html', () => {
    for (const host of Object.values(SettingsCenter.HOSTS)) {
      if (!host.modalId || ['chatboxSettingsModal', 'trackSettingsModal'].includes(host.modalId)) continue;
      expect(parsedIndex.getElementById(host.modalId)).not.toBeNull();
    }
  });

  it('has no duplicate clear-cache button ids (General Caching vs View Settings)', () => {
    expect(parsedIndex.querySelectorAll('#clearCacheBtn')).toHaveLength(1);
    expect(parsedIndex.querySelector('#viewSettingsModal #clearViewCacheBtn')).not.toBeNull();
  });
});

describe('SettingsCenter adoption and navigation', () => {
  it('localizes lazy settings without rewriting user values, and updates bound messages in place', async () => {
    center = mount();
    const i18n = new I18nManager();
    const messages = {
      'Show coverage': '显示覆盖深度',
      'Coverage for {{name}}': '{{name}} 的覆盖深度',
      'Open report': '打开报告',
    };
    i18n.observeDOM(center.modal);
    i18n.commitLanguage('zh-CN', { ui: { messages } }, {});
    try {
      const panel = center.modal.querySelector('#appearance-tab');
      panel.insertAdjacentHTML(
        'beforeend',
        `
        <label id="coverageTestLabel" data-i18n-copy><input type="checkbox" checked>Show coverage</label>
        <span class="user-value">Show coverage</span>
        <button data-i18n-copy-attrs="title" title="Open report"></button>
        <span class="track-status"></span>
      `
      );
      const label = panel.querySelector('#coverageTestLabel');
      const control = label.querySelector('input');
      const button = panel.querySelector('button[data-i18n-copy-attrs="title"]');
      const userValue = panel.querySelector('.user-value');
      const status = panel.querySelector('.track-status');
      i18n.bindMessage(status, 'Coverage for {{name}}', { name: userValue.textContent });
      await flush();
      expect(label.textContent.trim()).toBe('显示覆盖深度');
      expect(userValue.textContent).toBe('Show coverage');
      expect(button.title).toBe('打开报告');
      expect(status.textContent).toBe('Show coverage 的覆盖深度');
      i18n.commitLanguage('en', { ui: { messages: {} } }, {});
      expect(label.querySelector('input')).toBe(control);
      expect(control.checked).toBe(true);
      expect(label.textContent.trim()).toBe('Show coverage');
      expect(button.title).toBe('Open report');
      expect(status.textContent).toBe('Coverage for Show coverage');
    } finally {
      i18n.disconnect();
      document.documentElement.lang = 'en';
    }
  });

  it('updates the open pane and its search index without replacing controls on language change', async () => {
    const previousAPI = window.electronAPI;
    const getLocaleData = async (language, namespace) => ({
      success: true,
      data: JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src/locales', language, `${namespace}.json`), 'utf8')),
    });
    let onLanguageChanged;
    const changeLanguage = vi.fn(async language => {
      onLanguageChanged(language);
      return { success: true, language };
    });
    window.electronAPI = {
      getLocaleData,
      getCurrentLanguage: async () => 'en',
      changeLanguage,
      onLanguageChanged: callback => (onLanguageChanged = callback),
    };

    try {
      center = mount();
      const i18n = (window.i18nManager = new I18nManager());
      await i18n.init();
      center.open('general.appearance');
      const checkbox = document.getElementById('compactMode');
      const appearance = center.nav.querySelector('[data-pane="general.appearance"]');
      checkbox.checked = true;
      center.search('Interface Language');

      await i18n.changeLanguage('zh-CN');

      expect(document.documentElement.lang).toBe('zh-CN');
      expect(center.paneTitle.textContent).toBe('外观');
      expect(appearance.textContent.trim()).toBe('外观');
      expect(appearance.getAttribute('aria-current')).toBe('page');
      expect(center.search('界面语言').some(entry => entry.text === '界面语言')).toBe(true);
      expect(document.getElementById('compactMode')).toBe(checkbox);
      expect(checkbox.checked).toBe(true);
      expect(document.querySelector('#appearance-tab h4 i')).not.toBeNull();

      changeLanguage.mockRejectedValueOnce(new Error('Could not write the preference'));
      await expect(i18n.changeLanguage('en')).rejects.toThrow('Could not write the preference');
      expect(center.paneTitle.textContent).toBe('外观');

      await i18n.changeLanguage('en');
      expect(document.documentElement.lang).toBe('en');
      expect(center.paneTitle.textContent).toBe('Appearance');
      expect(center.search('Interface Language').some(entry => entry.text === 'Interface Language')).toBe(true);
    } finally {
      window.electronAPI = previousAPI;
      delete window.i18nManager;
      document.documentElement.lang = 'en';
    }
  });

  it('moves the settings modals into the window without changing their ids', () => {
    center = mount();
    for (const id of STATIC_MODALS) {
      const modal = document.getElementById(id);
      expect(modal.closest('#settingsCenterModal')).not.toBeNull();
      expect(modal.classList.contains('settings-center-embedded')).toBe(true);
    }
    expect(center.nav.querySelectorAll('.settings-center-nav-item')).toHaveLength(
      SettingsCenter.PANES.filter(pane => !pane.parent).length
    );
  });

  it('hides Cancel/Close and redundant per-panel Save buttons, which the window replaces', () => {
    center = mount();
    const cancel = [...document.querySelectorAll('#llmConfigModal .modal-footer button')].find(
      button => button.textContent.trim() === 'Cancel'
    );
    expect(cancel.classList.contains('settings-center-hidden')).toBe(true);
    expect(document.getElementById('saveLLMConfigBtn').classList.contains('settings-center-hidden')).toBe(true);
    expect(document.getElementById('saveOpenaiProviderBtn').classList.contains('settings-center-hidden')).toBe(true);
    expect(document.getElementById('saveGeneralSettings').classList.contains('settings-center-hidden')).toBe(true);
    expect(document.getElementById('testConnectionBtn').classList.contains('settings-center-hidden')).toBe(false);
    expect(document.getElementById('searchSettingsReset').classList.contains('settings-center-hidden')).toBe(false);
  });

  it('opens a panel through its manager and shows only that host', async () => {
    center = mount();
    const showConfigModal = vi.fn(() => document.getElementById('llmConfigModal').classList.add('show'));
    window.genomeBrowser = { llmConfigManager: { showConfigModal } };

    expect(center.open('ai.providers')).toBe(true);
    await flush();

    expect(showConfigModal).toHaveBeenCalledTimes(1);
    expect(center.isOpen).toBe(true);
    expect(document.body.classList.contains('settings-center-open')).toBe(true);
    expect(center.hostElements.get('llm').hidden).toBe(false);
    expect(center.hostElements.get('general').hidden).toBe(true);
    expect(document.getElementById('settingsCenterPaneTitle').textContent).toBe('Model Providers');

    // Returning to a panel in the same session does not reload it
    center.open('view.search');
    center.open('ai.providers');
    await flush();
    expect(showConfigModal).toHaveBeenCalledTimes(1);
  });

  it('opens the window at a panel whenever its modal is shown from elsewhere', async () => {
    center = mount();
    document.getElementById('mcpSettingsModal').classList.add('show');
    await flush();
    expect(center.isOpen).toBe(true);
    expect(center.activePaneId).toBe('ai.mcp');
  });

  it('treats an inline display (View Settings) as shown, too', async () => {
    center = mount();
    document.getElementById('viewSettingsModal').style.display = 'flex';
    await flush();
    expect(center.activePaneId).toBe('general.views');
  });

  it('keeps the panel when its manager hides the modal after Save', async () => {
    center = mount();
    const modal = document.getElementById('searchSettingsModal');
    modal.classList.add('show');
    await flush();

    modal.classList.remove('show');
    await flush();

    expect(center.isOpen).toBe(true);
    expect(modal.classList.contains('show')).toBe(true);
  });

  it('closes on the close button, on Escape, and when generic code hides the window', async () => {
    center = mount();
    center.open('view.search');
    document.querySelector('.settings-center-close').click();
    expect(center.isOpen).toBe(false);
    expect(document.getElementById('searchSettingsModal').classList.contains('show')).toBe(false);

    center.open('view.search');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(center.isOpen).toBe(false);

    center.open('view.search');
    document.getElementById('settingsCenterModal').classList.remove('show');
    await flush();
    expect(center.isOpen).toBe(false);
  });

  it('leaves Escape to a dialog opened on top of the window', () => {
    center = mount();
    center.open('ai.mcp');
    const dialog = document.createElement('div');
    dialog.className = 'modal show';
    document.body.appendChild(dialog);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(center.isOpen).toBe(true);
  });

  it('routes General Settings panels to the requested tab', async () => {
    center = mount();
    const switchTab = vi.fn();
    const showGeneralSettingsModal = vi.fn(async () => {});
    window.genomeBrowser = { showGeneralSettingsModal };
    window.generalSettingsManager = { switchTab };

    await center.selectPane(center.getPane('view.visualization'));
    expect(showGeneralSettingsModal).toHaveBeenCalledWith('visualization');
    expect(switchTab).toHaveBeenLastCalledWith('visualization');

    await center.selectPane(center.getPane('general.appearance'));
    expect(showGeneralSettingsModal).toHaveBeenCalledTimes(1);
    expect(switchTab).toHaveBeenLastCalledWith('appearance');
  });

  it('restores Visualization when the old System > Memory page was saved', async () => {
    center = mount();
    const configManager = { isInitialized: true, get: vi.fn(() => 'system.memory'), set: vi.fn() };
    const showGeneralSettingsModal = vi.fn();
    window.genomeBrowser = { configManager, showGeneralSettingsModal };
    center.open();
    await flush();

    expect(center.activePaneId).toBe('view.visualization');
    expect(showGeneralSettingsModal).toHaveBeenCalledWith('visualization');
    expect(configManager.set).toHaveBeenCalledWith('ui.settingsCenterLastPane', 'view.visualization');
    expect(center.nav.querySelector('[data-pane="system.memory"]')).toBeNull();
  });

  it('keeps the latest General Settings tab when the initial load finishes', async () => {
    center = mount();
    let finish;
    const loading = new Promise(resolve => {
      finish = resolve;
    });
    const switchTab = vi.fn();
    window.genomeBrowser = { showGeneralSettingsModal: vi.fn(() => loading) };
    window.generalSettingsManager = { switchTab };

    center.open('general.appearance');
    center.open('view.visualization');
    finish();
    await flush();

    expect(window.genomeBrowser.showGeneralSettingsModal).toHaveBeenCalledTimes(1);
    expect(switchTab.mock.calls).toEqual([['visualization']]);
    expect(center.activePaneId).toBe('view.visualization');
  });

  it('stays closed if a settings manager shows its modal after closing', async () => {
    center = mount();
    let finish;
    const loading = new Promise(resolve => {
      finish = resolve;
    });
    const modal = document.getElementById('generalSettingsModal');
    window.genomeBrowser = {
      showGeneralSettingsModal: async () => {
        await loading;
        modal.classList.add('show');
      },
    };

    center.open('general.appearance');
    center.close();
    finish();
    await flush();

    expect(center.isOpen).toBe(false);
    expect(modal.classList.contains('show')).toBe(false);
  });

  it('adopts a modal its manager builds on first use', async () => {
    center = mount();
    const modal = document.createElement('div');
    modal.id = 'chatboxSettingsModal';
    modal.className = 'modal show';
    modal.innerHTML = '<div class="modal-content"><div class="modal-body"></div></div>';
    document.body.appendChild(modal);
    await flush();
    expect(modal.closest('#settingsCenterModal')).not.toBeNull();
    expect(center.activePaneId).toBe('ai.chatbox');
  });

  it('answers toggle_settings_modal state questions', () => {
    center = mount();
    expect(center.managesModal('llmConfigModal')).toBe(true);
    expect(center.managesModal('literatureSettingsModal')).toBe(true);
    expect(center.managesModal('actionListModal')).toBe(false);
    center.open('ai.providers');
    expect(center.isModalShown('llmConfigModal')).toBe(true);
    expect(center.isModalShown('mcpSettingsModal')).toBe(false);
  });
});

describe('SettingsCenter search', () => {
  it('finds panels by name and by Chinese keyword', () => {
    center = mount();
    expect(center.search('model providers')[0].paneId).toBe('ai.providers');
    expect(center.search('主题')[0].paneId).toBe('general.appearance');
    expect(center.search('图标风格')[0].paneId).toBe('general.icons');
    expect(center.search('duotone')[0].paneId).toBe('general.icons');
    expect(center.search('reorder')[0].paneId).toBe('general.toolbar');
  });

  it('finds individual settings inside adopted panels, without their help text', () => {
    center = mount();
    const hit = center.search('reverse complement').find(entry => entry.kind === 'setting');
    expect(hit.paneId).toBe('view.search');
    expect(hit.text).toBe('Include Reverse Complement');

    const cache = center.search('cache size');
    expect(cache[0].paneId).toBe('projects.storage');
    expect(center.getPane('system.caching').id).toBe('projects.storage');

    const apiKeys = center.search('api key').filter(entry => entry.kind === 'setting');
    expect(apiKeys.length).toBeGreaterThan(3);
  });

  it('opens a result on its panel and internal tab', async () => {
    center = mount();
    const switchSearchSettingsTab = vi.fn();
    window.genomeBrowser = { navigationManager: { showSearchSettingsModal: vi.fn() } };
    // The search panel's tab buttons are wired by NavigationManager
    document
      .querySelectorAll('#searchSettingsModal .tab-button')
      .forEach(button => button.addEventListener('click', () => switchSearchSettingsTab(button.dataset.tab)));

    center.searchInput.value = 'history limit';
    center.runSearch('history limit');
    const index = center.searchResults.findIndex(entry => entry.kind === 'setting');
    await center.openResult(index);

    expect(center.activePaneId).toBe('view.search');
    expect(switchSearchSettingsTab).toHaveBeenCalledWith('history');
  });

  it('opens a collapsed section from a search result and clears the results', async () => {
    center = mount();
    const url = document.getElementById('mcpServerUrl');
    const legacy = url.closest('details');
    center.open('ai.mcp');
    center.searchInput.value = 'legacy server url';
    center.runSearch(center.searchInput.value);
    expect(center.searchInput.getAttribute('aria-expanded')).toBe('true');
    expect(center.searchInput.getAttribute('aria-activedescendant')).toBe('settings-center-result-0');
    expect(legacy.open).toBe(false);

    await center.openResult(0);
    expect(legacy.open).toBe(true);
    expect(center.searchInput.value).toBe('');
    expect(center.nav.hidden).toBe(false);
  });

  it('shows a message when nothing matches and restores the sections when cleared', () => {
    center = mount();
    center.runSearch('zzzz-not-a-setting');
    expect(center.results.textContent).toContain('No settings match');
    expect(center.nav.hidden).toBe(true);
    center.runSearch('');
    expect(center.nav.hidden).toBe(false);
  });
});

describe('Settings entry points', () => {
  const read = file => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

  it('binds Cmd/Ctrl+, to the Settings window', () => {
    const menu = read('src/main/menus/genome.js');
    expect(menu).toMatch(
      /label: 'Settings…',\s*accelerator: 'Cmd\+,',\s*click: \(\) => \{\s*deps\.sendToCurrentMainWindow\('open-settings'\)/
    );
    expect(menu).toContain("accelerator: 'Ctrl+,'");
  });

  it('allows the IPC channels the window uses', () => {
    const preload = read('src/preload.js');
    expect(preload).toContain("'open-settings'");
    expect(preload).toContain("'open-blast-config-window'");
    expect(preload).toContain("'open-blast-downloader-window'");
    expect(readIpcSource()).toContain("ipcMain.on('open-blast-config-window'");
    expect(read('src/renderer/renderer-modular.js')).toContain("ipcRenderer.on('open-settings'");
  });
});

describe('Search settings form', () => {
  it('keeps zero context length and opens the tab with an invalid number', async () => {
    center = mount();
    const setSearchSettings = vi.fn();
    const navigation = Object.create(NavigationManager.prototype);
    navigation.genomeBrowser = { configManager: { setSearchSettings } };
    window.genomeBrowser = { navigationManager: navigation };
    center.open('view.search');
    await flush();

    document.getElementById('searchContextLength').value = '0';
    expect(navigation.saveSearchSettings()).toBe(true);
    expect(setSearchSettings).toHaveBeenCalledWith(expect.objectContaining({ contextLength: 0 }));

    document.getElementById('searchTimeout').value = '301';
    expect(navigation.saveSearchSettings()).toBe(false);
    expect(document.querySelector('.search-settings-tab-content.active').dataset.tab).toBe('advanced');
    expect(setSearchSettings).toHaveBeenCalledTimes(1);
  });
});

it('opens Skills directly, loads previews on demand and updates the enabled count', async () => {
  await import('../../src/renderer/modules/MultiAgentSettingsManager.js');
  await import('../../src/renderer/modules/SkillsSettingsManager.js');
  center = mount();
  const skill = { id: 'demo', enabled: true, name: 'Demo' };
  const service = {
    ensureSnapshot: async () => {},
    getCachedSnapshot: () => ({}),
    getAllSkills: () => [skill],
    getSkill: vi.fn(async () => ({ success: true, guide: '<b>Guide</b>', workflow: { steps: [] } })),
    setSkillEnabled: async (_, enabled) => {
      skill.enabled = enabled;
      return { success: true };
    },
  };
  const manager = Object.create(window.MultiAgentSettingsManager.prototype);
  manager.loadSettingsToUI = manager.populateChatBoxOwnedControls = manager.syncAgentEnabledState = vi.fn();
  window.multiAgentSettingsManager = manager;
  const panel = new window.SkillsSettingsManager({ services: { skill: service } });
  window.skillsSettingsManager = panel;
  try {
    center.open('skills');
    await flush();
    expect(center.activePaneId).toBe('ai.skills');
    expect(document.querySelector('#skillsSettingsModal [id="skillsList"]')).toBeTruthy();
    expect(document.querySelector('#multiAgentSettingsModal [data-tab="skills"]')).toBeNull();
    expect(document.querySelector('#multiAgentSettingsModal #skillsList')).toBeNull();
    expect(center.getPane('ai.agents').label).toBe('Agents');
    expect(center.getPane('ai.skills').host).toBe('skills');
    expect(center.search('Skills').find(entry => entry.paneId === 'ai.skills')).toBeTruthy();
    expect(center.getTrackableControls('skills')).toEqual([]);
    expect(document.getElementById('settingsCenterSaveBtn').disabled).toBe(true);
    expect(service.getSkill).not.toHaveBeenCalled();
    const details = document.querySelector('.skill-preview');
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await flush();
    expect(details.querySelector('pre').textContent).toContain('<b>Guide</b>');
    expect(details.querySelector('b')).toBeNull();
    expect(details.querySelector('pre').textContent).toContain('steps');
    document.querySelector('.skill-toggle').click();
    await flush();
    expect(document.getElementById('skillsSummary').textContent).toContain('0 enabled');
    expect(document.querySelector('.skill-preview')).toBeNull();
    expect(document.getElementById('settingsCenterSaveBtn').disabled).toBe(true);
    center.open('ai.agents', { tab: 'skills' });
    await flush();
    expect(center.activePaneId).toBe('ai.skills');
    center.open('ai.agents');
    await flush();
    expect(center.activePaneId).toBe('ai.agents');
    expect(document.querySelector('#multiAgentSettingsModal #system-tab.active')).toBeTruthy();
  } finally {
    window.removeEventListener('codexomics:skills-updated', panel.handleSkillsUpdated);
    delete window.skillsSettingsManager;
    delete window.multiAgentSettingsManager;
  }
});

describe('SettingsCenter unified save button', () => {
  it('starts disabled, activates on changes, and deactivates when reverted', async () => {
    center = mount();
    center.open('general.appearance');
    await flush();

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn).not.toBeNull();
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.classList.contains('has-changes')).toBe(false);

    const compact = document.getElementById('compactMode');
    compact.checked = !compact.checked;
    compact.dispatchEvent(new Event('change', { bubbles: true }));

    expect(saveBtn.disabled).toBe(false);
    expect(saveBtn.classList.contains('has-changes')).toBe(true);
    expect(center.hasUnsavedChanges()).toBe(true);

    // Reverting to the original value deactivates Save
    compact.checked = !compact.checked;
    compact.dispatchEvent(new Event('change', { bubbles: true }));

    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.classList.contains('has-changes')).toBe(false);
    expect(center.hasUnsavedChanges()).toBe(false);
  });

  it('saves all dirty hosts when clicked and resets button state', async () => {
    center = mount();
    const onGeneralSave = vi.fn();
    const onSearchSave = vi.fn();
    document.getElementById('saveGeneralSettings').addEventListener('click', onGeneralSave);
    document.getElementById('searchSettingsSave').addEventListener('click', onSearchSave);

    center.open('general.appearance');
    await flush();
    const compact = document.getElementById('compactMode');
    compact.checked = !compact.checked;
    compact.dispatchEvent(new Event('change', { bubbles: true }));

    center.open('view.search');
    await flush();
    const contextLen = document.getElementById('searchContextLength');
    contextLen.value = '42';
    contextLen.dispatchEvent(new Event('input', { bubbles: true }));

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn.disabled).toBe(false);

    saveBtn.click();
    await flush();

    expect(onGeneralSave).toHaveBeenCalledTimes(1);
    expect(onSearchSave).toHaveBeenCalledTimes(1);
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.classList.contains('has-changes')).toBe(false);
  });

  it('deactivates when a panel footer Save button is clicked directly', async () => {
    center = mount();
    center.open('general.appearance');
    await flush();

    const compact = document.getElementById('compactMode');
    compact.checked = !compact.checked;
    compact.dispatchEvent(new Event('change', { bubbles: true }));

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn.disabled).toBe(false);

    document.getElementById('saveGeneralSettings').click();
    await flush();

    expect(saveBtn.disabled).toBe(true);
  });

  it('syncs per-provider LLM save without clearing other edited providers', async () => {
    center = mount();
    center.open('ai.providers');
    await flush();

    const openaiKey = document.getElementById('openaiApiKey');
    const anthropicKey = document.getElementById('anthropicApiKey');
    openaiKey.value = 'sk-openai-test';
    openaiKey.dispatchEvent(new Event('input', { bubbles: true }));
    anthropicKey.value = 'sk-anthropic-test';
    anthropicKey.dispatchEvent(new Event('input', { bubbles: true }));

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn.disabled).toBe(false);

    // Saving only OpenAI keeps Anthropic dirty
    document.getElementById('saveOpenaiProviderBtn').click();
    await flush();
    expect(saveBtn.disabled).toBe(false);

    // Saving Anthropic clears the remaining change
    document.getElementById('saveAnthropicProviderBtn').click();
    await flush();
    expect(saveBtn.disabled).toBe(true);
  });

  it('ignores auto-saving controls such as language, plasmid, and literature', async () => {
    center = mount();
    const saveBtn = document.getElementById('settingsCenterSaveBtn');

    center.open('general.appearance');
    await flush();
    const lang = document.getElementById('languageSelect');
    if (lang) {
      lang.value = lang.options[lang.options.length - 1]?.value || 'zh-CN';
      lang.dispatchEvent(new Event('change', { bubbles: true }));
    }
    expect(saveBtn.disabled).toBe(true);

    center.open('plasmid.appearance');
    await flush();
    const colorMode = document.getElementById('plasmidColorMode');
    colorMode.value = 'strand';
    colorMode.dispatchEvent(new Event('change', { bubbles: true }));
    expect(saveBtn.disabled).toBe(true);

    center.open('ai.literature');
    await flush();
    const pageSize = document.getElementById('settingsLiteraturePageSize');
    pageSize.value = '25';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
    expect(saveBtn.disabled).toBe(true);
  });

  it('keeps the host dirty when validation fails on Save', async () => {
    center = mount();
    center.open('view.search');
    await flush();

    const timeout = document.getElementById('searchTimeout');
    timeout.value = '301';
    timeout.dispatchEvent(new Event('input', { bubbles: true }));

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn.disabled).toBe(false);

    saveBtn.click();
    await flush();

    expect(saveBtn.disabled).toBe(false);
    expect(center.hasUnsavedChanges()).toBe(true);
  });

  it('supports Cmd/Ctrl+S shortcut and clears dirty state on close', async () => {
    center = mount();
    const onGeneralSave = vi.fn();
    document.getElementById('saveGeneralSettings').addEventListener('click', onGeneralSave);

    center.open('general.appearance');
    await flush();
    const compact = document.getElementById('compactMode');
    compact.checked = !compact.checked;
    compact.dispatchEvent(new Event('change', { bubbles: true }));

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, cancelable: true }));
    await flush();
    expect(onGeneralSave).toHaveBeenCalledTimes(1);
    expect(document.getElementById('settingsCenterSaveBtn').disabled).toBe(true);

    // Dirty again, then close -> resets on reopen
    compact.checked = !compact.checked;
    compact.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.getElementById('settingsCenterSaveBtn').disabled).toBe(false);

    center.close();
    expect(document.getElementById('settingsCenterSaveBtn').disabled).toBe(true);
  });

  it('activates Save even when a control listener mutates DOM textContent or calls stopPropagation', async () => {
    center = mount();
    center.open('general.navigation');
    await flush();

    const slider = document.getElementById('wheelZoomSensitivity');
    const valueSpan = document.getElementById('wheelZoomSensitivityValue');
    slider.addEventListener('input', e => {
      e.stopPropagation();
      if (valueSpan) valueSpan.textContent = e.target.value;
    });

    slider.value = '0.35';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn.disabled).toBe(false);
    expect(center.hasUnsavedChanges()).toBe(true);
  });

  it('activates Save when dynamic controls are added or removed inside a host', async () => {
    center = mount();
    center.open('tools.external');
    await flush();

    const addBtn = document.getElementById('addCustomToolBtn');
    const modal = document.getElementById('externalToolsModal');
    addBtn.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.id = 'customToolDynamicInput';
      modal.querySelector('.modal-body').appendChild(input);
    });

    addBtn.click();
    await flush();

    const saveBtn = document.getElementById('settingsCenterSaveBtn');
    expect(saveBtn.disabled).toBe(false);
    expect(center.hasUnsavedChanges()).toBe(true);
  });
});

describe('AI Search settings panel', () => {
  const originalIpc = window.ipcRenderer;

  afterEach(() => {
    if (originalIpc) window.ipcRenderer = originalIpc;
    else delete window.ipcRenderer;
  });

  function mockSearchSettings(initial = {}) {
    const state = { online: false, history: false, embedding: '', hasKey: false, ...initial };
    const invoke = vi.fn(async (channel, change) => {
      if (channel !== 'workspace-search:settings') return null;
      if (change) {
        state.online = change.online === true;
        state.history = change.history === true;
        state.embedding = String(change.embedding || '').trim();
        if (change.clear) state.hasKey = false;
        else if (change.key) state.hasKey = true;
      }
      return { ...state };
    });
    window.ipcRenderer = { invoke };
    return { state, invoke };
  }

  it('indexes the new source and key controls on the AI Search pane', () => {
    center = mount();
    for (const [query, id] of [
      ['Allow online queries after review', 'aiSearchOnline'],
      ['Search project chat history', 'aiSearchHistory'],
      ['Ollama embedding model', 'aiSearchEmbedding'],
      ['Brave Search API key', 'aiSearchKey'],
      ['Remove saved key', 'aiSearchClear'],
    ]) {
      expect(center.search(query).find(entry => entry.controlId === id)?.paneId).toBe('ai.search');
    }
    expect(center.search('Allow online queries after review').find(e => e.controlId === 'aiSearchOnline').text).toBe(
      'Allow online queries after review'
    );
  });

  it('syncs key status, password reveal and remove-key availability', async () => {
    const { state, invoke } = mockSearchSettings({ hasKey: true, online: true, embedding: 'nomic-embed-text' });
    center = mount();
    center.open('ai.search');
    await vi.waitFor(() => expect(document.getElementById('aiSearchEmbedding').value).toBe('nomic-embed-text'));
    await flush();

    const keyInput = document.getElementById('aiSearchKey');
    const clearInput = document.getElementById('aiSearchClear');
    const revealButton = document.getElementById('aiSearchKeyReveal');
    const badge = document.getElementById('aiSearchKeyBadge');

    expect(state.online).toBe(true);
    expect(document.getElementById('aiSearchOnline').checked).toBe(true);
    expect(document.getElementById('aiSearchEmbedding').value).toBe('nomic-embed-text');
    expect(keyInput.value).toBe('');
    expect(keyInput.type).toBe('password');
    expect(keyInput.placeholder).toBe('Leave blank to keep saved key');
    expect(badge.dataset.state).toBe('configured');
    expect(clearInput.disabled).toBe(false);
    expect(keyInput.disabled).toBe(false);
    expect(invoke).toHaveBeenCalledWith('workspace-search:settings', null);

    revealButton.click();
    expect(keyInput.type).toBe('text');
    expect(revealButton.getAttribute('aria-pressed')).toBe('true');
    expect(revealButton.getAttribute('aria-label')).toBe('Hide API key');
    revealButton.click();
    expect(keyInput.type).toBe('password');
    expect(revealButton.getAttribute('aria-pressed')).toBe('false');

    clearInput.checked = true;
    clearInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(keyInput.disabled).toBe(true);
    expect(revealButton.disabled).toBe(true);
    clearInput.checked = false;
    clearInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(keyInput.disabled).toBe(false);
    expect(revealButton.disabled).toBe(false);

    keyInput.value = 'new-secret-key';
    keyInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(center.hasUnsavedChanges()).toBe(true);
    expect(await center.saveAllDirtyHosts()).toBe(true);
    expect(state.hasKey).toBe(true);
    expect(center.hasUnsavedChanges()).toBe(false);
    expect(keyInput.value).toBe('');
    expect(document.getElementById('aiSearchStatus').textContent).toBe('Saved');

    clearInput.checked = true;
    expect(await center.aiSearchSettings(true)).toBe(true);
    expect(state.hasKey).toBe(false);
    expect(clearInput.checked).toBe(false);
    expect(clearInput.disabled).toBe(true);
    expect(badge.dataset.state).toBe('missing');
    expect(keyInput.placeholder).toBe('Paste your Brave Search API key');
  });

  it('shows error feedback when settings persistence fails', async () => {
    window.ipcRenderer = {
      invoke: vi.fn(async () => {
        throw new Error('Keychain unavailable');
      }),
    };
    center = mount();
    expect(await center.aiSearchSettings(true)).toBe(false);
    const status = document.getElementById('aiSearchStatus');
    expect(status.textContent).toBe('Keychain unavailable');
    expect(status.classList.contains('is-error')).toBe(true);
  });

  it('provides matching English and Chinese keys for every AI Search i18n marker', () => {
    const en = JSON.parse(fs.readFileSync('src/locales/en/settings.json', 'utf8'));
    const zh = JSON.parse(fs.readFileSync('src/locales/zh-CN/settings.json', 'utf8'));
    expect(Object.keys(zh.aiSearch).sort()).toEqual(Object.keys(en.aiSearch).sort());
    expect(Object.keys(zh.panes.ai.search).sort()).toEqual(Object.keys(en.panes.ai.search).sort());

    const lookup = (catalog, key) =>
      key
        .replace(/^settings:/, '')
        .split('.')
        .reduce((node, part) => node?.[part], catalog);
    for (const element of parsedIndex
      .getElementById('aiSearchModal')
      .querySelectorAll('[data-i18n], [data-i18n-placeholder]')) {
      for (const attr of ['data-i18n', 'data-i18n-placeholder']) {
        const key = element.getAttribute(attr);
        if (!key) continue;
        expect(typeof lookup(en, key)).toBe('string');
        expect(typeof lookup(zh, key)).toBe('string');
      }
    }
  });
});

describe('Settings document flicker prevention', () => {
  afterEach(() => {
    if (center) center.documentMode = false;
    delete window.electronAPI;
    delete window.ipcRenderer;
    delete window.i18nManager;
    document.documentElement.classList.remove('settings-document');
    window.history.replaceState({}, '', '/');
  });

  it('marks html.settings-document synchronously in index.html head and hides #app in CSS', () => {
    const headHtml = parsedIndex.head.innerHTML;
    expect(headHtml).toContain("new URLSearchParams(window.location.search).has('settingsDocument')");
    expect(headHtml).toContain("document.documentElement.classList.add('settings-document')");

    const css = fs.readFileSync(path.join(process.cwd(), 'src/renderer/css/settings-center.css'), 'utf8');
    expect(css).toContain(':is(html, body).settings-document #app');
    expect(css).toContain(':is(html, body).settings-document #settingsCenterModal');
    expect(css).toContain('transition: none;');
  });

  it('waits for initial pane load and i18n before signalling settingsDocument ready', async () => {
    window.history.replaceState({}, '', '/?settingsDocument=1');
    const calls = [];
    let eventHandler = null;
    window.electronAPI = {
      settingsDocument: vi.fn(async (action, payload) => {
        calls.push([action, payload]);
        return true;
      }),
    };
    window.ipcRenderer = {
      on: vi.fn((channel, handler) => {
        if (channel === 'settings-document:event') eventHandler = handler;
      }),
    };

    let resolveI18n;
    let resolveGeneral;
    window.i18nManager = {
      init: vi.fn(() => new Promise(resolve => {resolveI18n = resolve;})),
      t: (_key, opts) => opts?.defaultValue || '',
      updateDOM: vi.fn(),
    };
    window.genomeBrowser = {
      configManager: { saveConfig: vi.fn(async () => ({ success: true })) },
      settingsReady: Promise.resolve(),
      chatManager: { chatSettingsReady: Promise.resolve() },
      showGeneralSettingsModal: vi.fn(() => new Promise(resolve => {resolveGeneral = resolve;})),
    };

    const app = document.createElement('div');
    app.id = 'app';
    document.body.innerHTML = [
      app.outerHTML,
      parsedIndex.getElementById('settingsCenterModal').outerHTML,
      ...STATIC_MODALS.map(id => parsedIndex.getElementById(id).outerHTML),
    ].join('\n');
    center = new SettingsCenter().init();

    expect(document.documentElement.classList.contains('settings-document')).toBe(true);
    expect(eventHandler).toBeTypeOf('function');

    eventHandler({}, 'open', { paneId: 'general.appearance', target: 1 });
    await flush();
    expect(calls.some(([action]) => action === 'ready')).toBe(false);

    resolveI18n();
    await flush();
    expect(window.genomeBrowser.showGeneralSettingsModal).toHaveBeenCalledTimes(1);
    expect(calls.some(([action]) => action === 'ready')).toBe(false);

    resolveGeneral();
    await center.documentQueue;
    expect(calls.filter(([action]) => action === 'ready')).toHaveLength(1);
  });

  it('defers doc.focus() until settingsDocument finishes loading and signals ready', () => {
    const managerSource = fs.readFileSync(
      path.join(process.cwd(), 'src/main/workspace-host-manager.js'),
      'utf8'
    );
    const fnStart = managerSource.indexOf('async function openSettingsDocument');
    const fnEnd = managerSource.indexOf('\nfunction getToolDocuments', fnStart);
    const body = managerSource.slice(fnStart, fnEnd);

    const loadingAwait = body.indexOf('await doc.loading;');
    const readyAwait = body.indexOf('await doc.readyPromise;');
    const focusCall = body.indexOf('doc.focus();', loadingAwait);
    expect(loadingAwait).toBeGreaterThan(-1);
    expect(readyAwait).toBeGreaterThan(loadingAwait);
    expect(focusCall).toBeGreaterThan(readyAwait);

    const ipcSource = readIpcSource();
    expect(ipcSource).toContain("case 'ready':");
    expect(ipcSource).toContain('doc.markReady?.();');
  });
});

describe('SettingsCenter sidebar splitter', () => {
  function createPointerEvent(type, init = {}) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { button: 0, pointerId: 1, clientX: 0, clientY: 0, ...init });
    return event;
  }

  it('drags via UIManager.bindSplitterDrag, clamps to layout bounds, and persists width', () => {
    center = mount();
    const layout = document.querySelector('.settings-center-layout');
    const sidebar = document.getElementById('settingsCenterSidebar');
    const splitter = document.getElementById('settingsCenterSplitter');

    Object.defineProperty(layout, 'clientWidth', { configurable: true, value: 900 });
    Object.defineProperty(sidebar, 'offsetWidth', { configurable: true, value: 232 });

    expect(splitter.getAttribute('role')).toBe('separator');
    expect(splitter.getAttribute('aria-orientation')).toBe('vertical');
    expect(splitter.getAttribute('aria-controls')).toBe('settingsCenterSidebar');

    splitter.dispatchEvent(createPointerEvent('pointerdown', { clientX: 232, pointerId: 7 }));
    expect(splitter.classList.contains('resizing')).toBe(true);
    expect(document.body.style.cursor).toBe('col-resize');

    splitter.dispatchEvent(createPointerEvent('pointermove', { clientX: 312, pointerId: 7 }));
    splitter.dispatchEvent(createPointerEvent('pointerup', { clientX: 312, pointerId: 7 }));

    expect(splitter.classList.contains('resizing')).toBe(false);
    expect(document.body.style.cursor).toBe('');
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('312px');
    expect(splitter.getAttribute('aria-valuenow')).toBe('312');
    expect(localStorage.getItem(SettingsCenter.SIDEBAR_STORAGE_KEY)).toBe('312');

    // Clamp to max (min(420, 900 * 0.5, 900 - 360) = 420)
    splitter.dispatchEvent(createPointerEvent('pointerdown', { clientX: 312, pointerId: 8 }));
    splitter.dispatchEvent(createPointerEvent('pointerup', { clientX: 900, pointerId: 8 }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('420px');

    // Clamp to min (160)
    splitter.dispatchEvent(createPointerEvent('pointerdown', { clientX: 420, pointerId: 9 }));
    splitter.dispatchEvent(createPointerEvent('pointerup', { clientX: 20, pointerId: 9 }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('160px');
    expect(localStorage.getItem(SettingsCenter.SIDEBAR_STORAGE_KEY)).toBe('160');
  });

  it('restores saved width and clamps responsively without mutating preference', () => {
    localStorage.setItem(SettingsCenter.SIDEBAR_STORAGE_KEY, '360');
    center = mount();
    const layout = document.querySelector('.settings-center-layout');

    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('360px');
    expect(center.desiredSidebarWidth).toBe(360);

    // Narrow layout to 700px -> max = min(420, 350, 340) = 340
    Object.defineProperty(layout, 'clientWidth', { configurable: true, value: 700 });
    center.syncSidebarWidth();
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('340px');
    expect(center.desiredSidebarWidth).toBe(360);

    // Widen layout back to 1000px -> restores desired 360px
    Object.defineProperty(layout, 'clientWidth', { configurable: true, value: 1000 });
    center.syncSidebarWidth();
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('360px');
  });

  it('supports keyboard resizing, double-click reset, and reset-position button', () => {
    center = mount();
    const layout = document.querySelector('.settings-center-layout');
    const splitter = document.getElementById('settingsCenterSplitter');

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('242px');
    expect(localStorage.getItem(SettingsCenter.SIDEBAR_STORAGE_KEY)).toBe('242');

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('232px');

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('');
    expect(localStorage.getItem(SettingsCenter.SIDEBAR_STORAGE_KEY)).toBeNull();

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('242px');
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('');

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('242px');
    document.querySelector('.settings-center-reset-position').click();
    expect(layout.style.getPropertyValue('--settings-sidebar-width')).toBe('');
    expect(localStorage.getItem(SettingsCenter.SIDEBAR_STORAGE_KEY)).toBeNull();
  });

  it('ignores drag when splitter is hidden in compact stacked layout', () => {
    center = mount();
    const splitter = document.getElementById('settingsCenterSplitter');
    splitter.style.display = 'none';

    splitter.dispatchEvent(createPointerEvent('pointerdown', { clientX: 232, pointerId: 11 }));
    expect(splitter.classList.contains('resizing')).toBe(false);
  });
});
