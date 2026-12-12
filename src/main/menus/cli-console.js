'use strict';

function buildCliConsoleMenuTemplate(consoleWindow) {
  const send = action => {
    if (!consoleWindow.isDestroyed()) consoleWindow.webContents.send('cli-console:menu', action);
  };
  const template = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: 'CodeXomics',
            submenu: [
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { type: 'separator' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => send('select-all') },
        { label: 'Copy Last Command', accelerator: 'CmdOrCtrl+Shift+C', click: () => send('copy-last-command') },
        { label: 'Copy Last Output', accelerator: 'CmdOrCtrl+Alt+C', click: () => send('copy-last-output') },
        { type: 'separator' },
        { label: 'Clear', accelerator: 'CmdOrCtrl+K', click: () => send('clear') },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'close' }],
    },
  ];
  return template;
}

module.exports = buildCliConsoleMenuTemplate;
