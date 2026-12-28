import { describe, expect, it } from 'vitest';
import SidebarPreferences from '../../src/renderer/modules/SidebarPreferences';

describe('Sidebar preferences', () => {
  it('repairs duplicate, missing and obsolete panel ids and keeps a visible fallback', () => {
    const prefs = SidebarPreferences.normalize({
      order: ['info', 'info', 'missing'], hidden: ['display', 'missing'], active: 'display', width: 10000,
    });
    expect(prefs.order).toEqual(['info', 'display', 'inspect', 'explore', 'addFeature']);
    expect(prefs.hidden).toEqual(['display']);
    expect(prefs.active).toBe('info');
    expect(prefs.width).toBe(1200);
    expect(SidebarPreferences.normalize({ hidden: prefs.order }).hidden).toEqual([]);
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
});
