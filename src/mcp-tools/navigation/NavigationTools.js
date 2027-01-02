/**
 * Navigation Tools Module
 * Handles genome navigation, state management, and track control
 */

class NavigationTools {
  constructor(server) {
    this.server = server;
  }

  getTools() {
    return {
      navigate_to_position: {
        name: 'navigate_to_position',
        description:
          'Navigate to a specific genomic position. If only position is provided, defaults to 2000bp range centered on that position. Coordinates are 1-based base pairs.',
        parameters: {
          type: 'object',
          properties: {
            chromosome: {
              type: 'string',
              description:
                'Name of a chromosome/contig in the loaded genome, exactly as reported by get_chromosome_list or get_current_state. Omit to use the chromosome currently displayed. Do not invent names such as "chr1" — assemblies commonly use accessions like U00096.',
            },
            start: {
              type: 'number',
              description: 'Start position in bp (optional if position provided); expand shorthand, e.g. 2M -> 2000000',
            },
            end: { type: 'number', description: 'End position in bp (optional if position provided)' },
            position: {
              type: 'number',
              description: 'Center position in bp (creates 2000bp range if start/end not provided)',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      set_display_mode: {
        name: 'set_display_mode',
        description:
          'Set the current view to plasmid map or genome tracks without changing topology. Plasmid requires circular GenBank or FASTA.',
        parameters: {
          type: 'object',
          required: ['mode'],
          properties: {
            mode: { type: 'string', enum: ['plasmid', 'genome'] },
          },
        },
      },

      create_genome_tab: {
        name: 'create_genome_tab',
        description:
          'Create an independent genome tab. To open a GBK or FASTA in it, pass filePath or showFileDialog here in one call. Never load separately in the original tab.',
        parameters: {
          type: 'object',
          properties: {
            filePath: { type: 'string', description: 'GenBank or FASTA path to load in the new tab.' },
            showFileDialog: {
              type: 'boolean',
              description: 'Show the file picker in the new tab instead of supplying a path.',
            },
          },
        },
      },

      detach_genome_tab: {
        name: 'detach_genome_tab',
        description: 'Move the targeted genome tab into its own native window. Use list_genome_tabs for windowId.',
        parameters: {
          type: 'object',
          required: [],
          properties: {
            windowId: {
              type: 'string',
              description: 'Genome tab ID from list_genome_tabs. Defaults to the targeted tab.',
            },
          },
        },
      },

      reorder_genome_tabs: {
        name: 'reorder_genome_tabs',
        description:
          'Move the targeted genome tab within its window. Use list_genome_tabs for windowId and specify the final one-based position.',
        parameters: {
          type: 'object',
          required: ['position'],
          properties: {
            position: { type: 'integer', description: 'Final position, starting at 1.', minimum: 1 },
            windowId: { type: 'string', description: 'ID from list_genome_tabs. Defaults to the targeted tab.' },
          },
        },
      },

      open_plasmid_analysis: {
        name: 'open_plasmid_analysis',
        description: 'Show the plasmid analysis panel for a circular record. Select enzymes, digest or primers.',
        parameters: {
          type: 'object',
          required: [],
          properties: {
            panel: {
              type: 'string',
              description: 'Analysis panel to show. Defaults to enzymes.',
              enum: ['enzymes', 'digest', 'primers'],
            },
          },
        },
      },

      export_plasmid_map: {
        name: 'export_plasmid_map',
        description: 'Export the open circular plasmid map as SVG or PNG to an authorized file path.',
        parameters: {
          type: 'object',
          required: ['format'],
          properties: {
            filePath: {
              type: 'string',
              description:
                'Provide an authorized .svg or .png destination. Omit to receive INPUT_REQUIRED without saving.',
            },
            format: { type: 'string', description: 'Image format for the exported plasmid map.', enum: ['svg', 'png'] },
          },
        },
      },

      list_views: {
        name: 'list_views',
        description: 'List browser views in the targeted genome tab with IDs, indexes, positions and active state.',
        parameters: { type: 'object', properties: {} },
      },

      open_new_view: {
        name: 'open_new_view',
        description:
          'Open one new analysis view for a position, gene, or the current view. Call the tool multiple times only when the user explicitly requests multiple views.',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome name (optional if geneName provided)' },
            start: { type: 'number', description: 'Start position (optional if position or geneName provided)' },
            end: { type: 'number', description: 'End position (optional if position or geneName provided)' },
            position: {
              type: 'number',
              description: 'Center position (creates 2000bp range if start/end not provided)',
            },
            geneName: { type: 'string', description: 'Gene name to open view for (searches and focuses on gene)' },
            title: {
              type: 'string',
              description: 'Custom title for the new view; generated from the active position when omitted',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      switch_to_view: {
        name: 'switch_to_view',
        description:
          'Switch to a specific view by ID, name, or index. For Plasmid or genome display use set_display_mode.',
        parameters: {
          type: 'object',
          properties: {
            view_id: { type: 'string', description: 'Specific view ID to switch to (e.g. "view1", "view2")' },
            view_name: { type: 'string', description: 'View name/title to search for and switch to' },
            view_index: { type: 'number', description: 'View index (0-based) to switch to', minimum: 0 },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          anyOf: [{ required: ['view_id'] }, { required: ['view_name'] }, { required: ['view_index'] }],
        },
      },

      close_view: {
        name: 'close_view',
        description:
          'Close a specific view in the browser interface by view ID, name, or index position. ' +
          'If no parameters are provided, the tool will close the currently active view page. ' +
          'Cannot close the last remaining view.',
        parameters: {
          type: 'object',
          properties: {
            view_id: { type: 'string', description: 'Specific view ID to close (e.g. "view1", "view2")' },
            view_name: { type: 'string', description: 'View name/title to search for and close' },
            view_index: { type: 'number', description: 'View index (0-based) to close', minimum: 0 },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      search_features: {
        name: 'search_features',
        description:
          'Search for genomic features by ANNOTATION TEXT, FUNCTION KEYWORD, or FEATURE TYPE (e.g., find all tRNA, all kinase-related CDS, all transport proteins). This is a BROAD search across all feature types. Do NOT use this to look up a specific gene by its name — use find_gene_by_name or jump_to_gene instead.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'Search query for annotation text, functional keyword, or feature type (NOT for specific gene names — use find_gene_by_name for that)',
            },
            featureType: {
              type: 'string',
              description: 'Type of feature to filter by (e.g., CDS, tRNA, rRNA, gene, promoter)',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
            feature_type: { type: 'string', description: 'Filter by specific feature type (optional)' },
            case_sensitive: { type: 'boolean', description: 'Whether search should be case sensitive', default: false },
            exact_match: {
              type: 'boolean',
              description: 'Whether to require exact match or allow partial matching',
              default: false,
            },
            max_results: {
              type: 'integer',
              minimum: 1,
              maximum: 1000,
              description: 'Optional maximum number of matching records to return.',
            },
          },
          required: ['query'],
        },
      },

      get_current_state: {
        name: 'get_current_state',
        description: 'Get the current genome tab state, including active view, display mode, position, and track and overlay settings.',
        parameters: {
          type: 'object',
          properties: {
            include_tracks: { type: 'boolean', description: 'Include visible tracks and restriction-site overlay settings', default: true },
            include_data_summary: { type: 'boolean', description: 'Include the loaded file list', default: true },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      jump_to_gene: {
        name: 'jump_to_gene',
        description: 'Jump directly to a gene location by name or locus tag',
        parameters: {
          type: 'object',
          properties: {
            geneName: { type: 'string', description: 'Gene name or locus tag to search for' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['geneName'],
        },
      },

      select_gene: {
        name: 'select_gene',
        description:
          'Select a specific gene by name or locus tag, highlighting it in the genome view and showing its details in the sidebar. This makes the gene the active selection for subsequent operations. Searches across all chromosomes by default.',
        parameters: {
          type: 'object',
          properties: {
            geneName: {
              type: 'string',
              description: 'Gene name or locus tag to select (e.g., "lacZ", "b0062", "dnaA")',
            },
            chromosome: {
              type: 'string',
              description: 'Chromosome name (optional, searches all chromosomes if not specified)',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['geneName'],
        },
      },

      select_sequence_region: {
        name: 'select_sequence_region',
        description:
          'Select a specific sequence region by genomic coordinates (start-end position), highlighting it in the genome view. This makes the region the active selection for subsequent operations like copy, extract, or analysis.',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome name (optional, defaults to current chromosome)' },
            start: { type: 'number', description: 'Start position of the region to select (1-based)' },
            end: { type: 'number', description: 'End position of the region to select (1-based, inclusive)' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['start', 'end'],
        },
      },

      highlight_region: {
        name: 'highlight_region',
        description:
          'Add a persistent visual highlight (a colored box) over a genomic region, spanning the ruler and tracks. Unlike select_sequence_region, this supports MULTIPLE and OVERLAPPING highlights that persist while panning/zooming. Each call adds one highlight.',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Chromosome name (optional, defaults to current chromosome)' },
            start: {
              type: 'number',
              description:
                'Start position of the region to highlight (1-based, inclusive). If end is omitted, this single position is highlighted.',
            },
            end: {
              type: 'number',
              description:
                'End position of the region to highlight (1-based, inclusive). If start is omitted, this single position is highlighted.',
            },
            label: { type: 'string', description: 'Optional short label shown on the highlight and in the list' },
            color: {
              type: 'string',
              description: 'Optional CSS hex color (e.g. "#f59e0b"); auto-assigned from a palette if omitted',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          anyOf: [{ required: ['start'] }, { required: ['end'] }],
        },
      },

      remove_highlight: {
        name: 'remove_highlight',
        description:
          'Remove a single positional highlight added by highlight_region. Identify it by id (from list_highlights) or by exact 1-based start and end coordinates.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'The id of the highlight to remove (from list_highlights)' },
            start: {
              type: 'number',
              description: 'Start position of the highlight to remove (1-based), used with end',
            },
            end: { type: 'number', description: 'End position of the highlight to remove (1-based), used with start' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      list_highlights: {
        name: 'list_highlights',
        description:
          'List all positional highlights for the active view, including each highlight id, chromosome, 1-based start/end, length, label, and color.',
        parameters: {
          type: 'object',
          properties: {
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      clear_highlights: {
        name: 'clear_highlights',
        description: 'Remove ALL positional highlights from the active view at once.',
        parameters: {
          type: 'object',
          properties: {
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      get_genome_info: {
        name: 'get_genome_info',
        description: 'Get comprehensive information about the loaded genome',
        parameters: {
          type: 'object',
          properties: {
            include_statistics: {
              type: 'boolean',
              description: 'Compute per-chromosome length and GC statistics',
              default: true,
            },
            include_annotations: { type: 'boolean', description: 'Count features by annotation type', default: true },
            include_chromosomes: { type: 'boolean', description: 'Include chromosome and contig names', default: true },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },

      find_gene_by_name: {
        name: 'find_gene_by_name',
        description:
          'Search for a SPECIFIC GENE by its name, locus tag or gene/CDS label (e.g., lacZ, b0062, dnaA). Use this when you know the gene identifier. For searching by functional annotation or feature type (e.g., "all kinase genes", "all tRNA"), use search_features instead.',
        parameters: {
          type: 'object',
          properties: {
            exact_match: { type: 'boolean', description: 'Require an exact gene name, locus tag or gene/CDS label.' },
            case_sensitive: { type: 'boolean', description: 'Match letter case.' },
            navigate_to_gene: {
              type: 'boolean',
              description:
                'Set true only for requested navigation. Omit for lookups and annotation review to preserve the viewport.',
            },
            include_annotations: {
              type: 'boolean',
              description: 'Include the feature qualifiers in the best match.',
              default: true,
            },
            name: {
              type: 'string',
              description:
                "Specific gene name, locus tag or gene/CDS label (e.g., 'lacZ', 'b0062', 'dnaA'). NOT for functional keywords like 'kinase' or 'transport' — use search_features for those.",
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['name'],
        },
      },

      find_gene: {
        name: 'find_gene',
        description: 'Legacy alias for find_gene_by_name. Search for a SPECIFIC GENE by its name or locus tag.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Specific gene name or locus tag' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['name'],
        },
      },

      toggle_track: {
        name: 'toggle_track',
        description: 'Show or hide a track or the restriction_sites overlay in the current genome tab.',
        parameters: {
          type: 'object',
          properties: {
            trackName: {
              type: 'string',
              description: 'Track name. Use restriction_sites for restriction enzyme markers and labels.',
            },
            track_name: {
              type: 'string',
              description: 'Alternate spelling of trackName.',
            },
            surface: {
              type: 'string',
              enum: ['plasmid_map', 'genes', 'sequence'],
              description: 'Optional surface for restriction_sites. Omit to control all applicable surfaces in the current view.',
            },
            visible: { type: 'boolean', description: 'Whether to show or hide the track or overlay' },
            action: {
              type: 'string',
              description: 'Action to perform (show, hide, toggle, or common synonyms like on/off)',
              enum: ['show', 'hide', 'toggle', 'on', 'off', 'enable', 'disable', 'display', 'visible', 'hidden'],
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          anyOf: [
            { required: ['trackName', 'visible'] },
            { required: ['track_name', 'visible'] },
            { required: ['trackName', 'action'] },
            { required: ['track_name', 'action'] },
            { required: ['trackName'] },
            { required: ['track_name'] },
          ],
        },
      },

      zoom_in: {
        name: 'zoom_in',
        description: 'Zoom in the current genome view by a specified factor to see more sequence detail.',
        parameters: {
          type: 'object',
          properties: {
            factor: {
              type: 'number',
              description: 'Zoom factor to apply (default 2x, range 1.1–10)',
              default: 2,
              minimum: 1.1,
              maximum: 10,
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: [],
        },
      },

      zoom_out: {
        name: 'zoom_out',
        description: 'Zoom out the current genome view by a specified factor to see broader genomic context.',
        parameters: {
          type: 'object',
          properties: {
            factor: {
              type: 'number',
              description: 'Zoom factor to apply (default 2x, range 1.1–10)',
              default: 2,
              minimum: 1.1,
              maximum: 10,
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: [],
        },
      },

      pan_left: {
        name: 'pan_left',
        description: 'Pan the genome view to the left (towards earlier positions).',
        parameters: {
          type: 'object',
          properties: {
            amount: {
              type: 'number',
              description: 'Number of base pairs to pan left (default: 10% of current view width)',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: [],
        },
      },

      pan_right: {
        name: 'pan_right',
        description: 'Pan the genome view to the right (towards later positions).',
        parameters: {
          type: 'object',
          properties: {
            amount: {
              type: 'number',
              description: 'Number of base pairs to pan right (default: 10% of current view width)',
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: [],
        },
      },

      save_view_state: {
        name: 'save_view_state',
        description:
          'Save the current genome browser view state (chromosome, position, visible tracks, track settings, active view) for later restoration.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Descriptive name for the saved view state' },
            description: { type: 'string', description: 'Optional longer description', default: '' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          required: ['name'],
        },
      },

      restore_view_state: {
        name: 'restore_view_state',
        description:
          'Restore a saved genome browser view state by ID or name, including position, visible tracks, track settings, and active view when available.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Unique ID of the saved view state to restore' },
            name: { type: 'string', description: 'Name of the saved view state to restore' },
            restoreTrackVisibility: {
              type: 'boolean',
              description: 'Whether to restore track visibility',
              default: true,
            },
            restoreTrackSettings: {
              type: 'boolean',
              description: 'Whether to restore per-track display settings',
              default: true,
            },
            restoreActiveView: {
              type: 'boolean',
              description: 'Whether to switch to the saved active view if it still exists',
              default: true,
            },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
          anyOf: [{ required: ['id'] }, { required: ['name'] }],
        },
      },

      bookmark_position: {
        name: 'bookmark_position',
        description: 'Bookmark the current or specified genomic position/region for quick navigation later.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Name for the bookmark' },
            chromosome: { type: 'string', description: 'Chromosome (defaults to current)' },
            start: { type: 'number', description: 'Start position (defaults to current)' },
            end: { type: 'number', description: 'End position (defaults to current)' },
            clientId: { type: 'string', description: 'Browser client ID' },
            notes: { type: 'string', description: 'Optional notes for the bookmark', default: '' },
          },
          required: ['name'],
        },
      },

      get_bookmarks: {
        name: 'get_bookmarks',
        description: 'Get all saved bookmarks and view states.',
        parameters: {
          type: 'object',
          properties: {
            chromosome: { type: 'string', description: 'Filter bookmarks by chromosome (optional)' },
            clientId: { type: 'string', description: 'Browser client ID' },
          },
        },
      },
    };
  }

  async executeClientTool(toolName, parameters, clientId) {
    return await this.server.executeToolOnClient(toolName, parameters, clientId);
  }
}

module.exports = NavigationTools;
