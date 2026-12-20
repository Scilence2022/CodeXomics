# Command-Line Interface

`codexomics` drives a running CodeXomics instance from a shell, a script, a workflow manager, or a coding agent. Each command prints readable text by default. With `--json`, it prints one JSON envelope with stable error codes and exit statuses.

The CLI is one of three ways to reach CodeXomics tools:

| Entry point | Who uses it                             | How it connects                                    |
| ----------- | --------------------------------------- | -------------------------------------------------- |
| ChatBox     | The language model inside the app       | In-process                                         |
| MCP server  | External AI clients (Claude, Cursor, …) | Authenticated HTTP, started on demand              |
| CLI         | People, scripts, workflow managers      | A local socket, available whenever the app is open |

All three run tools through the same executor, so a tool call from the CLI does exactly what the same call from ChatBox does. The CLI does not need the MCP server or an MCP key.

## Command Line Window

The quickest way in is from CodeXomics itself: click **CLI** (the `>_` button at the right end of the genome toolbar), choose **Tools → Command Line…**, or press <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> (<kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>⇧</kbd>+<kbd>C</kbd> on macOS).

The window runs the same `codexomics` program against this app, so every command below works there unchanged; you type it without the `codexomics` prefix. It adds:

- **Completion**: Tab completes commands, tool names, `--param` names (required first), parameter values (chromosomes of the open genome, enum values, `true`/`false`), flags, and window ids. A grey inline suggestion from history or the first completion is accepted with <kbd>→</kbd> or <kbd>End</kbd>. Under the input, `call <tool>` shows its parameters, required ones marked `*`, given ones in green.
- **Copy and paste**: selecting output copies it (switch **Copy on select** off in the header), and the toast confirms it. Right-click offers Copy, Paste, Copy command, Copy output, Edit command, Run again, Select all and Clear; middle-click pastes. While the window has focus its own Edit menu handles <kbd>⌘/Ctrl</kbd>+<kbd>C</kbd>, <kbd>V</kbd>, <kbd>X</kbd>, <kbd>A</kbd>, plus Copy Last Command (<kbd>⇧</kbd>), Copy Last Output (<kbd>⌥</kbd>) and Clear (<kbd>K</kbd>). Pasting into an empty line removes `$ ` prompts and the `codexomics` name and joins `\` continuations; several pasted commands are offered one at a time. Pasted into a command being typed, a wrapped sequence becomes one argument.
- **History** with <kbd>↑</kbd> and <kbd>↓</kbd>, kept between sessions.
- **Coloured JSON** for `--json` output, and an exit badge with the code and duration for each command.
- **Copy command** to get the exact shell command for a terminal or script, and **Copy output**.
- **Stop** (or <kbd>Ctrl</kbd>+<kbd>C</kbd>) to cancel a running command; the app stops the work. <kbd>Ctrl</kbd>+<kbd>L</kbd> clears the window.

The window only drives this app. It does not run other programs, cannot read files (`--args @file`; paste the JSON instead), and refuses `--url` and `--key-file`, which belong in a terminal.

## Setup

To use the CLI from a terminal, open CodeXomics. That is all the app needs.

From a repository checkout, run `npm link` once to put `codexomics` on your `PATH`, or call `node bin/codexomics.js` directly.

```bash
codexomics status
```

```text
Connected     local app (/Users/you/.codexomics/cli.sock)
App version   0.800.0
CLI version   0.800.0
Windows       1 open, focused: ECOLI.gbk
Tools         162
MCP server    stopped
```

### How the CLI finds the app

While it runs, CodeXomics listens on a socket in `~/.codexomics` and writes a new random token to `~/.codexomics/cli-token` each time it starts. The directory is readable only by you (mode 0700), the token and socket by you alone (0600), and the CLI must present the token before anything else. Other user accounts cannot drive your app. On Windows the app uses a named pipe and the same token file.

| Variable                     | Effect                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `CODEXOMICS_CLI_DIR`         | Use another directory for the socket and token; set it for both the app and the CLI |
| `CODEXOMICS_CLI_CONTROL=off` | Start the app without command-line control                                          |

If two copies of CodeXomics run at once, the first one keeps command-line control; give the second its own `CODEXOMICS_CLI_DIR`.

## Commands

| Command                                                | Purpose                                                                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| `codexomics status`                                    | App and CLI versions, open genome tabs, tool count, MCP server state |
| `codexomics views --tab <id>` | List views, positions and the active view in one genome tab |
| `codexomics tabs`                                   | Open genome tabs with their `windowId`s                              |
| `codexomics tools list [--full]`                       | Tools the CLI can call; `--full` adds input schemas                     |
| `codexomics tools describe <tool>`                     | One tool's description and parameters                                   |
| `codexomics call <tool> [--args <json>] [--param k=v]` | Execute a tool                                                          |
| `codexomics chat <prompt...> [--multi-agent]`          | Ask the in-app agent; progress lines go to stderr                       |

Options that apply to every command:

| Option              | Meaning                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `--json`            | Print one JSON envelope on stdout                                                                     |
| `--pretty`          | Indent the JSON                                                                                       |
| `--view <id>` | Select a view for switch_to_view or close_view, or activate it before get_current_state, navigate_to_position or open_new_view |
| `--tab <id>`     | Run in this genome tab (from `codexomics tabs`) instead of the focused one                      |
| `--timeout <s>`     | Overall deadline in seconds (default 150; `chat` 330). The app is told to stop when it passes         |
| `--url <url>`       | Use an MCP server instead of the local app (also `CODEXOMICS_CLI_URL`); see [Remote use](#remote-use) |
| `--key-file <path>` | MCP key for `--url`, instead of `CODEXOMICS_MCP_KEY` / `CODEXOMICS_MCP_MASTER_KEY`                    |

### Passing tool arguments

`--args` accepts a JSON object, `@path/to/args.json`, or `-` to read JSON from stdin. Each `--param key=value` is converted to the type the tool's schema declares: integers, numbers, booleans, JSON objects, and arrays (either JSON or comma-separated). `--param` values override `--args`.

Before calling the tool, the CLI checks the tool name and parameter names against the app's schemas. A typo is reported with the closest match and the tool does not run.

```bash
codexomics call compute_gc --param sequence=ATGCGCGCAT
codexomics call navigate_to_position --param chromosome=COLI-K12 --param start=360000 --param end=368000
echo '{"dna":"ATGAAATAG","genetic_code":11}' | codexomics call translate_dna --args - --json
codexomics chat "Find lacZ and design primers for its CDS" --json
```

### Project Manager

ChatBox, the CLI and authorized MCP tools-mode clients share the same Project Manager window, active project, selection and clipboard. You can ask ChatBox to list the selected files or organize a project without loading a genome.

Use `describe_actions` to discover operations without opening the window. Set `operation` to get field descriptions for a particular action. Follow `nextOffset` with `offset` for additional pages.

```bash
codexomics call manage_project --args '{"action":"describe_actions","operation":"add_files"}' --json
codexomics call manage_project --args '{"action":"list_projects"}' --json
codexomics call manage_project --args '{"action":"state"}' --json
codexomics call manage_project --args '{"action":"list_files","scope":"visible"}' --json
```

Use `select_project` with an ID from `list_projects`. Pass that `projectId` on subsequent edits to guard against changes to the active project. `list_files` defaults to the entire project. Use `scope: "visible"` for the filtered folder or `scope: "selected"` for the selection across folders. `find_files` also changes the selection.

- For `add_files`, provide absolute `filePaths` and choose `handling` of `reference` or `copy`. On partial success inspect `added`, `saved` and each entry in `failures` before retrying.
- `preview_file` displays up to 4 KiB locally. With `includeText: true`, the app asks before returning UTF-8 text to the caller. Binary files return metadata only.
- Moves and renames change project records. `remove_files` keeps the files on disk. `delete_file` can permanently delete a file after confirmation. Backups contain file references, so keep the data files separately.

### Which tools the CLI offers

The CLI offers every built-in tool except the ones that only make sense for the in-app model: the benchmark controls, the task checklist, and the skill and tool-discovery helpers. A tool's YAML definition decides this with its optional `surfaces` list; a tool without one is available everywhere.

### When ChatBox is busy

A command typed in a shell must not change a genome while a ChatBox turn is working on it. While ChatBox is processing a turn in a window, the CLI can still run read-only tools there (names starting `get_`, `list_`, `search_`, `find_`, `compute_`, `calculate_`, `translate_`, …), but a tool that may change the view or the data returns `BUSY` with exit code 7. Retry when the turn finishes.

## JSON Output

With `--json`, stdout carries exactly one envelope, on success or failure. Warnings are inside `meta` and never printed as separate lines; `chat` progress is not printed in JSON mode.

```json
{
  "ok": true,
  "command": "call",
  "tool": "navigate_to_position",
  "data": {
    "success": true,
    "result": { "chromosome": "COLI-K12", "start": 360000, "end": 368000 },
    "_meta": { "windowId": "win_1_1795921758151", "genomeName": "ECOLI.gbk" }
  },
  "error": null,
  "meta": {
    "cliVersion": "0.800.0",
    "transport": "local",
    "endpoint": "/Users/you/.codexomics/cli.sock",
    "durationMs": 62
  }
}
```

`data` is the tool's result; `data._meta` names the window that answered. Over `--url`, when a result has several content items, such as a screenshot, `data` is `{ "content": [...] }` and every item is kept.

On failure, `ok` is `false`, `data` is `null`, and `error` carries `code`, `message`, and, where available, `hint` and `details`:

```json
{
  "ok": false,
  "command": "call",
  "tool": "compute_gcc",
  "data": null,
  "error": {
    "code": "TOOL_NOT_FOUND",
    "message": "Tool \"compute_gcc\" is not available to the command line",
    "hint": "Did you mean \"compute_gc\"?"
  },
  "meta": {
    "cliVersion": "0.800.0",
    "transport": "local",
    "endpoint": "/Users/you/.codexomics/cli.sock",
    "durationMs": 15
  }
}
```

### Error codes and exit statuses

| Exit | `error.code`                               | Meaning                                                                         |
| ---- | ------------------------------------------ | ------------------------------------------------------------------------------- |
| 0    | —                                          | Success                                                                         |
| 1    | `TOOL_ERROR`                               | The tool ran and reported a failure                                             |
| 2    | `USAGE_ERROR`, `TOOL_NOT_FOUND`            | Bad command line, unknown or missing parameter, unknown window, or unknown tool |
| 3    | `SERVER_UNREACHABLE`, `CLIENT_UNAVAILABLE` | CodeXomics is not running, or no genome window is open                          |
| 4    | `AUTH_FAILED`, `PERMISSION_DENIED`         | Token or MCP key rejected, or an MCP key's scopes or mode do not allow the tool |
| 5    | `TIMEOUT`                                  | The deadline passed; the app stops the work                                     |
| 6    | `PROTOCOL_ERROR`                           | Unexpected response                                                             |
| 7    | `BUSY`                                     | ChatBox is changing this genome; retry when its turn finishes                   |
| 130  | `INTERRUPTED`                              | Ctrl-C; the app stops the work                                                  |

## Remote use

`--url` (or `CODEXOMICS_CLI_URL`) sends the same commands to a CodeXomics [MCP server](MCP_SERVER_GUIDE.md) instead, for example one on another machine. That path follows MCP rules: it needs an MCP key, offers the MCP tool list, is limited by the key's scopes and the server's mode, and uses the server's 30-second (tools mode) or 120-second (agent mode) limits. `chat` over MCP returns only the final answer.

```bash
export CODEXOMICS_MCP_KEY='the-key-the-server-was-started-with'
codexomics --url http://127.0.0.1:3002 status
```

The MCP key is never accepted as a command-line flag, so it does not appear in shell history or process listings.
