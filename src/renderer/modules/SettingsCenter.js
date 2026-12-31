/**
 * SettingsCenter - one window for every CodeXomics preference.
 *
 * The settings panels predate this window: each manager owns a modal
 * (generalSettingsModal, llmConfigModal, ...) and fills it in its own
 * show method. The Settings window adopts those modals instead of copying
 * them. At startup each one moves into a "host" inside #settingsCenterModal and
 * keeps its id, its listeners and its manager.
 *
 * Two rules keep the managers unaware of the move:
 * - Opening a panel still goes through the manager's show method, which
 *   loads current values and adds `.show` to its modal.
 * - Whenever an adopted modal gains `.show`, from this window or from any
 *   other caller (menus, toolbar, the AI toggle_settings_modal tool, a link
 *   in another panel), the Settings window displays that panel. A manager
 *   that hides its modal after Save leaves it in place; only this window's
 *   close button (or Escape) closes it.
 *
 * Panels with no modal of their own (Literature, BLAST+) are rendered here.
 */
class SettingsCenter {
  static GROUPS = Object.freeze([
    { id: 'general', label: 'General', color: '#64748b' },
    { id: 'view', label: 'Genome View', color: '#0284c7' },
    { id: 'plasmid', label: 'Plasmid View', color: '#0d9488' },
    { id: 'ai', label: 'AI Assistant', color: '#7c3aed' },
    { id: 'tools', label: 'Tools', color: '#d97706' },
    { id: 'projects', label: 'Projects & Storage', color: '#0891b2' },
    { id: 'system', label: 'System', color: '#059669' },
  ]);

  /**
   * Where each panel lives. `modalId` hosts adopt an existing modal;
   * `native` hosts are rendered by this class.
   */
  static HOSTS = Object.freeze({
    general: { modalId: 'generalSettingsModal', hidesTabs: true, saveButton: '#saveGeneralSettings' },
    views: { modalId: 'viewSettingsModal', saveButton: '#saveViewSettingsBtn' },
    plasmid: { modalId: 'plasmidSettingsModal' },
    tracks: { modalId: 'trackSettingsModal', wrapper: 'tracks', saveButton: '#applyTrackSettings' },
    geneDetails: { modalId: 'geneDetailSettingsModal', saveButton: '#saveGeneDetailSettingsBtn' },
    search: { modalId: 'searchSettingsModal', saveButton: '#searchSettingsSave' },
    llm: { modalId: 'llmConfigModal', saveButton: '#saveLLMConfigBtn' },
    chatbox: { modalId: 'chatboxSettingsModal', saveButton: '#chatboxSaveSettingsBtn' },
    agents: { modalId: 'multiAgentSettingsModal', saveButton: '#saveMultiAgentSettingsBtn' },
    skills: { modalId: 'skillsSettingsModal' },
    memory: { modalId: 'memorySettingsModal', saveButton: '#saveMemorySettingsBtn' },
    aiSearch: { modalId: 'aiSearchModal', saveButton: '#saveAiSearch' },
    knowledge: { modalId: 'knowledgeSettingsModal', saveButton: '#saveKnowledgeSettingsBtn' },
    mcp: { modalId: 'mcpSettingsModal', saveButton: '#saveMCPSettingsBtn' },
    sidebar: { native: true },
    projects: { native: true },
    literature: { native: true, aliasModalId: 'literatureSettingsModal' },
    external: { modalId: 'externalToolsModal', saveButton: '#saveExternalTools' },
    blast: { native: true },
    backupRecovery: { native: true },
    plugins: {
      modalId: 'pluginManagementModal',
      saveButton: '#savePluginSettings',
      saveScope: '#settings-plugins-tab',
    },
  });

  static PANES = Object.freeze([
    {
      id: 'general.appearance',
      group: 'general',
      host: 'general',
      tab: 'appearance',
      label: 'Appearance',
      icon: 'fa-palette',
      description: 'Language, interface style, fonts and animations.',
      keywords: ['theme', 'style', 'color', 'font', 'language', 'dark', '外观', '主题', '语言', '字体', '颜色'],
    },
    {
      id: 'general.icons',
      group: 'general',
      host: 'general',
      tab: 'icons',
      label: 'Icons',
      icon: 'fa-shapes',
      description: 'Customize icons across the app. Changes are saved automatically.',
      keywords: ['icon style', 'banner logo', '标志', '徽标', '布局图标', 'duotone', 'stroke', 'line weight', 'fill', '图标', '图标风格', '双色', '线宽', '填充'],
    },
    {
      id: 'general.toolbar',
      group: 'general',
      host: 'general',
      tab: 'toolbar',
      label: 'Toolbar',
      icon: 'fa-screwdriver-wrench',
      description: 'Choose and arrange genome toolbar controls. Changes are saved automatically.',
      keywords: [
        'genome toolbar',
        'icons only',
        'buttons',
        'density',
        'reorder',
        '工具栏',
        '按钮',
        '排序',
      ],
    },
    {
      id: 'general.sidebar',
      group: 'general',
      host: 'sidebar',
      label: 'Sidebar Panels',
      icon: 'fa-table-columns',
      description: 'Choose panels, arrange the sidebar and control how it follows selections. Changes save automatically.',
      keywords: [
        'sidebar',
        'panels',
        'width',
        'position',
        'dock',
        'auto-follow',
        'follow',
        'auto-open',
        'startup',
        'pin',
        'inspect',
        'explore',
        'explore sections',
        'bookmarks',
        'operons',
        'protein structures',
        '侧栏',
        '侧边栏',
        '面板',
        '宽度',
        '跟随',
        '自动展开',
        '排序',
        '停靠',
        '固定',
        '探索子面板',
      ],
    },
    {
      id: 'general.navigation',
      group: 'view',
      host: 'general',
      tab: 'navigation',
      label: 'Navigation',
      icon: 'fa-compass',
      description: 'Wheel direction, shortcuts, sensitivity and zoom limits.',
      keywords: ['zoom', 'wheel', 'scroll', 'mouse', '导航', '缩放', '滚轮'],
    },
    {
      id: 'general.features',
      group: 'view',
      host: 'general',
      tab: 'features',
      label: 'Sequence Features',
      icon: 'fa-toggle-on',
      description: 'GC track, protein rows and operon prediction.',
      keywords: ['gc content', 'operon', 'translation', 'protein', '功能', '翻译'],
    },
    {
      id: 'general.views',
      group: 'view',
      host: 'views',
      label: 'Views',
      icon: 'fa-window-restore',
      description: 'View appearance, the position indicator and the view cache.',
      keywords: ['view', 'indicator', 'chromosome', 'cache', '视图'],
    },
    {
      id: 'view.visualization',
      group: 'view',
      host: 'general',
      tab: 'visualization',
      label: 'Visualization',
      icon: 'fa-chart-line',
      description: 'Track heights, sequence display and what moves while you drag the view.',
      keywords: [
        'track height',
        'drag',
        'rendering',
        'performance',
        'sequence',
        'line spacing',
        '可视化',
        '拖动',
        '渲染',
        '性能',
      ],
    },
    {
      id: 'view.tracks',
      group: 'view',
      host: 'tracks',
      label: 'Tracks',
      icon: 'fa-sliders',
      description: 'Per-track display options. A track header gear opens the same settings.',
      keywords: [
        'genes',
        'gc content',
        'gc skew',
        'reads',
        'variants',
        'wig',
        'primers',
        'rendering mode',
        'canvas',
        'svg',
        'gene height',
        'operon',
        'font size',
        'colors',
        '轨道',
        '基因',
        '读段',
        '变异',
      ],
    },
    {
      id: 'view.search',
      group: 'view',
      host: 'search',
      label: 'Search',
      icon: 'fa-magnifying-glass',
      description: 'Search scope, matching rules, result display and history.',
      keywords: ['case sensitive', 'reverse complement', 'history', 'scope', '搜索', '历史'],
    },
    {
      id: 'plasmid.layers',
      group: 'plasmid',
      host: 'plasmid',
      label: 'Map Layers',
      icon: 'fa-layer-group',
      description: 'Restriction sites, edits, GC rings, primer sites and coordinate scale.',
      keywords: ['plasmid', '质粒', 'circular', 'map', '环形', '图谱'],
    },
    {
      id: 'plasmid.layout',
      group: 'plasmid',
      host: 'plasmid',
      label: 'Layout & Labels',
      icon: 'fa-tags',
      description: 'Feature layout, track order and labels for features and restriction sites.',
      keywords: ['plasmid', '质粒', 'labels', '标签'],
    },
    {
      id: 'plasmid.appearance',
      group: 'plasmid',
      host: 'plasmid',
      label: 'Colors & Appearance',
      icon: 'fa-fill-drip',
      description: 'Feature colors, central record information and map legend.',
      keywords: ['plasmid', '质粒', 'colors', '配色'],
    },
    {
      id: 'plasmid.editing',
      group: 'plasmid',
      host: 'plasmid',
      label: 'Selection & Editing',
      icon: 'fa-mouse-pointer',
      description: 'Selection style, insertion markers and navigation hints.',
      keywords: ['plasmid', '质粒', 'selection', 'insertion', 'insert', 'paste', '选区', '插入', '粘贴'],
    },
    {
      id: 'ai.access',
      group: 'ai',
      host: 'general',
      tab: 'assistantAccess',
      label: 'Assistant Access',
      icon: 'fa-comment-dots',
      description: 'ChatBox requests and welcome suggestions.',
      keywords: ['助手访问', 'llm', 'suggestions', 'welcome', '对话'],
    },
    {
      id: 'ai.providers',
      group: 'ai',
      host: 'llm',
      label: 'Model Providers',
      icon: 'fa-brain',
      description: 'API keys, endpoints and the default model for each provider.',
      keywords: [
        'llm',
        'api key',
        'openai',
        'gemini',
        'deepseek',
        'moonshot',
        'kimi',
        'glm',
        'zhipu',
        'qwen',
        'dashscope',
        'xai',
        'grok',
        'mistral',
        'groq',
        'together',
        'doubao',
        'fireworks',
        'perplexity',
        'nvidia',
        'openrouter',
        'endpoint',
        'default model',
        '模型',
        '密钥',
        '大模型',
      ],
    },
    {
      id: 'ai.chatbox',
      group: 'ai',
      host: 'chatbox',
      label: 'ChatBox',
      icon: 'fa-robot',
      description: 'What the chat shows, how it responds and the welcome examples.',
      keywords: ['chat', 'streaming', 'thinking', 'tool calls', 'timeout', 'examples', '聊天', '对话'],
    },
    {
      id: 'ai.promptTemplates',
      parent: 'ai.chatbox',
      group: 'ai',
      host: 'geneDetails',
      label: 'Prompt Templates',
      icon: 'fa-file-lines',
      description: 'Advanced settings for existing prompt templates.',
      keywords: ['deep gene research', 'gene details', 'prompt', 'gene panel', '基因详情', '提示词', '模板'],
    },
    {
      id: 'ai.agents',
      group: 'ai',
      host: 'agents',
      label: 'Agents',
      icon: 'fa-users-gear',
      description: 'Agent mode, generation, execution limits and runtime context.',
      keywords: [
        'agent',
        'temperature',
        'sampling',
        'reasoning',
        'context',
        'runtime cache',
        'rounds',
        '智能体',
        '温度',
        '采样温度',
        '上下文',
      ],
    },
    {
      id: 'ai.skills',
      group: 'ai',
      host: 'skills',
      label: 'Skills',
      icon: 'fa-list-check',
      description: 'Manage installed and user-defined reusable assistant workflows.',
      keywords: ['skills', 'workflow', 'built-in', 'user skills', 'skill directory', '技能', '工作流', '自定义技能'],
    },
    {
      id: 'ai.memory',
      group: 'ai',
      host: 'memory',
      label: 'Memory',
      icon: 'fa-note-sticky',
      description: 'Long-term user preferences, decisions, workflow rules and memory management.',
      keywords: ['memory', 'long-term memory', 'preferences', 'legacy records', '记忆', '偏好', '长期记忆', '未分类'],
    },
    {
      id: 'ai.search',
      group: 'ai',
      host: 'aiSearch',
      label: 'AI Search',
      icon: 'fa-binoculars',
      description: 'Workspace document, web and literature search.',
      keywords: ['PubMed', 'Brave', 'Ollama', 'embedding', 'API key', '搜索', '文献', '联网', '密钥', '语义', '嵌入'],
    },
    {
      id: 'ai.knowledge',
      group: 'ai',
      host: 'knowledge',
      label: 'Knowledge Base',
      icon: 'fa-book-bookmark',
      description: 'Knowledge access, AI write policy, retrieval, scope and the Knowledge Base manager entry.',
      keywords: [
        'knowledge',
        'kb',
        'retrieval',
        'embedding',
        'vector',
        'fts5',
        'provenance',
        'write policy',
        '知识库',
        '检索',
        '向量',
        '溯源',
        '写入策略',
      ],
    },
    {
      id: 'ai.mcp',
      group: 'ai',
      host: 'mcp',
      label: 'MCP Servers',
      icon: 'fa-server',
      description: 'External MCP servers the assistant can call.',
      keywords: ['mcp', 'server', 'tools', 'connection', '服务器'],
    },
    {
      id: 'ai.literature',
      group: 'tools',
      host: 'literature',
      label: 'Literature',
      icon: 'fa-book',
      description: 'How citations from literature searches are listed.',
      keywords: ['citations', 'papers', 'pubmed', 'page size', '文献', '引用'],
    },
    {
      id: 'tools.external',
      group: 'tools',
      host: 'external',
      label: 'External Tools',
      icon: 'fa-toolbox',
      description: 'Built-in web tools and your own tools in the Tools menu.',
      keywords: [
        'custom tool',
        '外部工具',
        'service urls',
        '服务地址',
        'chopchop',
        'progenfixer',
        'deep gene research url',
      ],
    },
    {
      id: 'tools.blast',
      group: 'tools',
      host: 'blast',
      label: 'BLAST+',
      icon: 'fa-bolt',
      description: 'The local BLAST+ installation used for sequence searches.',
      keywords: ['blast', 'blastn', 'blastp', 'executable', 'database', '比对'],
    },
    {
      id: 'tools.plugins',
      group: 'tools',
      host: 'plugins',
      label: 'Plugins',
      icon: 'fa-puzzle-piece',
      description: 'Installed plugins, plugin sources and plugin options.',
      keywords: ['plugin', 'marketplace', 'sandbox', 'extension', '插件'],
    },
    {
      id: 'projects.general',
      group: 'projects',
      host: 'projects',
      label: 'Projects',
      icon: 'fa-folder-open',
      description: 'Defaults for future new projects and interactive file imports.',
      keywords: ['project directory', 'import files', 'reference', 'copy', '项目', '导入', '目录'],
    },
    {
      id: 'projects.storage',
      group: 'projects',
      host: 'general',
      tab: 'caching',
      label: 'Storage',
      icon: 'fa-database',
      description: 'Workspace storage health, file caching and its size limit.',
      keywords: ['storage', 'cache', 'clear cache', 'sqlite', '缓存', '存储'],
    },
    {
      id: 'projects.backup-recovery',
      group: 'projects',
      host: 'backupRecovery',
      label: 'Backup & Recovery',
      icon: 'fa-box-archive',
      description: 'Verify project metadata and context backups, and restore independent copies.',
      keywords: ['backup', 'recovery', 'retention', 'restore', 'project', '备份', '恢复'],
    },
    {
      id: 'system.security',
      group: 'system',
      host: 'general',
      tab: 'security',
      label: 'Security',
      icon: 'fa-shield-halved',
      description: 'File and AI safety, downloads and plugin restrictions.',
      keywords: ['security', 'privacy', 'permissions', 'sandbox', '安全', '权限'],
    },
    {
      id: 'system.backup',
      group: 'system',
      host: 'general',
      tab: 'export',
      label: 'Import & Export Settings',
      icon: 'fa-file-export',
      description: 'Configuration import and export and file export defaults; does not back up project data.',
      keywords: ['backup', 'restore', 'import settings', 'export settings', 'reset', '备份', '导入', '导出', '重置'],
    },
    {
      id: 'system.about',
      group: 'system',
      host: 'general',
      tab: 'about',
      label: 'About',
      icon: 'fa-circle-info',
      description: 'Version, releases, documentation and runtime information.',
      keywords: ['version', 'about', 'changelog', 'downloads', 'license', 'electron', '关于', '版本', '更新日志'],
    },
  ]);

