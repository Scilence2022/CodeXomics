# Plugin System Architecture

The original 2024 investigation identified two concepts that remain important: application-owned implementations registered at runtime, and external packages discovered through a marketplace. These are not interchangeable. Later security hardening intentionally blocked loading downloaded JavaScript; the previous description of a sandboxed, file-based execution layer is historical, not a shipped capability.

## Lifecycle and recovery

The main process keeps a revisioned installation registry in `plugin-installations.json`. On first use it copies the legacy marketplace records and leaves the old settings intact. Writers compare the previous package digest and preferences. A committed revision prompts other windows to reread the snapshot and recheck changed packages on disk. Focus also triggers a refresh. Disk package replacement and registry persistence are separate steps. A failed verification leaves the package unavailable.

Each renderer shares its local extension registries through ExtensionService. Application-owned handlers activate on demand. Execution slots are bounded, and handlers must cooperate with cancellation. The host reads verified data-only track presets through a restricted schema. The renderer keys transient choices by view and package digest. Neither the resolver nor a verified receipt authorizes downloaded JavaScript.

The marketplace retains exact releases and requires administrative review of new content. Clients filter by compatible application and API versions, retain source identity and can pin a release. The ChatBox queries `list_plugins` and `get_plugin_info` report local state. They do not install packages or expose package code.

## Layers and trust boundaries

| Layer                                | Responsibility                                                                                              | Boundary                                                                     |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Marketplace server/catalog           | Discovery, metadata and package distribution                                                                | A listing does not authenticate a publisher or install/execute a package.    |
| Main-process package inspector/store | Validate identity/paths/limits, derive content digest, stage package storage and recover supported versions | Inspect package contents as data, not as an executable module.               |
| Marketplace lifecycle                | Coordinate install, update, uninstall and persistence                                                       | Package storage and enabled preference do not imply runtime availability.    |
| PluginManagerV2 and registry         | Register application-owned runtime implementations                                                          | Exact enabled function/command ownership; no arbitrary downloaded execution. |
| UI and AI discovery                  | Report lifecycle status and expose genuine available tools                                                  | Distinguish metadata-only, trusted display fallback and callable code.       |

Relevant implementation files include `src/main/plugin-package-inspector.js`, `src/main/plugin-package-store.js`, `src/main/plugin-version-ipc.js`, `src/renderer/modules/PluginMarketplace.js`, `PluginManagerV2.js`, `PluginFunctionCallsIntegrator.js`, `PluginSecurityValidator.js`, and the extension/command registries under `src/renderer/modules/core/`.

## Security and provenance

A digest establishes content consistency with inspected bytes; static checks identify declared permissions and selected source patterns. They do not prove that the publisher is authenticated, the package is signed, or runtime behavior is safe. A display fallback is application-owned presentation code, not downloaded code and not an analysis execution receipt.

Do not equate the presence of ExtensionHost or PluginAPI classes with a deployed third-party sandbox. The application does not support arbitrary third-party code execution. Any future extension execution host must be independently designed, permissioned and tested before claiming such a capability.

## Developer contract

See the [Plugin Development Guide](../developer-guides/PLUGIN_DEVELOPMENT_GUIDE.md) for the current metadata-only package format and regression matrix, and the [Marketplace Guide](../user-guides/PLUGIN_MARKETPLACE_GUIDE.md) for user-facing lifecycle distinctions.
