"use client";

import { useCallback, useRef, useState } from "react";

const EMPTY: ReadonlySet<string> = new Set();

/**
 * Keyed busy-state for async UI actions. Replaces hand-rolled
 * useState<boolean> + setBusy(true)/finally pairs: `run` guards
 * re-entry per key and always clears the flag, while each call site
 * keeps its own toast/refresh/close semantics inside the task.
 * Navigation-driven pending states (useTransition) stay separate.
 */
export function useBusyAction() {
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(EMPTY);
  const active = useRef<Set<string>>(new Set());

  const isBusy = useCallback(
    (key: string) => busyKeys.has(key),
    [busyKeys],
  );
  const isBusyAny = useCallback(
    (keys: readonly string[]) => keys.some((key) => busyKeys.has(key)),
    [busyKeys],
  );
  const run = useCallback(async <T,>(
    key: string,
    task: () => Promise<T>,
  ): Promise<T | undefined> => {
    if (active.current.has(key)) return undefined;
    active.current.add(key);
    setBusyKeys(new Set(active.current));
    try {
      return await task();
    } finally {
      active.current.delete(key);
      setBusyKeys(new Set(active.current));
    }
  }, []);

  return { run, isBusy, isBusyAny, busyKeys };
}