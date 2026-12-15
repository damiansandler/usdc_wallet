import { randomUUID } from 'node:crypto';
import type { CreatePayoutInput } from '@/server/offramp/types';
import type { Withdrawal } from '@/server/withdrawals/store';

export function payoutInput(overrides: Partial<CreatePayoutInput> & { keyValue?: string } = {}): CreatePayoutInput {
  const { keyValue = '@CBSIMTEST01', ...rest } = overrides;
  return {
    idempotencyKey: randomUUID(),
    amountUsdc: '5.67',
    reference: `transfer_${randomUUID()}`,
    recipient: {
      firstName: 'Juan',
      lastName: 'Pérez',
      email: 'juan@example.com',
      dateOfBirth: '1990-01-31',
      address: { line1: 'Calle 100 # 10-20', city: 'Bogotá', state: 'DC', country: 'CO', zip: '110111' },
    },
    destination: { rail: 'bre-b', keyValue },
    ...rest,
  };
}

/**
 * Otra base en el mismo servidor de los tests. Sale de la URL configurada (`TEST_DATABASE_URL`, ver
 * setup.ts) y no de una fija: en CI el servidor pide contraseña y puede estar en otro puerto.
 */
export function testDbUrl(database: string) {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${database}`;
  return url.toString();
}

/** Ese mismo servidor para las herramientas de Postgres que se conectan sin URL (`createdb`, `pg_restore`…). */
export function testDbEnv(): Record<string, string> {
  const { hostname, port, username, password } = new URL(process.env.DATABASE_URL!);
  return {
    PGHOST: hostname,
    PGPORT: port || '5432',
    ...(username && { PGUSER: decodeURIComponent(username), PGPASSWORD: decodeURIComponent(password) }),
  };
}

/** Consulta hasta que `check` devuelva true o se agote el tiempo. */
export async function waitFor<T>(fn: () => Promise<T>, check: (v: T) => boolean, timeoutMs = 30_000, everyMs = 50) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (check(v)) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting; last value: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/** Fecha controlable para los tests del simulador. */
export function fakeClock(start = Date.parse('2026-01-01T00:00:00Z')) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** Un envío a Colombia terminado, para las rutas que lo muestran. */
export function breBWithdrawal(userId: string): Withdrawal {
  const createdAt = Date.now() + 1000;
  return {
    id: randomUUID(),
    userId,
    email: 'carlos@example.com',
    walletAddress: '0x1111111111111111111111111111111111111111',
    amountUsdc: '5.00',
    rail: 'bre-b',
    keyValue: '@mama-medellin',
    holderName: 'Rosa Pérez',
    recipient: { firstName: 'Rosa', lastName: 'Pérez' },
    quote: {
      ok: true, rail: 'bre-b', amountUsdc: '5.00', exchangeRate: '3950', exchangeFeePercent: '1', transactionFeeUsdc: '0',
      feeTotalUsdc: '0.05', estimatedCop: '19552.5', minAmountUsdc: '0.01', expiresAt: null,
    },
    status: 'completed',
    providerPayoutId: `p-${randomUUID()}`, // único: la base no admite dos retiros con el mismo payout
    idempotencyKey: randomUUID(),
    depositAddress: '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5',
    authorization: null,
    depositTxHash: `0x${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`, // único, como en la red real
    depositSubmittedAt: createdAt,
    depositCredited: true,
    providerBalanceBefore: null,
    fiatStatus: 'pending',
    copAmount: null,
    exchangeRate: null,
    sandbox: true,
    notice: null,
    failureReason: null,
    createdAt,
    updatedAt: createdAt,
  };
}
