import type { Plugin, Ref, ComputedRef } from "vue";
import type { Bablefy, BablefyOptions, BablefySnapshot } from "@bablefy/js";

export type BablefyPluginInput = (Omit<BablefyOptions, never> | { client: Bablefy }) & {
  /** Check for new translations this often (milliseconds). Off by default. */
  pollMs?: number;
  onError?: (error: Error) => void;
};
export function createBablefyPlugin(input: BablefyPluginInput): Plugin & {
  store: unknown;
};

export interface UseBablefy {
  t(key: string, params?: Record<string, unknown>): string;
  locale: Readonly<Ref<string>>;
  ready: Readonly<Ref<boolean>>;
  locales: ComputedRef<string[]>;
  has(key: string): boolean;
  setLocale(locale: string): Promise<void>;
  client: Bablefy;
}
export function useBablefy(): UseBablefy;
export function loadBablefy(
  options: BablefyOptions,
): Promise<{ client: Bablefy; snapshot: BablefySnapshot }>;

declare module "vue" {
  interface ComponentCustomProperties {
    $t(key: string, params?: Record<string, unknown>): string;
  }
}
