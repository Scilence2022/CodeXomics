// Diagnostic only. No Electron, network, file operations or real dialogs.
const root = '../../src/renderer/modules/';
const Blast = require(root + 'BlastManager');
const Navigation = require(root + 'NavigationManager');
const Search = require(root + 'chat/services/FeatureSearchService');

async function observe(label, run) {
  const dialogs = [];
  global.alert = message => dialogs.push(message);
  try {
    console.log(JSON.stringify({ label, result: await run(), dialogs }));
  } finally {
    delete global.alert;
  }
}

async function main() {
  global.document = { getElementById: () => ({ value: '' }) };
  const navigationManager = Object.assign(Object.create(Navigation.prototype), {
    genomeBrowser: {},
    searchResults: [{ name: 'previous' }],
  });
  await observe('missing chromosome', () => Search.searchFeatures({ app: { navigationManager } }, { query: 'new' }));
  delete global.document;

  const manager = Object.assign(Object.create(Blast.prototype), {
    app: { uiManager: {}, showNotification: message => console.log('toast', message) },
    async submitNCBIBlastJobWithRetry() {
      throw new Error('simulated offline');
    },
  });
  await observe('manager without genome', () => manager.createQuickDatabase('nucl'));
  await observe('final network failure', async () => {
    const result = await manager.executeNCBIBlast({ sequence: 'test' }, 3);
    return { isError: result.isError, message: result.errorMessage };
  });
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
