'use strict';

const { app } = require('electron');

function buildMCPServerManagerMenuTemplate(mcpWindow, deps, executeFocusedWorkspaceChatEditCommand) {
  const template = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: 'CodeXomics',
            submenu: [
              {
                label: 'About MCP Server Manager',
                click: () => {
                  mcpWindow.webContents.send('mcp-server-manager-menu-action', 'about');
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
          label: 'Close Window',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            mcpWindow.close();
          },
        },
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
              mcpWindow.webContents.send('mcp-server-manager-menu-action', 'copy');
            }
          },
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('paste')) {
              mcpWindow.webContents.send('mcp-server-manager-menu-action', 'paste');
            }
          },
        },
        {
          label: 'Cut',
          accelerator: 'CmdOrCtrl+X',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('cut')) {
              mcpWindow.webContents.send('mcp-server-manager-menu-action', 'cut');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('selectAll')) {
              mcpWindow.webContents.send('mcp-server-manager-menu-action', 'select-all');
            }
          },
        },
      ],
    },
    {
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
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About MCP Server Manager',
          click: () => {
            mcpWindow.webContents.send('mcp-server-manager-menu-action', 'about');
          },
        },
      ],
    },
  ];
  return template;
}

module.exports = buildMCPServerManagerMenuTemplate;
