import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const topics = require('../../src/renderer/modules/ActionReference');
const buildMenu = require('../../src/main/menus/genome');
const Integration = require('../../tools_registry/builtin_tools_integration');

describe('Actions reference', () => {
  it('routes every native menu entry to its own topic', () => {
    const sendToCurrentMainWindow = vi.fn();
    const menu = buildMenu([], { sendToCurrentMainWindow }, { buildRecentProjectsSubmenu: () => [] });
    const items = menu.find(item => item.label === 'Actions').submenu.filter(item => item.click);
    expect(items).toHaveLength(17);
    expect(new Set(topics.map(topic => topic.id)).size).toBe(17);
    items.forEach(item => item.click());
    expect(sendToCurrentMainWindow.mock.calls).toEqual(topics.map(topic => ['open-action-reference', topic.id]));
  });

  it('supports bilingual discovery and rejects invalid ids', () => {
    const reference = window.actionReference;
    expect(reference.list({ query: '诱变' }).count).toBe(2);
    expect(reference.list({ query: 'Gibson assembly' }).topics[0].id).toBe('gibson');
    expect(reference.open({ id: 'unknown' }).success).toBe(false);
    const matches = new Integration().analyzeBuiltInToolRelevance('打开克隆概览');
    expect(matches.map(match => match.name)).toEqual(
      expect.arrayContaining(['list_action_topics', 'open_action_topic'])
    );
  });

  it('keeps notes separate and out of both tool results', () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    const reference = window.actionReference;
    reference.open({ id: 'pcr' });
    const field = document.querySelector('.action-reference textarea');
    field.value = 'private note';
    field.dispatchEvent(new Event('input'));
    reference.open({ id: 'protein' });
    expect(field.value).toBe('');
    expect(JSON.stringify(reference.open({ id: 'pcr' }))).not.toContain('private note');
    expect(field.value).toBe('private note');
    expect(JSON.stringify(reference.list())).not.toContain('private note');
  });
});
