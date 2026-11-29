// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { getCliControlPaths } = require('../../src/shared/cli-control-paths.js');

describe('getCliControlPaths', () => {
  it('defaults to a socket and token under ~/.codexomics', () => {
    expect(getCliControlPaths({ env: {}, platform: 'darwin', homedir: '/Users/x' })).toEqual({
      dir: '/Users/x/.codexomics',
      tokenPath: '/Users/x/.codexomics/cli-token',
      socketPath: '/Users/x/.codexomics/cli.sock',
    });
  });

  it('honours CODEXOMICS_CLI_DIR', () => {
    const paths = getCliControlPaths({ env: { CODEXOMICS_CLI_DIR: '/srv/cx' }, platform: 'linux', homedir: '/h' });
    expect(paths).toMatchObject({ dir: '/srv/cx', tokenPath: '/srv/cx/cli-token', socketPath: '/srv/cx/cli.sock' });
  });

  it('moves only the socket when the directory would overflow a Unix socket address', () => {
    const dir = `/data/${'d'.repeat(120)}`;
    const paths = getCliControlPaths({ env: { CODEXOMICS_CLI_DIR: dir }, platform: 'darwin', tmpdir: '/var/t' });
    expect(paths.tokenPath).toBe(`${dir}/cli-token`);
    expect(paths.socketPath).toMatch(/^\/var\/t\/codexomics-cli-[0-9a-f]{16}\.sock$/);
    expect(Buffer.byteLength(paths.socketPath)).toBeLessThan(104);
  });

  it('uses a per-directory named pipe on Windows', () => {
    const a = getCliControlPaths({ env: {}, platform: 'win32', homedir: 'C:\\Users\\a' });
    const b = getCliControlPaths({ env: {}, platform: 'win32', homedir: 'C:\\Users\\b' });
    expect(a.tokenPath).toBe('C:\\Users\\a\\.codexomics\\cli-token');
    expect(a.socketPath).toMatch(/^\\\\\.\\pipe\\codexomics-cli-[0-9a-f]{16}$/);
    expect(a.socketPath).not.toBe(b.socketPath);
    expect(getCliControlPaths({ env: {}, platform: 'win32', homedir: 'c:\\users\\A' }).socketPath).toBe(a.socketPath);
  });
});
