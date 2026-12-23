import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

// The small made-up street grid that the API tests use.
const tiles = join(tmpdir(), "truck-routing-e2e");

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: true,
  use: {
    actionTimeout: 10_000,
    baseURL: "http://127.0.0.1:5173",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: [
    {
      command: `uv run python tests/make_tiles.py "${tiles}" && uv run uvicorn app.main:app --port 8000`,
      cwd: "../api",
      url: "http://127.0.0.1:8000/api/restrictions",
      env: {
        SUPABASE_URL: API_URL,
        SUPABASE_ANON_KEY: PUBLISHABLE_KEY,
        VALHALLA_TILE_PATH: join(tiles, "out", "tiles.tar"),
      },
    },
    {
      command: "npm run build && npx vite preview --host 127.0.0.1 --port 5173 --strictPort",
      url: "http://127.0.0.1:5173",
      env: { VITE_SUPABASE_URL: API_URL, VITE_SUPABASE_ANON_KEY: PUBLISHABLE_KEY },
    },
  ],
});
