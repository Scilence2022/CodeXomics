# Plugin System Architecture

The original 2024 investigation identified two concepts that remain important: application-owned implementations registered at runtime, and external packages discovered through a marketplace. These are not interchangeable. Later security hardening intentionally blocked loading downloaded JavaScript; the previous description of a sandboxed, file-based execution layer is historical, not a shipped capability.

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
