'use strict';

const { ProjectRepository } = require('../src/main/project-catalog');
const { migrateCatalog, exportCatalog, switchCatalog } = require('../src/main/project-catalog-migration');
const [, , action, source, destination] = process.argv;

async function main() {
  if (action === 'health' && process.argv.length === 4) {
    console.log(JSON.stringify(await new ProjectRepository(source).health(), null, 2));
    return;
  }
  if (!require('node:module').isBuiltin('node:sqlite')) throw new Error('This command requires node:sqlite');
  if (action === 'compact' && (process.argv.length === 4 || process.argv.length === 5)) {
    const keepRevisions = destination === undefined ? 20 : Number(destination);
    if (!Number.isSafeInteger(keepRevisions) || keepRevisions < 1) {
      throw new Error('keepRevisions must be a positive integer');
    }
    console.log(JSON.stringify(await new ProjectRepository(source).compact({ keepRevisions, vacuum: true }), null, 2));
    return;
  }
  if (process.argv.length === 4 && ['enable', 'disable', 'resume'].includes(action)) {
    console.log(JSON.stringify(await switchCatalog(source, action), null, 2));
    return;
  }
  if (process.argv.length !== 5 || !['import', 'export'].includes(action)) {
    throw new Error(
      'Usage: node scripts/migrate-project-catalog.cjs <import|export> <source-directory> <new-directory>, <enable|disable|resume|health> <userData>, or compact <userData> [keepRevisions]'
    );
  }
  if (action === 'import') {
    console.log(JSON.stringify(await migrateCatalog(source, destination), null, 2));
  } else {
    const { catalog, drafts } = await exportCatalog(source, destination);
    console.log(JSON.stringify({ projects: Object.keys(catalog.projects).length, drafts: drafts.length }));
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
