import { defineConfig } from 'vitest/config';

// Market Analyst and Entity Manager share the handoff contract and one CI
// Postgres cluster. Migrations create cluster-wide roles, so serialize files
// across both projects. Local package runs retain their original scope.
const admin = process.env.CI === 'true' && process.env.EM_TEST_ADMIN_URL;
export default defineConfig({
  test: {
    fileParallelism: false,
    ...(admin ? { projects: [
      { extends: true, test: { name: 'entity-manager', include: ['src/**/*.test.ts'] } },
      { extends: true, test: { name: 'market-analyst', include: ['../market-analyst/src/**/*.test.ts'],
        env: { MARKET_ANALYST_TEST_ADMIN_URL: admin } } },
    ] } : {}),
  },
});
