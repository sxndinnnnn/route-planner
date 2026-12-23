import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { Card, Notice } from "../components";
import { clock, day, download, duration, km, toCsv, type JobDetail, type Variant } from "../lib/job";
import { useLoad } from "../lib/useLoad";
import { PlanMap, type MapMarker, type MapRoute } from "../map/PlanMap";

// Red is kept for restrictions.
const COLOURS = ["#1f6fb5", "#2a8a4a", "#8446b0", "#b35c00", "#00808a", "#a8327e", "#6b5a1e", "#3d4a9c"];

export default function JobResult() {
  const { id } = useParams();
  const { data: job, error, reload } = useLoad<JobDetail>(`/jobs/${id}`);
  if (error) {
    return (
      <Card title="This job could not be opened">
        <Notice kind="error">{error.message}</Notice>
        <div className="actions">
          <button onClick={reload}>Try again</button>
          <Link to="/jobs">All jobs</Link>
        </div>
      </Card>
    );
  }
  if (!job) return <Card title="Loading job…" />;
  if (!job.summary) {
    return (
      <Card title="This job failed">
        <Notice kind="error">{job.error}</Notice>
        <Link to="/jobs/new">Start a new job</Link>
      </Card>
    );
  }
  return <Result job={job} summary={job.summary} />;
}

