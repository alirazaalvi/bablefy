export interface Manifest {
  source_locale: string;
  locales: string[];
  version: string;
  [key: string]: unknown;
}

export interface BablefyStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
}

export interface BablefyOptions {
  /** Distribution URL: https://<host>/api/public/ota/<token> */
  url: string;
  /** Locale to show, e.g. "es". */
  locale: string;
  /** Used for keys missing in `locale` (default: the project's source locale). */
  fallbackLocale?: string;
  /** Persistent cache for instant start and offline use (localStorage, AsyncStorage). */
  storage?: BablefyStorage;
  fetch?: typeof fetch;
  format?: (message: string, params: Record<string, unknown> | undefined, locale: string) => string;
  onError?: (error: Error) => void;
  /** A `snapshot()` taken on the server; strings work immediately and `init()` revalidates them. */
  initial?: BablefySnapshot;
  /** Clock in milliseconds (tests). */
  now?: () => number;
}

/** A stored response and what HTTP caching needs to know about it. */
export interface CacheMeta {
  etag?: string | null;
  /** When it was fetched or last confirmed unchanged (ms). */
  at?: number;
  /** Seconds it stays fresh, from Cache-Control: max-age (0 = always check). */
  maxAge?: number;
}

export interface BablefySnapshot {
  manifest: Manifest | null;
  manifestMeta?: CacheMeta | null;
  strings: Record<string, CacheMeta & { data: Record<string, string> }>;
}

export interface Bablefy {
  init(): Promise<Bablefy>;
  readonly locale: string;
  readonly manifest: Manifest | null;
  /** JSON-serializable copy of the loaded strings, for `initial`. */
  snapshot(): BablefySnapshot;
  setLocale(locale: string): Promise<void>;
  t(key: string, params?: Record<string, unknown>): string;
  has(key: string): boolean;
  /** Resolves true when newer translations were loaded. */
  refresh(): Promise<boolean>;
  /** Returns the function that stops polling. */
  startPolling(ms?: number): () => void;
  stopPolling(): void;
  /** Returns an unsubscribe function. */
  onUpdate(cb: (event: { locale: string }) => void): () => void;
}

export function createBablefy(options: BablefyOptions): Bablefy;
