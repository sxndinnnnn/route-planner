import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";

const { API_URL, SECRET_KEY } = process.env as Record<string, string>;
export const PASSWORD = crypto.randomUUID(); // a new one each run

export const authAdmin = (path: string, body: unknown) =>
  fetch(`${API_URL}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: SECRET_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export async function newPerson(role: "admin" | "planner"): Promise<string> {
  const email = `${role}-${Date.now()}@example.com`;
  const made = await authAdmin("admin/users", { email, password: PASSWORD, email_confirm: true });
  const { id } = await made.json();
  execFileSync("docker", ["exec", "supabase_db_route-planner", "psql", "-qU", "postgres", "-v",
    "ON_ERROR_STOP=1", "-c", `update profiles set role='${role}' where user_id='${id}'`]);
  return email;
}

export async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
