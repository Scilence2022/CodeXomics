'use strict';

// Merge before localization. IDs identify commands and sections, even when
// a custom tool or a recent project has the same name as a built-in item.
function joinGroups(...groups) {
  const items = [];
  for (const group of groups) {
    if (items.length) items.push({ type: 'separator' });
    for (const item of group) {
      if (item.type === 'separator' && (!items.length || items.at(-1).type === 'separator')) continue;
      items.push(item);
    }
    if (items.at(-1)?.type === 'separator') items.pop();
  }
  return items;
}

function shortcutKey(accelerator) {
  return accelerator
    .toLowerCase()
    .replace('cmdorctrl', process.platform === 'darwin' ? 'cmd' : 'ctrl')
    .replace('command', 'cmd')
    .split('+')
    .sort()
    .join('+');
}

function visitItems(items, visit) {
  for (const item of items) {
    visit(item);
    if (Array.isArray(item.submenu)) visitItems(item.submenu, visit);
  }
}

// Some editors own their shortcuts in the renderer, with no native menu item.
// Leave those keystrokes to the editor even when its save action is disabled.
const editorShortcuts = {
  settings: ['CmdOrCtrl+S', 'CmdOrCtrl+Shift+S'],
  knowledge: ['CmdOrCtrl+N', 'CmdOrCtrl+S', 'CmdOrCtrl+Shift+S'],
};

function reserveTabShortcuts(menu, local, kind) {
  const tabItems = new Set();
  visitItems(local, item => tabItems.add(item));
  const reserved = new Set((editorShortcuts[kind] || []).map(shortcutKey));
  visitItems(menu, item => {
    if (tabItems.has(item) && item.accelerator) reserved.add(shortcutKey(item.accelerator));
  });
  visitItems(menu, item => {
    if (!tabItems.has(item) && item.accelerator && reserved.has(shortcutKey(item.accelerator))) {
      delete item.accelerator;
    }
  });
}

function composeWorkspaceMenu(main, local, doc) {
  const slots = new Map(local.map(item => [item.id, item]));
  const additions = id => slots.get(id)?.submenu || [];
  // Project Manager owns its selection, enabled state and save handlers.
  // Place them in the shared Project menu and keep a single recent list.
  const projectCommands = new Map();
  const file = additions('file').filter(item => {
    if (['pm-new-project', 'pm-open-project', 'pm-save-project', 'pm-save-project-as'].includes(item.id)) {
      projectCommands.set(item.id.slice(3), item);
      return false;
    }
    return !['recent-projects', 'exit', 'close-tab'].includes(item.id);
  });
  const tools = additions('tools').filter(item => !['blast-download', 'blast-config', 'preferences'].includes(item.id));
  const help = additions('help').filter(item => !['user-guide', 'report-issue'].includes(item.id));
  const preferences = [...additions('app'), ...additions('tools'), ...additions('options')]
    .filter(item => item.id === 'preferences')
    .map(item => ({ ...item, accelerator: undefined })); // Cmd/Ctrl+, always opens Settings.

  const menu = [];
  for (const group of main) {
    const items = group.submenu;
    const append = (...parts) => menu.push({ ...group, submenu: joinGroups(...parts) });
    switch (group.id) {
      case 'project':
        append(
          items.filter(item => item.id !== 'exit').map(item => projectCommands.get(item.id) || item),
          additions('project'),
          items.filter(item => item.id === 'exit')
        );
        break;
      case 'file':
        append(
          file,
          items.filter(item => !['load-file', 'export-as'].includes(item.id))
        );
        break;
      case 'edit':
        menu.push(slots.get('edit') || { role: 'editMenu' });
        break;
      case 'view':
        append(
          items.filter(item => item.id === 'command-palette'),
          additions('view'),
          items.filter(item => item.id === 'actions-diagnostics' || item.id === 'resource-manager'),
          additions('view').some(item => item.id === 'fullscreen' || item.role === 'togglefullscreen')
            ? []
            : items.filter(item => item.role === 'togglefullscreen')
        );
        break;
      case 'sequence-editing':
        break;
      case 'actions':
        menu.push(slots.get('actions') || group);
        break;
      case 'tools':
        append(tools, items);
        for (const id of ['download', 'analysis', 'research']) {
          const extra = slots.get(id);
          if (extra) menu.push({ ...extra, submenu: extra.submenu.filter(item => item.id !== 'close-tab') });
        }
        break;
      case 'options':
        append(
          items,
          preferences,
          additions('options').filter(item => item.id !== 'preferences')
        );
        break;
      case 'window':
        append(
          additions('window').filter(item => item.id === 'back-to-main'),
          items.map(item => (item.id === 'close-tab' ? { ...item, click: () => doc.close() } : item))
        );
        break;
      case 'help':
        append(
          help,
          additions('app').filter(item => item.id === 'about-tool'),
          items
        );
        break;
      default:
        menu.push(group);
    }
  }
  reserveTabShortcuts(menu, local, doc.kind);
  return menu;
}

module.exports = composeWorkspaceMenu;
