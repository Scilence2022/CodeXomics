// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

const require = createRequire(import.meta.url);
const { tokenizeCommandLine, quoteShellArgument, formatShellCommand } = require('../../src/cli/command-line.js');

describe('tokenizeCommandLine', () => {
  it('splits like a shell for quotes and escapes', () => {
    expect(tokenizeCommandLine('call compute_gc --param sequence=ATGC')).toEqual([
      'call',
      'compute_gc',
      '--param',
      'sequence=ATGC',
    ]);
    expect(tokenizeCommandLine(`chat "Where is \\"lacZ\\"?" --json`)).toEqual(['chat', 'Where is "lacZ"?', '--json']);
    expect(tokenizeCommandLine(`call x --args '{"a": "b c"}'`)).toEqual(['call', 'x', '--args', '{"a": "b c"}']);
    expect(tokenizeCommandLine('a\\ b  ""')).toEqual(['a b', '']);
    expect(tokenizeCommandLine('   ')).toEqual([]);
  });

  it('rejects an unterminated quote', () => {
    expect(() => tokenizeCommandLine('chat "oops')).toThrow(/Unterminated double quote/);
  });

  it('round-trips through shell quoting', () => {
    const argv = ['call', 'x', '--args', `{"name": "it's"}`, '--param', 'a=1', ''];
    expect(tokenizeCommandLine(formatShellCommand(argv)).slice(1)).toEqual(argv);
    expect(quoteShellArgument('sequence=ATGC')).toBe('sequence=ATGC');
    expect(quoteShellArgument('two words')).toBe("'two words'");
  });
});

describe('Command Line window runner', () => {
  let ipcMain;
  let handlers;
  let sent;
  let runCli;
  let control;
  let console_;
  let clipboardText;
  let chromosomesFail;

  const consoleSender = { id: 'console' };

  class FakeBrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = Object.assign(consoleSender, { send: (channel, payload) => sent.push([channel, payload]) });
    }
    setMenuBarVisibility() {}
    loadFile() {}
    isDestroyed() {
      return false;
    }
    isMinimized() {
      return false;
    }
    focus() {}
  }

  beforeEach(() => {
    vi.resetModules();
    handlers = new Map();
    sent = [];
    clipboardText = '';
    chromosomesFail = false;
    ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
    control = { status: 'listening', socketPath: '/tmp/x.sock' };
    runCli = vi.fn(async (argv, io) => {
      io.stdout.write(`ran ${argv.join(' ')}\n`);
      return 0;
    });
    const { registerCliConsole } = require('../../src/main/cli-console.js');
    console_ = registerCliConsole({
      ipcMain,
      BrowserWindow: FakeBrowserWindow,
      runCli,
      getControlStatus: () => control,
      getCatalog: async () => [
        {
          name: 'compute_gc',
          description: 'GC',
          readOnly: true,
          inputSchema: { properties: { sequence: {} }, required: ['sequence'] },
        },
      ],
      listWindows: () => [{ windowId: 'w1', genomeName: 'ECOLI.gbk', isFocused: true }],
      listChromosomes: async () => {
        if (chromosomesFail) throw new Error('no window');
        return ['COLI-K12'];
      },
      clipboard: {
        writeText: text => {
          clipboardText = text;
        },
        readText: () => clipboardText,
      },
      appVersion: '0.723.0',
      isGenomeWindowSender: event => event.sender === 'genome',
      env: {
        CODEXOMICS_CLI_DIR: '/custom',
        CODEXOMICS_MCP_MASTER_KEY: 'secret-key-0123456789',
        CODEXOMICS_MCP_URL: 'http://x',
      },
    });
  });

  const call = (channel, sender, ...args) => handlers.get(channel)({ sender }, ...args);
  const waitForExit = () =>
    vi.waitFor(() => expect(sent.some(([channel]) => channel === 'cli-console:exit')).toBe(true));

  it('opens only from a genome window, and serves only its own window', async () => {
    expect(() => call('open-cli-console', 'stranger')).toThrow(/genome window/);
    expect(() => call('cli-console:run', consoleSender, 'status')).toThrow(/Not the command-line console/);
    await call('open-cli-console', 'genome');
    expect(() => call('cli-console:run', 'stranger', 'status')).toThrow(/Not the command-line console/);
  });

  it('runs the real CLI with only the socket location and streams its output', async () => {
    await call('open-cli-console', 'genome');
    const started = call('cli-console:run', consoleSender, 'codexomics call compute_gc --param "sequence=AT GC"');
    expect(started).toMatchObject({
      argv: ['call', 'compute_gc', '--param', 'sequence=AT GC'],
      shellCommand: "codexomics call compute_gc --param 'sequence=AT GC'",
    });
    await waitForExit();
    const io = runCli.mock.calls[0][1];
    expect(io.env).toEqual({ CODEXOMICS_CLI_DIR: '/custom' });
    expect(io.stdin).toBeNull();
    expect(() => io.readFile('/etc/passwd')).toThrow(/cannot read files/);
    expect(sent).toContainEqual([
      'cli-console:output',
      { runId: started.runId, stream: 'stdout', text: 'ran call compute_gc --param sequence=AT GC\n' },
    ]);
    expect(sent.find(([channel]) => channel === 'cli-console:exit')[1]).toMatchObject({
      runId: started.runId,
      exitCode: 0,
    });
  });

  it('refuses --url and --key-file, which would send the app key elsewhere', async () => {
    await call('open-cli-console', 'genome');
    expect(() => call('cli-console:run', consoleSender, 'status --url http://evil.example')).toThrow(
      /always drives this app/
    );
    expect(() => call('cli-console:run', consoleSender, 'status --url=http://evil.example')).toThrow(
      /always drives this app/
    );
    expect(() => call('cli-console:run', consoleSender, 'status --key-file k')).toThrow(/does not need a key/);
    expect(runCli).not.toHaveBeenCalled();
  });

  it('runs one command at a time and can stop it', async () => {
    let seenSignal;
    runCli.mockImplementationOnce(
      (_argv, io) =>
        new Promise(resolve => {
          seenSignal = io.interruptSignal;
          io.interruptSignal.addEventListener('abort', () => resolve(130));
        })
    );
    await call('open-cli-console', 'genome');
    const first = call('cli-console:run', consoleSender, 'chat hello');
    await vi.waitFor(() => expect(seenSignal).toBeDefined());
    expect(() => call('cli-console:run', consoleSender, 'status')).toThrow(/still running/);
    expect(call('cli-console:cancel', consoleSender, first.runId)).toEqual({ cancelled: true });
    await waitForExit();
    expect(sent.find(([channel]) => channel === 'cli-console:exit')[1].exitCode).toBe(130);
  });

  it('explains when command-line control belongs to another instance', async () => {
    control = { status: 'in-use', socketPath: '/tmp/x.sock' };
    await call('open-cli-console', 'genome');
    call('cli-console:run', consoleSender, 'status');
    await waitForExit();
    expect(runCli).not.toHaveBeenCalled();
    expect(sent.find(([channel]) => channel === 'cli-console:output')[1].text).toMatch(/Another CodeXomics instance/);
    expect(sent.find(([channel]) => channel === 'cli-console:exit')[1].exitCode).toBe(3);
  });

  it('bridges the clipboard for its own window only', async () => {
    await call('open-cli-console', 'genome');
    expect(call('cli-console:clipboard-write', consoleSender, 'codexomics status')).toEqual({ length: 17 });
    expect(clipboardText).toBe('codexomics status');
    expect(call('cli-console:clipboard-read', consoleSender)).toBe('codexomics status');
    expect(() => call('cli-console:clipboard-read', 'stranger')).toThrow(/Not the command-line console/);
    expect(() => call('cli-console:clipboard-write', 'stranger', 'x')).toThrow(/Not the command-line console/);
  });

  it('looks up chromosomes for value completion and never fails the page', async () => {
    await call('open-cli-console', 'genome');
    await expect(call('cli-console:chromosomes', consoleSender, 'w1')).resolves.toEqual(['COLI-K12']);
    chromosomesFail = true;
    await expect(call('cli-console:chromosomes', consoleSender, 'w1')).resolves.toEqual([]);
  });

  it('gives the window status, windows and a completion catalog', async () => {
    await call('open-cli-console', 'genome');
    expect(call('cli-console:info', consoleSender)).toMatchObject({
      appVersion: '0.723.0',
      control: { status: 'listening' },
      windows: [{ windowId: 'w1' }],
    });
    await expect(call('cli-console:catalog', consoleSender)).resolves.toEqual([
      {
        name: 'compute_gc',
        description: 'GC',
        readOnly: true,
        parameters: ['sequence'],
        required: ['sequence'],
        params: [{ name: 'sequence', type: null, enum: null, description: '', required: true }],
      },
    ]);
    expect(console_.isConsoleSender({ sender: consoleSender })).toBe(true);
  });
});

