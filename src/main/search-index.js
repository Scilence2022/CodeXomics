'use strict';
const { parentPort, isMainThread } = require('node:worker_threads');
const fs = require('node:fs/promises');
const path = require('node:path');

// A disposable per-chat index. Reconcile membership before every query, including
// after a project switch. No plaintext snippets survive worker shutdown.
class SearchIndex {
  constructor() {
    const { DatabaseSync } = require('node:sqlite');
    this.db = new DatabaseSync(':memory:');
    this.db.exec(
      "CREATE VIRTUAL TABLE passages USING fts5(id UNINDEXED, title, page UNINDEXED, pageStart UNINDEXED, body, tokenize='unicode61')"
    );
    this.versions = new Map();
  }
  remove(id) {
    this.db.prepare('DELETE FROM passages WHERE id=?').run(id);
    this.versions.delete(id);
    this.lastSearch = null;
  }
  add(id, title, pages, version) {
    this.remove(id);
    const insert = this.db.prepare('INSERT INTO passages VALUES(?,?,?,?,?)');
    let left = 1500000;
    let truncated = false;
    for (const [i, page] of pages.entries()) {
      const length = Math.min(left, page.length);
      // 320 UTF-16 units of overlap cover every accepted exact query at a chunk boundary.
      for (let j = 0; j < length; j += 1100) {
        insert.run(id, title, i + 1, j, page.slice(j, Math.min(j + 1420, length)));
        if (j + 1420 >= length) break;
      }
      left -= length;
      if (length < page.length) {
        truncated = true;
        break;
      }
    }
    this.versions.set(id, version);
    return truncated;
  }
  search(query) {
    const terms = [...new Set(query.match(/[\p{L}\p{N}_]+/gu) || [])].slice(0, 12);
    // Pagination reuses only the last bounded result. run() checks file versions first.
    if (this.lastSearch?.query === query) return this.lastSearch.rows;
    // Keep only rowids while grouping, never sort the entire corpus of passage bodies.
    const exact = this.db
      .prepare(
        `
      WITH hits AS MATERIALIZED (
        SELECT rowid AS rid, id, instr(lower(body),lower(?1)) AS bodyHit,
               instr(lower(title),lower(?1)) AS titleHit FROM passages
      ), best AS (
        SELECT id, min(CASE WHEN bodyHit THEN rid END) AS bodyRow,
          min(CASE WHEN titleHit THEN rid END) AS titleRow
        FROM hits WHERE bodyHit OR titleHit GROUP BY id
      )
      SELECT p.*, instr(lower(p.body),lower(?1)) AS position FROM best JOIN passages p ON p.rowid = coalesce(bodyRow,titleRow)
      ORDER BY bodyRow IS NULL, p.title, p.id
    `
      )
      .all({ '?1': query });
    const ranked =
      terms.length && exact.length < this.versions.size
        ? this.db
            .prepare(
              `
          WITH scored AS MATERIALIZED (
            SELECT rowid AS rid, id, bm25(passages) AS score FROM passages WHERE passages MATCH ?
          ), ranked AS (
            SELECT *, row_number() OVER (PARTITION BY id ORDER BY score,rid) AS n FROM scored
          )
          SELECT p.* FROM ranked r JOIN passages p ON p.rowid = r.rid
          WHERE r.n=1 ORDER BY r.score,p.title,p.id
        `
            )
            .all(terms.map(t => '"' + t + '"').join(' OR '))
        : [];
    const rows = new Map();
    for (const row of [...exact, ...ranked]) {
      if (rows.has(row.id)) continue;
      // SQLite counts code points, whereas String.slice uses UTF-16 units.
      const hit = {
        id: row.id,
        title: row.title,
        page: row.page,
        pageStart: row.pageStart,
        text: row.body,
        kind: 'document passage',
        matchField: row.position ? 'body' : row.position === 0 ? 'title' : 'terms',
      };
      if (row.position) {
        hit.matchStart = Array.from(row.body)
          .slice(0, row.position - 1)
          .join('').length;
        hit.matchEnd = hit.matchStart + query.length;
      }
      rows.set(row.id, hit);
    }
    this.lastSearch = { query, rows: [...rows.values()] };
    return this.lastSearch.rows;
  }
  async semantic(query, model) {
    // Interleave documents before applying the batch cap. Only loopback is
    // permitted here, even when the KB uses a hosted embedding provider.
    const passages = this.db
      .prepare(
        `SELECT *,row_number() OVER (PARTITION BY id ORDER BY rowid) AS position
      FROM passages ORDER BY position,id LIMIT 48`
      )
      .all();
    if (!passages.length) return [];
    const response = await fetch('http://127.0.0.1:11434/api/embed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
      body: JSON.stringify({ model, input: [query, ...passages.map(p => p.title + '\n' + p.body)] }),
    });
    if (!response.ok) throw Error('Embedding unavailable');
    const { embeddings } = await response.json();
    if (embeddings.length !== passages.length + 1) throw Error('Missing embeddings');
    const [target, ...vectors] = embeddings;
    const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
    const ranked = vectors.map((v, i) => ({
      score: dot(v, target) / Math.sqrt(dot(v, v) * dot(target, target)),
      row: passages[i],
    }));
    const selected = new Map();
    for (const { row, score } of ranked.sort((a, b) => b.score - a.score)) {
      if (score >= 0.4 && !selected.has(row.id)) {
        selected.set(row.id, {
          id: row.id,
          title: row.title,
          page: row.page,
          text: row.body,
          kind: 'semantic passage',
        });
      }
    }
    return [...selected.values()].slice(0, 6);
  }
  async run({ files, query, embedding }) {
    const issues = [];
    for (const id of this.versions.keys()) if (!files.some(f => f.id === id)) this.remove(id);
    for (const { id, file } of files) {
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size > 25000000 || (await fs.realpath(file)) !== file) {
          throw new Error('Unavailable');
        }
        const version = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        if (this.versions.get(id)?.version !== version) {
          const parsed = await require('./document-reader').extractDocumentFromFile(file);
          const state = { version };
          state.partial = this.add(
            id,
            path.basename(file),
            parsed.pages?.length ? parsed.pages : [parsed.fullText || ''],
            state
          );
          state.empty = !parsed.fullText?.trim();
        }
        const state = this.versions.get(id);
        if (state.partial || state.empty) issues.push(id + ' truncated or unreadable');
      } catch {
        this.remove(id);
        issues.push(id + ' unavailable');
      }
    }
    let semantic = [];
    if (embedding) {
      try {
        semantic = await this.semantic(query, embedding);
      } catch {
        issues.push('Local embeddings unavailable. Keyword results only.');
      }
    }
    const rows = this.search(query);
    const states = [...this.versions.values()];
    const readable = states.filter(state => !state.empty).length;
    return {
      rows: rows.map(row => ({ ...row, fileRevision: this.versions.get(row.id).version })),
      semantic: semantic.map(row => ({ ...row, fileRevision: this.versions.get(row.id).version })),
      issues,
      coverage: {
        authorized: files.length,
        readable,
        failed: files.length - readable,
        truncated: states.filter(state => state.partial).length,
        matched: new Set([...rows, ...semantic].map(row => row.id)).size,
      },
    };
  }
}
if (!isMainThread && require.main === module) {
  const index = new SearchIndex();
  let queue = Promise.resolve();
  parentPort.on('message', job => {
    queue = queue
      .then(() => index.run(job))
      .then(result => parentPort.postMessage({ ...result, id: job.id }))
      .catch(() => parentPort.postMessage({ id: job.id, error: 'Index failed' }));
  });
}
module.exports = { SearchIndex };
