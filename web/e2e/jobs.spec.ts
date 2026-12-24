import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { buildJob } from "../src/lib/job";
import { readStops, TEMPLATE } from "../src/lib/stopFile";
import { at, click, lookAtGrid, open, save } from "./grid";
import { newPerson } from "./people";

const stop = (ref: string, col: number, row: number, rest = ",,,") =>
  `${ref},${at(col, row)[1]},${at(col, row)[0]},${rest}`;

test("sign in, block an area, run a job, see the result", async ({ page }) => {
  await open(page, await newPerson("admin"));
  const run = Date.now();

  await page.getByRole("link", { name: "Truck types" }).click();
  await page.getByRole("button", { name: "Add truck type" }).click();
  await page.getByLabel("Name").fill(`Tipper ${run}`);
  for (const [label, value] of [["Height", "3.8"], ["Width", "2.5"], ["Length", "9"], ["Weight", "15"]]) {
    await page.getByLabel(label!).fill(value!);
  }
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: new RegExp(`Tipper ${run}`) })).toBeVisible();

  await lookAtGrid(page);
  await page.getByRole("button", { name: "Block an area" }).click();
  for (const [col, row] of [[1.6, 1.6], [2.4, 1.6], [2.4, 2.4], [1.6, 2.4], [1.6, 2.4]]) {
    await click(page, col!, row!);
  }
  await page.getByLabel("Only some").check();
  await page.getByLabel(`Tipper ${run}`).check();
  await save(page, `Market ${run}`);

  await page.getByRole("link", { name: "Jobs" }).click();
  await page.getByRole("link", { name: "New job" }).click();
  await expect(page.locator('.canvas[data-ready="true"]')).toBeVisible();
  const upload = (text: string) =>
    page.getByLabel("CSV or JSON file").setInputFiles({
      name: "stops.csv", mimeType: "text/csv", buffer: Buffer.from(text),
    });
  const header = "ref,lat,lon,load,service_minutes,window_start,window_end";
  await upload([header, stop("Shop A", 3, 1.2), stop("Shop A", 5, 1.2, "ten,,,")].join("\n"));
  await expect(page.getByText("Row 3: load must be a whole number, 0 or more.")).toBeVisible();
  await expect(page.getByText('Row 3: ref "Shop A" is already used in row 2.')).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan routes" })).toBeDisabled();

  await upload([header, stop("Shop A", 3, 1.2, "10,10,9:30 AM,12:00"), stop("Shop B", 2, 2, "5,,,")].join("\n"));
  await expect(page.getByText("stops.csv: 2 stops ready.")).toBeVisible();
  await page.locator(".canvas canvas").first().click({ position: { x: 300, y: 200 } });
  await expect(page.getByLabel("Latitude")).toHaveValue(/^6\.9/);
  await page.getByLabel("Latitude").fill(String(at(5, 2)[1]));
  await page.getByLabel("Longitude").fill(String(at(5, 2)[0]));
  await page.getByRole("combobox", { name: "Type" }).selectOption({ label: `Tipper ${run}` });
  await page.getByLabel("Max load").fill("7");
  await expect(page.getByText("1 of 2 stops will be left out")).toBeVisible();
  await page.getByLabel("Max load").fill("1");
  await expect(page.getByText("No stop fits")).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan routes" })).toBeDisabled();
  await page.getByLabel("Max load").fill("100");
  await page.getByRole("button", { name: "Plan routes" }).click();

  await expect(page.getByText(/the plan with restrictions crosses none of the \d+ in force/)).toBeVisible();
  await expect(page.getByText(`Shop B: Inside restricted area: Market ${run}.`)).toBeVisible();
  const planned = page.getByRole("group", { name: "Stops planned" });
  await expect(planned).toContainText("1 of 2");
  await expect(planned).toContainText("2 of 2 without (−1)");
  await page.getByRole("button", { name: /Truck 1 1 stop/ }).click();
  await expect(page.locator(".visits")).toContainText("Shop A09:30");
  await expect(page.locator(".marker.crossing")).toHaveCount(0);
  await expect(page.locator(".marker.left-out")).toHaveCount(1);

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  const csv = readFileSync(await file.path(), "utf8");
  expect(csv).toMatch(/Truck 1,1,Shop A,.*,09:30,/);
  expect(csv).toMatch(/,,Shop B,.*Inside restricted area/);

  await page.getByLabel("Without").check();
  await expect(page.getByText("Trucks must not drive this plan")).toBeVisible();
  await expect(page.locator(".marker.crossing").first()).toBeVisible();

  await page.getByRole("link", { name: "Jobs" }).click();
  await expect(page.getByRole("row", { name: /Planned 1 of 2/ }).first()).toBeVisible();

  await page.getByRole("link", { name: "Restrictions" }).click();
  await page.getByRole("button", { name: new RegExp(`Market ${run}`) }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await expect(page.getByText(`Market ${run}`)).toHaveCount(0);
});

