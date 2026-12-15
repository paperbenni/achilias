/**
 * Share one in-flight load per key: concurrent callers receive the same
 * promise, and the registry entry is dropped when it settles (only if it
 * is still the registered load — a forced clear during flight wins).
 * `isCurrent` lets the loader skip side effects (e.g. cache writes) when
 * its entry was cleared while it ran.
 */
export function dedupePending<T>(
  pending: Map<string, Promise<T>>,
  key: string,
  load: (isCurrent: () => boolean) => Promise<T>,
): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing;
  // Assigned synchronously below; the loader only reads it via isCurrent
  // after its first await, when the assignment has completed.
  let task!: Promise<T>;
  // eslint-disable-next-line prefer-const
  task = (async () => {
    try {
      return await load(() => pending.get(key) === task);
    } finally {
      if (pending.get(key) === task) pending.delete(key);
    }
  })();
  pending.set(key, task);
  return task;
}