'use strict';
// @ts-check
/**
 * ProtocolService - Renderer service for structured wet-lab / reagent kit
 * protocol discovery, laboratory presets, favorites, recipe calculation,
 * and design-time integration with PrimerDesigner & CloningService.
 *
 * Mirrors SkillService's progressive disclosure and IPC boundary:
 * - Main process owns filesystem inventory (built-in + userData/protocols).
 * - User favorites & presets persist in ConfigManager's `protocols` preference
 *   section (preferences.json).
 * - Benchmark mode suppresses active custom preset prompt injection and falls
 *   back to deterministic defaults.
 */
class ProtocolService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
    this.snapshot = null;
    this.loadPromise = null;
    this.detailCache = new Map();

    this.subscribeToRegistryUpdates();
    if (typeof window !== 'undefined') {
      window.ipcRenderer?.on?.('workspace-chat:config-changed', async (_event, payload) => {
        if (payload?.type !== 'protocols-changed') return;
        const nextSection = payload.detail;
        if (!nextSection || typeof nextSection !== 'object') return;
        await this.configManager?.waitForInit?.();
        this.configManager?.applyPreferencesSection?.({ protocols: nextSection });
        window.dispatchEvent(new CustomEvent('codexomics:protocols-updated', { detail: nextSection }));
      });
    }

    this.ensureSnapshot().catch(error => {
      console.warn('[ProtocolService] Initial protocol snapshot load failed:', error);
    });
  }

  get api() {
    return typeof window !== 'undefined' ? window.electronAPI : null;
  }

  get configManager() {
    return this.chatManager?.configManager || this.app?.configManager || null;
  }

  // Run as a document task in Workspace AI. PDF content stays out of the
  // conversation transcript, tool loop, and project context.
  async extractPdfDraft({ text, draft, fileName }, signal) {
    const chat = this.chatManager;
    const llm = chat.llmConfigManager;
    await chat.chatSettingsReady;
    signal.throwIfAborted();
    const selection = chat.getChatboxModelSelection();
    if (!selection) return { error: 'Select a configured model in Workspace AI.' };
    llm.bindChatRecipient(signal, selection);
    const parser = window.ProtocolPdfParser;
    const messages = parser.buildAiProtocolExtractionMessages(text, draft, fileName);
    const reasoningEffort = chat.chatBoxSettingsManager?.getSetting('chatboxReasoningEffort', 'default');
    const contextTokenBudget = chat.getConversationTokenBudget(selection);
    const options = {
      signal,
      providerOverride: selection.providerKey,
      modelOverride: selection.model,
      reasoningEffort,
      contextTokenBudget,
      disableFallback: true,
      disableStreaming: true,
      nativeFunctionCalling: false,
      constrainedToolOutput: false,
      temperatureOverride: 0.1,
    };
    const send = overrides => llm.sendMessageWithHistory(messages, null, null, { ...options, ...overrides });
    let reply = await send();
    signal.throwIfAborted();
    const stop = reply?.finish_reason ?? reply?.finishReason;
    if (window.TurnRecovery.isTruncated({ finishReason: stop })) {
      const retry = llm.getTruncationRetryOptions(selection, reasoningEffort, stop, contextTokenBudget);
      if (Object.keys(retry).length) {
        reply = await send(retry);
        signal.throwIfAborted();
      }
      if (window.TurnRecovery.isTruncated({ finishReason: reply?.finish_reason ?? reply?.finishReason })) {
        return { error: 'The model response was cut off. Check the output limit in Workspace AI.' };
      }
    }
    if (reply?.refusal || reply?.tool_calls?.length || reply?.function_call) {
      return { error: 'The model did not return a protocol draft.' };
    }
    const content = llm.extractProviderText(typeof reply === 'string' ? reply : reply?.content);
    if (!content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()) {
      return { error: 'The model returned no visible answer. Check the reasoning and output limits in Workspace AI.' };
    }
    await this.ensureSnapshot();
    signal.throwIfAborted();
    const merged = parser.mergeAiExtractedProtocol(draft, content, {
      existingIds: Object.keys(this.snapshot?.protocolsById || {}),
    });
    if (!merged.success || !merged.protocol) return { error: 'The model returned an invalid protocol draft. Try again.' };
    return { protocol: merged.protocol };
  }

  _getEvaluator() {
    if (typeof window !== 'undefined' && window.ProtocolRecipeEvaluator) {
      return window.ProtocolRecipeEvaluator;
    }
    if (typeof require === 'function') {
      return require('../../protocol/ProtocolRecipeEvaluator');
    }
    throw new Error('ProtocolRecipeEvaluator is not loaded.');
  }

  subscribeToRegistryUpdates() {
    const api = this.api;
    if (!api || typeof api.onProtocolRegistryUpdated !== 'function') return;
    try {
      api.onProtocolRegistryUpdated(snapshot => {
        this.snapshot = snapshot && typeof snapshot === 'object' ? snapshot : null;
        this.detailCache.clear();
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('codexomics:protocols-updated', { detail: this.snapshot }));
        }
      });
    } catch (error) {
      console.warn('[ProtocolService] Failed to subscribe to protocol updates:', error);
    }
  }

  createEmptySnapshot(error = null) {
    return {
      success: false,
      categories: {},
      builtinPresets: [],
      vendors: [],
      counts: { total: 0, builtin: 0, user: 0, byCategory: {} },
      protocols: [],
      protocolsById: {},
      diagnostics: error ? [{ severity: 'warning', message: error, source: 'protocol_service' }] : [],
    };
  }

  async ensureSnapshot(options = {}) {
    if (this.snapshot && !options.force) return this.snapshot;

    const api = this.api;
    if (!api || typeof api.getProtocolRegistrySnapshot !== 'function') {
      // Fallback for headless Node tests without Electron preload bridge
      if (typeof require === 'function') {
        try {
          const { ProtocolRegistryService } = require('../../../../main/protocol-registry-service');
          if (!this._localRegistry) this._localRegistry = new ProtocolRegistryService();
          this.snapshot = await this._localRegistry.getSnapshot({ force: Boolean(options.force) });
          return this.snapshot;
        } catch (err) {
          this.snapshot = this.createEmptySnapshot(err.message);
          return this.snapshot;
        }
      }
      this.snapshot = this.createEmptySnapshot('Protocol registry bridge is unavailable');
      return this.snapshot;
    }

    if (!this.loadPromise || options.force) {
      this.loadPromise = (async () => {
        try {
          const snap = options.force ? await api.reloadProtocolRegistry() : await api.getProtocolRegistrySnapshot();
          this.snapshot = snap && typeof snap === 'object' ? snap : this.createEmptySnapshot();
        } catch (error) {
          console.warn('[ProtocolService] Failed to load protocol snapshot:', error);
          this.snapshot = this.createEmptySnapshot(error.message);
        } finally {
          this.loadPromise = null;
        }
        return this.snapshot;
      })();
    }

    return this.loadPromise;
  }

  async reload() {
    this.detailCache.clear();
    return this.ensureSnapshot({ force: true });
  }

  // --- User Preferences: Favorites & Active Preset ---------------------------

  _getPrefsSection() {
    const raw = this.configManager?.get?.('protocols', null);
    if (raw && typeof raw === 'object') return raw;
    return {
      favoriteIds: [],
      activePresetId: 'neb_standard',
      activeProtocols: {},
      customPresets: [],
    };
  }

  async _savePrefsSection(nextSection) {
    if (!this.configManager || typeof this.configManager.set !== 'function') {
      return { success: true, persisted: false };
    }
    await this.configManager.waitForInit?.();
    await this.configManager.set('protocols', nextSection);
    const saved = await this.configManager.saveConfig?.();
    if (saved?.success === false) {
      return { success: false, error: 'Failed to save protocol preferences.' };
    }
    try {
      await window.ipcRenderer?.invoke?.('workspace-chat:broadcast-config-changed', {
        type: 'protocols-changed',
        detail: nextSection,
      });
    } catch {
      /* Non-fatal if single-window or headless */
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('codexomics:protocols-updated', { detail: nextSection }));
    }
    return { success: true, persisted: true };
  }

  getFavoriteIds() {
    const ids = this._getPrefsSection().favoriteIds;
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
  }

  async toggleFavorite(protocolId, forceState = null) {
    const prefs = this._getPrefsSection();
    const set = new Set(Array.isArray(prefs.favoriteIds) ? prefs.favoriteIds : []);
    const isNowFav = forceState !== null ? Boolean(forceState) : !set.has(protocolId);
    if (isNowFav) set.add(protocolId);
    else set.delete(protocolId);
    const next = { ...prefs, favoriteIds: [...set] };
    const res = await this._savePrefsSection(next);
    return { ...res, protocolId, favorite: isNowFav, favoriteIds: next.favoriteIds };
  }

  getAllPresets() {
    const builtin = Array.isArray(this.snapshot?.builtinPresets) ? this.snapshot.builtinPresets : [];
    const custom = Array.isArray(this._getPrefsSection().customPresets) ? this._getPrefsSection().customPresets : [];
    return [...builtin, ...custom];
  }

  /**
   * Resolve the effective active protocol mapping:
   *   selected preset defaults + per-category user overrides.
   */
  getActiveProtocolSelection() {
    const prefs = this._getPrefsSection();
    const presets = this.getAllPresets();
    const activePresetId = prefs.activePresetId || 'neb_standard';
    const preset = presets.find(p => p.id === activePresetId) || presets[0] || null;
    const merged = {
      ...(preset?.protocols || {}),
      ...(prefs.activeProtocols && typeof prefs.activeProtocols === 'object' ? prefs.activeProtocols : {}),
    };
    return {
      presetId: preset?.id || activePresetId,
      presetName: preset?.name || activePresetId,
      protocols: merged,
      favoriteIds: this.getFavoriteIds(),
    };
  }

  /**
   * Fetch full protocol definition by ID (cached).
   */
  async fetchProtocolById(protocolId) {
    if (!protocolId || typeof protocolId !== 'string') return null;
    if (this.detailCache.has(protocolId)) return this.detailCache.get(protocolId);

    const api = this.api;
    let res = null;
    if (api && typeof api.getProtocol === 'function') {
      res = await api.getProtocol(protocolId);
    } else if (this._localRegistry || typeof require === 'function') {
      if (!this._localRegistry) {
        const { ProtocolRegistryService } = require('../../../../main/protocol-registry-service');
        this._localRegistry = new ProtocolRegistryService();
      }
      res = await this._localRegistry.getProtocol(protocolId);
    }

    if (res?.success && res.protocol) {
      this.detailCache.set(protocolId, res.protocol);
      return res.protocol;
    }
    return null;
  }

  /**
   * Bucket a flat list of protocol IDs (from `protocolIds` or turn `@` references)
   * into category slots using the loaded registry snapshot.
   */
  _bucketProtocolIdsByCategory(ids) {
    const out = {};
    if (!Array.isArray(ids) || !ids.length) return out;
    const byId = this.snapshot?.protocolsById || {};
    const categoryToSlot = {
      pcr_polymerase: 'pcr',
      cloning_assembly: 'assembly',
      restriction_digest: 'digest',
      mutagenesis: 'mutagenesis',
      crispr_oligo: 'crispr',
      transformation_screening: 'transformation',
    };
    const seen = new Set();
    for (const raw of ids) {
      const id = typeof raw === 'string' ? raw.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const meta = Object.hasOwn(byId, id) ? byId[id] : null;
      const slot = meta ? categoryToSlot[meta.category] : null;
      if (slot && !out[slot]) {
        out[slot] = id;
      }
    }
    return out;
  }

  /**
   * Resolve the full protocol objects for a cloning / experimental design run.
   * Priority per category slot:
   *   1. Explicit per-slot ID parameter (`pcrProtocolId`, `assemblyProtocolId`, ...)
   *   2. Unified `protocolIds` list (auto-classified by protocol category)
   *   3. Turn-scoped `@`-referenced protocols (`referencedProtocolIds`, current turn only)
   *   4. Explicit `protocolPreset`
   *   5. Active user preset (never mutated by `@` references or per-call overrides)
   * In benchmark mode, returns null when no explicit overrides are provided.
   */
  async resolveDesignProtocols({
    method = null,
    partCount = 1,
    protocolPreset = null,
    protocolIds = null,
    referencedProtocolIds = null,
    pcrProtocolId = null,
    assemblyProtocolId = null,
    digestProtocolId = null,
    mutagenesisProtocolId = null,
    crisprProtocolId = null,
    transformationProtocolId = null,
    useActivePreset = true,
  } = {}) {
    const cleanProtocolIds = Array.isArray(protocolIds)
      ? protocolIds.map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)
      : [];
    const cleanReferencedIds =
      !this.chatManager?.isBenchmarkMode?.() && Array.isArray(referencedProtocolIds)
        ? referencedProtocolIds.map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)
        : [];
    const hasExplicitOverride = Boolean(
      protocolPreset ||
        pcrProtocolId ||
        assemblyProtocolId ||
        digestProtocolId ||
        mutagenesisProtocolId ||
        crisprProtocolId ||
        transformationProtocolId ||
        cleanProtocolIds.length > 0 ||
        cleanReferencedIds.length > 0
    );
    if (this.chatManager?.isBenchmarkMode?.() && !hasExplicitOverride) {
      return null;
    }
    await this.ensureSnapshot();

    let baseMap = {};
    let baseSource = 'default';
    if (typeof protocolPreset === 'string' && protocolPreset.trim()) {
      const found = this.getAllPresets().find(p => p.id === protocolPreset.trim());
      if (found?.protocols) {
        baseMap = { ...found.protocols };
        baseSource = 'preset';
      }
    } else if (protocolPreset && typeof protocolPreset === 'object') {
      baseMap = { ...protocolPreset };
      baseSource = 'preset';
    } else if (useActivePreset) {
      baseMap = { ...this.getActiveProtocolSelection().protocols };
      baseSource = 'active_preset';
    }

    const fromProtocolIds = this._bucketProtocolIdsByCategory(cleanProtocolIds);
    const fromTurnRefs = this._bucketProtocolIdsByCategory(cleanReferencedIds);
    const byId = this.snapshot?.protocolsById || {};

    const op = String(method || '').toLowerCase();
    const pickBaseAssembly = () => {
      if (baseMap.assembly) return baseMap.assembly;
      if (op === 'golden_gate') return baseMap.golden_gate || 'neb_golden_gate_bsai_hfv2';
      if (op === 'gateway_bp' || op === 'gateway') return 'gateway_bp_clonase_ii';
      if (op === 'gateway_lr') return 'gateway_lr_clonase_ii';
      const baseAsmId =
        partCount > 1 && baseMap.cloning_assembly_multipart
          ? baseMap.cloning_assembly_multipart
          : baseMap.cloning_assembly;
      const baseAsmMeta = baseAsmId && Object.hasOwn(byId, baseAsmId) ? byId[baseAsmId] : null;
      const basePrimaryMethod = baseAsmMeta?.cloningMethods?.[0] || null;
      if (op === 'gibson' && basePrimaryMethod !== 'gibson' && baseSource !== 'preset') {
        return 'neb_gibson_assembly_e2611';
      }
      if (op === 'in_fusion' && basePrimaryMethod !== 'in_fusion' && baseSource !== 'preset') {
        return 'takara_infusion_snap_638947';
      }
      return baseAsmId || 'neb_nebuilder_hifi_e2621';
    };

    const pickSlot = (slot, explicitParam, fallbackId) => {
      if (typeof explicitParam === 'string' && explicitParam.trim()) {
        return { id: explicitParam.trim(), explicit: true, source: 'explicit_param' };
      }
      if (fromProtocolIds[slot]) {
        return { id: fromProtocolIds[slot], explicit: true, source: 'protocol_ids' };
      }
      if (fromTurnRefs[slot]) {
        return { id: fromTurnRefs[slot], explicit: true, source: 'turn_reference' };
      }
      return { id: fallbackId, explicit: false, source: baseSource };
    };

    const slots = {
      pcr: pickSlot('pcr', pcrProtocolId, baseMap.pcr || baseMap.pcr_polymerase || 'neb_q5_2x_master_mix'),
      assembly: pickSlot('assembly', assemblyProtocolId, pickBaseAssembly()),
      digest: pickSlot('digest', digestProtocolId, baseMap.digest || baseMap.restriction_digest || 'neb_rcutsmart_t4_ligation'),
      mutagenesis: pickSlot('mutagenesis', mutagenesisProtocolId, baseMap.mutagenesis || 'neb_q5_sdm_kld_e0554'),
      crispr: pickSlot('crispr', crisprProtocolId, baseMap.crispr || baseMap.crispr_oligo || 'crispr_sgrna_oligo_annealing_bbsi'),
      transformation: pickSlot(
        'transformation',
        transformationProtocolId,
        baseMap.transformation || baseMap.transformation_screening || 'ecoli_dh5a_heat_shock'
      ),
    };

    const resolvedIds = {
      pcr: slots.pcr.id,
      assembly: slots.assembly.id,
      digest: slots.digest.id,
      mutagenesis: slots.mutagenesis.id,
      crispr: slots.crispr.id,
      transformation: slots.transformation.id,
    };

    const [pcr, assembly, digest, mutagenesis, crispr, transformation] = await Promise.all([
      this.fetchProtocolById(resolvedIds.pcr),
      this.fetchProtocolById(resolvedIds.assembly),
      this.fetchProtocolById(resolvedIds.digest),
      this.fetchProtocolById(resolvedIds.mutagenesis),
      this.fetchProtocolById(resolvedIds.crispr),
      this.fetchProtocolById(resolvedIds.transformation),
    ]);

    return {
      pcr,
      assembly,
      digest,
      mutagenesis,
      crispr,
      transformation,
      ids: resolvedIds,
      explicitSlots: {
        pcr: Boolean(slots.pcr.explicit && pcr),
        assembly: Boolean(slots.assembly.explicit && assembly),
        digest: Boolean(slots.digest.explicit && digest),
        mutagenesis: Boolean(slots.mutagenesis.explicit && mutagenesis),
        crispr: Boolean(slots.crispr.explicit && crispr),
        transformation: Boolean(slots.transformation.explicit && transformation),
      },
      sources: {
        pcr: slots.pcr.source,
        assembly: slots.assembly.source,
        digest: slots.digest.source,
        mutagenesis: slots.mutagenesis.source,
        crispr: slots.crispr.source,
        transformation: slots.transformation.source,
      },
      referencedProtocolIds: cleanReferencedIds,
    };
  }

  // Resolve catalog preferences independently per category. Keep tied records
  // together so a project manifest's insertion order cannot decide a preference.
  workspacePreferences() {
    const chat = this.chatManager;
    const projects = chat?.activeTurnTarget?.projectProtocols;
    if (!Array.isArray(projects) || chat.isBenchmarkMode?.()) return null;
    const catalog = this.snapshot?.protocolsById || {};
    const groups = new Map();
    const ranks = new Map();
    const add = (id, source, rank) => {
      if (ranks.has(id) || !Object.hasOwn(catalog, id)) return;
      const { category, name, version } = catalog[id];
      ranks.set(id, rank);
      if (!groups.has(category)) groups.set(category, { category, source, candidates: [] });
      const group = groups.get(category);
      if (group.source === source) group.candidates.push({ id, name, version });
    };
    for (const id of chat.activeTurnProtocolReferences || []) add(id, 'message', 3);
    for (const { id, source, version } of projects) {
      const item = catalog[id];
      if (item && item.source === source && item.version === version) add(id, 'project', 2);
    }
    for (const id of Object.values(this.getActiveProtocolSelection().protocols)) add(id, 'lab', 1);
    const preferred = [...groups.values()];
    return { groups: preferred, ranks, hasOverrides: preferred.some(group => group.source !== 'lab') };
  }

  /**
   * Compact, low-token prompt hint advertising the user's active Lab Protocol Preset.
   * Suppressed during benchmark runs to avoid changing benchmark prompt baselines.
   */
  getProtocolsContextForPrompt() {
    if (this.chatManager?.isBenchmarkMode?.()) return '';
    if (!this.snapshot?.protocols?.length) return '';
    if (this.workspacePreferences()?.hasOverrides) {
      return '\nUse the current message’s protocol preferences by category. Message references take precedence ' +
        'over project links, then lab defaults. Ask for clarification if several project records match equally.\n';
    }

    const active = this.getActiveProtocolSelection();
    const byId = this.snapshot.protocolsById || {};
    const fmt = id => (byId[id] ? `${byId[id].shortName} (\`${id}\`)` : id);

    const pcr = active.protocols.pcr_polymerase ? `PCR=${fmt(active.protocols.pcr_polymerase)}` : null;
    const asm = active.protocols.cloning_assembly ? `Assembly=${fmt(active.protocols.cloning_assembly)}` : null;
    const dig = active.protocols.restriction_digest ? `Digest=${fmt(active.protocols.restriction_digest)}` : null;
    const summary = [pcr, asm, dig].filter(Boolean).join(', ');
    if (!summary) return '';

    return `\n===ACTIVE LAB PROTOCOL PRESET===\nPreset: ${active.presetName} (${active.presetId}) — ${summary}. Use \`list_protocols\` / \`get_protocol\` / \`calculate_protocol_mix\` when selecting commercial kits/enzymes or computing wet-lab mixes.`;
  }

  // --- AI-Callable Tool Implementations --------------------------------------

  /**
   * `list_protocols` - search and browse available wet-lab / kit / enzyme protocols.
   */
  async listProtocols(params = {}) {
    const snapshot = await this.ensureSnapshot();
    if (!snapshot?.success || !Array.isArray(snapshot.protocols)) {
      return { success: false, error: 'Protocol library unavailable. Reload the library and try again.' };
    }
    const favSet = new Set(this.getFavoriteIds());
    let list = snapshot.protocols;

    if (params.category && typeof params.category === 'string') {
      const wanted = params.category.trim().toLowerCase();
      list = list.filter(p => String(p.category || '').toLowerCase() === wanted);
    }
    if (params.vendor && typeof params.vendor === 'string') {
      const needle = params.vendor.trim().toLowerCase();
      list = list.filter(p => String(p.vendor || '').toLowerCase().includes(needle));
    }
    if (params.cloningMethod && typeof params.cloningMethod === 'string') {
      const method = params.cloningMethod.trim().toLowerCase();
      list = list.filter(p => Array.isArray(p.cloningMethods) && p.cloningMethods.includes(method));
    }
    if (params.favoritesOnly === true) {
      list = list.filter(p => favSet.has(p.id));
    }
    if (params.query && typeof params.query === 'string' && params.query.trim()) {
      const q = params.query.trim().toLowerCase();
      list = list.filter(p =>
        [p.id, p.name, p.shortName, p.vendor, p.catalogNumber, p.description, ...(p.tags || []), ...(p.keywords || [])]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }

    const active = this.getActiveProtocolSelection();
    const preferences = this.workspacePreferences();
    if (preferences) {
      list = [...list].sort((a, b) => (preferences.ranks.get(b.id) || 0) - (preferences.ranks.get(a.id) || 0));
    }
    return {
      success: true,
      count: list.length,
      totalAvailable: snapshot.counts?.total ?? snapshot.protocols.length,
      catalogIncomplete: Boolean(snapshot.diagnostics?.some(d => d.severity === 'error')),
      activePreset: { id: active.presetId, name: active.presetName, protocols: active.protocols },
      presets: this.getAllPresets().map(pr => ({ id: pr.id, name: pr.name, vendor: pr.vendor || 'Custom' })),
      protocols: list.map(p => ({
        ...p,
        favorite: favSet.has(p.id),
      })),
    };
  }

  /**
   * `get_protocol` - fetch complete structured protocol details by ID.
   */
  async getProtocol(params = {}) {
    const id = String(params.protocolId || params.id || '').trim();
    if (!id) return { success: false, error: 'protocolId is required.' };
    await this.ensureSnapshot();
    const protocol = await this.fetchProtocolById(id);
    if (!protocol) {
      return { success: false, error: `Protocol "${id}" not found. Call list_protocols to inspect available IDs.` };
    }
    return {
      success: true,
      protocol,
      favorite: this.getFavoriteIds().includes(protocol.id),
    };
  }

  /**
   * `select_experiment_protocols` - switch active preset or override specific category protocols.
   */
  async selectExperimentProtocols(params = {}) {
    await this.ensureSnapshot();
    const prefs = this._getPrefsSection();
    const next = {
      favoriteIds: Array.isArray(prefs.favoriteIds) ? [...prefs.favoriteIds] : [],
      activePresetId: prefs.activePresetId || 'neb_standard',
      activeProtocols: { ...(prefs.activeProtocols || {}) },
      customPresets: Array.isArray(prefs.customPresets) ? [...prefs.customPresets] : [],
    };

    if (params.presetId) {
      const preset = this.getAllPresets().find(p => p.id === params.presetId);
      if (!preset) {
        return {
          success: false,
          error: `Unknown presetId "${params.presetId}". Available presets: ${this.getAllPresets().map(p => p.id).join(', ')}`,
        };
      }
      next.activePresetId = preset.id;
      if (params.clearOverrides !== false) {
        next.activeProtocols = {};
      }
    }

    const overrides = {
      ...(params.protocols && typeof params.protocols === 'object' ? params.protocols : {}),
      ...(params.pcrProtocolId ? { pcr_polymerase: params.pcrProtocolId } : {}),
      ...(params.assemblyProtocolId ? { cloning_assembly: params.assemblyProtocolId } : {}),
      ...(params.digestProtocolId ? { restriction_digest: params.digestProtocolId } : {}),
      ...(params.mutagenesisProtocolId ? { mutagenesis: params.mutagenesisProtocolId } : {}),
      ...(params.transformationProtocolId ? { transformation_screening: params.transformationProtocolId } : {}),
    };

    const byId = this.snapshot?.protocolsById || {};
    for (const [slot, pid] of Object.entries(overrides)) {
      if (!pid) continue;
      if (!byId[pid]) {
        return { success: false, error: `Unknown protocolId "${pid}" for slot "${slot}".` };
      }
      next.activeProtocols[slot] = pid;
    }

    const saved = await this._savePrefsSection(next);
    if (!saved.success) return saved;

    const active = this.getActiveProtocolSelection();
    return {
      success: true,
      activePresetId: active.presetId,
      activePresetName: active.presetName,
      activeProtocols: active.protocols,
    };
  }

  /**
   * `calculate_protocol_mix` - compute reaction stoichiometry, N-tube Master Mix
   * pipetting table (with overage), and thermocycler / incubation program.
   */
  async calculateProtocolMix(params = {}) {
    const id = String(params.protocolId || params.id || '').trim();
    if (!id) return { success: false, error: 'protocolId is required.' };
    await this.ensureSnapshot();
    const protocol = await this.fetchProtocolById(id);
    if (!protocol) {
      return { success: false, error: `Protocol "${id}" not found.` };
    }
    const Evaluator = this._getEvaluator();
    return Evaluator.calculateMix(protocol, params);
  }

  /**
   * `save_custom_protocol` - create a new user protocol or fork an existing built-in protocol.
   */
  async saveCustomProtocol(params = {}) {
    const api = this.api;
    if (params.forkFromId) {
      const overrides = {
        ...(params.protocol && typeof params.protocol === 'object' ? params.protocol : {}),
        ...(params.id ? { id: params.id } : {}),
        ...(params.name ? { name: params.name } : {}),
        ...(params.vendor ? { vendor: params.vendor } : {}),
        ...(params.catalogNumber ? { catalogNumber: params.catalogNumber } : {}),
        ...(params.description ? { description: params.description } : {}),
        ...(params.designConstraints ? { designConstraints: params.designConstraints } : {}),
        ...(params.benchTemplate ? { benchTemplate: params.benchTemplate } : {}),
      };
      let res;
      if (api && typeof api.forkProtocol === 'function') {
        res = await api.forkProtocol(params.forkFromId, overrides);
      } else if (this._localRegistry) {
        res = await this._localRegistry.forkProtocol(params.forkFromId, overrides);
      } else {
        return { success: false, error: 'Protocol save bridge is unavailable.' };
      }
      if (res?.success) {
        this.detailCache.clear();
        if (res.snapshot) this.snapshot = res.snapshot;
      }
      return res;
    }

    const raw = params.protocol && typeof params.protocol === 'object' ? params.protocol : params;
    let res;
    if (api && typeof api.saveUserProtocol === 'function') {
      res = await api.saveUserProtocol(raw, { overwrite: params.overwrite !== false });
    } else if (this._localRegistry) {
      res = await this._localRegistry.saveUserProtocol(raw, { overwrite: params.overwrite !== false });
    } else {
      return { success: false, error: 'Protocol save bridge is unavailable.' };
    }
    if (res?.success) {
      this.detailCache.clear();
      if (res.snapshot) this.snapshot = res.snapshot;
    }
    return res;
  }
}

if (typeof window !== 'undefined') {
  window.ProtocolService = ProtocolService;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProtocolService;
}
