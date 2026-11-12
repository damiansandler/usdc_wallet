/** Almacenamiento clave-valor del simulador (JSON en string). Síncrono a propósito. */
export interface SimStore {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

/** Para tests: se pierde al terminar el proceso. */
export class MemorySimStore implements SimStore {
  private map = new Map<string, string>();
  get(key: string) {
    return this.map.get(key);
  }
  set(key: string, value: string) {
    this.map.set(key, value);
  }
}