  static TRACK_TYPES = Object.freeze([
    { type: 'genes', label: 'Genes & Features' },
    { type: 'sequence', label: 'Sequence' },
    { type: 'sequenceLine', label: 'Single-line Sequence' },
    { type: 'gc', label: 'GC Content & Skew' },
    { type: 'reads', label: 'Aligned Reads' },
    { type: 'variants', label: 'Variants' },
    { type: 'wigTracks', label: 'WIG Tracks' },
    { type: 'primers', label: 'Primers' },
    { type: 'actions', label: 'Sequence Edits' },
  ]);

  /** Labels the search index reads from adopted panels. */
  static SEARCHABLE_SELECTOR =
    'h4, h5, label, legend, summary, .setting-label, .form-label, .checkbox-label, .settings-center-field-label, .modal-body button.btn, .settings-center-native-body button.btn';

  /** Internal tab panels of adopted modals, for revealing a search hit. */
  static TAB_PANEL_SELECTOR =
    '.tab-content, .provider-config, .search-settings-tab-content, .view-settings-pane, [data-tab-panel]';

  static TAB_LIST_SELECTOR =
    '.llm-provider-tabs, .search-settings-tabs, .multi-agent-tabs, .view-settings-nav, .plugin-management-tabs .tab-header';

  static TAB_BUTTON_SELECTOR = '.tab-button, .tab-btn, .view-settings-nav-btn, .settings-center-track-type';

  static DEFAULT_PANE = 'general.appearance';
  static SIDEBAR_STORAGE_KEY = 'settingsCenterSidebarWidth';
  static SIDEBAR_DEFAULT_WIDTH = 232;
  static SIDEBAR_MIN_WIDTH = 160;
  static SIDEBAR_MAX_WIDTH = 420;
  static MAIN_MIN_WIDTH = 360;

  constructor() {
    this.modal = null;
    this.layout = null;
    this.sidebar = null;
    this.splitter = null;
    this.desiredSidebarWidth = null;
    this.isOpen = false;
    this.activePaneId = null;
    this.activeHost = null;
    this.hostElements = new Map();
    this.adoptedModals = new Map(); // hostId -> modal element
    this.modalToHost = new Map();
    this.visitedHosts = new Set(); // hosts loaded during the current opening
    this.loadingHosts = new Map();
    this.hostSnapshots = new Map(); // hostId -> Map<controlKey, value>
    this.dirtyHosts = new Set();
    this.saveButton = null;
    this.saving = false;
    this.selection = 0;
    this.closing = false;
    this.searchIndex = null;
    this.searchResults = [];
    this.selectedResult = -1;
    this.trackType = 'genes';
    this.lastFocused = null;
    this.initialized = false;
    this.observers = [];
    this.documentListeners = [];
    this.windowBehaviorTimer = null;
    this.aiSearchHasKey = false;
    this.aiSearchFeedback = null;

    for (const [hostId, host] of Object.entries(SettingsCenter.HOSTS)) {
      if (host.modalId) this.modalToHost.set(host.modalId, hostId);
      if (host.aliasModalId) this.modalToHost.set(host.aliasModalId, hostId);
    }
  }

  // ---------------------------------------------------------------------------
  // Setup
  // ---------------------------------------------------------------------------

  init() {
    if (this.initialized) return this;
    this.modal = document.getElementById('settingsCenterModal');
    if (!this.modal) return this;

    this.layout = this.modal.querySelector('.settings-center-layout');
    this.sidebar = this.modal.querySelector('#settingsCenterSidebar') || this.modal.querySelector('.settings-center-sidebar');
    this.splitter = this.modal.querySelector('#settingsCenterSplitter');
    this.nav = this.modal.querySelector('#settingsCenterNav');
    this.results = this.modal.querySelector('#settingsCenterResults');
    this.searchInput = this.modal.querySelector('#settingsCenterSearch');
    this.searchStatus = this.modal.querySelector('#settingsCenterSearchStatus');
    this.clearSearchButton = this.modal.querySelector('.settings-center-clear-search');
    this.sectionSelect = this.modal.querySelector('#settingsCenterSection');
    this.hostsContainer = this.modal.querySelector('#settingsCenterHosts');
    this.subnav = this.modal.querySelector('#settingsCenterSubnav');
    this.paneTitle = this.modal.querySelector('#settingsCenterPaneTitle');
    this.paneDescription = this.modal.querySelector('#settingsCenterPaneDescription');
    this.paneIcon = this.modal.querySelector('#settingsCenterPaneIcon');
    this.saveButton = this.modal.querySelector('#settingsCenterSaveBtn');

    this.renderNav();
    this.createHosts();
    this.adoptAvailableModals();
    this.observeBody();
    this.bindEvents();
    this.initializeSidebarSplitter();
    this.listen(window, 'app-language-changed', () => this.updateLanguage());
    this.updateLanguage();
    this.updateSaveButtonState();
    this.documentMode = new URLSearchParams(window.location.search).has('settingsDocument');
    if (!this.documentMode) this.registerWindowBehavior();
    if (window.electronAPI?.settingsDocument) this.bindDocument();

    this.initialized = true;
    return this;
  }

  bindDocument() {
    const api = window.electronAPI;
    if (this.documentMode) {
      document.documentElement.classList.add('settings-document');
      document.body.classList.add('settings-document');
      const app = document.getElementById('app');
      if (app) app.inert = true;
      this.modal.setAttribute('role', 'main');
      this.modal.removeAttribute('aria-modal');
      this.modal.querySelector('.settings-center-close').classList.remove('modal-close');

      const button = this.modal.querySelector('#settingsPlacement');
      button.hidden = false;
      button.onclick = () => api.settingsDocument('placement');
      this.setPlacement(false);
    }
    this.documentQueue = Promise.resolve();
    window.ipcRenderer.on('settings-document:event', (_event, action, data) => {
      this.documentQueue = this.documentQueue.then(async () => {
        const gb = window.genomeBrowser;
        await gb?.settingsReady;
        if (this.documentMode) {
          await Promise.all([
            gb?.chatManager?.chatSettingsReady,
            window.i18nManager?.init?.(),
          ]);
        }
        if (action === 'host') this.remoteHost = data;
        if (action === 'preferences') await this.syncPreferences(data);
        if (action === 'apply') {
          const { type, fileId, settings, requestId } = data;
          let success = false;
          try {
            if (data.viewId !== gb.viewManager?.activeViewId) return;
            const saved = await gb.trackRenderer.saveTrackSettings(type, settings, fileId);
            if (saved?.success === false || data.viewId !== gb.viewManager?.activeViewId) return;
            if (type === 'genes') gb.navigationManager.setCircularMode(Boolean(settings.circularMode));
            gb.trackRenderer.applySettingsToTrack(type, settings, fileId);
            success = true;
          } finally {
            await api.settingsDocument('applied', { requestId, success });
          }
        }
        if (!this.documentMode) return;
        if (action === 'placement') this.setPlacement(data);
        if (action === 'close') return this.requestClose();
        if (action !== 'open') return;
        try {
          if (this.isOpen && !data.paneId) return;
          if (!this.trackTarget || (!this.dirtyHosts.has('tracks') && data.paneId === 'view.tracks')) {
            this.trackTarget = { target: data.target, loadId: data.loadId, viewId: data.viewId };
            if (data.trackType && data.trackSettings) {
              const renderer = gb.trackRenderer;
              renderer.trackSettings[renderer._instanceSettingsKey(data.trackType, data.fileId)] = data.trackSettings;
            }
          } else if (data.paneId === 'view.tracks') {
            this.open('view.tracks');
            await this.pendingSelection;
            return;
          }
          if (this.isOpen) this.clearSearch();
          this.open(data.paneId, data);
          await this.pendingSelection;
        } finally {
          await this.notifyDocumentReady();
        }
      }).catch(error => console.error('Settings document action failed', error));
    });
  }

  async notifyDocumentReady() {
    if (!this.documentMode || this.documentReadySent) return;
    this.documentReadySent = true;
    await window.electronAPI?.settingsDocument?.('ready');
  }

  setPlacement(detached) {
    const button = this.modal.querySelector('#settingsPlacement');
    button.title = button.ariaLabel = detached ? this.t('sidebar.dock', 'Return to workspace') : this.t('sidebar.detach', 'Open in separate window');
    button.querySelector('i').className = detached ? 'fas fa-down-left-and-up-right-to-center' : 'fas fa-up-right-from-square';
    this.detached = detached;
  }

  async syncPreferences(changed) {
    const gb = window.genomeBrowser;
    const manager = gb.configManager;
    await manager.waitForInit();
    const result = await window.electronAPI.loadConfigData();
    if (!result?.success) return;
    const config = result.config;
    // Merge only shared preferences. A tab may have unsaved state of its own.
    for (const key of ['sidebarPanels', 'sidebarVisibilityConfigured', 'sidebarVisible', 'viewSettings']) {
      if (changed.ui?.[key] && config.ui?.[key] !== undefined) {
        manager.config.ui[key] = config.ui[key];
        if (manager.persistedView?.ui) manager.persistedView.ui[key] = structuredClone(config.ui[key]);
      }
    }
    if (changed.ui?.sidebarPanels) {
      if (this.documentMode) this.renderSidebar({ fromExternalSync: true });
      else gb.uiManager.applySidebarPreferences(window.SidebarPreferences.read(manager));
    }
    if (changed.ui?.viewSettings && !this.documentMode) {
      gb.viewManager?.applyStoredViewSettings(manager.config.ui.viewSettings);
      gb.viewManager?.applyPositionIndicatorSettings();
    }
    if (changed.generalSettings && !this.documentMode) {
      Object.assign(manager.config.generalSettings, config.generalSettings);
      if (manager.persistedView?.generalSettings) Object.assign(manager.persistedView.generalSettings, structuredClone(config.generalSettings));
      await gb.generalSettingsManager.loadSettings();
      gb.generalSettingsManager.applySettings();
    }
    if (changed.preferences && !this.documentMode) {
      for (const key of Object.keys(changed.preferences)) {
        if (key === 'tracks' || !manager.constructor.PREFERENCE_SECTIONS.includes(key)) continue;
        if (Object.hasOwn(config.preferences || {}, key)) {
          manager.config[key] = config.preferences[key];
          if (manager.persistedView?.preferences) manager.persistedView.preferences[key] = structuredClone(config.preferences[key]);
        }
      }
      if (changed.preferences.externalTools) await gb.externalToolsManager?.loadSettings();
      if (changed.preferences.geneDetailSettings) gb.loadGeneDetailSettings();
      if (changed.preferences.plasmidDisplay) gb.plasmidView?.applyDisplaySettings(manager.config.plasmidDisplay);
      if (changed.preferences.literature) {
        window.literatureSettings?.loadSettings();
        window.enhancedCitationDisplay?.onSettingsChanged?.();
      }
      if (changed.preferences.mcpSettings) {
        const options = manager.config.mcpSettings;
        if (options.allowAutoActivation && options.autoConnect && !gb.chatManager.isConnected) gb.chatManager.setupMCPConnection();
        if (!options.autoConnect && gb.chatManager.isConnected) gb.chatManager.disconnectMCP();
      }
    }
    if (changed.marketplace && config.marketplace) {
      manager.config.marketplace = manager.mergeConfig(manager.config.marketplace, config.marketplace);
      if (manager.persistedView) {
        manager.persistedView.marketplace = structuredClone(manager.buildPersistableConfig().marketplace);
      }
      const marketplace =
        gb.pluginManagementUI?.getMarketplace?.() || gb.chatManager?.pluginManager?.marketplace || window.pluginMarketplace;
      if (marketplace?.loadMarketplaceSources) {
        marketplace.marketplaceSources.clear();
        await marketplace.loadMarketplaceSources();
      }
      const marketplaceUI = gb.pluginManagementUI?.marketplaceUI || window.pluginMarketplaceUI;
      if (marketplaceUI?.config?.initialize) {
        marketplaceUI.config.initialize();
        marketplaceUI.syncSourceFilterOptions?.();
      }
    }
  }

