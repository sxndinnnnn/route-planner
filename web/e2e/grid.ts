import { expect, type Page } from "@playwright/test";
import { PASSWORD, signIn } from "./people";

// The made-up grid (api/tests/synthetic.py): 500 m blocks from [79.90, 6.90].
export const at = (col: number, row: number) => [79.9 + col * 0.004526, 6.9 + row * 0.004521] as const;

// A blank map, so the test needs no internet.
export const STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#eee" } }],
};

/** Screen position of a grid point, worked out from the view in the address. */
export async function onScreen(page: Page, col: number, row: number) {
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
export async function click(page: Page, col: number, row: number) {
  await page.mouse.move(...(await onScreen(page, col, row)), { steps: 4 });
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(60);
}
export async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.waitForTimeout(900); // the map is still moving to the shape
  await page.mouse.move(...(await onScreen(page, ...from)), { steps: 4 });
  await page.mouse.down();
  await page.mouse.move(...(await onScreen(page, ...to)), { steps: 12 });
  await page.waitForTimeout(60);
  await page.mouse.up();
}

export async function open(page: Page, email: string) {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.fulfill({ json: STYLE }));
  await page.goto("/login");
  await signIn(page, email, PASSWORD);
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
}
export async function lookAtGrid(page: Page) {
  await page.goto(`/#map=13/${at(5, 5)[1]}/${at(5, 5)[0]}`);
  await page.reload();
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
}
export const save = async (page: Page, name: string) => {
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible();
};
