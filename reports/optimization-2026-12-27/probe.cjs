'use strict';

// Offline observations for the accompanying report. No application profile,
// Electron window, socket, real genome, or provider connection is required.
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const { parseFastaText, parseGenBankLocation } = require('../../src/main/headless-genome-parser');
const { HeadlessGenomeService } = require('../../src/main/headless-genome-service');
const { ToolGateway } = require('../../src/main/tool-gateway');
const { ToolRegistryService } = require('../../src/main/tool-registry-service');
const { CliControlServer } = require('../../src/main/cli-control-server');
const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
const GeneTrack = require('../../src/renderer/modules/tracks/GeneTrackRenderer');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
const LLM = require('../../src/renderer/modules/LLMConfigManager');
const root = path.resolve(__dirname, '../..');
const read = name => fs.readFile(path.join(root, name), 'utf8');
const quiet = { log() {}, info() {}, warn() {}, error() {} };

async function renderer() {
  const calls = [];
  const bridge = {};
  const ipcRenderer = {
    on() {},
    removeListener() {},
    send() {},
    async invoke(channel, file) {
      calls.push(channel);
      if (channel === 'get-file-info') {
        return {
          success: true,
          info: { name: path.basename(file), path: file, extension: path.extname(file), size: 100 },
        };
      }
      if (channel === 'bigwig:read') return { refsByName: { chr1: 0 } };
      if (channel === 'read-file') return { success: true, data: 'chr1\ttest\tgene\t2\t4\t.\t+\t.\tID=added' };
      throw new Error('Unexpected IPC call: ' + channel);
    },
  };
  vm.runInNewContext(await read('src/preload.js'), {
    process: { arch: process.arch, platform: process.platform, version: process.version, argv: [] },
    console: quiet,
    require(name) {
      if (name !== 'electron') throw new Error(name);
      return {
        contextBridge: {
          exposeInMainWorld: (key, value) => {
            bridge[key] = value;
          },
        },
        ipcRenderer,
      };
    },
  });
  const dom = new JSDOM(await read('src/renderer/index.html'));
  const document = dom.window.document;
  const context = vm.createContext({
    ...bridge,
    window: bridge,
    document,
    console: quiet,
    setTimeout,
    crypto: globalThis.crypto,
  });
  for (const file of [
    '../shared/genome-file-formats.js',
    'modules/FileManager.js',
    'modules/browser/McpServerImportExport.js',
  ]) {
    vm.runInContext(await read('src/renderer/' + file), context, { filename: file });
  }
  const FileManager = vm.runInContext('FileManager', context);
  const browser = {
    updateStatus() {},
    updateVisibleTracks() {},
    populateChromosomeSelect() {},
    selectChromosome() {},
    showLoading() {},
    updateFileInfo() {},
    hideWelcomeScreen() {},
    currentAnnotations: { chr1: [{ id: 'original' }] },
    loadedFiles: [],
    visibleTracks: new Set(),
    chatManager: {
      services: {
        annotation: {
          async restoreCommittedAnnotationOverlay() {
            throw new Error('injected overlay failure');
          },
        },
      },
    },
  };
  const manager = new FileManager(browser);
  const status = await manager.loadFile('/sample.gff', { reportErrors: false, mergeWithExisting: true });
  const rollback = {
    status: status.status,
    error: status.error,
    ids: browser.currentAnnotations.chr1.map(x => x.id),
    files: browser.loadedFiles.map(x => x.name),
  };
  calls.length = 0;
  const bw = await manager.loadFile('/sample.bw', { reportErrors: false });
  const bigWig = { status: bw.status, error: bw.error, calls: [...calls] };
  const fasta = [];
  for (const input of ['>chr1\tlabel\nAC GT\n', '>chr1\nAA\n>chr1\nTT\n']) {
    manager.currentFile = { data: input, info: { name: 'sample.fa', extension: '.fa' } };
    const row = { input };
    try {
      await manager.parseFasta();
      row.viewer = browser.currentSequence;
    } catch (error) {
      row.viewerError = error.message;
    }
    try {
      row.headless = parseFastaText(input).sequences;
    } catch (error) {
      row.headlessError = error.message;
    }
    fasta.push(row);
  }
  const location = 'J00194.1:100..200';
  const viewer = {};
  manager.parseGenBankLocation(viewer, location);
  const bed = {};
  manager.createNewAnnotationTrack = annotations => {
    bed.rows = annotations.chr1.map(x => [String(x.start), String(x.end)]);
  };
  manager.currentFile = { data: 'chr1\t0\t10\nchr1\tbad\t7\nchr1\t9\t2', info: { name: 'sample.bed' } };
  try {
    await manager.parseBED();
  } catch (error) {
    bed.rejected = error.message;
  }
  const all = s => [...document.querySelectorAll(s)];
  const menus = all('#exportDropdownMenu');
  const displays = () => menus.map(menu => menu.style.display);
  const before = displays();
  bridge.McpServerImportExport.toggleExportDropdown();
  const html = {
    scripts: all('script[src]').length,
    deferred: all('script[defer][src]').length,
    styles: all('link[rel=stylesheet]').length,
    modals: all('.modal').length,
    menus: menus.map(x => x.className),
    before,
    after: displays(),
  };
  dom.window.close();
  return {
    rollback,
    bigWig,
    fasta,
    location: { input: location, viewer, headless: parseGenBankLocation(location) },
    bed,
    html,
  };
}