  async saveDocumentHost(hostId, modal) {
    const gb = window.genomeBrowser;
    if (hostId === 'llm') return gb.llmConfigManager.saveConfiguration();
    if (hostId === 'chatbox') return window.chatBoxSettingsManager.saveSettingsFromForm(modal);
    if (hostId === 'mcp') return gb.saveMCPSettings();
    const type = modal.dataset.trackType;
    const fileId = modal.dataset.fileId || null;
    const settings = gb.trackRenderer.collectSettingsFromModal(type, modal);
    const ok = await window.electronAPI.settingsDocument('apply', { ...this.trackTarget, type, fileId, settings });
    if (ok) gb.trackRenderer.trackSettings[gb.trackRenderer._instanceSettingsKey(type, fileId)] = settings;
    if (!ok) window.alert(this.t('sidebar.unavailable', 'The source genome is no longer available.'));
    return ok;
  }

  async requestClose() {
    if (this.confirming) return;
    if (this.saving) {
      this.closeAfterSave = true;
      return;
    }
    this.confirming = true;
    const api = window.electronAPI;
    try {
      await this.sidebarSave;
      if (this.dirtyHosts.size) {
        const dialog = document.createElement('dialog');
        dialog.className = 'settings-confirm';
        const title = document.createElement('h3');
        title.textContent = this.t('sidebar.confirm', 'Save changes before closing Settings?');
        dialog.append(title);
        const choice = new Promise(resolve => dialog.onclose = () => resolve(dialog.returnValue));
        for (const action of ['cancel', 'discard', 'save']) {
          const button = document.createElement('button');
          button.className = 'btn ' + (action === 'save' ? 'btn-primary' : 'btn-secondary');
          button.textContent = this.t('sidebar.' + action, action);
          button.onclick = () => dialog.close(action);
          dialog.append(button);
        }
        document.body.append(dialog);
        dialog.showModal();
        const answer = await choice;
        dialog.remove();
        if (answer !== 'discard' && (answer !== 'save' || !await this.saveAllDirtyHosts() || this.dirtyHosts.size)) {
          return api.settingsDocument('cancel');
        }
      }
      // Flush debounced immediate preferences, including the last selected page.
      const saved = await window.genomeBrowser.configManager.saveConfig({ requireMain: true });
      if (!saved?.success) {
        window.genomeBrowser.showNotification(this.t('saveFailed', 'Could not save settings.'), 'error');
        return api.settingsDocument('cancel');
      }
      await api.settingsDocument('close');
    } finally {
      this.confirming = false;
    }
  }

  renderNav() {
    const fragment = document.createDocumentFragment();
    this.sectionSelect.replaceChildren();
    for (const group of SettingsCenter.GROUPS) {
      const panes = SettingsCenter.PANES.filter(pane => pane.group === group.id && !pane.parent);
      if (panes.length === 0) continue;

      const section = document.createElement('div');
      const options = document.createElement('optgroup');
      section.dataset.group = options.dataset.group = group.id;
      options.label = group.label;
      section.className = 'settings-center-nav-group';
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', group.label);

      const heading = document.createElement('div');
      heading.className = 'settings-center-nav-heading';
      heading.textContent = group.label;
      section.appendChild(heading);

      for (const pane of panes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'settings-center-nav-item';
        button.dataset.pane = pane.id;
        button.style.setProperty('--settings-center-icon-bg', group.color);
        button.innerHTML = `<span class="settings-center-icon"><i class="fas ${pane.icon}" aria-hidden="true"></i></span><span class="settings-center-nav-label"></span>`;
        button.querySelector('.settings-center-nav-label').textContent = pane.label;
        section.appendChild(button);
        options.appendChild(new Option(pane.label, pane.id));
      }
      fragment.appendChild(section);
      this.sectionSelect.appendChild(options);
    }
    this.nav.replaceChildren(fragment);
  }

  t(key, defaultValue, options) {
    return window.i18nManager?.t(`settings:${key}`, { ...options, defaultValue }) || defaultValue;
  }

  paneLabel(pane) {
    return this.t(`panes.${pane.id}.title`, pane.label);
  }

  updateLanguage() {
    if (this.documentMode) this.setPlacement(this.detached);
    if (this.activeHost === 'sidebar') this.renderSidebar();
    for (const group of SettingsCenter.GROUPS) {
      const label = this.t(`groups.${group.id}`, group.label);
      const section = this.nav.querySelector(`[data-group="${group.id}"]`);
      const options = this.sectionSelect.querySelector(`[data-group="${group.id}"]`);
      if (options) options.label = label;
      if (!section) continue;
      section.setAttribute('aria-label', label);
      section.querySelector('.settings-center-nav-heading').textContent = label;
    }
    for (const pane of SettingsCenter.PANES.filter(pane => !pane.parent)) {
      const label = this.paneLabel(pane);
      this.nav.querySelector(`[data-pane="${pane.id}"] .settings-center-nav-label`).textContent = label;
      this.sectionSelect.querySelector(`option[value="${pane.id}"]`).textContent = label;
    }
    const tracks = this.hostElements.get('tracks');
    for (const { type, label } of SettingsCenter.TRACK_TYPES) {
      tracks.querySelector(`[data-track-type="${type}"]`).textContent = this.t(`trackPicker.${type}`, label);
    }
    const pane = this.activePaneId && this.getPane(this.activePaneId);
    if (pane) this.renderPaneHeader(pane);
    if (this.activeHost === 'blast') this.renderBlastStatus();
    this.refreshAiSearchLocalizedUi();
    this.updateSaveButtonState();
    this.searchIndex = null;
    if (!this.results.hidden && this.searchInput.value.trim()) this.runSearch(this.searchInput.value);
  }

  createHosts() {
    for (const [hostId, host] of Object.entries(SettingsCenter.HOSTS)) {
      const element = document.createElement('div');
      element.className = 'settings-center-host';
      element.dataset.host = hostId;
      element.hidden = true;

      if (host.native) {
        element.classList.add('settings-center-native');
        element.appendChild(this.buildNativeHost(hostId));
      } else if (host.wrapper === 'tracks') {
        element.classList.add('settings-center-tracks');
        element.appendChild(this.buildTrackPicker());
      }

      const loading = document.createElement('div');
      loading.className = 'settings-center-loading';
      loading.dataset.i18n = 'settings:loading';
      loading.textContent = 'Loading settings…';
      element.appendChild(loading);
      this.hostsContainer.appendChild(element);
      this.hostElements.set(hostId, element);
    }
  }

  /**
   * Adopt every hosted modal that already exists. Modals built on first use
   * (ChatBox, Track Settings) are adopted when they are added to the page.
   */
  adoptAvailableModals() {
    for (const [hostId, host] of Object.entries(SettingsCenter.HOSTS)) {
      if (!host.modalId || this.adoptedModals.has(hostId)) continue;
      const modal = document.getElementById(host.modalId);
      if (modal) this.adopt(hostId, modal);
    }
  }

  adopt(hostId, modal) {
    const hostElement = this.hostElements.get(hostId);
    if (!hostElement || this.adoptedModals.get(hostId) === modal) return;

    const wasShown = modal.classList.contains('show') || ['flex', 'block'].includes(modal.style.display);
    modal.classList.add('settings-center-embedded');
    modal.dataset.settingsHost = hostId;
    if (SettingsCenter.HOSTS[hostId].hidesTabs) modal.classList.add('settings-center-split-tabs');
    hostElement.appendChild(modal);
    this.adoptedModals.set(hostId, modal);
    this.hideRedundantButtons(hostId, modal);
    this.syncHostTabs(modal);
    window.i18nManager?.updateDOM(modal);
    this.searchIndex = null;

    const observer = new MutationObserver(mutations => {
      if (mutations.some(mutation => mutation.target === modal)) this.onModalStateChange(hostId, modal);
      if (mutations.some(mutation => mutation.addedNodes.length || mutation.removedNodes.length)) {
        this.searchIndex = null;
      }
      if (
        mutations.some(
          mutation =>
            mutation.target.matches?.(SettingsCenter.TAB_BUTTON_SELECTOR) ||
            [...mutation.addedNodes].some(node => node.matches?.(SettingsCenter.TAB_BUTTON_SELECTOR))
        )
      ) {
        this.syncHostTabs(modal);
      }
    });
    observer.observe(modal, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-track-type', 'data-file-id'],
      childList: true,
      subtree: true,
    });
    this.observers.push(observer);

