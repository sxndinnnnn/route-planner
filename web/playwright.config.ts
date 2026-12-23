import { execFileSync } from "node:child_process";
import { defineConfig } from "@playwright/test";

// Needs the local Supabase:  npx supabase start
const out = execFileSync("npx", ["--yes", "supabase", "status", "-o", "json"], {
  cwd: "..",
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
const status = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
const { API_URL, PUBLISHABLE_KEY, SECRET_KEY, MAILPIT_URL } = status;
if (!API_URL.startsWith("http://127.0.0.1:")) throw new Error("These tests only run locally.");
Object.assign(process.env, { API_URL, SECRET_KEY, MAILPIT_URL });

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:5173",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: [
    {
      command: "uv run uvicorn app.main:app --port 8000",
      cwd: "../api",
      url: "http://127.0.0.1:8000/api/restrictions",
      env: { SUPABASE_URL: API_URL, SUPABASE_ANON_KEY: PUBLISHABLE_KEY },
    },
    {
      command: "npm run dev",
      url: "http://127.0.0.1:5173",
      env: { VITE_SUPABASE_URL: API_URL, VITE_SUPABASE_ANON_KEY: PUBLISHABLE_KEY },
    },
  ],
});
