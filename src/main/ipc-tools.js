// @ts-check

function registerToolsIpcHandlers({
  ipcMain,
  createInterProWindow,
  createKEGGWindow,
  createGOWindow,
  createUniProtWindow,
  createNCBIWindow,
  createSTRINGWindow,
  createDAVIDWindow,
  createReactomeWindow,
  createPDBWindow,
  createBlastDownloaderWindow,
  createBlastConfigWindow,
  createGeneAnnotationRefineWindow,
  createDeepGeneResearchWindow,
  createMenu,
  createCustomExternalToolWindow,
  createChopchopWindow,
  createProGenFixerWindow,
}) {
  // IPC handlers for opening tool windows (for testing and external access)
  ipcMain.on('open-interpro-window', () => {
    console.log('IPC: Opening InterPro window...');
    createInterProWindow();
  });

  ipcMain.on('open-kegg-window', () => {
    console.log('IPC: Opening KEGG window...');
    createKEGGWindow();
  });

  ipcMain.on('open-go-window', () => {
    console.log('IPC: Opening GO window...');
    createGOWindow();
  });

  ipcMain.on('open-uniprot-window', () => {
    console.log('IPC: Opening UniProt window...');
    createUniProtWindow();
  });

  ipcMain.on('open-ncbi-window', () => {
    console.log('IPC: Opening NCBI window...');
    createNCBIWindow();
  });

  ipcMain.on('open-string-window', () => {
    console.log('IPC: Opening STRING window...');
    createSTRINGWindow();
  });

  ipcMain.on('open-david-window', () => {
    console.log('IPC: Opening DAVID window...');
    createDAVIDWindow();
  });

  ipcMain.on('open-reactome-window', () => {
    console.log('IPC: Opening Reactome window...');
    createReactomeWindow();
  });

  ipcMain.on('open-pdb-window', () => {
    console.log('IPC: Opening PDB window...');
    createPDBWindow();
  });

  ipcMain.on('open-blast-downloader-window', () => {
    console.log('IPC: Opening BLAST+ Downloader window...');
    createBlastDownloaderWindow();
  });

  ipcMain.on('open-blast-config-window', () => {
    createBlastConfigWindow();
  });

  ipcMain.on('open-gene-annotation-refine', (event, data) => {
    console.log('IPC: Opening Gene Annotation Refine window...', data);
    createGeneAnnotationRefineWindow();
  });

  ipcMain.on('open-deep-gene-research-window', async (event, params = {}) => {
    console.log('IPC: Opening Deep Gene Research window with params:', params);
    await createDeepGeneResearchWindow(params);
  });

  // External Tools Configuration IPC handlers
  ipcMain.on('update-external-tools-menu', (event, tools) => {
    console.log('[ExternalTools] Updating external tools menu:', tools);
    // Store the tools data for menu creation
    global.customExternalTools = tools;
    // Recreate the main menu to include new tools
    createMenu();
  });

  ipcMain.on('open-custom-external-tool', (event, toolData) => {
    console.log('[ExternalTools] Opening custom external tool:', toolData);
    createCustomExternalToolWindow(toolData);
  });

  // Built-in external tools IPC handlers
  ipcMain.on('open-deep-gene-research-window', async (event, params = {}) => {
    console.log('IPC: Opening Deep Gene Research window with params:', params);
    await createDeepGeneResearchWindow(params);
  });

  ipcMain.on('open-chopchop-window', () => {
    console.log('IPC: Opening CHOPCHOP window...');
    createChopchopWindow();
  });

  ipcMain.on('open-progenfixer-window', () => {
    console.log('IPC: Opening ProGenFixer window...');
    createProGenFixerWindow();
  });
}

module.exports = { registerToolsIpcHandlers };
