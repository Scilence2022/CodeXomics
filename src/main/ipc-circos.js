// @ts-check
const { registerCircosIpc } = require('./circos-ipc');
const { isMainFrameAtFile } = require('./security-utils');

function registerCircosIpcHandlers({
  ipcMain,
  windowRegistry,
  genomePage,
  getGenomeSender,
  setCircosWindowVisibility,
  accessCircosSettings,
  getMainGenomeTarget,
}) {
  registerCircosIpc(ipcMain, windowRegistry);
  const fromGenome =
    handler =>
    async (event, ...args) => {
      const source = isMainFrameAtFile(event, genomePage) && getGenomeSender(event);
      if (!source) return { success: false, error: 'Circular genome plot controls require a registered genome window.' };
      try {
        return await handler(source, ...args);
      } catch (error) {
        return { success: false, error: error.message };
      }
    };
  ipcMain.handle('circos:set-window-visibility', fromGenome(setCircosWindowVisibility));
  ipcMain.handle('circos:settings', fromGenome(accessCircosSettings));

  // Handle gene sequence requests
  ipcMain.handle('get-gene-sequence', async (event, geneName) => {
    try {
      const targetWindow = getMainGenomeTarget();

      if (targetWindow && targetWindow.webContents) {
        const result = await targetWindow.webContents.executeJavaScript(`
          (async function() {
            if (window.genomeBrowser && '${geneName}') {
              const annotations = window.genomeBrowser.currentAnnotations || {};
              const sequences = window.genomeBrowser.currentSequence || {};

              // Search for gene in annotations
              for (const [chromosome, chrAnnotations] of Object.entries(annotations)) {
                if (chrAnnotations && chrAnnotations.length) {
                  const gene = chrAnnotations.find(g =>
                    g.name === '${geneName}' ||
                    g.gene === '${geneName}' ||
                    g.locus_tag === '${geneName}' ||
                    (g.name && g.name.toLowerCase() === '${geneName}'.toLowerCase()) ||
                    (g.gene && g.gene.toLowerCase() === '${geneName}'.toLowerCase())
                  );

                  if (gene && sequences[chromosome]) {
                    const sequence = sequences[chromosome].substring(gene.start - 1, gene.end);
                    return {
                      sequence: sequence,
                      chromosome: chromosome,
                      start: gene.start,
                      end: gene.end,
                      geneName: gene.name || gene.gene || '${geneName}',
                      strand: gene.strand || '+',
                      source: 'gene_annotation'
                    };
                  }
                }
              }

              return null;
            }
            return null;
          })()
        `);
        return result;
      }
      return null;
    } catch (error) {
      console.error('Error getting gene sequence:', error);
      return null;
    }
  });

  // Handle region sequence requests
  ipcMain.handle('get-region-sequence', async (event, chromosome, start, end) => {
    try {
      const targetWindow = getMainGenomeTarget();

      if (targetWindow && targetWindow.webContents) {
        const result = await targetWindow.webContents.executeJavaScript(`
          (function() {
            if (window.genomeBrowser) {
              const sequences = window.genomeBrowser.currentSequence || {};

              if (sequences['${chromosome}']) {
                const sequence = sequences['${chromosome}'].substring(${start} - 1, ${end});
                return {
                  sequence: sequence,
                  chromosome: '${chromosome}',
                  start: ${start},
                  end: ${end},
                  source: 'genomic_region'
                };
              }
            }
            return null;
          })()
        `);
        return result;
      }
      return null;
    } catch (error) {
      console.error('Error getting region sequence:', error);
      return null;
    }
  });
}

module.exports = { registerCircosIpcHandlers };
