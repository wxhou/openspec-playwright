import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };

export default defineConfig({
  // The docs build defines this; tests render the same components.
  define: { __SITE_VERSION__: JSON.stringify(pkg.version) },
  test: {
    include: ['tests/**/*.test.ts'],
    globals: true,
    environment: 'node',
    // Several suites spawn external processes (npx openspec, npm pack);
    // the 5s default flakes under parallel load and on slower CI runners.
    testTimeout: 30000,
  },
  coverage: {
    provider: 'v8',
    reporter: ['text', 'lcov'],
    exclude: ['tests/**', 'dist/**'],
    thresholds: {
      branches: 80,
      functions: 90,
      lines: 85,
      statements: 85,
    },
  },
});
