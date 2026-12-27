import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    environment: 'jsdom',
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: [
        'src/renderer/modules/**/*.js',
        'src/main/**/*.js',
        'src/cli/**/*.js',
        'src/shared/**/*.js',
        'src/main.js',
        'src/preload.js',
        'src/mcp-server.js',
        'src/mcp-tools/**/*.js',
        'src/codexomics-rpc.js',
        'src/json-viewer.js',
        'src/cli-console*.js',
        'src/i18n/**/*.js',
        'packages/marketplace-server/plugin-marketplace-server.js',
      ],
      exclude: ['node_modules/', 'test/', 'dist/'],
      // Use the lower coverage observed in Linux CI as the baseline for
      // the expanded source set across the supported Node test matrix.
      thresholds: {
        statements: 27,
        branches: 25,
        functions: 28,
        lines: 27,
      },
    },
    setupFiles: ['test/setup.js'],
  },
});
