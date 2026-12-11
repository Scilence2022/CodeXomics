/**
 * File Loading Tools Module
 * Handles loading genome files, variants, alignments, and tracks via MCP
 */

class FileTools {
  constructor(server) {
    this.server = server;
  }

  getTools() {
    return {
      load_genome_file: {
        name: 'load_genome_file',
        description:
          'Load a genome file (GenBank or FASTA) into the browser. Use showFileDialog=true to open the file picker.',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description:
                'Absolute path to a FASTA (.fa, .fasta, .fas, .fna) or GenBank (.gb, .gbk, .gbff, .genbank) file, optionally gzip compressed.',
            },
            showFileDialog: {
              type: 'boolean',
              description: 'Open file dialog instead of using filePath',
              default: false,
            },
            fileType: {
              type: 'string',
              description: 'Expected genome format. Auto detects the format from the filename.',
              enum: ['auto', 'fasta', 'genbank'],
              default: 'auto',
            },
          },
        },
      },

      load_annotation_file: {
        name: 'load_annotation_file',
        description: 'Load annotation file (GFF, GTF, BED) to add gene/feature annotations',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'Absolute path to annotation file (.gff, .gff3, .gtf, .bed)',
            },
            showFileDialog: {
              type: 'boolean',
              description: 'Open file dialog instead of using filePath',
              default: false,
            },
            loadMode: {
              type: 'string',
              enum: ['merge', 'new_track'],
              description:
                'Loading mode: "merge" (add to existing Genes & Features track) or "new_track" (create a separate track). Omit to use the file loader preference or prompt.',
            },
            mergeWithExisting: {
              type: 'boolean',
              description:
                'DEPRECATED: Use loadMode instead. Merge with existing Genes & Features track instead of creating new track',
              default: false,
            },
          },
        },
      },

      load_variant_file: {
        name: 'load_variant_file',
        description: 'Load variant file (VCF) to display SNPs, indels, and other variants',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'Absolute path to variant file (.vcf, .vcf.gz)',
            },
            showFileDialog: {
              type: 'boolean',
              description: 'Open file dialog instead of using filePath',
              default: false,
            },
          },
        },
      },

      load_reads_file: {
        name: 'load_reads_file',
        description: 'Load aligned reads file (BAM, SAM) to display read alignments',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'Absolute path to reads file (.bam, .sam). BAM files should have .bai index.',
            },
            showFileDialog: {
              type: 'boolean',
              description: 'Open file dialog instead of using filePath',
              default: false,
            },
          },
        },
      },

      load_wig_tracks: {
        name: 'load_wig_tracks',
        description:
          'Load WIG, BigWig, or BedGraph track files for quantitative data visualization (coverage, expression)',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'Absolute path to a .wig, .bw, .bigwig, .bedgraph, or .bdg file. BedGraph may end in .gz.',
            },
            filePaths: {
              type: ['string', 'array'],
              items: { type: 'string' },
              description: 'Path to one track file or an array of paths to WIG, BigWig, or BedGraph files',
            },
            showFileDialog: {
              type: 'boolean',
              description: 'Open file dialog instead of using filePath',
              default: false,
            },
            multiple: { type: 'boolean', description: 'Allow multiple file selection in dialog', default: true },
          },
        },
      },

      load_operon_file: {
        name: 'load_operon_file',
        description: 'Load operon annotation file to display operon structures',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'Absolute path to operon file',
            },
            format: {
              type: 'string',
              enum: ['auto', 'json', 'csv', 'tsv', 'txt'],
              default: 'auto',
              description: 'Input format for the operon annotation file',
            },
            showFileDialog: {
              type: 'boolean',
              description: 'Open file dialog instead of using filePath',
              default: false,
            },
          },
        },
      },

      capture_snapshot: {
        name: 'capture_snapshot',
        description:
          'Capture a PNG or JPEG snapshot of the CodeXomics application window, current view, genome tracks, or plasmid view.',
        parameters: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              enum: ['full_application', 'current_view', 'tracks', 'visible_tracks', 'track', 'plasmid_view'],
              description:
                'Use "current_view" for the visible genome tracks or plasmid view, depending on the active browsing mode. Use "plasmid_view" to capture the open plasmid view explicitly.',
              default: 'full_application',
            },
            mode: {
              type: 'string',
              enum: ['full', 'visible'],
              description:
                '"full" composites the rendered track or plasmid view; "visible" captures the viewport rectangle. "full_application", "current_view", and "visible_tracks" always use visible mode.',
              default: 'full',
            },
            trackType: {
              type: 'string',
              description:
                'Track type to capture when target is "track". Use "all" to return one screenshot per visible track.',
            },
            filePath: {
              type: 'string',
              description:
                'Optional output file path. Relative paths are resolved against the current working directory.',
            },
            filename: { type: 'string', description: 'Alias for filePath' },
            outputPath: { type: 'string', description: 'Alias for filePath' },
            autoOpen: { type: 'boolean', description: 'Open the saved image after capture', default: false },
            auto_save: {
              type: 'boolean',
              description: 'Save to an auto-generated filename when no explicit file path is provided',
              default: false,
            },
            save: {
              type: 'boolean',
              description:
                'Whether to save the screenshot to disk. Set false with returnImageData=true to return only MCP image content.',
              default: true,
            },
            returnImageData: {
              type: 'boolean',
              description:
                'Return the screenshot image as MCP image content using base64 data in addition to metadata.',
              default: false,
            },
            maxImageBytes: {
              type: 'integer',
              description:
                'Maximum PNG/JPEG byte size allowed when returnImageData=true. Defaults to 16777216 and is capped at 67108864.',
              minimum: 1,
              maximum: 67108864,
              default: 16777216,
            },
            format: {
              type: 'string',
              enum: ['png', 'jpeg', 'jpg'],
              description: 'Image format',
              default: 'png',
            },
            quality: {
              type: 'integer',
              description: 'JPEG quality from 1 to 100. Ignored for PNG.',
              minimum: 1,
              maximum: 100,
              default: 92,
            },
            scale: {
              type: 'number',
              description: 'Scale factor for full/composited snapshots. Native visible captures use the window scale.',
              minimum: 0.25,
              maximum: 4,
              default: 1,
            },
            background: {
              type: 'string',
              description: 'CSS background color for composited snapshots',
              default: '#ffffff',
            },
            maxPixels: {
              type: 'integer',
              description: 'Maximum pixel budget for composited snapshots',
              minimum: 1000000,
              maximum: 200000000,
              default: 64000000,
            },
            copyToClipboard: {
              type: 'boolean',
              description: 'Also copy the captured image to the system clipboard',
              default: false,
            },
          },
        },
      },
    };
  }

  async executeClientTool(toolName, parameters, clientId) {
    return await this.server.executeToolOnClient(toolName, parameters, clientId);
  }
}

module.exports = FileTools;
