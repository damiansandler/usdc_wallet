import 'server-only';
import { db } from '@/server/db';
import type { SimStore } from './store';

/** Persiste el estado del simulador en data/app.db, para que sobreviva reinicios del dev server. */
export class SqliteSimStore implements SimStore {
  constructor() {
    db.exec(`CREATE TABLE IF NOT EXISTS sim_mural_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  }
  get(key: string) {
    const row = db.prepare(`SELECT value FROM sim_mural_kv WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value;
  }
  set(key: string, value: string) {
    db.prepare(
      `INSERT INTO sim_mural_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(key, value);
  }
}
