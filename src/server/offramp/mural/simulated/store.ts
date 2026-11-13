/** Almacenamiento clave-valor del simulador (JSON en string). */
export interface SimStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

/** Para tests: se pierde al terminar el proceso. */
export class MemorySimStore implements SimStore {
  private map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key);
  }
  async set(key: string, value: string) {
    this.map.set(key, value);
  }
}