async function gateway() {
  const service = new HeadlessGenomeService({
    readSource: async () => ({ text: '>chr1\nAAACCCCTTT\n', genomeId: 'fixture', sha256: 'fixture' }),
  });
  const { windowId } = await service.loadFromFile('/sample.fa');
  const gateway = new ToolGateway({ getWindowRegistry: () => new Map(), headlessGenomeService: service });
  const parameters = { chromosome: 'chr1', motif: 'AAA', start: 4, end: 7, strand: '+' };
  const reply = await gateway.execute({ toolName: 'search_sequence_motif', windowId, parameters, timeoutMs: 1000 });
  const fanout = await gateway.executeOnWindows({
    toolName: 'get_gene_details',
    parameters: { geneName: 'missing' },
    windowIds: [windowId],
  });
  return {
    parameters,
    success: reply.success,
    matches: reply.result.matches,
    missingRecord: {
      executionStatus: fanout.executionStatus,
      succeeded: fanout.succeeded,
      detailSuccess: fanout.results[0].result.result.success,
      found: fanout.results[0].result.result.found,
    },
  };
}

async function closedWindow() {
  const gateway = new ToolGateway({ getWindowRegistry: () => new Map() });
  const webContents = new EventEmitter();
  webContents.send = () => {};
  let closed = false;
  const pending = gateway.sendToWindow(
    { webContents, isDestroyed: () => closed },
    { toolName: 'get_current_state', timeoutMs: 30 }
  );
  closed = true;
  webContents.emit('destroyed');
  const afterDestroyed = gateway.pending.size;
  const outcome = await pending.then(
    () => 'resolved',
    error => error.message
  );
  return { afterDestroyed, outcome, afterSettled: gateway.pending.size };
}

// Opt-in timing. Keep fixture generation and disk I/O outside the measurement.
async function parseTimes() {
  const samples = [];
  for (const mib of [1, 8, 32]) {
    const text = '>chr1\n' + ('ACGT'.repeat(20) + '\n').repeat(Math.floor((mib * 1024 * 1024) / 81));
    const times = [];
    for (let i = 0; i < 6; i++) {
      const service = new HeadlessGenomeService({
        readSource: async () => ({ text, genomeId: 'fixture', sha256: 'fixture' }),
      });
      const start = performance.now();
      await service.loadFromFile('/sample.fa');
      if (i > 0) times.push(+(performance.now() - start).toFixed(2));
    }
    samples.push({ mib, times, medianMs: [...times].sort((a, b) => a - b)[2] });
  }
  return samples;
}

async function budgets() {
  const transcript = new Transcript(null, {});
  const manager = Object.create(LLM.prototype);
  let reachedTransport = false;
  manager.fetchWithGuards = async () => {
    reachedTransport = true;
    return {};
  };
  // Only the encoded size matters here. No image decoding or real API calls.
  const dataUrl = 'data:image/png;base64,' + Buffer.alloc(384 * 1024).toString('base64');
  const history = [transcript.createTurnStartMessage('test', [{ dataUrl }])];
  const payload = {
    model: 'fixture',
    messages: manager.toOpenAICompatibleMessages('openai', history, {}),
    max_tokens: 4096,
  };
  const contextTokenBudget = 120000;
  const estimatedInput = transcript.estimateConversationTokens(history);
  const inputBytes = Buffer.byteLength(JSON.stringify(payload));
  const payloadEstimate = Transcript.estimatePayloadTokens(payload, inputBytes);
  let code;
  try {
    await manager.requestHistoryPayload(
      'offline',
      {},
      'openai',
      'fixture',
      payload,
      { contextTokenBudget },
      false,
      () => {}
    );
  } catch (e) {
    if (e.code !== 'LLM_CONTEXT_BUDGET') throw e;
    code = e.code;
  }
  return { estimatedInput, payloadEstimate, inputBytes, contextTokenBudget, code, reachedTransport };
}

function layout(n) {
  let comparisons = 0;
  const genes = Array.from({ length: n }, (_, i) => ({ start: i * 30 + 1, end: i * 30 + 10 }));
  const rows = GeneTrack.arrangeGenesCompactly(
    {
      genesOverlap(a, b) {
        comparisons++;
        return GeneTrack.genesOverlap(a, b);
      },
    },
    genes,
    [],
    { maxRows: 6 }
  );
  return { n, rows: rows.length, comparisons };
}

async function inventory() {
  const toolRegistryService = new ToolRegistryService();
  const snapshot = await toolRegistryService.getSnapshot();
  const cli = await CliControlServer.prototype.getCatalog.call({ toolRegistryService });
  const integrator = new ToolsIntegrator({ mode: 'tools' });
  const mcp = integrator.getAvailableTools().length;
  integrator.server.mode = 'agent';
  const agent = integrator.getAvailableTools().map(t => t.name);
  const files = execFileSync('git', ['ls-files', '-z', 'src/*.js'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const sizes = [];
  for (const file of files) sizes.push({ file, lines: (await read(file)).split('\n').length - 1 });
  return {
    js: files.length,
    lines: sizes.reduce((n, x) => n + x.lines, 0),
    over2000: sizes.filter(x => x.lines > 2000).length,
    schemas: snapshot.tools.length,
    mappings: snapshot.counts.builtInTools,
    builtIn: snapshot.tools.filter(t => t.isBuiltIn).length,
    cli: cli.length,
    mcp,
    agent,
  };
}

async function main() {
  const log = console.log;
  console.log = quiet.log;
  try {
    const output = {
      inventory: await inventory(),
      ...(await renderer()),
      gateway: await gateway(),
      closedWindow: await closedWindow(),
      budgets: await budgets(),
      layout: [250, 500, 1000, 2000].map(layout),
    };
    if (process.argv.includes('--timing')) output.parseTimes = await parseTimes();
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  } finally {
    console.log = log;
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
