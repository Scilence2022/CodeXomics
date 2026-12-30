'use strict';

const { app, dialog } = require('electron');
const { rememberApprovedDialogPaths } = require('../security-utils');

function buildToolWindowMenuTemplate(toolWindow, toolName, deps, executeFocusedWorkspaceChatEditCommand) {
  const template = [
    // Add the CodeXomics brand menu item (macOS only)
    ...(process.platform === 'darwin'
      ? [
          {
            id: 'app',
            label: 'CodeXomics',
            submenu: [
              {
                id: 'about-tool',
                label: `About ${toolName}`,
                click: () => {
                  toolWindow.webContents.send('tool-menu-action', 'about', toolName);
                },
              },
              { type: 'separator' },
              {
                id: 'preferences',
                label: 'Preferences',
                accelerator: 'Cmd+,',
                click: () => {
                  toolWindow.webContents.send('tool-menu-action', 'preferences');
                },
              },
              { type: 'separator' },
              {
                label: `Hide ${deps.APP_NAME}`,
                accelerator: 'Cmd+H',
                role: 'hide',
              },
              {
                label: 'Hide Others',
                accelerator: 'Cmd+Shift+H',
                role: 'hideothers',
              },
              {
                label: 'Show All',
                role: 'unhide',
              },
              { type: 'separator' },
              {
                label: `Quit ${deps.APP_NAME}`,
                accelerator: 'Cmd+Q',
                click: () => {
                  app.quit();
                },
              },
            ],
          },
        ]
      : []),
    {
      id: 'file',
      label: 'File',
      submenu: [
        {
          label: 'New Analysis',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'new-analysis');
          },
        },
        {
          label: 'Open Data File',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const result = await dialog.showOpenDialog(toolWindow.getNativeWindow?.() || toolWindow, {
              properties: ['openFile'],
              filters: [
                { name: 'Text Files', extensions: ['txt', 'tsv', 'csv'] },
                { name: 'Excel Files', extensions: ['xlsx', 'xls'] },
                { name: 'JSON Files', extensions: ['json'] },
                { name: 'XML Files', extensions: ['xml'] },
                { name: 'All Files', extensions: ['*'] },
              ],
            });
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              toolWindow.webContents.send('tool-menu-action', 'open-file', result.filePaths[0]);
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Save Results',
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'save-results');
          },
        },
        {
          label: 'Export Data',
          accelerator: 'CmdOrCtrl+E',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'export-data');
          },
        },
        { type: 'separator' },
        ...(process.platform !== 'darwin'
          ? [
              {
                id: 'exit',
                label: 'Exit',
                accelerator: 'Ctrl+Q',
                click: () => {
                  app.quit();
                },
              },
            ]
          : [
              {
                id: 'close-tab',
                label: 'Close Window',
                accelerator: 'Cmd+W',
                click: () => {
                  toolWindow.close();
                },
              },
            ]),
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      submenu: [
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('copy')) {
              toolWindow.webContents.send('tool-menu-action', 'copy');
            }
          },
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('paste')) {
              toolWindow.webContents.send('tool-menu-action', 'paste');
            }
          },
        },
        {
          label: 'Cut',
          accelerator: 'CmdOrCtrl+X',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('cut')) {
              toolWindow.webContents.send('tool-menu-action', 'cut');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('selectAll')) {
              toolWindow.webContents.send('tool-menu-action', 'select-all');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Find',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'find');
          },
        },
        {
          label: 'Find Next',
          accelerator: 'F3',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'find-next');
          },
        },
      ],
    },
    {
      id: 'view',
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        ...(process.platform === 'darwin' ? [{ role: 'togglefullscreen' }] : [{ role: 'togglefullscreen' }]),
        { type: 'separator' },
        {
          label: 'Refresh Data',
          accelerator: 'F5',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'refresh-data');
          },
        },
        {
          label: 'Clear Results',
          accelerator: 'CmdOrCtrl+Shift+C',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'clear-results');
          },
        },
      ],
    },
    {
      id: 'analysis',
      label: 'Analysis',
      submenu: [
        {
          label: 'Run Analysis',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'run-analysis');
          },
        },
        {
          label: 'Stop Analysis',
          accelerator: 'Escape',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'stop-analysis');
          },
        },
        { type: 'separator' },
        {
          label: 'Load Sample Data',
          accelerator: 'CmdOrCtrl+L',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'load-sample');
          },
        },
        {
          label: 'Reset Parameters',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'reset-parameters');
          },
        },
      ],
    },
    {
      id: 'options',
      label: 'Options',
      submenu: [
        ...(process.platform !== 'darwin'
          ? [
              {
                id: 'preferences',
                label: 'Preferences',
                accelerator: 'Ctrl+,',
                click: () => {
                  toolWindow.webContents.send('tool-menu-action', 'preferences');
                },
              },
              { type: 'separator' },
            ]
          : []),
        {
          label: 'Analysis Settings',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'analysis-settings');
          },
        },
        {
          label: 'Output Format',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'output-format');
          },
        },
        { type: 'separator' },
        {
          label: 'Advanced Options',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'advanced-options');
          },
        },
      ],
    },
    {
      id: 'window',
      label: 'Window',
      submenu: [
        {
          label: 'Minimize',
          accelerator: 'CmdOrCtrl+M',
          role: 'minimize',
        },
        {
          label: 'Close',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            toolWindow.close();
          },
        },
        { type: 'separator' },
        {
          id: 'back-to-main',
          label: 'Return to Main Window',
          accelerator: 'CmdOrCtrl+Shift+M',
          click: () => {
            const targetWindow =
              (typeof deps.getCurrentMainWindow === 'function' && deps.getCurrentMainWindow()) || deps.mainWindow;
            if (targetWindow) {
              targetWindow.focus();
            }
          },
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      submenu: [
        ...(process.platform !== 'darwin'
          ? [
              {
                id: 'about-tool',
                label: `About ${toolName}`,
                click: () => {
                  toolWindow.webContents.send('tool-menu-action', 'about', toolName);
                },
              },
              { type: 'separator' },
            ]
          : []),
        {
          id: 'user-guide',
          label: 'User Guide',
          accelerator: 'F1',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'user-guide');
          },
        },
        {
          label: 'Tool Documentation',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'documentation');
          },
        },
        {
          label: 'Online Resources',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'online-resources');
          },
        },
        { type: 'separator' },
        {
          id: 'report-issue',
          label: 'Report Issue',
          click: () => {
            require('electron').shell.openExternal('https://github.com/Scilence2022/CodeXomics/issues');
          },
        },
        {
          label: 'Contact Support',
          click: () => {
            toolWindow.webContents.send('tool-menu-action', 'contact-support');
          },
        },
      ],
    },
  ];
  return template;
}

module.exports = buildToolWindowMenuTemplate;
