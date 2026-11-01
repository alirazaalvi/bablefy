import type { InjectionToken, Provider, Signal } from "@angular/core";
import type { Bablefy, BablefyOptions } from "@bablefy/js";

export interface BablefyStore {
  client: Bablefy;
  locale: Signal<string>;
  ready: Signal<boolean>;
  locales: Signal<string[]>;
  t(key: string, params?: Record<string, unknown>): string;
  has(key: string): boolean;
  setLocale(locale: string): Promise<void>;
  init(): Promise<void>;
}
export const BABLEFY: InjectionToken<BablefyStore>;
export function createBablefyStore(client: Bablefy): BablefyStore;
export function provideBablefy(
  input: (BablefyOptions | { client: Bablefy }) & {
    /** Wait for the strings before the app starts (default true). */
    blocking?: boolean;
    pollMs?: number;
    onError?: (error: Error) => void;
  },
): Provider[];
export function injectBablefy(): BablefyStore;
