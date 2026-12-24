import { Plus, Upload, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Field, Notice } from "../components/ui";
import { api } from "../lib/api";
import { buildJob, download, tomorrow, type JobDetail, type Truck } from "../lib/job";
import { readStops, TEMPLATE, type StopFile } from "../lib/stopFile";
import type { Restriction, VehicleType } from "../lib/types";
import { useLoad } from "../lib/useLoad";
import { PlanMap, type MapMarker } from "../map/PlanMap";

const MAX_PROBLEMS_SHOWN = 20;

export default function NewJob() {
  const navigate = useNavigate();
  const types = useLoad<VehicleType[]>("/vehicle-types");
  const restrictions = useLoad<Restriction[]>("/restrictions");
  const [file, setFile] = useState<StopFile & { name: string; loaded: number }>();
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [date, setDate] = useState(tomorrow);
  const [shiftStart, setShiftStart] = useState("08:00");
  const [shiftEnd, setShiftEnd] = useState("18:00");
  const [trucks, setTrucks] = useState<Truck[]>([{ key: 1, ref: "Truck 1", typeId: "", capacity: null }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const usable = types.data?.filter((type) => type.active) ?? [];
  const depot = useMemo<[number, number] | null>(
    () => (lat && lon ? [Number(lon), Number(lat)] : null), [lat, lon],
  );
  const built = file && buildJob(
    { date, shiftStart, shiftEnd, depot: depot ?? [0, 0], trucks }, file.stops,
  );
  const problems = file ? [...file.problems, ...built!.problems] : [];

  const largest = trucks.every((truck) => truck.capacity !== null)
    ? Math.max(...trucks.map((truck) => truck.capacity!)) : null;
  const tooHeavy = largest === null ? [] : (file?.stops ?? []).filter((stop) => stop.demand > largest);

  const active = useMemo(() => restrictions.data?.filter((r) => r.active) ?? [], [restrictions.data]);
  const markers = useMemo<MapMarker[]>(() => [
    ...(file?.stops ?? []).filter((stop) => stop.location.every(Number.isFinite)).map((stop) => ({
      key: String(stop.row), kind: "stop" as const, location: stop.location, label: "", title: stop.ref,
    })),
    ...(depot ? [{ key: "depot", kind: "depot" as const, location: depot, label: "D", title: "Depot" }] : []),
  ], [file, depot]);

  async function choose(picked: File | undefined) {
    if (!picked) return;
    setError("");
    setFile({ ...readStops(await picked.text(), picked.name), name: picked.name, loaded: Date.now() });
  }

  function changeTruck(key: number, part: Partial<Truck>) {
    setTrucks((old) => old.map((truck) => (truck.key === key ? { ...truck, ...part } : truck)));
  }
  function addTruck() {
    setTrucks((old) => {
      const last = old.at(-1)!;
      const names = new Set(old.map((truck) => truck.ref));
      let number = old.length + 1;
      while (names.has(`Truck ${number}`)) number += 1;
      return [...old, { ...last, key: last.key + 1, ref: `Truck ${number}` }];
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!depot) return setError("Click the map to place the depot.");
    setBusy(true);
    setError("");
    try {
      const job = await api<JobDetail>("/optimize", { method: "POST", body: built!.job });
      navigate(`/jobs/${job.id}`);
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="split wide">
      <div className="stage">
        <PlanMap restrictions={active} markers={markers} fitKey={String(file?.loaded)}
          onPick={([x, y]) => { setLon(String(x)); setLat(String(y)); }} />
      </div>
      <section className="panel" aria-label="New job">
        <form onSubmit={submit} className="panel-body">
          <h1>New job</h1>
          <fieldset>
            <legend>1. Stops</legend>
            <label className="drop">
              <Upload size={26} aria-hidden="true" />
              <strong>CSV or JSON file</strong>
              <span>Drop it here, or click to choose</span>
              <input type="file" accept=".csv,.json,text/csv,application/json"
                // Lets the same file be chosen again after it is corrected.
                onClick={(e) => (e.currentTarget.value = "")}
                onChange={(e) => choose(e.target.files?.[0])} />
            </label>
            <button type="button" className="link start"
              onClick={() => download("stops-template.csv", TEMPLATE, "text/csv")}>
              Download the CSV template
            </button>
            {file && problems.length === 0 && (
              <Notice kind="info">{file.name}: {file.stops.length} stops ready.</Notice>
            )}
            {file && problems.length > 0 && (
              <div className="notice error" role="alert">
                <strong>Fix {file.name}, then choose it again:</strong>
                <ul>
                  {problems.slice(0, MAX_PROBLEMS_SHOWN).map((p, i) => (
                    <li key={i}>{p.row === null ? "" : `Row ${p.row}: `}{p.problem}.</li>
                  ))}
                </ul>
                {problems.length > MAX_PROBLEMS_SHOWN && `And ${problems.length - MAX_PROBLEMS_SHOWN} more.`}
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend>2. Depot: click the map, or type it in</legend>
            <div className="pair">
              <Field label="Latitude" required type="number" step="any" min={5.7} max={10} value={lat}
                onChange={(e) => setLat(e.target.value)} />
              <Field label="Longitude" required type="number" step="any" min={79.3} max={82.1} value={lon}
                onChange={(e) => setLon(e.target.value)} />
            </div>
          </fieldset>

          <fieldset>
            <legend>3. Working hours, Sri Lanka time</legend>
            <Field label="Date" required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <div className="pair">
              <Field label="Start" required type="time" value={shiftStart}
                onChange={(e) => setShiftStart(e.target.value)} />
              <Field label={shiftEnd <= shiftStart ? "End (next day)" : "End"} required type="time"
                value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} />
            </div>
          </fieldset>

          <fieldset>
            <legend>4. Trucks</legend>
            {(types.error || restrictions.error) && (
              <Notice kind="error">
                {(types.error ?? restrictions.error)!.message}{" "}
                <button type="button" className="link"
                  onClick={() => { types.reload(); restrictions.reload(); }}>Try again</button>
              </Notice>
            )}
            {types.data && usable.length === 0 && (
              <Notice kind="error">
                There are no truck types in use. An admin can add one on the{" "}
                <Link to="/truck-types">Truck types</Link> page.
              </Notice>
            )}
            {trucks.map((truck, i) => (
              <div key={truck.key} className="truck" role="group" aria-label={`Truck ${i + 1}`}>
                <Field label="Name" required maxLength={100} value={truck.ref}
                  onChange={(e) => changeTruck(truck.key, { ref: e.target.value })} />
                <label className="field">
                  Type
                  <select required value={truck.typeId}
                    onChange={(e) => changeTruck(truck.key, { typeId: e.target.value })}>
                    <option value="">Choose…</option>
                    {usable.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                  </select>
                </label>
                <Field label="Max load" required type="number" min={0} step={1} value={truck.capacity ?? ""}
                  title="The most it can carry, in the same unit as the load column"
                  onChange={(e) => changeTruck(truck.key, {
                    capacity: Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber,
                  })} />
                {trucks.length > 1 && (
                  <button type="button" className="quiet" aria-label={`Remove ${truck.ref}`}
                    onClick={() => setTrucks((old) => old.filter((t) => t.key !== truck.key))}><X size={18} aria-hidden="true" /></button>
                )}
              </div>
            ))}
            <p className="hint">“Max load” is the most one truck carries on the trip, in the same unit as the load column: kg, boxes or pallets.</p>
            <button type="button" className="quiet" onClick={addTruck}><Plus size={18} aria-hidden="true" /> Add another truck</button>
          </fieldset>

          {tooHeavy.length > 0 && (
            <Notice kind="error">
              {tooHeavy.length === file!.stops.length
                ? `No stop fits: every load is more than the largest truck carries (${largest}).`
                : `${tooHeavy.length} of ${file!.stops.length} stops will be left out: their load is more than the largest truck carries (${largest}).`}{" "}
              Raise “Max load” or split the loads in your file.
            </Notice>
          )}
          {error && <Notice kind="error">{error}</Notice>}
          <button disabled={busy || !file || problems.length > 0 || tooHeavy.length === file.stops.length}>
            {busy ? "Planning routes…" : "Plan routes"}
          </button>
          {busy && <Notice kind="info">This can take a minute or two. Keep this page open.</Notice>}
        </form>
      </section>
    </div>
  );
}