test.describe("reading a stops file", () => {
  const problems = (text: string, name = "a.csv") =>
    readStops(text, name).problems.map((p) => `${p.row}: ${p.problem}`);

  test("the template is valid", () => {
    const { stops, problems: none } = readStops(TEMPLATE, "t.csv");
    expect(none).toEqual([]);
    expect(stops[1]).toEqual({
      row: 3, ref: "Shop 2", location: [79.9729, 6.9147], demand: 5, service_s: 900,
      from: "09:00", to: "12:00",
    });
  });

  test("files saved by a spreadsheet are read", () => {
    const { stops, problems: none } = readStops(
      '\uFEFFRef;Lat;Lon;Window_Start;Window_End\r\n"Shop; one";6.9;79.9;1:05:00 PM;14:30\r\n;;;;\r\n', "a.csv");
    expect(none).toEqual([]);
    expect(stops).toMatchObject([{ ref: "Shop; one", demand: 0, from: "13:05", to: "14:30" }]);
  });

  test("each problem names its row", () => {
    expect(problems("ref,lat\nA,6.9")).toEqual(['null: The column "lon" is missing']);
    expect(problems("ref,lat,lon,demnd\nA,6.9,79.9,1")[0]).toContain('"demnd" is not known');
    expect(problems("ref,lat,lon\n")).toEqual(["null: The file has no stops"]);
    expect(problems([
      "ref,lat,lon,load,service_minutes,window_start,window_end",
      ",6.9,79.9,,,,", "A,79.9,6.9,,,,", "B,51.5,-0.1,,,,", "C,x,79.9,,,,", "D,6.9,79.9,1.5,-1,,",
      "E,6.9,79.9,,,25:00,", "F,6.9,79.9,,,09:00,",
    ].join("\n"))).toEqual([
      "2: ref is empty",
      "3: lat and lon are swapped",
      "4: this place is outside Sri Lanka",
      "5: lat and lon must both be numbers",
      "6: load must be a whole number, 0 or more",
      "6: the service time must be a number, 0 or more",
      '7: window_start "25:00" is not a time like 09:30',
      "8: fill in both window_start and window_end, or neither",
    ]);
  });

  test("JSON in the API's format is read", () => {
    const good = { ref: "A", location: [79.9, 6.9], demand: 3, service_s: 60,
      window: ["2027-01-05T09:00:00+05:30", "2027-01-05T10:00:00+05:30"] };
    expect(readStops(JSON.stringify({ stops: [good] }), "a.json")).toMatchObject({
      problems: [], stops: [{ ref: "A", demand: 3, from: good.window[0] }] });
    expect(problems("{", "a.json")).toEqual(["null: This is not a valid JSON file"]);
    expect(problems(JSON.stringify([{ ...good, window: ["09:00", "10:00"] }, 5]), "a.json")).toEqual([
      "1: window must be two times with a time zone, like 2027-01-05T09:00:00+05:30",
      "2: this is not a stop",
    ]);
  });

  test("windows follow the shift, also overnight", () => {
    const windows = (shiftStart: string, shiftEnd: string, ...times: [string, string][]) => {
      const { job, problems: found } = buildJob(
        { date: "2027-01-31", shiftStart, shiftEnd, depot: [79.9, 6.9], trucks: [
          { key: 1, ref: "T", typeId: "t", capacity: 1 }] },
        times.map(([from, to], i) => ({
          row: i + 2, ref: `S${i}`, location: [79.9, 6.9], demand: 0, service_s: 0, from, to })));
      return { shift: job.vehicles[0]!.shift, found: found.map((p) => p.row),
        windows: job.stops.map((s) => s.window!.map((t) => t.slice(8, 16)).join(" ")) };
    };
    expect(windows("08:00", "18:00", ["09:00", "10:00"], ["11:00", "10:00"])).toMatchObject({
      found: [3], shift: ["2027-01-31T08:00:00+05:30", "2027-01-31T18:00:00+05:30"] });
    expect(windows("20:00", "06:00", ["21:00", "23:00"], ["23:00", "02:00"], ["23:00", "07:00"], ["01:00", "05:00"]))
      .toEqual({
        found: [], shift: ["2027-01-31T20:00:00+05:30", "2027-02-01T06:00:00+05:30"],
        windows: ["31T21:00 31T23:00", "31T23:00 01T02:00", "31T23:00 01T07:00", "01T01:00 01T05:00"] });
  });
});
