// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { registerFilesIpcHandlers } = require('../../src/main/ipc-files');
const { registerDownloadsIpcHandlers } = require('../../src/main/ipc-downloads');
const { ToolRegistryService } = require('../../src/main/tool-registry-service');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const WorkspaceFileService = require('../../src/renderer/modules/chat/services/WorkspaceFileService');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
const TurnRequirements = require('../../src/renderer/modules/chat/services/TurnRequirements');
const RequestLanguage = require('../../src/renderer/modules/chat/services/RequestLanguage');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects');
const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
const CloningProtocolGenerator = require('../../src/renderer/modules/cloning/CloningProtocolGenerator');

const tempDirs = [];

function makeTempDir(prefix = 'cx-write-md-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFilesIpcHarness(rootDir) {
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const app = {
    getPath: name => {
      if (name === 'documents' || name === 'downloads' || name === 'temp') return rootDir;
      if (name === 'userData') return path.join(rootDir, '.userdata');
      return rootDir;
    },
    getAppPath: () => process.cwd(),
  };
  const writeFileAtomically = async (destination, content, _commitNotAfter, { validateTarget } = {}) => {
    if (typeof validateTarget === 'function') validateTarget();
    await fs.promises.writeFile(destination, content, 'utf8');
  };
  registerFilesIpcHandlers({
    ipcMain,
    app,
    BrowserWindow: { fromWebContents: () => null },
    getMainGenomeTarget: () => null,
    dialog: {},
    sanitizeOpenFileDialogOptions: o => o,
    assertWriteDeadline: () => {},
    withFileWriteLock: async (_dest, fn) => fn(),
    writeFileAtomically,
    FILE_LOAD_TOOLS: new Set(),
  });
  return { handlers, app, writeFileAtomically };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.window;
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('write-markdown-file main-process IPC handler', () => {
  it('writes a new .md report atomically, auto-appends .md, and protects existing files unless overwrite=true', async () => {
    const rootDir = makeTempDir();
    const { handlers } = createFilesIpcHarness(rootDir);
    const writeMd = handlers.get('write-markdown-file');
    expect(typeof writeMd).toBe('function');

    const reportsDir = path.join(rootDir, 'Projects', 'MolecularCloning', 'reports');
    const targetNoExt = path.join(reportsDir, 'pBR322-dapA_cloning_report_zh');
    const expectedPath = `${targetNoExt}.md`;
    const zhBody = '# pBR322-dapA 分子克隆实验设计报告\n\n## 1. 概要信息\n\n![凝胶图](./pBR322-dapA_gel.svg)\n';

    const created = await writeMd({}, { filePath: targetNoExt, content: zhBody });
    expect(created).toMatchObject({
      success: true,
      filePath: expectedPath,
      fileName: 'pBR322-dapA_cloning_report_zh.md',
      overwritten: false,
    });
    expect(created.fileSize).toBe(Buffer.byteLength(zhBody, 'utf8'));
    expect(fs.readFileSync(expectedPath, 'utf8')).toBe(zhBody);

    // Second write without overwrite=true must refuse and keep original file intact
    const blocked = await writeMd({}, { filePath: expectedPath, content: '# Different\n' });
    expect(blocked.success).toBe(false);
    expect(blocked.errorCode).toBe('FILE_EXISTS');
    expect(fs.readFileSync(expectedPath, 'utf8')).toBe(zhBody);

    // Explicit overwrite=true succeeds and marks overwritten=true
    const updatedBody = '# pBR322-dapA 分子克隆实验设计报告（修订版）\n';
    const overwritten = await writeMd({}, { filePath: expectedPath, content: updatedBody, overwrite: true });
    expect(overwritten).toMatchObject({
      success: true,
      filePath: expectedPath,
      overwritten: true,
    });
    expect(fs.readFileSync(expectedPath, 'utf8')).toBe(updatedBody);
  });

  it('rejects non-markdown extensions, empty content, and paths outside approved roots', async () => {
    const rootDir = makeTempDir();
    const outsideDir = makeTempDir('cx-outside-');
    const { handlers } = createFilesIpcHarness(rootDir);
    const writeMd = handlers.get('write-markdown-file');

    const badExt = await writeMd({}, { filePath: path.join(rootDir, 'script.js'), content: 'console.log(1);' });
    expect(badExt.success).toBe(false);
    expect(badExt.errorCode).toBe('INVALID_EXTENSION');

    const badHtml = await writeMd({}, { filePath: path.join(rootDir, 'page.html'), content: '<h1>x</h1>' });
    expect(badHtml.success).toBe(false);
    expect(badHtml.errorCode).toBe('INVALID_EXTENSION');

    const empty = await writeMd({}, { filePath: path.join(rootDir, 'empty.md'), content: '   ' });
    expect(empty.success).toBe(false);
    expect(empty.errorCode).toBe('EMPTY_CONTENT');

    const dirPath = await writeMd({}, { filePath: `${rootDir}/`, content: '# Hi' });
    expect(dirPath.success).toBe(false);
    expect(dirPath.errorCode).toBe('INVALID_PATH');

    const outside = await writeMd({}, { filePath: path.join(outsideDir, 'escape.md'), content: '# Escape' });
    expect(outside.success).toBe(false);
    expect(outside.error).toMatch(/outside approved/i);
  });

  it('renders sibling local SVG figures when opening a translated report saved in the same reports directory', async () => {
    const rootDir = makeTempDir();
    const { handlers: fileHandlers, app, writeFileAtomically } = createFilesIpcHarness(rootDir);
    const downloadHandlers = new Map();
    let capturedPayload = null;
    registerDownloadsIpcHandlers({
      ipcMain: { handle: (ch, fn) => downloadHandlers.set(ch, fn) },
      app,
      writeFileAtomically,
      assertWriteDeadline: () => {},
      withFileWriteLock: async (_d, fn) => fn(),
      BrowserWindow: class {},
      workspaceHostManager: {
        openMarkdownTab: async ({ title, payload }) => {
          capturedPayload = { title, payload };
          return {
            documentId: 77,
            contextId: 'document-md-77',
            workspaceId: 'ws-1',
            title,
          };
        },
      },
    });

    const reportsDir = path.join(rootDir, 'Projects', 'MolecularCloning', 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(
      path.join(reportsDir, 'pBR322-dapA_gel.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"></svg>',
      'utf8'
    );

    const writeMd = fileHandlers.get('write-markdown-file');
    const openMd = downloadHandlers.get('open-markdown-viewer');

    const zhFilePath = path.join(reportsDir, 'pBR322-dapA_cloning_report_zh.md');
    const writeRes = await writeMd(
      {},
      {
        filePath: zhFilePath,
        content: '# pBR322-dapA 中文报告\n\n![模拟诊断凝胶电泳](./pBR322-dapA_gel.svg)\n',
      }
    );
    expect(writeRes.success).toBe(true);

    const openRes = await openMd({}, { filePath: writeRes.filePath, title: 'pBR322-dapA 中文报告' });
    expect(openRes).toMatchObject({
      success: true,
      openedInTab: true,
      documentId: 77,
      contextId: 'document-md-77',
    });
    expect(capturedPayload.payload.resolvedImages['./pBR322-dapA_gel.svg']).toMatch(
      /^data:image\/svg\+xml;base64,/
    );
  });
});

describe('WorkspaceFileService.writeMarkdownFile', () => {
  it('saves relative filenames beside the active Markdown report tab and opens the new tab automatically', async () => {
    const reportsDir = '/Users/demo/Documents/CodeXomics/Projects/MolecularCloning/reports';
    const writeMarkdownFile = vi.fn(async ({ filePath, content }) => ({
      success: true,
      filePath,
      fileName: path.basename(filePath),
      fileSize: Buffer.byteLength(content, 'utf8'),
      overwritten: false,
    }));
    const openMarkdownViewer = vi.fn(async ({ filePath, title }) => ({
      success: true,
      openedInTab: true,
      documentId: 42,
      contextId: 'document-md-42',
      filePath,
      fileName: path.basename(filePath),
      windowTitle: title,
    }));
    const approveWorkingDirectory = vi.fn(async dir => ({ success: true, path: dir }));

    globalThis.window = {
      electronAPI: { writeMarkdownFile, openMarkdownViewer, approveWorkingDirectory },
    };

    const chat = {
      workingDirectoryReady: Promise.resolve(),
      activeWindowId: 'document-md-1',
      currentWorkingDirectory: '/Users/demo/Downloads',
      defaultDownloadDirectory: '/Users/demo/Downloads',
      activeTurnTarget: {
        documentContext: [
          {
            id: 'document-md-1',
            kind: 'markdown',
            filePath: `${reportsDir}/pBR322-dapA_cloning_report.md`,
            title: 'pBR322-dapA 分子克隆实验设计报告',
          },
        ],
      },
    };

    const result = await WorkspaceFileService.writeMarkdownFile(chat, {
      filename: 'pBR322-dapA_cloning_report_zh.md',
      content: '# pBR322-dapA 分子克隆实验设计报告（中文版）\n\n![凝胶图](./pBR322-dapA_gel.svg)\n',
    });

    expect(result).toMatchObject({
      success: true,
      tool: 'write_markdown_file',
      filePath: `${reportsDir}/pBR322-dapA_cloning_report_zh.md`,
      fileName: 'pBR322-dapA_cloning_report_zh.md',
      openedInTab: true,
      documentId: 42,
      contextId: 'document-md-42',
    });
    expect(writeMarkdownFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: `${reportsDir}/pBR322-dapA_cloning_report_zh.md`,
        overwrite: false,
      })
    );
    expect(openMarkdownViewer).toHaveBeenCalledWith({
      filePath: `${reportsDir}/pBR322-dapA_cloning_report_zh.md`,
      title: 'pBR322-dapA 分子克隆实验设计报告（中文版）',
      openInWindow: false,
    });
  });

  it('supports openInTab=false, rejects parent traversal, and does not open viewer on FILE_EXISTS', async () => {
    const writeMarkdownFile = vi
      .fn()
      .mockResolvedValueOnce({
        success: true,
        filePath: '/Users/demo/Documents/summary.md',
        fileName: 'summary.md',
        fileSize: 20,
        overwritten: false,
      })
      .mockResolvedValueOnce({
        success: false,
        errorCode: 'FILE_EXISTS',
        error: 'File already exists',
      });
    const openMarkdownViewer = vi.fn();

    globalThis.window = {
      electronAPI: { writeMarkdownFile, openMarkdownViewer },
    };

    const chat = { workingDirectoryReady: Promise.resolve(), currentWorkingDirectory: '/Users/demo/Documents' };

    const silent = await WorkspaceFileService.writeMarkdownFile(chat, {
      filePath: '/Users/demo/Documents/summary.md',
      content: '# Summary\nDone.',
      openInTab: false,
    });
    expect(silent).toMatchObject({ success: true, openedInTab: false });
    expect(openMarkdownViewer).not.toHaveBeenCalled();

    const traversal = await WorkspaceFileService.writeMarkdownFile(chat, {
      filename: '../escape.md',
      content: '# Bad',
    });
    expect(traversal.success).toBe(false);
    expect(traversal.errorCode).toBe('INVALID_PATH');

    const exists = await WorkspaceFileService.writeMarkdownFile(chat, {
      filePath: '/Users/demo/Documents/summary.md',
      content: '# Duplicate',
    });
    expect(exists.success).toBe(false);
    expect(exists.errorCode).toBe('FILE_EXISTS');
    expect(openMarkdownViewer).not.toHaveBeenCalled();
  });
});

describe('write_markdown_file registry, dynamic retrieval, scope, and policy integration', () => {
  it('selects write_markdown_file on Round 1 for Chinese and English report translation/creation queries, including document-only scope', async () => {
    const service = new ToolRegistryService({
      registryRoot: path.join(process.cwd(), 'tools_registry'),
      userRegistryRoot: null,
      cacheTtlMs: 1,
    });
    const snapshot = await service.getSnapshot({ force: true });
    const adapter = new DynamicToolsSnapshotAdapter(snapshot);

    const docOnlyContext = {
      isWorkspaceChat: true,
      applicationTools: [...ToolExecutionService.chatboxLocalTools].filter(
        name => !['run_on_tabs', 'compare_genomes'].includes(name)
      ),
      activeWindowId: 'document-md-1',
      workspaceScope: { mode: 'active' },
      workspaceWindows: [
        { windowId: 'document-md-1', documentKind: 'markdown', title: 'pBR322-dapA 分子克隆实验设计报告' },
      ],
    };

    const zhPrompt = await adapter.generateDynamicSystemPrompt(
      '翻译为中文，生成一份中文报告然后打开',
      docOnlyContext,
      { nativeFunctionCalling: true }
    );
    expect(zhPrompt.toolsUsed).toContain('write_markdown_file');
    const zhNative = zhPrompt.nativeTools.find(t => t.function.name === 'write_markdown_file');
    expect(zhNative).toBeDefined();
    expect(zhNative.function.parameters.properties).not.toHaveProperty('windowId');

    const enPrompt = await adapter.generateDynamicSystemPrompt(
      'Translate this experimental report to Chinese, save it as a markdown file, and open it',
      { hasData: true },
      { nativeFunctionCalling: true }
    );
    expect(enPrompt.toolsUsed).toContain('write_markdown_file');

    expect(isReadOnlyToolName('write_markdown_file')).toBe(false);

    const integrator = new ToolsIntegrator({});
    expect(integrator.allTools).toHaveProperty('write_markdown_file');
  });

  it('recognizes write_markdown_file with openInTab!=false as satisfying view_markdown turn requirement', () => {
    const viewReq = TurnRequirements.deriveClauseEffectRequirement(
      {
        getRequestedGelOperation: () => null,
        isGeneSelectionRequest: () => false,
        getRequestedGeneSelection: () => null,
        getRequestedGeneDisplay: () => null,
        getRequestedExecutionCountFallback: () => 1,
      },
      RequestLanguage,
      'open summary.md',
      'create summary.md and open summary.md',
      ''
    );
    expect(viewReq).toBeDefined();
    expect(viewReq.capability).toBe('view_markdown');
    expect(viewReq.matcher('write_markdown_file', { parameters: { filePath: '/tmp/summary.md' } })).toBe(true);
    expect(
      viewReq.matcher('write_markdown_file', { parameters: { filePath: '/tmp/summary.md', openInTab: false } })
    ).toBe(false);
  });
});

describe('CloningProtocolGenerator primer annealing core rendering', () => {
  it('strips fivePrimeTail from primer sequence when annealingCore is not explicitly populated', () => {
    const result = CloningProtocolGenerator.generate({
      construct: {
        constructId: 'cst_tail_test',
        name: 'pBR322-dapA',
        sequence: 'ATG' + 'GCT'.repeat(300) + 'TAA',
        length: 906,
        topology: 'circular',
        operation: 'nebuilder',
      },
      method: 'nebuilder',
      primers: [
        {
          name: 'dapA_clone_F',
          role: 'forward',
          sequence: 'CACGAGGCCCTTTCGTCTTCAAGAATGTTCACGGGAAGTATTGTC',
          fivePrimeTail: 'CACGAGGCCCTTTCGTCTTCAAGA',
          tm: 58.14,
          gcContent: 42.9,
        },
        {
          name: 'dapA_clone_R',
          role: 'reverse',
          sequence: 'TGATAAGCTGTCAAACATGAGAATTTACAGCAAACCGGCATG',
          fivePrimeTail: 'TGATAAGCTGTCAAACATGAGAAT',
          tm: 58.47,
          gcContent: 50.0,
        },
      ],
      includeGelFigure: false,
    });

    expect(result.markdown).toContain(
      '| forward | dapA_clone_F | `CACGAGGCCCTTTCGTCTTCAAGA` | `ATGTTCACGGGAAGTATTGTC` | 58.1 | 42.9 |'
    );
    expect(result.markdown).toContain(
      '| reverse | dapA_clone_R | `TGATAAGCTGTCAAACATGAGAAT` | `TTACAGCAAACCGGCATG` | 58.5 | 50 |'
    );
  });
});
