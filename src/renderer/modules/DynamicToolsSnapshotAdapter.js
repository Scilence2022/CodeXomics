// @ts-check
/* global RequestLanguage */
const ToolRetrievalLanguage =
  typeof module !== 'undefined' && module.exports ? require('./chat/services/RequestLanguage') : RequestLanguage;

const SnapshotPluginCatalog =
  typeof module !== 'undefined' && module.exports ? require('../../shared/plugin-tool-catalog') : window.PluginToolCatalog;

const SnapshotToolSideEffects =
  typeof module !== 'undefined' && module.exports ? require('../../shared/tool-side-effects') : window.ToolSideEffects;

const snapshotProjectContract = typeof module !== 'undefined' && module.exports
  ? require('../../shared/project-tool').createProjectContract : window.createProjectContract;
const snapshotProjectArtifacts = typeof module !== 'undefined' && module.exports
  ? require('../../shared/project-artifacts') : window.ProjectArtifacts;

const DYNAMIC_TOOL_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'into',
  'please',
  'can',
  'could',
  'would',
  'should',
  'tell',
  'show',
  'about',
  'your',
  'then',
  'using',
  'make',
  'perform',
  'current',
]);

const RETRIEVAL_ACTION_ALIASES = {
  load: ['open', 'import', 'read'],
  open: ['load', 'view'],
  find: ['search', 'locate', 'lookup'],
  search: ['find', 'locate', 'lookup'],
  navigate: ['jump', 'goto', 'position'],
  jump: ['navigate', 'goto', 'position'],
  calculate: ['compute', 'analyze', 'analysis'],
  compute: ['calculate', 'analyze', 'analysis'],
  analyze: ['analysis', 'calculate', 'compute', 'inspect'],
  show: ['display', 'view', 'list'],
  hide: ['toggle', 'disable'],
  delete: ['remove', 'clear', 'uninstall'],
  remove: ['delete', 'clear'],
  save: ['export', 'write', 'download'],
  export: ['save', 'write', 'download'],
  create: ['add', 'design', 'build'],
  add: ['create', 'insert'],
  translate: ['translation', 'protein'],
  blast: ['alignment', 'similarity'],
};

/** Contiguous runs of CJK ideographs, hiragana, katakana and Hangul. */
const CJK_RUN_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

/**
 * Bridge from Chinese query vocabulary to the English terms the tool registry
 * is written in. Retrieval scores tool name/keyword/description/category
 * tokens, all of which are English, so a Chinese query needs its verbs and
 * nouns mapped across before scoring — tokenizing it correctly is necessary but
 * not sufficient.
 */
const CJK_RETRIEVAL_LEXICON = {
  // actions
  打开: ['open', 'load'],
  关闭: ['close'],
  查看: ['get', 'view'],
  截取: ['screenshot', 'capture'],
  已加载: ['loaded'],
  可用: ['available'],
  加载: ['load', 'open', 'import'],
  载入: ['load', 'open'],
  导入: ['import', 'load'],
  读取: ['read', 'load'],
  查找: ['find', 'search', 'locate'],
  搜索: ['search', 'find', 'locate'],
  寻找: ['find', 'search'],
  定位: ['locate', 'navigate', 'position'],
  跳转: ['jump', 'navigate', 'goto'],
  导航: ['navigate', 'jump'],
  移动: ['pan', 'move', 'scroll'],
  放大: ['zoom', 'in'],
  缩小: ['zoom', 'out'],
  显示: ['show', 'display'],
  展示: ['show', 'display'],
  隐藏: ['hide', 'toggle'],
  切换: ['toggle', 'switch'],
  选择: ['select', 'choose'],
  选中: ['select'],
  高亮: ['highlight'],
  删除: ['delete', 'remove', 'clear'],
  移除: ['remove', 'delete'],
  清除: ['clear', 'remove'],
  保存: ['save', 'write'],
  导出: ['export', 'download'],
  下载: ['download', 'save'],
  创建: ['create', 'add'],
  新建: ['create', 'new'],
  添加: ['add', 'create'],
  设计: ['design', 'create'],
  计算: ['calculate', 'compute'],
  分析: ['analyze', 'analysis'],
  统计: ['statistics', 'count', 'analysis'],
  翻译: ['translate', 'translation', 'protein'],
  比对: ['blast', 'alignment', 'align'],
  注释: ['annotation', 'annotate'],
  编辑: ['edit', 'modify'],
  修改: ['modify', 'edit', 'update'],
  截图: ['screenshot', 'capture'],
  列出: ['list', 'show'],
  查询: ['query', 'search', 'get'],
  获取: ['get', 'fetch', 'retrieve'],
  // objects
  基因: ['gene'],
  基因组: ['genome'],
  序列: ['sequence'],
  染色体: ['chromosome'],
  位置: ['position', 'location'],
  坐标: ['coordinate', 'position'],
  区域: ['region', 'range'],
  特征: ['feature'],
  轨道: ['track'],
  标签: ['tab', 'label'],
  标签页: ['tab'],
  状态: ['state'],
  工具: ['tools', 'tool'],
  视图: ['view'],
  当前: ['current'],
  窗口: ['window'],
  文件: ['file', 'files'],
  目录: ['directory'],
  主目录: ['home', 'directory'],
  设置: ['set', 'configure'],
  设为: ['set'],
  引物: ['primer'],
  蛋白: ['protein'],
  结构: ['structure'],
  密码子: ['codon'],
  变异: ['variant', 'mutation'],
  突变: ['mutation', 'variant'],
  读段: ['reads', 'alignment'],
  操纵子: ['operon'],
  酶切: ['restriction', 'digest'],
  内切酶: ['restriction', 'enzyme'],
  通路: ['pathway'],
  书签: ['bookmark'],
  主题: ['theme'],
  任务: ['task'],
  插件: ['plugin'],
  数据库: ['database'],
  文献: ['literature', 'reference'],
  报告: ['report'],
  图谱: ['plot', 'map'],
};

/**
 * Renderer-side adapter for main-process tool registry snapshots.
 *
 * This keeps ChatManager compatible with the old SystemIntegration API shape
 * while preventing renderer-side filesystem access to tools_registry/.
 */
class DynamicToolsSnapshotAdapter {
  constructor(snapshot, chatManager) {
    this.chatManager = chatManager;
    const rawTools = Array.isArray(snapshot?.tools) ? snapshot.tools : Object.values(snapshot?.toolsByName || {});
    const uniqueTools = this.mergeDuplicateToolDefinitions(rawTools);
    this.snapshot = {
      ...snapshot,
      tools: uniqueTools,
      builtInTools: Array.isArray(snapshot?.builtInTools) ? snapshot.builtInTools : [],
      categories: snapshot?.categories || { categories: {} },
      counts: { ...(snapshot?.counts || {}), tools: uniqueTools.length },
      diagnostics: snapshot?.diagnostics || [],
    };

    this.toolsByName = new Map(
      this.snapshot.tools.map(tool => [this.getToolName(tool), tool]).filter(([name]) => name)
    );
    const projectSchema = this.toolsByName.get('manage_project')?.parameters;
    if (projectSchema?.properties?.action?.enum) {
      this.projectContract = snapshotProjectContract(projectSchema, snapshotProjectArtifacts);
    }
    this.retrievalIndex = this.buildRetrievalIndex(this.snapshot.tools);
    this.usageStats = new Map();
    this.pluginManager = null;
    this.pluginCatalogDiagnostics = [];
    this.pluginCollisionNames = new Set();
    this.builtInTools = this.createBuiltInToolsFacade();
    this.integrationStatus = {
      initialized: true,
      lastUpdate: Date.now(),
      toolsLoaded: this.snapshot.counts.tools || this.snapshot.tools.length,
      categoriesLoaded: this.snapshot.counts.categories || 0,
      builtInToolsLoaded: this.snapshot.counts.builtInTools || this.builtInTools.builtInToolsMap.size,
      pluginToolsLoaded: 0,
      mcpToolsLoaded: 0,
      registryHash: this.snapshot.registryHash,
      diagnostics: this.snapshot.diagnostics,
    };
    this.pluginBridge = {
      invalidateCache: () => this.invalidatePluginCache(),
      getAllPluginTools: () => this.collectPluginTools(),
      getRelevantPluginTools: (query, maxTools = 10) => this.getRelevantPluginTools(query, maxTools),
      generatePluginToolsPromptSection: query => this.generatePluginToolsPromptSection(query),
    };
  }

  mergeDuplicateToolDefinitions(tools) {
    const grouped = new Map();
    for (const tool of Array.isArray(tools) ? tools : []) {
      const name = this.getToolName(tool);
      if (!name) continue;
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name).push(tool);
    }

