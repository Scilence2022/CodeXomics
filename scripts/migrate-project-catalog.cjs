'use strict';

const { migrateCatalog, exportCatalog, switchCatalog } = require('../src/main/project-catalog-migration');
const [, , action, source, destination] = process.argv;

async function main() {
  if (!require('node:module').isBuiltin('node:sqlite')) throw new Error('This command requires node:sqlite');
  if (process.argv.length === 4 && ['enable', 'disable', 'resume'].includes(action)) {
    console.log(JSON.stringify(await switchCatalog(source, action), null, 2));
    return;
  }
  if (process.argv.length !== 5 || !['import', 'export'].includes(action)) {
    throw new Error(
      'Usage: node scripts/migrate-project-catalog.cjs <import|export> <source-directory> <new-directory> or <enable|disable|resume> <userData>'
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
