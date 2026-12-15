"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { errorMessage } from "@/lib/error-message";

const EMPTY: ReadonlySet<string> = new Set();

export type RunActionOptions = {
  busyKey: string;
  task: () => Promise<void>;
  /** Message shown when the task throws a non-Error value. */
  errorFallback: string;
  /** Runs after the task resolves, before the optional client refresh. */
  onSuccess?: () => void;
  /** "client" refreshes the router after success — for fetch-based
   * handlers whose transport does not revalidate server-side. */
  refresh?: "client" | "none";
  /** Runs on failure before the error toast (e.g. close a dialog). */
  closeOnError?: () => void;
};

/**
 * Keyed busy-state plus a small action runner for async UI actions.
 * Replaces hand-rolled useState<boolean> + try/catch/finally pairs:
 * `run` guards re-entry per key and always clears the flag;
 * `runAction` additionally standardises failure handling (close +
 * error toast) and success ordering (task → onSuccess → refresh).
 * Each call site keeps its own transport semantics: fetch handlers
 * pass refresh:"client", server-action handlers that patch local
 * state pass "none". Navigation-driven pending states
 * (useTransition) stay separate.
 */
export function useBusyAction() {
  const router = useRouter();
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

  const runAction = useCallback(
    async (options: RunActionOptions): Promise<void> => {
      await run(options.busyKey, async () => {
        try {
          await options.task();
          options.onSuccess?.();
          if (options.refresh === "client") router.refresh();
        } catch (e) {
          options.closeOnError?.();
          toast.error(errorMessage(e, options.errorFallback));
        }
      });
    },
    [run, router],
  );

  return { run, runAction, isBusy, isBusyAny, busyKeys };
}