// @vitest-environment node
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const https = require('node:https');
const { registerDownloadsIpcHandlers } = require('../../src/main/ipc-downloads');
const Files = require('../../src/renderer/modules/chat/services/WorkspaceFileService');

let root;
let get;
let download;
let cancel;
let write;
const failure = code => Object.assign(new Error(code), { code });

function respond(result) {
  return (_url, _options, resolve) => {
    const request = new EventEmitter();
    request.setTimeout = vi.fn();
    queueMicrotask(() => {
      if (result instanceof Error) request.emit('error', result);
      else resolve({ statusCode: 200, headers: {}, complete: true, destroy() {}, ...result });
    });
    return request;
  };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-download-'));
  get = vi.spyOn(https, 'get');
  const handlers = new Map();
  const event = { sender: new EventEmitter() };
  const requestId = randomUUID();
  write = vi.fn(async (target, transfer, _, { commit }) => {
    const temp = target + '.tmp';
    const handle = await fs.open(temp, 'wx');
    try {
      await transfer(handle);
      await handle.close();
      await commit(() => fs.rename(temp, target));
    } finally {
      await handle.close();
      await fs.rm(temp, { force: true });
    }
  });
  registerDownloadsIpcHandlers({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    app: { getPath: () => root },
    writeFileAtomically: write,
    withFileWriteLock: (_, fn) => fn(),
    assertWriteDeadline: deadline => {
      if (Date.now() >= deadline) throw new Error('Deadline elapsed');
    },
  });
  globalThis.window = {
    electronAPI: {
      approveWorkingDirectory: async () => ({ success: true, path: root }),
      downloadInternetFile: opts => handlers.get('download-internet-file')(event, { ...opts, requestId }),
    },
  };
  download = commitNotAfter =>
    Files.downloadInternetFile(
      {},
      {
        url: 'https://example.org/file.json',
        destinationPath: root,
        __executionContext: { commitNotAfter },
      }
    );
  cancel = () => handlers.get('cancel-internet-download')(event, requestId);
});

afterEach(async () => {
  vi.restoreAllMocks();
  delete globalThis.window;
  await fs.rm(root, { recursive: true, force: true });
});

it('preserves both address errors through ChatBox and stops after one retry', async () => {
  get.mockImplementation(respond(new AggregateError([failure('ETIMEDOUT'), failure('ENETUNREACH')])));
  const result = await download();
  expect(result).toMatchObject({
    success: false,
    errorCode: 'DOWNLOAD_SOURCE_FAILED',
    error: expect.stringMatching(/ETIMEDOUT.*ENETUNREACH/),
  });
  expect(get).toHaveBeenCalledTimes(2);
  expect(await fs.readdir(root)).toEqual([]);
});

it('restarts a broken stream without publishing partial data or double counting bytes', async () => {
  get
    .mockImplementationOnce(
      respond({
        [Symbol.asyncIterator]: async function* () {
          yield Buffer.from('partial');
          throw failure('ECONNRESET');
        },
      })
    )
    .mockImplementationOnce(
      respond({
        [Symbol.asyncIterator]: async function* () {
          yield Buffer.from('ok');
        },
      })
    );
  const result = await download();
  expect(result).toMatchObject({ success: true, fileSize: 2 });
  expect(await fs.readFile(result.filePath, 'utf8')).toBe('ok');
  expect(write).toHaveBeenCalledTimes(2);
});

it.each([
  [failure('ENOTFOUND'), /DNS.*ENOTFOUND/],
  [failure('CERT_HAS_EXPIRED'), /CERT_HAS_EXPIRED/],
  [{ statusCode: 429, statusMessage: 'Too Many Requests' }, /HTTP Error: 429/],
])('reports permanent or HTTP failures without replaying the request', async (error, pattern) => {
  get.mockImplementation(respond(error));
  expect(await download()).toMatchObject({
    errorCode: 'DOWNLOAD_SOURCE_FAILED',
    error: expect.stringMatching(pattern),
  });
  expect(get).toHaveBeenCalledTimes(1);
});

it('does not retry when the deadline cannot accommodate the delay', async () => {
  get.mockImplementation(respond(failure('ETIMEDOUT')));
  expect(await download(Date.now() + 450)).toMatchObject({ error: expect.stringMatching(/timeout.*ETIMEDOUT/i) });
  expect(get).toHaveBeenCalledTimes(1);
});

it('honors cancellation while waiting to retry', async () => {
  get.mockImplementation(respond(failure('EAI_AGAIN')));
  const pending = download();
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  cancel();
  expect(await pending).toMatchObject({ success: false, error: 'Download cancelled' });
  expect(get).toHaveBeenCalledTimes(1);
});

it('keeps file failures separate from source errors', async () => {
  write.mockRejectedValue(Object.assign(failure('ENOSPC'), { syscall: 'write' }));
  const result = await download();
  expect(result.error).toMatch(/file operation.*ENOSPC/);
  expect(result.errorCode).not.toBe('DOWNLOAD_SOURCE_FAILED');
  expect(write).toHaveBeenCalledTimes(1);
  expect(get).not.toHaveBeenCalled();
});
