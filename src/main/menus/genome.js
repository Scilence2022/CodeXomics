'use strict';

const { app, dialog } = require('electron');
const { rememberApprovedDialogPaths } = require('../security-utils');

const actionTopics = require('../../renderer/modules/ActionReference');

function buildActionReferenceMenu(deps) {
  const submenu = [];
  let group;
  for (const topic of actionTopics) {
    if (group && group !== topic.group) submenu.push({ type: 'separator' });
    group = topic.group;
    submenu.push({
      label: topic.title + '…',
      click: () => deps.sendToCurrentMainWindow('open-action-reference', topic.id),
    });
  }
  return submenu;
}

function buildGenomeMenuTemplate(customItems, deps, commands) {
  const {
    buildRecentProjectsSubmenu,
    toggleCurrentGenomeDevTools,
    closeFocusedGenomeTabOrWindow,
    showAbout,
    runProjectMenuAction,
    openGenomeFileFromMenu,
    saveExistingFileCopyFromMenu,
    executeCurrentGenomeEditCommand,
    executeFocusedWorkspaceChatEditCommand,
    executeGenomeViewCommand,
  } = commands;
  const template = [
    // Add the CodeXomics brand menu item (macOS only)
    ...(process.platform === 'darwin'
      ? [
          {
            label: 'CodeXomics',
            submenu: [
              {
                label: 'About CodeXomics',
                click: () => {
                  showAbout();
                },
              },
              { type: 'separator' },
              {
                label: 'Settings…',
                accelerator: 'Cmd+,',
                click: () => {
                  deps.sendToCurrentMainWindow('open-settings');
                },
              },
              { type: 'separator' },
              {
                label: 'Hide CodeXomics',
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
                label: 'Quit CodeXomics',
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
      id: 'project',
      label: 'Project',
      submenu: [
        {
          id: 'new-project',
          label: 'New Project',
          accelerator: 'CmdOrCtrl+N',
          click: () => runProjectMenuAction('createNewProject'),
        },
        {
          label: 'Open File',
          accelerator: 'CmdOrCtrl+O',
          click: () => openGenomeFileFromMenu(),
        },
        { type: 'separator' },
        {
          label: 'Project Manager',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => {
            deps.createProjectManagerWindow();
          },
        },
        { type: 'separator' },
        {
          id: 'open-project',
          label: 'Open Project',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: async () => {
            try {
              const result = await dialog.showOpenDialog({
                properties: ['openFile'],
                filters: [
                  { name: 'CodeXomics Project Files', extensions: ['GAI', 'xml', 'genomeproj', 'json'] },
                  { name: 'All Files', extensions: ['*'] },
                ],
                title: 'Open Project',
              });
              rememberApprovedDialogPaths(result);
              if (!result.canceled && result.filePaths.length) {
                await runProjectMenuAction('loadProjectFromFile', result.filePaths[0]);
              }
            } catch (error) {
              await dialog.showMessageBox({ type: 'error', title: 'Open Project', message: error.message });
            }
          },
        },
        {
          id: 'save-project',
          label: 'Save Project',
          accelerator: 'CmdOrCtrl+S',
          click: () => runProjectMenuAction('saveCurrentProject'),
        },
        {
          id: 'save-project-as',
          label: 'Save Project As...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => runProjectMenuAction('saveProjectAs'),
        },
        { type: 'separator' },
        {
          label: 'Recent Projects',
          id: 'recent-projects',
          submenu: buildRecentProjectsSubmenu(),
        },
        ...(process.platform !== 'darwin'
          ? [
              { type: 'separator' },
              {
                id: 'exit',
                label: 'Exit',
                accelerator: 'Ctrl+Q',
                click: () => {
                  app.quit();
                },
              },
            ]
          : []),
      ],
    },
    {
      id: 'file',
      label: 'File',
      submenu: [
        {
          label: 'New Window',
          click: () => {
            deps.createWindow();
          },
        },
        {
          label: 'Open (New Window)',
          click: () => openGenomeFileFromMenu(true),
        },
        { type: 'separator' },
        {
          id: 'load-file',
          label: 'Load File',
          submenu: [
            {
              label: 'Genome File...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-genome');
              },
            },
            {
              label: 'Plasmid File...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-plasmid');
              },
            },
            {
              label: 'Annotation (Merge)...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-annotation-merge');
              },
            },
            {
              label: 'Annotation (New Track)...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-annotation-new');
              },
            },
            {
              label: 'Variant File...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-variant');
              },
            },
            {
              label: 'Reads File...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-reads');
              },
            },
            {
              label: 'WIG/BigWig/BedGraph Tracks...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-wig');
              },
            },
            {
              label: 'Operon File...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-operon');
              },
            },
            {
              label: 'Blast Results...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-blast');
              },
            },
            { type: 'separator' },
            {
              label: 'Any Supported File...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-load-any');
              },
            },
          ],
        },
        {
          label: 'Save As',
          submenu: [
            {
              label: 'Existing File Copy…',
              click: () => saveExistingFileCopyFromMenu(),
            },
          ],
        },
        {
          id: 'export-as',
          label: 'Export As',
          submenu: [
            {
              label: 'FASTA Sequence...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-fasta');
              },
            },
            {
              label: 'GenBank Format...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-genbank');
              },
            },
            { type: 'separator' },
            {
              label: 'Current Plasmid (GenBank)...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-plasmid-genbank');
              },
            },
            {
              label: 'Plasmid Map (SVG)...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-plasmid-svg');
              },
            },
            {
              label: 'Plasmid Map (PNG)...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-plasmid-png');
              },
            },
            { type: 'separator' },
            {
              label: 'CDS FASTA...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-cds');
              },
            },
            {
              label: 'Protein FASTA...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-protein');
              },
            },
            { type: 'separator' },
            {
              label: 'GFF Annotations...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-gff');
              },
            },
            {
              label: 'BED Format...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-bed');
              },
            },
            { type: 'separator' },
            {
              label: 'Current View (FASTA)...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-current-view');
              },
            },
            {
              label: 'Full Application Snapshot...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-capture-full-screenshot');
              },
            },
            {
              label: 'Current View Snapshot...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-capture-current-view-snapshot');
              },
            },
            { type: 'separator' },
            {
              label: 'Configure Export...',
              click: () => {
                deps.sendToCurrentMainWindow('menu-export-configure');
              },
            },
          ],
        },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      submenu: [
        {
          label: 'Search Sequence',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            deps.sendToCurrentMainWindow('show-search');
          },
        },
        {
          label: 'Go to Position',
          accelerator: 'CmdOrCtrl+G',
          click: () => {
            deps.sendToCurrentMainWindow('show-goto');
          },
        },
        { type: 'separator' },
        {
          label: 'Configure Search',
          click: () => {
            deps.sendToCurrentMainWindow('configure-search');
          },
        },
        { type: 'separator' },
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand('copy')) {
              deps.sendToCurrentMainWindow('menu-copy');
            }
          },
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => {
            if (!executeCurrentGenomeEditCommand('paste')) {
              deps.sendToCurrentMainWindow('menu-paste');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand('selectAll')) {
              deps.sendToCurrentMainWindow('menu-select-all');
            }
          },
        },
      ],
    },
    {
      id: 'view',
      label: 'View',
      submenu: [
        {
          id: 'command-palette',
          label: 'Command Palette…',
          accelerator: 'CmdOrCtrl+K',
          click: () => {
            deps.sendToCurrentMainWindow('toggle-command-palette');
          },
        },
        { type: 'separator' },
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => executeGenomeViewCommand('reload') },
        {
          label: 'Force Reload',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => executeGenomeViewCommand('forceReload'),
        },
        {
          id: 'actions-diagnostics',
          label: 'Actions Diagnostics…',
          click: () => deps.sendToCurrentMainWindow('open-action-reference', 'diagnostics'),
        },
        {
          label: 'Toggle Developer Tools',
          accelerator: process.platform === 'darwin' ? 'Alt+Command+I' : 'Ctrl+Shift+I',
          click: toggleCurrentGenomeDevTools,
        },
        { type: 'separator' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => executeGenomeViewCommand('resetZoom') },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => executeGenomeViewCommand('zoomIn') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => executeGenomeViewCommand('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        {
          label: 'Show File Information',
          accelerator: 'CmdOrCtrl+1',
          click: () => {
            deps.sendToCurrentMainWindow('show-panel', 'fileInfoSection');
          },
        },
        {
          label: 'Show Statistics',
          accelerator: 'CmdOrCtrl+3',
          click: () => {
            deps.sendToCurrentMainWindow('show-panel', 'statisticsSection');
          },
        },
        {
          label: 'Show All Panels',
          accelerator: 'CmdOrCtrl+Shift+A',
          click: () => {
            deps.sendToCurrentMainWindow('show-all-panels');
          },
        },
        { type: 'separator' },
        {
          label: 'Show Tracks Panel',
          accelerator: 'CmdOrCtrl+4',
          click: () => {
            deps.sendToCurrentMainWindow('show-panel', 'tracksSection');
          },
        },
        {
          label: 'Show Features Panel',
          accelerator: 'CmdOrCtrl+5',
          click: () => {
            deps.sendToCurrentMainWindow('show-panel', 'featuresSection');
          },
        },
        {
          label: 'Toggle Plasmid Map',
          accelerator: 'CmdOrCtrl+6',
          click: () => {
            deps.sendToCurrentMainWindow('toggle-plasmid-view');
          },
        },
        {
          label: 'Show Plasmid Analysis Panel',
          accelerator: 'CmdOrCtrl+7',
          click: () => {
            deps.sendToCurrentMainWindow('show-plasmid-analysis');
          },
        },
        { type: 'separator' },
        {
          id: 'resource-manager',
          label: 'Resource Manager',
          accelerator: 'CmdOrCtrl+Alt+U',
          click: () => {
            deps.sendToCurrentMainWindow('open-resource-manager');
          },
        },
      ],
    },
    {
      id: 'sequence-editing',
      label: 'Sequence Editing',
      submenu: [
        {
          label: 'Copy Sequence',
          click: () => {
            deps.sendToCurrentMainWindow('action-copy-sequence');
          },
        },
        {
          label: 'Copy Reverse-Complement Sequence',
          accelerator: 'CmdOrCtrl+Shift+C',
          click: () => {
            deps.sendToCurrentMainWindow('action-copy-reverse-complement-sequence');
          },
        },
        {
          label: 'Cut Sequence',
          accelerator: 'CmdOrCtrl+Shift+X',
          click: () => {
            deps.sendToCurrentMainWindow('action-cut-sequence');
          },
        },
        {
          label: 'Paste Sequence',
          click: () => {
            deps.sendToCurrentMainWindow('action-paste-sequence');
          },
        },
        {
          label: 'Paste Reverse Complement',
          accelerator: 'CmdOrCtrl+Shift+V',
          click: () => {
            deps.sendToCurrentMainWindow('action-paste-sequence-reverse');
          },
        },
        {
          label: 'Delete Sequence',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => {
            deps.sendToCurrentMainWindow('action-delete-sequence');
          },
        },
        {
          label: 'Insert Sequence',
          accelerator: 'CmdOrCtrl+Alt+Shift+I',
          click: () => {
            deps.sendToCurrentMainWindow('action-insert-sequence');
          },
        },
        {
          label: 'Insert Reverse Complement',
          click: () => {
            deps.sendToCurrentMainWindow('action-insert-sequence-reverse');
          },
        },
        { type: 'separator' },
        {
          label: 'Show Edit Queue',
          accelerator: 'CmdOrCtrl+Shift+L',
          click: () => {
            deps.sendToCurrentMainWindow('show-action-list');
          },
        },
        {
          label: 'Run Edit Queue',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => {
            deps.sendToCurrentMainWindow('execute-all-actions');
          },
        },
        { type: 'separator' },
        {
          label: 'Create Checkpoint',
          accelerator: 'CmdOrCtrl+Alt+K',
          click: () => {
            deps.sendToCurrentMainWindow('create-checkpoint');
          },
        },
        {
          label: 'Manage Session Checkpoints',
          accelerator: 'CmdOrCtrl+Alt+R',
          click: () => {
            deps.sendToCurrentMainWindow('rollback-checkpoint');
          },
        },
      ],
    },
    { id: 'actions', label: 'Molecular Actions', submenu: buildActionReferenceMenu(deps) },
    {
      id: 'tools',
      label: 'Tools',
      submenu: [
        {
          label: 'Circular Genome Plotter',
          accelerator: 'CmdOrCtrl+Alt+C',
          click: () => {
            deps.createCircosWindow();
          },
        },

        { type: 'separator' },
        {
          label: 'Restriction Enzymes',
          click: () => {
            deps.sendToCurrentMainWindow('open-enzyme-browser');
          },
        },
        {
          label: 'DNA Markers / Ladders',
          click: () => {
            deps.sendToCurrentMainWindow('open-dna-marker-browser');
          },
        },
        {
          label: 'Gel Electrophoresis',
          click: () => {
            deps.sendToCurrentMainWindow('open-gel-electrophoresis');
          },
        },
        {
          label: 'Protocol Manager',
          click: () => {
            deps.createProtocolManagerWindow?.();
          },
        },
        {
          label: 'Import Protocol PDF…',
          click: () => {
            deps.createProtocolManagerWindow?.({ action: 'import-pdf' });
          },
        },
        {
          label: 'Skills Manager',
          click: () => {
            deps.createSkillsManagerWindow?.();
          },
        },

        { type: 'separator' },
        {
          label: 'Deep Gene Research',
          accelerator: 'CmdOrCtrl+Shift+W',
          click: async () => {
            await deps.createDeepGeneResearchWindow();
          },
        },
        {
          label: 'Evo 2 DNA Generation',
          accelerator: 'CmdOrCtrl+Alt+E',
          click: () => {
            deps.sendToCurrentMainWindow('open-evo2');
          },
        },

        {
          label: 'CHOPCHOP CRISPR Toolbox',
          accelerator: 'CmdOrCtrl+Alt+H',
          click: async () => {
            await deps.createChopchopWindow();
          },
        },
        {
          label: 'ProGenFixer',
          accelerator: 'CmdOrCtrl+Alt+F',
          click: async () => {
            await deps.createProGenFixerWindow();
          },
        },
        {
          label: 'Download BLAST+ Tools',
          accelerator: 'CmdOrCtrl+Alt+B',
          click: () => {
            deps.createBlastDownloaderWindow();
          },
        },
        {
          label: 'Configure BLAST Tools',
          click: () => {
            deps.createBlastConfigWindow();
          },
        },
        // Add custom external tools dynamically
        ...customItems,
        { type: 'separator' },
        {
          label: 'Configure External Tools',
          accelerator: 'CmdOrCtrl+Alt+T',
          click: () => {
            deps.sendToCurrentMainWindow('configure-external-tools');
          },
        },
        { type: 'separator' },
        {
          label: 'Command Line…',
          accelerator: 'CmdOrCtrl+Alt+Shift+C',
          click: () => {
            deps.openCliConsoleWindow?.();
          },
        },
        {
          label: 'CodeXomics MCP Server Manager',
          accelerator: 'CmdOrCtrl+Alt+Shift+M',
          click: () => {
            deps.createMCPServerManagerWindow();
          },
        },
        { type: 'separator' },
        {
          label: 'External MCP Servers',
          click: () => {
            deps.sendToCurrentMainWindow('mcp-settings');
          },
        },
        { type: 'separator' },
        {
          label: 'Debug Tools',
          submenu: [
            {
              label: 'Performance Monitor',
              click: () => deps.sendToCurrentMainWindow('open-performance-monitor'),
            },
            {
              label: 'Console Logger',
              click: () => deps.sendToCurrentMainWindow('open-console-logger'),
            },
          ],
        },
      ],
    },
    {
      id: 'options',
      label: 'Options',
      submenu: [
        {
          label: 'Settings…',
          // macOS binds Cmd+, in the application menu
          ...(process.platform !== 'darwin' ? { accelerator: 'Ctrl+,' } : {}),
          click: () => {
            deps.sendToCurrentMainWindow('open-settings');
          },
        },
        { type: 'separator' },
        {
          label: 'Model Providers…',
          click: () => deps.sendToCurrentMainWindow('open-settings', 'ai.providers'),
        },
        {
          label: 'ChatBox…',
          click: () => deps.sendToCurrentMainWindow('open-settings', 'ai.chatbox'),
        },
        {
          label: 'Agents…',
          click: () => deps.sendToCurrentMainWindow('open-settings', 'ai.agents'),
        },
        {
          label: 'Skills…',
          click: () => deps.sendToCurrentMainWindow('open-settings', 'ai.skills'),
        },
        {
          label: 'MCP Servers…',
          click: () => deps.sendToCurrentMainWindow('open-settings', 'ai.mcp'),
        },
      ],
    },
    {
      label: 'Plugins',
      submenu: [
        {
          label: 'Plugin Management',
          accelerator: 'CmdOrCtrl+Alt+Shift+P',
          click: () => {
            deps.sendToCurrentMainWindow('show-plugin-management');
          },
        },
        {
          label: 'Plugin Marketplace',
          click: () => {
            deps.sendToCurrentMainWindow('show-plugin-marketplace');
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
          id: 'close-tab',
          label: 'Close Window Tab',
          accelerator: 'CmdOrCtrl+W',
          click: closeFocusedGenomeTabOrWindow,
        },
        { type: 'separator' },
        {
          label: 'Window Layout',
          submenu: [
            {
              label: 'Optimal Layout (Main 75% + Project Manager 25%)',
              accelerator: 'CmdOrCtrl+Alt+L',
              click: () => {
                deps.arrangeWindowsOptimal();
              },
            },
            {
              label: 'Side by Side (50% + 50%)',
              accelerator: 'CmdOrCtrl+Alt+S',
              click: () => {
                deps.arrangeWindowsSideBySide();
              },
            },
            {
              label: 'Main Window Focus',
              accelerator: 'CmdOrCtrl+Alt+M',
              click: () => {
                deps.arrangeMainWindowFocus();
              },
            },
            {
              label: 'Project Manager Focus',
              accelerator: 'CmdOrCtrl+Alt+P',
              click: () => {
                deps.arrangeProjectManagerFocus();
              },
            },
            { type: 'separator' },
            {
              label: 'Stack Vertically',
              click: () => {
                deps.arrangeWindowsVertical();
              },
            },
            {
              label: 'Cascade Windows',
              click: () => {
                deps.arrangeWindowsCascade();
              },
            },
            { type: 'separator' },
            {
              label: 'Reset to Default Positions',
              click: () => {
                deps.resetWindowPositions();
              },
            },
          ],
        },
        ...(process.platform === 'darwin'
          ? [
              { type: 'separator' },
              {
                label: 'Bring All to Front',
                role: 'front',
              },
            ]
          : []),
      ],
    },
    {
      id: 'help',
      label: 'Help',
      submenu: [
        ...(process.platform !== 'darwin'
          ? [
              {
                label: `About ${deps.APP_NAME}`,
                click: () => {
                  showAbout();
                },
              },
              { type: 'separator' },
            ]
          : []),
        {
          label: 'User Guide',
          accelerator: 'F1',
          click: () => {
            require('electron').shell.openExternal(
              'https://scilence2022.github.io/CodeXomics/user-guides/GETTING_STARTED/'
            );
          },
        },
        {
          label: 'Documentation',
          click: () => {
            require('electron').shell.openExternal('https://scilence2022.github.io/CodeXomics/');
          },
        },
        {
          label: 'Report Issue',
          click: () => {
            require('electron').shell.openExternal('https://github.com/Scilence2022/CodeXomics/issues');
          },
        },
        { type: 'separator' },
        {
          label: 'Check for Updates…',
          click: () => {
            require('../updater').checkForUpdates();
          },
        },
      ],
    },
  ];
  return template;
}

module.exports = buildGenomeMenuTemplate;
