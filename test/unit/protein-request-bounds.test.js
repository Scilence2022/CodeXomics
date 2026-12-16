/* eslint-disable no-new-func */
/**
 * protein_auto_complex_02 timed out with get_uniprot_entry and
 * analyze_interpro_domains still running in round 3. Their requests used a
 * bare fetch(), and the InterProScan poll alone allowed five minutes — the
 * length of the whole test — so the round never returned a result.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const SERVICE_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/ProteinService.js');

function loadProteinService() {
  const code = fs.readFileSync(SERVICE_PATH, 'utf-8').replace('window.ProteinService = ProteinService;', '');
  return new Function(`${code}; return ProteinService;`)();
}

function loadChatManagerMethod(signature) {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/ChatManager.js'), 'utf8');
  const start = source.indexOf(`\n  ${signature} {`);
  if (start === -1) throw new Error(`Unable to locate ${signature}`);
  const end = source.indexOf('\n  }\n', start);
  return new Function(`return class Extracted {\n${source.slice(start + 1, end + 4)}\n}`)();
}

/** A fetch that never answers until its signal aborts, like a stalled connection. */
function stalledFetch() {
  return vi.fn(
    (_url, { signal } = {}) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })
  );
}

const text = body => ({ ok: true, status: 200, statusText: 'OK', text: async () => body });

describe('ProteinService.fetchBounded', () => {
  let ProteinService;
  let originalFetch;

  beforeEach(() => {
    ProteinService = loadProteinService();
    ProteinService.REQUEST_TIMEOUT_MS = 30;
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('times out a stalled request', async () => {
    globalThis.fetch = stalledFetch();
    const service = new ProteinService({}, {});

    await expect(service.fetchBounded('https://example.test', { label: 'Probe' })).rejects.toMatchObject({
      name: 'TimeoutError',
      isTimeout: true,
      message: expect.stringContaining('Probe timed out'),
    });
  });

  it('stops when the turn is cancelled', async () => {
    globalThis.fetch = stalledFetch();
    ProteinService.REQUEST_TIMEOUT_MS = 10000;
    const abortController = new AbortController();
    const service = new ProteinService({}, { conversationState: { abortController } });

    const pending = service.fetchBounded('https://example.test', { label: 'Probe' });
    abortController.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError', message: 'Probe cancelled' });
  });

  it('does not send a request once the budget is spent', async () => {
    globalThis.fetch = vi.fn();
    const service = new ProteinService({}, {});

    await expect(service.fetchBounded('https://example.test', { deadline: Date.now() - 1 })).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('reads the body inside the bound', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({ a: 1 }) }));
    const service = new ProteinService({}, {});

    await expect(service.fetchBounded('https://example.test', { bodyAs: 'json' })).resolves.toEqual({
      ok: true,
      status: 200,
      statusText: 'OK',
      body: { a: 1 },
    });
  });

  it('queries all InterPro entry types without a type filter and handles an empty response', async () => {
    const service = new ProteinService({}, {});
    globalThis.fetch = vi.fn(async () => ({ ...text(''), status: 204 }));
    await expect(
      service.searchInterproEntry({ search_term: 'beta-galactosidase', entry_type: 'all' })
    ).resolves.toMatchObject({ success: true, count: 0, results: [] });
    const query = new URL(globalThis.fetch.mock.calls[0][0]).searchParams;
    expect(query.get('search')).toBe('beta-galactosidase');
    expect(query.has('type')).toBe(false);
  });
});

describe('analyze_interpro_domains finishes within its declared timeout', () => {
  let ProteinService;
  let originalFetch;

  beforeEach(() => {
    ProteinService = loadProteinService();
    ProteinService.REQUEST_TIMEOUT_MS = 20;
    ProteinService.INTERPRO_ANALYSIS_TIMEOUT_MS = 200;
    ProteinService.INTERPRO_POLL_INTERVAL_MS = 10;
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('matches the execution timeout in its registry entry', () => {
    const yaml = fs.readFileSync(
      path.join(process.cwd(), 'tools_registry/database/analyze_interpro_domains.yaml'),
      'utf-8'
    );
    expect(yaml).toMatch(new RegExp(`timeout: ${loadProteinService().INTERPRO_ANALYSIS_TIMEOUT_MS}\\b`));
  });

  it('returns a timeout failure while EBI keeps the job queued', async () => {
    globalThis.fetch = vi.fn(async url => (String(url).endsWith('/run') ? text('iprscan5-R1') : text('QUEUED')));
    const service = new ProteinService({}, {});
    const startedAt = Date.now();

    const result = await service.analyzeInterProDomains({ sequence: 'MFTGSIVAIVTPMDEK', applications: ['Pfam'] });

    expect(Date.now() - startedAt).toBeLessThan(1000);
    expect(result).toMatchObject({ success: false, error_type: 'TIMEOUT', job_id: 'iprscan5-R1' });
    expect(result.error).toContain('is still QUEUED');
  });

  it('returns a failure when the submission stalls', async () => {
    globalThis.fetch = stalledFetch();
    const service = new ProteinService({}, {});

    const result = await service.analyzeInterProDomains({ sequence: 'MFTGSIVAIVTPMDEK', applications: ['Pfam'] });

    expect(result).toMatchObject({ success: false, error_type: 'TIMEOUT' });
    expect(result.error).toContain('InterProScan submission timed out');
  });

  it('bounds the UniProt sequence lookup too', async () => {
    globalThis.fetch = stalledFetch();
    const service = new ProteinService({}, {});

    const result = await service.analyzeInterProDomains({ uniprot_id: 'P0A6L2', applications: ['Pfam'] });

    expect(result.success).toBe(false);
    expect(result.error).toContain('UniProt sequence request for P0A6L2 timed out');
  });
});

describe('get_uniprot_entry uses bounded requests', () => {
  const Manager = loadChatManagerMethod('async getUniProtEntry(parameters)');

  it('reads the entry through the protein service', async () => {
    const fetchBounded = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: { primaryAccession: 'P0A6L2', uniProtkbId: 'DAPA_ECOLI', sequence: { length: 292, value: 'MFTG' } },
    }));
    const manager = new Manager();
    manager.services = { protein: { fetchBounded } };

    const result = await manager.getUniProtEntry({ uniprot_id: 'P0A6L2' });

    expect(result).toMatchObject({ success: true, entry_info: { uniprot_id: 'P0A6L2' }, protein_sequence: 'MFTG' });
    expect(fetchBounded).toHaveBeenCalledWith(
      'https://rest.uniprot.org/uniprotkb/P0A6L2.json',
      expect.objectContaining({ bodyAs: 'json' })
    );
  });

  it('returns a failure instead of waiting on a stalled request', async () => {
    const timeout = Object.assign(new Error('UniProt entry request for P0A6L2 timed out after 30 s'), {
      name: 'TimeoutError',
    });
    const manager = new Manager();
    manager.services = { protein: { fetchBounded: vi.fn(async () => Promise.reject(timeout)) } };

    await expect(manager.getUniProtEntry({ uniprot_id: 'P0A6L2' })).resolves.toMatchObject({
      success: false,
      error: timeout.message,
    });
  });
});
