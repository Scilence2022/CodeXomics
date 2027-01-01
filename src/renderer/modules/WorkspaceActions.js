// Shared trusted catalog of workspace UI actions used by both the Command Palette
// dialog (#workspaceActions) and LLM/MCP/CLI tools (list_ui_actions / run_ui_action).
// Only trusted application commands enter this catalog. Never interpret model input
// as a CSS selector, arbitrary method name, DOM element ID, or credential field.
class WorkspaceActions {
  static filters = Object.freeze({
    showGenes: 'genes',
    showCDS: 'CDS',
    showMRNA: 'mRNA',
    showTRNA: 'tRNA',
    showRRNA: 'rRNA',
    showPromoter: 'promoter',
    showTerminator: 'terminator',
    showRegulatory: 'regulatory',
    showSource: 'source',
    showMiscFeature: 'misc_feature',
    showRepeatRegion: 'repeat_region',
    showBedFeature: 'bed_feature',
    showOther: 'other',
  });

  static groups = Object.freeze(['workspace', 'navigation', 'filter', 'track', 'toolbar', 'settings']);

  constructor(browser) {
    this.browser = browser;
    this._activeGroup = '';
  }

  t(key, defaultValue) {
    return window.i18nManager?.t(key, { defaultValue }) || defaultValue;
  }

