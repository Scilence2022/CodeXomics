'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Serialize registry changes independently of per-package filesystem locks.
class PluginInstallRegistry {
  constructor(directory, verify) {
    this.file = path.join(directory, 'plugin-installations.json');
    this.verify = verify;
    this.tail = Promise.resolve();
  }

  run(work) {
    const result = this.tail.then(work);
    this.tail = result.catch(() => {});
    return result;
  }

  async persist(state) {
    const temporary = this.file + '.' + randomUUID();
    try {
      await fs.writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, this.file);
      this.state = state;
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
  }

  snapshot(legacy = {}) {
    return this.run(async () => {
      if (!this.state) {
        try {
          this.state = JSON.parse(await fs.readFile(this.file, 'utf8'));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          // Preserve legacy evidence verbatim. Each renderer rechecks disk before registration.
          await this.persist({ revision: 0, records: legacy });
        }
      }
      return this.state;
    });
  }

  commit({ id, expected, record, expectedPreferences }) {
    return this.run(async () => {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !this.state) throw new Error('Invalid plugin registry operation');
      const records = { ...this.state.records };
      const prior = Object.hasOwn(records, id) ? records[id] : null;
      if ((prior?.installedSha256 ?? null) !== expected) {
        throw new Error('Plugin installation changed. Refresh and retry.');
      }
      if (
        expectedPreferences &&
        (Boolean(prior?.pinned) !== expectedPreferences.pinned ||
          Boolean(prior?.presetsDisabled) !== expectedPreferences.presetsDisabled)
      ) {
        throw new Error('Plugin preferences changed. Refresh and retry.');
      }
      await this.verify(id, record);
      if (record) Object.defineProperty(records, id, { value: record, enumerable: true, configurable: true });
      else delete records[id];
      await this.persist({ revision: this.state.revision + 1, records });
      return this.state;
    });
  }
}
module.exports = PluginInstallRegistry;
