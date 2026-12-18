// Read-only audit. Exercise real wrappers with in-memory dependencies and print observations.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../../src/renderer/modules');
const outcome = require('../../src/shared/tool-result');

function load(file) {
  const context = {
    window: { ToolResult: outcome },
    TextEncoder,
    AgentBase: class {},
    localStorage: { removeItem() {} },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, file + '.js'), 'utf8'), context);
  return context.window[path.basename(file)];
}

async function audit() {
  const tracks = load('chat/services/ChatTrackSettings');
  const commands = load('chat/services/ChatWindowCommands');
  const benchmark = load('chat/services/ChatBenchmarkCommands');
  const plugin = load('Agents/PluginAgent').prototype;
  const rows = [];
  function observe(tool, scenario, result) {
    rows.push({ tool, scenario, reported: outcome.status(result) });
  }
  const failure = { success: false, error: 'rejected' };
  const trackRenderer = {
    getTrackSettings() {
      throw new Error('unavailable');
    },
  };
  const reset = await tracks.resetTrackSettings({ genomeBrowser: { trackRenderer } }, { track_type: 'all' });
  observe(
    'reset_track_settings',
    Object.values(reset.results).filter(x => !x.success).length + ' failed tracks',
    reset
  );
  const batch = await tracks.batchSetTrackSettings(
    { setTrackSettings: async () => failure },
    { settings_map: { genes: {} } }
  );
  observe('batch_set_track_settings', 'one returned failure, counted ' + batch.failed_updates, batch);
  const navigationManager = Object.create(require('../../src/renderer/modules/NavigationManager').prototype);
  navigationManager.getPagingContext = () => null;
  const chat = { app: { navigationManager }, getCurrentState: () => ({}) };
  for (const action of ['panLeft', 'panRight']) observe(action, 'no paging context', await commands[action](chat));
  for (const action of ['pauseBenchmark', 'resumeBenchmark', 'stopBenchmark']) {
    const framework = { isRunning: true, isPaused: action === 'resumeBenchmark', [action]: () => failure };
    observe(action, 'unchanged state', await benchmark[action]({ _getBenchmarkManager: () => ({ framework }) }));
  }
  const agent = Object.create(plugin);
  agent.pluginManager = { executePluginFunction: async () => failure };
  for (const action of ['executePlugin', 'callPluginFunction']) {
    observe(action, 'nested failure', await agent[action]({ pluginId: 'stub', functionName: 'test' }));
  }
  const files = Object.create(load('chat/services/FileOperationService').prototype);
  files.app = { fileManager: { loadFile: async () => undefined } };
  files.validateFilePath = async () => {};
  for (const action of ['loadGenomeFile', 'loadVariantFile', 'loadReadsFile', 'loadAnnotationFile', 'loadWigTracks']) {
    observe(action, 'loader returned undefined', await files[action]({ filePath: 'fixture', filePaths: ['fixture'] }));
  }
  const tasks = new (load('chat/services/TaskService'))({}, {});
  tasks.tasks = [{ id: 'local', title: 'test' }];
  tasks.updateUI = () => {};
  const updated = await tasks.updateTask({ id: 'local', progress: 101 });
  observe('update_task', 'stored progress ' + tasks.tasks[0].progress, updated);
  const framework = { getBenchmarkHistory: () => [{}], exportResults: async () => '{}' };
  observe(
    'export_benchmark_results',
    'no document or download',
    await benchmark.exportBenchmarkResults({ _getBenchmarkManager: () => ({ framework }) })
  );
  return rows;
}
module.exports = { audit, load };
if (require.main === module)
  audit()
    .then(rows => console.table(rows))
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
