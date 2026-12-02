import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import I18nManager from '../../src/renderer/modules/I18nManager.js';
import TrackRenderer from '../../src/renderer/modules/TrackRenderer.js';
import UIManager from '../../src/renderer/modules/UIManager.js';
import WelcomeExamplesManager from '../../src/renderer/modules/WelcomeExamplesManager.js';
import ui from '../../src/locales/zh-CN/ui.json';

describe('Workspace language switching', () => {
  let i18n;

  beforeEach(() => {
    i18n = new I18nManager();
    vi.stubGlobal('i18nManager', i18n);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    document.documentElement.lang = 'en';
  });

  const useChinese = () => i18n.commitLanguage('zh-CN', { ui }, {});
  const useEnglish = () => i18n.commitLanguage('en', {}, {});

  it('retranslates live track labels and hints while preserving imported names', () => {
    const track = new TrackRenderer({});
    const builtIn = track.createTrackHeader('GC Content & Skew', 'gc');
    const imported = track.createTrackHeader('GC Content & Skew', 'genes', 'imported');
    const legend = track.createGCLegend();
    document.body.append(builtIn, imported, legend);

    useChinese();
    expect(builtIn.querySelector('.track-title').textContent).toBe('GC 含量与偏斜');
    expect(imported.querySelector('.track-title').textContent).toBe('GC Content & Skew');
    const remove = imported.querySelector('.track-close-btn');
    expect(remove.dataset.tooltip).toBe('移除轨道：GC Content & Skew');
    expect(remove.getAttribute('aria-label')).toBe(remove.title);
    expect(legend.querySelector('span').textContent).toBe('GC 含量');

    useEnglish();
    expect(builtIn.querySelector('.track-title').textContent).toBe('GC Content & Skew');
    expect(legend.querySelector('span').textContent).toBe('GC Content');
  });

  it('restores the previous status in the active language after a temporary update', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<span id="statusText">Ready</span>';
    const manager = new UIManager({});
    clearTimeout(manager._uiInitializationTimer);
    const status = document.getElementById('statusText');

    manager.updateStatus('File loaded successfully');
    manager.updateStatus('Loading file...', { highlight: true, restore: true });
    useChinese();
    expect(status.textContent).toBe('正在加载文件…');

    vi.advanceTimersByTime(3000);
    expect(status.textContent).toBe('文件已成功加载');
    useEnglish();
    expect(status.textContent).toBe('File loaded successfully');
  });

  it('translates shipped ChatBox cards and preserves custom titles and submitted prompts', () => {
    document.body.innerHTML = '<div id="welcomeCardsGrid"></div>';
    vi.stubGlobal('WelcomeExamplesManager', WelcomeExamplesManager);
    const builtIn = WelcomeExamplesManager.DEFAULT_EXAMPLES[0];
    const categories = [
      builtIn,
      { id: 'custom', title: builtIn.title, examples: [{ title: builtIn.examples[0].title, prompt: 'My prompt' }] },
    ];
    const chat = {
      welcomeExamplesManager: { getAll: () => categories },
      escapeHtml: ChatManager.prototype.escapeHtml,
    };

    useChinese();
    ChatManager.prototype.renderWelcomeCards.call(chat);
    const [original, custom] = document.querySelectorAll('.welcome-card');
    const title = card => card.querySelector('.welcome-card-title').textContent;
    const example = card => card.querySelector('.welcome-example-btn');
    expect(title(original)).toBe('导航与搜索');
    expect(example(original).textContent).toBe('跳转到大肠杆菌的复制起点');
    expect(example(original).dataset.prompt).toBe(builtIn.examples[0].prompt);
    expect(title(custom)).toBe(builtIn.title);
    expect(example(custom).dataset.prompt).toBe('My prompt');

    useEnglish();
    expect(title(original)).toBe(builtIn.title);
    expect(example(original).textContent).toBe(builtIn.examples[0].title);
  });
});
