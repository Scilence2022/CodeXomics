import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { runInNewContext } from 'node:vm';

const CONFIG_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/ConfigManager.js');

describe('ChatBox visibility startup behavior', () => {
  it('keeps the composer and dock out of the genome document', () => {
    const genome = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf-8');
    const workspace = fs.readFileSync(path.join(process.cwd(), 'src/renderer/workspace-chat.html'), 'utf-8');
    expect(genome).not.toContain('chatDockContainer');
    expect(genome).not.toContain('modules/ChatModelSelector.js');
    expect(workspace).toContain('modules/ChatModelSelector.js');
  });

  it('falls back to localStorage when the file configuration save is rejected', async () => {
    const content = fs.readFileSync(CONFIG_MANAGER_PATH, 'utf-8');
    const ConfigManager = runInNewContext(`${content}\nConfigManager`, {
      window: { electronAPI: { saveConfigData: async () => ({ success: false, error: 'disk is read-only' }) } },
      console: { error() {} },
    });
    const manager = Object.create(ConfigManager.prototype);
    manager.waitForInitialization = async () => {};
    manager.buildPersistableConfig = () => ({ llm: { providers: {} } });
    manager.validateAndCleanData = data => data;
    manager.saveToLocalStorage = () => ({ success: true, credentialsPersisted: false });

    await expect(manager.saveConfig()).resolves.toEqual({ success: true, credentialsPersisted: false });
  });
});
