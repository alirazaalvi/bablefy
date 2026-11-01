import type { ReactNode } from "react";
import type { Bablefy, BablefyOptions, BablefySnapshot } from "@bablefy/js";

export interface BablefyProviderProps {
  /** Options for a client the provider creates. Put a server `snapshot()` in `initial`. */
  options?: BablefyOptions;
  /** An existing client, instead of `options`. */
  client?: Bablefy;
  /** Poll for new translations this often (milliseconds). Off by default. */
  pollMs?: number;
  /** Rendered instead of the children until strings are available. */
  loading?: ReactNode;
  onError?: (error: Error) => void;
  children?: ReactNode;
}
export function BablefyProvider(props: BablefyProviderProps): ReactNode;

export interface UseBablefy {
  t(key: string, params?: Record<string, unknown>): string;
  locale: string;
  ready: boolean;
  locales: string[];
  has(key: string): boolean;
  setLocale(locale: string): Promise<void>;
  client: Bablefy;
}
export function useBablefy(): UseBablefy;
export function useTranslation(): Pick<UseBablefy, "t" | "locale" | "setLocale">;
export function T(props: { k: string; params?: Record<string, unknown> }): string;
export function loadBablefy(
  options: BablefyOptions,
): Promise<{ client: Bablefy; snapshot: BablefySnapshot }>;
