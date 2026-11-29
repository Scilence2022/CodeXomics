'use strict';
// @ts-check

/**
 * Where the running app listens for the `codexomics` CLI, shared by both ends.
 *
 * POSIX: a Unix socket inside a 0700 directory (default ~/.codexomics).
 * Windows: a named pipe whose name is derived from that directory, so two
 * users, or two configured directories, never share a pipe.
 * Either way the app writes a per-launch token to `<dir>/cli-token` (0600) and
 * the CLI must present it before any other request.
 */

const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

const CLI_CONTROL_PROTOCOL = 'codexomics-cli/1';
// sockaddr_un.sun_path is 104 bytes on macOS and 108 on Linux, including the NUL.
const MAX_UNIX_SOCKET_PATH_BYTES = 103;

function getCliControlPaths({
  env = process.env,
  platform = process.platform,
  homedir = os.homedir(),
  tmpdir = os.tmpdir(),
} = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const dir = paths.resolve(env.CODEXOMICS_CLI_DIR || paths.join(homedir, '.codexomics'));
  const tokenPath = paths.join(dir, 'cli-token');
  const dirHash = createHash('sha256')
    .update(platform === 'win32' ? dir.toLowerCase() : dir)
    .digest('hex')
    .slice(0, 16);
  if (platform === 'win32') {
    return { dir, tokenPath, socketPath: `\\\\.\\pipe\\codexomics-cli-${dirHash}` };
  }
  let socketPath = paths.join(dir, 'cli.sock');
  // A deep directory would overflow the socket address; keep the token there
  // (it is what grants access) and move only the socket somewhere short.
  if (Buffer.byteLength(socketPath) > MAX_UNIX_SOCKET_PATH_BYTES) {
    socketPath = paths.join(tmpdir, `codexomics-cli-${dirHash}.sock`);
  }
  return { dir, tokenPath, socketPath };
}

module.exports = { getCliControlPaths, CLI_CONTROL_PROTOCOL };