function Result({ job, summary }: { job: JobDetail; summary: NonNullable<JobDetail["summary"]> }) {
  const [variant, setVariant] = useState<Variant>("restricted");
  const [open, setOpen] = useState<string | null>(null);

  const colours = useMemo(() => new Map(
    job.input.vehicles.map((vehicle, i) => [vehicle.ref, COLOURS[i % COLOURS.length]!]),
  ), [job]);
  const routes = useMemo(() => job.routes.filter((r) => r.variant === variant), [job, variant]);
  const lines = useMemo<MapRoute[]>(() => routes.map((route) => ({
    ref: route.vehicle_ref, colour: colours.get(route.vehicle_ref)!, geometry: route.geometry,
  })), [routes, colours]);
  const zones = useMemo(() => job.restrictions_snapshot.map((r) => ({ ...r, active: true })), [job]);

  const plan = summary[variant];
  const markers = useMemo<MapMarker[]>(() => {
    const places = new Map(job.input.stops.map((stop) => [stop.ref, stop.location]));
    const depots = new Map(job.input.vehicles.flatMap((v) => [v.start, v.end]).map((p) => [p.join(), p]));
    return [
      ...[...depots].map(([key, location]) => ({
        key, kind: "depot" as const, location, label: "D", title: "Depot",
      })),
      ...routes.flatMap((route) => route.stops.map((stop, i) => ({
        key: stop.ref, kind: "stop" as const, location: places.get(stop.ref)!, label: String(i + 1),
        title: `${stop.ref}, ${route.vehicle_ref}`, colour: colours.get(route.vehicle_ref),
        ref: route.vehicle_ref,
      }))),
      ...plan.unassigned.map((stop) => ({
        key: stop.ref, kind: "left-out" as const, location: places.get(stop.ref)!, label: "×",
        title: `${stop.ref}: ${stop.reason}`,
      })),
      ...routes.flatMap((route) => route.violations.map((v, i) => ({
        key: `${route.vehicle_ref} ${i}`, kind: "crossing" as const, location: v.location, label: "!",
        title: `${route.vehicle_ref} crosses ${v.restriction_name}`, ref: route.vehicle_ref,
      }))),
    ];
  }, [job, routes, plan, colours]);

  const safe = summary.restricted;
  const free = summary.baseline;
  const total = job.stops.length;
  const crossings = routes.flatMap((route) =>
    route.violations.map((v) => `${route.vehicle_ref} crosses ${v.restriction_name}`));
  const idle = job.input.vehicles
    .map((v) => v.ref)
    .filter((ref) => !routes.some((r) => r.vehicle_ref === ref) &&
      !plan.unusable_vehicles.some((v) => v.ref === ref));
  const sameStops = safe.unassigned.map((s) => s.ref).sort().join("\n") ===
    free.unassigned.map((s) => s.ref).sort().join("\n");
  const name = `routes-${job.input.vehicles[0]!.shift[0].slice(0, 10)}`;

  return (
    <div className="split wide">
      <section className="panel" aria-label="Job result">
        <div className="panel-body">
          <h1>Routes for {day(job.input.vehicles[0]!.shift[0])}</h1>
          {safe.violation_count > 0 ? (
            <Notice kind="error">
              Do not use the plan with restrictions as it is: it crosses one {times(safe.violation_count)}. Look
              for the “!” marks on the map.
            </Notice>
          ) : safe.unassigned.length === total ? (
            <Notice kind="error">No routes could be planned. The reasons are below.</Notice>
          ) : (
            <Notice kind="info">
              Checked: the plan with restrictions crosses none of the {job.restrictions_snapshot.length} in force.
            </Notice>
          )}

          <table className="compare">
            <thead>
              <tr>
                <td /><th className="number">With restrictions</th>
                <th className="number">Without</th><th className="number">Difference</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Distance</th>
                <td className="number">{km(safe.distance_m)}</td>
                <td className="number">{km(free.distance_m)}</td>
                <td className="number">{signed(safe.distance_m - free.distance_m, km)}</td>
              </tr>
              <tr>
                <th scope="row">Driving time</th>
                <td className="number">{duration(safe.duration_s)}</td>
                <td className="number">{duration(free.duration_s)}</td>
                <td className="number">{signed(safe.duration_s - free.duration_s, duration)}</td>
              </tr>
              <tr>
                <th scope="row">Stops planned</th>
                <td className="number">{total - safe.unassigned.length} of {total}</td>
                <td className="number">{total - free.unassigned.length} of {total}</td>
                <td className="number">{signed(free.unassigned.length - safe.unassigned.length, String)}</td>
              </tr>
              <tr>
                <th scope="row">Crossings</th>
                <td className="number">{safe.violation_count}</td>
                <td className="number">{free.violation_count}</td>
                <td className="number">{signed(safe.violation_count - free.violation_count, String)}</td>
              </tr>
            </tbody>
          </table>
          {!sameStops && (
            <p className="hint">The two plans visit different stops, so their distances do not compare directly.</p>
          )}

          <fieldset className="switch">
            <legend>Show on the map</legend>
            {(["restricted", "baseline"] as const).map((choice) => (
              <label key={choice}>
                <input type="radio" name="variant" checked={variant === choice}
                  onChange={() => { setVariant(choice); setOpen(null); }} />
                {choice === "restricted" ? "With restrictions" : "Without"}
              </label>
            ))}
          </fieldset>
          {variant === "baseline" && (
            <Notice kind="error">For comparison only. Trucks must not drive this plan.</Notice>
          )}
          {crossings.length > 0 && (
            <details open={variant === "restricted"}>
              <summary>{crossings.length} {crossings.length === 1 ? "crossing" : "crossings"}</summary>
              <ul>{crossings.map((text, i) => <li key={i}>{text}</li>)}</ul>
            </details>
          )}

          {plan.unusable_vehicles.length > 0 && (
            <div className="notice error">
              <strong>Trucks that could not be used</strong>
              <ul>{plan.unusable_vehicles.map((v) => <li key={v.ref}>{v.ref}: {v.reason}</li>)}</ul>
            </div>
          )}
          {plan.unassigned.length > 0 && (
            <div className="notice error">
              <strong>Stops not planned</strong>
              <ul>{plan.unassigned.map((s) => <li key={s.ref}>{s.ref}: {s.reason}</li>)}</ul>
            </div>
          )}

          <ul className="list">
            {routes.map((route) => {
              const isOpen = open === route.vehicle_ref;
              return (
                <li key={route.vehicle_ref} className={isOpen ? "picked" : ""}>
                  <button className="row" aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : route.vehicle_ref)}>
                    <span>
                      <i className="swatch" style={{ background: colours.get(route.vehicle_ref) }} />
                      {route.vehicle_ref}
                    </span>
                    <span className="tag">
                      {route.stops.length} {route.stops.length === 1 ? "stop" : "stops"} · {km(route.distance_m)} · {duration(route.duration_s)}
                    </span>
                  </button>
                  {isOpen && (
                    <ol className="visits">
                      {route.stops.map((stop) => (
                        <li key={stop.ref}>
                          {stop.ref}
                          <span>
                            {clock(stop.arrival)}
                            {stop.wait_s >= 60 && `, waits ${duration(stop.wait_s)}`}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ul>
          {idle.length > 0 && <p className="hint">Not needed: {idle.join(", ")}</p>}

          <div className="actions">
            <button onClick={() => download(`${name}.csv`, toCsv(job), "text/csv;charset=utf-8")}>
              Export CSV
            </button>
            <button className="quiet"
              onClick={() => download(`${name}.json`, JSON.stringify(job, null, 2), "application/json")}>
              Export JSON
            </button>
          </div>
          <p className="hint">
            The CSV holds the plan with restrictions. The JSON file holds both plans.
            {job.tiles_date && ` Road data from ${day(job.tiles_date)}.`}
          </p>
        </div>
      </section>
      <PlanMap restrictions={zones} routes={lines} markers={markers} highlighted={open} fitKey={job.id} />
    </div>
  );
}

const times = (count: number) => (count === 1 ? "once" : `${count} times`);

function signed(value: number, show: (value: number) => string): string {
  const text = show(Math.abs(value));
  if (text === show(0)) return "none";
  return `${value > 0 ? "+" : "−"}${text}`;
}
