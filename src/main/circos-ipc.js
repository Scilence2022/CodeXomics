const path = require('path');
const { isMainFrameAtFile } = require('./security-utils');

const plotterPage = path.join(__dirname, '..', 'circos-plotter.html');
const plotterSources = new WeakMap();

function releaseSnapshot({ source, id }) {
  if (source && !source.isDestroyed() && !source.webContents.isDestroyed()) {
    source.webContents.executeJavaScript(`window.circosGenome?.close(${JSON.stringify(id)})`).catch(() => {});
  }
}

function bindCircosSource(plotter, source) {
  const contents = plotter.webContents;
  const binding = { source, generation: 0 };
  plotterSources.set(contents, binding);
  plotter.once('closed', () => {
    binding.generation++;
    if (binding.id) releaseSnapshot(binding);
    plotterSources.delete(contents);
  });
}

function registerCircosIpc(ipcMain, windowRegistry) {
  const register = (channel, action, validate) => {
    ipcMain.handle(channel, async (event, input) => {
      try {
        const binding = plotterSources.get(event.sender);
        if (!binding || !isMainFrameAtFile(event, plotterPage)) throw new Error('Invalid circular genome plot window.');
        const loading = action === 'load';
        const source = loading && input !== undefined ? windowRegistry.get(input)?.window : binding.source;
        // Give concurrent loads distinct snapshots so a late reply cannot replace the selected genome.
        const generation = loading ? ++binding.generation : binding.generation;
        const id = loading ? `${event.sender.id}:${generation}` : binding.id;
        if (!source || source.isDestroyed() || source.webContents.isDestroyed()) {
          throw new Error('The source genome window is closed. Load another genome.');
        }
        const args = validate ? validate(input) : null;
        const result = await source.webContents.executeJavaScript(`
          (async () => {
            try {
              const result = await window.circosGenome.${action}(${JSON.stringify(id)}, ${JSON.stringify(args)});
              return { success: true, ...result };
            } catch (error) {
              return { success: false, error: error.message };
            }
          })()
        `);
        if (loading && result.success) {
          if (generation !== binding.generation) {
            releaseSnapshot({ source, id });
            return { success: false, error: 'Genome load superseded.' };
          }
          if (binding.id) releaseSnapshot(binding);
          Object.assign(binding, { source, id });
          for (const [windowId, entry] of windowRegistry) {
            if (entry.window === source) {
              result.windowId = windowId;
              result.genomeName = entry.genomeName;
              break;
            }
          }
        }
        if (action === 'navigate' && result.success) source.focus();
        return result;
      } catch (error) {
        return { success: false, error: error.message };
      }
    });
  };

  register('get-circos-genome-data', 'load');
  register('get-circos-tracks', 'tracks', input => {
    const size = input?.windowSize;
    if (Number.isSafeInteger(size) && size >= 1000 && size <= 50000) return { windowSize: size };
    if (typeof input?.wigName === 'string' && input.wigName) return { wigName: input.wigName };
    throw new Error('Invalid circular genome track request.');
  });
  register('circos-navigate', 'navigate', input => {
    const { chromosome, start, end } = input || {};
    if (typeof chromosome !== 'string' || !chromosome) throw new Error('Invalid chromosome.');
    if (start === undefined && end === undefined) return { chromosome };
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw new Error('Invalid feature coordinates.');
    return { chromosome, start, end };
  });
}

module.exports = { bindCircosSource, registerCircosIpc };
