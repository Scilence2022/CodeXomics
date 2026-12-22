'use strict';

const { exportPreviousCatalog } = require('../src/main/project-catalog-backup');
const [, , directory, destination] = process.argv;

if (!directory || !destination || process.argv.length !== 4) {
  console.error('Usage: node scripts/export-previous-catalog.cjs <userData> <new-output-file>');
  process.exitCode = 2;
} else {
  exportPreviousCatalog(directory, destination).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