    if (wasShown) this.onModalStateChange(hostId, modal);
  }

  /**
   * Cancel/Close buttons and per-panel Save buttons are replaced by the
   * window's own Close and unified Save buttons, so they are hidden while
   * staying in the DOM for manager bindings and unified save delegation.
   */
  hideRedundantButtons(hostId, modal) {
    modal.querySelectorAll('.modal-footer button, .modal-footer .btn').forEach(button => {
      const label = button.textContent.trim().toLowerCase();
      if (button.classList.contains('modal-close') || label === 'cancel' || label === 'close') {
        button.classList.add('settings-center-hidden');
      }
    });
    const host = SettingsCenter.HOSTS[hostId];
    if (host?.saveButton) {
      modal.querySelectorAll(host.saveButton).forEach(button => button.classList.add('settings-center-hidden'));
    }
    if (hostId === 'llm') {
      modal
        .querySelectorAll('.provider-field-actions, [id^="save"][id$="ProviderBtn"]')
        .forEach(element => element.classList.add('settings-center-hidden'));
    }
  }

  observeBody() {
    const observer = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1 || !node.id) continue;
          const hostId = this.modalToHost.get(node.id);
          if (hostId && SettingsCenter.HOSTS[hostId].modalId === node.id) this.adopt(hostId, node);
        }
      }
    });
    observer.observe(document.body, { childList: true });
    this.observers.push(observer);
  }

  /** Listen on document/window and remember it, so destroy() can undo it. */
  listen(target, type, handler, capture = false) {
    target.addEventListener(type, handler, capture);
    this.documentListeners.push([target, type, handler, capture]);
  }

  /** Stop observing and listening (tests, or a renderer being torn down). */
  destroy() {
    clearTimeout(this.windowBehaviorTimer);
    this.windowBehaviorTimer = null;
    this.close();
    this.observers.forEach(observer => observer.disconnect());
    this.documentListeners.forEach(([target, type, handler, capture]) =>
      target.removeEventListener(type, handler, capture)
    );
    this.observers = [];
    this.documentListeners = [];
    this.initialized = false;
  }

  bindEvents() {
    this.nav.addEventListener('click', event => {
      const item = event.target.closest('.settings-center-nav-item');
      if (item) this.open(item.dataset.pane);
    });
    this.nav.addEventListener('keydown', event => this.onNavKeydown(event));
    this.sectionSelect.addEventListener('change', () => this.open(this.sectionSelect.value));
    this.subnav.addEventListener('click', event => {
      const button = event.target.closest('button[data-subpane]');
      if (button) this.open(button.dataset.subpane);
    });

    this.modal
      .querySelectorAll('.settings-center-close')
      .forEach(button => button.addEventListener('click', () => this.close()));
    this.saveButton?.addEventListener('click', () => this.saveAllDirtyHosts());
    this.modal.querySelector('.settings-center-reset-position')?.addEventListener('click', () => {
      window.modalDragManager?.resetPosition?.('#settingsCenterModal');
      window.resizableModalManager?.resetSize?.('#settingsCenterModal');
      this.resetSidebarWidth();
    });

    this.searchInput.addEventListener('input', event => {
      if (!event.isComposing) this.runSearch(this.searchInput.value);
    });
    this.searchInput.addEventListener('compositionend', () => this.runSearch(this.searchInput.value));
    this.searchInput.addEventListener('keydown', event => this.onSearchKeydown(event));
    this.clearSearchButton.addEventListener('click', () => {
      this.clearSearch();
      this.searchInput.focus();
    });
    this.results.addEventListener('click', event => {
      const item = event.target.closest('.settings-center-result');
      if (item) this.openResult(Number(item.dataset.index));
    });

    this.hostsContainer.addEventListener('keydown', event => this.onHostTabKeydown(event));
    this.hostsContainer.addEventListener('input', event => this.onHostControlChange(event), true);
    this.hostsContainer.addEventListener('change', event => this.onHostControlChange(event), true);
    this.hostsContainer.addEventListener('click', event => this.onHostClick(event), true);

    // Generic modal code (a shared `.modal-close` handler, "close all dialogs")
    // may hide the window directly; treat that as closing it.
    const windowObserver = new MutationObserver(() => {
      if (this.isOpen && !this.modal.classList.contains('show')) {
        if (this.documentMode) this.modal.classList.add('show');
        this.close();
      }
    });
    windowObserver.observe(this.modal, { attributes: true, attributeFilter: ['class'] });
    this.observers.push(windowObserver);

    this.listen(document, 'keydown', event => this.onDocumentKeydown(event), true);
    this.listen(window, 'storage', event => {
      if (event.key === 'blast-config' && this.activeHost === 'blast') this.renderBlastStatus();
    });
    this.listen(window, 'focus', () => {
      if (this.isOpen && this.activeHost === 'blast') this.renderBlastStatus();
    });
  }

  getSidebarMaxWidth() {
    const layoutWidth = this.layout?.clientWidth || 0;
    if (layoutWidth <= 0) return SettingsCenter.SIDEBAR_MAX_WIDTH;
    return Math.max(
      SettingsCenter.SIDEBAR_MIN_WIDTH,
      Math.min(
        SettingsCenter.SIDEBAR_MAX_WIDTH,
        Math.floor(layoutWidth * 0.5),
        layoutWidth - SettingsCenter.MAIN_MIN_WIDTH
      )
    );
  }

  getCurrentSidebarWidth() {
    const inlineWidth = parseFloat(this.layout?.style.getPropertyValue('--settings-sidebar-width'));
    if (Number.isFinite(inlineWidth) && inlineWidth > 0) return inlineWidth;
    if (this.sidebar?.offsetWidth > 0) return this.sidebar.offsetWidth;
    if (Number.isFinite(this.desiredSidebarWidth) && this.desiredSidebarWidth > 0) return this.desiredSidebarWidth;
    return SettingsCenter.SIDEBAR_DEFAULT_WIDTH;
  }

  updateSplitterAria(width = this.getCurrentSidebarWidth()) {
    if (!this.splitter) return;
    this.splitter.setAttribute('aria-valuemin', String(SettingsCenter.SIDEBAR_MIN_WIDTH));
    this.splitter.setAttribute('aria-valuemax', String(this.getSidebarMaxWidth()));
    this.splitter.setAttribute('aria-valuenow', String(Math.round(width)));
  }

  applySidebarWidth(width, max = this.getSidebarMaxWidth()) {
    if (!this.layout) return null;
    const constrained = Math.round(Math.max(SettingsCenter.SIDEBAR_MIN_WIDTH, Math.min(max, width)));
    this.layout.style.setProperty('--settings-sidebar-width', `${constrained}px`);
    this.updateSplitterAria(constrained);
    return constrained;
  }

  saveSidebarWidth(width) {
    if (!Number.isFinite(width) || width <= 0) return;
    this.desiredSidebarWidth = width;
    try {
      localStorage.setItem(SettingsCenter.SIDEBAR_STORAGE_KEY, String(width));
    } catch {
      // Layout still keeps the new width when storage is unavailable.
    }
    window.dispatchEvent(new Event('resize'));
  }

  resetSidebarWidth() {
    this.desiredSidebarWidth = null;
    this.layout?.style.removeProperty('--settings-sidebar-width');
    try {
      localStorage.removeItem(SettingsCenter.SIDEBAR_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
    this.updateSplitterAria();
    window.dispatchEvent(new Event('resize'));
  }

  syncSidebarWidth() {
    if (!this.layout || !this.splitter || this.splitter.classList.contains('resizing')) return;
    if (Number.isFinite(this.desiredSidebarWidth)) {
      this.applySidebarWidth(this.desiredSidebarWidth);
    } else {
      this.updateSplitterAria();
    }
  }

  initializeSidebarSplitter() {
    const splitter = this.splitter;
    const sidebar = this.sidebar;
    const layout = this.layout;
    if (!splitter || !sidebar || !layout) return;

    const bindSplitterDrag =
      window.genomeBrowser?.uiManager?.bindSplitterDrag?.bind(window.genomeBrowser.uiManager) ||
      (typeof window !== 'undefined' && window.UIManager?.bindSplitterDrag) ||
      (typeof require === 'function' ? require('./UIManager').bindSplitterDrag : null);

    if (typeof bindSplitterDrag === 'function') {
      bindSplitterDrag(
        splitter,
        () => {
          if (getComputedStyle(splitter).display === 'none') return null;
          const start = sidebar.offsetWidth || this.getCurrentSidebarWidth();
          const max = this.getSidebarMaxWidth();
          return { vertical: true, resize: delta => this.applySidebarWidth(start + delta, max) };
        },
        size => this.saveSidebarWidth(size)
      );
    }

    splitter.addEventListener('dblclick', () => this.resetSidebarWidth());
    splitter.addEventListener('keydown', event => {
      if (event.target !== splitter || getComputedStyle(splitter).display === 'none') return;
      if (event.key === 'Home') {
        this.resetSidebarWidth();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const delta = event.key === 'ArrowLeft' ? -10 : 10;
        const nextWidth = this.applySidebarWidth(this.getCurrentSidebarWidth() + delta);
        this.saveSidebarWidth(nextWidth);
      } else {
        return;
      }
      event.preventDefault();
    });

    try {
      const saved = parseInt(localStorage.getItem(SettingsCenter.SIDEBAR_STORAGE_KEY), 10);
      if (Number.isFinite(saved) && saved > 0) {
        this.desiredSidebarWidth = saved;
        this.applySidebarWidth(saved);
      } else {
        this.updateSplitterAria();
      }
    } catch {
      this.updateSplitterAria();
    }

    this.listen(window, 'resize', () => this.syncSidebarWidth());
    if (typeof ResizeObserver !== 'undefined') {
      const layoutObserver = new ResizeObserver(() => this.syncSidebarWidth());
      layoutObserver.observe(layout);
      this.observers.push(layoutObserver);
    }
  }

  /** Drag and resize managers load after this module; wait for them. */
  registerWindowBehavior(attempt = 0) {
    const dragManager = window.modalDragManager;
    const resizeManager = window.resizableModalManager;
    if (dragManager && resizeManager) {
      dragManager.makeDraggable('#settingsCenterModal');
      resizeManager.makeResizable('#settingsCenterModal');
      return;
    }
    if (attempt < 50) {
      this.windowBehaviorTimer = setTimeout(() => {
        this.windowBehaviorTimer = null;
        this.registerWindowBehavior(attempt + 1);
      }, 200);
    }
  }

  // ---------------------------------------------------------------------------
  // Opening, closing, navigation
  // ---------------------------------------------------------------------------

  getPane(paneId) {
    // Restore the nearest existing page for saved selections from older builds.
    const aliases = {
      'view.plasmid': 'plasmid.layers',
      'system.memory': 'view.visualization',
      'system.caching': 'projects.storage',
      skills: 'ai.skills',
      'tools.urls': 'tools.external',
      toolUrls: 'tools.external',
      'view.geneDetails': 'ai.promptTemplates',
      geneDetails: 'ai.promptTemplates',
    };
    const id = Object.hasOwn(aliases, paneId) ? aliases[paneId] : paneId;
    return SettingsCenter.PANES.find(pane => pane.id === id) || null;
  }

  /**
   * Open the Settings window at a panel.
   * @param {string|null} paneId - e.g. 'ai.providers'; defaults to the last panel
   * @param {Object} [options] - { tab, trackType, fileId, focusSearch }
   * @returns {boolean} true when the window handled the request
   */
  open(paneId = null, options = {}) {
    if (!this.initialized) this.init();
    if (!this.modal) return false;

    if (['tools.urls', 'toolUrls'].includes(paneId) || options.tab === 'toolUrls') {
      paneId = 'tools.external';
      options = { ...options, tab: undefined };
    }
    if (paneId === 'skills') {
      paneId = 'ai.skills';
      options = { ...options, tab: undefined };
    }
    // Older callers requested these as internal tabs of Agents & Skills.
    if (paneId === 'ai.agents' && ['skills', 'memory', 'knowledge'].includes(options.tab)) {
      paneId = 'ai.' + options.tab;
      options = { ...options, tab: undefined };
    }
    const pane =
      this.getPane(paneId) || this.getPane(this.getLastPaneId()) || this.getPane(SettingsCenter.DEFAULT_PANE);

    if (!this.documentMode && window.electronAPI?.settingsDocument && !options.inline) {
      const { tab, trackType, fileId, focusSearch } = options;
      const request = { paneId: paneId ? pane.id : null, tab, trackType, fileId, focusSearch,
        viewId: window.genomeBrowser?.viewManager?.activeViewId };
      if (trackType) request.trackSettings = window.genomeBrowser?.trackRenderer?.getTrackSettings?.(trackType, fileId);
      window.electronAPI.settingsDocument('open', request).then(opened => {
        if (!opened) this.open(paneId, { ...options, inline: true });
      }).catch(error => {
        console.error('Could not open Settings tab', error);
        this.open(paneId, { ...options, inline: true });
      });
      return true;
    }
    const opening = !this.isOpen;
    if (opening) {
      this.lastFocused = document.activeElement;
      this.visitedHosts.clear();
      this.hostSnapshots.clear();
      this.dirtyHosts.clear();
      this.isOpen = true;
      this.modal.classList.add('show');
      this.modal.setAttribute('aria-hidden', 'false');
      document.body.classList.add('settings-center-open');
      this.syncSidebarWidth();
      this.updateSaveButtonState();
    }

    this.pendingSelection = this.selectPane(pane, options);
    if (options.focusSearch || opening) {
      this.searchInput.focus({ preventScroll: true });
    }
    return true;
  }

  close() {
    if (this.documentMode) {
      void this.requestClose();
      return;
    }
    if (!this.isOpen) {
      if (this.remoteHost) window.electronAPI.settingsDocument('close-owned');
      return;
    }
    this.closing = true;
    this.selection++;
    try {
      if (this.activeHost) this.leaveHost(this.activeHost);
      for (const modal of this.adoptedModals.values()) {
        modal.classList.remove('show');
        modal.style.display = '';
      }
      this.modal.classList.remove('show');
      this.modal.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('settings-center-open');
      this.isOpen = false;
      this.activeHost = null;
      this.dirtyHosts.clear();
      this.hostSnapshots.clear();
      this.updateSaveButtonState();
      this.clearSearch();
    } finally {
      this.closing = false;
    }
    if (this.lastFocused && typeof this.lastFocused.focus === 'function' && document.contains(this.lastFocused)) {
      this.lastFocused.focus();
    }
  }

  isPaneOpen(paneId) {
    return this.isOpen && this.activePaneId === this.getPane(paneId)?.id;
  }

  /** Whether the window manages the modal with this id (for toggle_settings_modal). */
  managesModal(modalId) {
    return this.modalToHost.has(modalId);
  }

  /** Whether the panel hosting this modal is on screen. */
  isModalShown(modalId) {
    return (this.isOpen ? this.activeHost : this.remoteHost) === this.modalToHost.get(modalId) && this.managesModal(modalId);
  }

  paneForModal(modalId) {
    const hostId = this.modalToHost.get(modalId);
    return hostId ? this.defaultPaneForHost(hostId) : null;
  }

  defaultPaneForHost(hostId) {
    if (hostId === 'general') {
      const tab = window.generalSettingsManager?.pendingTab || window.generalSettingsManager?.currentTab;
      const byTab = SettingsCenter.PANES.find(pane => pane.host === 'general' && pane.tab === tab);
      if (byTab) return byTab.id;
    }
    return SettingsCenter.PANES.find(pane => pane.host === hostId)?.id || null;
  }

  async selectPane(pane, options = {}) {
    const selection = ++this.selection;
    const hostId = pane.host;
    const previousHost = this.activeHost;
    const previousPane = this.activePaneId;
    if (previousHost && previousHost !== hostId) this.leaveHost(previousHost);

    this.activePaneId = pane.id;
    this.activeHost = hostId;
    this.renderPaneHeader(pane);
    this.updateSaveButtonState();
    const navPaneId = pane.parent || pane.id;
    this.nav.querySelectorAll('.settings-center-nav-item').forEach(item => {
      const isActive = item.dataset.pane === navPaneId;
      item.classList.toggle('active', isActive);
      item.tabIndex = isActive ? 0 : -1;
      if (isActive) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    if (previousHost === null) {
      this.nav.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    }
    for (const [id, element] of this.hostElements) element.hidden = id !== hostId;
    this.sectionSelect.value = navPaneId;
    const hostElement = this.hostElements.get(hostId);
    hostElement.dataset.pane = pane.id;
    for (const section of hostElement.querySelectorAll('[data-settings-pane]')) {
      section.hidden = section.dataset.settingsPane !== pane.id;
    }
    this.rememberPane(pane.id);
    if (this.documentMode) window.electronAPI.settingsDocument('pane', hostId);

    if (this.loadingHosts.has(hostId)) {
      await this.loadingHosts.get(hostId);
    } else if (!this.visitedHosts.has(hostId) && !options.alreadyLoaded) {
      const loading = this.loadHost(hostId, pane, options);
      this.loadingHosts.set(hostId, loading);
      hostElement.setAttribute('aria-busy', 'true');
      try {
        await loading;
      } finally {
        this.loadingHosts.delete(hostId);
        hostElement.removeAttribute('aria-busy');
        if (this.activeHost !== hostId) this.leaveHost(hostId);
      }
      if (!this.dirtyHosts.has(hostId)) this.captureBaseline(hostId);
    } else {
      this.visitedHosts.add(hostId);
      this.markShown(hostId);
      if (!this.hostSnapshots.has(hostId)) this.captureBaseline(hostId);
      if (hostId === 'sidebar') this.renderSidebar();
      if (hostId === 'literature') this.renderLiterature();
      if (hostId === 'blast') this.renderBlastStatus();
      if (hostId === 'memory') window.storageMemorySettingsManager?.refreshMemoryList?.();
      if (hostId === 'skills') await this.loadHost(hostId, pane, options);
      if (hostId === 'views') window.genomeBrowser?.viewManager?.startCacheStatsPolling?.();
      if (hostId === 'tracks' && options.trackType) {
        const modal = this.adoptedModals.get(hostId);
        if (modal?.dataset.trackType !== options.trackType || modal.dataset.fileId !== (options.fileId || '')) {
          this.selectTrackType(options.trackType, options.fileId);
        }
      }
    }

    if (selection !== this.selection) return false;
    if (pane.tab || options.tab) this.selectHostTab(hostId, options.tab || pane.tab);
    if (pane.id === 'projects.storage') window.storageMemorySettingsManager?.refreshStorageStatus?.();
    const body = this.adoptedModals.get(hostId)?.querySelector('.modal-body');
    if (body && previousPane !== pane.id) body.scrollTop = 0;
    return true;
  }

  /**
   * Ask the panel's manager to load current values. The manager shows its
   * modal as it always has; the window is already displaying that host.
   */
  async loadHost(hostId, pane, options = {}) {
    const gb = window.genomeBrowser;
    let failed = false;
    try {
      switch (hostId) {
        case 'general':
          await gb?.showGeneralSettingsModal?.(options.tab || pane.tab);
          break;
        case 'views':
          gb?.viewManager?.openViewSettingsModal?.();
          break;
        case 'tracks':
          this.selectTrackType(options.trackType || this.trackType, options.fileId);
          break;
        case 'geneDetails':
          gb?.showGeneDetailSettings?.();
          break;
        case 'search':
          gb?.navigationManager?.showSearchSettingsModal?.();
          break;
        case 'llm':
          gb?.llmConfigManager?.showConfigModal?.();
          break;
        case 'chatbox':
          window.chatBoxSettingsManager?.showSettingsModal?.();
          break;
        case 'agents':
          if (options.tab && window.multiAgentSettingsManager) {
            window.multiAgentSettingsManager.currentTab = options.tab;
          }
          window.multiAgentSettingsManager?.showModal?.();
          break;
        case 'skills':
          if (!window.skillsSettingsManager) throw new Error('Skills settings are still starting up');
          await window.skillsSettingsManager.render();
          break;
        case 'aiSearch':
          this.bindAiSearchControls();
          await this.aiSearchSettings(false);
          document.getElementById('saveAiSearch').onclick = async () => {
            if (await this.aiSearchSettings(true)) this.markHostClean('aiSearch');
          };
          break;
        case 'memory':
        case 'knowledge':
          await window.storageMemorySettingsManager?.showDomainSettings?.(hostId);
          break;
        case 'mcp':
          gb?.showMCPSettingsModal?.();
          break;
        case 'external':
          await gb?.showExternalToolsModal?.();
          break;
        case 'plugins': {
          const pluginUI = window.pluginManagementUI || (await gb?.initializePluginManagementUI?.());
          await pluginUI?.showPluginModal?.();
          break;
        }
        case 'sidebar':
          await gb?.configManager?.waitForInit?.();
          this.renderSidebar();
          break;
        case 'projects':
          await this.renderProjectDefaults();
          break;
        case 'literature':
          this.renderLiterature();
          break;
        case 'backupRecovery':
          await this.renderBackupRecovery();
          break;
        case 'blast':
          this.renderBlastStatus();
          break;
        default:
          break;
      }
    } catch (error) {
      failed = true;
      console.error(`[SettingsCenter] Could not load the ${hostId} panel:`, error);
    }

    // A modal built on first use was appended to <body> just now
    this.adoptAvailableModals();
    // Panels can rebuild their content when they load; index it afresh
    this.searchIndex = null;
    if (this.updateUnavailableNotice(hostId, failed)) {
      if (this.activeHost === hostId) this.markShown(hostId);
      if (this.activeHost) this.visitedHosts.add(hostId);
    }
  }

  /**
   * Keep the active panel's modal in its "open" state, so its manager
   * behaves as if its dialog were on screen.
   */
  markShown(hostId) {
    const modal = this.adoptedModals.get(hostId);
    if (modal && !modal.classList.contains('show')) modal.classList.add('show');
  }

  leaveHost(hostId) {
    const modal = this.adoptedModals.get(hostId);
    if (modal) {
      this.closing = true;
      try {
        modal.classList.remove('show');
        modal.style.display = '';
      } finally {
        this.closing = false;
      }
    }
    if (hostId === 'views') window.genomeBrowser?.viewManager?.stopCacheStatsPolling?.();
  }

  /**
   * An adopted modal changed. Showing it, from anywhere, displays its panel;
   * hiding the panel on screen (a manager's Save or Cancel) is undone.
   */
  onModalStateChange(hostId, modal) {
    if (this.closing) return;
    // Most managers toggle `.show`; Tab Settings sets an inline display instead
    const shown = modal.classList.contains('show') || ['flex', 'block'].includes(modal.style.display);

    if (shown) {
      if (this.loadingHosts.has(hostId)) return;
      if (hostId === 'tracks' && modal.dataset.trackType) {
        this.trackType = modal.dataset.trackType;
        this.updateTrackPicker(this.trackType, modal.dataset.fileId);
      }
      if (!this.isOpen || this.activeHost !== hostId) {
        this.updateUnavailableNotice(hostId);
        const paneId = this.defaultPaneForHost(hostId);
        // The caller already loaded the values; do not load them again
        this.open(paneId, { alreadyLoaded: true, trackType: modal.dataset.trackType, fileId: modal.dataset.fileId });
        if (!this.documentMode && window.electronAPI?.settingsDocument) {
          modal.classList.remove('show');
          modal.style.display = '';
          this.leaveHost(hostId);
        }
      }
      return;
    }

    if (this.isOpen && this.activeHost === hostId && !this.loadingHosts.has(hostId)) {
      this.markShown(hostId);
      if (hostId === 'views') window.genomeBrowser?.viewManager?.startCacheStatsPolling?.();
    }
  }

  /** Switch an adopted modal to one of its internal tabs. */
  selectHostTab(hostId, tab) {
    if (!tab) return;
    if (hostId === 'general') {
      window.generalSettingsManager?.switchTab?.(tab);
      return;
    }
    const modal = this.adoptedModals.get(hostId);
    const button = [...(modal?.querySelectorAll(SettingsCenter.TAB_BUTTON_SELECTOR) || [])].find(
      button => SettingsCenter.tabName(button) === tab
    );
    if (button && !button.classList.contains('active')) button.click();
  }

  renderPaneHeader(pane) {
    const group = SettingsCenter.GROUPS.find(entry => entry.id === pane.group);
    const parent = pane.parent ? this.getPane(pane.parent) : pane;
    this.paneTitle.textContent = this.paneLabel(parent);
    this.paneDescription.textContent = this.t(`panes.${pane.id}.description`, pane.description || '');
    this.paneIcon.style.setProperty('--settings-center-icon-bg', group?.color || '#64748b');
    this.paneIcon.innerHTML = `<i class="fas ${parent.icon}" aria-hidden="true"></i>`;
    this.renderSubnav(parent, pane);
  }

  renderSubnav(parent, activePane) {
    const children = SettingsCenter.PANES.filter(pane => pane.parent === parent.id);
    this.subnav.hidden = !children.length;
    if (!children.length) {
      this.subnav.replaceChildren();
      return;
    }
    this.subnav.setAttribute('aria-label', this.t('subnav.label', 'Settings sections'));
    const focusedId = this.subnav.contains(document.activeElement) ? document.activeElement.dataset.subpane : null;
    const fragment = document.createDocumentFragment();
    for (const pane of [parent, ...children]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.subpane = pane.id;
      button.textContent = pane === parent ? this.t('subnav.general', 'General') : this.paneLabel(pane);
      button.setAttribute('aria-pressed', String(pane.id === activePane.id));
      fragment.appendChild(button);
    }
    this.subnav.replaceChildren(fragment);
    if (focusedId) this.subnav.querySelector(`[data-subpane="${focusedId}"]`)?.focus({ preventScroll: true });
  }

  /** Shown when a panel's manager has not been created yet. */
  updateUnavailableNotice(hostId, failed = false) {
    const host = SettingsCenter.HOSTS[hostId];
    const element = this.hostElements.get(hostId);
    if (!element) return false;
    const missing = failed || (!host.native && !this.adoptedModals.has(hostId));
    this.adoptedModals.get(hostId)?.classList.toggle('settings-center-load-failed', missing);
    let notice = element.querySelector('.settings-center-unavailable');
    if (missing && !notice) {
      notice = document.createElement('div');
      notice.className = 'settings-center-unavailable';
      notice.innerHTML = '<i class="fas fa-circle-exclamation" aria-hidden="true"></i><p role="status"></p>';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-secondary';
      retry.dataset.i18n = 'settings:retry';
      retry.textContent = this.t('retry', 'Try Again');
      retry.addEventListener('click', () => {
        this.visitedHosts.delete(hostId);
        const pane = this.getPane(this.activePaneId);
        if (pane) this.selectPane(pane);
      });
      notice.appendChild(retry);
      element.appendChild(notice);
    } else if (!missing && notice) {
      notice.remove();
    }
    if (missing) {
      const message = notice.querySelector('p');
      const key = failed ? 'loadFailed' : 'loadingSection';
      message.dataset.i18n = `settings:${key}`;
      message.textContent = this.t(
        key,
        failed ? 'This section could not be loaded.' : 'This section is still starting up.'
      );
    }
    return !missing;
  }

  getLastPaneId() {
    const configManager = window.genomeBrowser?.configManager;
    return configManager?.get?.('ui.settingsCenterLastPane', null) || null;
  }

  rememberPane(paneId) {
    const configManager = window.genomeBrowser?.configManager;
    if (configManager?.isInitialized && configManager.get('ui.settingsCenterLastPane', null) !== paneId) {
      configManager.set('ui.settingsCenterLastPane', paneId);
    }
  }

  // ---------------------------------------------------------------------------
  // Dirty tracking & unified Save
  // ---------------------------------------------------------------------------

  isTrackableControl(hostId, element) {
    const host = SettingsCenter.HOSTS[hostId];
    if (!host?.saveButton || !element?.matches?.('input, select, textarea')) return false;
    if (
      element.matches(
        'input[type="file"], input[type="search"], input[type="button"], input[type="submit"], input[type="reset"], input[type="hidden"]'
      )
    ) {
      return false;
    }
    if (element.closest('.settings-center-hidden')) return false;
    if (host.saveScope && !element.closest(host.saveScope)) return false;
    // GeneralSettingsManager persists each control on input or change.
    if (this.documentMode && hostId === 'general') return false;
    if (
      hostId === 'general' &&
      (element.id === 'languageSelect' ||
        element.id === 'dataCanvas' ||
        element.closest('#icons-tab, #toolbar-tab, #about-tab'))
    ) {
      return false;
    }
    // Record CRUD has its own immediate, domain-scoped controls. Never include
    // search/filter/import/classification drafts in the global preference snapshot.
    if (hostId === 'memory' && element.closest('[data-memory-management]')) return false;
    return true;
  }

  getTrackableControls(hostId, root = null) {
    const host = SettingsCenter.HOSTS[hostId];
    const modal = this.adoptedModals.get(hostId);
    if (!host?.saveButton || !modal) return [];
    const scope = root || (host.saveScope ? modal.querySelector(host.saveScope) : modal);
    if (!scope) return [];
    return [...scope.querySelectorAll('input, select, textarea')].filter(el => this.isTrackableControl(hostId, el));
  }

  static controlKey(element, index) {
    if (element.id) return element.id;
    if (element.name) return `${element.name}:${element.type === 'radio' ? element.value : index}`;
    return `#${index}`;
  }

  static controlValue(element) {
    return element.type === 'checkbox' || element.type === 'radio'
      ? Boolean(element.checked)
      : String(element.value ?? '');
  }

  captureHostSnapshot(hostId) {
    const host = SettingsCenter.HOSTS[hostId];
    if (!host?.saveButton || !this.adoptedModals.has(hostId)) return null;
    const snapshot = new Map();
    const controls = this.getTrackableControls(hostId);
    controls.forEach((el, index) => {
      snapshot.set(SettingsCenter.controlKey(el, index), SettingsCenter.controlValue(el));
    });
    return snapshot;
  }

  static snapshotsEqual(a, b) {
    if (!a || !b || a.size !== b.size) return false;
    for (const [key, value] of a) {
      if (!b.has(key) || b.get(key) !== value) return false;
    }
    return true;
  }

  captureBaseline(hostId) {
    const snapshot = this.captureHostSnapshot(hostId);
    if (snapshot) this.hostSnapshots.set(hostId, snapshot);
  }

  markHostClean(hostId) {
    this.captureBaseline(hostId);
    this.dirtyHosts.delete(hostId);
    this.updateSaveButtonState();
  }

  refreshHostDirtyState(hostId) {
    if (!SettingsCenter.HOSTS[hostId]?.saveButton) return;
    if (!this.hostSnapshots.has(hostId)) {
      this.dirtyHosts.add(hostId);
      this.updateSaveButtonState();
      return;
    }
    const current = this.captureHostSnapshot(hostId);
    const baseline = this.hostSnapshots.get(hostId);
    if (!current || !baseline) return;
    if (SettingsCenter.snapshotsEqual(baseline, current)) {
      this.dirtyHosts.delete(hostId);
    } else {
      this.dirtyHosts.add(hostId);
    }
    this.updateSaveButtonState();
  }

  syncBaselineForContainer(hostId, container) {
    const baseline = this.hostSnapshots.get(hostId);
    if (!baseline || !container) {
      this.markHostClean(hostId);
      return;
    }
    const controls = this.getTrackableControls(hostId);
    controls.forEach((el, index) => {
      if (container.contains(el)) {
        baseline.set(SettingsCenter.controlKey(el, index), SettingsCenter.controlValue(el));
      }
    });
    this.refreshHostDirtyState(hostId);
  }

  hasInvalidControls(hostId) {
    return this.getTrackableControls(hostId).some(el => !el.disabled && el.validity && !el.validity.valid);
  }

  hasUnsavedChanges() {
    return this.dirtyHosts.size > 0;
  }

  onHostControlChange(event) {
    if (this.saving || !this.isOpen) return;
    const hostId = event.target?.closest?.('.settings-center-host')?.dataset.host;
    if (!hostId || this.loadingHosts.has(hostId) || !this.isTrackableControl(hostId, event.target)) return;
    this.refreshHostDirtyState(hostId);
  }

  onHostClick(event) {
    if (this.saving || !this.isOpen) return;
    const button = event.target?.closest?.('button');
    if (!button) return;
    const hostId = button.closest('.settings-center-host')?.dataset.host;
    const host = hostId && SettingsCenter.HOSTS[hostId];
    if (!host?.saveButton || this.loadingHosts.has(hostId)) return;

    if (button.matches(host.saveButton)) {
      // Domain settings mark the host clean only after an awaited persistence.
      if (['aiSearch', 'memory', 'knowledge', 'external', 'geneDetails'].includes(hostId)) return;
      queueMicrotask(() => {
        if (!this.hasInvalidControls(hostId)) this.markHostClean(hostId);
      });
      return;
    }

    if (hostId === 'llm' && button.matches('[id^="save"][id$="ProviderBtn"]')) {
      const panel = button.closest('.provider-config');
      queueMicrotask(() => {
        if (!this.hasInvalidControls(hostId)) this.syncBaselineForContainer(hostId, panel);
      });
      return;
    }

    if (!button.matches(SettingsCenter.TAB_BUTTON_SELECTOR)) {
      queueMicrotask(() => this.refreshHostDirtyState(hostId));
    }
  }

  updateSaveButtonState() {
    if (!this.saveButton) return;
    const dirty = this.dirtyHosts.size > 0;
    if (this.documentMode && this.reportedDirty !== dirty) {
      this.reportedDirty = dirty;
      window.electronAPI.settingsDocument('dirty', dirty);
    }
    const hideForAutoSave = this.activeHost === 'sidebar' && !dirty;
    this.saveButton.hidden = hideForAutoSave;
    this.saveButton.disabled = !dirty;
    this.saveButton.setAttribute('aria-busy', String(this.saving));
    this.saveButton.classList.toggle('has-changes', dirty);
    const titleKey = dirty ? 'window.saveTitle' : 'window.saveDisabled';
    this.saveButton.setAttribute('data-i18n-title', `settings:${titleKey}`);
    this.saveButton.title = this.t(titleKey, dirty ? 'Save changes' : 'No unsaved changes');
  }

  async saveAllDirtyHosts() {
    if (this.saving || this.dirtyHosts.size === 0) return false;
    this.saving = true;
    this.updateSaveButtonState();
    const targets = [...this.dirtyHosts];
    let allSaved = true;
    try {
      for (const hostId of targets) {
        const host = SettingsCenter.HOSTS[hostId];
        const modal = this.adoptedModals.get(hostId);
        const saveBtn = host?.saveButton && modal?.querySelector(host.saveButton);
        if (!saveBtn) continue;
        if (this.hasInvalidControls(hostId)) {
          allSaved = false;
          continue;
        }
        if (this.documentMode && ['llm', 'chatbox', 'tracks', 'mcp'].includes(hostId)) {
          if (!(await this.saveDocumentHost(hostId, modal))) {
            allSaved = false;
            continue;
          }
        } else if (hostId === 'agents') {
          const saved = await window.multiAgentSettingsManager?.saveCurrentSettings?.();
          if (saved !== true) {
            allSaved = false;
            continue;
          }
        } else if (hostId === 'aiSearch') {
          if (!await this.aiSearchSettings(true)) {
            allSaved = false;
            continue;
          }
        } else if (hostId === 'memory' || hostId === 'knowledge') {
          const saved = await window.storageMemorySettingsManager?.saveDomainSettings?.(hostId);
          if (saved !== true) {
            allSaved = false;
            continue;
          }
        } else if (hostId === 'external') {
          const manager = window.genomeBrowser?.externalToolsManager || window.externalToolsManager;
          if ((await manager?.saveAllSettings?.()) !== true) {
            allSaved = false;
            continue;
          }
        } else if (hostId === 'geneDetails') {
          if ((await window.genomeBrowser?.saveGeneDetailSettings?.()) !== true) {
            allSaved = false;
            continue;
          }
        } else {
          saveBtn.click();
          await Promise.resolve();
        }
        if (this.hasInvalidControls(hostId)) {
          allSaved = false;
        } else {
          this.markHostClean(hostId);
        }
      }
      if (this.documentMode && allSaved) {
        const result = await window.genomeBrowser.configManager.saveConfig({ requireMain: true });
        if (!result?.success) {
          for (const hostId of targets) this.dirtyHosts.add(hostId);
          allSaved = false;
        }
      }
    } catch (error) {
      console.error('Failed to save settings', error);
      allSaved = false;
    } finally {
      this.saving = false;
      this.updateSaveButtonState();
      if (this.closeAfterSave) {
        this.closeAfterSave = false;
        void this.requestClose();
      }
    }
    return allSaved;
  }

  // ---------------------------------------------------------------------------
  // Keyboard
  // ---------------------------------------------------------------------------

  bindAiSearchControls() {
    const field = name => document.getElementById('aiSearch' + name);
    document.getElementById('aiSearchKeyReveal').onclick = () => {
      const keyInput = field('Key');
      keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
      this.updateAiSearchRevealButton();
    };
    field('Clear').onchange = () => {
      this.syncAiSearchClearState();
      this.aiSearchFeedback = null;
      this.updateAiSearchStatus();
    };
    for (const name of ['Online', 'History', 'Embedding', 'Key']) {
      field(name).oninput = () => {
        this.aiSearchFeedback = null;
        this.updateAiSearchStatus();
      };
    }
  }

  syncAiSearchClearState() {
    const clearInput = document.getElementById('aiSearchClear');
    const keyInput = document.getElementById('aiSearchKey');
    const revealButton = document.getElementById('aiSearchKeyReveal');
    if (!clearInput || !keyInput || !revealButton) return;
    clearInput.disabled = !this.aiSearchHasKey;
    const clearing = this.aiSearchHasKey && clearInput.checked;
    keyInput.disabled = clearing;
    revealButton.disabled = clearing;
  }

  updateAiSearchRevealButton() {
    const keyInput = document.getElementById('aiSearchKey');
    const button = document.getElementById('aiSearchKeyReveal');
    if (!keyInput || !button) return;
    const showing = keyInput.type === 'text';
    const icon = button.querySelector('i');
    if (icon) icon.className = showing ? 'fas fa-eye-slash' : 'fas fa-eye';
    button.setAttribute('aria-pressed', String(showing));
    const label = showing ? this.t('aiSearch.hideKey', 'Hide API key') : this.t('aiSearch.showKey', 'Show API key');
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  updateAiSearchKeyBadge() {
    const badge = document.getElementById('aiSearchKeyBadge');
    if (!badge) return;
    badge.dataset.state = this.aiSearchHasKey ? 'configured' : 'missing';
    badge.textContent = this.aiSearchHasKey
      ? this.t('aiSearch.keyConfigured', 'Brave key configured')
      : this.t('aiSearch.keyMissing', 'No Brave key configured');
    const keyInput = document.getElementById('aiSearchKey');
    if (keyInput) {
      keyInput.placeholder = this.t(
        this.aiSearchHasKey ? 'aiSearch.keyPlaceholder' : 'aiSearch.keyPlaceholderNew',
        this.aiSearchHasKey ? 'Leave blank to keep saved key' : 'Paste your Brave Search API key'
      );
    }
  }

  updateAiSearchStatus() {
    const status = document.getElementById('aiSearchStatus');
    if (!status) return;
    const feedback = this.aiSearchFeedback;
    status.textContent = !feedback
      ? ''
      : feedback.error
        ? feedback.error
        : this.t(feedback.key, feedback.fallback);
    status.classList.toggle('is-error', Boolean(feedback?.error));
  }

  refreshAiSearchLocalizedUi() {
    this.updateAiSearchKeyBadge();
    this.updateAiSearchRevealButton();
    this.updateAiSearchStatus();
  }

  async aiSearchSettings(save) {
    const field = name => document.getElementById('aiSearch' + name);
    try {
      const data = await window.ipcRenderer.invoke('workspace-search:settings', save ? {
        online: field('Online').checked,
        history: field('History').checked,
        embedding: field('Embedding').value,
        key: field('Key').value,
        clear: field('Clear').checked,
      } : null);
      this.aiSearchHasKey = Boolean(data.hasKey);
      field('Online').checked = data.online;
      field('History').checked = data.history;
      field('Embedding').value = data.embedding;
      field('Key').value = '';
      field('Key').type = 'password';
      field('Clear').checked = false;
      this.aiSearchFeedback = save ? { key: 'aiSearch.saved', fallback: 'Saved' } : null;
      this.syncAiSearchClearState();
      this.refreshAiSearchLocalizedUi();
      return true;
    } catch (error) {
      this.aiSearchFeedback = { error: error.message };
      this.updateAiSearchStatus();
      return false;
    }
  }

  onDocumentKeydown(event) {
    if (!this.isOpen || event.defaultPrevented || event.isComposing || this.confirming) return;
    const isSaveShortcut = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's';
    if (!isSaveShortcut && !['Escape', 'Tab'].includes(event.key)) return;
    if (
      event.key === 'Escape' &&
      event.target?.closest?.('.export-dropdown')?.querySelector('[aria-expanded="true"]')
    ) {
      return;
    }
    // A dialog opened from a panel (add server, confirm, ...) closes first
    const otherDialog = [
      ...document.querySelectorAll(
        '.modal, .literature-settings-modal-overlay, .notification-overlay, dialog.tool-confirmation[open]'
      ),
    ].some(
      element =>
        element !== this.modal &&
        !this.modal.contains(element) &&
        (element.classList.contains('show') || element.getClientRects().length > 0)
    );
    if (otherDialog) return;
    if (isSaveShortcut) {
      event.preventDefault();
      event.stopPropagation();
      if (this.dirtyHosts.size > 0) this.saveAllDirtyHosts();
      return;
    }
    if (event.key === 'Tab') {
      this.trapTabFocus(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (document.activeElement === this.searchInput && this.searchInput.value) {
      this.clearSearch();
      return;
    }
    this.close();
  }

  trapTabFocus(event) {
    const controls = [
      ...this.modal.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]'),
    ].filter(
      control =>
        control.tabIndex >= 0 &&
        !control.matches(':disabled') &&
        control.getClientRects().length > 0 &&
        getComputedStyle(control).visibility === 'visible'
    );
    if (!controls.length) return;
    const active = document.activeElement;
    if (!this.modal.contains(active) || active === controls[event.shiftKey ? 0 : controls.length - 1]) {
      event.preventDefault();
      controls[event.shiftKey ? controls.length - 1 : 0].focus();
    }
  }

  static tabName(element) {
    return (
      element.dataset.tab ||
      element.dataset.provider ||
      element.dataset.pane ||
      element.id.replace(/(-plugins)?-(tab|config)$/, '')
    );
  }

  syncHostTabs(modal) {
    if (modal.classList.contains('settings-center-split-tabs')) return;
    modal.querySelectorAll(SettingsCenter.TAB_LIST_SELECTOR).forEach(list => {
      list.setAttribute('role', 'tablist');
      if (!list.hasAttribute('aria-label')) {
        list.setAttribute('aria-label', this.getPane(this.defaultPaneForHost(modal.dataset.settingsHost)).label);
      }
      const panels = new Map(
        [...modal.querySelectorAll(SettingsCenter.TAB_PANEL_SELECTOR)].map(panel => [
          SettingsCenter.tabName(panel),
          panel,
        ])
      );
      list.querySelectorAll(SettingsCenter.TAB_BUTTON_SELECTOR).forEach(button => {
        const name = SettingsCenter.tabName(button);
        const selected = button.classList.contains('active');
        button.id ||= `${modal.id}-tab-${name}`;
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
        const panel = panels.get(name);
        if (!panel) return;
        panel.id ||= `${modal.id}-panel-${name}`;
        button.setAttribute('aria-controls', panel.id);
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', button.id);
      });
    });
  }

  onHostTabKeydown(event) {
    const button = event.target.closest('[role="tab"]');
    const list = button?.closest('[role="tablist"]');
    if (!list || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...list.querySelectorAll('[role="tab"]:not(:disabled)')];
    const index = tabs.indexOf(button);
    const offset = event.key === 'ArrowLeft' ? -1 : 1;
    const target =
      {
        Home: tabs[0],
        End: tabs.at(-1),
      }[event.key] || tabs[(index + offset + tabs.length) % tabs.length];
    if (!target) return;
    event.preventDefault();
    target.focus();
    if (target !== button) target.click();
  }

  onNavKeydown(event) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...this.nav.querySelectorAll('.settings-center-nav-item')];
    const index = items.indexOf(document.activeElement);
    let next = index;
    if (event.key === 'ArrowDown') next = Math.min(items.length - 1, index + 1);
    if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    if (next !== index && items[next]) {
      event.preventDefault();
      items[next].focus();
      this.open(items[next].dataset.pane);
    }
  }

  onSearchKeydown(event) {
    if (event.isComposing || !this.searchResults.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const count = this.searchResults.length;
      this.selectedResult = (this.selectedResult + delta + count) % count;
      this.highlightSelectedResult();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.openResult(Math.max(0, this.selectedResult));
    }
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  /**
   * Visible label text: without nested help text, and without the emoji some
   * panels put in front of headings.
   */
  static labelText(element) {
    const clone = element.cloneNode(true);
    clone
      .querySelectorAll('small, .help-text, .form-text, .setting-description, select, option, textarea')
      .forEach(node => node.remove());
    return clone.textContent
      .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  static normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Index the panel names and every label in the adopted panels. Panels
   * whose content is built on first use are indexed by keyword until then.
   */
  buildSearchIndex() {
    const entries = [];
    const seen = new Set();
    const add = entry => {
      const key = `${entry.paneId}|${SettingsCenter.normalize(entry.text)}|${SettingsCenter.normalize(entry.context)}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push(entry);
    };

    for (const pane of SettingsCenter.PANES) {
      add({
        kind: 'pane',
        paneId: pane.id,
        text: this.paneLabel(pane),
        context: '',
        haystack: SettingsCenter.normalize(
          [
            pane.label,
            this.paneLabel(pane),
            pane.description,
            this.t(`panes.${pane.id}.description`, ''),
            ...(pane.keywords || []),
          ].join(' ')
        ),
      });
    }

    for (const { type, label } of SettingsCenter.TRACK_TYPES) {
      add({
        kind: 'tab',
        paneId: 'view.tracks',
        text: this.t(`trackPicker.${type}`, label),
        trackType: type,
        context: '',
        haystack: SettingsCenter.normalize(`${label} tracks ${this.t(`trackPicker.${type}`, label)}`),
      });
    }

    const roots = [...this.adoptedModals];
    for (const [hostId, element] of this.hostElements) {
      if (SettingsCenter.HOSTS[hostId].native) roots.push([hostId, element]);
    }

    for (const [hostId, root] of roots) {
      window.i18nManager?.updateDOM(root);
      root.querySelectorAll(SettingsCenter.TAB_LIST_SELECTOR).forEach(list => {
        if (SettingsCenter.HOSTS[hostId].hidesTabs) return;
        list.querySelectorAll(SettingsCenter.TAB_BUTTON_SELECTOR).forEach(button => {
          const paneId = this.defaultPaneForHost(hostId);
          const text = SettingsCenter.labelText(button);
          add({
            kind: 'tab',
            paneId,
            text,
            tab: SettingsCenter.tabName(button),
            context: '',
            haystack: SettingsCenter.normalize(`${text} ${this.getPane(paneId).label}`),
          });
        });
      });
      root.querySelectorAll(SettingsCenter.SEARCHABLE_SELECTOR).forEach(element => {
        if (element.closest('.settings-center-hidden, .modal-header')) return;
        if (element.matches('.tab-button, .tab-btn')) return;
        // A label wrapping its own .setting-label is indexed through that child
        if (element.matches('label') && element.querySelector('.setting-label, .form-label, .checkbox-label')) return;
        const text = SettingsCenter.labelText(element);
        if ((text.length < 3 && !/\p{Script=Han}{2}/u.test(text)) || text.length > 90 || /^[\d\s.:%-]+$/.test(text)) {
          return;
        }
        const paneId = this.paneIdForElement(hostId, element);
        if (!paneId) return;
        const panel = element.closest(SettingsCenter.TAB_PANEL_SELECTOR);
        const context = this.contextForElement(element, text);
        const pane = this.getPane(paneId);
        add({
          kind: 'setting',
          paneId,
          text: text.replace(/:$/, ''),
          context,
          element,
          tab: panel && SettingsCenter.tabName(panel),
          trackType: root.dataset.trackType,
          fileId: root.dataset.fileId,
          controlId: this.controlForElement(element)?.id,
          haystack: SettingsCenter.normalize(`${text} ${context} ${pane.label}`),
        });
      });
    }

    this.searchIndex = entries;
    return entries;
  }

  paneIdForElement(hostId, element) {
    const section = element.closest('[data-settings-pane]');
    if (section) return section.dataset.settingsPane;
    if (hostId === 'general') {
      const tab = element.closest('.tab-content')?.id?.replace(/-tab$/, '');
      return SettingsCenter.PANES.find(pane => pane.host === 'general' && pane.tab === tab)?.id || null;
    }
    return SettingsCenter.PANES.find(pane => pane.host === hostId)?.id || null;
  }

  /** The section heading or tab a label sits under, for the result's breadcrumb. */
  contextForElement(element, text) {
    const parts = [];
    const panel = element.closest(SettingsCenter.TAB_PANEL_SELECTOR);
    const modal = element.closest('.settings-center-embedded');
    if (panel && modal && !modal.classList.contains('settings-center-split-tabs')) {
      const button = this.tabButtonForPanel(modal, panel);
      const label = button ? SettingsCenter.labelText(button) : '';
      if (label) parts.push(label);
    }
    if (modal?.dataset.settingsHost === 'tracks') {
      const track = SettingsCenter.TRACK_TYPES.find(track => track.type === modal.dataset.trackType);
      if (track) parts.push(track.label);
    }
    const section = element.closest(
      '.settings-section, .settings-group, .form-section, .config-section, fieldset, details'
    );
    const headingElement = section?.querySelector('h4, h5, legend, summary');
    const heading = headingElement ? SettingsCenter.labelText(headingElement) : '';
    if (heading && heading !== text) parts.push(heading);
    return parts.join(' › ');
  }

  tabButtonForPanel(modal, panel) {
    if (!panel) return null;
    const name = SettingsCenter.tabName(panel);
    return [...modal.querySelectorAll(SettingsCenter.TAB_BUTTON_SELECTOR)].find(
      button => SettingsCenter.tabName(button) === name
    );
  }

  /**
   * @param {string} query
   * @returns {Array} matching entries, best first
   */
  search(query) {
    const tokens = SettingsCenter.normalize(query).split(' ').filter(Boolean);
    if (tokens.length === 0) return [];
    const index = this.searchIndex || this.buildSearchIndex();
    const phrase = tokens.join(' ');

    const scored = [];
    for (const entry of index) {
      if (!tokens.every(token => entry.haystack.includes(token))) continue;
      const text = SettingsCenter.normalize(entry.text);
      let score = 0;
      if (text === phrase) score += 100;
      else if (text.startsWith(phrase)) score += 60;
      else if (text.includes(phrase)) score += 35;
      if (entry.kind === 'pane' || entry.kind === 'tab') score += 25;
      score -= Math.min(text.length, 60) / 10;
      scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 40).map(item => item.entry);
  }

  runSearch(query) {
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      this.clearSearch({ keepInput: true });
      return;
    }

    this.searchResults = this.search(trimmed);
    this.selectedResult = this.searchResults.length ? 0 : -1;
    this.nav.hidden = true;
    this.sectionSelect.hidden = true;
    this.results.hidden = false;
    this.clearSearchButton.hidden = false;
    this.searchInput.setAttribute('aria-expanded', 'true');
    this.searchInput.removeAttribute('aria-activedescendant');
    this.searchStatus.textContent = this.searchResults.length
      ? this.t('search.matches', '{{count}} matching settings', { count: this.searchResults.length })
      : this.t('search.noMatches', 'No matching settings');

    if (this.searchResults.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'settings-center-no-results';
      empty.textContent = this.t('search.empty', 'No settings match “{{query}}”', { query: trimmed });
      this.results.replaceChildren(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    this.searchResults.forEach((entry, index) => {
      const pane = this.getPane(entry.paneId);
      const group = SettingsCenter.GROUPS.find(item => item.id === pane.group);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-center-result';
      button.dataset.index = String(index);
      button.id = `settings-center-result-${index}`;
      button.tabIndex = -1;
      button.setAttribute('role', 'option');
      button.style.setProperty('--settings-center-icon-bg', group?.color || '#64748b');
      button.innerHTML = `<span class="settings-center-icon"><i class="fas ${pane.icon}" aria-hidden="true"></i></span><span class="settings-center-result-text"><span class="settings-center-result-title"></span><span class="settings-center-result-crumb"></span></span>`;
      button.querySelector('.settings-center-result-title').textContent = entry.text;
      const parentLabel = pane.parent ? this.paneLabel(this.getPane(pane.parent)) : '';
      button.querySelector('.settings-center-result-crumb').textContent =
        entry.kind === 'pane'
          ? [this.t(`groups.${group?.id}`, group?.label || ''), parentLabel].filter(Boolean).join(' › ')
          : [parentLabel, this.paneLabel(pane), entry.context].filter(Boolean).join(' › ');
      fragment.appendChild(button);
    });
    this.results.replaceChildren(fragment);
    this.highlightSelectedResult();
  }

  highlightSelectedResult() {
    this.results.querySelectorAll('.settings-center-result').forEach((item, index) => {
      const selected = index === this.selectedResult;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (selected) {
        this.searchInput.setAttribute('aria-activedescendant', item.id);
        item.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  clearSearch({ keepInput = false } = {}) {
    if (!keepInput && this.searchInput) this.searchInput.value = '';
    this.searchInput.removeAttribute('aria-activedescendant');
    this.searchInput.setAttribute('aria-expanded', 'false');
    this.searchStatus.textContent = '';
    this.clearSearchButton.hidden = true;
    this.searchResults = [];
    this.selectedResult = -1;
    if (this.results) {
      this.results.hidden = true;
      this.results.replaceChildren();
    }
    if (this.nav) this.nav.hidden = false;
    this.sectionSelect.hidden = false;
  }

  async openResult(index) {
    const entry = this.searchResults[index];
    if (!entry) return;
    this.clearSearch();
    const pane = this.getPane(entry.paneId);
    const selected = await this.selectPane(pane, {
      tab: pane.tab || entry.tab,
      trackType: entry.trackType,
      fileId: entry.fileId,
    });
    if (!selected) return;
    const control = entry.controlId && document.getElementById(entry.controlId);
    if (entry.element?.isConnected || (control && this.hostElements.get(pane.host).contains(control))) {
      this.revealElement(entry.element?.isConnected ? entry.element : control);
    } else this.paneTitle.focus({ preventScroll: true });
  }

  controlForElement(element) {
    const label = element.closest('label');
    return (
      label?.control ||
      element.closest('button, input, select, textarea, summary') ||
      element.closest('.setting-item')?.querySelector('input, select, textarea')
    );
  }

  /** Bring a setting into view, including collapsed sections. */
  revealElement(element) {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.matches('details')) parent.open = true;
    }

    const target =
      element.closest('.form-group, .setting-item, .settings-section, .settings-group, .form-section') || element;
    const reducedMotion =
      document.body.classList.contains('no-animations') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
    target.classList.remove('settings-center-flash');
    // Restart the animation when the same setting is opened twice.
    void target.offsetWidth;
    target.classList.add('settings-center-flash');
    setTimeout(() => target.classList.remove('settings-center-flash'), 1800);

    const control = this.controlForElement(element);
    const focus = control?.getClientRects().length && !control.matches(':disabled') ? control : this.paneTitle;
    focus.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------------
  // Tracks
  // ---------------------------------------------------------------------------

  buildTrackPicker() {
    const bar = document.createElement('div');
    bar.className = 'settings-center-track-picker';
    const list = document.createElement('div');
    list.className = 'settings-center-track-tabs';
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', 'Track type');
    list.setAttribute('data-i18n-aria-label', 'settings:trackPicker.label');
    bar.appendChild(list);
    for (const { type, label } of SettingsCenter.TRACK_TYPES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-center-track-type';
      button.dataset.trackType = type;
      button.id = `settings-track-tab-${type}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', 'trackSettingsBody');
      button.tabIndex = type === this.trackType ? 0 : -1;
      button.textContent = label;
      button.addEventListener('click', () => this.selectTrackType(type));
      list.appendChild(button);
    }
    const note = document.createElement('div');
    note.className = 'settings-center-track-note';
    note.hidden = true;
    bar.appendChild(note);
    return bar;
  }

  selectTrackType(type, fileId = null) {
    const trackRenderer = window.genomeBrowser?.trackRenderer;
    if (!trackRenderer?.openTrackSettings) return;
    if (this.documentMode && this.dirtyHosts.has('tracks') && !window.confirm(this.t('sidebar.switchTrack', 'Discard changes to this track?'))) return;
    this.trackType = type || 'genes';
    trackRenderer.openTrackSettings(this.trackType, fileId);
    this.adoptAvailableModals();
    this.updateTrackPicker(this.trackType, fileId);
    const body = this.adoptedModals.get('tracks')?.querySelector('.modal-body');
    if (body) body.scrollTop = 0;
    this.searchIndex = null;
    this.updateUnavailableNotice('tracks');
    if (this.activeHost === 'tracks') this.markShown('tracks');
    this.markHostClean('tracks');
  }

  updateTrackPicker(type, fileId = null) {
    const host = this.hostElements.get('tracks');
    if (!host) return;
    host.querySelectorAll('.settings-center-track-type').forEach(button => {
      const selected = button.dataset.trackType === type;
      button.classList.toggle('active', selected);
      button.tabIndex = selected ? 0 : -1;
      button.setAttribute('aria-selected', String(selected));
    });
    const body = this.adoptedModals.get('tracks')?.querySelector('.modal-body');
    body?.setAttribute('role', 'tabpanel');
    const selected = host.querySelector('.settings-center-track-type.active');
    if (selected) body?.setAttribute('aria-labelledby', selected.id);
    else body?.removeAttribute('aria-labelledby');
    const note = host.querySelector('.settings-center-track-note');
    if (note) {
      note.hidden = !fileId;
      note.textContent = fileId
        ? this.t('trackPicker.fileScope', 'These settings apply to one loaded file track only.')
        : '';
    }
  }

  // ---------------------------------------------------------------------------
  // Panels rendered here
  // ---------------------------------------------------------------------------

  renderSidebar(options = {}) {
    const root = this.hostElements.get('sidebar')?.querySelector('.settings-center-native-body');
    if (root && window.SidebarPreferences && window.genomeBrowser?.configManager) {
      window.SidebarPreferences.render(root, this, options);
      this.searchIndex = null;
    }
  }

  buildNativeHost(hostId) {
    const body = document.createElement('div');
    body.className = 'settings-center-native-body';
    if (hostId === 'projects') {
      body.innerHTML = `
        <div class="settings-section">
          <h4 data-i18n="settings:projects.heading">New Project Defaults</h4>
          <label for="settingsProjectDefaultDirectory" data-i18n="settings:projects.directory">Default location for new projects</label>
          <input id="settingsProjectDefaultDirectory" class="input-full" readonly>
          <p class="help-text" data-i18n="settings:projects.directoryHelp">Applies to future projects only. Existing project folders are not moved.</p>
          <div class="form-group">
            <button type="button" class="btn btn-secondary" id="settingsChooseProjectDirectory" data-i18n="settings:projects.choose">Choose Folder…</button>
            <button type="button" class="btn btn-secondary" id="settingsResetProjectDirectory" data-i18n="settings:projects.reset">Use Default</button>
          </div>
          <label for="settingsProjectImportMode" data-i18n="settings:projects.importMode">Default Add Files mode</label>
          <select id="settingsProjectImportMode" class="input-full">
            <option value="copy" data-i18n="settings:projects.copy">Copy into project folder</option>
            <option value="reference" data-i18n="settings:projects.reference">Reference original file</option>
          </select>
          <p class="help-text" data-i18n="settings:projects.importHelp">Applies to file-picker and drag-and-drop imports in Project Manager. You can override the choice in each Add Files dialog. Assistant tool calls retain their existing defaults.</p>
          <p class="settings-center-inline-status" role="status"></p>
        </div>`;
      const update = async action => {
        const status = body.querySelector('[role="status"]');
        try {
          const result = await action();
          if (!result?.success) throw new Error(result?.error || 'Project preferences could not be saved');
          await this.renderProjectDefaults();
          if (!result.canceled) status.textContent = this.t('projects.saved', 'Project defaults saved.');
        } catch (error) {
          await this.renderProjectDefaults();
          status.textContent = error.message;
        }
      };
      body
        .querySelector('#settingsChooseProjectDirectory')
        .addEventListener('click', () => update(() => window.electronAPI?.chooseProjectDefaultDirectory?.()));
      body
        .querySelector('#settingsResetProjectDirectory')
        .addEventListener('click', () =>
          update(() => window.electronAPI?.updateProjectDefaults?.({ resetDirectory: true }))
        );
      body.querySelector('#settingsProjectImportMode').addEventListener('change', e => {
        const importMode = e.target.value;
        update(() => window.electronAPI?.updateProjectDefaults?.({ importMode }));
      });
    } else if (hostId === 'literature') {
      body.innerHTML = `
        <div class="settings-section">
          <h4 data-i18n="settings:literature.heading"><i class="fas fa-list-ol"></i> Citation List</h4>
          <div class="form-group">
            <label for="settingsLiteraturePageSize" data-i18n="settings:literature.pageSize">Citations per page</label>
            <input type="number" id="settingsLiteraturePageSize" class="input-full" min="5" max="50" step="1">
            <small class="help-text" data-i18n="settings:literature.pageSizeHelp">How many citations a literature result shows at a time (5–50). Changes apply immediately.</small>
          </div>
          <div class="form-group">
            <button type="button" class="btn btn-secondary" id="settingsLiteratureReset" data-i18n="settings:literature.reset">
              <i class="fas fa-undo"></i> Reset to Default
            </button>
          </div>
          <p class="settings-center-inline-status" role="status"></p>
        </div>`;
      const input = body.querySelector('#settingsLiteraturePageSize');
      const status = body.querySelector('[role="status"]');
      input.addEventListener('change', () => {
        const literature = window.literatureSettings;
        if (!literature) return;
        literature.setPageSize(input.value);
        input.value = literature.getPageSize();
        window.enhancedCitationDisplay?.onSettingsChanged?.();
        status.textContent = this.t('literature.saved', 'Showing {{count}} citations per page.', {
          count: input.value,
        });
      });
      body.querySelector('#settingsLiteratureReset').addEventListener('click', () => {
        window.literatureSettings?.resetToDefaults();
        this.renderLiterature();
        status.textContent = this.t('literature.restored', 'Restored the default of {{count}} citations per page.', {
          count: input.value,
        });
      });
    } else if (hostId === 'backupRecovery') {
      body.innerHTML = `
        <div class="settings-section">
          <h4 data-i18n="settings:backupRecovery.heading">Project Metadata &amp; Context Backup</h4>
          <p class="help-text" data-i18n="settings:backupRecovery.scopeHelp">Back up saved project metadata and optional project-linked chats, analysis summaries, memory and knowledge. Source-file bytes, local Actions notebooks and their associations, application settings, credentials, revisions and embeddings are not included. Recovery creates independent catalog copies; files must be relinked manually. Backups are not encrypted. Save preferences before running a backup.</p>
          <div class="form-group"><label data-i18n="settings:backupRecovery.location">Backup location</label><p id="recoveryLocation">Not selected</p>
            <button type="button" class="btn btn-secondary" data-recovery-action="choose-location" data-i18n="settings:backupRecovery.choose">Choose folder…</button></div>
          <div class="form-group"><label for="recoveryScope" data-i18n="settings:backupRecovery.scope">Scope</label><select id="recoveryScope" class="input-full"><option value="all" data-i18n="settings:backupRecovery.all">All projects</option><option value="project" data-i18n="settings:backupRecovery.one">One project</option></select></div>
          <div class="form-group"><label for="recoveryProject" data-i18n="settings:backupRecovery.project">Project</label><select id="recoveryProject" class="input-full"></select></div>
          <label><input id="recoveryContext" type="checkbox"> <span data-i18n="settings:backupRecovery.context">Include project chat, analysis summaries, memory and knowledge</span></label>
          <div class="form-group"><label><input id="recoveryAutomatic" type="checkbox"> <span data-i18n="settings:backupRecovery.automatic">Automatically back up while CodeXomics is running (off by default)</span></label></div>
          <div class="form-group"><label for="recoveryInterval" data-i18n="settings:backupRecovery.frequency">Frequency</label><select id="recoveryInterval" class="input-full"><option value="1" data-i18n="settings:backupRecovery.daily">Daily</option><option value="7" data-i18n="settings:backupRecovery.weekly">Weekly</option></select></div>
          <div class="form-group"><label for="recoveryRetention" data-i18n="settings:backupRecovery.retention">Retain automatic backups</label><input class="input-full" id="recoveryRetention" type="number" min="1" max="30" step="1"><small class="help-text" data-i18n="settings:backupRecovery.retentionHelp">Only application-owned, unmodified automatic backups in the selected folder are eligible for pruning. Manual backups are never removed.</small></div>
          <div class="settings-center-button-row">
            <button type="button" class="btn btn-primary" data-recovery-action="configure" data-i18n="settings:backupRecovery.save">Save backup preferences</button>
            <button type="button" class="btn btn-secondary" data-recovery-action="run" data-i18n="settings:backupRecovery.now">Back up now</button>
            <button type="button" class="btn btn-secondary" data-recovery-action="restore" data-i18n="settings:backupRecovery.restore">Verify / restore backup…</button>
          </div>
          <p id="recoveryLast" class="help-text"></p><p role="status" class="settings-center-inline-status" id="recoveryStatus"></p>
        </div>`;
      body.addEventListener('click', event => {
        const action = event.target.closest('[data-recovery-action]')?.dataset.recoveryAction;
        if (action) void this.runBackupRecoveryAction(body, action);
      });
    } else if (hostId === 'blast') {
      body.innerHTML = `
        <div class="settings-section">
          <h4 data-i18n="settings:blast.installation"><i class="fas fa-terminal"></i> BLAST+ Installation</h4>
          <div class="system-info settings-center-blast-status">
            <div class="info-row"><span class="info-label" data-i18n="labels.status">Status</span><span class="info-value" data-blast="status" role="status">—</span></div>
            <div class="info-row"><span class="info-label" data-i18n="settings:blast.executable">Executable</span><span class="info-value" data-blast="path">—</span></div>
            <div class="info-row"><span class="info-label" data-i18n="labels.version">Version</span><span class="info-value" data-blast="version">—</span></div>
            <div class="info-row"><span class="info-label" data-i18n="settings:blast.detected">Last detection</span><span class="info-value" data-blast="detected">—</span></div>
          </div>
          <small class="help-text" data-i18n="settings:blast.installHelp">BLAST+ runs on this computer. Setup finds or verifies the installation; the download assistant installs it.</small>
          <div class="settings-center-button-row">
            <button type="button" class="btn btn-primary" data-blast-action="configure" data-i18n="settings:blast.setup"><i class="fas fa-sliders"></i> Set Up BLAST+…</button>
            <button type="button" class="btn btn-secondary" data-blast-action="download" data-i18n="settings:blast.download"><i class="fas fa-download"></i> Download BLAST+…</button>
          </div>
        </div>
        <div class="settings-section">
          <h4 data-i18n="settings:blast.databases"><i class="fas fa-database"></i> Databases</h4>
          <small class="help-text" data-i18n="settings:blast.databasesHelp">Create and remove local BLAST databases from the BLAST tool.</small>
          <div class="settings-center-button-row">
            <button type="button" class="btn btn-secondary" data-blast-action="databases" data-i18n="settings:blast.manageDatabases"><i class="fas fa-database"></i> Manage Databases…</button>
          </div>
        </div>`;
      body.addEventListener('click', event => {
        const action = event.target.closest('[data-blast-action]')?.dataset.blastAction;
        if (action) this.runBlastAction(action);
      });
    }
    return body;
  }

  async renderProjectDefaults() {
    const host = this.hostElements.get('projects');
    if (!host) return;
    const directory = host.querySelector('#settingsProjectDefaultDirectory');
    const mode = host.querySelector('#settingsProjectImportMode');
    const result = await window.electronAPI?.getProjectDefaults?.();
    const available = result?.success === true;
    for (const control of host.querySelectorAll('button, select')) control.disabled = !available;
    if (!available) {
      host.querySelector('[role="status"]').textContent = result?.error || 'Project preferences unavailable';
      return;
    }
    const fallback = this.t('projects.defaultLocation', 'Documents / CodeXomics Projects (or legacy folder)');
    if (result.directory) directory.value = result.directory;
    else {
      const [documents, name] = await Promise.all([
        window.electronAPI?.getDocumentsPath?.(),
        window.electronAPI?.getProjectDirectoryName?.(),
      ]);
      directory.value =
        documents && name?.success && window.path?.join ? window.path.join(documents, name.directoryName) : fallback;
    }
    mode.value = result.importMode;
  }

  async renderBackupRecovery() {
    const body = this.hostElements.get('backupRecovery');
    const result = await window.ipcRenderer.invoke('backup-recovery:status');
    if (!result?.success) throw new Error(result?.error || 'Unable to read backup preferences');
    body.querySelector('#recoveryLocation').textContent = result.directory || 'Not selected';
    const projectSelect = body.querySelector('#recoveryProject');
    projectSelect.replaceChildren();
    for (const project of result.projects) {
      const option = document.createElement('option');
      option.value = project.id;
      option.textContent = project.name;
      projectSelect.appendChild(option);
    }
    body.querySelector('#recoveryScope').value = result.scope;
    if (result.projectId) projectSelect.value = result.projectId;
    body.querySelector('#recoveryContext').checked = result.context;
    body.querySelector('#recoveryAutomatic').checked = result.automatic;
    body.querySelector('#recoveryInterval').value = String(result.intervalDays);
    body.querySelector('#recoveryRetention').value = String(result.retention);
    body.querySelector('#recoveryLast').textContent = result.lastError ? `Last backup error: ${result.lastError}` : result.lastSuccess ? `Last successful backup: ${new Date(result.lastSuccess).toLocaleString()}` : 'No backup created yet';
  }

  async runBackupRecoveryAction(body, action) {
    const status = body.querySelector('#recoveryStatus');
    const buttons = [...body.querySelectorAll('[data-recovery-action]')];
    if (buttons.some(button => button.disabled)) return;
    buttons.forEach(button => {
      button.disabled = true;
    });
    status.textContent = 'Working…';
    try {
      if (action === 'configure') {
        const saved = await window.ipcRenderer.invoke('backup-recovery:configure', {
          scope: body.querySelector('#recoveryScope').value,
          projectId: body.querySelector('#recoveryProject').value,
          context: body.querySelector('#recoveryContext').checked,
          automatic: body.querySelector('#recoveryAutomatic').checked,
          intervalDays: Number(body.querySelector('#recoveryInterval').value),
          retention: Number(body.querySelector('#recoveryRetention').value),
        });
        if (!saved?.success) throw new Error(saved?.error || 'Could not save backup preferences');
      }
      const result = action === 'configure' ? { success: true } : await window.ipcRenderer.invoke(`backup-recovery:${action}`);
      if (!result?.success) throw new Error(result?.error || 'Backup operation failed');
      if (action === 'choose-location') {
        if (!result.canceled) body.querySelector('#recoveryLocation').textContent = result.directory;
      } else if (!result.canceled) {
        await this.renderBackupRecovery();
      }
      status.textContent = result.canceled ? 'Canceled; no changes made.' : action === 'run' ? `Verified backup saved: ${result.path}${result.retentionWarning ? ` (Retention warning: ${result.retentionWarning})` : ''}` :
        action === 'restore' ? `Restored ${result.restored.length} independent project copies.` : 'Preferences saved.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      buttons.forEach(button => {
        button.disabled = false;
      });
    }
  }

  renderLiterature() {
    const input = document.getElementById('settingsLiteraturePageSize');
    const literature = window.literatureSettings;
    if (input && literature) input.value = literature.getPageSize();
  }

  readBlastConfig() {
    try {
      const stored = localStorage.getItem('blast-config');
      if (stored) return JSON.parse(stored);
    } catch (error) {
      console.warn('[SettingsCenter] Could not read the BLAST+ configuration:', error.message);
    }
    return window.genomeBrowser?.configManager?.get?.('blastTools', null) || null;
  }

  renderBlastStatus() {
    const host = this.hostElements.get('blast');
    if (!host) return;
    const config = this.readBlastConfig();
    const set = (key, text) => {
      const element = host.querySelector(`[data-blast="${key}"]`);
      if (element) element.textContent = text;
    };
    const path = config?.blastExecutablePath;
    set('status', path ? this.t('blast.configured', 'Configured') : this.t('blast.notConfigured', 'Not configured'));
    set('path', path || this.t('blast.notSet', 'Not set'));
    set('version', config?.blastVersion || this.t('blast.unknown', 'Unknown'));
    set(
      'detected',
      config?.lastDetection
        ? new Date(config.lastDetection).toLocaleString(document.documentElement.lang || undefined)
        : this.t('blast.never', 'Never')
    );
    host.querySelector('[data-blast="status"]')?.classList.toggle('settings-center-status-ok', !!path);

    // Keep the persisted copy current for export and other computers
    window.genomeBrowser?.configManager?.syncBlastToolsFromStorage?.();
  }

  runBlastAction(action) {
    const ipc = window.ipcRenderer;
    if (action === 'configure') {
      ipc?.send?.('open-blast-config-window');
    } else if (action === 'download') {
      ipc?.send?.('open-blast-downloader-window');
    } else if (action === 'databases') {
      const blastManager = window.genomeBrowser?.blastManager;
      if (!blastManager?.showBlastModal) return;
      if (!this.documentMode) this.close();
      blastManager.showBlastModal();
      blastManager.switchModalTab?.('db-management');
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SettingsCenter;
}

if (typeof window !== 'undefined') {
  window.SettingsCenter = SettingsCenter;
  if (typeof document !== 'undefined' && !window.settingsCenter) {
    window.settingsCenter = new SettingsCenter();
    const start = () => window.settingsCenter.init();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }
}
