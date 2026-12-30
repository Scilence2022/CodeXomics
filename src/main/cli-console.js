'use strict';
// @ts-check

/**
 * The in-app Command Line window.
 *
 * It runs the real `codexomics` CLI in the main process against this app's
 * own control socket, so a command typed here behaves exactly as it would in
 * a terminal, and "Copy as shell command" gives the same command back. It is a
 * console for one program, not a shell: no other executables, no file reads,
 * and no --url (which would send the app's MCP key to a typed address).
 */

const path = require('node:path');
const { tokenizeCommandLine, formatShellCommand } = require('../cli/command-line.js');
const { createSecureWebPreferences } = require('./security-utils');

const BLOCKED_OPTIONS = new Map([
  ['--url', 'The console always drives this app. Use --url from a terminal to reach another MCP server.'],
  ['--key-file', 'The console does not need a key. --key-file is for --url from a terminal.'],
]);
const MAX_LINE_LENGTH = 64 * 1024;
const MAX_OUTPUT_CHUNK = 256 * 1024;

function blockedOption(argv) {
  for (const argument of argv) {
    const name = argument.split('=')[0];
    if (BLOCKED_OPTIONS.has(name)) return BLOCKED_OPTIONS.get(name);
  }
  return null;
}

/**
 * @param {{ ipcMain: any, BrowserWindow: any, runCli?: Function, getControlStatus: () => object,
 *   getCatalog: () => Promise<object[]>, listWindows?: () => object[], appVersion: string,
 *   isGenomeWindowSender: (event: any) => boolean,
 *   env?: NodeJS.ProcessEnv }} deps
 */
