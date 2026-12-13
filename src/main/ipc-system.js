// @ts-check
const path = require('path');
const fs = require('fs');
const { rememberApprovedDialogPaths, assertAllowedFileAccess } = require('./security-utils');

function registerSystemIpcHandlers({
  ipcMain,
  findBlastExecutable,
  dialog,
  runBlastVersionCheck,
  app,
  isTrustedBlastExecutablePath,
  resolveBlastExecutable,
  BLAST_COMMAND_MAX_TIMEOUT_MS,
  BLAST_COMMAND_DEFAULT_TIMEOUT_MS,
  parseCommandLine,
  getBlastExecutableName,
  getMainGenomeTarget,
}) {
  ipcMain.handle('blast:detect-installation', async () => {
    try {
      const result = await findBlastExecutable();
      return {
        success: true,
        installed: result.found,
        found: result.found,
        message: result.found
          ? `BLAST+ installed successfully (version ${result.version})`
          : 'BLAST+ not found or not installed',
        version: result.version || null,
        path: result.path || null,
        method: result.method || null,
        output: result.output || null,
        error: result.error || null,
      };
    } catch (error) {
      return { success: false, installed: false, found: false, error: error.message };
    }
  });

  ipcMain.handle('blast:select-executable', async () => {
    try {
      const result = await dialog.showOpenDialog(null, {
        title: 'Select BLAST+ Executable',
        properties: ['openFile'],
        filters: process.platform === 'win32' ? [{ name: 'Executable', extensions: ['exe'] }] : undefined,
      });
      rememberApprovedDialogPaths(result);
      return result;
    } catch (error) {
      return { canceled: true, error: error.message };
    }
  });

  ipcMain.handle('blast:verify-executable', async (event, executablePath) => {
    try {
      let safeExecutablePath = null;
      try {
        safeExecutablePath = assertAllowedFileAccess(app, executablePath, {
          operation: 'verify BLAST executable',
          mustExist: true,
        });
      } catch (error) {
        if (isTrustedBlastExecutablePath(executablePath) && fs.existsSync(executablePath)) {
          safeExecutablePath = path.resolve(executablePath);
        } else {
          throw error;
        }
      }
      const result = await runBlastVersionCheck(safeExecutablePath);
      return {
        success: result.found,
        found: result.found,
        version: result.version || null,
        path: safeExecutablePath,
        output: result.output || null,
        error: result.error || null,
      };
    } catch (error) {
      return { success: false, found: false, error: error.message };
    }
  });

  ipcMain.handle('blast:run-command', async (event, options = {}) => {
    try {
      const { execFile } = require('child_process');

      let executableToken = options.executable;
      let args = Array.isArray(options.args) ? options.args.map(arg => String(arg)) : null;
      if (!executableToken || !args) {
        const tokens = parseCommandLine(options.command || '');
        executableToken = tokens[0];
        args = tokens.slice(1);
      }

      if (!executableToken) {
        throw new Error('BLAST command is required');
      }

      const executable = resolveBlastExecutable(app, executableToken, options.blastExecutablePath);
      // Always bound the subprocess. makeblastdb/blastn can stall indefinitely on a
      // slow volume or a malformed input, and an unbounded execFile never settles its
      // promise — which strands the caller (and any benchmark driving it) forever.
      const requestedTimeout = Number(options.timeoutMs);
      const timeout = Number.isFinite(requestedTimeout)
        ? Math.min(Math.max(requestedTimeout, 1000), BLAST_COMMAND_MAX_TIMEOUT_MS)
        : BLAST_COMMAND_DEFAULT_TIMEOUT_MS;
      const execOptions = { maxBuffer: 10 * 1024 * 1024, timeout, killSignal: 'SIGKILL' };

      if (options.workingDirectory) {
        execOptions.cwd = assertAllowedFileAccess(app, options.workingDirectory, {
          operation: 'use BLAST working directory',
          mustExist: true,
        });
      }

      const isVersionCommand = args.includes('-version') || args.includes('--version');
      if (options.localDbPath && !isVersionCommand) {
        const localDbPath = assertAllowedFileAccess(app, options.localDbPath, {
          operation: 'use BLAST database directory',
        });
        if (!fs.existsSync(localDbPath)) {
          fs.mkdirSync(localDbPath, { recursive: true });
        }
        execOptions.env = { ...process.env, BLASTDB: localDbPath };
      }

      return await new Promise(resolve => {
        execFile(executable, args, execOptions, (error, stdout, stderr) => {
          if (error) {
            // execFile reports a timeout kill as `killed` with the killSignal set,
            // which is otherwise indistinguishable from a crash.
            const timedOut = error.killed === true || error.signal === 'SIGKILL';
            resolve({
              success: false,
              timedOut,
              error: timedOut
                ? `BLAST command '${getBlastExecutableName(executable)}' timed out after ${timeout} ms and was terminated`
                : error.message,
              stdout,
              stderr,
              executable,
              args,
            });
            return;
          }

          resolve({
            success: true,
            stdout,
            stderr,
            executable,
            args,
          });
        });
      });
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // IPC handler for BLAST installation check
  ipcMain.on('check-blast-installation', event => {
    console.log('IPC: Checking BLAST installation...');

    // Execute the search
    findBlastExecutable()
      .then(result => {
        if (result.found) {
          event.sender.send('blast-check-result', {
            installed: true,
            message: `BLAST+ installed successfully (version ${result.version})`,
            version: result.version,
            path: result.path,
            output: result.output,
          });
        } else {
          event.sender.send('blast-check-result', {
            installed: false,
            message: 'BLAST+ not found or not installed',
            error: result.error,
          });
        }
      })
      .catch(error => {
        event.sender.send('blast-check-result', {
          installed: false,
          message: 'Error checking BLAST+ installation',
          error: error.message,
        });
      });
  });

  // IPC handler for system requirements check
  ipcMain.on('system-requirements-check', event => {
    console.log('IPC: Checking system requirements...');
    const os = require('os');
    const { exec } = require('child_process');

    const systemInfo = {
      platform: os.platform(),
      arch: os.arch(),
      release: os.release(),
      nodeVersion: process.version,
      totalMemory: (os.totalmem() / 1024 ** 3).toFixed(2) + ' GB',
      freeMemory: (os.freemem() / 1024 ** 3).toFixed(2) + ' GB',
      cpus: os.cpus().length,
    };

    // Check disk space
    exec('df -h /', (error, stdout, stderr) => {
      if (!error && stdout) {
        const lines = stdout.split('\n');
        if (lines.length > 1) {
          const diskInfo = lines[1].split(/\s+/);
          systemInfo.diskSpace = {
            total: diskInfo[1],
            used: diskInfo[2],
            available: diskInfo[3],
            usage: diskInfo[4],
          };
        }
      }

      event.sender.send('system-requirements-result', {
        systemInfo: systemInfo,
        requirements: {
          minimumMemory: '4 GB',
          recommendedMemory: '8 GB',
          minimumDiskSpace: '1 GB',
          supportedPlatforms: ['Windows', 'macOS', 'Linux'],
        },
        status: {
          memoryOk: parseFloat(systemInfo.totalMemory) >= 4,
          platformSupported: ['win32', 'darwin', 'linux'].includes(os.platform()),
        },
      });
    });
  });

  // IPC handler for focusing main window
  ipcMain.on('focus-main-window', () => {
    console.log('IPC: Focusing main window...');
    const targetWindow = getMainGenomeTarget();
    if (targetWindow && !targetWindow.isDestroyed()) {
      targetWindow.focus();
      targetWindow.show();
    }
  });
}

module.exports = { registerSystemIpcHandlers };
