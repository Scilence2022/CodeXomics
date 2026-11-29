# Command-Line Interface

`codexomics` drives a running CodeXomics instance from a shell, a script, a workflow manager, or a coding agent. Each command prints readable text by default. With `--json`, it prints one JSON envelope with stable error codes and exit statuses.

The CLI connects to the app's [MCP server](MCP_SERVER_GUIDE.md) and does not define any tools of its own. Tool names, parameter schemas, key scopes, and execution policy all come from the server. A tool call from the CLI takes the same path as the same call from an MCP client.

## Setup

Start CodeXomics with its MCP listener and a key:

```bash
export CODEXOMICS_MCP_MASTER_KEY='replace-with-at-least-16-random-characters'
npm run start-with-mcp
```

In the shell where you run the CLI, provide the key through the environment or a file. The CLI has no option for passing the key itself, so the key does not appear in shell history or process listings.

```bash
export CODEXOMICS_MCP_KEY='replace-with-at-least-16-random-characters'
```

To use the CLI from a repository checkout, run `npm link` once to put `codexomics` on your `PATH`, or call `node bin/codexomics.js` directly.

```bash
codexomics status
```

## Commands

| Command                                                | Purpose                                                                                                          |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `codexomics status`                                    | Server health, MCP mode, app and CLI versions, whether a genome window is connected, whether the key is accepted |
| `codexomics tools list [--full]`                       | Tools this key may call; `--full` adds input schemas                                                             |
| `codexomics tools describe <tool>`                     | One tool's description and parameters                                                                            |
| `codexomics call <tool> [--args <json>] [--param k=v]` | Execute a tool                                                                                                   |
| `codexomics chat <prompt...> [--multi-agent]`          | Send a natural-language request to the in-app agent (`codexomics_chat`)                                          |

Options that apply to every command:

| Option              | Meaning                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `--json`            | Print one JSON envelope on stdout                                                      |
| `--pretty`          | Indent the JSON                                                                        |
| `--url <url>`       | Server URL; also `CODEXOMICS_MCP_URL`. Default `http://127.0.0.1:3002`                 |
| `--key-file <path>` | Read the key from a file instead of `CODEXOMICS_MCP_KEY` / `CODEXOMICS_MCP_MASTER_KEY` |
| `--timeout <s>`     | Overall deadline in seconds (default 150)                                              |
| `--window <id>`     | Target a genome window from `list_genome_windows`; sets the tool's `windowId` argument |

### Passing tool arguments

`--args` accepts a JSON object, `@path/to/args.json`, or `-` to read JSON from stdin. Each `--param key=value` is converted to the type the tool's schema declares: integers, numbers, booleans, JSON objects, and arrays (either JSON or comma-separated). `--param` values override `--args`.

Before calling the tool, the CLI checks the tool name and parameter names against the server's schemas. A typo is reported with the closest match and the tool does not run.

```bash
codexomics call compute_gc --param sequence=ATGCGCGCAT
codexomics call navigate_to_position --param chromosome=chr1 --param start=10000 --param end=12000
echo '{"dna":"ATGAAATAG","genetic_code":11}' | codexomics call translate_dna --args - --json
codexomics chat "Find lacZ and design primers for its CDS" --json
```

## JSON Output

With `--json`, stdout carries exactly one envelope, on success or failure. Warnings and diagnostics are inside `meta` and never printed as separate lines.

```json
{
  "ok": true,
  "command": "call",
  "tool": "compute_gc",
  "data": { "gcContent": "60.00" },
  "error": null,
  "meta": { "cliVersion": "0.723.0", "server": "http://127.0.0.1:3002", "durationMs": 48 }
}
```

`data` is the tool's result. When the server returns JSON text, the CLI parses it. When a result has several content items, such as a screenshot, `data` is `{ "content": [...] }` and every item is kept.

On failure, `ok` is `false`, `data` is `null`, and `error` carries `code`, `message`, and, where available, `hint` and `details`:

```json
{
  "ok": false,
  "command": "call",
  "tool": "compute_gcc",
  "data": null,
  "error": {
    "code": "TOOL_NOT_FOUND",
    "message": "Tool \"compute_gcc\" is not available to this credential",
    "hint": "Did you mean \"compute_gc\"?"
  },
  "meta": { "cliVersion": "0.723.0", "server": "http://127.0.0.1:3002", "durationMs": 41 }
}
```

### Error codes and exit statuses

| Exit | `error.code`                               | Meaning                                                                         |
| ---- | ------------------------------------------ | ------------------------------------------------------------------------------- |
| 0    | —                                          | Success                                                                         |
| 1    | `TOOL_ERROR`                               | The tool ran and reported a failure                                             |
| 2    | `USAGE_ERROR`, `TOOL_NOT_FOUND`            | Bad command line, unknown or missing parameter, or a tool this key cannot see   |
| 3    | `SERVER_UNREACHABLE`, `CLIENT_UNAVAILABLE` | No server at the URL, or the tool needs a genome window the server cannot reach |
| 4    | `AUTH_FAILED`, `PERMISSION_DENIED`         | Key rejected, or the key's scopes or the server mode do not allow the tool      |
| 5    | `TIMEOUT`                                  | The deadline passed; the CLI asks the server to cancel the request              |
| 6    | `PROTOCOL_ERROR`                           | Unexpected response from the server                                             |
| 130  | `INTERRUPTED`                              | Ctrl-C; the CLI asks the server to cancel the request                           |

## Which Tools Work Where

Most tools need a genome window, for example navigation, tracks, gene lookups, and annotation edits. Those tools work only when the MCP server runs inside the app (`npm run start-with-mcp` or the app's MCP menu). The standalone `npm run mcp-server` can run only the server-side tools, such as `compute_gc`, `translate_dna`, `codon_usage_analysis` on a raw sequence, and the UniProt, InterPro, and AlphaFold lookups. Any other tool returns `CLIENT_UNAVAILABLE`.

`codexomics status` reports whether a genome window is connected. `chat` needs the in-app agent, so it also needs the app; start the server in agent mode (`CODEXOMICS_MCP_MODE=agent`) if you want the agent to choose the tools. If the app and CLI versions differ, `status` prints a warning, because tool schemas can change between releases.