    const score = tool => {
      const schema = this.normalizeToolSchema(tool);
      return (
        Object.keys(schema?.properties || {}).length * 100 +
        (Array.isArray(schema?.required) ? schema.required.length * 10 : 0) +
        (Array.isArray(tool?.sample_usages) ? tool.sample_usages.length : 0) +
        String(tool?.description || '').length / 1000
      );
    };
    const dedupeObjects = values => {
      const seen = new Set();
      return values.filter(value => {
        const key = JSON.stringify(value);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };

    return [...grouped.values()].map(definitions => {
      if (definitions.length === 1) return definitions[0];
      const preferred = [...definitions].sort((left, right) => score(right) - score(left))[0];
      const schemas = definitions.map(tool => this.normalizeToolSchema(tool));
      const mergedProperties = Object.assign({}, ...schemas.map(schema => schema?.properties || {}));
      Object.assign(mergedProperties, this.normalizeToolSchema(preferred)?.properties || {});
      const mergedRequired = [
        ...new Set(schemas.flatMap(schema => (Array.isArray(schema?.required) ? schema.required : []))),
      ];
      return {
        ...definitions.reduce((merged, tool) => ({ ...merged, ...tool }), {}),
        ...preferred,
        resident: definitions.some(tool => tool?.resident === true),
        keywords: [...new Set(definitions.flatMap(tool => tool?.keywords || []))],
        sample_usages: dedupeObjects(definitions.flatMap(tool => tool?.sample_usages || [])),
        parameters: {
          ...this.normalizeToolSchema(preferred),
          type: 'object',
          properties: mergedProperties,
          required: mergedRequired,
        },
        duplicateSources: definitions.map(tool => tool.sourceFile || tool.source || tool.name),
      };
    });
  }

  getToolName(tool) {
    return String(tool?.name || '');
  }

  createBuiltInToolsFacade() {
    const builtInToolsMap = new Map(
      this.snapshot.builtInTools.map(tool => {
        const registryTool = this.toolsByName.get(tool.name) || {};
        return [
          tool.name,
          {
            ...tool,
            description: registryTool.description || tool.description,
            parameters: registryTool.parameters || tool.parameters,
            keywords: registryTool.keywords || tool.keywords || [],
            method: tool.method || registryTool.implementation?.method,
            category: tool.category || registryTool.category || 'uncategorized',
            priority: tool.priority || registryTool.priority || 1,
          },
        ];
      })
    );

    return {
      builtInToolsMap,
      isBuiltInTool: toolName => builtInToolsMap.has(toolName),
      getBuiltInToolInfo: toolName => builtInToolsMap.get(toolName),
      getBuiltInToolsByCategory: category =>
        Array.from(builtInToolsMap.entries())
          .filter(([, info]) => info.category === category)
          .map(([name, info]) => ({ name, ...info })),
      getBuiltInToolsStats: () => this.getBuiltInToolsStats(),
      analyzeBuiltInToolRelevance: query => this.analyzeBuiltInToolRelevance(query),
      executeBuiltInTool: (toolName, parameters, chatManagerInstance = this.chatManager) =>
        this.executeBuiltInTool(toolName, parameters, chatManagerInstance),
    };
  }

  async initialize() {
    return true;
  }

  setPluginManager(pluginManager) {
    this.pluginManager = pluginManager;
    this.collectPluginTools();
  }

  invalidatePluginCache() {
    this.pluginCatalogDiagnostics = [];
    this.pluginCollisionNames.clear();
  }

  isAgentSystemEnabled(context = {}) {
    if (typeof context.agentSystemEnabled === 'boolean') {
      return context.agentSystemEnabled;
    }
    return !!this.chatManager?.agentSystemEnabled;
  }

  collectPluginTools(mcpTools = this.collectMcpTools()) {
    const registryTools = [
      ...this.snapshot.tools,
      ...this.snapshot.builtInTools,
      ...mcpTools,
      ...Object.keys(typeof window !== 'undefined' ? window.toolsRegistry || {} : {}).map(name => ({
        name, source: 'dynamic_registry',
      })),
    ];
    const reserved = SnapshotPluginCatalog.reservePluginToolOrigins(registryTools);
    const catalog = SnapshotPluginCatalog.collectPluginToolCatalog(this.pluginManager, reserved);
    this.pluginCatalogDiagnostics = catalog.diagnostics;
    this.pluginCollisionNames = catalog.collisions;
    this.integrationStatus.pluginToolsLoaded = catalog.tools.length;
    this.integrationStatus.diagnostics = [...this.snapshot.diagnostics, ...catalog.diagnostics];
    return catalog.tools;
  }

  getPluginCatalogDecision(name) {
    const tools = this.collectPluginTools();
    return { collision: this.pluginCollisionNames.has(name), tool: tools.find(tool => tool.name === name) || null };
  }

  collectEffectiveTools() {
    const mcpTools = this.collectMcpTools();
    const pluginTools = this.collectPluginTools(mcpTools);
    return this.mergeToolsByName([...this.snapshot.tools, ...mcpTools, ...pluginTools])
      .filter(tool => !this.pluginCollisionNames.has(tool.name));
  }

  normalizeToolSchema(tool) {
    return (
      tool?.parameters ||
      tool?.inputSchema ||
      tool?.input_schema ||
      tool?.schema || {
        type: 'object',
        properties: {},
        required: [],
      }
    );
  }

  /**
   * Split text into retrieval tokens.
   *
   * Two things beyond the plain ASCII split:
   *
   * - The camelCase split is what lets `jumpToGene` match "jump gene", but it
   *   also chops a trailing-capital gene symbol (`lysC` -> `lys`). The unsplit
   *   form is kept alongside so both spellings match.
   * - CJK text survives. Splitting on `[^a-z0-9]+` dropped it entirely, so a
   *   Chinese query produced zero tokens, scored no tool above threshold, and
   *   fell back to the ten generic tools — out of 216 — for every request. The
   *   app ships a zh-CN locale, so that was a silent capability cliff for half
   *   its users.
   */
  tokenizeSearchText(value) {
    const raw = ToolRetrievalLanguage.normalizeChinese(String(value || '').normalize('NFKC'));
    const tokens = [];

    const spaced = raw.replace(/([a-z])([A-Z])/g, '$1 $2');
    // Unsplit words, so `lysC` also contributes `lysc`.
    for (const spelling of new Set([spaced, raw])) {
      const words =
        spelling
          .replace(CJK_RUN_PATTERN, ' ')
          .toLowerCase()
          .match(/[\p{L}\p{M}\p{N}]+/gu) || [];
      for (const word of words) {
        if (word.length <= 2 || DYNAMIC_TOOL_STOP_WORDS.has(word)) continue;
        tokens.push(word);
        const unaccented = word.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1');
        if (unaccented !== word) tokens.push(unaccented.normalize('NFC'));
      }
    }

    // CJK has no word delimiters: index each run plus its 2- and 3-character
    // n-grams, so terms like "基因" and "基因组" inside a longer run match.
    for (const run of raw.match(CJK_RUN_PATTERN) || []) {
      const characters = Array.from(run);
      if (characters.length >= 2) tokens.push(run);
      for (const width of [2, 3]) {
        for (let index = 0; index + width <= characters.length; index += 1) {
          tokens.push(characters.slice(index, index + width).join(''));
        }
      }
    }

    return [...new Set(tokens)];
  }

  expandSearchTerms(tokens) {
    const expanded = new Set(tokens);
    for (const token of tokens) {
      if (Object.hasOwn(RETRIEVAL_ACTION_ALIASES, token)) {
        for (const alias of RETRIEVAL_ACTION_ALIASES[token]) expanded.add(alias);
      }
      // The tool registry is written in English. Without this bridge a Chinese
      // query can be tokenized correctly and still match nothing.
      if (Object.hasOwn(CJK_RETRIEVAL_LEXICON, token)) {
        for (const alias of CJK_RETRIEVAL_LEXICON[token]) expanded.add(alias);
      }
      if (token.endsWith('s') && token.length > 3) expanded.add(token.slice(0, -1));
      if (token.endsWith('ing') && token.length > 5) expanded.add(token.slice(0, -3));
    }
    return [...expanded];
  }

  getToolSearchFields(tool) {
    const schema = this.normalizeToolSchema(tool);
    const parameterNames = Object.keys(schema?.properties || {});
    const keywordText = Array.isArray(tool?.keywords) ? tool.keywords.join(' ') : '';
    return {
      name: this.tokenizeSearchText(tool?.name),
      keywords: this.tokenizeSearchText(keywordText),
      description: this.tokenizeSearchText(tool?.description),
      category: this.tokenizeSearchText(`${tool?.category || ''} ${tool?.subcategory || ''}`),
      parameters: this.tokenizeSearchText(parameterNames.join(' ')),
    };
  }

  buildRetrievalIndex(tools) {
    const documents = new Map();
    const documentFrequency = new Map();
    const validTools = (Array.isArray(tools) ? tools : []).filter(tool => tool?.name);

    for (const tool of validTools) {
      const fields = this.getToolSearchFields(tool);
      documents.set(tool.name, fields);
      const uniqueTokens = new Set(Object.values(fields).flat());
      for (const token of uniqueTokens) {
        documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
      }
    }

    return {
      documents,
      documentFrequency,
      documentCount: Math.max(validTools.length, 1),
    };
  }

  getInverseDocumentFrequency(token) {
    const frequency = this.retrievalIndex?.documentFrequency?.get(token) || 0;
    const count = this.retrievalIndex?.documentCount || 1;
    return Math.log(1 + (count + 1) / (frequency + 1));
  }

  splitRetrievalClauses(query) {
    const text = String(query || '').trim();
    if (!text) return [];
    const clauses = ToolRetrievalLanguage.splitOutsideQuotes(
      text,
      new RegExp(
        `\\b(?:and\\s+then|then|after\\s+that|next|finally)\\b|${ToolRetrievalLanguage.localizedSequence.source}|[;；\n]`,
        'giu'
      )
    );
    return clauses.length > 1 ? ToolRetrievalLanguage.joinNewTabLoad(clauses) : [text];
  }

  normalizeMcpTool(tool) {
    const name = this.getToolName(tool) || String(tool?.tool_name || tool?.id || '');
    if (!name) return null;

    const serverName = tool.serverName || tool.server_name || 'MCP Server';
    const serverCategory = tool.serverCategory || tool.server_category || tool.category || 'general';
    const category = String(serverCategory).startsWith('mcp_') ? serverCategory : `mcp_${serverCategory}`;
    const schema = this.normalizeToolSchema(tool);
    const keywordParts = [
      name,
      name.replace(/[_-]+/g, ' '),
      serverName,
      serverCategory,
      ...(Array.isArray(tool.keywords) ? tool.keywords : []),
    ]
      .map(value => String(value || '').trim())
      .filter(Boolean);

    return {
      ...tool,
      name,
      description: tool.description || `${serverName} MCP tool`,
      category,
      source: 'mcp',
      execution_type: 'mcp',
      parameters: schema,
      inputSchema: schema,
      serverId: tool.serverId || tool.server_id,
      serverName,
      serverCategory,
      priority: Number.isFinite(tool.priority) ? tool.priority : 1,
      keywords: [...new Set(keywordParts)],
    };
  }

  collectMcpTools() {
    const manager = this.chatManager?.mcpServerManager;
    if (!manager || typeof manager.getAllAvailableTools !== 'function') {
      this.integrationStatus.mcpToolsLoaded = 0;
      return [];
    }

    try {
      const tools = manager
        .getAllAvailableTools()
        .map(tool => this.normalizeMcpTool(tool))
        .filter(Boolean);
      const toolsWithFallbacks = this.mergeToolsByName([...tools, ...this.collectKnownMcpFallbackTools(tools)]);
      this.integrationStatus.mcpToolsLoaded = toolsWithFallbacks.length;
      return toolsWithFallbacks;
    } catch (error) {
      console.warn('[DynamicToolsSnapshotAdapter] Failed to collect MCP tools:', error.message);
      const fallbackTools = this.collectKnownMcpFallbackTools();
      this.integrationStatus.mcpToolsLoaded = fallbackTools.length;
      return fallbackTools;
    }
  }

  collectKnownMcpFallbackTools(existingTools = []) {
    const manager = this.chatManager?.mcpServerManager;
    if (!manager) return [];

    const existingNames = new Set(existingTools.map(tool => this.getToolName(tool)).filter(Boolean));
    const existingServerIds = new Set(
      existingTools.map(tool => String(tool?.serverId || tool?.server_id || '')).filter(Boolean)
    );
    const fallbackDefinitions = {
      'deep-gene-research': {
        name: 'deep-gene-research',
        description:
          'Perform Deep Gene Research for a gene and return research task status, final report URLs, detailed research data, and annotation proposals.',
        inputSchema: {
          type: 'object',
          properties: {
            geneSymbol: {
              type: 'string',
              description: 'Gene symbol, locus tag, or identifier to research.',
            },
            organism: {
              type: 'string',
              description: 'Organism name, for example Escherichia coli.',
            },
            includeCodeXomicsAnnotationProposal: {
              type: 'boolean',
              description: 'Whether to request a conservative CodeXomics annotationProposal.',
              default: true,
            },
          },
          required: ['geneSymbol', 'organism'],
        },
      },
    };

    const serverStatuses =
      typeof manager.getServerStatus === 'function'
        ? manager.getServerStatus()
        : Array.from(manager.activeServers || []).map(serverId => ({
            id: serverId,
            connected: true,
            ...(manager.servers?.get(serverId) || {}),
          }));

    return serverStatuses
      .filter(
        server =>
          server?.connected &&
          fallbackDefinitions[server.id] &&
          !existingNames.has(server.id) &&
          !existingServerIds.has(server.id)
      )
      .map(server =>
        this.normalizeMcpTool({
          ...fallbackDefinitions[server.id],
          serverId: server.id,
          serverName: server.name || fallbackDefinitions[server.id].name,
          serverCategory: server.category || 'research',
          protocol: server.protocol || 'streamable-http',
        })
      )
      .filter(Boolean);
  }

  mergeToolsByName(tools) {
    const merged = [];
    const seen = new Set();
    for (const tool of tools) {
      const name = this.getToolName(tool);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      merged.push(tool);
    }
    return merged;
  }

  prepareScoringQuery(query) {
    const text = String(query || '').toLowerCase();
    // Accept legacy searches without publishing obsolete keywords to tool catalogs.
    const tokens = this.tokenizeSearchText(String(query || '').replace(/\bcircos\b/gi, 'circular genome plot'));
    const terms = this.expandSearchTerms(tokens);
    return { text, terms, normalizedQuery: tokens.join(' ') };
  }

  scoreTool(tool, query, context = {}) {
    return this.scorePreparedTool(tool, this.prepareScoringQuery(query), context);
  }

  scorePreparedTool(tool, { text, terms, normalizedQuery }, context = {}) {
    const fields = [tool.name, tool.description, tool.category, ...(Array.isArray(tool.keywords) ? tool.keywords : [])]
      .join(' ')
      .toLowerCase();

    let score = 0;
    const toolName = String(tool.name || '').toLowerCase();
    if (text.includes(toolName)) score += 8;

    const normalizedToolName = toolName.replace(/[^a-z0-9]+/g, ' ').trim();
    if (normalizedToolName && text.includes(normalizedToolName)) score += 6;

    // Match name parts against the *expanded* terms. This is the strongest
    // relevance signal in the function, and comparing it against raw tokens
    // meant a translated term ("基因组" -> "genome") could never earn it.
    const nameParts = toolName.split(/[^a-z0-9]+/).filter(part => part.length > 2);
    const matchedNameParts = nameParts.filter(part => terms.includes(part));
    score += matchedNameParts.length * 4;
    if (nameParts[0] && matchedNameParts.includes(nameParts[0])) score += 6;
    if (nameParts.length > 0 && nameParts.every(part => matchedNameParts.includes(part))) {
      score += 12;
    }

    for (const keyword of tool.keywords || []) {
      const normalizedKeyword = String(keyword || '').toLowerCase();
      if (normalizedKeyword.length > 1 && text.includes(normalizedKeyword)) {
        score += 3;
      }
    }

    for (const term of terms) {
      // A single broad word such as "sequence" appears in many genomic tools.
      // Treat free-text field matches as weak evidence; two matching terms are
      // enough to pass selection, while exact names and keywords remain strong.
      if (fields.includes(term)) score += 0.35;
    }

    const indexedFields = this.retrievalIndex?.documents?.get(tool.name) || this.getToolSearchFields(tool);
    const fieldWeights = {
      name: 3.2,
      keywords: 2.4,
      parameters: 1.5,
      category: 0.9,
      description: 0.7,
    };
    for (const term of terms) {
      const idf = this.getInverseDocumentFrequency(term);
      for (const [fieldName, tokens] of Object.entries(indexedFields)) {
        if (tokens.includes(term)) score += idf * fieldWeights[fieldName];
      }
    }

    for (const keyword of tool.keywords || []) {
      const phrase = this.tokenizeSearchText(keyword).join(' ');
      if (phrase && normalizedQuery.includes(phrase)) score += 4;
    }

    if (tool.execution?.requires_data && context.hasData === false) score -= 1.5;
    if (tool.execution?.requires_network && context.hasNetwork === false) score -= 1.5;

    if (
      toolName === 'blast_sequence_from_region' &&
      (text.includes('blast_sequence_from_region') ||
        (/\bblast\b/.test(text) &&
          /\b(region|range|coordinates?|current region|genomic region|chromosome)\b/.test(text) &&
          /\b(start|end|from|to|\d+)\b/.test(text)))
    ) {
      score += 10;
    }

    // Built-in status and registry priority are ranking preferences, not relevance
    // evidence. Applying them to unmatched tools makes every built-in exceed the
    // selection threshold, so unrelated prompts receive the full registry.
    if (score > 0) {
      if (tool.isBuiltIn || this.builtInTools.builtInToolsMap.has(tool.name)) score += 0.1;
      const priority = Number.isFinite(tool.priority) ? tool.priority : 5;
      score += Math.max(0, 6 - priority) * 0.02;
    }
    return score;
  }

  rankRelevantTools(query, context = {}, retrievalEnglish = '') {
    const allowCoordination = this.isAgentSystemEnabled(context);
    const validTools = this.collectEffectiveTools().filter(tool => {
      if (!tool || !tool.name) return false;
      if (tool.category === 'coordination' && !allowCoordination) return false;
      return true;
    });
    const clauses = this.splitRetrievalClauses(query);
    const workspaceActions = clauses.map(clause => ToolRetrievalLanguage.workspaceAction(clause));
    const prepared = this.prepareScoringQuery(query);
    const preparedClauses = clauses.map(clause =>
      clause.toLowerCase() === prepared.text ? prepared : this.prepareScoringQuery(clause)
    );
    const queryText = prepared.text;
    const preparedEnglish = retrievalEnglish ? this.prepareScoringQuery(retrievalEnglish) : null;
    const englishClauses = retrievalEnglish ? this.splitRetrievalClauses(retrievalEnglish) : [];
    const preparedEnglishClauses =
      englishClauses.length === clauses.length ? englishClauses.map(clause => this.prepareScoringQuery(clause)) : [];
    const hasEvidence = (tool, { text, terms, normalizedQuery }) => {
      const fields = this.retrievalIndex?.documents?.get(tool.name) || this.getToolSearchFields(tool);
      const allFieldTokens = new Set(Object.values(fields).flat());
      const matchedTerms = terms.filter(term => allFieldTokens.has(term));
      const toolName = String(tool.name || '').toLowerCase();
      const normalizedName = this.tokenizeSearchText(toolName).join(' ');
      const directNameMatch = text.includes(toolName) || (normalizedName.length > 2 && text.includes(normalizedName));
      const keywordPhraseMatch = (tool.keywords || []).some(keyword => {
        const phrase = this.tokenizeSearchText(keyword).join(' ');
        return phrase.length > 2 && normalizedQuery.includes(phrase);
      });
      const matchedNameTerms = fields.name.filter(term => terms.includes(term));
      return (
        directNameMatch ||
        keywordPhraseMatch ||
        matchedTerms.length >= 2 ||
        (matchedNameTerms.length > 0 && matchedNameTerms.length === fields.name.length)
      );
    };
    const ranked = validTools
      .map(tool => {
        const localScore = this.scorePreparedTool(tool, prepared, context);
        const englishScore =
          preparedEnglish && hasEvidence(tool, preparedEnglish)
            ? this.scorePreparedTool(tool, preparedEnglish, context) * 0.9
            : 0;
        const globalScore = Math.max(localScore, englishScore);
        const clauseScores = preparedClauses.map((clause, index) => {
          const local = clause === prepared ? localScore : this.scorePreparedTool(tool, clause, context);
          const english = preparedEnglishClauses[index];
          const translated =
            english && hasEvidence(tool, english) ? this.scorePreparedTool(tool, english, context) * 0.9 : 0;
          return Math.max(local, translated);
        });
        const bestClauseScore = clauseScores.length > 0 ? Math.max(...clauseScores) : 0;
        const matchedClauses = clauseScores.filter(score => score > 0.6).length;
        return {
          tool,
          score: globalScore + bestClauseScore * 0.35 + matchedClauses * 0.15,
          exactName: tool.name.toLowerCase() === queryText.trim(),
          globalScore,
          clauseScores,
        };
      })
      .filter(
        entry =>
          entry.score > 0.6 &&
          (hasEvidence(entry.tool, prepared) || (preparedEnglish && hasEvidence(entry.tool, preparedEnglish)))
      )
      .sort(
        (a, b) =>
          Number(b.exactName) - Number(a.exactName) || b.score - a.score || a.tool.name.localeCompare(b.tool.name)
      );

    return { ranked, clauses, workspaceActions };
  }

  selectRelevantTools(
    query,
    context = {},
    limit = Infinity,
    retrieval = this.rankRelevantTools(query, context),
    { reserved = [], eligible = () => true } = {}
  ) {
    let scoredTools = retrieval.ranked.filter(entry => eligible(entry.tool.name));

    // Avoid offering overlapping view and file operations for a single explicit workspace action.
    const actions = retrieval.workspaceActions;
    if (actions.length && actions.every(name => name === 'set_display_mode')) {
      scoredTools = scoredTools.filter(entry => !['switch_to_view', 'open_new_view', 'close_view'].includes(entry.tool.name));
    }
    if (actions.length && actions.every(name => name === 'create_genome_tab')) {
      scoredTools = scoredTools.filter(entry => !['open_new_view', 'load_genome_file', 'load_annotation_file'].includes(entry.tool.name));
    }

    if (retrieval.clauses.length === 1 && ToolRetrievalLanguage.isRestrictionDisplayAction(query)) {
      const analysisTools = [
        'list_restriction_enzymes',
        'find_restriction_sites',
        'virtual_digest',
        'toggle_restriction_enzyme_browser',
      ];
      scoredTools = scoredTools.filter(entry => !analysisTools.includes(entry.tool.name));
    }

    const originalQueryText = String(query || '');
    const queryText = originalQueryText.toLowerCase();
    const fallbackGeneSelectionIntent = (() => {
      const explicitSelection =
        /\b(?:select|highlight|choose|pick|activate)\s+(?:the\s+)?(?:[A-Za-z][A-Za-z0-9_.-]*\s+gene|gene(?:\s+(?:named|called))?\s+[A-Za-z][A-Za-z0-9_.-]*)\b/i.test(
          originalQueryText
        ) ||
        /\b(?:select|highlight|choose|pick|activate)\s+(?:the\s+)?(?:active|current|selected)?\s*gene\b/i.test(
          originalQueryText
        );
      if (explicitSelection && !/\b(?:all|every|multiple)\b/i.test(originalQueryText)) return true;
      const shorthandMatch = originalQueryText.match(
        /\b(?:select|highlight|choose|pick|activate)\s+(?:the\s+)?([A-Za-z][A-Za-z0-9_.-]*)\b/i
      );
      if (!shorthandMatch) return false;
      const hasNonGeneTarget =
        /\b(?:all|every|multiple|primers?|themes?|styles?|modes?|models?|providers?|options?|items?|views?|tabs?|tracks?|files?|regions?|sequences?|annotations?|features?|chromosomes?|positions?|colou?rs?|accents?|presets?|dna|rna|proteins?)\b/i.test(
          originalQueryText
        );
      return !hasNonGeneTarget && /[A-Z0-9]/.test(shorthandMatch[1].substring(1));
    })();
    const hasGeneSelectionIntent =
      typeof this.chatManager?.isGeneSelectionRequest === 'function'
        ? this.chatManager.isGeneSelectionRequest(originalQueryText)
        : fallbackGeneSelectionIntent;
    const isDirectGeneSelection =
      hasGeneSelectionIntent && !/\b(find|search|locate|look\s+for|jump|navigate|zoom|centre|center)\b/.test(queryText);
    if (isDirectGeneSelection && scoredTools.some(entry => entry.tool.name === 'select_gene')) {
      scoredTools = scoredTools.filter(
        entry => !['find_gene_by_name', 'jump_to_gene', 'zoom_to_gene'].includes(entry.tool.name)
      );
    }

    const isNonGeneSelection =
      /\b(?:select|choose|use|switch\s+to)\b[\s\S]*?\b(?:genes?|primers?|themes?|styles?|modes?|models?|providers?|options?|items?|views?|tabs?|tracks?|files?|regions?|sequences?|annotations?|features?|chromosomes?|positions?|colou?rs?|accents?|presets?)\b/.test(
        queryText
      ) ||
      /\b(?:themes?|styles?|modes?|models?|providers?|colou?rs?|accents?|presets?)\b[\s\S]*?\b(?:select|choose|use|switch)\b/.test(
        queryText
      );
    if (isNonGeneSelection && !isDirectGeneSelection) {
      scoredTools = scoredTools.filter(
        entry => !['select_gene', 'find_gene_by_name', 'jump_to_gene', 'zoom_to_gene'].includes(entry.tool.name)
      );
    }

    const selected = [];
    // Keep reserved matches in their clause's ranking so a weaker match for an already
    // satisfied clause cannot crowd out the best match for the next instruction.
    const selectedNames = new Set(reserved);
    for (const [index, clause] of retrieval.clauses.entries()) {
      const requested = this.chatManager?.getRequestedGelOperation?.(clause)?.tool || retrieval.workspaceActions[index];
      const tool = this.toolsByName.get(requested);
      if (!tool || !eligible(tool.name) || selected.length >= limit || selectedNames.has(tool.name)) continue;
      selected.push(tool);
      selectedNames.add(tool.name);
    }

    if (actions.some(name => ['close_genome_tab', 'detach_genome_tab', 'reorder_genome_tabs'].includes(name))) {
      const list = this.toolsByName.get('list_genome_tabs');
      if (list && eligible(list.name) && selected.length < limit && !selectedNames.has(list.name)) {
        selected.push(list);
        selectedNames.add(list.name);
      }
    }

    // Multi-step requests need at least one candidate from every clause before
    // the global ranking fills the remaining budget. This avoids a dominant
    // first action crowding later workflow steps out of a small-model prompt.
    if (retrieval.clauses.length > 1 && Number.isFinite(limit)) {
      const candidatesByClause = retrieval.clauses.map((_, index) =>
        scoredTools
          .filter(entry => entry.clauseScores[index] > 0.6)
          .sort((a, b) => b.clauseScores[index] - a.clauseScores[index])
          .slice(0, 2)
      );
      for (const rank of [0, 1]) {
        for (const candidates of candidatesByClause) {
          const tool = candidates[rank]?.tool;
          if (!tool || selectedNames.has(tool.name) || selected.length >= limit) continue;
          selected.push(tool);
          selectedNames.add(tool.name);
        }
      }
    }

    for (const entry of scoredTools) {
      if (selectedNames.has(entry.tool.name) || selected.length >= limit) continue;
      selected.push(entry.tool);
      selectedNames.add(entry.tool.name);
    }

    return selected;
  }

  sanitizeNativeSchema(schema, isRoot = false) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      return { type: 'object', properties: {}, required: [], additionalProperties: false };
    }
    const allowed = new Set([
      'type',
      'description',
      'properties',
      'required',
      'items',
      'enum',
      'const',
      'oneOf',
      'anyOf',
      'allOf',
      'minimum',
      'maximum',
      'exclusiveMinimum',
      'exclusiveMaximum',
      'minLength',
      'maxLength',
      'minItems',
      'maxItems',
      'pattern',
      'additionalProperties',
    ]);
    const sanitized = {};
    const inlineRequiredProperties = [];
    for (const [key, value] of Object.entries(schema)) {
      if (!allowed.has(key)) continue;
      if (key === 'properties' && value && typeof value === 'object') {
        sanitized.properties = Object.fromEntries(
          Object.entries(value).map(([name, propertySchema]) => {
            if (propertySchema?.required === true) inlineRequiredProperties.push(name);
            const normalizedProperty = this.sanitizeNativeSchema(propertySchema, false);
            // Some legacy registry schemas put `required: true|false` on a
            // property. JSON Schema and native tool APIs require an array on
            // the containing object, and Ollama rejects the boolean form.
            if (typeof normalizedProperty.required === 'boolean') delete normalizedProperty.required;
            return [name, normalizedProperty];
          })
        );
      } else if (key === 'items') {
        sanitized.items = this.sanitizeNativeSchema(value, false);
      } else if (['oneOf', 'anyOf', 'allOf'].includes(key) && Array.isArray(value)) {
        sanitized[key] = value.map(item => this.sanitizeNativeSchema(item, false));
      } else {
        sanitized[key] = value;
      }
    }
    if (!sanitized.type && sanitized.properties) sanitized.type = 'object';
    if (sanitized.type === 'object') {
      sanitized.properties = sanitized.properties || {};
      sanitized.required = [
        ...new Set([...(Array.isArray(sanitized.required) ? sanitized.required : []), ...inlineRequiredProperties]),
      ];
      if (sanitized.additionalProperties === undefined) {
        sanitized.additionalProperties = isRoot || Object.keys(sanitized.properties).length > 0 ? false : true;
      }
    }
    return sanitized;
  }

  getGenomeWindows(context = {}) {
    const windows = Array.isArray(context?.workspaceWindows) ? context.workspaceWindows : [];
    return windows.filter(w => w && !w.documentKind);
  }

  getScopedWindows(context = {}) {
    const windows = Array.isArray(context.workspaceWindows) ? context.workspaceWindows.filter(Boolean) : [];
    const scope = context.workspaceScope;
    if (scope?.unresolvedCount) return [];
    if (scope?.mode === 'selected') {
      const ids = new Set(scope.windowIds);
      return windows.filter(w => ids.has(w.windowId));
    }
    if (scope?.mode === 'active' || (!scope && context.isWorkspaceChat)) {
      const activeId = context.activeWindowId || windows.find(w => w.isActiveInWorkspace || w.isFocused)?.windowId;
      return windows.filter(w => w.windowId === activeId);
    }
    return windows;
  }

  isMultiGenomeContext(context = {}) {
    return this.getScopedWindows(context).filter(w => !w.documentKind).length >= 2;
  }

  static WINDOW_ROUTING_EXCLUDED = Object.freeze(
    new Set([
      'list_genome_tabs',
      'switch_genome_tab',
      'close_genome_tab',
      'run_on_tabs',
      'compare_genomes',
      'list_analysis_runs',
      'get_analysis_run',
      'manage_project',
      'list_plugins',
      'get_plugin_info',
      'list_skills',
      'get_skill',
      'list_protocols',
      'get_protocol',
      'select_experiment_protocols',
      'calculate_protocol_mix',
      'save_custom_protocol',
      'list_available_tools',
      'download_internet_file',
      'utility_download_internet_file',
      'get_working_directory',
      'set_working_directory',
      'view_markdown_file',
      'write_markdown_file',
      'read_document',
      'remember_memory',
      'forget_memory',
      'recall_memory',
      'search_workspace',
      'kb_search',
      'kb_get',
      'kb_upsert',
      'kb_archive',
      'add_task',
      'update_task',
      'delete_task',
      'list_tasks',
      'clear_tasks',
      'clear_completed_tasks',
      'update_agent_setting',
      'get_agent_settings',
      'toggle_agent_mode',
      'evo2_generate',
      'evo2_get_result',
      'evo2_cancel',
      'toggle_chatbox',
      'set_chatbox_layout',
      'set_chatbox_minimized',
      'utility_toggle_chatbox',
      'utility_set_chatbox_layout',
      'utility_set_chatbox_minimized',
    ])
  );

  applyWindowRoutingParams(name, baseParameters, includeWindowRoutingParams = false) {
    const parameters = {
      ...baseParameters,
      properties: { ...(baseParameters?.properties || {}) },
      ...(Array.isArray(baseParameters?.required) ? { required: [...baseParameters.required] } : {}),
    };
    if (includeWindowRoutingParams && !DynamicToolsSnapshotAdapter.WINDOW_ROUTING_EXCLUDED.has(name)) {
      const windowIdRequired = Boolean(SnapshotToolSideEffects?.requiresStaticWindowTarget?.(name));
      if (!parameters.properties.windowId) {
        parameters.properties.windowId = {
          type: 'string',
          description: windowIdRequired
            ? 'Required in multi-genome scope. Target a specific open genome tab by its windowId (from Current Context or list_genome_tabs).'
            : 'Optional for read-only calls. Target a specific open genome tab by its windowId (from Current Context or list_genome_tabs). Required when modifying state, navigating, or targeting a specific window in multi-genome scope.',
        };
      }
      if (windowIdRequired) {
        const required = Array.isArray(parameters.required) ? parameters.required : [];
        if (!required.includes('windowId')) required.push('windowId');
        parameters.required = required;
      }
      if (!parameters.properties.expected_genome) {
        parameters.properties.expected_genome = {
          type: 'string',
          description:
            'Optional safety guard. Copy genomeName exactly from the target tab, including its version suffix and file extension. Never use recordKey or a display title. Omit if unknown. A mismatch blocks the call.',
        };
      }
    }
    return parameters;
  }

  getAdvertisedParameterSchema(tool) {
    const schema = this.sanitizeNativeSchema(this.normalizeToolSchema(tool), true);
    // Keep the zero-based frame alias valid for existing callers, but give models
    // only the one-based spelling that matches user requests for reading frames.
    if (this.getToolName(tool) === 'translate_dna' && schema.properties?.reading_frame) {
      delete schema.properties.frame;
    }
    return schema;
  }

  toNativeFunctionTool(tool, options = {}) {
    const name = this.getToolName(tool);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) return null;
    const baseParameters = this.getAdvertisedParameterSchema(tool);
    const parameters = this.applyWindowRoutingParams(name, baseParameters, Boolean(options.includeWindowRoutingParams));
    let description = String(tool?.description || `${name} CodeXomics tool`);
    if (name === 'manage_project' && this.projectContract) {
      // Keep every operation and constraint. Full field documentation is available
      // through describe_actions, independently of the selected conversation scope.
      description = description.split('\n')[0];
      const documented = new Set(['action', 'scope', 'includeDetails', 'includeText', 'filePath', 'fileIds', 'projectId']);
      for (const [key, field] of Object.entries(parameters.properties)) {
        if (!documented.has(key)) delete field.description;
      }
    }
    const propertyNames = Object.keys(parameters.properties || {});
    const requiredNames = new Set(parameters.required || []);
    const strictCompatible =
      parameters.additionalProperties === false && propertyNames.every(propertyName => requiredNames.has(propertyName));
    return {
      type: 'function',
      function: {
        name,
        description: description.slice(0, 1024),
        parameters,
        strict: strictCompatible,
      },
    };
  }

  validateSchemaValue(value, schema, path = '$') {
    if (!schema || typeof schema !== 'object') return [];
    const errors = [];
    for (const keyword of ['oneOf', 'anyOf']) {
      if (!Array.isArray(schema[keyword])) continue;
      const branches = schema[keyword];
      const matches = branches.filter(branch => this.validateSchemaValue(value, branch, path).length === 0).length;
      if (matches === 0 || (keyword === 'oneOf' && matches !== 1)) {
        const choices = branches.every(branch => Array.isArray(branch.required))
          ? `: ${branches.map(branch => branch.required.join(' + ')).join(' | ')}`
          : '';
        const count = keyword === 'oneOf' ? 'exactly one' : 'at least one';
        errors.push(`${path} must match ${count} alternative (matched ${matches})${choices}`);
      }
    }

    if (Array.isArray(schema.allOf)) {
      for (const candidate of schema.allOf) errors.push(...this.validateSchemaValue(value, candidate, path));
    }
    const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
    const matchesType = type =>
      (type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) ||
      (type === 'array' && Array.isArray(value)) ||
      (type === 'string' && typeof value === 'string') ||
      (type === 'number' && typeof value === 'number' && Number.isFinite(value)) ||
      (type === 'integer' && Number.isInteger(value)) ||
      (type === 'boolean' && typeof value === 'boolean') ||
      (type === 'null' && value === null);
    const typeMatches = types.length === 0 || types.some(matchesType);
    if (!typeMatches) return [`${path} must be ${types.join(' or ')}`];

    if (Array.isArray(schema.enum) && !schema.enum.some(candidate => Object.is(candidate, value))) {
      errors.push(`${path} must be one of ${schema.enum.join(', ')}`);
    }
    if (Object.prototype.hasOwnProperty.call(schema, 'const') && !Object.is(schema.const, value)) {
      errors.push(`${path} must equal ${JSON.stringify(schema.const)}`);
    }
    if (typeof value === 'number') {
      if (Number.isFinite(schema.minimum) && value < schema.minimum) {
        errors.push(`${path} must be >= ${schema.minimum}`);
      }
      if (Number.isFinite(schema.exclusiveMinimum) && value <= schema.exclusiveMinimum) {
        errors.push(`${path} must be > ${schema.exclusiveMinimum}`);
      }
      if (Number.isFinite(schema.exclusiveMaximum) && value >= schema.exclusiveMaximum) {
        errors.push(`${path} must be < ${schema.exclusiveMaximum}`);
      }
      if (Number.isFinite(schema.maximum) && value > schema.maximum) {
        errors.push(`${path} must be <= ${schema.maximum}`);
      }
    }
    if (typeof value === 'string') {
      if (Number.isFinite(schema.minLength) && value.length < schema.minLength) errors.push(`${path} is too short`);
      if (Number.isFinite(schema.maxLength) && value.length > schema.maxLength) errors.push(`${path} is too long`);
      if (schema.pattern) {
        try {
          if (!new RegExp(schema.pattern).test(value)) errors.push(`${path} does not match required pattern`);
        } catch (error) {
          errors.push(`${path} has an invalid registry pattern`);
        }
      }
    }
    if (Array.isArray(value)) {
      if (Number.isFinite(schema.minItems) && value.length < schema.minItems) errors.push(`${path} has too few items`);
      if (Number.isFinite(schema.maxItems) && value.length > schema.maxItems) errors.push(`${path} has too many items`);
      value.forEach((item, index) => errors.push(...this.validateSchemaValue(item, schema.items, `${path}[${index}]`)));
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const properties = schema.properties || {};
      for (const required of schema.required || []) {
        if (!Object.prototype.hasOwnProperty.call(value, required)) errors.push(`${path}.${required} is required`);
      }
      for (const [key, propertyValue] of Object.entries(value)) {
        if (Object.hasOwn(properties, key)) {
          errors.push(...this.validateSchemaValue(propertyValue, properties[key], `${path}.${key}`));
        } else if (schema.additionalProperties === false) {
          errors.push(
            `${path}.${key} is not allowed. Accepted fields: ${Object.keys(properties).join(', ') || '(none)'}`
          );
        } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
          errors.push(...this.validateSchemaValue(propertyValue, schema.additionalProperties, `${path}.${key}`));
        }
      }
    }
    return errors;
  }

  getToolDefinition(name) {
    if (!String(name || '').includes('.')) {
      return this.toolsByName.get(name) || this.collectMcpTools().find(tool => tool.name === name);
    }
    return this.collectEffectiveTools().find(tool => tool.name === name);
  }

  validateToolCall(toolName, parameters, options = {}) {
    const tool = this.getToolDefinition(toolName);
    if (!tool) return { valid: false, errors: [`Unknown tool: ${toolName}`] };
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
      return { valid: false, errors: ['Tool parameters must be a JSON object'] };
    }
    const baseSchema = this.sanitizeNativeSchema(this.normalizeToolSchema(tool), true);
    const schema = this.applyWindowRoutingParams(
      this.getToolName(tool),
      baseSchema,
      Boolean(options.includeWindowRoutingParams)
    );
    const errors = this.validateSchemaValue(parameters, schema);
    if (toolName === 'manage_project' && this.projectContract && !errors.length) {
      try {
        this.projectContract.validateProjectInput(parameters);
      } catch (error) {
        errors.push(error.message);
      }
    }
    return { valid: errors.length === 0, errors, schema };
  }

  getResidentToolNames(context = {}) {
    const allowCoordination = this.isAgentSystemEnabled(context);
    return this.snapshot.tools
      .filter(tool => tool?.resident === true && (allowCoordination || tool.category !== 'coordination'))
      .map(tool => tool.name);
  }

  getToolUnavailabilityReason(name, context = {}) {
    if (
      this.toolsByName.get(name)?.category === 'plugin_management' &&
      !['list_plugins', 'get_plugin_info', 'apply_track_preset'].includes(name)
    ) {
      return 'This plugin operation is unavailable in ChatBox. Use Plugin Management.';
    }
    if (name === 'search_workspace' && (!context.workspaceSearchMode || context.workspaceSearchMode === 'off' || context.benchmarkMode)) {
      return 'Workspace search is disabled or unavailable in this context.';
    }
    if (typeof name === 'string' && name.includes('.') && this.getPluginCatalogDecision(name).collision) {
      return 'Ambiguous tool identity; resolve the plugin catalog name collision before calling this tool.';
    }
    if (this.toolsByName.get(name)?.category === 'coordination' && !this.isAgentSystemEnabled(context)) {
      return `Tool "${name}" is unavailable because workspace agent coordination is disabled.`;
    }
    if (context.applicationTools && !context.applicationTools.includes(name)) {
      return `Tool "${name}" is registered, but is not available in the current document-tab scope (no genome tab in scope).`;
    }
    if (name === 'observe_ui' || name === 'interact_ui') {
      if (context.benchmarkMode) return `Tool "${name}" is disabled during benchmark runs.`;
      if (!context.allowVisualTools) {
        return `Tool "${name}" requires a vision-capable model and is unavailable for the current model.`;
      }
    }
    if (['remember_memory', 'forget_memory', 'recall_memory'].includes(name)) {
      if (context.benchmarkMode) return `Tool "${name}" is disabled during benchmark runs.`;
      if (!context.allowMemoryTools) {
        return `Tool "${name}" is currently unavailable because persistent long-term memory is disabled in Settings -> Memory or its IPC is unavailable.`;
      }
    }
    if (['kb_search', 'kb_get', 'kb_upsert', 'kb_archive'].includes(name)) {
      if (context.benchmarkMode) return `Tool "${name}" is disabled during benchmark runs.`;
      if (!context.allowKnowledgeTools) {
        return `Tool "${name}" is currently unavailable because Knowledge Base is disabled in Settings -> Knowledge Base or its IPC is unavailable.`;
      }
    }
    if ((name === 'list_skills' || name === 'get_skill') && context.benchmarkMode) {
      return `Tool "${name}" is disabled during benchmark runs.`;
    }
    return null;
  }

  // Apply the same restrictions before ranking fills the budget and on subsequent lookups.
  isToolAvailable(name, context = {}) {
    return this.getToolUnavailabilityReason(name, context) === null;
  }

  getVisibleTabTools(context) {
    const focus = context.workspaceFocus;
    if (focus?.kind !== 'circular' || !focus.inScope || !focus.ownerWindowId) return [];
    const scoped = this.getScopedWindows(context);
    if (
      !scoped.some(tab => tab.windowId === focus.id && tab.documentKind === 'circular') ||
      !scoped.some(tab => tab.windowId === focus.ownerWindowId && !tab.documentKind)
    ) {
      return [];
    }
    return ['get_circular_genome_settings', 'set_circular_genome_settings', 'toggle_circular_genome_plotter'];
  }

  getRequiredToolNames(context = {}, options = {}, query = '') {
    const required = [];
    if (context.workspaceSearchMode && context.workspaceSearchMode !== 'off' && !context.benchmarkMode) {
      required.push('search_workspace');
    }
    const scoped = this.getScopedWindows(context);
    const genomes = scoped.filter(w => !w.documentKind);
    const hasData = context.hasData || context.genomeBrowser?.currentChromosome;
    const hasGenome = genomes.some(w => w.genomeName || w.genomeId || w.headlessGenome || w.savedSummary);
    if (hasGenome || (hasData && (genomes.length || !context.workspaceWindows?.length))) {
      required.push('get_current_state', 'get_genome_info', 'get_sequence', 'find_gene_by_name', 'get_viewer_layout');
    }
    if (!context.documentMetadataOnly && (context.applicationTools || scoped.some(w => w.documentKind))) {
      required.push('read_document');
    }
    if (genomes.length >= 2) {
      required.push('compare_genomes', 'run_on_tabs', 'list_genome_tabs');
    }
    if (context.allowVisualTools) required.push('observe_ui');
    if (
      context.allowMemoryTools &&
      /\b(?:recall|what do you remember|(?:saved|previous) preferences?)\b|还记得|回忆|查找记忆|(?:之前|上次|保存的).*?偏好/i.test(
        query
      )
    ) {
      required.push('recall_memory');
    }
    if (
      context.allowKnowledgeTools &&
      (/\b(?:knowledge\s*base|kb)\b/i.test(query) ||
        /\b(?:extract|save|store|update|merge|record)\s+.*?\b(?:knowledge|kb|findings?|notes?|literature|paper|pdf|webpage)\b/i.test(
          query
        ) ||
        /(?:知识库|存入.*?知识|更新.*?知识|提取.*?(?:信息|内容|结论|知识)|记录到.*?项目|查找知识)/.test(query))
    ) {
      required.push('kb_search', 'kb_get', 'kb_upsert');
    }
    if (
      /\b(?:write|save|create|generate|export|translate)\b.{0,40}\b(?:markdown|\.md\b|report|document|protocol|summary)\b/i.test(
        query
      ) ||
      /(?:写|写入|生成|创建|保存|另存|导出|翻译).{0,24}(?:markdown|\.md\b|中文报告|英文报告|实验报告|实验设计报告|分析报告|总结报告|报告|文档)/i.test(
        query
      )
    ) {
      required.push('write_markdown_file');
    }
    if (options.includeSkills) {
      required.push('list_skills', 'get_skill');
    }
    if (context.agentSystemEnabled && context.hasWorkspacePeers) {
      required.push('assign_task_to_agent', 'get_agent_status');
    }
    return required;
  }

  getToolDiscoveryGuidance(context) {
    const capabilities = [
      ...(context.documentMetadataOnly ? [] : [['read_document', 'document reading']]),
      ['manage_project', 'project management'],
      ['recall_memory', 'long-term memory'],
      ['kb_upsert', 'project knowledge base'],
      ['set_viewer_layout', 'viewer layout'],
      ['interact_ui', 'UI interaction'],
      ['get_genome_info', 'genome analysis'],
    ]
      .filter(([name]) => this.toolsByName.has(name) && this.isToolAvailable(name, context))
      .map(([, label]) => label);
    return [
      'The tools shown are a subset.',
      capabilities.length ? `Discoverable capabilities include ${capabilities.join(', ')}.` : '',
      'Before concluding a capability is missing, search with list_available_tools(query="...").',
      'Once you know the name, use list_available_tools(tool_name="exact_name") to load an available tool',
      'for the next call this turn. Respect scope, authorization and configuration limits.',
      'A registered but blocked tool is not callable. Report its reason without repeating the same lookup or proposing a bypass. A successful directory lookup is not an executed operation.',
      'For metadata-only workbenches, distinguish the page type from verified contents, and listed capabilities from actual current eligibility. Do not claim to inspect widgets, read private contents, or perform operations without verified execution evidence.',
    ]
      .filter(Boolean)
      .join(' ');
  }

  getRelevantPluginTools(query, maxTools = 10, context = {}) {
    const prepared = this.prepareScoringQuery(query);
    return this.collectPluginTools()
      .map(tool => ({ tool, score: this.scorePreparedTool(tool, prepared, context) }))
      .filter(entry => entry.score > 0.6)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxTools)
      .map(entry => entry.tool);
  }

  generatePluginToolsPromptSection(query) {
    const pluginTools = this.getRelevantPluginTools(query, 10);
    if (pluginTools.length === 0) return '';
    return `\n## Plugin Tools\n\n${pluginTools
      .map(tool => `- **${tool.name}**: ${tool.description || 'Plugin tool'}`)
      .join('\n')}`;
  }

  formatParameterList(tool) {
    return JSON.stringify(this.getAdvertisedParameterSchema(tool));
  }

  splitSampleArguments(source) {
    const argumentsList = [];
    let current = '';
    let quote = null;
    let escaped = false;
    let depth = 0;

    for (const char of source) {
      if (escaped) {
        current += char;
        escaped = false;
        continue;
      }
      if (char === '\\' && quote) {
        current += char;
        escaped = true;
        continue;
      }
      if (quote) {
        current += char;
        if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        current += char;
        continue;
      }
      if (char === '{' || char === '[' || char === '(') depth += 1;
      if (char === '}' || char === ']' || char === ')') depth -= 1;
      if (char === ',' && depth === 0) {
        argumentsList.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }

    if (current.trim()) argumentsList.push(current.trim());
    return argumentsList;
  }

  parseSampleLiteral(source) {
    const value = String(source || '').trim();
    if (!value) return '';
    if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
      return value.substring(1, value.length - 1).replace(/\\(['"\\])/g, '$1');
    }
    if (/^(?:true|false)$/i.test(value)) return value.toLowerCase() === 'true';
    if (/^(?:null|none)$/i.test(value)) return null;
    if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return Number(value);

    if ((value.startsWith('{') && value.endsWith('}')) || (value.startsWith('[') && value.endsWith(']'))) {
      try {
        const jsonCompatible = value
          .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_match, inner) =>
            JSON.stringify(inner.replace(/\\'/g, "'").replace(/\\\\/g, '\\'))
          )
          .replace(/\bTrue\b/g, 'true')
          .replace(/\bFalse\b/g, 'false')
          .replace(/\bNone\b/g, 'null');
        return JSON.parse(jsonCompatible);
      } catch (error) {
        return undefined;
      }
    }

    return value;
  }

  buildCanonicalSampleCall(tool, sample) {
    const rawCall = sample?.tool_call;
    if (!rawCall) return null;

    if (typeof rawCall === 'object') {
      const name = rawCall.tool_name || rawCall.name || tool.name;
      let parameters = rawCall.parameters ?? rawCall.arguments ?? {};
      if (typeof parameters === 'string') {
        try {
          parameters = JSON.parse(parameters);
        } catch (error) {
          return null;
        }
      }
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) return null;
      return { tool_name: name, parameters };
    }

    const callText = String(rawCall).trim();
    try {
      const parsed = JSON.parse(callText);
      return this.buildCanonicalSampleCall(tool, { tool_call: parsed });
    } catch (error) {
      // Most registry samples use function-like notation; parse it without eval.
    }

    const match = callText.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/);
    if (!match) return null;
    const parameters = {};
    for (const argument of this.splitSampleArguments(match[2])) {
      const equalsIndex = argument.indexOf('=');
      if (equalsIndex <= 0) return null;
      const name = argument.substring(0, equalsIndex).trim();
      const value = this.parseSampleLiteral(argument.substring(equalsIndex + 1));
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value === undefined) return null;
      parameters[name] = value;
    }

    return { tool_name: match[1], parameters };
  }

  formatSampleUsages(tools) {
    const usages = [];
    for (const tool of tools) {
      const schema = this.sanitizeNativeSchema(this.normalizeToolSchema(tool), true);
      for (const sample of tool.sample_usages || []) {
        const call = this.buildCanonicalSampleCall(tool, sample);
        if (call?.tool_name !== tool.name || this.validateSchemaValue(call.parameters, schema).length) continue;
        usages.push(`- ${tool.name}: "${sample.user_query}" -> ${JSON.stringify(call)}`);
        break;
      }
      if (usages.length >= 8) break;
    }
    return usages.join('\n');
  }

  /**
   * Render the loaded sequence names for the prompt's Current Context.
   *
   * Without them the model has nothing to copy a `chromosome` argument from and
   * falls back on whatever placeholder appears in the tool examples ("chr1"),
   * which never matches a real assembly (E. coli K-12 is "U00096").
   */
  formatChromosomeNames(genomeContext = {}, limit = 25) {
    const status = genomeContext.genomeContextStatus;
    if (['not_queried', 'out_of_scope', 'unavailable'].includes(status)) return 'Unknown (not verified)';
    if (status === 'verified_empty') return 'None (verified empty)';
    const names = Array.isArray(genomeContext.availableChromosomes)
      ? genomeContext.availableChromosomes.filter(Boolean)
      : [];
    if (names.length === 0) {
      return genomeContext.currentChromosome || (status ? 'Unknown (names not verified)' : 'None (no genome loaded)');
    }
    const shown = names.slice(0, limit).join(', ');
    return names.length > limit ? `${shown} (+${names.length - limit} more)` : shown;
  }

  buildPrompt(tools, context = {}, nativeTools = []) {
    const builtInTools = tools.filter(tool => tool.isBuiltIn || this.builtInTools.builtInToolsMap.has(tool.name));
    const pluginTools = tools.filter(tool => tool.source === 'plugin');
    const mcpTools = tools.filter(tool => tool.source === 'mcp');
    const extendedTools = tools.filter(
      tool => !builtInTools.includes(tool) && tool.source !== 'plugin' && tool.source !== 'mcp'
    );
    const genomeContext = context.genomeBrowser || {};
    const contextStatus = genomeContext.genomeContextStatus;
    const contextTarget = genomeContext.genomeContextTargetWindowId;
    const contextScope = contextTarget ? ` (windowId ${contextTarget} only)` : '';
    const contextUnknown = ['not_queried', 'out_of_scope', 'unavailable'].includes(contextStatus);
    const visibleTracks = contextUnknown ? 'Unknown (not verified)' :
      Array.isArray(genomeContext.visibleTracks) ? genomeContext.visibleTracks.join(', ') : 'None';
    const loadedFiles = contextStatus ? genomeContext.loadedFileCount ?? 'Unknown' :
      Array.isArray(genomeContext.loadedFiles) ? genomeContext.loadedFiles.length : 0;
    const overlays = genomeContext.restrictionSiteOverlays || {};
    const formatSequenceSelection = sel => {
      if (!sel || !sel.active) return null;
      const chrPrefix = sel.chromosome ? `${sel.chromosome}:` : '';
      const range =
        Array.isArray(sel.segments) && sel.segments.length > 1
          ? sel.segments.map(s => `${s.start}-${s.end}`).join(' / ')
          : `${sel.start}-${sel.end}`;
      const details = [];
      if (Number.isFinite(sel.length)) details.push(`${sel.length} bp`);
      if (sel.wrapsOrigin) details.push('wraps origin');
      if (sel.source) details.push(`source: ${sel.source}`);
      if (sel.geneName && sel.source === 'gene') details.push(`gene: ${sel.geneName}`);
      return `${chrPrefix}${range}${details.length ? ` (${details.join(', ')})` : ''}`;
    };
    const selectionText = formatSequenceSelection(genomeContext.sequenceSelection);
    const selectedGene = genomeContext.selectedGene;
    const selectedGeneText = selectedGene
      ? `${selectedGene.geneName || 'Unknown'}${
          selectedGene.locusTag && selectedGene.locusTag !== 'Unknown' ? ` (${selectedGene.locusTag})` : ''
        }${selectedGene.position ? ` [${selectedGene.position}${selectedGene.strand ? `, ${selectedGene.strand}` : ''}]` : ''}`
      : null;
    const displayContext = contextUnknown ? '' : [
      genomeContext.displayMode && `- Display mode: ${genomeContext.displayMode}`,
      genomeContext.plasmidAnalysisPanel && `- Plasmid analysis panel: ${genomeContext.plasmidAnalysisPanel}`,
      genomeContext.activeViewId && `- Active view ID: ${genomeContext.activeViewId}`,
      selectionText && `- Sequence selection: ${selectionText}`,
      selectedGeneText && `- Selected gene: ${selectedGeneText}`,
      Object.keys(overlays).length > 0 &&
        `- Restriction-site overlays (enabled by surface): ${JSON.stringify(overlays)}. These overlays are separate from the track list.`,
    ]
      .filter(Boolean)
      .join('\n');

    const nativeNames = new Set(nativeTools.map(tool => tool.function.name));
    const textTools = tools.filter(tool => !nativeNames.has(tool.name));
    const describe = group =>
      group
        .map(tool =>
          nativeNames.has(tool.name)
            ? tool.name
            : `- **${tool.name}**: ${tool.description || ''}\n  Parameters: ${this.formatParameterList(tool)}`
        )
        .join('\n');
    const catalog = [
      ['Directly Available Tools', builtInTools],
      ['Extended Tools', extendedTools],
      ['Plugin Tools', pluginTools],
      ['MCP Server Tools', mcpTools],
    ]
      .filter(([, group]) => group.length)
      .map(([heading, group]) => `## ${heading}\n\n${describe(group)}`)
      .join('\n\n');
    const examples = this.formatSampleUsages(textTools);
    const responseFormat = [];
    if (nativeNames.size) responseFormat.push('Invoke attached functions through native function calling.');
    if (textTools.length) {
      responseFormat.push(
        'For tools with inline parameter schemas, follow the response schema when one is supplied. ' +
          'Otherwise emit {"tool_name":"exact_tool_name","parameters":{...}} as JSON. ' +
          'Group independent text calls in a JSON array.'
      );
    }

    const currentPosition = contextUnknown ? 'Unknown (not verified)' : genomeContext.currentPosition
      ? `${genomeContext.currentPosition.start}-${genomeContext.currentPosition.end}`
      : 'None';
    const availableChromosomes = this.formatChromosomeNames(genomeContext);
    const introLine = [
      'You are an advanced AI assistant for CodeXomics,',
      `equipped with ${tools.length} dynamically selected tools based on the user's query.`,
    ].join(' ');
    const activeToolsLine = [
      `${tools.length} tools available`,
      `(${builtInTools.length} directly available,`,
      `${extendedTools.length} extended,`,
      `${pluginTools.length} plugin,`,
      `${mcpTools.length} MCP)`,
    ].join(' ');

    const genomeWindows = this.getGenomeWindows(context);
    let workspaceSection = '';
    if (context.applicationTools && context.isWorkspaceChat) {
      const activeTab = (context.workspaceWindows || []).find(w => w.windowId === context.activeWindowId);
      workspaceSection = `\n- Workspace Chat Scope: ${context.workspaceScope?.mode || 'active'}; active tab kind: ${activeTab?.documentKind || 'document/unknown'}.` +
        `\n- Open data tabs: ${genomeWindows.length}; none in this turn's data scope. Not queried; no claim about their contents.`;
    }
    if (!context.applicationTools && (genomeWindows.length >= 2 || (context.isWorkspaceChat && genomeWindows.length >= 1))) {
      const scope = context.workspaceScope || { mode: context.isWorkspaceChat ? 'active' : 'all' };
      const scopedSet = new Set(this.getScopedWindows(context).filter(w => !w.documentKind).map(w => w.windowId));
      const scopeLabel =
        scope.mode === 'all'
          ? `All Open Genomes (${genomeWindows.length})`
          : scope.mode === 'selected'
            ? `Selected Genomes (${scopedSet.size} of ${genomeWindows.length})`
            : `Active Tab (${context.activeWindowId || genomeWindows[0]?.windowId || 'none'})`;
      const windowLines = genomeWindows.map(w => {
        const flags = [];
        if (w.windowId === context.activeWindowId || w.isActiveInWorkspace) flags.push('ACTIVE');
        if (scopedSet.has(w.windowId)) flags.push('IN SCOPE');
        if (w.savedSummary) {
          flags.push(
            `READ-ONLY SUMMARY from ${w.capturedAt}. Only get_genome_info, get_chromosome_list and get_current_state. No live view or sequence.`
          );
        } else if (w.headlessGenome) {
          flags.push(
            `HEADLESS GENOME (${w.format || 'genome'}, read-only background dataset, no live view). Supports get_genome_info, get_chromosome_list, get_current_state, get_sequence, calc_region_gc, search_features, find_gene_by_name, search_gene_by_name, get_gene_details, get_nearby_features, search_sequence_motif.`
          );
        }
        const label = w.genomeName || w.title || 'No genome loaded';
        return `  - ${w.windowId}: ${label}${flags.length ? ` [${flags.join(', ')}]` : ''}`;
      });
      const hasExtras = genomeWindows.some(w => w.savedSummary || w.headlessGenome);
      workspaceSection =
        `\n- Workspace Chat Scope: ${scopeLabel}\n` +
        `- ${hasExtras ? 'Genome tabs, background genomes and saved summaries' : 'Open Genome Tabs'} (${genomeWindows.length}):\n${windowLines.join('\n')}\n` +
        '- Only access genome data on tabs marked IN SCOPE. To include another tab, ask the user to change scope.';
      if (scopedSet.size >= 2) {
        workspaceSection +=
          '\n- Multi-Genome Rules: To operate on a single genome tab, call the target tool directly ' +
          'with `windowId` (and optional `expected_genome`). Use `compare_genomes` for a comparative summary ' +
          'or gene presence matrix and `run_on_tabs` for parallel read-only calls (not for single-tab calls). ' +
          'Always specify `windowId` for mutations and navigation.';
      }
    }

    const focus = context.workspaceFocus;
    if (focus) {
      workspaceSection +=
        '\n- Visible tab at request start: ' +
        JSON.stringify(focus) +
        '. Resolve "this tab" here. Open genomes are separate data targets.';
      if (focus.kind === 'circular') {
        workspaceSection +=
          '\n- For questions about Circular Genome Plotter capabilities, describe layout, tracks, colors and zoom first. ' +
          (this.getVisibleTabTools(context).length
            ? 'For this plot use its associated genome windowId ' +
              focus.ownerWindowId +
              (this.isMultiGenomeContext(context)
                ? '. Pass that windowId explicitly.'
                : '. Omit windowId in single-genome scope.') +
              ' Read live settings only when needed. A capability question requests no changes.'
            : 'The associated plot controls are outside this scope or unavailable. Do not substitute another genome.');
      }
    }

    return `# CodeXomics - Enhanced Dynamic Tools System

${introLine}

## Current Context
${contextStatus ? `- Genome context status: ${contextStatus}${contextScope} (unknown is not empty).\n` : ''}- Chromosome at request start: ${contextUnknown ? 'Unknown (not verified)' : genomeContext.currentChromosome || 'None'}
- Loaded Chromosome/Contig Names: ${availableChromosomes}
- Position at request start: ${currentPosition}
- After navigation, use the latest successful navigation result for the current viewport.
- Visible Tracks: ${visibleTracks}${displayContext ? `\n${displayContext}` : ''}
- Loaded Files: ${loadedFiles} files
- Sequence Length: ${contextStatus ? genomeContext.sequenceLength ?? 'Unknown' : genomeContext.sequenceLength || 'Unknown'}
- Network Status: ${context.hasNetwork ? 'Connected' : 'Offline'}
- Authentication: ${context.hasAuth ? 'Authenticated' : 'Not authenticated'}
- Active Tools: ${activeToolsLine}${workspaceSection}

A \`chromosome\` argument must be copied verbatim from the loaded names above (or from an earlier tool
result). Never invent, translate, or normalize a name: "chr1" is not a valid name unless it is listed,
and names in tool examples are illustrations, not values to reuse. When the user names no chromosome,
omit the parameter or reuse the current chromosome above.

Coordinates are 1-based base pairs. Expand the user's shorthand before calling a tool: "2M"/"2Mb" is
2000000, "500k"/"500kb" is 500000, "1,000,000" is 1000000. Never pass through the leading digits alone.

${catalog}
${examples ? `\n## Tool Usage Examples\n\n${examples}\n` : ''}
## Tool Selection Guidelines

1. Prefer directly available built-in tools when they satisfy the request.
2. Use file loading tools for importing genome, annotation, variant, reads, WIG, and operon files.
3. Return multiple tool calls together only when they are independent and all arguments are already known.
4. For sequential or dependent steps, return only the next call, inspect its result, and then choose the following call.
5. Consider current genome state, loaded data, network status, and authentication.
6. Use MCP Server Tools when a connected MCP server exposes the requested external capability.
7. Take chromosome/contig names from Current Context or a prior tool result — never from a tool example
   and never invented. Omit the parameter to use whatever chromosome is currently displayed.
8. Respect the requested step order even when later arguments are known. Never batch a later step ahead of intervening work.
9. Reuse long sequences via "{tool_name.field}" from an earlier successful result, using its exact field name, instead of copying bases.
10. Stop after the requested operations. Do not add file writes, exports or other changes unless requested.
11. Convert coordinate shorthand to base pairs before calling ("2M" -> 2000000, "500kb" -> 500000).

## Response Format

${responseFormat.join(' ')} Once the requested work is complete, answer the user using the results.

## Tool Categories & Relationships

- File Loading Tools: import genomic data files.
- Navigation Tools: move and zoom the genome browser.
- Sequence Tools: retrieve and analyze DNA/RNA sequence.
- Database Tools: query biological databases.
- Editing Tools: mutate sequence data through ActionManager-backed actions.
- Plugin Tools: invoke installed plugin functions with plugin-id.function-name.
- MCP Server Tools: invoke tools discovered from connected MCP servers by exact tool name.
`;
  }

  getBuiltInToolsStats() {
    const stats = {
      total_builtin_tools: this.builtInTools.builtInToolsMap.size,
      categories: {},
    };
    for (const [toolName, toolInfo] of this.builtInTools.builtInToolsMap.entries()) {
      const category = toolInfo.category || 'uncategorized';
      if (!stats.categories[category]) {
        stats.categories[category] = { count: 0, tools: [] };
      }
      stats.categories[category].count += 1;
      stats.categories[category].tools.push(toolName);
    }
    return stats;
  }

  analyzeBuiltInToolRelevance(query) {
    const prepared = this.prepareScoringQuery(query);
    return Array.from(this.builtInTools.builtInToolsMap.entries())
      .map(([name, info]) => {
        const registryTool = this.toolsByName.get(name) || info;
        const confidence = Math.min(1, this.scorePreparedTool({ ...registryTool, isBuiltIn: true }, prepared) / 8);
        return {
          name,
          confidence,
          reason: confidence > 0 ? 'Matched registry keywords or description' : 'No strong match',
          category: info.category,
          is_external: false,
        };
      })
      .filter(entry => entry.confidence >= 0.2)
      .sort((a, b) => b.confidence - a.confidence);
  }

  async executeBuiltInTool(toolName, parameters, chatManagerInstance) {
    const toolInfo = this.builtInTools.builtInToolsMap.get(toolName);
    if (!toolInfo) {
      throw new Error(`Tool ${toolName} is not a built-in tool`);
    }
    const methodName = toolInfo.method;
    if (!methodName || typeof chatManagerInstance[methodName] !== 'function') {
      throw new Error(`Method ${methodName || 'unknown'} not found on ChatManager instance`);
    }
    const startedAt = Date.now();
    const result = await chatManagerInstance[methodName](parameters);
    return {
      success: true,
      tool: toolName,
      method: methodName,
      result,
      executionTime: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      type: 'built-in',
    };
  }

  async getAllTools() {
    return this.collectEffectiveTools();
  }

  async getToolsByCategory(categoryName) {
    const tools = await this.getAllTools();
    return tools.filter(tool => tool.category === categoryName && tool.name);
  }

  async searchTools(keywords, limit = 10, category = null, context = {}) {
    return this.rankRelevantTools(keywords, context)
      .ranked.filter(entry => !category || entry.tool.category === category)
      .slice(0, limit)
      .map(entry => entry.tool);
  }

  async getRegistryStats() {
    const allTools = await this.getAllTools();
    const mcpTools = this.collectMcpTools();
    const pluginTools = this.collectPluginTools();
    return {
      total_tools: allTools.length,
      total_categories: this.snapshot.counts.categories || 0,
      builtin_tools: this.builtInTools.builtInToolsMap.size,
      plugin_tools: pluginTools.length,
      mcp_tools: mcpTools.length,
      user_tools: this.snapshot.counts.userTools || 0,
      unique_tools: allTools.length,
      diagnostics: [...this.snapshot.diagnostics, ...this.pluginCatalogDiagnostics],
      registry_hash: this.snapshot.registryHash,
      categories: Object.entries(this.snapshot.categories.categories || {}).map(([name, info]) => ({
        name,
        tools_count: info.tools_count,
        priority: info.priority,
      })),
    };
  }

  getToolUsageStats() {
    const stats = {};
    for (const [toolName, data] of this.usageStats.entries()) {
      stats[toolName] = {
        usage_count: data.count,
        success_rate: data.successCount / data.count,
        avg_execution_time: data.totalTime / data.count,
      };
    }
    return stats;
  }

  trackToolUsage(toolName, success, executionTime) {
    const stats = this.usageStats.get(toolName) || {
      count: 0,
      successCount: 0,
      totalTime: 0,
    };
    stats.count += 1;
    if (success) stats.successCount += 1;
    stats.totalTime += executionTime || 0;
    this.usageStats.set(toolName, stats);
  }

  getIntegrationStatus() {
    return {
      ...this.integrationStatus,
      uptime: Date.now() - this.integrationStatus.lastUpdate,
    };
  }

  async generateDynamicSystemPrompt(userQuery, context = {}, options = {}) {
    const noTools = ToolRetrievalLanguage.forbidsTools(userQuery);
    let retrieval = this.rankRelevantTools(userQuery, context);
    const needsEnglishHint =
      !noTools && typeof options.translateQuery === 'function' &&
      retrieval.clauses.some((clause, index) => {
        if (
          retrieval.workspaceActions[index] ||
          !ToolRetrievalLanguage.hasNonEnglishText(clause) ||
          ToolRetrievalLanguage.isInstructional(clause) ||
          ToolRetrievalLanguage.isNegative(clause)
        ) {
          return false;
        }
        const [first = 0, second = 0] = retrieval.ranked.map(entry => entry.clauseScores[index]).sort((a, b) => b - a);
        return first < 24 || first < second * 1.25;
      });
    if (needsEnglishHint) {
      const english = await options.translateQuery(userQuery);
      if (english) retrieval = this.rankRelevantTools(userQuery, context, english);
    }
    const directoryQuery = /\b(?:work(?:ing)?\s*dir(?:ectory)?|current\s+(?:dir(?:ectory)?|folder)|cwd|pwd)\b|工作目录|当前目录|保存路径|下载到哪里/i.test(userQuery);
    const downloadQuery = /\bdownload\b|下载/i.test(userQuery);
    const followUp = context.previousDownloadFailure && (directoryQuery || /\b(?:where|folder|path|retry)\b|哪里|路径|重试/i.test(userQuery));
    const multiGenomeMode = this.isMultiGenomeContext(context);
    const resident = this.getResidentToolNames(context);
    const visibleTools = this.getVisibleTabTools(context);
    const alwaysIncludedNames = [
      ...visibleTools,
      ...(downloadQuery || followUp ? ['download_internet_file'] : []),
      ...(followUp ? ['set_working_directory'] : []),
      ...resident,
      ...this.getRequiredToolNames(context, options, userQuery),
    ];
    // Reserve the dynamic limit for additional, usable matches, including explicit workspace actions.
    const required = new Set(alwaysIncludedNames.filter(name => this.isToolAvailable(name, context)));
    const selectedTools = this.selectRelevantTools(
      userQuery,
      context,
      options.selectionLimit,
      retrieval,
      { reserved: required, eligible: name => this.isToolAvailable(name, context) }
    );
    // Preserve active workflow continuity across elliptical follow-ups (e.g. a
    // bare gene name like "thrA" or "do another one") when the current message
    // alone matched almost no non-resident domain tools.
    const carriedTools = new Set();
    const recentSessionTools = Array.isArray(context.recentSessionTools) ? context.recentSessionTools : [];
    const explanation = ToolRetrievalLanguage.isExplanation(userQuery);
    const continuing = ToolRetrievalLanguage.isWorkflowContinuation(userQuery);
    if (recentSessionTools.length > 0 && !explanation && (continuing || selectedTools.length <= 2)) {
      const existing = new Set([...required, ...selectedTools.map(tool => tool.name)]);
      let carried = 0;
      for (const name of recentSessionTools) {
        if (carried >= 12 || selectedTools.length >= options.selectionLimit) break;
        if (typeof name !== 'string' || !name || existing.has(name) || !this.isToolAvailable(name, context)) continue;
        const candidate = this.toolsByName.get(name);
        if (!candidate) continue;
        selectedTools.push({
          ...candidate,
          isBuiltIn: Boolean(candidate.isBuiltIn || this.builtInTools.builtInToolsMap.has(name)),
        });
        existing.add(name);
        carriedTools.add(name);
        carried += 1;
      }
    }
    for (const name of required) {
      const candidate = this.toolsByName.get(name);
      if (candidate) {
        selectedTools.push({
          ...candidate,
          isBuiltIn: Boolean(candidate.isBuiltIn || this.builtInTools.builtInToolsMap.has(name)),
        });
      }
    }
    if (noTools) {
      selectedTools.length = 0;
      required.clear();
    }
    const selectionReason = name => {
      if (visibleTools.includes(name)) return 'visible tab';
      if (resident.includes(name)) return 'resident';
      if (required.has(name)) return 'request or scope';
      return carriedTools.has(name) ? 'recent workflow' : 'query match';
    };
    const nativeTools = selectedTools
      .map(tool => this.toNativeFunctionTool(tool, { includeWindowRoutingParams: multiGenomeMode }))
      .filter(Boolean);
    return {
      systemPrompt: this.buildPrompt(selectedTools, context, options.nativeFunctionCalling ? nativeTools : []) +
        (explanation ? '\nAnswer the current question directly. Distinguish observed facts from possible causes. Do not resume earlier actions.' : '') +
        (required.has('list_available_tools') ? '\n' + this.getToolDiscoveryGuidance(context) : '') +
        (context.applicationTools ? ' No genome is in scope. File operations do not require a genome.' : '') +
        (directoryQuery || downloadQuery || followUp ?
          ' Use get_working_directory for folder questions. Do not change folders without a request. For one paper download one PDF, give it a .pdf filename and try a mirror only after a source failure. Never retry local write errors with another URL.' : '') +
        (followUp ? ' The previous download failed directory validation before network access.' : ''),
      toolsUsed: selectedTools.map(tool => tool.name),
      selectionReasons: Object.fromEntries(selectedTools.map(({ name }) => [name, selectionReason(name)])),
      toolDefinitions: selectedTools,
      nativeTools,
      multiGenomeMode,
      toolCount: selectedTools.length,
      builtInToolsIncluded: selectedTools.filter(
        tool => tool.isBuiltIn || this.builtInTools.builtInToolsMap.has(tool.name)
      ).length,
      registryToolsIncluded: selectedTools.filter(
        tool => !tool.isBuiltIn && tool.source !== 'plugin' && tool.source !== 'mcp'
      ).length,
      pluginToolsIncluded: selectedTools.filter(tool => tool.source === 'plugin').length,
      mcpToolsIncluded: selectedTools.filter(tool => tool.source === 'mcp').length,
      generationTime: Date.now(),
      registryHash: this.snapshot.registryHash,
    };
  }

  async generateNonDynamicSystemPrompt(context = {}) {
    const allowCoordination = this.isAgentSystemEnabled(context);
    const allTools = await this.getAllTools();
    const tools = allTools.filter(tool =>
      (allowCoordination || tool.category !== 'coordination') && this.isToolAvailable(tool.name, context)
    );
    return {
      systemPrompt: this.buildPrompt(tools, context),
      toolsUsed: tools.map(tool => tool.name),
      toolCount: tools.length,
      generationTime: Date.now(),
      mode: 'snapshot-comprehensive',
    };
  }
}

if (typeof window !== 'undefined') {
  window.DynamicToolsSnapshotAdapter = DynamicToolsSnapshotAdapter;
}

if (typeof module !== 'undefined') {
  module.exports = DynamicToolsSnapshotAdapter;
}
