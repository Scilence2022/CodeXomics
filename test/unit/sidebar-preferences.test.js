import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import SidebarPreferences from '../../src/renderer/modules/SidebarPreferences';

describe('Sidebar preferences', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('repairs duplicate, missing and obsolete panel ids and keeps a visible fallback', () => {
    const prefs = SidebarPreferences.normalize({
      order: ['info', 'info', 'missing'], hidden: ['display', 'missing'], active: 'display', width: 10000,
    });
    expect(prefs.order).toEqual(['info', 'display', 'inspect', 'explore', 'addFeature']);
    expect(prefs.pinInfo).toBe(false);
    expect(prefs.hidden).toEqual(['display']);
    expect(prefs.active).toBe('info');
    expect(prefs.width).toBe(1200);
    expect(SidebarPreferences.normalize({ hidden: prefs.order }).hidden).toEqual([]);
  });

  it('derives pinInfo from legacy order and enforces bottom info position when pinned', () => {
    const defaultPrefs = SidebarPreferences.normalize({});
    expect(defaultPrefs.pinInfo).toBe(true);
    expect(defaultPrefs.order.at(-1)).toBe('info');

    const pinnedMoved = SidebarPreferences.normalize({
      order: ['info', 'display', 'inspect', 'explore', 'addFeature'],
      pinInfo: true,
    });
    expect(pinnedMoved.order).toEqual(['display', 'inspect', 'explore', 'addFeature', 'info']);
  });

  it('computes effective width for standard and legacy values across viewport changes', () => {
    expect(SidebarPreferences.computeEffectiveWidth(560, 1400)).toBe(560);
    expect(SidebarPreferences.computeEffectiveWidth(560, 980)).toBe(490);
    expect(SidebarPreferences.computeEffectiveWidth(560, 1400)).toBe(560);

    // Legacy 1000 px value caps at 600 px desktop ceiling and half-viewport when narrower
    expect(SidebarPreferences.computeEffectiveWidth(1000, 1400)).toBe(600);
    expect(SidebarPreferences.computeEffectiveWidth(1000, 980)).toBe(490);
    expect(SidebarPreferences.computeEffectiveWidth(1000, 1400)).toBe(600);
    expect(SidebarPreferences.computeEffectiveWidth(150, 1400)).toBe(200);
  });

  it('resolves startup and return views without falling back to hidden or transient panels', () => {
    const prefs = SidebarPreferences.normalize({
      hidden: ['display'],
      active: 'explore',
    });
    expect(SidebarPreferences.resolveReturnView(prefs, { previousView: 'inspect', exclude: ['addFeature'] })).toBe('explore');
    expect(SidebarPreferences.resolveReturnView(prefs, { previousView: 'display', exclude: ['addFeature'] })).toBe('explore');

    // Only one visible panel remains
    const single = SidebarPreferences.normalize({
      hidden: ['display', 'inspect', 'explore', 'info'],
    });
    expect(SidebarPreferences.resolveReturnView(single, { previousView: 'display', exclude: ['addFeature'] })).toBe('addFeature');

    // Startup skips transient inspect as stored last view
    expect(SidebarPreferences.resolveStartupView(prefs, 'inspect')).toBe('explore');
    expect(SidebarPreferences.resolveStartupView(prefs, 'info')).toBe('info');
    expect(SidebarPreferences.resolveStartupView(prefs, 'display')).toBe('explore');
  });

  it('evaluates all 12 follow combinations plus editing protection via shouldAutoReveal', () => {
    const modes = ['manual', 'whenOpen', 'always'];
    for (const mode of modes) {
      const prefs = SidebarPreferences.normalize(SidebarPreferences.applyFollowMode({}, mode));
      expect(SidebarPreferences.getFollowMode(prefs)).toBe(mode);

      for (const isCollapsed of [false, true]) {
        for (const isHidden of [false, true]) {
          const next = SidebarPreferences.normalize({
            ...prefs,
            hidden: isHidden ? ['inspect'] : [],
          });
          const actual = SidebarPreferences.shouldAutoReveal(next, {
            isCollapsed,
            isFollowLocked: !next.follow,
            targetView: 'inspect',
            panelId: 'geneDetailsSection',
            isEditingForm: false,
          });
          const expected = !isHidden && (mode === 'always' || (mode === 'whenOpen' && !isCollapsed));
          expect(actual).toBe(expected);
        }
      }
    }

    const alwaysPrefs = SidebarPreferences.normalize({ follow: true, autoOpen: true });
    expect(
      SidebarPreferences.shouldAutoReveal(alwaysPrefs, {
        isCollapsed: false,
        targetView: 'inspect',
        isEditingForm: true,
      })
    ).toBe(false);
  });

  it('reads the old placement and lock until a saved layout takes precedence', () => {
    localStorage.setItem('sidebarWidth', '321px');
    localStorage.setItem('sidebarSide', 'right');
    localStorage.setItem('sidebarFollowLocked', 'true');
    try {
      const config = { get: key => key === 'ui.sidebarVisible' };
      expect(SidebarPreferences.read(config)).toMatchObject({ width: 321, side: 'right', follow: false, startup: true });
      expect(SidebarPreferences.read({ get: () => ({ width: 268 }) })).toMatchObject({
        width: 268, side: 'left', follow: true,
      });
    } finally {
      localStorage.clear();
    }
  });

  it('preserves keyboard focus, boundary fallback, pin, explore drawer, undo, and retry in settings UI', async () => {
    let stored = SidebarPreferences.normalize({ width: 1000 });
    let failNextSave = false;
    const saveConfig = vi.fn(async () => (failNextSave ? { success: false } : { success: true }));
    const config = {
      get: key => (key === 'ui.sidebarPanels' ? structuredClone(stored) : false),
      set: vi.fn(async (key, val) => {
        if (key === 'ui.sidebarPanels') stored = structuredClone(val);
      }),
      saveConfig,
    };
    const root = document.createElement('div');
    document.body.appendChild(root);
    const center = { t: (k, fb) => fb || k };

    SidebarPreferences.render(root, center, { config });

    // Legacy 1000 px value displays notice without overwriting stored value
    expect(root.querySelector('.sp-width-readout').textContent).toContain('1000');
    expect(stored.width).toBe(1000);

    // Move Inspect up to position 0: Up becomes disabled, so focus shifts to Down on the same row
    const inspectUp = root.querySelector('.sidebar-pref-row[data-panel="inspect"] [data-action="up"]');
    inspectUp.focus();
    inspectUp.click();
    await center.sidebarSave;
    expect(stored.order[0]).toBe('inspect');
    expect(document.activeElement).toBe(
      root.querySelector('.sidebar-pref-row[data-panel="inspect"] [data-action="down"]')
    );
    expect(root.querySelector('.sr-only[role="status"]').textContent).toContain('1');

    // Expand Explore sections, then hide Explore -> drawer stays open & sub-selections preserved
    root.querySelector('.sidebar-pref-row[data-panel="explore"] [data-action="explore-toggle"]').click();
    expect(root.querySelectorAll('.sp-explore-sections input[type="checkbox"]').length).toBe(4);
    const exploreToggle = root.querySelector('.sidebar-pref-row[data-panel="explore"] [data-action="toggle"]');
    exploreToggle.click();
    await center.sidebarSave;
    expect(stored.hidden).toContain('explore');
    expect(root.querySelector('.sp-explore-sections')).not.toBeNull();

    // Info starts pinned (move up disabled); unpinning enables reordering
    expect(root.querySelector('.sidebar-pref-row[data-panel="info"] [data-action="up"]').disabled).toBe(true);
    root.querySelector('.sidebar-pref-row[data-panel="info"] [data-action="pin"]').click();
    await center.sidebarSave;
    expect(stored.pinInfo).toBe(false);
    expect(root.querySelector('.sidebar-pref-row[data-panel="info"] [data-action="up"]').disabled).toBe(false);

    // Hiding default panel shows feedback banner with Undo
    const displayToggle = root.querySelector('.sidebar-pref-row[data-panel="display"] [data-action="toggle"]');
    displayToggle.click();
    await center.sidebarSave;
    expect(stored.hidden).toContain('display');
    expect(stored.active).not.toBe('display');
    expect(root.querySelector('.sp-feedback-banner')).not.toBeNull();

    // Undo restores default panel
    root.querySelector('#sidebarPrefUndo').click();
    await center.sidebarSave;
    expect(stored.hidden).not.toContain('display');
    expect(stored.active).toBe('display');

    // Failed save shows Retry button and succeeds on retry
    failNextSave = true;
    root.querySelector('.sp-seg-btn[data-side="right"]').click();
    await center.sidebarSave;
    expect(root.querySelector('.sp-retry-btn')).not.toBeNull();

    failNextSave = false;
    root.querySelector('.sp-retry-btn').click();
    await center.sidebarSave;
    expect(root.querySelector('.sp-status-pill.is-saved')).not.toBeNull();
    expect(stored.side).toBe('right');

    // Restore defaults confirmation with behavior preserved when unchecked
    root.querySelector('#sidebarPrefReset').click();
    const keepBehavior = root.querySelector('#sidebarPrefResetBehavior');
    keepBehavior.click(); // uncheck
    root.querySelector('#sidebarPrefResetConfirm').click();
    await center.sidebarSave;
    expect(stored.side).toBe('left');
    expect(stored.width).toBe(300);
  });
});
