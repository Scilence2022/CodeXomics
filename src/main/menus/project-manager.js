'use strict';

const { app, dialog } = require('electron');
const { rememberApprovedDialogPaths } = require('../security-utils');

function buildProjectManagerMenuTemplate(
  projectManagerWindow,
  deps,
  buildRecentProjectsSubmenu,
  executeFocusedWorkspaceChatEditCommand
) {
  const template = [
    // File Menu
    {
      label: 'File',
      submenu: [
        {
          label: 'New Project',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            projectManagerWindow.webContents.send('menu-new-project');
          },
        },
        {
          label: 'Open Project...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const result = await dialog.showOpenDialog(projectManagerWindow.getNativeWindow?.() || projectManagerWindow, {
              properties: ['openFile'],
              filters: [
                { name: 'CodeXomics Project Files', extensions: ['GAI', 'prj.GAI'] },
                { name: 'XML Files', extensions: ['xml'] },
                { name: 'Project Files', extensions: ['genomeproj', 'json'] },
                { name: 'All Files', extensions: ['*'] },
              ],
              title: 'Open Project',
            });
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              projectManagerWindow.webContents.send('menu-open-project', result.filePaths[0]);
            }
          },
        },
        {
          id: 'recent-projects',
          label: 'Open Recent',
          submenu: buildRecentProjectsSubmenu(),
        },
        { type: 'separator' },
        {
          label: 'Save Project',
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            projectManagerWindow.webContents.send('menu-save-project');
          },
        },
        {
          label: 'Save Project As...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => {
            projectManagerWindow.webContents.send('menu-save-project-as');
          },
        },
        {
          label: 'Export Project',
          submenu: [
            {
              label: 'Export as XML',
              click: () => {
                projectManagerWindow.webContents.send('menu-export-xml');
              },
            },
            {
              label: 'Export as JSON',
              click: () => {
                projectManagerWindow.webContents.send('menu-export-json');
              },
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Import Files...',
          accelerator: 'CmdOrCtrl+I',
          click: async () => {
            const result = await dialog.showOpenDialog(projectManagerWindow.getNativeWindow?.() || projectManagerWindow, {
              properties: ['openFile', 'multiSelections'],
              filters: [
                {
                  name: 'Genome Files',
                  extensions: [
                    'fasta',
                    'fa',
                    'fas',
                    'gff',
                    'gff3',
                    'gtf',
                    'vcf',
                    'bam',
                    'sam',
                    'wig',
                    'bw',
                    'bigwig',
                    'bedgraph',
                    'bdg',
                    'bed',
                    'gb',
                    'gbk',
                    'gbff',
                  ],
                },
                { name: 'All Files', extensions: ['*'] },
              ],
              title: 'Import Files to Project',
            });
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              projectManagerWindow.webContents.send('menu-import-files', result.filePaths);
            }
          },
        },
        {
          label: 'Import Project...',
          click: async () => {
            const result = await dialog.showOpenDialog(projectManagerWindow.getNativeWindow?.() || projectManagerWindow, {
              properties: ['openFile'],
              filters: [
                { name: 'Project Files', extensions: ['prj.GAI', 'xml', 'json', 'genomeproj'] },
                { name: 'All Files', extensions: ['*'] },
              ],
              title: 'Import Project',
            });
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              projectManagerWindow.webContents.send('menu-import-project', result.filePaths[0]);
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Close Project',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            projectManagerWindow.webContents.send('menu-close-project');
          },
        },
        {
          label: 'Close Window',
          accelerator: process.platform === 'darwin' ? 'Cmd+Shift+W' : 'Ctrl+Shift+W',
          click: () => {
            projectManagerWindow.close();
          },
        },
      ],
    },

    // Search && Edit Menu
    {
      label: 'Search && Edit',
      submenu: [
        {
          label: 'Find Files...',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            projectManagerWindow.webContents.send('menu-find-files');
          },
        },
        {
          label: 'Find and Replace...',
          accelerator: 'CmdOrCtrl+H',
          click: () => {
            projectManagerWindow.webContents.send('menu-find-replace');
          },
        },
        { type: 'separator' },
        {
          label: 'Cut',
          accelerator: 'CmdOrCtrl+X',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('cut')) {
              projectManagerWindow.webContents.send('menu-cut');
            }
          },
        },
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('copy')) {
              projectManagerWindow.webContents.send('menu-copy');
            }
          },
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('paste')) {
              projectManagerWindow.webContents.send('menu-paste');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Select All Files',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('selectAll')) {
              projectManagerWindow.webContents.send('menu-select-all');
            }
          },
        },
        {
          label: 'Clear Selection',
          accelerator: 'Escape',
          click: () => {
            projectManagerWindow.webContents.send('menu-clear-selection');
          },
        },
      ],
    },

    // View Menu
    {
      label: 'View',
      submenu: [
        {
          label: 'Refresh',
          accelerator: 'F5',
          click: () => {
            projectManagerWindow.webContents.send('menu-refresh');
          },
        },
        { type: 'separator' },
        {
          label: 'View Mode',
          submenu: [
            {
              label: 'Grid View',
              type: 'radio',
              checked: true,
              click: () => {
                projectManagerWindow.webContents.send('menu-view-mode', 'grid');
              },
            },
            {
              label: 'List View',
              type: 'radio',
              click: () => {
                projectManagerWindow.webContents.send('menu-view-mode', 'list');
              },
            },
            {
              label: 'Details View',
              type: 'radio',
              click: () => {
                projectManagerWindow.webContents.send('menu-view-mode', 'details');
              },
            },
          ],
        },
        {
          label: 'Sort By',
          submenu: [
            {
              label: 'Name',
              type: 'radio',
              checked: true,
              click: () => {
                projectManagerWindow.webContents.send('menu-sort-by', 'name');
              },
            },
            {
              label: 'Date Modified',
              type: 'radio',
              click: () => {
                projectManagerWindow.webContents.send('menu-sort-by', 'modified');
              },
            },
            {
              label: 'Size',
              type: 'radio',
              click: () => {
                projectManagerWindow.webContents.send('menu-sort-by', 'size');
              },
            },
            {
              label: 'Type',
              type: 'radio',
              click: () => {
                projectManagerWindow.webContents.send('menu-sort-by', 'type');
              },
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Show Hidden Files',
          type: 'checkbox',
          click: menuItem => {
            projectManagerWindow.webContents.send('menu-toggle-hidden-files', menuItem.checked);
          },
        },
        {
          label: 'Show File Extensions',
          type: 'checkbox',
          checked: true,
          click: menuItem => {
            projectManagerWindow.webContents.send('menu-toggle-file-extensions', menuItem.checked);
          },
        },
        { type: 'separator' },
        {
          label: 'Toggle Sidebar',
          accelerator: 'F8',
          click: () => {
            projectManagerWindow.webContents.send('menu-toggle-sidebar');
          },
        },
        {
          label: 'Toggle Details Panel',
          accelerator: 'F9',
          click: () => {
            projectManagerWindow.webContents.send('menu-toggle-details-panel');
          },
        },
        {
          label: 'Toggle Full Screen',
          accelerator: process.platform === 'darwin' ? 'Ctrl+Cmd+F' : 'F11',
          click: () => {
            const isFullScreen = projectManagerWindow.isFullScreen();
            projectManagerWindow.setFullScreen(!isFullScreen);
          },
        },
        { type: 'separator' },
        {
          label: 'Developer Tools',
          accelerator: process.platform === 'darwin' ? 'Cmd+Alt+I' : 'Ctrl+Shift+I',
          click: () => {
            projectManagerWindow.webContents.toggleDevTools();
          },
        },
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            projectManagerWindow.webContents.reload();
          },
        },
        {
          label: 'Force Reload',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            projectManagerWindow.webContents.reloadIgnoringCache();
          },
        },
      ],
    },

    // Project Menu
    {
      label: 'Project',
      submenu: [
        {
          label: 'Project Properties',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => {
            projectManagerWindow.webContents.send('menu-project-properties');
          },
        },
        {
          label: 'Project Statistics',
          click: () => {
            projectManagerWindow.webContents.send('menu-project-statistics');
          },
        },
        { type: 'separator' },
        {
          label: 'Create Folder',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => {
            projectManagerWindow.webContents.send('menu-create-folder');
          },
        },
        {
          label: 'Organize Files',
          submenu: [
            {
              label: 'Auto-organize by Type',
              click: () => {
                projectManagerWindow.webContents.send('menu-auto-organize');
              },
            },
            {
              label: 'Group by Date',
              click: () => {
                projectManagerWindow.webContents.send('menu-group-by-date');
              },
            },
            {
              label: 'Clean Empty Folders',
              click: () => {
                projectManagerWindow.webContents.send('menu-clean-empty-folders');
              },
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Backup Project',
          click: () => {
            projectManagerWindow.webContents.send('menu-backup-project');
          },
        },
        {
          label: 'Restore from Backup',
          click: () => {
            projectManagerWindow.webContents.send('menu-restore-backup');
          },
        },
        { type: 'separator' },
        {
          label: 'Archive Project',
          click: () => {
            projectManagerWindow.webContents.send('menu-archive-project');
          },
        },
        {
          label: 'Delete Project',
          click: () => {
            projectManagerWindow.webContents.send('menu-delete-project');
          },
        },
      ],
    },

    // Tools Menu
    {
      label: 'Tools',
      submenu: [
        {
          label: 'Validate Files',
          click: () => {
            projectManagerWindow.webContents.send('menu-validate-files');
          },
        },
        {
          label: 'Find Duplicates',
          click: () => {
            projectManagerWindow.webContents.send('menu-find-duplicates');
          },
        },
        {
          label: 'Check File Integrity',
          click: () => {
            projectManagerWindow.webContents.send('menu-check-integrity');
          },
        },
        { type: 'separator' },
        {
          label: 'Batch Operations',
          submenu: [
            {
              label: 'Batch Rename',
              click: () => {
                projectManagerWindow.webContents.send('menu-batch-rename');
              },
            },
            {
              label: 'Batch Move',
              click: () => {
                projectManagerWindow.webContents.send('menu-batch-move');
              },
            },
            {
              label: 'Batch Delete',
              click: () => {
                projectManagerWindow.webContents.send('menu-batch-delete');
              },
            },
          ],
        },
        { type: 'separator' },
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
        { type: 'separator' },
        {
          label: 'External Tools',
          submenu: [
            {
              label: 'Open in Genome Viewer',
              click: () => {
                projectManagerWindow.webContents.send('menu-open-genome-viewer');
              },
            },
            {
              label: 'Open in External Editor',
              click: () => {
                projectManagerWindow.webContents.send('menu-open-external-editor');
              },
            },
            {
              label: 'Open in File Explorer',
              click: () => {
                projectManagerWindow.webContents.send('menu-open-file-explorer');
              },
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Preferences...',
          accelerator: process.platform === 'darwin' ? 'Cmd+,' : 'Ctrl+,',
          click: () => {
            projectManagerWindow.webContents.send('menu-preferences');
          },
        },
      ],
    },

    // Download Menu - copied from main window
    {
      label: '📥 Download',
      submenu: [
        {
          label: 'NCBI Databases',
          click: () => {
            deps.createGenomicDownloadWindow('ncbi-unified');
          },
        },
        {
          label: 'EMBL-EBI Databases',
          click: () => {
            deps.createGenomicDownloadWindow('embl-unified');
          },
        },
        {
          label: 'DDBJ Sequences',
          click: () => {
            deps.createGenomicDownloadWindow('ddbj-sequences');
          },
        },
        {
          label: 'UniProt Proteins',
          click: () => {
            deps.createGenomicDownloadWindow('uniprot-proteins');
          },
        },
        {
          label: 'KEGG Pathways',
          click: () => {
            deps.createGenomicDownloadWindow('kegg-pathways');
          },
        },
        { type: 'separator' },
        {
          label: 'Bulk Download Manager',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => {
            deps.createGenomicDownloadWindow('bulk-manager');
          },
        },
      ],
    },

    // Window Menu - cloned from main window
    {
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
            const focusedWindow = projectManagerWindow;
            if (focusedWindow) {
              focusedWindow.close();
            }
          },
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

    // Help Menu
    {
      label: 'Help',
      submenu: [
        {
          label: 'Project Manager Help',
          accelerator: 'F1',
          click: () => {
            projectManagerWindow.webContents.send('menu-help');
          },
        },
        {
          label: 'Keyboard Shortcuts',
          accelerator: 'CmdOrCtrl+/',
          click: () => {
            projectManagerWindow.webContents.send('menu-keyboard-shortcuts');
          },
        },
        {
          label: 'User Guide',
          click: () => {
            projectManagerWindow.webContents.send('menu-user-guide');
          },
        },
        { type: 'separator' },
        {
          label: 'File Format Support',
          click: () => {
            projectManagerWindow.webContents.send('menu-file-formats');
          },
        },
        {
          label: 'Best Practices',
          click: () => {
            projectManagerWindow.webContents.send('menu-best-practices');
          },
        },
        { type: 'separator' },
        {
          label: 'Report Issue',
          click: () => {
            projectManagerWindow.webContents.send('menu-report-issue');
          },
        },
        {
          label: 'Send Feedback',
          click: () => {
            projectManagerWindow.webContents.send('menu-send-feedback');
          },
        },
        { type: 'separator' },
        {
          label: 'About Project Manager',
          click: () => {
            projectManagerWindow.webContents.send('menu-about');
          },
        },
      ],
    },
  ];

  // Add platform-specific menu adjustments
  if (process.platform === 'darwin') {
    // macOS specific adjustments
    template.unshift({
      label: app.getName(),
      submenu: [
        {
          label: 'About Project Manager',
          click: () => {
            projectManagerWindow.webContents.send('menu-about');
          },
        },
        { type: 'separator' },
        {
          label: 'Preferences...',
          accelerator: 'Cmd+,',
          click: () => {
            projectManagerWindow.webContents.send('menu-preferences');
          },
        },
        { type: 'separator' },
        {
          label: 'Hide Project Manager',
          accelerator: 'Cmd+H',
          role: 'hide',
        },
        {
          label: 'Hide Others',
          accelerator: 'Cmd+Alt+H',
          role: 'hideothers',
        },
        {
          label: 'Show All',
          role: 'unhide',
        },
        { type: 'separator' },
        {
          label: 'Quit',
          accelerator: 'Cmd+Q',
          click: () => {
            projectManagerWindow.close();
          },
        },
      ],
    });
  }
  return template;
}

module.exports = buildProjectManagerMenuTemplate;
