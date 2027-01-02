# Tool Entry Points

CodeXomics tools can be started from three places. Genome calls share a gateway and target executor. Each entry point enforces its own access rules.

| Entry point  | Caller                                  | Connection                                                      | Tool list                                                                                        | Guide                                                   |
| ------------ | --------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| ChatBox      | The model inside the app                | In-process                                                      | Selected per turn from the registry                                                              | [User Guide](../user-guides/USER_GUIDE.md#ai-assistant) |
| MCP server   | External AI clients (Claude, Cursor, …) | Authenticated HTTP on port 3002, started on demand              | `src/mcp-tools/` + `mcp_auto_expose` manifest tools, filtered by key scope, `surfaces`, and mode | [MCP Server Guide](../user-guides/MCP_SERVER_GUIDE.md)  |
| Command line | People, scripts, workflow managers      | Local socket, always on while the app runs (or MCP via `--url`) | Built-in tools whose YAML `surfaces` include `cli`                                               | [Command-Line Interface](../user-guides/CLI.md)         |

## One Executor

```mermaid
flowchart TB
  chat["ChatBox model loop"]
  mcp["MCP server<br/>src/mcp-server.js"]
  shell["codexomics in a terminal<br/>bin/codexomics.js"]
  console["Command Line window<br/>src/main/cli-console.js"]
  socket["CLI control socket<br/>src/main/cli-control-server.js"]
  gateway["ToolGateway<br/>src/main/tool-gateway.js"]
  internal["InternalMCPServer<br/>(renderer)"]
  exec["ChatManager.executeToolByName()"]

  shell --> socket
  console -->|runs the same CLI| socket
  socket --> gateway
  mcp --> gateway
  gateway -->|mcp-tool-call / mcp-tool-response| internal
  internal --> exec
  chat -->|workspace-local| local["ChatBox services"]
  chat -->|pinned genome| gateway
```

`WorkspaceChatHost` hosts user conversations. Workspace-local tools can work without a genome. For genome operations, each live tab has an isolated `GenomeToolExecutor`. The diagram follows delegated MCP calls. Server-side handlers can answer directly.

Workspace Chat checks the pinned target set before sending a batch. If a required window is missing or out of scope, the other calls are withheld. An authorized load within the turn can update its load ID through `ipc-workspace-chat.js`. A reload outside that turn invalidates the old binding.

## ToolGateway

`src/main/tool-gateway.js` is the only main-process path into a genome window:

- **Target resolution** (`resolveWindowTarget()`): an explicit `windowId` must exist; otherwise the focused window, else the only live window, else the caller's active window. Several windows with none focused is an error for genome tools rather than a guess.
- **Round trip**: it sends `mcp-tool-call` to the window's renderer and matches the `mcp-tool-response`, ignoring replies from other windows.
- **Deadlines and cancellation**: a timeout or an aborted signal sends `mcp-tool-cancel`, which the renderer turns into an `AbortSignal` for the running tool.
- **Agent progress**: `mcp-agent-progress` goes to the caller that asked for it (the CLI streams it) or to `onUnroutedProgress`, which the MCP server sets to forward progress as MCP logging notifications.

The MCP server keeps its own per-session window pins and active window, then dispatches through the gateway. A standalone MCP server (`npm run mcp-server`) has no gateway and no genome windows.

## Command Line

`src/main/cli-control-server.js` starts with the app, independent of the MCP server:

- It listens on `~/.codexomics/cli.sock` (a named pipe on Windows; `CODEXOMICS_CLI_DIR` moves it) as newline-delimited JSON-RPC 2.0.
- Access: the directory is 0700, the socket and the per-launch token file 0600, and the first request must present the token.
- Catalog: built-in registry tools whose `surfaces` include `cli` (see the generated `tools_registry/generated/tool-surfaces.json` for counts and exact names by entry point).
- Each call carries `executionContext.source = 'cli'` and `mutating` from `isReadOnlyToolName()` (`src/shared/tool-side-effects.js`). `InternalMCPServer.assertNotBusyForCli()` refuses mutating CLI calls while a ChatBox turn runs in that window (`BUSY`, exit 7).

The client (`src/cli/codexomics-cli.js`) uses this socket by default and the MCP server with `--url`. Its `--json` envelope, error codes and exit statuses are a public contract.

The Command Line window (`src/main/cli-console.js`, `src/cli-console.*`) runs the same client `main()` in the main process. It adds completion, history, copy and paste, and a per-command exit badge, and keeps the window to one program: only `CODEXOMICS_CLI_DIR` is passed to the CLI, user file reads are blocked, and `--url` / `--key-file` are refused so a typed address never receives the app's MCP key. While it has focus it installs its own Edit menu, because the main menu binds <kbd>⌘/Ctrl</kbd>+<kbd>C</kbd>, <kbd>V</kbd> and <kbd>A</kbd> to genome actions.

## Tool Surfaces

A tool YAML may list `surfaces` (`chatbox`, `mcp`, `cli`). Without the key, a tool is offered wherever it can run; a list with no recognised name keeps the tool in-app only. Benchmark controls, the task checklist, `list_skills`, `get_skill` and `list_available_tools` are `chatbox` only. Both the CLI and MCP (`ToolsIntegrator.combineAllTools()`) enforce `surfaces` from the manifest; standard `ToolGateway`-delegated tools can also opt into MCP exposure via `mcp_auto_expose: true` in their YAML.

## Policies That Stay With One Entry Point

- The duplicate-call policy in `LLMContextService.shouldAllowToolExecution()` guards the model loop only. A typed command is deliberate and is not filtered.
- MCP key scopes and modes apply to MCP only. The CLI runs as the local user.
- Tool selection per turn and mid-turn expansion are ChatBox concerns.
