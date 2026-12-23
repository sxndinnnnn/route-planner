import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

/** Load a list once, with a way to load it again. The old data stays up while reloading. */
export function useLoad<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError(undefined);
    } catch (problem) {
      setError(problem as Error);
    }
  }, [path]);
  useEffect(() => void reload(), [reload]);
  return { data, error, reload };
}
