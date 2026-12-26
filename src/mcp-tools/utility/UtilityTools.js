/**
 * UtilityTools Module
 * Provides utility tools for file operations including downloading and viewing files
 */

const analysisWindowDescriptions = {
  toggle_gel_electrophoresis:
    'Open, close, toggle, or list Gel Electrophoresis windows in the target genome window. Use gelWindowId to address one gel. With no handle, visibility actions target the latest created gel or the empty viewer if none exists. Closing retains the simulation and its handle. List returns open and closed gels.',
  toggle_dna_marker_browser: 'Open, close, or toggle the DNA Marker / Ladder Browser.',
  toggle_restriction_enzyme_browser: 'Open, close, or toggle the Restriction Enzyme Browser.',
  toggle_circular_genome_plotter:
    'Open, close, or toggle the Circular Genome Plotter (Circos-style ring plot) for the target genome window.',
};

// Reuse the shipped YAML snapshot so nested plot settings match ChatBox and CLI.
const { toolsByName } = require('../../../tools_registry/generated/tool-registry-manifest.json');
const plotSettingsTools = ['get_circular_genome_settings', 'set_circular_genome_settings'];
const manifestUtilityTools = [
  ...plotSettingsTools,
  'list_ui_actions',
  'run_ui_action',
  'set_panel_layout',
  'get_viewer_layout',
  'set_viewer_layout',
];

class UtilityTools {
  constructor(server) {
    this.server = server;
    this.tools = this.defineTools();
  }

