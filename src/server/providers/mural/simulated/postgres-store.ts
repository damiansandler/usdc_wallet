import 'server-only';
import { query } from '@/server/db';
import type { SimStore } from './store';

/** Persists the simulator state in Postgres (sim_mural_kv table). */
export class PostgresSimStore implements SimStore {
  async get(key: string) {
    const [row] = await query<{ value: string }>(`SELECT value FROM sim_mural_kv WHERE key = $1`, [key]);
    return row?.value;
  }
  async set(key: string, value: string) {
    await query(
      `INSERT INTO sim_mural_kv (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  }
}
