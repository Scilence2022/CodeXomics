import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  readProjectDefaults,
  writeProjectDefaults,
  directoryIdentity,
  isSelectedProjectDirectory,
} = require('../../src/main/project-defaults');

describe('project default preferences', () => {
  it('persists only the approved directory identity and UI import default, with no move', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-project-defaults-'));
    try {
      const profile = path.join(root, 'profile');
      const base = path.join(root, 'projects');
      fs.mkdirSync(profile);
      fs.mkdirSync(base);
      expect(readProjectDefaults(profile)).toEqual({ directory: null, identity: null, importMode: 'copy' });
      writeProjectDefaults(profile, directoryIdentity(base));
      writeProjectDefaults(profile, { importMode: 'reference' });
      expect(readProjectDefaults(profile)).toMatchObject({ directory: fs.realpathSync(base), importMode: 'reference' });
      expect(isSelectedProjectDirectory(profile, fs.realpathSync(base))).toBe(true);
      expect(isSelectedProjectDirectory(profile, root)).toBe(false);
      fs.renameSync(base, base + '-previous');
      fs.mkdirSync(base);
      expect(isSelectedProjectDirectory(profile, fs.realpathSync(base))).toBe(false);
      writeProjectDefaults(profile, { directory: null, identity: null });
      expect(readProjectDefaults(profile)).toMatchObject({ directory: null, importMode: 'reference' });
      expect(fs.existsSync(base + '-previous')).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