function registerCliConsole(deps) {
  const {
    ipcMain,
    BrowserWindow,
    getControlStatus,
    getCatalog,
    listWindows = () => [],
    listChromosomes = async () => [],
    onWindowCreated = () => {},
    registerReadOnlyLocale = () => {},
    appVersion,
    isGenomeWindowSender,
    env = process.env,
  } = deps;
  const runCli = deps.runCli || require('../cli/codexomics-cli.js').main;
  const clipboard = deps.clipboard || require('electron').clipboard;

  let consoleWindow = null;
  let activeRun = null;
  let nextRunId = 1;

  const isConsoleSender = event =>
    Boolean(consoleWindow && !consoleWindow.isDestroyed() && event?.sender === consoleWindow.webContents);

  const send = (channel, payload) => {
    if (consoleWindow && !consoleWindow.isDestroyed()) consoleWindow.webContents.send(channel, payload);
  };

  function openCliConsoleWindow() {
    if (consoleWindow && !consoleWindow.isDestroyed()) {
      if (consoleWindow.isMinimized()) consoleWindow.restore();
      consoleWindow.focus();
      return consoleWindow;
    }
    consoleWindow = new BrowserWindow({
      width: 1000,
      height: 680,
      minWidth: 640,
      minHeight: 420,
      title: 'CodeXomics Command Line',
      icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
      backgroundColor: '#ffffff',
      show: false,
      webPreferences: createSecureWebPreferences({
        preload: path.join(__dirname, '..', 'cli-console-preload.js'),
      }),
    });
    consoleWindow.setMenuBarVisibility(false);
    registerReadOnlyLocale(consoleWindow);
    onWindowCreated(consoleWindow);
    consoleWindow.once('ready-to-show', () => consoleWindow?.show());
    consoleWindow.on('closed', () => {
      activeRun?.controller.abort(new Error('Console closed'));
      activeRun = null;
      consoleWindow = null;
    });
    consoleWindow.loadFile(path.join(__dirname, '..', 'cli-console.html'));
    return consoleWindow;
  }

  function startRun(line) {
    const text = String(line ?? '');
    if (text.length > MAX_LINE_LENGTH) throw new Error('That command is too long for the console.');
    let argv = tokenizeCommandLine(text);
    if (argv[0] === 'codexomics') argv = argv.slice(1);
    if (argv.length === 0) throw new Error('Type a command, for example: status');
    const blocked = blockedOption(argv);
    if (blocked) throw new Error(blocked);
    if (activeRun) throw new Error('A command is still running. Press Stop or Ctrl+C first.');

    const runId = nextRunId;
    nextRunId += 1;
    const controller = new AbortController();
    const startedAt = Date.now();
    activeRun = { runId, controller };

    const writer = stream => ({
      write: chunk => {
        const textChunk = String(chunk);
        for (let offset = 0; offset < textChunk.length; offset += MAX_OUTPUT_CHUNK) {
          send('cli-console:output', { runId, stream, text: textChunk.slice(offset, offset + MAX_OUTPUT_CHUNK) });
        }
        return true;
      },
    });

    const finish = exitCode => {
      if (activeRun?.runId === runId) activeRun = null;
      send('cli-console:exit', { runId, exitCode, durationMs: Date.now() - startedAt });
    };

    const control = getControlStatus() || {};
    if (control.status !== 'listening') {
      const reason =
        control.status === 'in-use'
          ? 'Another CodeXomics instance owns command-line control, so commands here would reach that instance instead.'
          : control.status === 'disabled'
            ? 'Command-line control is switched off (CODEXOMICS_CLI_CONTROL=off).'
            : `Command-line control is not available (${control.status || 'not started'}).`;
      setImmediate(() => {
        writer('stderr').write(`codexomics: error [SERVER_UNREACHABLE] ${reason}\n`);
        finish(3);
      });
    } else {
      Promise.resolve()
        .then(() =>
          runCli(argv, {
            // Only what locates this app's socket; never the MCP key or URL.
            env: env.CODEXOMICS_CLI_DIR ? { CODEXOMICS_CLI_DIR: env.CODEXOMICS_CLI_DIR } : {},
            stdout: writer('stdout'),
            stderr: writer('stderr'),
            stdin: null,
            readFile: () => {
              throw new Error('the console cannot read files; paste the JSON after --args instead');
            },
            interruptSignal: controller.signal,
          })
        )
        .then(finish, error => {
          writer('stderr').write(`codexomics: unexpected failure: ${error?.message || error}\n`);
          finish(6);
        });
    }

    return { runId, argv, shellCommand: formatShellCommand(argv) };
  }

  ipcMain.handle('open-cli-console', event => {
    if (!isGenomeWindowSender(event)) throw new Error('The command line can only be opened from a genome window');
    openCliConsoleWindow();
    return { success: true };
  });

  ipcMain.handle('cli-console:info', event => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    const control = getControlStatus() || {};
    return {
      appVersion,
      control: { status: control.status || 'unknown', socketPath: control.socketPath || null },
      windows: listWindows(),
      platform: process.platform,
    };
  });

  ipcMain.handle('cli-console:catalog', async event => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    const catalog = await getCatalog();
    return catalog.map(tool => {
      const properties = tool.inputSchema?.properties || {};
      const required = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : [];
      return {
        name: tool.name,
        description: tool.description || '',
        readOnly: Boolean(tool.readOnly),
        parameters: Object.keys(properties),
        required,
        params: Object.entries(properties).map(([name, schema]) => ({
          name,
          type: Array.isArray(schema?.type) ? schema.type.join('|') : schema?.type || null,
          enum: Array.isArray(schema?.enum) ? schema.enum.slice(0, 50).map(String) : null,
          description: typeof schema?.description === 'string' ? schema.description.split('\n')[0].slice(0, 160) : '',
          required: required.includes(name),
        })),
      };
    });
  });

  ipcMain.handle('cli-console:chromosomes', async (event, windowId) => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    try {
      return await listChromosomes(typeof windowId === 'string' ? windowId : null);
    } catch {
      return [];
    }
  });

  // The page is sandboxed, so the clipboard goes through here, for this window only.
  ipcMain.handle('cli-console:clipboard-write', (event, text) => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    const value = String(text ?? '');
    if (value.length > 8 * 1024 * 1024) throw new Error('That is too much text to copy');
    clipboard.writeText(value);
    return { length: value.length };
  });

  ipcMain.handle('cli-console:clipboard-read', event => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    return clipboard.readText();
  });

  ipcMain.handle('cli-console:run', (event, line) => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    return startRun(line);
  });

  ipcMain.handle('cli-console:cancel', (event, runId) => {
    if (!isConsoleSender(event)) throw new Error('Not the command-line console');
    if (activeRun && activeRun.runId === runId) {
      activeRun.controller.abort(new Error('Stopped from the console'));
      return { cancelled: true };
    }
    return { cancelled: false };
  });

  return { openCliConsoleWindow, startRun, isConsoleSender };
}

module.exports = { registerCliConsole, BLOCKED_OPTIONS };
