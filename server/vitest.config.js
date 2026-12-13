import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { NODE_ENV: 'test' }, // db.js then always uses the parking_test database
    fileParallelism: false, // test files share one database, so run them one at a time
    testTimeout: 30000, // Atlas round trips are slow-ish
    hookTimeout: 60000,
    include: ['tests/**/*.test.js'],
  },
});
