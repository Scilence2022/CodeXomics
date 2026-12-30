# Plugin Development Guide

CodeXomics separates extension metadata from executable code. This guide describes the current external package contract, not an SDK for running downloaded JavaScript. The in-app Plugin API version and extension classes are internal interfaces, not a supported third-party execution sandbox.

## Local development setup

For application contributions, use Git, a code editor, Node.js 22.12+ within the 22.x line and npm 10+ (see the [repository install instructions](https://github.com/Scilence2022/CodeXomics#build-from-source)). Standalone tests also run on Node 20 after dependencies are installed. Install the repository's pinned dependencies with `npm ci`; use `npm run dev` for the desktop development build or `npm run start-with-marketplace` for the app and local catalog server together. The latter is useful for testing discovery and metadata, not executing external packages. Use DevTools for diagnostics from a fresh, isolated profile. No dedicated third-party runtime SDK or separate downloadable template package is required for metadata fixture development.

For an application-owned change, follow the [Developer Guide](DEVELOPER_GUIDE.md) and existing registry/tests. A marketplace package cannot claim application-owned status.

## Build an annotation palette

After installing repository dependencies, run these commands from the repository root. Edit the generated `plugin.json` before packing. Give your package a unique ID, name, version and author. Change the version whenever the contents change.

```sh
node scripts/plugin-preset.js create my-palette
node scripts/plugin-preset.js validate my-palette
node scripts/plugin-preset.js preview my-palette
node scripts/plugin-preset.js pack my-palette my-palette.zip
```

For editor completion, associate `examples/plugins/track-preset.schema.json` with the new `plugin.json` using your editor’s JSON schema settings. Run validation for semantic versions, duplicate IDs and archive checks.

The starter copies `examples/plugins/lab-contrast/plugin.json`. Preview prints light and dark color values. Import the ZIP from Plugin Management to test the colors on a track. The commands refuse to overwrite an existing manifest or ZIP. Keep the output outside the source directory.

Use schema version 1, type `visualization`, execution `data`, an empty permissions array and no executable entry points. Declare 1–24 entries under `contributes.trackPresets`. Each has a unique lowercase ID using letters, digits, underscores or hyphens, an optional display name, target `annotations`, and both light and dark palettes. Each palette contains only `fill` and `outline` in six-digit hex format with a leading #. Optional files are README.md, README.txt and LICENSE. The package inspector runs on both submission and installation. The host checks `engines.codexomics` and `engines.pluginApi` against the application and plugin API versions.

## Package and manifest

An external package is a ZIP archive or the marketplace's file-map representation. Use a root `manifest.json` or `plugin.json` and ordinary relative package paths. The actual package bytes are inspected; a catalog description alone is not package evidence. A package's identity and version must match the selected item. Avoid duplicate or ambiguous manifests, path traversal, symlinks and absolute paths.

A neutral, metadata-only manifest example:

```json
{
  "id": "example-notebook-metadata",
  "name": "Notebook Metadata Example",
  "version": "1.0.0",
  "description": "A non-executable example used to test manifest display.",
  "type": "utility",
  "category": "examples",
  "author": "Example author",
  "license": "MIT",
  "dependencies": [],
  "permissions": []
}
```

This example grants no access and declares no callable functions. Put it in a package with a plain text README; do not add source that expects to run in CodeXomics.

| Field                                                          | Meaning                                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`                                                           | Package identity; use a stable, unique identifier distinct from built-in extensions.                                     |
| `name`, `description`, `author`, `license`, `category`, `tags` | Descriptive metadata; author claims and labels do not authenticate the author.                                           |
| `version`                                                      | Exact package version (use semantic versions).                                                                           |
| `type`                                                         | Display category, conventionally `function`, `visualization` or `utility`; not execution permission.                     |
| `main`                                                         | Optional declared entry-point path for metadata; adding it does not enable dynamic loading.                              |
| `dependencies`, `compatibility`                                | Package declarations; not permission grants, and not proof that a dependency is available or compatible.                 |
| `permissions`                                                  | Declared permissions examined by static validation. They do not grant filesystem, network, project, AI, or other access. |
| `contributes`, `functions`, `supportedDataTypes`               | Declarative contribution information where supported. These are never proof of a registered callable implementation.     |

The local inspection digest (`packageSha256`) identifies canonical inspected contents. The storage receipt (`.codexomics-package.json`) additionally records `installedSha256`, the installed file-set digest, which is checked against files on disk. The catalog may provide `archiveSha256` for the original ZIP bytes; these digests refer to different representations and must not be substituted for one another. A legacy package without a receipt is unverified; do not manufacture a receipt or treat legacy metadata as evidence of integrity. No digest authenticates the publisher.

The source of truth for package inspection is `src/main/plugin-package-inspector.js`; install, persisted state and recovery are mediated by the main process. Marketplace discovery is managed by `PluginMarketplace.js`; runtime registration is managed by `PluginManagerV2.js`, independently of discovery metadata.

## Trust and runtime boundary

- **Built-in implementation:** application-owned code registered by the application, with an actual callable implementation or an exact owned command. Existing permission and execution checks still apply; installation does not grant those permissions.
- **Installed external metadata:** package information and files are stored, but downloaded JavaScript is not loaded or executed. An enabled preference is not evidence of execution capability.
- **Trusted display fallback:** some external visualization declarations have an app-owned presentation fallback. It displays information using existing application code; it is neither the downloaded implementation nor an executable AI tool.
- **Static inspection:** the package inspector calculates a deterministic digest of the manifest and package contents and checks package identity, paths and limits. Static source/permission checks are limited to the selected bytes and rules. A clear result does not prove absence of vulnerabilities, runtime behavior, publisher identity or code signing.
- **Authenticity:** catalog source names, provider claims, a publisher name, or a digest do not authenticate the publisher. Do not call these packages signed, verified-publisher, sandboxed or security-certified on that basis.

The application intentionally does not provide a sandboxed runtime for arbitrary downloaded JavaScript. Do not bypass this by evaluating source, importing the installed entry point, injecting markup or loading an external package as a Node module. Do not publish instructions that promise automatic exposure to ChatBox, MCP, CLI or any other tool surface. Metadata alone cannot create a trusted command or executor.

## Installation lifecycle and recovery

Discovery, package inspection, installation, enabled/disabled preference, and runtime availability are independent states. A catalog entry may remain visible when installation is unavailable. A stored package can remain blocked. An installed version must not be reported as updated until the corresponding package and metadata operations succeed.

Lifecycle verification states include `verified` (integrity evidence, not publisher authenticity), `verification-failed`, `legacy-unverified` and `persistence-failed`. Missing disk evidence or failed persistence must not be recovered by trusting an old manifest from renderer storage. An unverifiable catalog entry can be listed without being installable. Manual local-source installations are excluded from automatic updates; marketplace updates are bound to the installed source identity and URL.

If installation, validation, registration or updating fails, inspect the reported state and error before retrying. Do not modify package directories or internal storage by hand. When a previous version is available through the application's recovery mechanism, restore that version explicitly and verify the displayed package identity and version. Keep the pre-existing data intact. A successful rollback does not convert a failed update into a successful update. The package store uses bounded, per-plugin staging and a recovery journal; where the current/previous state is ambiguous or corrupt, it preserves evidence for explicit recovery rather than guessing. Old rollback snapshots without integrity evidence cannot establish a verified restore. A recovered package remains metadata-only unless it already has a trusted application-owned implementation. Recovery is not code execution approval.

Do not use a real research project or real credentials when debugging packages. Do not test a downloaded executable to decide whether it is safe.

## Regression and release verification

Use an isolated temporary application profile and inert, synthetic manifests containing only plain text and descriptive metadata. No network service or model provider is necessary for these regression scenarios (a local fixture for catalog responses is sufficient where needed).

| Scenario                                  | Expected observation                                                                                                                |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Catalog available, not installed          | Listing is distinct from installed state; discovery alone creates no executable function.                                           |
| Catalog unavailable                       | Show the actual transport/cache state; no fabricated fresh results or success. Existing installed metadata remains distinguishable. |
| Metadata-only install/restart             | Correct ID/version and blocking status, no downloaded source loaded, no new AI-callable function.                                   |
| Enable/disable                            | Preference persists; disabled registrations are not available; enabling a metadata-only package does not grant code execution.      |
| Built-in/fallback display                 | Distinguish an actual trusted implementation from a display-only fallback. Do not treat a fallback as a successful analysis.        |
| Invalid package / digest mismatch         | Reject identity, path, size and changed-content failures before publishing success; preserve previously installed version.          |
| Update failure or interrupted persistence | Explicit error/current version state; no phantom installation or success, no replacement of unrelated package.                      |
| Duplicate IDs or command names            | Reject collisions; do not dispatch by an unrelated command's suffix.                                                                |
| Tool catalog                              | Only genuine enabled application-owned executors or exact owned commands appear; re-check at dispatch time.                         |
| Restart or uninstall                      | Reconcile persisted package/registry state. Removed package metadata and callable functions cannot remain stale.                    |
| Malformed metadata                        | Render as text, never interpret HTML; no package content or private profile paths in AI tool descriptions.                          |

Existing focused tests live in `test/unit/plugin-*.test.js`. Run them using the repository's pinned dependencies:

```sh
npm ci
npx vitest run test/unit/plugin-*.test.js
npm run lint
```

Run actual Electron regression with `npm run test:e2e` on a display-capable environment (Linux CI uses Xvfb). The matrix above is a release verification plan, not a statement that every combination is currently tested. Separate successful unit, renderer, IPC, storage and real Electron results in release notes. Do not describe a mocked or static check as an execution sandbox test.

## Package quality and reporting problems

Use minimal, accurate permissions and dependency declarations, version control, a clear license and a concise README. Validate untrusted input as data; render metadata as text; avoid logging private inputs, credentials or full profile paths. Preserve keyboard navigation, screen-reader labels, readable status text (not color alone), and clear cancellation/failure feedback. These are contribution guidelines, not capabilities conferred on a downloaded package.

If an issue persists, use the [repository issue tracker](https://github.com/Scilence2022/CodeXomics/issues). Include the CodeXomics build/revision and operating system, the plugin ID/version and source label, the relevant lifecycle/status label, the reproduction with an inert fixture, and a redacted error or screenshot. Do not share real research data, source packages that you are not authorized to share, account secrets or complete profile logs.

For users, consult the [Marketplace Guide](../user-guides/PLUGIN_MARKETPLACE_GUIDE.md), the [FAQ](../user-guides/FAQ.md), and the [architecture overview](../architecture/PLUGIN_SYSTEM_DEEP_ANALYSIS.md).

## Publishing

The marketplace server is a catalog/distribution component, not a trusted execution authority. Publish a truthful manifest, package version, supported compatibility declarations and documentation. Supply a new version when contents change; never imply that a successful submission enables execution by the AI or authenticates your identity. A third-party execution SDK, signed publisher identities, granular runtime permission mediation and isolated resource budgets would require separate implementation, review and testing.

## Feature-specific colors

The sample in `examples/plugins/feature-colors/plugin.json` uses optional `light.byType` and `dark.byType` maps. Each key maps to a complete pair of `fill` and `outline` colors. Allowed keys are `gene`, `cds`, `promoter`, `terminator`, `regulatory`, `repeat_region`, `trna`, `rrna`, `mrna` and `comment`. The host normalizes feature types to lowercase and maps notes and misc_feature to comment. Unmatched features use the base palette. No conditions, scripts or raw CSS are evaluated.

## Signed marketplace submissions

Operators set `CODEXOMICS_MARKETPLACE_PUBLISHERS` to the absolute path of an administrator-controlled JSON file outside the upload and package directories. Map each publisher ID to an Ed25519 public key in SPKI PEM format and an explicit list of plugin IDs. For example, replace the illustrative key below with the publisher's actual public key after verifying their identity independently.

```json
{
  "studio": {
    "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
    "plugins": ["feature-colors"]
  }
}
```

Use a different key for each publisher. Keep private keys outside source control and the package directory. The following commands use OpenSSL to generate an example key pair in a private directory. Share only the public key with the operator.

```sh
umask 077
mkdir -p "$HOME/.codexomics-keys"
openssl genpkey -algorithm ED25519 -out "$HOME/.codexomics-keys/studio.pem"
openssl pkey -in "$HOME/.codexomics-keys/studio.pem" -pubout -out "$HOME/.codexomics-keys/studio.pub"
node scripts/plugin-preset.js pack examples/plugins/feature-colors feature-colors.zip
node scripts/publish-plugin.js https://market.example.org/api/v1 studio "$HOME/.codexomics-keys/studio.pem" feature-colors.zip
```

Generate a key only once. The CLI reads an unencrypted PKCS#8 private key locally. It signs a domain-separated JSON array containing the publisher, plugin ID, exact version and SHA-256 of the ZIP. It sends the signature and archive over HTTPS, with HTTP allowed for loopback development. The server checks the signature and exclusive ID assignment on submission and again before approval. Administrators must still review and approve the exact archive digest. A signed release fixes the publisher ID for later releases.

Replace the public key to rotate credentials, or remove an assignment to stop future submissions and approvals. Previously published packages remain available. The desktop displays the marketplace's publisher assertion and checks continuity on updates. It does not independently authenticate the operator's key directory. A configured server requires signatures even locally. Without a key directory only loopback-bound development servers permit unsigned publishing. Keep those servers off public proxies. The desktop submission form is for unsigned development submissions. Use the CLI for signed releases.

## Multi-version project environments

`src/main/plugin-project-environments.js` manages an immutable, content-addressed version vault (`<userData>/plugin-versions/<pluginId>/<provenanceDigest>/`) and serialized project environment bindings (`<userData>/plugin-environments.json`). Because each vault entry is keyed by the full provenance tuple `(id, version, source, sourceHash, publisherId, packageSha256)`, multiple projects can simultaneously reference distinct versions of the same plugin without overwriting one another or modifying the global profile installation in `<userData>/plugins/`.

One-click restoration is two-phase and fail-closed: every locked package must pass source-hash binding, publisher matching, archive and inspected-content SHA-256 verification, and engine compatibility before any project binding is updated. On failure, the previously bound environment remains untouched. Declarative `execution: "data"` track presets are projected per view in `PluginTrackPresets`, while `codeExecutionBlocked: true` remains enforced everywhere.
