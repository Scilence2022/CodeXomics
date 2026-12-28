/**
 * Sequence Analysis Tools Module
 * Handles DNA/RNA sequence analysis, motif searching, and basic bioinformatics
 */

class SequenceTools {
  constructor(server) {
    this.server = server;
  }

  getTools() {
    return {
      get_sequence: {
        name: 'get_sequence',
        description: 'Get DNA sequence for a specific region',
        parameters: {
          type: 'object',
          properties: {
            strand: {
              type: 'string',
              description:
                'Return forward (+), reverse-complement (-), or forward sequence plus reverseComplement (both).',
              enum: ['+', '-', 'both'],
              default: '+',
            },
            chromosome: {
              type: 'string',
              description:
                'Chromosome/contig name exactly as loaded (see get_chromosome_list or get_current_state). Omit to use the chromosome currently displayed; do not invent names such as "chr1".',
            },
            start: { type: 'number', description: 'Start position (1-based)' },
            end: { type: 'number', description: 'End position (1-based)' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['start', 'end'],
        },
      },

      compute_gc: {
        name: 'compute_gc',
        description: 'Calculate GC content percentage for a DNA sequence',
        parameters: {
          type: 'object',
          properties: {
            sequence: { type: 'string', description: 'DNA sequence' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['sequence'],
        },
      },

      calc_region_gc: {
        name: 'calc_region_gc',
        description:
          'Calculate GC content for a chromosome coordinate range from the currently loaded genome. Prefer this for genomic positions or the current browser region; use compute_gc when the sequence string is already provided.',
        parameters: {
          type: 'object',
          properties: {
            chromosome: {
              type: 'string',
              description: 'Chromosome name. If omitted, uses the current selected/browsed chromosome.',
            },
            start: {
              type: 'number',
              description: '1-based start coordinate. If omitted, uses the current visible region start.',
            },
            end: {
              type: 'number',
              description: '1-based inclusive end coordinate. If omitted, uses the current visible region end.',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: [],
        },
      },

      translate_dna: {
        name: 'translate_dna',
        description: 'Translate DNA sequence to protein (amino acid sequence)',
        parameters: {
          type: 'object',
          properties: {
            dna: { type: 'string', description: 'DNA sequence to translate' },
            frame: { type: 'integer', enum: [0, 1, 2], description: 'Zero-based alternative to reading_frame.' },
            reading_frame: { type: 'number', description: 'Reading frame (1, 2, or 3)', enum: [1, 2, 3] },
            genetic_code: {
              type: 'string',
              description:
                'NCBI translation table id ("11", "4") or name (standard, bacterial, archaeal, ' +
                'vertebrate_mitochondrial, mycoplasma). Default: standard. An unknown code is rejected.',
              default: 'standard',
            },
            include_stop_codons: {
              type: 'boolean',
              description: 'Keep stop codons (*) and translate through them; false stops at the first stop codon',
              default: true,
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['dna'],
        },
      },

      reverse_complement: {
        name: 'reverse_complement',
        description: 'Get reverse complement of DNA sequence',
        parameters: {
          type: 'object',
          properties: {
            validate_sequence: {
              type: 'boolean',
              description: 'Validate IUPAC DNA symbols before conversion.',
              default: false,
            },
            preserve_case: { type: 'boolean', description: 'Preserve the case of the input bases.', default: true },
            dna: { type: 'string', description: 'DNA sequence' },
            clientId: { type: 'string', description: 'Browser client ID' },
            sequence: {
              type: 'string',
              description: 'DNA sequence to reverse complement (accepts ATGC nucleotides)',
              pattern: '^[ATGCNatgcn]+$',
            },
          },
          required: [],
          anyOf: [{ required: ['sequence'] }, { required: ['dna'] }],
        },
      },

      search_sequence_motif: {
        name: 'search_sequence_motif',
        description:
          'Search for sequence motifs in the genome. Supports exact matches, IUPAC ambiguity codes (N,R,Y,S,W,K,M,B,D,H,V), regular expressions, and mismatch tolerance.',
        parameters: {
          type: 'object',
          properties: {
            motif: {
              type: 'string',
              description: 'Motif pattern to search for (supports IUPAC codes: N=any, R=A/G, Y=C/T, etc.)',
            },
            pattern: { type: 'string', description: 'Alternative to motif - regex pattern or IUPAC motif string' },
            chromosome: {
              type: 'string',
              description: 'Chromosome to search in (optional, searches current view if not specified)',
            },
            start: { type: 'number', description: 'Start position for search region (optional)' },
            end: { type: 'number', description: 'End position for search region (optional)' },
            strand: { type: 'string', enum: ['+', '-', 'both'], description: 'Strand to search on', default: 'both' },
            max_mismatches: {
              type: 'number',
              description: 'Maximum allowed mismatches (0 for exact match)',
              minimum: 0,
              default: 0,
            },
            case_sensitive: { type: 'boolean', description: 'Whether search should be case sensitive', default: false },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['motif'],
        },
      },

      get_coding_sequence: {
        name: 'get_coding_sequence',
        description: 'Get the coding sequence (DNA) for a specific gene or locus tag',
        parameters: {
          type: 'object',
          properties: {
            geneName: { type: 'string', description: 'Alternative spelling of gene_name.' },
            identifier: { type: 'string', description: 'Gene name or locus tag (e.g., b0062, araA)' },
            clientId: { type: 'string', description: 'Browser client ID' },
            gene_name: { type: 'string', description: 'Gene name or locus tag to extract coding sequence from' },
          },
          required: [],
          anyOf: [{ required: ['geneName'] }, { required: ['gene_name'] }, { required: ['identifier'] }],
        },
      },

      calculate_entropy: {
        name: 'calculate_entropy',
        description:
          'Calculate Shannon entropy of a DNA or protein sequence as a measure of sequence complexity (0-2 bits for DNA, 0-4.32 for protein)',
        parameters: {
          type: 'object',
          properties: {
            sequence: { type: 'string', description: 'DNA or protein sequence to calculate entropy for' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['sequence'],
        },
      },

      calculate_molecular_weight: {
        name: 'calculate_molecular_weight',
        description: 'Calculate the molecular weight of a DNA, RNA, or protein sequence in Daltons',
        parameters: {
          type: 'object',
          properties: {
            sequence: {
              type: 'string',
              description: 'DNA, RNA, or protein sequence to calculate molecular weight for',
            },
            dna: { type: 'string', description: 'DNA/RNA sequence (legacy parameter)' },
            protein: { type: 'string', description: 'Protein sequence' },
            type: {
              type: 'string',
              enum: ['dna', 'protein', 'auto'],
              description: 'Sequence type: dna, protein, or auto (defaults to auto)',
              default: 'auto',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      find_restriction_sites: {
        name: 'find_restriction_sites',
        description:
          'Locate recognition and cleavage sites for restriction endonucleases in a genomic region. Supports 80+ enzymes with IUPAC ambiguity codes and staggered cut positions.',
        parameters: {
          type: 'object',
          properties: {
            enzyme: {
              type: 'string',
              description:
                'Restriction enzyme name (e.g., EcoRI, BamHI, HindIII, NotI). Use list_restriction_enzymes to browse all available enzymes.',
            },
            chromosome: { type: 'string', description: 'Chromosome to search (defaults to current active chromosome)' },
            filePath: {
              type: 'string',
              description:
                'Optional. Path to a local GenBank (.gb/.gbk/.genbank) or FASTA (.fa/.fasta/.fna) project file to scan directly without loading it into a browser tab.',
            },
            constructId: {
              type: 'string',
              description:
                'Optional. Persistent constructId returned by simulate_cloning or design_and_verify_cloning to scan.',
            },
            start: { type: 'number', description: 'Start position of region to analyze' },
            end: { type: 'number', description: 'End position of region to analyze' },
            sequence: {
              type: 'string',
              description:
                'DNA sequence to search directly (optional). Use only if chromosome position info is not available.',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['enzyme'],
        },
      },

      virtual_digest: {
        name: 'virtual_digest',
        description:
          'Perform an in-silico restriction digest of a chromosome or sequence using one or more restriction enzymes. Priority should be given to chromosome-position mode to avoid bloating LLM context.',
        parameters: {
          type: 'object',
          properties: {
            enzymes: {
              type: 'array',
              items: { type: 'string' },
              description: 'Array of restriction enzyme names (e.g., ["EcoRI", "HindIII"])',
            },
            chromosome: {
              type: 'string',
              description:
                'Chromosome to digest (defaults to current chromosome). Priority should be given to chromosome/filePath/constructId mode over direct sequence mode.',
            },
            filePath: {
              type: 'string',
              description:
                'Optional. Path to a local GenBank (.gb/.gbk/.genbank) or FASTA (.fa/.fasta/.fna) project file to digest directly without loading it into a browser tab. Circular topology is auto-detected from file metadata.',
            },
            constructId: {
              type: 'string',
              description:
                'Optional. Persistent constructId returned by simulate_cloning or design_and_verify_cloning to digest. Circular topology is auto-detected from construct metadata.',
            },
            start: { type: 'number', description: 'Start position of region to digest' },
            end: { type: 'number', description: 'End position of region to digest' },
            sequence: {
              type: 'string',
              description:
                'DNA sequence to digest directly (optional). Use only if chromosome position info is not available.',
            },
            topology: {
              type: 'string',
              enum: ['circular', 'linear'],
              description:
                'Optional DNA topology. Omit to auto-detect circular plasmids from loaded record metadata when digesting the full sequence.',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['enzymes'],
        },
      },

      list_restriction_enzymes: {
        name: 'list_restriction_enzymes',
        description:
          'List available restriction enzymes from the built-in database (80+ enzymes). Supports filtering by query, recognition length, overhang type, and commercial availability.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query to filter enzymes by name or recognition sequence' },
            minRecognitionLength: { type: 'number', description: 'Minimum recognition sequence length' },
            maxRecognitionLength: { type: 'number', description: 'Maximum recognition sequence length' },
            overhangType: {
              type: 'string',
              enum: ["5'_overhang", "3'_overhang", 'blunt'],
              description: 'Filter by overhang type',
            },
            commercialOnly: { type: 'boolean', description: 'Only show commercially available enzymes', default: true },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      simulate_gel_electrophoresis: {
        name: 'simulate_gel_electrophoresis',
        description:
          'Visualize fragment sizes with a simulated agarose gel. Without gelWindowId, opens a new Gel Electrophoresis window and returns its handle. Provide gelWindowId and only the fields to change to update that window in place. Omitted update fields retain their current values. No separate toggle_gel_electrophoresis call is needed.',
        parameters: {
          type: 'object',
          properties: {
            gelWindowId: {
              type: 'string',
              description: 'Handle of an existing gel in the target genome window. Omit to create a new window.',
            },
            fragments: {
              type: 'array',
              items: {
                anyOf: [
                  { type: 'integer', minimum: 1 },
                  { type: 'object', properties: { length: { type: 'integer', minimum: 1 } }, required: ['length'] },
                ],
              },
              description:
                'For a new gel supply positive integer sizes in bp or fragment objects with a length field. Copy all virtual_digest.fragmentSizesBp entries when available, including duplicates. Check the count against totalFragments.',
            },
            lanes: {
              type: 'array',
              description:
                'Optional multi-lane comparison (e.g., Empty Vector vs Recombinant Construct vs Colony PCR). Each entry specifies { label, fragments, topology }.',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  fragments: { type: 'array', items: { type: 'integer', minimum: 1 } },
                  topology: { type: 'string', enum: ['linear', 'supercoiled', 'nicked'] },
                },
                required: ['fragments'],
              },
            },
            topology: {
              type: 'string',
              enum: ['linear', 'supercoiled', 'nicked'],
              default: 'linear',
              description:
                'DNA conformation for single-lane migration (supercoiled migrates ~0.7x apparent size; nicked ~1.3x).',
            },
            gelPercentage: {
              type: 'number',
              description: 'Agarose gel percentage (0.5-3.0, default 1.0)',
              default: 1.0,
            },
            ladderType: {
              type: 'string',
              description: 'DNA ladder/marker type (1kb, 100bp, 2log, lambda_hindiii, lambda_ecori)',
              default: '1kb',
            },
            laneLabel: { type: 'string', description: 'Label for the sample lane' },
            voltage: { type: 'number', description: 'Electrophoresis voltage in volts', default: 100 },
            runTime: { type: 'number', description: 'Run time in minutes', default: 45 },
            showLadder: { type: 'boolean', description: 'Show DNA ladder lane', default: true },
            bandColorScheme: {
              type: 'string',
              enum: [
                'gel_green',
                'sybr_green_i',
                'sybr_green_ii',
                'sybr_safe',
                'midori_green_advance',
                'midori_green_direct',
                'gelstar',
                'diamond',
                'safeview_classic',
                'sybr_gold',
                'ethidium_bromide',
                'gel_red',
                'methylene_blue',
                'fast_blast',
                'dnazure',
                'crystal_violet',
                'uv_default',
                'grayscale',
              ],
              description:
                'Simulated band color for the entire gel. Choose a stain or display mode. Colors are illustrative and do not affect migration.',
              default: 'ethidium_bromide',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          anyOf: [{ required: ['fragments'] }, { required: ['gelWindowId'] }],
        },
      },
    };
  }

  async executeClientTool(toolName, parameters, clientId) {
    return await this.server.executeToolOnClient(toolName, parameters, clientId);
  }

  async getCodingSequence(parameters, clientId) {
    return await this.server.getCodingSequence(parameters, clientId);
  }

  // Basic sequence analysis functions
  calculateGCContent(sequence) {
    if (!sequence || sequence.length === 0) return 0;

    const processing = require('../../renderer/modules/UnifiedSequenceProcessing');
    return processing.legacyComputeGC(sequence).toFixed(2);
  }

  translateDNA(dna, frame = 0, options = {}) {
    const microbeFunctions = require('../../renderer/modules/MicrobeGenomicsFunctions');
    return microbeFunctions.translateDNA(dna, frame, options);
  }

  reverseComplement(input) {
    const processing = require('../../renderer/modules/UnifiedSequenceProcessing');
    return processing.reverseComplementForTool(typeof input === 'string' ? { dna: input } : input);
  }

  calculateEntropy(sequence) {
    if (!sequence || typeof sequence !== 'string') return 0;
    const counts = {};
    for (const base of sequence.toUpperCase()) {
      counts[base] = (counts[base] || 0) + 1;
    }
    const length = sequence.length;
    let entropy = 0;
    for (const count of Object.values(counts)) {
      const p = count / length;
      entropy -= p * Math.log2(p);
    }
    return entropy;
  }

  calculateMolecularWeight(sequence, type = 'auto') {
    return require('../../renderer/modules/UnifiedSequenceProcessing').calculateMolecularWeight(sequence, type);
  }
}

module.exports = SequenceTools;
