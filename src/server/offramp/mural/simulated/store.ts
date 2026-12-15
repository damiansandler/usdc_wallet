/** Simulator key-value storage (JSON as a string). */
export interface SimStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

/** For tests: lost when the process ends. */
export class MemorySimStore implements SimStore {
  private map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key);
  }
  async set(key: string, value: string) {
    this.map.set(key, value);
  }
}