  defineTools() {
    const tools = {
      manage_project: require('../../shared/project-tool').projectTool,
      ...Object.fromEntries(
        Object.entries(analysisWindowDescriptions).map(([name, description]) => [
          name,
          {
            name,
            description,
            parameters: {
              type: 'object',
              properties: {
                action: {
                  type: 'string',
                  description: "Use 'open' or 'close' to set visibility, or 'toggle' to switch the current state.",
                  enum: ['open', 'close', 'toggle'],
                },
              },
              required: ['action'],
            },
          },
        ])
      ),
      download_internet_file: {
        name: 'download_internet_file',
        description:
          'Download a file from the internet (URL) to a local path. Useful for downloading data files, reports, or any web-accessible resources.',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'The URL of the file to download (e.g., https://example.com/file.txt)',
            },
            destinationPath: {
              type: 'string',
              description:
                'The local directory path where the file should be saved. Omit to use the current working directory with a system Downloads fallback. Explicit folders must be approved absolute paths.',
            },
            filename: {
              type: 'string',
              description:
                'Custom filename. Use a .pdf extension for papers to validate the PDF before saving (64 MiB limit). If not provided, the filename is extracted from the URL.',
            },
          },
          required: ['url'],
        },
      },

      view_markdown_file: {
        name: 'view_markdown_file',
        description:
          'Open and view a markdown (.md) file or experimental report in a new workspace Markdown reader tab (with syntax highlighting, tables, embedded SVG/PNG figures, Print/PDF, and HTML export). Falls back to a standalone window when no workspace host is active or when openInWindow=true.',
        parameters: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'Absolute path to the markdown file to view',
            },
            title: {
              type: 'string',
              description: 'Custom title for the viewer tab or window. If not provided, uses the filename.',
            },
            openInWindow: {
              type: 'boolean',
              description: 'Optional. Set true to open in a detached standalone window instead of a new workspace tab.',
            },
          },
          required: ['filePath'],
        },
      },

      toggle_settings_modal: {
        name: 'toggle_settings_modal',
        description:
          "Open or close application settings modals/panels. Use this when users ask to open, close, show, hide, or toggle any settings interface such as LLM configuration, ChatBox settings, General settings, Track settings, MCP server settings, Multi-Agent settings, etc. Supported modal_name values: 'llm_config', 'chatbox_settings', 'general_settings', 'track_settings', 'mcp_settings', 'multi_agent_settings', 'view_settings', 'search_settings', 'gene_detail_settings', 'external_tools', 'plugin_management', 'action_list', 'literature_settings'.",
        parameters: {
          type: 'object',
          properties: {
            modal_name: {
              type: 'string',
              description:
                "The settings modal to toggle. Supported values: 'llm_config', 'chatbox_settings', 'general_settings', 'track_settings', 'mcp_settings', 'multi_agent_settings', 'view_settings', 'search_settings', 'gene_detail_settings', 'external_tools', 'plugin_management', 'action_list', 'literature_settings'",
              enum: [
                'llm_config',
                'chatbox_settings',
                'general_settings',
                'track_settings',
                'mcp_settings',
                'multi_agent_settings',
                'view_settings',
                'search_settings',
                'gene_detail_settings',
                'external_tools',
                'plugin_management',
                'action_list',
                'literature_settings',
              ],
            },
            action: {
              type: 'string',
              description:
                "Action to perform: 'open' to show the modal, 'close' to hide it, 'toggle' to switch its current state (default).",
              enum: ['open', 'close', 'toggle'],
              default: 'toggle',
            },
          },
          required: ['modal_name'],
        },
      },

      toggle_chatbox: {
        name: 'toggle_chatbox',
        description:
          'Show, hide, or toggle the main ChatBox panel. This controls the ChatBox itself, not its settings modal.',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              description: "Use 'show', 'hide', or 'toggle' (default).",
              enum: ['show', 'hide', 'toggle'],
              default: 'toggle',
            },
          },
          required: [],
        },
      },

      set_chatbox_layout: {
        name: 'set_chatbox_layout',
        description:
          'Switch the ChatBox between docked and floating/popped-out mode, or toggle between them. Use set_panel_layout to dock the ChatBox on a specific side (left or right).',
        parameters: {
          type: 'object',
          properties: {
            mode: {
              type: 'string',
              description: "Use 'docked', 'floating', or 'toggle' (default).",
              enum: ['docked', 'floating', 'toggle'],
              default: 'toggle',
            },
          },
          required: [],
        },
      },

      set_chatbox_minimized: {
        name: 'set_chatbox_minimized',
        description: 'Minimize, restore, or toggle the minimized state of the ChatBox window.',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              description: "Use 'minimize', 'restore', or 'toggle' (default).",
              enum: ['minimize', 'restore', 'toggle'],
              default: 'toggle',
            },
          },
          required: [],
        },
      },

      toggle_sidebar: {
        name: 'toggle_sidebar',
        description: 'Expand, collapse, or toggle the main genome browser Sidebar.',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              description: "Use 'expand', 'collapse', or 'toggle' (default).",
              enum: ['expand', 'collapse', 'toggle'],
              default: 'toggle',
            },
          },
          required: [],
        },
      },

      toggle_sidebar_panel: {
        name: 'toggle_sidebar_panel',
        description: 'Show, hide, or toggle an individual panel in the genome browser Sidebar. Show also reveals the panel and expands the Sidebar without a separate toggle_sidebar call.',
        parameters: {
          type: 'object',
          properties: {
            panel_name: {
              type: 'string',
              description: 'The Sidebar panel to control.',
              enum: [
                'gene_details',
                'primer_details',
                'read_details',
                'variant_details',
                'search_results',
                'operons',
                'tracks',
                'features',
                'file_info',
                'statistics',
              ],
            },
            action: {
              type: 'string',
              description: "Use 'show', 'hide', or 'toggle' (default).",
              enum: ['show', 'hide', 'toggle'],
              default: 'toggle',
            },
          },
          required: ['panel_name'],
        },
      },

      toggle_top_banner: {
        name: 'toggle_top_banner',
        description: 'Expand, collapse, or toggle the top banner area.',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              description: "Use 'expand', 'collapse', or 'toggle' (default).",
              enum: ['expand', 'collapse', 'toggle'],
              default: 'toggle',
            },
          },
          required: [],
        },
      },
    };
    for (const name of manifestUtilityTools) {
      const { description, parameters } = toolsByName[name];
      tools[name] = { name, description, parameters: structuredClone(parameters) };
    }
    const gelProperties = tools.toggle_gel_electrophoresis.parameters.properties;
    gelProperties.action.enum.push('list');
    gelProperties.action.description += " Use 'list' to discover gel windows and handles.";
    gelProperties.gelWindowId = {
      type: 'string',
      description: 'Handle returned by simulate_gel_electrophoresis or the list action.',
    };
    gelProperties.offset = {
      type: 'integer',
      minimum: 0,
      description: 'For list only. Use nextOffset from the prior page to see older gels.',
    };
    return tools;
  }

  getTools() {
    return this.tools;
  }

  async executeClientTool(toolName, parameters, clientId) {
    console.log(`🔧 [UtilityTools] Executing client tool: ${toolName}`, parameters);

    try {
      // Send request to client and wait for response
      const clientToolName =
        toolName === 'manage_project' ||
        Object.hasOwn(analysisWindowDescriptions, toolName) ||
        manifestUtilityTools.includes(toolName)
          ? toolName
          : `utility_${toolName}`;
      const response = await this.server.executeToolOnClient(clientToolName, parameters, clientId);

      console.log(`✅ [UtilityTools] Tool ${toolName} executed successfully`);
      return response;
    } catch (error) {
      console.error(`❌ [UtilityTools] Tool ${toolName} failed:`, error);
      throw error;
    }
  }

  // Tool execution methods
  async download_internet_file(params, clientId) {
    return await this.executeClientTool('download_internet_file', params, clientId);
  }

  async view_markdown_file(params, clientId) {
    return await this.executeClientTool('view_markdown_file', params, clientId);
  }

  async toggle_settings_modal(params, clientId) {
    return await this.executeClientTool('toggle_settings_modal', params, clientId);
  }

  async toggle_chatbox(params, clientId) {
    return await this.executeClientTool('toggle_chatbox', params, clientId);
  }

  async set_chatbox_layout(params, clientId) {
    return await this.executeClientTool('set_chatbox_layout', params, clientId);
  }

  async set_chatbox_minimized(params, clientId) {
    return await this.executeClientTool('set_chatbox_minimized', params, clientId);
  }

  async toggle_sidebar(params, clientId) {
    return await this.executeClientTool('toggle_sidebar', params, clientId);
  }

  async toggle_sidebar_panel(params, clientId) {
    return await this.executeClientTool('toggle_sidebar_panel', params, clientId);
  }

  async toggle_top_banner(params, clientId) {
    return await this.executeClientTool('toggle_top_banner', params, clientId);
  }
}

module.exports = UtilityTools;
