// @ts-check
const path = require('path');
const crypto = require('crypto');
const { isMainFrameAtFile, assertAllowedFileAccess } = require('./security-utils');

function registerAlignmentsIpcHandlers({
  ipcMain,
  app,
  getBamReaderClass,
  getBamReaderState,
  toIpcSafeValue,
  genomePage,
}) {
  // Open for one authorized request only. Removing a track or closing a
  // window cannot strand a long-lived descriptor in the main process.
  ipcMain.handle('bigwig:read', async (event, filePath, region) => {
    if (!isMainFrameAtFile(event, genomePage)) throw new Error('Untrusted BigWig sender');
    const safePath = assertAllowedFileAccess(app, filePath, { operation: 'read BigWig track', mustExist: true });
    if (!/\.(bw|bigwig)$/i.test(safePath)) throw new Error('A BigWig file is required');
    return require('./bigwig-reader').readBigWig(safePath, region);
  });

  const bamReaders = new Map();
  const bamReaderOwners = new WeakSet();
  const bamRangeQueries = new WeakMap();
  const samQueriesBySender = new WeakMap();
  const getOwnedBamReader = (event, readerId) => {
    const entry = bamReaders.get(readerId);
    if (!entry || entry.ownerWebContentsId !== event.sender.id) {
      throw new Error('BAM reader is not available for this window');
    }
    return entry.reader;
  };

  const runBamRangeQuery = async (event, readerId, requestId, operation) => {
    const reader = getOwnedBamReader(event, readerId);
    if (requestId === undefined) return operation(reader);
    if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) {
      throw new Error('Invalid BAM query identifier');
    }
    const queries = bamRangeQueries.get(reader);
    if (queries.has(requestId)) throw new Error('A BAM query already has this identifier');
    const controller = new AbortController();
    queries.set(requestId, controller);
    try {
      return await operation(reader, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      queries.delete(requestId);
    }
  };

  ipcMain.handle('bam-reader:initialize', async (event, filePath, options = {}) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open BAM file',
        mustExist: true,
      });
      const safeOptions = { ...(options || {}) };

      if (safeOptions.indexPath) {
        safeOptions.indexPath = assertAllowedFileAccess(app, safeOptions.indexPath, {
          operation: 'open BAM index file',
          mustExist: true,
        });
      }

      const BamReader = getBamReaderClass();
      const reader = new BamReader();
      const result = await reader.initialize(safeFilePath, safeOptions);
      const readerId = crypto.randomUUID();
      const sender = event.sender;
      if (sender.isDestroyed()) {
        reader.reset();
        throw new Error('BAM reader owner closed during initialization');
      }
      const ownerWebContentsId = sender.id;

      bamReaders.set(readerId, {
        reader,
        ownerWebContentsId,
      });
      bamRangeQueries.set(reader, new Map());

      if (!bamReaderOwners.has(sender)) {
        bamReaderOwners.add(sender);
        sender.once('destroyed', () => {
          for (const [storedReaderId, entry] of bamReaders.entries()) {
            if (entry.ownerWebContentsId === ownerWebContentsId) {
              entry.reader.reset();
              bamReaders.delete(storedReaderId);
            }
          }
        });
      }

      const state = getBamReaderState(reader);
      return toIpcSafeValue({
        success: !!result?.success,
        readerId,
        state,
        header: state.header,
        references: state.references,
        totalReads: state.totalReads,
        fileSize: state.fileSize,
        hasIndex: state.hasIndex,
        indexType: state.indexType,
        indexPath: state.indexPath,
        indexSize: state.indexSize,
      });
    } catch (error) {
      console.error('Failed to initialize BAM reader:', error);
      throw new Error(`Failed to initialize BAM reader: ${error.message}`);
    }
  });

  ipcMain.handle(
    'bam-reader:get-records-for-range',
    (event, readerId, chromosome, start, end, settings = {}, requestId) => {
      return runBamRangeQuery(event, readerId, requestId, async (reader, signal) => {
        const reads = await reader.getRecordsForRange(chromosome, start, end, settings, signal);
        signal?.throwIfAborted();
        return toIpcSafeValue({
          reads: toIpcSafeValue(reads),
          sourceSamplingInfo: reads._sourceSamplingInfo || null,
          state: getBamReaderState(reader),
        });
      });
    }
  );

  ipcMain.handle(
    'bam-reader:get-depth-for-range',
    (event, readerId, chromosome, start, end, viewport, settings = {}, requestId) =>
      runBamRangeQuery(event, readerId, requestId, (reader, signal) =>
        reader.getDepthForRange(chromosome, start, end, viewport, settings, signal)
      )
  );

  ipcMain.handle('bam-reader:cancel-range-query', (event, readerId, requestId) => {
    const reader = getOwnedBamReader(event, readerId);
    bamRangeQueries.get(reader).get(requestId)?.abort();
  });

  ipcMain.handle('bam-reader:destroy', async (event, readerId) => {
    try {
      const reader = getOwnedBamReader(event, readerId);
      reader.reset();
      bamReaders.delete(readerId);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('sam-reader:get-region', async (event, filePath, chromosome, start, end, settings = {}, requestId) => {
    if (!isMainFrameAtFile(event, genomePage)) throw new Error('Untrusted SAM query sender');
    if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) {
      throw new Error('Invalid SAM query identifier');
    }
    const safePath = assertAllowedFileAccess(app, filePath, { operation: 'query SAM file', mustExist: true });
    if (path.extname(safePath).toLowerCase() !== '.sam') throw new Error('A SAM file is required');

    const sender = event.sender;
    let queries = samQueriesBySender.get(sender);
    if (!queries) {
      queries = new Map();
      samQueriesBySender.set(sender, queries);
      sender.once('destroyed', () => {
        for (const controller of queries.values()) controller.abort();
      });
    }
    if (queries.has(requestId)) throw new Error('A SAM query already has this identifier');
    const controller = new AbortController();
    queries.set(requestId, controller);
    try {
      const { readSamRegion } = require('./sam-region-reader');
      return await readSamRegion(safePath, chromosome, start, end, settings, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      queries.delete(requestId);
    }
  });

  ipcMain.handle('sam-reader:cancel-region', (event, requestId) => {
    if (!isMainFrameAtFile(event, genomePage)) throw new Error('Untrusted SAM query sender');
    samQueriesBySender.get(event.sender)?.get(requestId)?.abort();
  });
}

module.exports = { registerAlignmentsIpcHandlers };
