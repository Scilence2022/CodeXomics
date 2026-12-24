'use strict';

// Optional portable project-folder mirror for project-scoped Knowledge Base entries,
// plus Markdown (YAML frontmatter) and BibTeX export formatters.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const KNOWLEDGE_DIR_NAME = '.codexomics-knowledge';

function yamlEscape(val) {
  const s = String(val ?? '');
  if (/[:#\n\r"'[\]{},&*?|>!%@`]|^\s|\s$/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

function formatEntryMarkdown(entry) {
  const fm = [
    '---',
    `id: ${yamlEscape(entry.id)}`,
    `title: ${yamlEscape(entry.title || '')}`,
    `scope: ${yamlEscape(entry.scope || 'project')}`,
    `domain: ${yamlEscape(entry.domain || 'unclassified')}`,
    `entryType: ${yamlEscape(entry.entryType || entry.category || 'general')}`,
    `status: ${yamlEscape(entry.status || 'verified')}`,
    `importance: ${entry.importance ?? 3}`,
    `injectionPolicy: ${yamlEscape(entry.injectionPolicy || 'auto')}`,
    `version: ${entry.version || 1}`,
  ];
  if (Array.isArray(entry.projectIds) && entry.projectIds.length) {
    fm.push(`projectIds: [${entry.projectIds.map(yamlEscape).join(', ')}]`);
  }
  if (Array.isArray(entry.tags) && entry.tags.length) {
    fm.push(`tags: [${entry.tags.map(yamlEscape).join(', ')}]`);
  }
  if (entry.provenance && Object.keys(entry.provenance).length) {
    fm.push(`provenance: ${JSON.stringify(entry.provenance)}`);
  }
  fm.push(`createdAt: ${yamlEscape(entry.createdAt || '')}`);
  fm.push(`updatedAt: ${yamlEscape(entry.updatedAt || '')}`);
  fm.push('---', '');

  const body = [];
  if (entry.title) body.push(`# ${entry.title}`, '');
  if (entry.summary && entry.summary !== entry.content) {
    body.push(`> ${entry.summary}`, '');
  }
  body.push(entry.content || '', '');
  return fm.join('\n') + body.join('\n');
}

function formatEntriesBibtex(entries = []) {
  const blocks = [];
  for (const entry of entries) {
    const prov = entry.provenance || {};
    const isLit =
      entry.entryType === 'literature' ||
      entry.entryType === 'webpage' ||
      Boolean(prov.doi || prov.entityType === 'doi' || prov.entityType === 'pmid' || prov.url);
    if (!isLit) continue;
    const key = String(prov.entityId || entry.id || 'ref').replace(/[^A-Za-z0-9_-]/g, '_');
    const year = String(entry.createdAt || new Date().toISOString()).slice(0, 4);
    const lines = [
      `@misc{${key},`,
      `  title = {${(entry.title || prov.documentTitle || 'Untitled').replace(/[{}]/g, '')}},`,
      `  year = {${year}},`,
    ];
    if (prov.entityType === 'doi' && prov.entityId) {
      lines.push(`  doi = {${prov.entityId}},`);
    }
    if (prov.url) {
      lines.push(`  howpublished = {\\url{${prov.url}}},`);
    }
    if (entry.summary) {
      lines.push(`  note = {${entry.summary.replace(/[{}]/g, '').replace(/\s+/g, ' ')}},`);
    }
    lines.push('}');
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

function safeFileId(id) {
  return String(id || '')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 120);
}

async function resolveProjectFolder(userDataDir, projectId) {
  if (!userDataDir || !projectId) return null;
  try {
    const { ProjectRepository } = require('./project-catalog');
    const repo = new ProjectRepository(userDataDir);
    const catalog = await repo.read();
    const project = catalog?.projects?.[projectId];
    if (!project) return null;
    const rawPath =
      project.projectFilePath || project.xmlFilePath || project.filePath || project.dataFolderPath || null;
    if (!rawPath || typeof rawPath !== 'string') return null;
    const stat = await fs.stat(rawPath).catch(() => null);
    if (!stat) return null;
    return stat.isDirectory() ? rawPath : path.dirname(rawPath);
  } catch {
    return null;
  }
}

async function syncProjectKnowledgeFolder(userDataDir, projectId, entries = []) {
  const folder = await resolveProjectFolder(userDataDir, projectId);
  if (!folder) return { synced: false, reason: 'no_project_folder' };

  const kbDir = path.join(folder, KNOWLEDGE_DIR_NAME);
  await fs.mkdir(kbDir, { recursive: true });

  // The first domain-aware sync must not discard files created by older mixed
  // mirrors or user-authored markdown. Only a v2 index establishes ownership.
  const indexPath = path.join(kbDir, 'index.json');
  const previousBytes = await fs.readFile(indexPath).catch(() => null);
  let previous;
  try {
    previous = previousBytes ? JSON.parse(previousBytes.toString('utf8')) : null;
  } catch {
    previous = null;
  }
  const owned = new Map();
  if (
    previous?.version === 2 &&
    previous.domain === 'knowledge' &&
    previous.projectId === projectId &&
    Array.isArray(previous.entries)
  ) {
    for (const item of previous.entries || []) {
      if (
        item.file === `${safeFileId(item.id)}.md` &&
        item.domain === 'knowledge' &&
        /^[a-f0-9]{64}$/.test(item.sha256 || '')
      ) {
        owned.set(item.file, item.sha256);
      }
    }
  }
  const digest = value => createHash('sha256').update(value).digest('hex');
  const generated = [];
  let preserved = 0;
  // Keep unexpected/edited old content in a dedicated directory before replacing
  // an active filename. This is never included in the managed knowledge index.
  async function preserveFile(name, bytes) {
    const archiveDir = path.join(kbDir, 'legacy-preserved');
    await fs.mkdir(archiveDir, { recursive: true });
    await fs.writeFile(path.join(archiveDir, `${name}.${randomUUID()}.md`), bytes, { flag: 'wx' });
    preserved += 1;
  }
  if (
    previousBytes &&
    (previous?.version !== 2 || previous.domain !== 'knowledge' || previous.projectId !== projectId)
  ) {
    await preserveFile('index.json', previousBytes);
  }
  const present = new Set();
  for (const entry of entries) {
    if (!entry?.id || entry.domain !== 'knowledge' || entry.status === 'archived') continue;
    const fileName = `${safeFileId(entry.id)}.md`;
    present.add(fileName);
    const targetPath = path.join(kbDir, fileName);
    const before = await fs.lstat(targetPath).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (before && !before.isFile()) throw new Error('Knowledge mirror filename is not a regular file');
    if (before) {
      const bytes = await fs.readFile(targetPath);
      if (owned.get(fileName) !== digest(bytes)) await preserveFile(fileName, bytes);
    }
    const markdown = formatEntryMarkdown(entry);
    const tmp = `${targetPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, markdown, 'utf8');
    await fs.rename(tmp, targetPath);
    generated.push({
      id: entry.id,
      file: fileName,
      domain: 'knowledge',
      title: entry.title,
      entryType: entry.entryType,
      status: entry.status,
      updatedAt: entry.updatedAt,
      sha256: digest(markdown),
    });
  }

  // Prune only stale, unchanged files explicitly owned by a domain-aware index.
  // Legacy, unindexed and edited files stay untouched.
  const existing = await fs.readdir(kbDir).catch(() => []);
  for (const name of existing) {
    if (!name.endsWith('.md') || present.has(name)) continue;
    if (!owned.has(name)) {
      preserved += 1;
      continue;
    }
    const filePath = path.join(kbDir, name);
    const stat = await fs.lstat(filePath).catch(() => null);
    if (!stat?.isFile()) {
      preserved += 1;
      continue;
    }
    const bytes = await fs.readFile(filePath);
    if (digest(bytes) === owned.get(name)) await fs.unlink(filePath);
    else preserved += 1;
  }

  const indexPayload = JSON.stringify(
    {
      version: 2,
      domain: 'knowledge',
      projectId,
      syncedAt: new Date().toISOString(),
      count: generated.length,
      entries: generated,
    },
    null,
    2
  );
  const tmpIdx = `${indexPath}.${randomUUID()}.tmp`;
  await fs.writeFile(tmpIdx, indexPayload, 'utf8');
  await fs.rename(tmpIdx, indexPath);

  return { synced: true, directory: kbDir, count: generated.length, preserved };
}

module.exports = {
  KNOWLEDGE_DIR_NAME,
  formatEntryMarkdown,
  formatEntriesBibtex,
  resolveProjectFolder,
  syncProjectKnowledgeFolder,
};
