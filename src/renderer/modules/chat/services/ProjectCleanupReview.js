'use strict';

const cleanupArtifacts =
  typeof module !== 'undefined' && module.exports
    ? require('../../../../shared/project-artifacts')
    : window.ProjectArtifacts;

// Inspect live metadata locally. Nothing in the review (including titles and
// paths) is copied into model arguments or accepted from model approval flags.
class ProjectCleanupReview {
  static preflight(chat, batch) {
    let error = null;
    for (const tool of batch) {
      if (!this.applies(tool) || chat.services?.execution?.isRecordingOnly?.(tool.tool_name)) continue;
      tool.requiresIntentApproval = true;
      tool.confirmIntent = true;
      if (tool.tool_name === 'manage_project' && !chat.toolParametersContainReferences(tool.parameters)) {
        error ||= cleanupArtifacts.cleanupInputError(tool.parameters);
      }
    }
    return error;
  }

  static applies(tool) {
    return (
      (tool.tool_name === 'manage_project' && ['delete_file', 'remove_files'].includes(tool.parameters?.action)) ||
      (tool.tool_name === 'kb_archive' && !tool.parameters?.restore)
    );
  }

  static async inventory(chat, projectId, signal) {
    const files = [];
    let offset = 0;
    const deadline = Date.now() + 25000;
    do {
      signal.throwIfAborted();
      const page = await chat.manageProject({
        action: 'list_files',
        projectId,
        limit: 100,
        offset,
        __executionContext: { signal, requestDeadline: deadline },
      });
      if (!page?.success || page.projectId !== projectId || !Array.isArray(page.items)) {
        throw new Error('Cannot verify the active project file list.');
      }
      files.push(...page.items);
      if (page.nextOffset == null) {
        if (page.total != null && page.total !== files.length) throw new Error('Incomplete project inventory.');
        break;
      }
      if (page.nextOffset !== files.length || page.nextOffset <= offset || Date.now() >= deadline) {
        throw new Error('The project file list changed or could not be checked in time.');
      }
      offset = page.nextOffset;
    } while (offset > 0);
    if (new Set(files.map(file => file.id)).size !== files.length) throw new Error('Ambiguous project file IDs.');
    return files;
  }

  static async knowledgeLinks(chat, projectId, signal) {
    const guard = chat._checkKnowledgeBaseAvailable?.();
    if (
      !guard?.ok ||
      guard.settings.knowledgeBaseScope === 'global_only' ||
      typeof window.electronAPI?.listLongTermMemories !== 'function'
    ) {
      return [];
    }
    const entries = [];
    const deadline = Date.now() + 10000;
    let page;
    do {
      signal.throwIfAborted();
      page = await window.electronAPI.listLongTermMemories({
        domain: 'knowledge',
        scopeMode: 'project_only',
        projectId,
        artifactLinksOnly: true,
        limit: 500,
        offset: entries.length,
      });
      if (!page?.success || !Array.isArray(page.memories) || Date.now() >= deadline) {
        throw new Error('Could not verify project knowledge links.');
      }
      entries.push(...page.memories);
    } while (page.memories.length === 500);
    return entries;
  }

