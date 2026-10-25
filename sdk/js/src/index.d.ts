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
}

export interface Bablefy {
  init(): Promise<Bablefy>;
  readonly locale: string;
  readonly manifest: Manifest | null;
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
