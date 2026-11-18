import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    // Each file boots the app once and the app reads process.env at load time,
    // so files must not share a process.
    pool: 'forks',
    isolate: true,
    testTimeout: 10000,
  },
});