  static async prepare(chat, batch, message, signal) {
    const changes = batch.filter(
      tool => this.applies(tool) && !chat.services?.execution?.isRecordingOnly?.(tool.tool_name)
    );
    if (!changes.length) return;
    const bound = chat.getBoundProjectId();
    const fileChanges = changes.filter(tool => tool.tool_name === 'manage_project');
    const projectId = bound || fileChanges[0]?.parameters.projectId;
    const protect =
      /清理|保留|旧的?|老的?|历史|过时|\b(?:clean\s*up|keep|preserve|old|obsolete|outdated|previous|superseded)\b/i.test(
        message
      );
    if (fileChanges.some(tool => !projectId || tool.parameters.projectId !== projectId)) {
      throw new Error('Review cleanup in the project that owns the files.');
    }
    for (const tool of fileChanges) {
      const error = cleanupArtifacts.cleanupInputError(tool.parameters);
      if (error) throw new Error(error);
    }
    const targets = fileChanges.flatMap(tool => tool.parameters.fileIds);
    if (new Set(targets).size !== targets.length) throw new Error('The cleanup contains duplicate targets.');
    const files = projectId && (targets.length || protect) ? await this.inventory(chat, projectId, signal) : [];
    const entries = [];
    for (const tool of changes) {
      if (tool.tool_name !== 'kb_archive') continue;
      signal.throwIfAborted();
      const result = await chat.kbGet({ id: tool.parameters.id });
      const entry = result?.memory;
      if (!result?.success || !entry || entry.id !== tool.parameters.id || !entry.updatedAt) {
        throw new Error('Cannot verify the knowledge entry for archival.');
      }
      if (
        protect &&
        (!projectId || entry.scope !== 'project' || entry.projectIds?.length !== 1 || entry.projectIds[0] !== projectId)
      ) {
        throw new Error('Project cleanup cannot archive global, shared or unrelated knowledge.');
      }
      if (entries.some(item => item.id === entry.id)) throw new Error('Duplicate knowledge entry in cleanup.');
      entries.push(entry);
      tool.reviewedAt = entry.updatedAt;
    }

    const links = targets.length ? await this.knowledgeLinks(chat, projectId, signal) : [];
    const byId = new Map([...links, ...entries].map(entry => [entry.id, entry]));
    const index = cleanupArtifacts.index(files);
    const active = files.filter(file => index.get(file.id)?.status === 'current');
    const documents = [...(chat.activeTurnTarget?.documentContext || []), ...(chat.activeTurnTarget?.windows || [])];
    const protectedFiles = new Set([
      ...active,
      ...files.filter(file => file.path && documents.some(doc => doc.filePath === file.path)),
    ]);
    const kept = [...protectedFiles].map(file => file.name);
    const chinese = /[\u4e00-\u9fff]/.test(message);
    for (const tool of changes) {
      const { action, fileIds, id } = tool.parameters;
      if (tool.tool_name === 'kb_archive') {
        const entry = entries.find(item => item.id === id);
        const linked = files.filter(file => cleanupArtifacts.linked(file, index.get(file.id), entry.provenance || {}));
        if (protect && linked.some(file => protectedFiles.has(file))) {
          throw new Error('A knowledge entry is linked to a current or open file. It was protected.');
        }
        tool.cleanupPreview = {
          effect: chinese ? '归档知识库条目（可恢复）' : 'Archive knowledge entry (recoverable)',
          title: entry.title,
          type: entry.entryType,
          projectIds: entry.projectIds,
          linkedFiles: linked.map(file => file.name),
          ...(!linked.length && {
            warning: chinese
              ? '没有可靠的版本关联，请确认这是否为独立成果。'
              : 'No verified version link. Check whether this is independent work.',
          }),
        };
      } else {
        const selected = fileIds.map(fileId => {
          const file = files.find(item => item.id === fileId);
          if (!file) throw new Error('A file is missing from the active project.');
          if (protect && protectedFiles.has(file)) {
            throw new Error('Cleanup would affect a current or open file: ' + file.name);
          }
          const artifact = index.get(fileId);
          return {
            name: file.name,
            folder: file.folder,
            modified: file.modified,
            version: artifact?.artifactVersion,
            status:
              artifact?.status ||
              (chinese ? '版本未核实，可能是源文件或独立成果。' : 'Unverified. May be source or independent work.'),
            linkedKnowledgeIds: [...byId.values()]
              .filter(item => cleanupArtifacts.linked(file, artifact, item.provenance || {}))
              .map(item => item.id),
          };
        });
        tool.cleanupPreview = {
          effect:
            action === 'delete_file'
              ? chinese
                ? '可能永久删除磁盘文件'
                : 'May permanently delete the physical file'
              : chinese
                ? '仅移除项目引用，保留磁盘文件'
                : 'Remove project references only',
          selected,
          ...(protect && { protectedFiles: kept }),
        };
      }
    }
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ProjectCleanupReview;
else window.ProjectCleanupReview = ProjectCleanupReview;
