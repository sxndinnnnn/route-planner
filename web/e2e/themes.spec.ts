import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { JobDetail, JobRow } from "../src/lib/job";
import type { Restriction, VehicleType } from "../src/lib/types";
import { at, STYLE } from "./grid";
import { newPerson, PASSWORD, signIn } from "./people";

// Made-up data, so every page is full and looks the same on each run.
const TRUCK: VehicleType = {
  id: "t1", name: "14.5ft lorry", height_m: 3.1, width_m: 2.2, length_m: 6.5, weight_t: 7.5, active: true };
const RESTRICTIONS: Restriction[] = [true, false].map((active, i) => ({
  id: `r${i}`, name: `Low bridge ${i + 1}`, reason: "Height limit", shape: "circle", radius_m: 300,
  geometry: { type: "Point", coordinates: [...at(4 + i * 3, 4)] }, cuts: [], cuts_outdated: false,
  blocks_all_types: i === 0, vehicle_type_ids: i === 0 ? [] : ["t1"], active, valid_from: null, valid_to: null,
}));
const place = (col: number, row: number): [number, number] => [...at(col, row)];
const total = { distance_m: 14600, duration_s: 900, violation_count: 0, unusable_vehicles: [] };
const time = (clock: string) => `2027-01-05T${clock}:00+05:30`;
const route = (variant: "restricted" | "baseline", n: number): JobDetail["routes"][number] => ({
  variant, vehicle_ref: `Truck ${n}`, distance_m: 7300, duration_s: 450,
  stops: [{ ref: `Shop ${n}`, arrival: time(`${String(8 + 2 * n).padStart(2, "0")}:10`), wait_s: 0 }],
  geometry: { type: "LineString", coordinates: [place(5, 5), place(5 + n, 7), place(5, 5)] },
  violations: variant === "baseline" && n === 1
    ? [{ restriction_name: "Low bridge 1", location: place(4, 4), length_m: 20 }] : [],
});
const JOB: JobDetail = {
  id: "j1", created_at: time("07:00"), status: "done", error: null, tiles_date: null,
  input: {
    vehicles: [1, 2, 3].map((n) => ({ ref: `Truck ${n}`, vehicle_type_id: "t1", capacity: 10, start: place(5, 5),
      end: place(5, 5), shift: [time("08:00"), time("18:00")] })),
    stops: [1, 2, 3].map((n) => ({ ref: `Shop ${n}`, location: place(5 + n, 7), demand: 1, service_s: 600, window: null })),
  },
  restrictions_snapshot: RESTRICTIONS.slice(0, 1),
  summary: {
    restricted: { ...total, unassigned: [{ ref: "Shop 3", code: "x", reason: "Inside restricted area: Low bridge 1." }] },
    baseline: { ...total, distance_m: 13300, violation_count: 1, unassigned: [] },
  },
  stops: [1, 2, 3].map((n) => ({ ref: `Shop ${n}`, lat: 6.9, lon: 79.9, demand: 1,
    status: n === 3 ? "unassigned" : "assigned", unassigned_reason: null })),
  routes: [route("restricted", 1), route("restricted", 2), route("baseline", 1), route("baseline", 2)],
};
const JOBS: JobRow[] = (["done", "flagged", "failed"] as const).map((status, i) => ({
  id: `j${i + 1}`, created_at: time("07:00"), status, error: null, shift_start: time("08:00"),
  stops: [{ count: 3 }], unassigned: [], distance_m: 14600, duration_s: 900 }));

async function mock(page: Page) {
  await page.route("https://tiles.openfreemap.org/**", (r) => r.fulfill({ json: STYLE }));
  for (const [path, json] of Object.entries({
    "/api/restrictions": RESTRICTIONS, "/api/vehicle-types": [TRUCK, { ...TRUCK, id: "t2", name: "Van", active: false }],
    "/api/jobs": JOBS, "/api/jobs/j1": JOB,
  })) await page.route(`**${path}`, (r) => r.fulfill({ json }));
}

async function check(page: Page, theme: string, name: string) {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.waitForTimeout(1000); // let the entrance animations finish
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  const spill = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect.soft(spill, `${name} is wider than the screen`).toBeLessThanOrEqual(0);
  // The map library's own controls are not ours to fix.
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .exclude(".maplibregl-map").analyze();
  expect.soft(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target} ${n.any[0]?.message ?? ""}`)),
    name).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  for (const [size, viewport] of Object.entries({
    desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 },
  })) {
    test(`every page works in the ${theme} theme on a ${size}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme });
      await mock(page);
      const look = (name: string) => check(page, theme, `${size}-${theme}-${name}`);

      await page.goto("/");
      await look("landing");
      await page.locator(".proof").scrollIntoViewIfNeeded();
      await look("landing-end");
      await page.goto("/forgot-password");
      await look("forgot");
      await page.goto("/login");
      await look("login");
      await signIn(page, await newPerson("admin"), PASSWORD);

      await page.getByRole("button", { name: /Low bridge 1/ }).click();
      await look("restrictions");
      await page.getByRole("button", { name: "Block a circle" }).click();
      await look("restriction-form");
      await page.goto("/jobs");
      await expect(page.getByRole("row", { name: /Crosses a restriction/ })).toBeVisible();
      await look("jobs");
      await page.goto("/jobs/new");
      await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
      await look("new-job");
      await page.goto("/jobs/j1");
      await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
      await page.getByRole("button", { name: /Truck 1 1 stop/ }).click();
      await expect(page.getByTitle("Shop 2, Truck 2")).toHaveCSS("opacity", "0.3"); // the other truck fades
      await look("result");
      await page.getByLabel("Without").check();
      await look("result-without");
      await page.goto("/truck-types");
      await expect(page.getByRole("row", { name: /14.5ft/ })).toBeVisible();
      await look("truck-types");
      await page.getByRole("button", { name: "Add truck type" }).click();
      await look("truck-type-form");
    });
  }
}

test("the theme can be switched, and is remembered", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await mock(page);
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" }); // the device changes by itself
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Use the light theme" }).click();
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
  await signIn(page, await newPerson("planner"), PASSWORD);

  // The switch changes the street map too.
  const styles: string[] = [];
  page.on("request", (r) => r.url().includes("/styles/") && styles.push(r.url()));
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
  await page.getByRole("button", { name: "Use the dark theme" }).click();
  await expect.poll(() => styles.at(-1)).toMatch(/dark$/);
});

test("nothing moves for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await page.locator(".slide").first().evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
});

test("restrictions can be searched, and a truck picked from the timeline", async ({ page }) => {
  await mock(page);
  await page.goto("/login");
  await signIn(page, await newPerson("planner"), PASSWORD);
  const search = page.getByRole("searchbox", { name: "Search restrictions" });
  await search.fill("14.5FT");
  await expect(page.getByRole("button", { name: /Low bridge/ })).toHaveText([/Low bridge 2/]);
  await search.fill("nothing like this");
  await expect(page.getByText("No restriction matches that search.")).toBeVisible();

  await page.goto("/jobs/j1");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByText("08:00")).toBeVisible();
  await timeline.getByRole("button", { name: "Truck 2" }).click();
  await expect(page.locator(".visits")).toContainText("Shop 212:10");
});
