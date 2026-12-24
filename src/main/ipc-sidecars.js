// @ts-check
const path = require('path');
const fs = require('fs');
const { isMainFrameAtFile, assertAllowedFileAccess } = require('./security-utils');
const { readDgrArtifact } = require('./dgr-artifact-storage');
const { readGenomeSource, genomeSourceChanged } = require('./genome-source');
const {
  assertSidecarContentSize,
  assertSidecarValueSize,
  buildFallbackPaths,
  validateFallbackBinding,
  createMigratedSidecarData,
} = require('./sidecar-storage');

function registerSidecarsIpcHandlers({
  ipcMain,
  app,
  withFileWriteLock,
  genomePage,
  isRegisteredGenomeSender,
  writeFileAtomically,
  assertWriteDeadline,
}) {
  const resolveGeneResearchReportPath = (geneSymbol, options = {}) => {
    const safeSymbol = String(geneSymbol || 'Unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
    const taskId = String(options.taskId || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 8);
    const suffix = taskId ? `_${taskId}` : '';
    const fileName = `Gene_${safeSymbol}${suffix}_Research_Report.md`;
    // Prefer the genome's own directory so reports stay with the genome and
    // survive working-directory changes; fall back to the legacy cwd/reports.
    const genomePath = String(options.genomePath || '').trim();
    const reportsDir = genomePath
      ? path.resolve(path.dirname(genomePath), 'reports')
      : path.resolve(process.cwd(), 'reports');
    const reportPath = path.resolve(reportsDir, fileName);

    if (path.dirname(reportPath) !== reportsDir) {
      throw new Error('Invalid gene research report path');
    }

    return { reportPath, fileName };
  };

  const resolveSidecarPaths = genomePath => {
    const authorizedGenomePath = assertAllowedFileAccess(app, genomePath, {
      operation: 'sidecar access',
      mustExist: true,
    });
    const safeGenomePath = fs.realpathSync.native
      ? fs.realpathSync.native(authorizedGenomePath)
      : fs.realpathSync(authorizedGenomePath);
    const parsed = path.parse(safeGenomePath);
    const sidecarDir = path.join(parsed.dir, '.codexomics');
    const sidecarPath = path.join(sidecarDir, `${parsed.base}.CodeXomics`);
    const legacyAdjacentPath = path.join(parsed.dir, `${parsed.name}.CodeXomics`);
    const fallbackDir = path.resolve(app.getPath('userData'), 'sidecar');
    const { sourcePathHash, fallbackPath, legacyFallbackPaths } = buildFallbackPaths(
      fallbackDir,
      authorizedGenomePath,
      safeGenomePath
    );

    if (
      path.dirname(sidecarPath) !== sidecarDir ||
      path.dirname(fallbackPath) !== fallbackDir ||
      legacyFallbackPaths.some(candidate => path.dirname(candidate) !== fallbackDir)
    ) {
      throw new Error('Invalid sidecar path');
    }

    return {
      authorizedGenomePath,
      safeGenomePath,
      sidecarPath,
      sidecarDir,
      legacyAdjacentPath,
      fallbackDir,
      fallbackPath,
      legacyFallbackPaths,
      sourcePathHash,
    };
  };

  const withGenomeSidecar = async (genomePath, expectedSha256, operation) => {
    const paths = resolveSidecarPaths(genomePath);
    return withFileWriteLock(paths.safeGenomePath, async () => {
      const gzip = /\.gz$/i.test(paths.authorizedGenomePath);
      const source = await readGenomeSource(paths.safeGenomePath, { gzip });
      if (
        (expectedSha256 && expectedSha256 !== source.sha256) ||
        (await fs.promises.realpath(paths.authorizedGenomePath)) !== paths.safeGenomePath
      ) {
        throw genomeSourceChanged();
      }
      const prefix = `${paths.sourcePathHash}.`;
      const filename = `${prefix}${source.sha256}.CodeXomics`;
      return operation({
        ...paths,
        source,
        boundSidecarPath: path.join(paths.sidecarDir, filename),
        boundFallbackPath: path.join(paths.fallbackDir, filename),
        boundPrefix: prefix,
      });
    });
  };

  const readNewestSidecarCandidate = async (paths, options = {}) => {
    const existingPaths = paths.filter(candidatePath => candidatePath && fs.existsSync(candidatePath));
    if (existingPaths.length === 0) return null;

    const validCandidates = [];
    const errors = [];
    for (const candidatePath of existingPaths) {
      try {
        const stats = await fs.promises.lstat(candidatePath, { bigint: true });
        if (!stats.isFile()) throw new Error('sidecar candidate is not a regular file');
        assertSidecarContentSize(Number(stats.size));
        const content = await fs.promises.readFile(candidatePath, 'utf8');
        assertSidecarContentSize(content);
        const data = JSON.parse(content);
        assertSidecarValueSize(data);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('sidecar root must be a JSON object');
        }
        const isLegacyAdjacent = candidatePath === options.legacyAdjacentPath;
        if (isLegacyAdjacent && !data._sourceGenomePathSha256 && !data._originalPath) {
          // Legacy adjacent files without a path binding can be adopted only
          // when their recorded source agrees and there is no competing stem.
          const source = path.parse(options.safeGenomePath);
          if (data.sourceFile && data.sourceFile !== source.base) continue;
          const siblings = await fs.promises.readdir(source.dir);
          const ambiguous = siblings.some(name => {
            const sibling = path.parse(name);
            return (
              name !== source.base &&
              sibling.name.toLowerCase() === source.name.toLowerCase() &&
              sibling.ext.toLowerCase() !== '.codexomics'
            );
          });
          if (ambiguous) continue;
        } else {
          try {
            validateFallbackBinding(data, options);
          } catch (error) {
            if (isLegacyAdjacent) continue;
            throw error;
          }
        }
        if (data._sourceGenomeSha256 !== options.source.sha256) {
          if (options.requireContentBinding) {
            throw new Error('Companion file content binding does not match the genome');
          }
          if (data._sourceGenomeSha256) continue;
        }
        const storageRevision =
          Number.isInteger(data._storageRevision) && data._storageRevision >= 0 ? data._storageRevision : 0;
        validCandidates.push({
          path: candidatePath,
          data,
          storageRevision,
          // File mtime is controlled by the storage layer. Never let a
          // caller-supplied future lastModified value win candidate selection.
          modifiedAtNs: stats.mtimeNs,
        });
      } catch (error) {
        errors.push(`${candidatePath}: ${error.message}`);
      }
    }
    if (validCandidates.length === 0) {
      if (errors.length === 0) return null;
      throw new Error(`All existing sidecar candidates are corrupt (${errors.join('; ')})`);
    }
    validCandidates.sort(
      (left, right) =>
        right.storageRevision - left.storageRevision ||
        (left.modifiedAtNs < right.modifiedAtNs ? 1 : left.modifiedAtNs > right.modifiedAtNs ? -1 : 0) ||
        left.path.localeCompare(right.path)
    );
    return validCandidates[0];
  };

  const isSidecarDirectoryUsable = async directory => {
    try {
      return (await fs.promises.lstat(directory)).isDirectory();
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      if (['EACCES', 'EPERM'].includes(error.code)) return false;
      throw error;
    }
  };

  const findSidecarCandidate = async paths => {
    const adjacent = await isSidecarDirectoryUsable(paths.sidecarDir);
    const bound = await readNewestSidecarCandidate(
      [adjacent ? paths.boundSidecarPath : null, paths.boundFallbackPath],
      { ...paths, requireContentBinding: true }
    );
    if (bound) return { selected: bound };

    const legacy =
      (await readNewestSidecarCandidate([adjacent ? paths.sidecarPath : null, paths.fallbackPath], paths)) ||
      (await readNewestSidecarCandidate([paths.legacyAdjacentPath, ...paths.legacyFallbackPaths], paths));
    if (!legacy) return { selected: null };

    // An older path-only companion has no proof of the original bytes. Leave
    // it intact when the source changed after its last write or another
    // assembly at this path has already established a content binding.
    // Compare nanoseconds exactly: converting one timestamp from a BigInt
    // and reading the other as a floating-point millisecond can reverse equality.
    if (legacy.modifiedAtNs < paths.source.changedAtNs) return { selected: null, legacySkipped: true };
    for (const directory of [adjacent ? paths.sidecarDir : null, paths.fallbackDir].filter(Boolean)) {
      const names = await fs.promises.readdir(directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      if (
        names.some(
          name =>
            name.startsWith(paths.boundPrefix) &&
            /^[a-f0-9]{64}\.CodeXomics$/.test(name.slice(paths.boundPrefix.length))
        )
      ) {
        return { selected: null, legacySkipped: true };
      }
    }
    return { selected: legacy };
  };

  ipcMain.handle('check-gene-research-report', async (event, geneSymbol, options) => {
    try {
      const { reportPath, fileName } = resolveGeneResearchReportPath(geneSymbol, options || {});
      return {
        success: true,
        exists: fs.existsSync(reportPath),
        reportPath,
        fileName,
      };
    } catch (error) {
      return { success: false, exists: false, error: error.message };
    }
  });

  ipcMain.handle('save-gene-research-report', async (event, geneSymbol, report, options) => {
    try {
      const { reportPath, fileName } = resolveGeneResearchReportPath(geneSymbol, options || {});
      const reportStr = typeof report === 'string' ? report : report ? JSON.stringify(report, null, 2) : '';

      if (!reportStr.trim()) {
        return { success: false, error: 'Report content is empty' };
      }

      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, reportStr, 'utf8');

      return {
        success: true,
        fileName,
        reportPath,
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('read-gene-research-report', async (event, geneSymbol, options) => {
    try {
      const { reportPath, fileName } = resolveGeneResearchReportPath(geneSymbol, options || {});

      if (!fs.existsSync(reportPath)) {
        return { success: false, error: 'Gene research report does not exist' };
      }

      return {
        success: true,
        fileName,
        report: fs.readFileSync(reportPath, 'utf8'),
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('open-gene-research-report', async (event, geneSymbol, options) => {
    try {
      const { reportPath } = resolveGeneResearchReportPath(geneSymbol, options || {});

      if (!fs.existsSync(reportPath)) {
        return { success: false, error: 'Gene research report does not exist' };
      }

      const { shell } = require('electron');
      const openError = await shell.openPath(reportPath);
      if (openError) {
        return { success: false, error: openError };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('read-dgr-report-attachment', async (event, genomePath, taskId, sourceSha256) => {
    try {
      if (!isMainFrameAtFile(event, genomePage) || !isRegisteredGenomeSender(event)) {
        return { success: false, error: 'DGR reports are limited to registered genome windows' };
      }
      const task = String(taskId || '').trim();
      if (!task) return { success: false, error: 'Missing DGR task id' };
      const { selected } = await withGenomeSidecar(genomePath, sourceSha256, findSidecarCandidate);
      if (!selected) return { success: false, error: 'Genome sidecar not found' };
      const sidecar = selected.data;
      const attachments = Object.values(sidecar.geneAttachments || {})
        .flat()
        .filter(item => item?.id === `dgr:${task}` && item?.kind === 'dgr-research-report');
      if (attachments.length === 0) {
        return { success: false, error: `No archived DGR report for task ${task}` };
      }
      const attachment = attachments[0];
      const artifact = await readDgrArtifact({
        userDataPath: app.getPath('userData'),
        storedPath: attachment.storedPath,
        expectedSha256: attachment.sha256,
      });
      const payload = JSON.parse(artifact.content);
      if (String(payload?.id || payload?.taskId || '') !== task) {
        return { success: false, error: 'Archived DGR report belongs to a different task' };
      }
      const result = payload?.result || {};
      return {
        success: true,
        taskId: task,
        attachmentId: attachment.id || null,
        geneId: attachment.geneId || null,
        filename: attachment.filename || null,
        sha256: attachment.sha256 || null,
        title: result.title || (result.metadata || {}).title || null,
        reportMarkdown: result.finalReport || null,
        annotationProposal: result.annotationProposal || null,
        summary: attachment.summary || null,
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('load-sidecar-file', async (event, genomePath, sourceSha256) => {
    try {
      return await withGenomeSidecar(genomePath, sourceSha256, async paths => {
        const { safeGenomePath, fallbackDir, boundFallbackPath, sourcePathHash, source } = paths;
        const { selected, legacySkipped } = await findSidecarCandidate(paths);
        if (!selected) {
          return { success: true, exists: false, data: null, sourceSha256: source.sha256, legacySkipped };
        }

        let { path: selectedPath, data } = selected;
        if (data._sourceGenomeSha256 !== source.sha256) {
          data = {
            ...createMigratedSidecarData(data, safeGenomePath, sourcePathHash),
            _sourceGenomeSha256: source.sha256,
          };
          await fs.promises.mkdir(fallbackDir, { recursive: true });
          assertSidecarValueSize(data);
          const content = JSON.stringify(data, null, 2);
          assertSidecarContentSize(content);
          await writeFileAtomically(boundFallbackPath, content);
          selectedPath = boundFallbackPath;
        }

        return {
          success: true,
          exists: true,
          path: selectedPath,
          data,
          storageRevision: selected.storageRevision,
          sourceFile: path.basename(safeGenomePath),
          sourceSha256: source.sha256,
        };
      });
    } catch (error) {
      return { success: false, exists: false, error: error.message, code: error.code };
    }
  });

  ipcMain.handle('save-sidecar-file', async (event, genomePath, data, sourceSha256, commitNotAfter) => {
    try {
      if (data !== undefined && (!data || typeof data !== 'object' || Array.isArray(data))) {
        throw new Error('Sidecar data must be a JSON object');
      }
      assertSidecarValueSize(data || {});
      return await withGenomeSidecar(genomePath, sourceSha256 || data?._sourceGenomeSha256, async paths => {
        const {
          safeGenomePath,
          boundSidecarPath: sidecarPath,
          sidecarDir,
          fallbackDir,
          boundFallbackPath: fallbackPath,
          sourcePathHash,
          source,
        } = paths;
        if (data?._sourceGenomeSha256 && data._sourceGenomeSha256 !== source.sha256) throw genomeSourceChanged();

        assertWriteDeadline(commitNotAfter);
        const { selected: current } = await findSidecarCandidate(paths);
        const expectedRevision =
          Number.isInteger(data?._storageRevision) && data._storageRevision >= 0 ? data._storageRevision : 0;
        const currentRevision = current?.storageRevision || 0;
        if (expectedRevision !== currentRevision) {
          return {
            success: false,
            conflict: true,
            code: 'SIDECAR_CONFLICT',
            currentRevision,
            error: `Sidecar changed in another window (expected revision ${expectedRevision}, current revision ${currentRevision}); reload before saving`,
          };
        }

        const storageRevision = currentRevision + 1;
        const storedData = {
          ...(data || {}),
          _storageRevision: storageRevision,
          _sourceGenomePathSha256: sourcePathHash,
          _sourceGenomeSha256: source.sha256,
          _originalPath: safeGenomePath,
          sourceFile: path.basename(safeGenomePath),
          lastModified: data?.lastModified || new Date().toISOString(),
        };
        assertSidecarValueSize(storedData);
        const content = JSON.stringify(storedData, null, 2);
        assertSidecarContentSize(content);

        try {
          if (await isSidecarDirectoryUsable(sidecarDir)) {
            await fs.promises.mkdir(sidecarDir, { recursive: true });
            if (await isSidecarDirectoryUsable(sidecarDir)) {
              await writeFileAtomically(sidecarPath, content, commitNotAfter);
              return {
                success: true,
                path: sidecarPath,
                fallback: false,
                storageRevision,
                sourceSha256: source.sha256,
              };
            }
          }
        } catch (writeError) {
          if (!['EACCES', 'EROFS', 'EPERM', 'ENOENT', 'EEXIST'].includes(writeError.code)) throw writeError;
        }

        await fs.promises.mkdir(fallbackDir, { recursive: true });
        await writeFileAtomically(fallbackPath, content, commitNotAfter);
        return { success: true, path: fallbackPath, fallback: true, storageRevision, sourceSha256: source.sha256 };
      });
    } catch (error) {
      return { success: false, error: error.message, code: error.code };
    }
  });

  ipcMain.handle('check-sidecar-file', async (event, genomePath, sourceSha256) => {
    try {
      const { selected } = await withGenomeSidecar(genomePath, sourceSha256, findSidecarCandidate);
      return { success: true, exists: Boolean(selected) };
    } catch (error) {
      return { success: false, exists: false, error: error.message, code: error.code };
    }
  });
}

module.exports = { registerSidecarsIpcHandlers };
