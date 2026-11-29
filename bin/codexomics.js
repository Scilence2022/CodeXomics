#!/usr/bin/env node
'use strict';

// Command-line client for a running CodeXomics instance. See `codexomics help`
// and docs/user-guides/CLI.md.

const { main, EXIT_CODES } = require('../src/cli/codexomics-cli.js');

const interrupt = new AbortController();
process.once('SIGINT', () => interrupt.abort(new Error('Interrupted')));

main(process.argv.slice(2), { interruptSignal: interrupt.signal }).then(
  code => {
    process.exitCode = code;
  },
  error => {
    process.stderr.write(`codexomics: unexpected failure: ${error && error.stack ? error.stack : error}\n`);
    process.exitCode = EXIT_CODES.PROTOCOL_ERROR;
  }
);