  catalog() {
    const actions = new Map();
    const add = (id, label, execute, { state, available = true, requiresValue = false, keywords = [] } = {}) => {
      const group = id.split('.')[0];
      actions.set(id, {
        id,
        group,
        label: String(label || id).trim(),
        available: Boolean(available),
        state,
        requiresValue: Boolean(requiresValue),
        execute,
        keywords: Array.isArray(keywords) ? keywords.filter(Boolean) : [],
      });
    };

    const byId = id => document.getElementById(id);
    const browser = this.browser || window.genomeBrowser || {};

    // 1. Workspace panels, toggles, and dialogs
    const sidebar = byId('sidebar');
    if (sidebar && typeof browser.uiManager?.setSidebarCollapsed === 'function') {
      add(
        'workspace.sidebar',
        this.t('common:workspace.showSidebar', 'Show sidebar'),
        value => browser.uiManager.setSidebarCollapsed(!value),
        {
          state: !sidebar.classList.contains('collapsed'),
          requiresValue: true,
          keywords: ['sidebar', 'panel', '侧边栏', '面板'],
        }
      );
    }

    if (typeof browser.viewManager?.setBannerCollapsed === 'function') {
      add(
        'workspace.banner',
        this.t('common:workspace.toggleBanner', 'Top banner'),
        value => browser.viewManager.setBannerCollapsed(!value),
        {
          state: !browser.viewManager.bannerCollapsed,
          requiresValue: true,
          keywords: ['banner', 'header', 'top bar', '顶栏', '横幅'],
        }
      );
    }

    if (browser.plasmidView) {
      add(
        'workspace.plasmidView',
        byId('plasmidModeBtn')?.getAttribute('aria-label') || 'Plasmid View',
        value => browser.plasmidView.setOpen(value, { revealControls: value }) === value,
        {
          available: Boolean(browser.plasmidView.available),
          state: Boolean(browser.plasmidView.active),
          requiresValue: true,
          keywords: ['plasmid', 'circular', 'map', 'view', '质粒', '环形视图'],
        }
      );
    }

    if (typeof browser.uiManager?.getViewerLayoutState === 'function') {
      const layoutState = browser.uiManager.getViewerLayoutState();
      for (const preset of layoutState.presets || []) {
        add(
          `layout.${preset.id}`,
          preset.label,
          async () => {
            const result = await browser.uiManager.applyViewerLayout(preset.view, preset.dock, { interactive: false });
            if (!result?.success) throw new Error(result?.error || `Could not apply layout preset ${preset.id}.`);
            return result;
          },
          {
            available: preset.available,
            state: preset.active,
            keywords: [
              'viewer layout',
              'layout preset',
              preset.id,
              preset.view,
              preset.dock,
              preset.view === 'plasmid' ? '质粒视图' : '基因轨道',
              preset.dock === 'right' ? '右侧' : '底部',
              '视图布局',
              '布局预设',
            ],
          }
        );
      }
    }

    if (typeof browser.viewManager?.createNewView === 'function') {
      add(
        'workspace.newView',
        byId('newViewButton')?.title || this.t('common:workspace.newView', 'New View'),
        () => browser.viewManager.createNewView(),
        {
          keywords: ['view', 'new view', 'tab', '新建视图', '视图'],
        }
      );
    }

    const dialogLaunchers = [
      [
        'workspace.advancedSearch',
        byId('advancedSearchBtn')?.title || this.t('common:workspace.advancedSearch', 'Advanced Search'),
        () => browser.advancedSearchManager?.showModal(),
        typeof browser.advancedSearchManager?.showModal === 'function',
        ['search', 'advanced search', 'find', '高级搜索', '搜索'],
      ],
      [
        'workspace.blast',
        byId('blastBtn')?.title || this.t('common:workspace.openBlast', 'Open BLAST Search'),
        () => browser.blastManager?.showBlastModal(),
        typeof browser.blastManager?.showBlastModal === 'function',
        ['blast', 'alignment', 'sequence search', '比对'],
      ],
      [
        'workspace.bookmarks',
        byId('bookmarksBtn')?.dataset?.tooltip || this.t('common:workspace.manageBookmarks', 'Manage bookmarks'),
        () => browser.bookmarkPanelUI?.open(),
        typeof browser.bookmarkPanelUI?.open === 'function',
        ['bookmarks', 'bookmark', '书签'],
      ],
      [
        'workspace.highlights',
        byId('highlightsBtn')?.dataset?.tooltip || this.t('common:workspace.manageHighlights', 'Manage highlights'),
        () => browser.highlightsUI?.open(),
        typeof browser.highlightsUI?.open === 'function',
        ['highlights', 'highlight', '高亮'],
      ],
      [
        'workspace.primerLibrary',
        byId('openPrimerLibraryBtn')?.textContent?.trim() || 'Primer Library',
        () => browser.primerLibraryUI?.open(),
        typeof browser.primerLibraryUI?.open === 'function',
        ['primer', 'primers', 'library', '引物', '引物库'],
      ],
      [
        'workspace.protocolManager',
        this.t('common:workspace.protocolManager', 'Protocol Manager'),
        () => window.electronAPI?.openProtocolManager?.(),
        typeof window.electronAPI?.openProtocolManager === 'function',
        ['protocol', 'protocols', 'kit', 'enzyme', 'pcr', 'cloning', '试剂盒', '实验方案'],
      ],
      [
        'workspace.importProtocolPdf',
        this.t('common:workspace.importProtocolPdf', 'Import Protocol PDF'),
        () => window.electronAPI?.openProtocolManager?.({ action: 'import-pdf' }),
        typeof window.electronAPI?.openProtocolManager === 'function',
        ['protocol', 'pdf', 'import', 'manual', 'kit', '导入', '实验方案', '说明书'],
      ],
      [
        'workspace.skillsManager',
        this.t('common:workspace.skillsManager', 'Skills Manager'),
        () => window.electronAPI?.openSkillsManager?.(),
        typeof window.electronAPI?.openSkillsManager === 'function',
        ['skills', 'skill', 'workflow', 'experiment catalog', '技能', '技能管理', '工作流'],
      ],
      [
        'workspace.editQueue',
        byId('showActionListBtn')?.title || this.t('common:workspace.showEditQueue', 'Show Edit Queue'),
        () => (browser.actionManager || window.actionManager)?.showActionList(),
        typeof (browser.actionManager || window.actionManager)?.showActionList === 'function',
        ['edit queue', 'actions', 'sequence edits', '编辑队列'],
      ],
      [
        'workspace.checkpoints',
        byId('rollbackBtn')?.title || this.t('common:workspace.checkpoints', 'Manage Session Checkpoints'),
        () => (browser.checkpointManager || window.checkpointManager)?.showCheckpointList(),
        typeof (browser.checkpointManager || window.checkpointManager)?.showCheckpointList === 'function',
        ['checkpoint', 'checkpoints', 'rollback', 'restore', '检查点', '回滚'],
      ],
      [
        'workspace.annotationReview',
        byId('annotationReviewHeaderBtn')?.title ||
          this.t('common:workspace.annotationReview', 'Open Annotation Review'),
        () => browser.annotationReviewManager?.showReviewCenter(),
        typeof browser.annotationReviewManager?.showReviewCenter === 'function',
        ['annotation', 'review', 'changeset', '注释审查', '审阅'],
      ],
      [
        'workspace.activityLog',
        this.t('common:activity.title', 'Activity Log'),
        () => browser.activityLog?.open(),
        Boolean(browser.activityLog?.dialog && typeof browser.activityLog?.open === 'function'),
        ['activity', 'log', 'history', 'audit', '活动日志', '历史'],
      ],
      [
        'workspace.cliConsole',
        byId('cliConsoleBtn')?.dataset?.tooltip || this.t('common:workspace.runCli', 'Run tools from the command line'),
        () => window.electronAPI?.openCliConsole(),
        typeof window.electronAPI?.openCliConsole === 'function',
        ['cli', 'command line', 'console', 'terminal', '命令行', '终端'],
      ],
      [
        'workspace.benchmark',
        byId('benchmarkBtn')?.title || this.t('common:workspace.openBenchmark', 'Open LLM Benchmark'),
        () => browser.openBenchmarkInterface(),
        typeof browser.openBenchmarkInterface === 'function',
        ['benchmark', 'llm benchmark', 'evaluation', '基准测试'],
      ],
    ];

    for (const [id, label, execute, available, keywords] of dialogLaunchers) {
      if (available) {
        add(id, label, execute, { available: true, keywords });
      }
    }

    // 2. Settings window panes (all 22 panes + close)
    const center = window.settingsCenter;
    if (center && Array.isArray(window.SettingsCenter?.PANES)) {
      for (const pane of window.SettingsCenter.PANES) {
        add('settings.' + pane.id, center.paneLabel(pane), () => center.open(pane.id), {
          state: Boolean(center.isOpen && center.activePaneId === pane.id),
          available: true,
          keywords: [...(pane.keywords || []), 'settings', 'preferences', '设置', '偏好设置'],
        });
      }
      add(
        'settings.close',
        this.t('settings:window.closeLabel', 'Close settings'),
        () => center.close(),
        {
          available: Boolean(center.isOpen),
          keywords: ['close settings', 'hide settings', '关闭设置'],
        }
      );
    }

    // 3. Navigation & zoom toolbar buttons
    const chromosome = byId('chromosomeSelect')?.value || browser.currentChromosome;
    const navItems = [
      ['start', 'goToStartBtn', 'navigateToStart', ['start', 'beginning', 'jump', '开头', '起点']],
      ['previous', 'pagePrevBtn', 'navigatePrevious', ['previous', 'page', 'left', 'prev', '上一页', '左移']],
      ['next', 'pageNextBtn', 'navigateNext', ['next', 'page', 'right', '下一页', '右移']],
      ['end', 'goToEndBtn', 'navigateToEnd', ['end', 'jump', '结尾', '末尾']],
      ['zoomIn', 'zoomInBtn', 'zoomIn', ['zoom', 'zoom in', '放大']],
      ['zoomOut', 'zoomOutBtn', 'zoomOut', ['zoom', 'zoom out', '缩小']],
      ['reset', 'resetZoomBtn', 'resetZoom', ['reset', 'zoom', '10kb', '重置缩放']],
    ];
    for (const [name, buttonId, method, keywords] of navItems) {
      const button = byId(buttonId);
      if (button) {
        add(
          'navigation.' + name,
          button.dataset.tooltip || button.getAttribute('aria-label') || name,
          () => browser.navigationManager[method](),
          {
            available: Boolean(
              browser.currentSequence?.[chromosome] && !button.disabled && browser.navigationManager?.[method]
            ),
            keywords: ['navigation', 'navigate', '导航', ...keywords],
          }
        );
      }
    }

    // 4. Feature type filters (boolean toggles)
    for (const [id, key] of Object.entries(WorkspaceActions.filters)) {
      const box = byId(id);
      if (box) {
        add(
          'filter.' + key,
          box.labels?.[0]?.textContent?.trim() || key,
          value => browser.setFeatureFilter(id, value),
          {
            state: Boolean(box.checked),
            available: !box.disabled && typeof browser.setFeatureFilter === 'function',
            requiresValue: true,
            keywords: ['filter', 'feature', 'annotation', key, '筛选', '特征'],
          }
        );
      }
    }

    // 5. Track visibility checkboxes (boolean toggles)
    for (const box of document.querySelectorAll('#trackCheckboxes input[type="checkbox"]')) {
      add(
        'track.' + box.value,
        box.labels?.[0]?.textContent?.trim() || box.value,
        value => {
          box.checked = value;
          browser.updateVisibleTracks();
        },
        {
          state: Boolean(box.checked),
          available: !box.disabled && typeof browser.updateVisibleTracks === 'function',
          requiresValue: true,
          keywords: ['track', 'visibility', box.value, '轨道', '显示', '隐藏'],
        }
      );
    }

    // 6. Genome toolbar customization (controls, icons-only, presets, spacing)
    const manager = browser.generalSettingsManager || window.generalSettingsManager;
    const toolbar = manager?.toolbar;
    if (toolbar) {
      const { order, hidden, spacing } = toolbar.layout;
      for (const key of order) {
        const label = this.t('settings:toolbar.' + key, window.GenomeToolbar?.controls?.[key] || key);
        add(
          'toolbar.' + key,
          label,
          value =>
            toolbar.save({
              hidden: value ? hidden.filter(item => item !== key) : [...new Set([...hidden, key])],
            }),
          {
            state: !hidden.includes(key),
            requiresValue: true,
            keywords: ['toolbar', 'control', 'button', key, '工具栏', '按钮'],
          }
        );
      }
      add(
        'toolbar.iconsOnly',
        byId('toggleGenomeToolbarDisplay')?.dataset?.tooltip || this.t('common:workspace.toolbarIcons', 'Icons only'),
        value => manager.setGenomeToolbarIconsOnly(value),
        {
          state: manager.settings?.genomeToolbarIconsOnly === true,
          available: typeof manager.setGenomeToolbarIconsOnly === 'function',
          requiresValue: true,
          keywords: ['toolbar', 'icons', 'compact', 'labels', '工具栏', '仅图标', '图标模式'],
        }
      );
      for (const button of document.querySelectorAll('#toolbar-tab [data-layout]')) {
        const layout = button.dataset.layout;
        add('toolbar.preset.' + layout, button.textContent.trim() || layout, () => toolbar.applyPreset(layout), {
          state: layout === 'reset' ? undefined : button.getAttribute('aria-pressed') === 'true',
          available: !button.disabled && typeof toolbar.applyPreset === 'function',
          keywords: ['toolbar', 'preset', 'layout', layout, '工具栏', '预设', '布局'],
        });
      }
      for (const option of toolbar.spacing?.options || []) {
        add(
          'toolbar.spacing.' + option.value,
          option.textContent.trim() || option.value,
          () => toolbar.save({ spacing: option.value }),
          {
            state: spacing === option.value,
            keywords: ['toolbar', 'spacing', 'density', option.value, '工具栏', '间距', '密度'],
          }
        );
      }
    }

    return actions;
  }

