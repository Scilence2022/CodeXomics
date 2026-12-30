# Plugin Integration & Marketplace

The marketplace discovers and installs external package metadata. It is separate from CodeXomics' application-owned implementations and tool execution policy.

## Discover and install

Open **Plugins → Plugin Marketplace** in CodeXomics. The catalog requires a configured marketplace source. To start the local development server along with the desktop application, use `npm run start-with-marketplace`.

Review the selected package's identity, version, declared permissions, compatibility and inspection results before installing. A catalog item is not an installed package. A successful installation does not execute downloaded JavaScript or make its declared functions callable by AI.

## Try annotation colors

Import a [track preset ZIP](../developer-guides/PLUGIN_DEVELOPMENT_GUIDE.md#build-an-annotation-palette) through Plugin Management. Open a view with **Genes & Features**, select the palette icon and compare the light and dark swatches. Select a preset to apply it to that view, or **Restore original colors** to remove the override. The choice lasts for the view session. It does not edit annotations or save colors in a project.

**Disable presets** in Plugin Management suspends a package across windows. Re-enabling the same package can restore a previous choice in an open view. A different package digest requires a fresh selection. The application draws these colors itself. Presets cannot register AI tools.

## Understand the states

- **Installed:** package metadata/files are present. This is not the same as executable.
- **Enabled or disabled:** the user's preference. Enabling does not bypass the execution boundary.
- **Metadata-only / execution blocked:** downloaded JavaScript will not run, even if an item is installed and enabled.
- **Trusted display fallback:** for supported visualization metadata, CodeXomics may offer its own display renderer. This does not run the downloaded implementation.
- **Built-in implementation:** app-owned functionality, subject to execution and permission checks.
- **Static inspection:** a check of package bytes and declarations. It is not a guarantee of safety, authentication of the publisher or signing verification.

The package integrity label can also report legacy/unverified, verification failure or persistence failure. A missing or unverifiable package is not ready. “Verified” in this context means local package integrity, not an authenticated publisher. A marketplace listing or author name does not authenticate provenance. A failed inspection or installation is not success. Catalog availability, installed state, and runtime availability should be read separately.

## Plugin settings and diagnostics

Open Settings → Plugins (or Plugins → Manage Plugins). Installed Plugins lists runtime and package records; Available Plugins supports discovery/import; Plugin Settings includes app-managed directory information and debug settings. The built-in and user package directories have different purposes. Do not copy a downloaded script into either directory to bypass the runtime boundary.

Open an item's Details / diagnostics for identity, version, status, source and recorded package evidence. These details describe stored evidence and runtime state, not a fresh disk audit or successful execution. Diagnostic controls cannot switch on a downloaded-code sandbox. When reporting an issue, note the displayed item ID/version, status and a redacted error without including private files or sensitive logs.

## Updates and recovery

Select **Pin version** on a verified marketplace installation to stop update offers and block version changes until you select **Unpin version**. A pin applies to this local profile. When a snapshot from the same source exists, **Restore v…** offers a previous version. Check the version and permission changes before approving an update. Checking for updates does not install them.

Manage installed packages using the Plugin Management UI. Manually imported packages do not auto-update. Marketplace updates must match the source associated with the installed package. Inspect the currently installed version, update result and any recovery information. If a change fails, do not manually replace package directories or assume an update is complete. Use the application's explicit retry/recovery actions where available, and verify the resulting version. Disable or uninstall unwanted packages through the UI.

There is no automatic AI integration for arbitrary downloaded code. A function must have a genuine registered implementation and pass the current tool and permission checks. The [Plugin Development Guide](../developer-guides/PLUGIN_DEVELOPMENT_GUIDE.md) describes the package contract and the limitations of static inspection.

## Project plugin versions

In Project Manager, select a project and open **Lab resources → Plugin versions**. For each verified package you want to record, choose **Lock local version** and **Save Changes**. The project stores the package ID, version, source identifier, source URL digest, publisher ID when available and package content digest. No ZIPs or keys are embedded.

The count shows a check mark when all recorded packages match. A warning indicates differences or unavailable verification. Open the dialog again to recheck after an installation change. Compare the saved and local entries, then keep the original requirement, explicitly adopt the current local package, or remove the lock. A change of contents can be detected even when the version number is unchanged.

Project locks document the expected installation. Opening the project does not fetch packages, change the active palette, block profile updates or grant permissions. Use **Pin version** separately to prevent local updates. A publisher label describes verification by the selected marketplace at publication time, not a code safety review.

To materialize a project's locked versions without changing your global profile or other projects, open **Lab resources → Plugin versions** and select **Restore environment**. CodeXomics resolves each locked package from the local version vault, the current verified profile, or a configured marketplace matching the recorded source ID and URL digest. Restoration is all-or-nothing: if any package is missing, incompatible, or fails publisher or digest verification, the operation fails and preserves the project's previously working environment.

Once restored, different projects can use different versions of the same declarative plugin simultaneously in open Genome Browser views. Uninstalled global plugins do not remove a project's restored environment, and manually imported packages must still be available locally to restore offline.
