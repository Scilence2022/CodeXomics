# CodeXomics v0.800.0 Release Notes

- **Release date:** December 20, 2026
- **Application version:** `0.800.0`
- **In-app display:** `v0.800`
- **Plugin API:** `2.0.0`

## Summary

This release introduces the `codexomics` Command-Line Interface and built-in Command Line window, a unified Settings window with backup export/import, token-by-token streaming and thinking-level controls across all LLM providers, Agent Skills, configurable tool approvals, a redesigned sidebar and ruler experience with Midnight as the default theme, 20 NCBI genetic code translation tables, and an upgrade to Electron `43.8.7`.

Current source builds use Electron `43.8.7` and require Node.js 22.12+ and npm 10+. The standalone test matrix covers Node.js 20 and 22.

For the full list of changes, see the [Changelog](https://github.com/Scilence2022/CodeXomics/blob/main/CHANGELOG.md#08000---2026-12-20).

## Command-Line Interface & ToolGateway

- Adds the `codexomics` CLI (`status`, `windows`, `tools list`, `tools describe`, `call`, `chat`) communicating over a per-user local Unix socket with `--json` output, schema validation, and `--url` MCP fallback.
- Adds the in-app **Command Line** window (**Tools → Command Line…** or `Ctrl+Alt+Shift+C`) with Tab completion, inline suggestions, parameter checklists, history, colored JSON, and stop controls.
- Introduces `surfaces` (`chatbox`, `mcp`, `cli`) in tool YAML definitions and routes all external genome-window tool invocations through `ToolGateway`.

## AI Assistant, Streaming & Agent Skills

- **Token-by-token streaming** in ChatBox across OpenAI, Anthropic, Google Gemini, DeepSeek, SiliconFlow, OpenRouter, MiniMax, and local OpenAI-compatible runtimes.
- **Thinking level control** (`default`, `off`, `low`, `medium`, `high`) with provider-specific reasoning parameters and cross-round reasoning state replay in tool loops.
- **Inline composer controls**: model picker, temperature picker, and permission selector with configurable tool approvals and model intent classification.
- **Live provider model refresh**: automatically fetches provider model catalogs in Configure LLMs.
- **Agent Skills**: progressive-disclosure multi-step workflows (`list_skills`, `get_skill`), supporting Anthropic bundle and CodeXomics native formats, with a dedicated Skills tab in Agent Settings.
- **Deep Gene Research**: persistent progress dock, automatic ChangeSet materialization, archive-bound citation verification, and resume-on-restart tracking.

## UI, Settings & Genomics

- **Unified Settings window** (`Cmd/Ctrl+,`) with sidebar navigation, English/Chinese search, and credential-safe Export/Import backup.
- **Redesigned workspace UI**: Midnight default theme, icon-rail grouped left sidebar (Display, Inspect, Explore, Info), unified ruler display modes (Full, Compact, Minimal), toolbar paging controls, AI-controlled panel docking, and six Plasmid View feature track layout modes.
- **Genetic codes & bioinformatics**: 20 NCBI translation tables (`GeneticCodes.js`) wired through `translate_dna`, codon usage analysis, ORF finding, CDS annotation, and protein FASTA export, plus repeat-region oval track rendering and bounded regional BAM/SAM reads.

## Runtime, Performance & Quality

- Upgrades the desktop runtime to Electron `43.8.7` (requiring Node.js 22.12+ for installs and packaging).
- Vendors Font Awesome locally across all application windows, gates verbose renderer console output behind a debug flag, coalesces wheel-zoom renders per animation frame, and updates the in-app benchmark harness to `production-parity` by default.

## Installation And Compatibility

Save work in all windows before installing. Users on `0.723.0` receive this release as a standard SemVer upgrade (`0.800.0 > 0.723.0`). See [the user guide](../user-guides/USER_GUIDE.md) and the canonical [release procedure](https://github.com/Scilence2022/CodeXomics/blob/main/RELEASING.md).
