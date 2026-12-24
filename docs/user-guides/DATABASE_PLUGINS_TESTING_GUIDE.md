# Plugin Metadata Testing Guide

The previous interactive database-plugin demonstration guide predates the blocking of downloaded JavaScript. It is not a runtime test procedure for current external packages.

Use an isolated temporary profile, with no actual project, credentials, provider connection or researcher data. Inspect neutral fixture metadata with a generic name, description and semantic version. Confirm that discovery, installation, integrity status and runtime availability remain distinct.

- Check that an installed/enabled external package is still marked metadata-only or execution-blocked.
- Check that unverified or missing content is shown as such, without silently restoring trust from cached metadata.
- Inspect details as read-only text. A declared command or function is not a callable AI tool.
- Check that disabling or uninstalling an item removes stale availability.
- Confirm failed changes report failure without unexpectedly overwriting another package.

If an expected card or details window is missing, first check the catalog/installed state, the selected plugin ID/version and the current runtime/receipt status. Record the error in DevTools if needed, redact sensitive paths, and report reproducible steps, the app build and OS to the [repository issue tracker](https://github.com/Scilence2022/CodeXomics/issues). Do not attempt dynamic imports from DevTools.

A trusted application-owned visualization fallback is not an execution of the external package. Do not run downloaded source to validate it. For the developer package contract, test commands and broader regression matrix, see the [Plugin Development Guide](../developer-guides/PLUGIN_DEVELOPMENT_GUIDE.md).
