/**
 * Small records kept in this browser tab (they survive a reload, not closing the tab). Entries older than `ttlMs`
 * are ignored. With storage blocked they're kept in memory, so a reload loses them.
 */
export function tabMemory<T extends { at: number }>(name: string, ttlMs: number) {
  let unsaved: Record<string, T> | null = null;
  const stored = (): Record<string, T> => {
    try {
      return JSON.parse(sessionStorage.getItem(name) ?? '{}') as Record<string, T>;
    } catch {
      return {};
    }
  };
  const read = (): Record<string, T> =>
    Object.fromEntries(Object.entries(unsaved ?? stored()).filter(([, v]) => Date.now() - v.at < ttlMs));
  const write = (all: Record<string, T>) => {
    try {
      sessionStorage.setItem(name, JSON.stringify(all));
      unsaved = null;
    } catch {
      unsaved = all; // storage blocked or full
    }
  };
  return {
    read,
    set: (id: string, value: T) => write({ ...read(), [id]: value }),
    remove(id: string) {
      const rest = read();
      delete rest[id];
      write(rest);
    },
  };
}
