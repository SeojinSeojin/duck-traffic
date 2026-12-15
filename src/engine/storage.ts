/** Namespaced localStorage with safe fallbacks (private mode, quota). */
export class Store {
  constructor(private ns: string) {}
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`${this.ns}:${key}`);
      return raw == null ? fallback : (JSON.parse(raw) as T);
    } catch { return fallback; }
  }
  set(key: string, value: unknown): void {
    try { localStorage.setItem(`${this.ns}:${key}`, JSON.stringify(value)); } catch { /* ignore */ }
  }
}
