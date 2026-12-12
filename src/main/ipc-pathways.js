// @ts-check
const { GenePathwayService } = require('./gene-pathway-service');
const { isMainFrameAtFile } = require('./security-utils');

function registerPathwaysIpcHandlers({ ipcMain, genomePage, isRegisteredGenomeSender, shell }) {
  const genePathways = new GenePathwayService();
  ipcMain.handle('gene-pathways:lookup', (event, input) => {
    if (!isMainFrameAtFile(event, genomePage) || !isRegisteredGenomeSender(event)) {
      throw new Error('Pathway lookup requires a registered genome window');
    }
    return genePathways.query(input);
  });
  ipcMain.handle('gene-pathways:open-entry', (event, url) => {
    if (!isMainFrameAtFile(event, genomePage) || !isRegisteredGenomeSender(event)) {
      throw new Error('Opening pathway entries requires a registered genome window');
    }
    const isPathwayEntry =
      typeof url === 'string' &&
      url.length <= 512 &&
      (/^https:\/\/www\.kegg\.jp\/entry\/[a-z][a-z\d]{1,3}\d{5}$/.test(url) ||
        /^https:\/\/metacyc\.org\/pathway\?orgid=META&id=[A-Z\d](?:[A-Z\d_.-]|%2B)*$/.test(url));
    if (!isPathwayEntry) throw new Error('Unsupported pathway entry URL');
    return shell.openExternal(url);
  });
}

module.exports = { registerPathwaysIpcHandlers };
