'use strict';

const electron = require('electron');
const shell = typeof electron === 'object' ? electron?.shell : null;
const { parseExternalToolURL } = require('../security-utils');
const actionTopics = require('../../renderer/modules/ActionReference');

function buildActionsSubmenu(doc) {
  const submenu = [];
  let group;
  for (const topic of actionTopics) {
    if (group && group !== topic.group) submenu.push({ type: 'separator' });
    group = topic.group;
    submenu.push({
      label: topic.title + '…',
      click: () => {
        const source = doc.source;
        if (source && !source.isDestroyed()) {
          source.webContents.send('open-action-reference', topic.id);
        }
      },
    });
  }
  return submenu;
}

function buildWorkspacePanelMenuTemplate(doc, kind) {
  const page = doc.webContents;
  const zoom = delta => {
    if (!page || page.isDestroyed()) return;
    page.setZoomLevel(Math.max(-5, Math.min(5, page.getZoomLevel() + delta)));
  };
  const focusSource = () => {
    const source = doc.source;
    if (source?.focus && !source.isDestroyed()) source.focus();
  };

  const viewSubmenu =
    kind === 'citation' || kind === 'research'
      ? [
          {
            label: 'Back',
            accelerator: 'CmdOrCtrl+[',
            click: () => {
              if (!page || page.isDestroyed()) return;
              if (page.navigationHistory?.canGoBack?.()) page.navigationHistory.goBack();
              else if (page.canGoBack?.()) page.goBack();
            },
          },
          {
            label: 'Forward',
            accelerator: 'CmdOrCtrl+]',
            click: () => {
              if (!page || page.isDestroyed()) return;
              if (page.navigationHistory?.canGoForward?.()) page.navigationHistory.goForward();
              else if (page.canGoForward?.()) page.goForward();
            },
          },
          {
            label: 'Reload',
            accelerator: 'CmdOrCtrl+R',
            click: () => {
              if (page && !page.isDestroyed()) page.reload();
            },
          },
          {
            label: 'Open in External Browser',
            click: () => {
              if (!page || page.isDestroyed()) return;
              const target = parseExternalToolURL(typeof page.getURL === 'function' ? page.getURL() : '');
              if (target) shell?.openExternal?.(target.href);
            },
          },
          { type: 'separator' },
          { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => zoom(0.5) },
          { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) },
          {
            label: 'Reset Zoom',
            accelerator: 'CmdOrCtrl+0',
            click: () => {
              if (page && !page.isDestroyed()) page.setZoomLevel(0);
            },
          },
        ]
      : [
          { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => zoom(0.5) },
          { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) },
          {
            label: 'Reset Zoom',
            accelerator: 'CmdOrCtrl+0',
            click: () => {
              if (page && !page.isDestroyed()) page.setZoomLevel(0);
            },
          },
          { type: 'separator' },
          {
            label: 'Toggle Developer Tools',
            accelerator: process.platform === 'darwin' ? 'Alt+Command+I' : 'Ctrl+Shift+I',
            click: () => {
              if (page && !page.isDestroyed()) page.toggleDevTools();
            },
          },
        ];

  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    {
      id: 'view',
      label: 'View',
      submenu: viewSubmenu,
    },
    ...(kind === 'actions'
      ? [
          {
            id: 'actions',
            label: 'Molecular Actions',
            submenu: buildActionsSubmenu(doc),
          },
        ]
      : []),
    {
      id: 'window',
      label: 'Window',
      submenu: [
        {
          id: 'back-to-main',
          label: 'Back to Main Window',
          enabled: !!doc.source?.focus && !doc.source.isDestroyed(),
          click: focusSource,
        },
        { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => doc.close() },
        { type: 'separator' },
        { role: 'minimize' },
        ...(process.platform === 'darwin' ? [{ role: 'front' }] : []),
      ],
    },
  ];
  return template;
}

module.exports = buildWorkspacePanelMenuTemplate;
