const { spawn } = require('node:child_process');
const token = 'synthetic-marketplace-admin-token';
async function startServer(dataDir, publishersFile) {
  const child = spawn(process.execPath, ['packages/marketplace-server/plugin-marketplace-server.js'], {
    env: {
      ...process.env,
      CODEXOMICS_MARKETPLACE_PUBLISHERS: publishersFile || '',
      PORT: '0',
      CODEXOMICS_MARKETPLACE_HOST: '127.0.0.1',
      CODEXOMICS_MARKETPLACE_DATA_DIR: dataDir,
      CODEXOMICS_MARKETPLACE_ADMIN_TOKEN: token,
      CODEXOMICS_MARKETPLACE_ADMIN_ID: 'fixture-admin',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let log = '';
      const timeout = setTimeout(() => reject(new Error(`Marketplace did not start: ${log}`)), 5000);
      child.stdout.on('data', chunk => {
        log += chunk;
        const match = /Server running on (http:\/\/127\.0\.0\.1:\d+)/.exec(log);
        if (match) {
          clearTimeout(timeout);
          resolve(`${match[1]}/api/v1`);
        }
      });
      child.stderr.on('data', chunk => {
        log += chunk;
      });
      child.once('error', error => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('exit', code => {
        clearTimeout(timeout);
        reject(new Error(`Marketplace exited (${code}): ${log}`));
      });
    });
    return { child, endpoint };
  } catch (error) {
    child.kill();
    throw error;
  }
}

module.exports = { startServer, token };
