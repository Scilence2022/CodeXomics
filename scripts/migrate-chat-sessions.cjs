'use strict';

const path = require('node:path');
const { switchChatSessionStorage } = require('../src/main/workspace-chat-session-migration');
const { WorkspaceChatSessionStore } = require('../src/main/workspace-chat-session-store');

const [, , action, userData, query] = process.argv;

async function main() {
  if (action === 'health' && process.argv.length === 4) {
    console.log(JSON.stringify(await switchChatSessionStorage(userData, 'health'), null, 2));
    return;
  }
  if (action === 'search' && process.argv.length === 5) {
    const store = new WorkspaceChatSessionStore({
      storageFilePath: path.join(userData, 'workspace-chat-sessions.json'),
    });
    console.log(JSON.stringify(await store.searchSessions({ query }), null, 2));
    return;
  }
  if (!require('node:module').isBuiltin('node:sqlite')) throw new Error('This command requires node:sqlite');
  if (process.argv.length === 4 && ['enable', 'disable', 'resume'].includes(action)) {
    console.log(JSON.stringify(await switchChatSessionStorage(userData, action), null, 2));
    return;
  }
  throw new Error(
    'Usage: node scripts/migrate-chat-sessions.cjs <enable|disable|resume|health> <userData> or search <userData> <query>'
  );
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
