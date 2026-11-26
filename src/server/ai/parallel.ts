/**
 * Runs `work` over `items`, at most `limit` at a time. Model calls are slow, and one after another a large request can
 * outlive the Worker; all at once would hit the provider's rate limit.
 */
export async function inParallel<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]!);
    }),
  );
}