  list({ group, query = '', availableOnly = false } = {}) {
    if (typeof query !== 'string') {
      return { success: false, error: 'Expected query to be a search string.' };
    }
    if (group !== undefined && group !== '' && typeof group !== 'string') {
      return { success: false, error: 'Expected group to be a string.' };
    }
    const normalizedGroup = typeof group === 'string' ? group.trim() : '';
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const catalog = this.catalog();
    const groups = [...new Set([...catalog.values()].map(item => item.group))];
    const actions = [];

    for (const { id, group: itemGroup, label, available, state, requiresValue, keywords } of catalog.values()) {
      if (normalizedGroup && itemGroup !== normalizedGroup) continue;
      if (availableOnly && !available) continue;
      const haystack = [id, itemGroup, label, ...keywords].join(' ').toLowerCase();
      if (terms.every(term => haystack.includes(term))) {
        actions.push({ id, group: itemGroup, label, available, state, requiresValue });
      }
    }

    return {
      success: true,
      total: actions.length,
      groups,
      actions,
    };
  }

  requiresValue(id) {
    const action = this.catalog().get(id);
    if (action) return action.requiresValue;
    return /^(track|filter|toolbar)\.[^.]+$/.test(String(id || ''));
  }

  async run({ id, value } = {}) {
    if (typeof id !== 'string' || !id.trim()) {
      return { success: false, error: 'Action id is required. Call list_ui_actions to inspect available actions.' };
    }
    try {
      const action = this.catalog().get(id);
      if (!action) {
        return {
          success: false,
          error: `Unknown UI action "${id}". Call list_ui_actions to see available actions.`,
        };
      }
      if (!action.available) {
        return {
          success: false,
          error: `UI action "${id}" is currently unavailable.`,
        };
      }
      const needsValue = action.requiresValue;
      if (needsValue ? typeof value !== 'boolean' : value !== undefined) {
        return {
          success: false,
          error: needsValue
            ? `A boolean value (true or false) is required for "${id}".`
            : `Action "${id}" does not accept a value.`,
        };
      }
      if (!needsValue || action.state !== value) {
        const result = await action.execute(value);
        if (result === false || result?.success === false) {
          return { success: false, error: result?.error || `Action "${id}" failed.` };
        }
      }
      const updated = this.catalog().get(id);
      const state = updated?.state;
      if (needsValue && state !== value) {
        return { success: false, error: `Control "${id}" did not reach requested state.` };
      }
      return {
        success: true,
        id,
        group: action.group,
        label: action.label,
        state,
        ...(id.startsWith('navigation.') && { position: this.browser?.currentPosition }),
      };
    } catch (error) {
      return { success: false, error: error.message || String(error) };
    }
  }

