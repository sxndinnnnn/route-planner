import type { LineString } from "geojson";
import Papa from "papaparse";
import type { FileStop, RowProblem } from "./stopFile";
import type { Restriction } from "./types";

export type Variant = "restricted" | "baseline";
export type JobStatus = "done" | "flagged" | "failed";
export type Problem = { ref: string; code: string; reason: string };
export type Violation = {
  restriction_name: string;
  location: [number, number];
  length_m: number;
};

export type JobInput = {
  vehicles: {
    ref: string;
    vehicle_type_id: string;
    capacity: number;
    start: [number, number];
    end: [number, number];
    shift: [string, string];
  }[];
  stops: {
    ref: string;
    location: [number, number];
    demand: number;
    service_s: number;
    window: [string, string] | null;
  }[];
};

export type JobRoute = {
  variant: Variant;
  vehicle_ref: string;
  stops: { ref: string; arrival: string; wait_s: number }[];
  geometry: LineString;
  distance_m: number;
  duration_s: number;
  violations: Violation[];
};

export type JobStop = {
  ref: string;
  lat: number;
  lon: number;
  demand: number;
  status: "assigned" | "unassigned";
  unassigned_reason: string | null;
};

type Totals = {
  distance_m: number;
  duration_s: number;
  violation_count: number;
  unassigned: Problem[];
  unusable_vehicles: Problem[];
};

export type JobDetail = {
  id: string;
  created_at: string;
  status: JobStatus;
  error: string | null;
  tiles_date: string | null;
  input: JobInput;
  restrictions_snapshot: (Pick<Restriction, "id" | "name" | "geometry" | "radius_m" | "cuts">)[];
  summary: Record<Variant, Totals> | null;
  stops: JobStop[];
  routes: JobRoute[];
};

export type JobRow = {
  id: string;
  created_at: string;
  status: JobStatus;
  error: string | null;
  shift_start: string;
  stops: [{ count: number }];
  unassigned: Problem[] | null;
  distance_m: number | null;
  duration_s: number | null;
};

// ------------------------------------------------------------ building a job

const OFFSET = "+05:30"; // Sri Lanka, all year
export const TIME_ZONE = "Asia/Colombo";

export const tomorrow = () =>
  new Date(Date.now() + 24 * 3600_000).toLocaleDateString("en-CA", { timeZone: TIME_ZONE });

export type Truck = { key: number; ref: string; typeId: string; capacity: number | null };
export type JobForm = {
  date: string; // YYYY-MM-DD
  shiftStart: string; // HH:MM
  shiftEnd: string;
  depot: [number, number];
  trucks: Truck[];
};

const moment = (date: string, time: string) => `${date}T${time}:00${OFFSET}`;

function dayAfter(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

/** A shift that ends at or before its start time runs into the next day. */
export function buildJob(form: JobForm, stops: FileStop[]): { job: JobInput; problems: RowProblem[] } {
  const { date, shiftStart, shiftEnd } = form;
  const overnight = shiftEnd <= shiftStart;
  const next = dayAfter(date);
  const problems: RowProblem[] = [];
  const window = (stop: FileStop): [string, string] | null => {
    if (!stop.from || !stop.to) return null;
    if (stop.from.length > 5) {
      if (Date.parse(stop.to) < Date.parse(stop.from)) {
        problems.push({ row: stop.row, problem: "the window ends before it starts" });
      }
      return [stop.from, stop.to];
    }
    // On a night shift, times up to the shift's end belong to the next morning.
    const startDay = overnight && stop.from <= shiftEnd ? next : date;
    let endDay = overnight && stop.to <= shiftEnd ? next : date;
    if (moment(endDay, stop.to) < moment(startDay, stop.from)) {
      if (overnight && endDay === date) endDay = next;
      else problems.push({ row: stop.row, problem: "the window ends before it starts" });
    }
    return [moment(startDay, stop.from), moment(endDay, stop.to)];
  };
  return {
    job: {
      vehicles: form.trucks.map((truck) => ({
        ref: truck.ref.trim(),
        vehicle_type_id: truck.typeId,
        capacity: truck.capacity ?? 0,
        start: form.depot,
        end: form.depot,
        shift: [moment(date, shiftStart), moment(overnight ? next : date, shiftEnd)],
      })),
      stops: stops.map((stop) => ({
        ref: stop.ref,
        location: stop.location,
        demand: stop.demand,
        service_s: stop.service_s,
        window: window(stop),
      })),
    },
    problems,
  };
}

// ------------------------------------------------------------------ showing

export const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { timeZone: TIME_ZONE, dateStyle: "medium" });

/** One line per stop of the plan that keeps to the restrictions, then the stops left out. */
export function toCsv(job: JobDetail): string {
  const stops = new Map(job.stops.map((stop) => [stop.ref, stop]));
  const rows = job.routes
    .filter((route) => route.variant === "restricted")
    .flatMap((route) =>
      route.stops.map((visit, i) => {
        const stop = stops.get(visit.ref)!;
        return {
          truck: route.vehicle_ref, order: i + 1, stop: visit.ref, lat: stop.lat, lon: stop.lon,
          load: stop.demand, date: day(visit.arrival), arrival: clock(visit.arrival),
          wait_minutes: Math.round(visit.wait_s / 60),
          warning: route.violations.length ? "This truck's route crosses a restriction" : "",
          not_planned_because: "",
        };
      }),
    );
  const left = job.stops
    .filter((stop) => stop.status === "unassigned")
    .map((stop) => ({
      truck: "", order: "", stop: stop.ref, lat: stop.lat, lon: stop.lon, load: stop.demand,
      date: "", arrival: "", wait_minutes: "", warning: "",
      not_planned_because: stop.unassigned_reason,
    }));
  // Names come from uploads, so stop spreadsheets from running them as formulas.
  return Papa.unparse([...rows, ...left], { escapeFormulae: true });
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
