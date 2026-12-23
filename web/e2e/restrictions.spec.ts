import { expect, test, type Page } from "@playwright/test";
import { newPerson, PASSWORD, signIn } from "./people";

// The made-up grid (api/tests/synthetic.py): 500 m blocks from [79.90, 6.90].
const at = (col: number, row: number) => [79.9 + col * 0.004526, 6.9 + row * 0.004521] as const;

// A blank map, so the test needs no internet.
const STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#eee" } }],
};

/** Screen position of a grid point, worked out from the view in the address. */
async function onScreen(page: Page, col: number, row: number) {
  const box = (await page.locator(".canvas canvas").first().boundingBox())!;
  const [zoom, lat0, lon0] = /map=([\d.]+)\/([\d.]+)\/([\d.]+)/.exec(page.url())!.slice(1).map(Number);
  const mercator = (lon: number, lat: number) => {
    const size = 512 * 2 ** zoom!;
    const sin = Math.sin((lat * Math.PI) / 180);
    return [((lon + 180) / 360) * size,
      (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size] as const;
  };
  const [cx, cy] = mercator(lon0!, lat0!);
  const [x, y] = mercator(...at(col, row));
  return [box.x + box.width / 2 + x - cx, box.y + box.height / 2 + y - cy] as const;
}
async function click(page: Page, col: number, row: number) {
  await page.mouse.move(...(await onScreen(page, col, row)), { steps: 4 });
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(60);
}
async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.waitForTimeout(900); // the map is still moving to the shape
  await page.mouse.move(...(await onScreen(page, ...from)), { steps: 4 });
  await page.mouse.down();
  await page.mouse.move(...(await onScreen(page, ...to)), { steps: 12 });
  await page.waitForTimeout(60);
  await page.mouse.up();
}

async function open(page: Page, email: string) {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.fulfill({ json: STYLE }));
  await page.goto("/");
  await signIn(page, email, PASSWORD);
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
}
async function lookAtGrid(page: Page) {
  await page.goto(`/#map=13/${at(5, 5)[1]}/${at(5, 5)[0]}`);
  await page.reload();
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
}
const save = async (page: Page, name: string) => {
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible();
};

test("an admin draws, edits, switches off and deletes all three shapes", async ({ page }) => {
  await open(page, await newPerson("admin"));
  const run = Date.now();

  await page.getByRole("link", { name: "Truck types" }).click();
  await page.getByRole("button", { name: "Add truck type" }).click();
  await page.getByLabel("Name").fill(`Lorry ${run}`);
  for (const [label, value] of [["Height", "3.8"], ["Width", "2.5"], ["Length", "9"], ["Weight", "15"]]) {
    await page.getByLabel(label!).fill(value!);
  }
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: new RegExp(`Lorry ${run}.*3\\.8.*In use`) })).toBeVisible();
  await lookAtGrid(page);

  await page.getByRole("button", { name: "Block a road" }).click();
  await click(page, 2, 4);
  await click(page, 5, 4);
  await click(page, 5, 4);
  await expect(page.getByText("Blocks 3 road segments")).toBeVisible();
  await save(page, `Road ${run}`);
  await expect(page.getByText("Road, 3 segments blocked")).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  await drag(page, [5, 4], [4, 4]);
  await expect(page.getByText("Blocks 2 road segments")).toBeVisible();
  await save(page, `Road ${run}`);
  await expect(page.getByText("Road, 2 segments blocked")).toBeVisible();

  await lookAtGrid(page);
  await page.getByRole("button", { name: "Block an area" }).click();
  for (const [col, row] of [[6, 6], [8, 6], [8, 8], [8, 8]]) await click(page, col!, row!);
  await page.getByLabel("Only some").check();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await page.getByLabel(`Lorry ${run}`).check();
  await save(page, `Area ${run}`);
  await expect(page.getByText(`Area · Lorry ${run}`)).toBeVisible();

  await lookAtGrid(page);
  await page.getByRole("button", { name: "Block a circle" }).click();
  await click(page, 3, 7);
  await click(page, 4, 7);
  await expect(page.getByLabel("Radius in metres")).toHaveValue(/^(49\d|50\d)$/);
  await page.getByLabel("Radius in metres").fill("250");
  await save(page, `Circle ${run}`);
  await expect(page.getByText("Circle, 250 m radius")).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Reason").fill("Market days");
  const [moved] = await Promise.all([
    page.waitForRequest((request) => request.method() === "PATCH"),
    drag(page, [3, 7], [3.3, 7]).then(() => save(page, `Round ${run}`)),
  ]);
  const { geometry, radius_m } = moved.postDataJSON();
  expect(geometry.coordinates[0]).toBeCloseTo(at(3.3, 7)[0], 3);
  expect(geometry.coordinates[1]).toBeCloseTo(at(3.3, 7)[1], 3);
  expect(radius_m).toBe(250);
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: `Round ${run} Off` })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: `Round ${run} Off` }).click();
  await expect(page.getByText("Market days")).toBeVisible();
  for (const name of ["Round", "Area", "Road"]) {
    const row = page.getByRole("button", { name: new RegExp(`${name} ${run}`) });
    if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete it" }).click();
    await expect(row).toHaveCount(0);
  }
});

test("a planner sees restrictions but no way to change them", async ({ page }) => {
  await open(page, await newPerson("planner"));
  await expect(page.getByText("Loading restrictions…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Block/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Truck types" }).click();
  await expect(page.getByRole("heading", { name: "Truck types" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Add|Edit/ })).toHaveCount(0);
});
