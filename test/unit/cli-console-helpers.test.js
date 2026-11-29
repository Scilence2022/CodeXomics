// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  computeSuggestions,
  ghostText,
  parameterHint,
  normalizePastedCommands,
  flattenPastedValue,
} = require('../../src/cli-console-helpers.js');

const catalog = [
  {
    name: 'navigate_to_position',
    description: 'Navigate to a position.',
    params: [
      { name: 'chromosome', type: 'string', enum: null, description: 'Chromosome name', required: true },
      { name: 'start', type: 'integer', enum: null, description: 'Start', required: false },
      { name: 'strand', type: 'string', enum: ['+', '-'], description: 'Strand', required: false },
      { name: 'highlight', type: 'boolean', enum: null, description: '', required: false },
    ],
  },
  { name: 'compute_gc', description: 'GC content.', parameters: ['sequence'], required: ['sequence'] },
];
const context = {
  catalog,
  windows: [{ windowId: 'win_1', genomeName: 'ECOLI.gbk' }],
  chromosomes: ['COLI-K12', 'pBR322'],
};
const labels = text => computeSuggestions(text, context).map(item => item.label);

describe('console completion', () => {
  it('completes commands, tool names and flags', () => {
    expect(labels('st')).toEqual(['status']);
    expect(labels('tools d')).toEqual(['describe']);
    expect(labels('call nav')).toEqual(['navigate_to_position']);
    expect(labels('call gc')).toEqual(['compute_gc']);
    expect(labels('call compute_gc --j')).toEqual(['--json']);
    expect(labels('chat hi --m')).toEqual(['--multi-agent']);
  });

  it('lists required parameters first and skips ones already given', () => {
    expect(labels('call navigate_to_position --param ')).toEqual(['chromosome=', 'start=', 'strand=', 'highlight=']);
    expect(labels('call navigate_to_position --param chromosome=COLI-K12 --param ')).toEqual([
      'start=',
      'strand=',
      'highlight=',
    ]);
    expect(computeSuggestions('call navigate_to_position --param ', context)[0].detail).toBe(
      'required · string · Chromosome name'
    );
    // Older catalogs without per-parameter detail still complete names.
    expect(labels('call compute_gc --param ')).toEqual(['sequence=']);
  });

  it('completes values: chromosomes, enums, booleans, windows and timeouts', () => {
    expect(labels('call navigate_to_position --param chromosome=')).toEqual(['COLI-K12', 'pBR322']);
    expect(computeSuggestions('call navigate_to_position --param chromosome=p', context)[0].insert).toBe(
      'chromosome=pBR322'
    );
    expect(labels('call navigate_to_position --param strand=')).toEqual(['+', '-']);
    expect(labels('call navigate_to_position --param highlight=t')).toEqual(['true']);
    expect(labels('call navigate_to_position --param start=')).toEqual([]);
    expect(labels('status --window w')).toEqual(['win_1']);
    expect(labels('status --timeout 3')).toEqual(['30', '300']);
    const spaced = { ...context, chromosomes: ['chr 1'] };
    expect(computeSuggestions('call navigate_to_position --param chromosome=c', spaced)[0].insert).toBe(
      "chromosome='chr 1'"
    );
  });
});

describe('inline suggestion', () => {
  it('prefers the most recent matching history entry', () => {
    const history = ['call compute_gc --param sequence=AT', 'call compute_gc --param sequence=GGCC'];
    expect(ghostText('call compute_gc --p', [], history)).toBe('aram sequence=GGCC');
  });

  it('falls back to the first completion, and stays quiet otherwise', () => {
    expect(ghostText('call navigate_to_p', computeSuggestions('call navigate_to_p', context), [])).toBe('osition');
    expect(ghostText('', [], ['status'])).toBe('');
    expect(ghostText('xyz', [], ['status'])).toBe('');
  });
});

describe('parameter checklist', () => {
  it('marks required and supplied parameters', () => {
    expect(parameterHint('call navigate_to_position --param chromosome=COLI-K12', catalog)).toEqual({
      tool: 'navigate_to_position',
      params: [
        { name: 'chromosome', required: true, used: true },
        { name: 'start', required: false, used: false },
        { name: 'strand', required: false, used: false },
        { name: 'highlight', required: false, used: false },
      ],
    });
    expect(parameterHint('status', catalog)).toBeNull();
    expect(parameterHint('call unknown_tool', catalog)).toBeNull();
  });
});

describe('pasted commands', () => {
  it('drops prompts and the program name', () => {
    expect(normalizePastedCommands('$ codexomics status')).toEqual(['status']);
    expect(normalizePastedCommands('codexomics call compute_gc --param sequence=AT')).toEqual([
      'call compute_gc --param sequence=AT',
    ]);
    expect(normalizePastedCommands('node bin/codexomics.js windows')).toEqual(['windows']);
    expect(normalizePastedCommands('npm run cli -- tools list')).toEqual(['tools list']);
  });

  it('joins line continuations and splits several commands', () => {
    const text =
      'codexomics call navigate_to_position \\\r\n  --param chromosome=COLI-K12 \\\n  --param start=1\n\n# next\ncodexomics windows\n';
    expect(normalizePastedCommands(text)).toEqual([
      'call navigate_to_position --param chromosome=COLI-K12 --param start=1',
      'windows',
    ]);
  });
});

describe('pasted values', () => {
  it('keeps a wrapped sequence as one argument and spaces out prose', () => {
    expect(flattenPastedValue('ATGCGT\r\nGGCCAA\n  TTAA\n')).toBe('ATGCGTGGCCAATTAA');
    expect(flattenPastedValue('find the lacZ\ngene please')).toBe('find the lacZ gene please');
  });
});
