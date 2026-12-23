import { supabase } from "./supabase";

export type Role = "admin" | "planner";
export type Me = { id: string; email: string; full_name: string; role: Role };

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${data.session?.access_token ?? ""}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError("OFFLINE", "The server could not be reached. Check your connection.");
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (response.ok && body !== null) return body as T;
  const problems: { field: string; problem: string }[] = body?.details?.problems ?? [];
  throw new ApiError(
    body?.code ?? "SERVER_ERROR",
    [
      body?.message ?? "Something went wrong on the server. Try again.",
      ...problems.map((p) => `${p.field ? `${p.field}: ` : ""}${p.problem}.`),
    ].join(" "),
  );
}
