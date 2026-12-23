import { useState, type FormEvent } from "react";
import { Field, Notice } from "../components";
import type { Draft, LinePreview, VehicleType } from "../lib/types";

export type PreviewState =
  | { status: "none" | "loading" }
  | { status: "ready"; preview: LinePreview }
  | { status: "error"; message: string };

const HINTS = {
  circle: "Click the centre on the map, then click again to set the size.",
  polygon: "Click each corner on the map. Click the last corner again to finish.",
  line: "Click along the road to block, then click the last point again to finish. To block everything inside an outline, end where you began.",
};
const EDIT_HINTS = {
  circle: "Drag the circle to move it. Set its size below.",
  polygon: "Drag the area or its corners. Drag a small dot to add a corner.",
  line: "Drag the points to follow the road. Drag a small dot to add a point.",
};

/** ISO time to the local value a datetime-local input needs, and back. */
function toLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const fromLocal = (value: string) => (value ? new Date(value).toISOString() : null);

type Props = {
  draft: Draft;
  vehicleTypes: VehicleType[];
  preview: PreviewState;
  area: Draft | null; // the same draft as an area, if its line is closed
  onChange: (change: Partial<Draft>) => void;
  onSave: () => Promise<void>;
  onCancel: () => void;
};

export function RestrictionForm({ draft, vehicleTypes, preview, area, onChange, onSave, onCancel }: Props) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const noTypes = !draft.blocks_all_types && draft.vehicle_type_ids.length === 0;
  const canSave =
    !busy && draft.geometry && !noTypes && (draft.shape !== "line" || preview.status === "ready");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  function toggleType(id: string, on: boolean) {
    const others = draft.vehicle_type_ids.filter((other) => other !== id);
    onChange({ vehicle_type_ids: on ? [...others, id] : others });
  }

  return (
    <form onSubmit={submit} className="panel-body">
      <h2>{draft.id ? "Edit restriction" : `New ${draft.shape}`}</h2>
      <Notice kind="info">{(draft.geometry ? EDIT_HINTS : HINTS)[draft.shape]}</Notice>
      {draft.geometry && (
        <button type="button" className="quiet" onClick={() => onChange({ geometry: null, outline: undefined, keepLine: false })}>
          Draw again
        </button>
      )}
      {draft.outline && (
        <Notice kind="info">
          Your line closes, so <strong>everything inside it is blocked</strong>, including roads that
          cross it.{" "}
          <button type="button" className="link" onClick={() => onChange({
            shape: "line", geometry: draft.outline!, outline: undefined, keepLine: true,
          })}>
            Block only the road along the line
          </button>
        </Notice>
      )}
      {area && (
        <div className="notice error" role="status">
          This line closes on itself, but only the road along it is blocked, not the area inside.{" "}
          <button type="button" className="link" onClick={() => onChange(area)}>
            Block everything inside
          </button>
        </div>
      )}
      {draft.shape === "line" && draft.geometry && <PreviewNote preview={preview} />}

      <Field label="Name" required maxLength={200} value={draft.name}
        onChange={(e) => onChange({ name: e.target.value })} />
      <label className="field">
        Reason (optional)
        <textarea rows={2} maxLength={2000} value={draft.reason}
          onChange={(e) => onChange({ reason: e.target.value })} />
      </label>
      {draft.shape === "circle" && draft.geometry && (
        <Field label="Radius in metres" required type="number" min={1} max={50000} step={1}
          value={draft.radius_m || ""}
          onChange={(e) => onChange({ radius_m: e.target.valueAsNumber || null })} />
      )}

      <fieldset>
        <legend>Which trucks?</legend>
        <label>
          <input type="radio" name="who" checked={draft.blocks_all_types}
            onChange={() => onChange({ blocks_all_types: true, vehicle_type_ids: [] })} />
          All truck types
        </label>
        <label>
          <input type="radio" name="who" checked={!draft.blocks_all_types}
            onChange={() => onChange({ blocks_all_types: false })} />
          Only some
        </label>
        {!draft.blocks_all_types && (
          <div className="indent">
            {vehicleTypes.length === 0 && <p>Add truck types on the Truck types page first.</p>}
            {vehicleTypes.map((type) => (
              <label key={type.id}>
                <input type="checkbox" checked={draft.vehicle_type_ids.includes(type.id)}
                  onChange={(e) => toggleType(type.id, e.target.checked)} />
                {type.name}{type.active ? "" : " (off)"}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>When? Leave empty for always. Times are in your time zone.</legend>
        <Field label="From" type="datetime-local" value={toLocal(draft.valid_from)}
          onChange={(e) => onChange({ valid_from: fromLocal(e.target.value) })} />
        <Field label="Until" type="datetime-local" value={toLocal(draft.valid_to)}
          onChange={(e) => onChange({ valid_to: fromLocal(e.target.value) })} />
      </fieldset>

      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <button disabled={!canSave}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="quiet" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function PreviewNote({ preview }: { preview: PreviewState }) {
  if (preview.status === "error") return <Notice kind="error">{preview.message}</Notice>;
  if (preview.status !== "ready") return <Notice kind="info">Finding the road…</Notice>;
  const { segments, warnings } = preview.preview;
  return (
    <>
      <Notice kind="info">
        Blocks {segments.length} road {segments.length === 1 ? "segment" : "segments"}, shown in red.
        Each is closed from junction to junction. Crossing roads stay open.
      </Notice>
      {warnings.map((warning) => <Notice key={warning} kind="error">{warning}</Notice>)}
    </>
  );
}
