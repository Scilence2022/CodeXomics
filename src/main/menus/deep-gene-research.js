'use strict';

const { app } = require('electron');

function buildDeepGeneResearchMenuTemplate(deepGeneResearchWindow, deps, executeFocusedWorkspaceChatEditCommand) {
  // The remote site has no preload or IPC listener. Drive its WebContents directly.
  if (deepGeneResearchWindow.kind === 'research') {
    const page = deepGeneResearchWindow.webContents;
    const zoom = delta => page.setZoomLevel(Math.max(-5, Math.min(5, page.getZoomLevel() + delta)));
    return [
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      {
        label: 'Deep Gene Research',
        submenu: [
          { label: 'Refresh Page', accelerator: 'CmdOrCtrl+R', click: () => page.reload() },
          { label: 'Back to Main Window', click: () => {
            const source = deepGeneResearchWindow.source;
            if (!source.isDestroyed()) source.focus();
          } },
          { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => deepGeneResearchWindow.close() },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => zoom(1) },
          { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-1) },
          { label: 'Reset Zoom', accelerator: 'CmdOrCtrl+0', click: () => page.setZoomLevel(0) },
        ],
      },
    ];
  }
  const template = [
    // macOS app menu
    ...(process.platform === 'darwin'
      ? [
          {
            label: 'CodeXomics',
            submenu: [
              {
                label: 'About Deep Gene Research',
                click: () => {
                  deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'about');
                },
              },
              { type: 'separator' },
              {
                label: 'Preferences',
                accelerator: 'Cmd+,',
                click: () => {
                  deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'preferences');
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
      label: 'File',
      submenu: [
        {
          label: 'New Analysis',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'new-analysis');
          },
        },
        {
          label: 'Open',
          accelerator: 'CmdOrCtrl+O',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'open');
          },
        },
        { type: 'separator' },
        {
          label: 'Save Results',
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'save-results');
          },
        },
        {
          label: 'Export Data',
          accelerator: 'CmdOrCtrl+E',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'export-data');
          },
        },
        { type: 'separator' },
        ...(process.platform !== 'darwin'
          ? [
              {
                label: 'Exit',
                accelerator: 'Ctrl+Q',
                click: () => {
                  app.quit();
                },
              },
            ]
          : [
              {
                label: 'Close Window',
                accelerator: 'Cmd+W',
                click: () => {
                  deepGeneResearchWindow.close();
                },
              },
            ]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('copy')) {
              deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'copy');
            }
          },
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('paste')) {
              deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'paste');
            }
          },
        },
        {
          label: 'Cut',
          accelerator: 'CmdOrCtrl+X',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('cut')) {
              deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'cut');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('selectAll')) {
              deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'select-all');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Find',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'find');
          },
        },
        {
          label: 'Find Next',
          accelerator: 'F3',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'find-next');
          },
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'reload');
          },
        },
        {
          label: 'Force Reload',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'force-reload');
          },
        },
        {
          label: 'Toggle Developer Tools',
          accelerator: 'F12',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'toggle-dev-tools');
          },
        },
        { type: 'separator' },
        {
          label: 'Reset Zoom',
          accelerator: 'CmdOrCtrl+0',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'reset-zoom');
          },
        },
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+Plus',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'zoom-in');
          },
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'zoom-out');
          },
        },
        { type: 'separator' },
        {
          label: 'Toggle Fullscreen',
          accelerator: 'F11',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'toggle-fullscreen');
          },
        },
      ],
    },
    {
      label: 'Tools',
      submenu: [
        {
          label: 'Back to Main Window',
          accelerator: 'CmdOrCtrl+Shift+M',
          click: () => {
            const targetWindow =
              (typeof deps.getCurrentMainWindow === 'function' && deps.getCurrentMainWindow()) || deps.mainWindow;
            if (targetWindow && !targetWindow.isDestroyed()) {
              targetWindow.focus();
              targetWindow.show();
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Refresh Page',
          accelerator: 'F5',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'reload');
          },
        },
      ],
    },
    {
      label: 'Help',
      submenu: [
        ...(process.platform !== 'darwin'
          ? [
              {
                label: 'About Deep Gene Research',
                click: () => {
                  deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'about');
                },
              },
              { type: 'separator' },
            ]
          : []),
        {
          label: 'User Guide',
          accelerator: 'F1',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'user-guide');
          },
        },
        {
          label: 'Tool Documentation',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'documentation');
          },
        },
        {
          label: 'Online Resources',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'online-resources');
          },
        },
        { type: 'separator' },
        {
          label: 'Report Issue',
          click: () => {
            require('electron').shell.openExternal('https://github.com/Scilence2022/CodeXomics/issues');
          },
        },
        {
          label: 'Contact Support',
          click: () => {
            deepGeneResearchWindow.webContents.send('deep-gene-research-menu-action', 'contact-support');
          },
        },
      ],
    },
  ];
  return template;
}

module.exports = buildDeepGeneResearchMenuTemplate;
