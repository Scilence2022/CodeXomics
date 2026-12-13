import ChatManager from '../../src/renderer/modules/ChatManager.js';
/**
 * ChatManager Track Settings Tests
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const CM_PATH = path.join(process.cwd(), 'src/renderer/modules/ChatManager.js');

describe('ChatManager - Track Settings Routing', () => {
  it('should initialize genomeBrowser in constructor', () => {
    const content = fs.readFileSync(CM_PATH, 'utf-8');
    expect(content).toContain('this.genomeBrowser = app || window.genomeBrowser;');
  });

  it('merges settings into the current browser and applies the saved values', async () => {
    const trackRenderer = {
      getTrackSettings: vi.fn(() => ({ height: 75, visible: false })),
      saveTrackSettings: vi.fn(),
      applySettingsToTrack: vi.fn(),
    };
    const chat = Object.assign(Object.create(ChatManager.prototype), { genomeBrowser: { trackRenderer } });
    await chat.setTrackSettings({ track_type: 'reads', settings: { visible: true } });
    expect(trackRenderer.getTrackSettings).toHaveBeenCalledWith('reads');
    expect(trackRenderer.saveTrackSettings).toHaveBeenCalledWith('reads', { height: 75, visible: true });
    expect(trackRenderer.applySettingsToTrack).toHaveBeenCalledWith('reads', { height: 75, visible: true });
  });

  it('dispatches a resize after a dock layout change', () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    window.addEventListener('resize', listener);
    try {
      ChatManager.prototype.notifyDockLayoutChanged();
      expect(listener).not.toHaveBeenCalled();
      vi.advanceTimersByTime(50);
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('resize', listener);
      vi.useRealTimers();
    }
  });
});
