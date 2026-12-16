import { afterAll } from 'vitest';

// Tests use a separate Postgres database (never the development one).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://localhost:5432/offramp_test';

afterAll(async () => {
  // Closes the database connections when each test file finishes (only if it used them).
  const g = globalThis as unknown as { __pgPools?: Map<string, { end(): Promise<void> }> };
  await Promise.all([...(g.__pgPools?.values() ?? [])].map((p) => p.end()));
  g.__pgPools = undefined;
});
