import { afterAll } from 'vitest';

// Tests use a separate Postgres database (never the development one).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://localhost:5432/offramp_test';

afterAll(async () => {
  // Closes the connection pool when each test file finishes.
  const g = globalThis as unknown as { __pgPool?: { end(): Promise<void> } };
  await g.__pgPool?.end();
  delete g.__pgPool;
});