  bindDialog() {
    const dialog = document.getElementById('workspaceActions');
    if (!dialog) return;

    const search = dialog.querySelector('input[type="search"], input');
    const groupsBar = dialog.querySelector('.workspace-action-groups');
    const list = dialog.querySelector('.workspace-action-list');
    const status = dialog.querySelector('[role="status"]');
    const closeBtn = dialog.querySelector('.workspace-actions-close');

    const groupLabel = group => {
      const fallbacks = {
        '': 'All',
        workspace: 'Workspace',
        navigation: 'Navigation',
        filter: 'Feature Filters',
        track: 'Tracks',
        toolbar: 'Toolbar',
        settings: 'Settings',
      };
      return this.t('common:workspace.actionGroup_' + (group || 'all'), fallbacks[group] || group);
    };

    const renderGroups = availableGroups => {
      if (!groupsBar) return;
      groupsBar.replaceChildren();
      const ordered = ['', ...WorkspaceActions.groups.filter(g => availableGroups.includes(g))];
      for (const group of ordered) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'workspace-action-group-btn';
        chip.dataset.group = group;
        chip.textContent = groupLabel(group);
        chip.setAttribute('aria-pressed', String(this._activeGroup === group));
        chip.onclick = () => {
          this._activeGroup = group;
          render();
          search?.focus();
        };
        groupsBar.append(chip);
      }
    };

