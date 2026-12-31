'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { isMainFrameAtFile, assertAllowedFileAccess } = require('./security-utils');
const { providers, fullText } = require('./search-providers');
const { getWorkspaceDocumentMetadata, readWorkspaceDocumentTab } = require('./document-reader');

function registerSearch({ ipcMain, app, dialog, turns, store, runStore, findDocumentByContextId, hostManager }) {
  const states = new WeakMap();
  const isChat = event =>
    hostManager.getWorkspaceForChatWebContents(event.sender) &&
    isMainFrameAtFile(event, path.join(__dirname, '../renderer/workspace-chat.html'));
  const settingsPath = () => path.join(app.getPath('userData'), 'workspace-search.json');
  async function settings() {
    try {
      return JSON.parse(await fs.readFile(settingsPath(), 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return {};
    }
  }
  ipcMain.handle('workspace-search:settings', async (event, change) => {
    if (!isMainFrameAtFile(event, path.join(__dirname, '../renderer/index.html'))) {
      throw Error('Settings window required');
    }
    const data = await settings();
    if (change) {
      data.online = change.online === true;
      data.history = change.history === true;
      data.embedding = String(change.embedding || '')
        .trim()
        .slice(0, 120);
      if (change.clear) delete data.key;
      else if (change.key) {
        data.key = require('./secret-store').encryptSecret(change.key.trim());
      }
      const tmp = settingsPath() + '.' + randomUUID();
      await fs.writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
      await fs.rename(tmp, settingsPath());
    }
    return { embedding: data.embedding || '', online: !!data.online, history: !!data.history, hasKey: !!data.key };
  });
  ipcMain.handle('workspace-search:files', async (event, { projectId, action, keys }) => {
    const sender = event.sender;
    if (!isChat(event)) throw Error('Workspace required');
    const old = states.get(sender);
    if (action === 'list') return old?.projectId === projectId ? old.files.map(f => path.basename(f.file)) : [];
    let files = [];
    if (action === 'project') {
      if (!projectId || !Array.isArray(keys) || !keys.length || keys.length > 24) {
        throw Error('Select 1–24 linked files');
      }
      const entries = await require('./workspace-projects').getProjectFileEntries(app.getPath('userData'), projectId);
      const selected = keys.map(key => entries.get(key));
      if (selected.some(entry => !entry)) throw Error('Project files changed');
      const approval = await dialog.showMessageBox({
        type: 'question',
        buttons: ['Cancel', 'Allow search'],
        defaultId: 0,
        cancelId: 0,
        message: 'Let AI search these project files until cleared or closed?',
        detail: selected.map(entry => entry.filePath).join('\n'),
      });
      if (approval.response !== 1) return null;
      files = await Promise.all(
        selected.map(async (entry, i) => ({
          id: 'project-' + (i + 1),
          file: await fs.realpath(
            assertAllowedFileAccess(app, entry.filePath, {
              operation: 'search project document',
              resolvePhysical: true,
              mustExist: true,
            })
          ),
        }))
      );
    }
    if (action === 'choose') {
      const result = await dialog.showOpenDialog({
        title: 'Allow AI search of these files for this project until cleared or closed',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: 'Documents',
            extensions: [
              'pdf',
              'docx',
              'xlsx',
              'pptx',
              'md',
              'txt',
              'csv',
              'tsv',
              'html',
              'json',
              'xml',
              'yaml',
              'rtf',
            ],
          },
        ],
      });
      if (result.canceled) return null;
      if (result.filePaths.length > 24) throw Error('Select up to 24 files');
      files = await Promise.all(
        result.filePaths.map(async (file, i) => ({ id: 'file-' + (i + 1), file: await fs.realpath(file) }))
      );
    }
    if (states.get(sender) !== old || !isChat(event)) throw Error('Search selection changed');
    old?.worker?.terminate();
    // Give ties a stable id independent of the order of the file picker.
    const sorted = [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    sorted.forEach((entry, i) => {
      entry.id = entry.id.split('-')[0] + '-' + (i + 1);
    });
    const state = { files, projectId };
    states.set(sender, state);
    if (!old) sender.once('destroyed', () => states.get(sender)?.worker?.terminate());
    return files.map(f => path.basename(f.file));
  });

  ipcMain.handle('workspace-search:cancel', (event, turnId) => {
    const turn = turns.get(event.sender);
    if (turn?.id === turnId) turn.searchAbort?.abort();
  });
  ipcMain.handle('workspace-search:run', async (event, job) => {
    const sender = event.sender;
    const turn = turns.get(sender);
    if (!turn || turn.id !== job.turnId || turn.delegated || !isChat(event)) throw Error('Unavailable workspace turn');
    turn.searchAbort ??= new AbortController();
    const signal = AbortSignal.any([turn.searchAbort.signal, AbortSignal.timeout(40000)]);
    const check = () => {
      signal.throwIfAborted();
      if (turns.get(sender) !== turn) throw Error('Expired search');
    };
    if (job.checkFile) {
      const state = states.get(sender);
      if (turn.searchMode === 'off' || !state || state !== turn.searchFiles || state.projectId !== turn.searchProject) {
        return false;
      }
      const entry = state.files.find(row => row.id === job.checkFile.id);
      if (!entry) return false;
      try {
        const stat = await fs.lstat(entry.file);
        const version = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        const real = await fs.realpath(entry.file);
        check();
        return (
          state === states.get(sender) && stat.isFile() && real === entry.file && version === job.checkFile.revision
        );
      } catch {
        return false;
      }
    }
    const config = await settings();
    check();
    const query = String(job.query || '').trim();
    if (!query || query.length > 320 || /[\p{Cc}\p{Cf}]/u.test(query)) throw Error('Invalid search query');
    if (turn.searchMode === 'off') throw Error('Search disabled');
    const names = [...new Set(job.sources)].filter(s => typeof s === 'string');
    if (turn.declinedOnline && names.some(s => Object.hasOwn(providers, s) || s === 'fulltext')) {
      throw Error('Online search declined for this turn');
    }
    const issues = [];
    const groups = Object.create(null);
    let fileCoverage;
    const filePage = job.filePage;
    if (
      filePage !== undefined &&
      (!Number.isInteger(filePage) || filePage < 1 || filePage > 3 || names.length !== 1 || names[0] !== 'documents')
    ) {
      throw Error('Invalid file page');
    }
    const tasks = [];
    const add = (name, fn) =>
      tasks.push(
        (async () => {
          try {
            check();
            groups[name] = (await fn()).slice(0, 12).map(r => ({
              ...r,
              title: String(r.title || 'Untitled').slice(0, 350),
              text: String(r.text || '').slice(0, 12000),
            }));
          } catch (e) {
            const reason =
              e.name === 'TimeoutError' ? 'timeout' : e.message?.startsWith('HTTP ') ? e.message : 'unavailable';
            issues.push(name + ' — ' + reason);
          }
        })()
      );
    if (names.includes('analysis')) {
      if (!turn.searchProject || !runStore) issues.push('No bound analysis project');
      else {
        add('analysis', async () => {
          const runs = await runStore.listRuns({ projectId: turn.searchProject, limit: 100 });
          return runs
            .map(r => ({
              id: r.runId,
              title: r.kind + ' · ' + r.createdAt,
              kind: 'analysis summary',
              text: JSON.stringify(r.summary) || '',
            }))
            .filter(r => (r.title + ' ' + r.text).toLowerCase().includes(query.toLowerCase()));
        });
      }
    }
    if (names.includes('history')) {
      if (!config.history || !turn.searchProject) issues.push('history disabled or no bound project');
      else {
        add('history', async () =>
          (await store.searchSessions({ query, projectId: turn.searchProject, limit: 6 })).results.map(r => ({
            id: r.id,
            title: r.title,
            text: r.snippet,
            kind: 'chat excerpt',
          }))
        );
      }
    }
    if (names.includes('documents')) {
      const state = states.get(sender);
      if (state?.files.length && state === turn.searchFiles && state.projectId === turn.searchProject) {
        add('files', async () => {
          const result = await queryWorker(state, query, signal, config.embedding);
          if (state !== states.get(sender)) throw Error('Files changed');
          issues.push(...result.issues);
          fileCoverage = result.coverage;
          if (filePage) {
            const hits = new Map(result.rows.map(row => [row.id, row]));
            for (const row of result.semantic) if (!hits.has(row.id)) hits.set(row.id, row);
            return [...hits.values()].slice((filePage - 1) * 10, filePage * 10);
          }
          if (result.semantic?.length) groups.semantic = result.semantic;
          return result.rows;
        });
      } else if (filePage || !turn.documentTargets.size) issues.push('No files authorized for this project');
      if (!filePage) {
        add('tabs', async () => {
          const rows = [];
          for (const id of turn.documentTargets) {
            check();
            const doc = findDocumentByContextId(id, null, turn);
            if (!doc || getWorkspaceDocumentMetadata(doc).metadataOnly) {
              issues.push('Excluded unavailable or private tab');
              continue;
            }
            try {
              const data = await readWorkspaceDocumentTab(doc, { search: query, maxChars: 60000, cachedOnly: true });
              const match = data.matches?.[0];
              const pos = data.text?.toLowerCase().indexOf(query.toLowerCase()) ?? -1;
              if (match || pos >= 0) {
                rows.push({
                  id,
                  title: data.title || id,
                  page: match?.page,
                  text: match?.snippet || data.text.slice(Math.max(0, pos - 180), pos + 500),
                  kind: 'tab passage',
                });
              }
              if (data.truncated || (!data.text && data.matchCount !== 0)) issues.push('Incomplete tab coverage');
            } catch {
              issues.push('Unreadable tab');
            }
          }
          return rows;
        });
      }
    }
    const remote = names.filter(n => Object.hasOwn(providers, n) || n === 'fulltext');
    if (remote.length) {
      if (!config.online || !['auto', 'deep', 'web', 'literature'].includes(turn.searchMode)) {
        issues.push('Online search disabled');
      } else {
        check();
        const decision = await dialog.showMessageBox({
          signal,
          type: 'question',
          buttons: ['Cancel', 'Send query'],
          defaultId: 0,
          cancelId: 0,
          message:
            'Share this search with ' +
            remote
              .map(
                name =>
                  ({
                    web: 'Brave',
                    related: 'PubMed',
                    fulltext: 'NCBI PubMed Central',
                    preprints: 'Europe PMC',
                    scholar: 'Semantic Scholar',
                  })[name] || name
              )
              .join(', ') +
            '?',
          detail:
            query +
            '\n\nCheck for private identifiers before sending. Retrieved excerpts may be shared with your model provider.',
        });
        check();
        if (turn.declinedOnline || decision.response !== 1) {
          turn.declinedOnline = true;
          issues.push('Online search declined');
        } else {
          for (const name of remote) {
            add(name, async () => {
              if (name === 'fulltext') {
                if (!turn.pmcIds?.has(query)) throw Error('Unknown paper');
                const text = await fullText(query, signal);
                const offset = Math.max(0, Number(job.offset) || 0);
                return [
                  {
                    title: query,
                    pmc: query,
                    url: 'https://pmc.ncbi.nlm.nih.gov/articles/' + query + '/',
                    kind: 'open full text passage',
                    text: text.slice(offset, offset + 4000),
                    offset,
                    hasMore: offset + 4000 < text.length,
                  },
                ];
              }
              const key = name === 'web' && config.key ? require('./secret-store').decryptSecret(config.key) : null;
              if (name === 'web' && !key) {
                issues.push('Brave key missing');
                throw Error('No key');
              }
              const rows = await providers[name](query, signal, key);
              turn.pmcIds ??= new Set();
              for (const row of rows) if (row.pmc) turn.pmcIds.add(row.pmc);
              return rows;
            });
          }
        }
      }
    }
    await new Promise((resolve, reject) => {
      const abort = () => reject(Error('Search stopped'));
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
      Promise.all(tasks)
        .then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', abort));
    });
    check();
    return { groups, issues, fileCoverage };
  });
  return (sender, scope) => ({
    searchProject: scope.searchProject || null,
    searchFiles: states.get(sender),
    searchMode: scope.searchMode || 'local',
  });
}

function queryWorker(state, query, signal, embedding) {
  if (!state.worker) {
    const worker = new Worker(path.join(__dirname, 'search-index.js'));
    worker.on('error', () => {
      if (state.worker === worker) state.worker = null;
    });
    state.worker = worker;
  }
  const worker = state.worker;
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const finish = result => {
      worker.off('message', onMessage);
      worker.off('error', fail);
      worker.off('exit', fail);
      signal.removeEventListener('abort', abort);
      if (result?.rows) resolve(result);
      else reject(Error('File index unavailable'));
    };
    const fail = () => {
      if (state.worker === worker) state.worker = null;
      finish();
    };
    const abort = () => {
      worker.terminate();
      fail();
    };
    const onMessage = result => {
      if (result.id === id) finish(result);
    };
    worker.on('message', onMessage).once('error', fail).once('exit', fail);
    signal.addEventListener('abort', abort, { once: true });
    worker.postMessage({ id, query, files: state.files, embedding });
  });
}
module.exports = { registerSearch };
