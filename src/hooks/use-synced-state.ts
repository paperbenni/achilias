"use client";

import { useState, type Dispatch, type SetStateAction } from "react";

/**
 * State initialised from a prop-derived value and re-synced when that
 * prop changes, using React's adjust-state-during-render pattern (no
 * stale intermediate render, no effect lag). Use when a server refresh
 * replaces the source object wholesale.
 */
export function useSyncedState<T, S>(
  source: T,
  select: (source: T) => S,
): [S, Dispatch<SetStateAction<S>>] {
  const [value, setValue] = useState(() => select(source));
  const [prevSource, setPrevSource] = useState(source);
  if (source !== prevSource) {
    setPrevSource(source);
    setValue(select(source));
  }
  return [value, setValue];
}