    const render = () => {
      if (!list) return;
      list.replaceChildren();
      const result = this.list({ group: this._activeGroup, query: search?.value || '' });
      renderGroups(result.groups || []);
      const actions = result.actions || [];
      if (status) {
        status.textContent = actions.length
          ? this.t('common:workspace.actionCount', `${actions.length} actions`).replace(
              '{{count}}',
              String(actions.length)
            )
          : this.t('common:workspace.noActions', 'No matching actions');
      }

      for (const action of actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'workspace-action-item';
        button.dataset.actionId = action.id;
        button.disabled = !action.available;

        const labelSpan = document.createElement('span');
        labelSpan.className = 'workspace-action-label';
        labelSpan.textContent = action.label;

        const meta = document.createElement('span');
        meta.className = 'workspace-action-meta';

        const code = document.createElement('code');
        code.textContent = action.id;
        meta.append(code);

        if (action.requiresValue) {
          button.setAttribute('aria-pressed', String(Boolean(action.state)));
          const badge = document.createElement('span');
          badge.className = 'workspace-action-state ' + (action.state ? 'is-on' : 'is-off');
          badge.textContent = action.state
            ? this.t('common:workspace.stateOn', 'On')
            : this.t('common:workspace.stateOff', 'Off');
          meta.append(badge);
        } else if (action.state === true) {
          const badge = document.createElement('span');
          badge.className = 'workspace-action-state is-active';
          badge.textContent = this.t('common:workspace.stateActive', 'Active');
          meta.append(badge);
        }

        button.append(labelSpan, meta);
        button.onclick = async () => {
          if (!action.requiresValue) dialog.close();
          const runResult = await this.run({
            id: action.id,
            value: action.requiresValue ? !action.state : undefined,
          });
          if (!runResult.success) {
            if (!dialog.open) dialog.showModal();
            if (status) status.textContent = runResult.error;
          } else if (dialog.open) {
            const index = [...list.children].indexOf(button);
            render();
            list.children[index]?.focus();
          }
        };
        list.append(button);
      }
    };

