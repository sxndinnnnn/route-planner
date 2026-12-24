import { expect, test } from "@playwright/test";
import { at, click, drag, lookAtGrid, open, save } from "./grid";
import { newPerson } from "./people";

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
  // Changing the theme swaps the street map; the drawing must survive it.
  await page.getByRole("button", { name: "Use the dark theme" }).click();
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

test("a line drawn as an outline blocks everything inside", async ({ page }) => {
  await open(page, await newPerson("admin"));
  const name = `Outline ${Date.now()}`;
  await lookAtGrid(page);
  await page.getByRole("button", { name: "Block a road" }).click();
  for (const [col, row] of [[8, 9], [9, 9], [9, 10], [8, 10], [8.03, 9.03], [8.03, 9.03]]) {
    await click(page, col!, row!);
  }
  await expect(page.getByText("everything inside it is blocked")).toBeVisible();

  // The other way round, for a real loop road, and back.
  await page.getByRole("button", { name: "Block only the road along the line" }).click();
  await expect(page.getByText(/Blocks \d+ road segments/)).toBeVisible();
  await save(page, name);
  await expect(page.getByText(/Road, \d+ segments blocked/)).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Block everything inside" }).click();
  const [sent] = await Promise.all([
    page.waitForRequest((request) => request.method() === "PATCH"), save(page, name)]);
  expect(sent.postDataJSON()).toMatchObject({ shape: "polygon", geometry: { type: "Polygon" } });
  await expect(page.getByText("Area · All truck types")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await expect(page.getByText("Area · All truck types")).toBeVisible();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await expect(page.getByText(name)).toHaveCount(0);
});

test("a planner sees restrictions but no way to change them", async ({ page }) => {
  await open(page, await newPerson("planner"));
  await expect(page.getByText("Loading restrictions…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Block/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Truck types" }).click();
  await expect(page.getByRole("heading", { name: "Truck types" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Add|Edit/ })).toHaveCount(0);
});
