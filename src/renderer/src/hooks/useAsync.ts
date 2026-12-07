import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseAsyncResult<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Load data asynchronously on mount and whenever `deps` change; `refresh`
 * re-runs the loader on demand. Results from superseded runs (changed deps,
 * a refresh, or an unmounted component) are discarded, so a slow stale
 * response can never overwrite a newer one.
 */
export function useAsync<T>(
  loader: () => Promise<T>,
  deps: readonly unknown[] = [],
): UseAsyncResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const runRef = useRef(0);

  useEffect(() => {
    const run = ++runRef.current;
    let active = true;
    setLoading(true);
    setError(null);
    loader().then(
      (result) => {
        if (!active || run !== runRef.current) return;
        setData(result);
        setLoading(false);
      },
      (cause: unknown) => {
        if (!active || run !== runRef.current) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
    // The loader closure is rebuilt on every render; `deps` decides re-runs.
  }, [...deps, attempt]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, loading, error, refresh };
}