    const openDialog = () => {
      this._activeGroup = '';
      if (search) search.value = '';
      render();
      if (!dialog.open) dialog.showModal();
      search?.focus();
    };

    const toggleDialog = () => {
      if (dialog.open) dialog.close();
      else openDialog();
    };

    this.openDialog = openDialog;
    this.toggleDialog = toggleDialog;

    if (search) {
      search.oninput = render;
      search.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          list?.querySelector('button:enabled')?.focus();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          list?.querySelector('button:enabled')?.click();
        }
      };
    }

    if (list) {
      list.onkeydown = event => {
        const enabled = [...list.querySelectorAll('button:enabled')];
        const current = enabled.indexOf(document.activeElement);
        if (current < 0) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          (enabled[current + 1] || enabled[0])?.focus();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          if (current === 0) search?.focus();
          else enabled[current - 1]?.focus();
        } else if (event.key === 'Home') {
          event.preventDefault();
          enabled[0]?.focus();
        } else if (event.key === 'End') {
          event.preventDefault();
          enabled[enabled.length - 1]?.focus();
        }
      };
    }

    if (closeBtn) {
      closeBtn.onclick = () => dialog.close();
    }

    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });

    document.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        toggleDialog();
      }
    });

    window.addEventListener('app-language-changed', () => {
      if (dialog.open) render();
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = WorkspaceActions;
}
if (typeof window !== 'undefined') {
  window.WorkspaceActions = WorkspaceActions;
}
