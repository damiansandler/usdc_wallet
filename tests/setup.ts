import { afterAll } from 'vitest';

// Los tests usan una base Postgres aparte (nunca la de desarrollo).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://localhost:5432/offramp_test';

afterAll(async () => {
  // Cierra el pool de conexiones al terminar cada archivo de tests.
  const g = globalThis as unknown as { __pgPool?: { end(): Promise<void> } };
  await g.__pgPool?.end();
  delete g.__pgPool;
});
