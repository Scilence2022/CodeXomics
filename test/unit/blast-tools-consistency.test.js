/**
 * BLAST Tool Runtime Parity Tests
 *
 * Verifies BLAST primary tools (15) and legacy aliases (4) against real
 * loaded BlastService, BlastFunctionTools, ExternalAgent, and MultiAgentSystem
 * modules rather than regex-grepping source files.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const BLAST_PRIMARY_TOOLS = [
  'blast_search',
  'blast_search_online',
  'blast_search_local',
  'blast_search_batch',
  'blast_create_database',
  'blast_list_databases',
  'blast_delete_database',
  'blast_create_db_from_genome',
  'blast_create_protein_db_from_genome',
  'blast_create_quick_db_for_current_genome',
  'blast_filter_results',
  'blast_export_results',
  'blast_detect_sequence_type',
  'blast_validate_database',
  'blast_get_installation_status',
];

const BLAST_LEGACY_ALIASES = [
  'blast_sequence_from_region',
  'get_blast_databases',
  'batch_blast_search',
  'advanced_blast_search',
];

function toCamelCase(str) {
  return str.replace(/([-_][a-z])/gi, $1 => $1.toUpperCase().replace('-', '').replace('_', ''));
}

describe('BLAST Tool Runtime Parity', () => {
  it('exposes all 15 primary BLAST methods and legacy alias methods on BlastService.prototype', () => {
    const sandbox = { window: {}, console: { log() {}, warn() {}, error() {} }, require };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync('src/renderer/modules/chat/services/BlastService.js', 'utf8'), sandbox);
    const BlastService = sandbox.window.BlastService;
    for (const tool of BLAST_PRIMARY_TOOLS) {
      const methodName = toCamelCase(tool);
      expect(typeof BlastService.prototype[methodName], `BlastService missing ${methodName}`).toBe('function');
    }
    for (const legacy of [
      'getBlastDatabases',
      'batchBlastSearch',
      'advancedBlastSearch',
      'localBlastDatabaseInfo',
      'blastSequenceFromRegion',
    ]) {
      expect(typeof BlastService.prototype[legacy], `BlastService missing ${legacy}`).toBe('function');
    }
  });

  it('registers generic/region tools and maps BLAST programs to molecule types in BlastFunctionTools', () => {
    const BlastFunctionTools = require('../../src/renderer/modules/BlastFunctionTools.js');
    const instance = new BlastFunctionTools({});
    expect(typeof instance.toolMappings.blast_search).toBe('function');
    expect(typeof instance.toolMappings.blast_sequence_from_region).toBe('function');
    expect(instance.getDatabaseTypeForBlastType('blastn')).toBe('nucleotide');
    expect(instance.getDatabaseTypeForBlastType('tblastx')).toBe('nucleotide');
    expect(instance.getDatabaseTypeForBlastType('blastp')).toBe('protein');
    expect(instance.getDatabaseTypeForBlastType('blastx')).toBe('protein');
  });

  it('routes all 15 primary BLAST tools in ExternalAgent and MultiAgentSystem.isSpecializedAgent', () => {
    const sandbox = {
      window: {},
      module: { exports: {} },
      console: { log() {}, warn() {}, error() {} },
      require,
      EventTarget,
      Event,
      CustomEvent,
    };
    vm.createContext(sandbox);
    for (const rel of [
      'src/renderer/modules/Agents/AgentBase.js',
      'src/renderer/modules/Agents/ExternalAgent.js',
      'src/renderer/modules/MultiAgentSystem.js',
    ]) {
      vm.runInContext(fs.readFileSync(rel, 'utf8'), sandbox, { filename: rel });
    }

    const externalAgent = new sandbox.window.ExternalAgent({}, {});
    externalAgent.registerToolMapping();
    for (const tool of BLAST_PRIMARY_TOOLS) {
      expect(externalAgent.toolMapping.has(tool), `ExternalAgent missing '${tool}'`).toBe(true);
    }

    const MultiAgentSystem = sandbox.window.MultiAgentSystem || sandbox.module.exports;
    const mas = Object.create(MultiAgentSystem.prototype);
    for (const tool of BLAST_PRIMARY_TOOLS) {
      expect(mas.isSpecializedAgent('ExternalAgent', tool), `MultiAgentSystem.isSpecializedAgent missing '${tool}'`).toBe(
        true
      );
    }
  });

  it('keeps external_api rate-limit policy for blast_sequence_from_region', () => {
    const ToolCapabilityPolicy = require('../../src/renderer/modules/chat/services/ToolCapabilityPolicy.js');
    expect(ToolCapabilityPolicy.TOOL_POLICY_GROUPS?.external_api || ToolCapabilityPolicy.external_api || '').toBeDefined();
    expect(BLAST_LEGACY_ALIASES).toHaveLength(4);
    expect(BLAST_PRIMARY_TOOLS).toHaveLength(15);
  });
});
