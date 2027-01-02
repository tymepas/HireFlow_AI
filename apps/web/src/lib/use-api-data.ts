"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiRequestError } from "@/lib/api-client";

export const errorMessage = (error: unknown) =>
  error instanceof ApiRequestError ? error.message : "Something went wrong. Try again.";

export type ApiData<T> =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

/**
 * Loads data and keeps showing it while it reloads. Wrap `load` in useCallback: a
 * new function starts again from the loading state.
 */
export function useApiData<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<{ load: () => Promise<T>; value: ApiData<T> } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    load()
      .then((data) => {
        if (current) setResult({ load, value: { status: "ready", data } });
      })
      .catch((error: unknown) => {
        if (current) setResult({ load, value: { status: "error", message: errorMessage(error) } });
      });
    return () => {
      current = false;
    };
  }, [load, version]);

  const reload = useCallback(() => setVersion((count) => count + 1), []);
  const value: ApiData<T> = result?.load === load ? result.value : { status: "loading" };
  return { ...value, reload };
}
