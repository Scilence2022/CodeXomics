'use strict';
const cp = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const asar = require('@electron/asar');
const yaml = require('js-yaml');

function waitForDevToolsPort(child, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for packaged DevTools port.\n${stderr.slice(-800)}`));
    }, timeoutMs);
    child.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8');
      const match = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/\S+/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(
        new Error(`Packaged app exited before DevTools opened (code=${code}, signal=${signal}).\n${stderr.slice(-800)}`)
      );
    });
  });
}

async function waitForRendererTarget(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const target = targets.find(
          entry => entry.url && entry.url.includes('/renderer/index.html') && entry.webSocketDebuggerUrl
        );
        if (target) {
          return target;
        }
      }
    } catch {
      // Retry until the CDP HTTP server starts serving targets.
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Timed out waiting for packaged renderer target (/renderer/index.html).');
}

async function evaluateInTarget(wsUrl, expression, timeoutMs = 5000) {
  const ws = new WebSocket(wsUrl);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out opening CDP page socket.')), timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', error => {
        clearTimeout(timer);
        reject(error);
      });
    });
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out evaluating packaged renderer state.')), timeoutMs);
      ws.addEventListener('message', event => {
        const payload = JSON.parse(String(event.data));
        if (payload.id !== 1) return;
        clearTimeout(timer);
        if (payload.error || payload.result?.exceptionDetails) {
          reject(new Error(JSON.stringify(payload.error || payload.result.exceptionDetails)));
        } else {
          resolve(payload.result?.result?.value);
        }
      });
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true },
        })
      );
    });
  } finally {
    ws.close();
  }
}

async function checkPackagedApp(binary) {
  if (!binary) {
    throw new Error('Usage: node scripts/check-packaged-app.cjs <packaged-executable-path>');
  }
  const executablePath = path.resolve(binary);
  const resources = process.platform === 'darwin' ? '../Resources' : 'resources';
  const archive = path.resolve(path.dirname(executablePath), resources, 'app.asar');
  const files = new Set(asar.listPackage(archive).map(name => name.replaceAll('\\', '/').replace(/^\//, '')));
  const skills = yaml.load(await fs.readFile(path.resolve(__dirname, '../.agent/skills/SKILL_REGISTRY.yaml'), 'utf8'));
  const shipped = [
    'src/main.js',
    'src/preload.js',
    'src/renderer/index.html',
    'src/shared/genome-file-formats.js',
    'src/main/search-index.js',
    'tools_registry/generated/tool-registry-manifest.json',
    '.agent/skills/SKILL_REGISTRY.yaml',
    ...skills.skills.map(skill => '.agent/skills/' + skill.file),
  ];
  for (const name of shipped) {
    if (!files.has(name)) {
      throw new Error('Missing packaged file ' + name);
    }
  }

  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-pack-'));
  const env = {
    ...process.env,
    HOME: profile,
    XDG_CONFIG_HOME: profile,
    CODEXOMICS_CLI_DIR: path.join(profile, 'cli'),
    NODE_ENV: 'test',
    CODEXOMICS_E2E: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;

  let child;
  try {
    const fixture = path.join(profile, 'test.fas');
    await fs.writeFile(fixture, '>offline example\nACGT\n>10 ten\nAA\n>2 two\nCC\n');
    child = cp.spawn(
      executablePath,
      [
        '--remote-debugging-port=0',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-background-networking',
        '--user-data-dir=' + profile,
        fixture,
      ],
      { env, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const port = await waitForDevToolsPort(child);
    const target = await waitForRendererTarget(port);
    const deadline = Date.now() + 20000;
    let state = null;
    while (Date.now() < deadline) {
      state = await evaluateInTarget(
        target.webSocketDebuggerUrl,
        `(() => ({
          seq: window.genomeBrowser?.currentSequence?.offline || null,
          actionReady: Boolean(window.genomeBrowser?.actionManager),
          titles: Object.values(window.genomeBrowser?.fastaRecords || {}).sort((a,b) => a.line-b.line).map(r=>r.title)
        }))()`
      ).catch(() => null);
      if (
        state?.seq === 'ACGT' &&
        state?.actionReady &&
        state.titles.join('|') === 'offline example|10 ten|2 two'
      ) {
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (state?.seq !== 'ACGT' || !state?.actionReady || state.titles.join('|') !== 'offline example|10 ten|2 two') {
      throw new Error('Packaged app failed startup verification: ' + JSON.stringify(state));
    }
    console.log('Verified ' + shipped.length + ' packaged paths, startup and local FASTA import.');
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise(resolve => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    await fs.rm(profile, { recursive: true, force: true });
  }
}

if (require.main === module) {
  checkPackagedApp(process.argv[2]).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { checkPackagedApp };
