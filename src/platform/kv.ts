/** A minimal string key-value store (non-secret app state). */
export interface KeyValue {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Every key currently stored, so a clear can reach entries it did not write itself. */
  keys(): Promise<string[]>;
}

/** An in-memory `KeyValue` for tests. */
export function createMemoryKeyValue(initial: Record<string, string> = {}): KeyValue & { entries(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    get: (key) => Promise.resolve(map.get(key) ?? null),
    set: (key, value) => {
      map.set(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      map.delete(key);
      return Promise.resolve();
    },
    keys: () => Promise.resolve([...map.keys()]),
    entries: () => Object.fromEntries(map),
  };
}
