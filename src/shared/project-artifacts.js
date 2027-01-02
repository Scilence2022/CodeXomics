'use strict';

// The version travels with the file, including when a project is reopened or
// moved. Older, unversioned files have unknown lineage and are never inferred
// to be obsolete. A file name is a hint for review, never authority to delete.
class ProjectArtifacts {
  static cleanupInputError({ action, projectId, fileIds }) {
    if (!['delete_file', 'remove_files'].includes(action)) return null;
    if (typeof projectId !== 'string' || !projectId.trim()) return 'Specify projectId for ' + action;
    if (!Array.isArray(fileIds) || !fileIds.length || fileIds.some(id => typeof id !== 'string' || !id.trim())) {
      return 'Specify valid fileIds from list_files for ' + action;
    }
    if (action === 'delete_file' && fileIds.length !== 1) {
      return 'delete_file requires exactly one file ID in fileIds. Review targets before retrying.';
    }
    if (new Set(fileIds).size !== fileIds.length) return 'Specify distinct fileIds from list_files';
    return null;
  }

  static versionedBase(base, artifactId) {
    if (!/^[a-zA-Z0-9_-]{1,96}$/.test(artifactId || '')) throw new Error('Invalid artifact ID');
    const version = Date.now() + '-' + globalThis.crypto.randomUUID().slice(0, 8);
    return base.slice(0, 96) + '__cxv-' + version + '-' + artifactId + '__';
  }

  static identify(path) {
    const name = String(path || '')
      .split(/[\\/]/)
      .pop();
    const match = /^(.+)__cxv-(\d{13}-[0-9a-f]{8})-([a-zA-Z0-9_-]{1,96}?)__(.+)$/.exec(name);
    if (!match) return null;
    const [, base, artifactVersion, artifactId, suffix] = match;
    return {
      artifactId,
      artifactVersion,
      family: base + suffix,
      createdAt: new Date(Number(artifactVersion.slice(0, 13))).toISOString(),
    };
  }

  // Expand a display name only against the already selected, load-pinned
  // tab. Never choose a target, guess a version or rewrite an asserted ID.
  static resolveGenomeName(expected, windowId, windows = []) {
    const target = windows.find(tab => tab.windowId === windowId);
    if (!target?.loadId || target.documentKind || target.savedSummary || /__cxv-/i.test(expected)) return expected;
    const family = this.identify(target.genomeName)?.family;
    const extension = family?.match(/\.(gbk?|gbff|genbank)$/i)?.[0];
    if (!extension || !target.genomeName.endsWith('__' + extension)) return expected;
    const stem = family.slice(0, -extension.length).toLowerCase();
    const key = expected.toLowerCase();
    if (key !== stem && key !== family.toLowerCase()) return expected;

    const ambiguous = windows.some(tab => {
      if (tab === target || tab.documentKind || !tab.genomeName) return false;
      const name = this.identify(tab.genomeName)?.family || tab.genomeName;
      const other = name.toLowerCase();
      return other === key || other === stem || other.replace(/\.[^.]+$/, '') === stem;
    });
    return ambiguous ? expected : target.genomeName;
  }

  static index(files) {
    const groups = new Map();
    const index = new Map();
    for (const file of files) {
      const info = this.identify(file.path || file.name);
      if (!info) continue;
      const key = JSON.stringify([file.folder, info.family]);
      if (!groups.has(key)) groups.set(key, []);
      const record = { ...info, fileId: file.id, status: 'current' };
      groups.get(key).push(record);
      index.set(file.id, record);
    }
    for (const versions of groups.values()) {
      versions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      for (let i = 0; i < versions.length; i++) {
        const version = versions[i];
        if (version.createdAt < versions[0].createdAt) version.status = 'historical';
        if (versions[i + 1]?.createdAt < version.createdAt) version.previousVersion = versions[i + 1].artifactVersion;
      }
    }
    return index;
  }

  static linked(file, record, source) {
    return (
      (source.projectFileId && source.projectFileId === file.id) ||
      (file.path && file.path === source.filePath) ||
      (record &&
        source.artifactId === record.artifactId &&
        (!source.artifactVersion || source.artifactVersion === record.artifactVersion))
    );
  }
}

if (typeof window !== 'undefined') window.ProjectArtifacts = ProjectArtifacts;
if (typeof module !== 'undefined' && module.exports) module.exports = ProjectArtifacts;
