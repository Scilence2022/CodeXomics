'use strict';

function buildCircosPlotterMenuTemplate(circosWindow) {
  const action = (label, command, accelerator) => ({
    label,
    accelerator,
    click: () => circosWindow.webContents.send('circos-menu-action', command),
  });
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      id: 'file',
      label: 'File',
      submenu: [
        action('Clear Plot', 'clear-plot', 'CmdOrCtrl+N'),
        action('Open Circular Genome Data…', 'open-data', 'CmdOrCtrl+O'),
        action('Load Current Genome', 'load-current'),
        { type: 'separator' },
        action('Save Plot Data (JSON)…', 'export-data', 'CmdOrCtrl+S'),
        action('Export SVG…', 'export-svg'),
        action('Export PNG…', 'export-png'),
        { type: 'separator' },
        { id: 'close-tab', label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => circosWindow.close() },
      ],
    },
    { role: 'editMenu' },
    {
      id: 'view',
      label: 'View',
      submenu: [
        action('Zoom In', 'zoom-in', 'CmdOrCtrl+Plus'),
        action('Zoom Out', 'zoom-out', 'CmdOrCtrl+-'),
        action('Fit to Window', 'fit-to-window', 'CmdOrCtrl+0'),
        action('Toggle Parameters Panel', 'toggle-parameters-panel', 'CmdOrCtrl+Shift+P'),
        { type: 'separator' },
        action('Toggle Genes', 'toggle-genes', 'CmdOrCtrl+G'),
        action('Toggle GC Content', 'toggle-gc-content', 'CmdOrCtrl+1'),
        action('Toggle GC Skew', 'toggle-gc-skew', 'CmdOrCtrl+2'),
        action('Toggle WIG Track', 'toggle-wig-data', 'CmdOrCtrl+3'),
        action('Refresh', 'refresh', 'F5'),
      ],
    },
    { id: 'help', label: 'Help', submenu: [action('Circular Genome Plotter Help', 'help')] },
  ];
  return template;
}

module.exports = buildCircosPlotterMenuTemplate;