describe('Command Line window with the real CLI', () => {
  it('reaches the app through its own socket even though file reads are blocked', async () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const { CliControlServer } = require('../../src/main/cli-control-server.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cxcon-'));
    const env = { CODEXOMICS_CLI_DIR: dir };
    const gateway = {
      listWindows: () => [{ windowId: 'w1', genomeName: 'ECOLI.gbk', isFocused: true, isVisible: true }],
      execute: async request => ({ success: true, result: { tool: request.toolName } }),
    };
    const server = new CliControlServer({
      gateway,
      toolRegistryService: {
        getSnapshot: async () => ({
          tools: [{ name: 'compute_gc', isBuiltIn: true, parameters: { type: 'object', properties: {} } }],
        }),
      },
      appVersion: '0.723.0',
      env,
      logger: { info() {}, warn() {}, error() {} },
    });
    const control = await server.start();
    const handlers = new Map();
    const sent = [];
    const webContents = { send: (channel, payload) => sent.push([channel, payload]) };
    class Window extends EventEmitter {
      constructor() {
        super();
        this.webContents = webContents;
      }
      setMenuBarVisibility() {}
      loadFile() {}
      isDestroyed() {
        return false;
      }
    }
    vi.resetModules();
    const { registerCliConsole } = require('../../src/main/cli-console.js');
    registerCliConsole({
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      BrowserWindow: Window,
      getControlStatus: () => control,
      getCatalog: () => server.getCatalog(),
      appVersion: '0.723.0',
      isGenomeWindowSender: () => true,
      env,
    });
    try {
      handlers.get('open-cli-console')({ sender: 'genome' });
      handlers.get('cli-console:run')({ sender: webContents }, 'call compute_gc --json');
      await vi.waitFor(() => expect(sent.some(([channel]) => channel === 'cli-console:exit')).toBe(true));
      const output = sent
        .filter(([channel]) => channel === 'cli-console:output')
        .map(([, p]) => p.text)
        .join('');
      expect(JSON.parse(output)).toMatchObject({ ok: true, data: { result: { tool: 'compute_gc' } } });
      expect(sent.find(([channel]) => channel === 'cli-console:exit')[1].exitCode).toBe(0);
    } finally {
      await server.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
