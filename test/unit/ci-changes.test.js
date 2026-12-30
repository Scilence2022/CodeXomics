// @vitest-environment node
import { expect, it } from 'vitest';
const { affectsPackaging, changedCoverage } = require('../../scripts/ci-changes.cjs');
it.each([
  'src/main.js',
  'src/shared/genome-file-formats.js',
  'src/renderer/index.html',
  '.agent/skills/example.md',
  'tools_registry/system/search_workspace.yaml',
  'package-lock.json',
  'assets/icon.png',
  'test_data/small.fa',
  'build/after-pack.js',
])('exercises packaging for %s', file => expect(affectsPackaging(file)).toBe(true));
it.each([
  'README.md',
  'docs/src/main.js',
  'test/unit/ci-changes.test.js',
  'reports/findings.md',
  '.agent/settings.json',
])('skips packaging for %s', file => expect(affectsPackaging(file)).toBe(false));
it('counts only instrumented added lines and handles deleted spans', () => {
  const diff = '+++ b/src/main.js\n@@ -1 +1,3 @@\n@@ -5 +7,0 @@\n@@ -10 +11 @@';
  const lcov = 'SF:src/main.js\nDA:1,0\nDA:2,2\nDA:7,0\nDA:11,0\nend_of_record';
  expect(changedCoverage(diff, lcov)).toEqual([{ file: 'src/main.js', measured: 3, missing: [1, 11] }]);
});
