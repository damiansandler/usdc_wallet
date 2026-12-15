/**
 * Small records kept in this browser tab (they survive a reload, not closing the tab). Entries older than `ttlMs`
 * are ignored. With storage blocked everything still works, but nothing is remembered after leaving the screen.
 */
export function tabMemory<T extends { at: number }>(name: string, ttlMs: number) {
  const read = (): Record<string, T> => {
    try {
      const all = JSON.parse(sessionStorage.getItem(name) ?? '{}') as Record<string, T>;
      return Object.fromEntries(Object.entries(all).filter(([, v]) => Date.now() - v.at < ttlMs));
    } catch {
      return {};
    }
  };
  const write = (all: Record<string, T>) => {
    try {
      sessionStorage.setItem(name, JSON.stringify(all));
    } catch {
      // storage blocked or full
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
