import Papa from "papaparse";

/** A stop from an uploaded file. `from` and `to` are "HH:MM" on the job's date, or ISO times. */
export type FileStop = {
  row: number;
  ref: string;
  location: [number, number];
  demand: number;
  service_s: number;
  from: string | null;
  to: string | null;
};
export type RowProblem = { row: number | null; problem: string };
export type StopFile = { stops: FileStop[]; problems: RowProblem[] };

const COLUMNS = ["ref", "lat", "lon", "load", "service_minutes", "window_start", "window_end"];
const REQUIRED = ["ref", "lat", "lon"];
const SRI_LANKA = { lat: [5.7, 10], lon: [79.3, 82.1] } as const;
const MAX_LOAD = 2 ** 31 - 1;

export const TEMPLATE = [
  COLUMNS.join(","),
  "Shop 1,6.9271,79.8612,10,10,,",
  "Shop 2,6.9147,79.9729,5,15,09:00,12:00",
  "",
].join("\r\n");

export function readStops(text: string, fileName: string): StopFile {
  const file = /\.json$/i.test(fileName) ? readJson(text) : readCsv(text);
  const seen = new Map<string, number>();
  for (const stop of file.stops) {
    const first = seen.get(stop.ref);
    if (first !== undefined) {
      file.problems.push({ row: stop.row, problem: `ref "${stop.ref}" is already used in row ${first}` });
    } else seen.set(stop.ref, stop.row);
  }
  if (!file.stops.length && !file.problems.length) {
    file.problems.push({ row: null, problem: "The file has no stops" });
  }
  file.problems.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  return file;
}

function readCsv(text: string): StopFile {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (name) => name.trim().toLowerCase(),
  });
  const columns = parsed.meta.fields ?? [];
  const missing = REQUIRED.filter((name) => !columns.includes(name));
  const unknown = columns.filter((name) => name && !COLUMNS.includes(name));
  if (missing.length || unknown.length) {
    return {
      stops: [],
      problems: [
        ...missing.map((name) => `The column "${name}" is missing`),
        ...unknown.map((name) => `The column "${name}" is not known. Use the names in the template`),
      ].map((problem) => ({ row: null, problem })),
    };
  }
  const problems: RowProblem[] = parsed.errors
    .filter((e) => e.code !== "UndetectableDelimiter")
    .map((e) => ({ row: e.row === undefined ? null : e.row + 2, problem: e.message }));
  const stops: FileStop[] = [];
  parsed.data.forEach((cells, i) => {
    const row = i + 2; // as a spreadsheet numbers them, below the header
    const cell = (name: string) => (cells[name] ?? "").trim();
    const time = (name: string) => {
      const value = cell(name);
      const found = value ? readTime(value) : null;
      if (value && !found) bad(`${name} "${value}" is not a time like 09:30`);
      return found;
    };
    const bad = (problem: string) => problems.push({ row, problem });
    add(stops, bad, row, {
      ref: cell("ref"),
      lat: readNumber(cell("lat")),
      lon: readNumber(cell("lon")),
      demand: cell("load") ? readNumber(cell("load")) : 0,
      service_s: cell("service_minutes") ? Math.round(readNumber(cell("service_minutes")) * 60) : 0,
      from: time("window_start"),
      to: time("window_end"),
    });
  });
  return { stops, problems };
}

/** The API's own format: a list of stops, or an object with a "stops" list. */
function readJson(text: string): StopFile {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return { stops: [], problems: [{ row: null, problem: "This is not a valid JSON file" }] };
  }
  const list = Array.isArray(data) ? data : data?.stops;
  if (!Array.isArray(list)) {
    return { stops: [], problems: [{ row: null, problem: 'The file has no "stops" list' }] };
  }
  const problems: RowProblem[] = [];
  const stops: FileStop[] = [];
  list.forEach((item, i) => {
    const row = i + 1;
    const bad = (problem: string) => problems.push({ row, problem });
    if (typeof item !== "object" || item === null) return bad("this is not a stop");
    const number = (value: unknown) => (typeof value === "number" ? value : NaN);
    const window = item.window ?? [null, null];
    const isTime = (value: unknown) =>
      typeof value === "string" && /T.*(Z|[+-]\d\d:?\d\d)$/.test(value) && !isNaN(Date.parse(value));
    if (item.window != null &&
      !(Array.isArray(window) && window.length === 2 && window.every(isTime))) {
      return bad("window must be two times with a time zone, like 2027-01-05T09:00:00+05:30");
    }
    add(stops, bad, row, {
      ref: typeof item.ref === "string" ? item.ref.trim() : "",
      lat: number(item.location?.[1]),
      lon: number(item.location?.[0]),
      demand: item.demand === undefined ? 0 : number(item.demand),
      service_s: item.service_s === undefined ? 0 : number(item.service_s),
      from: window[0],
      to: window[1],
    });
  });
  return { stops, problems };
}

type Values = Omit<FileStop, "row" | "location"> & { lat: number; lon: number };

function add(stops: FileStop[], bad: (problem: string) => void, row: number, v: Values) {
  if (!v.ref) bad("ref is empty");
  const inside = (value: number, [low, high]: readonly [number, number]) => value >= low && value <= high;
  if (isNaN(v.lat) || isNaN(v.lon)) bad("lat and lon must both be numbers");
  else if (!inside(v.lat, SRI_LANKA.lat) || !inside(v.lon, SRI_LANKA.lon)) {
    const swapped = inside(v.lon, SRI_LANKA.lat) && inside(v.lat, SRI_LANKA.lon);
    bad(swapped ? "lat and lon are swapped" : "this place is outside Sri Lanka");
  }
  if (!Number.isInteger(v.demand) || v.demand < 0 || v.demand > MAX_LOAD) {
    bad("load must be a whole number, 0 or more");
  }
  if (!Number.isInteger(v.service_s) || v.service_s < 0 || v.service_s > 7 * 24 * 3600) {
    bad("the service time must be a number, 0 or more");
  }
  if (Boolean(v.from) !== Boolean(v.to)) bad("fill in both window_start and window_end, or neither");
  const { lat, lon, ...rest } = v;
  stops.push({ row, location: [lon, lat], ...rest });
}

const readNumber = (value: string) => (/^-?\d+(\.\d+)?$/.test(value) ? Number(value) : NaN);

/** Spreadsheets rewrite 09:30 as 9:30, 9:30:00 or 9:30 AM. */
function readTime(value: string): string | null {
  const found = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?$/i.exec(value);
  if (!found) return null;
  let hour = Number(found[1]);
  const half = found[3]?.toLowerCase();
  if (half && (hour < 1 || hour > 12)) return null;
  if (half) hour = (hour % 12) + (half === "pm" ? 12 : 0);
  if (hour > 23 || Number(found[2]) > 59) return null;
  return `${String(hour).padStart(2, "0")}:${found[2]}`;
}
