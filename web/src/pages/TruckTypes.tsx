import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Field, Notice } from "../components/ui";
import { api } from "../lib/api";
import type { VehicleType } from "../lib/types";
import { useLoad } from "../lib/useLoad";
import { TruckDrawing } from "../components/TruckDrawing";

const SIZES = [
  { key: "height_m", label: "Height (m)", max: 10 },
  { key: "width_m", label: "Width (m)", max: 10 },
  { key: "length_m", label: "Length (m)", max: 50 },
  { key: "weight_t", label: "Weight (t)", max: 100 },
] as const;

export function TruckTypes({ canEdit }: { canEdit: boolean }) {
  const { data, error, reload } = useLoad<VehicleType[]>("/vehicle-types");
  const [editing, setEditing] = useState<VehicleType | "new" | null>(null);

  return (
    <main className="page">
      <div className="title-row">
        <h1>Truck types</h1>
        {canEdit && data && (
          <button onClick={() => setEditing("new")}><Plus size={18} aria-hidden="true" /> Add truck type</button>
        )}
      </div>
      <p>Routes avoid roads that are too low, narrow, short or weak for each type, where the road data says so.</p>
      {error && (
        <Notice kind="error">
          {error.message} <button className="link" onClick={reload}>Try again</button>
        </Notice>
      )}
      {!data && !error && <p>Loading truck types…</p>}
      {data?.length === 0 && <p>No truck types yet.{canEdit && " Add the first one."}</p>}
      {data && data.length > 0 && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Drawn to scale</th>
                {SIZES.map((s) => <th key={s.key} className="number">{s.label}</th>)}
                <th>Status</th>
                {canEdit && <th><span className="hidden">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {data.map((type) => (
                <tr key={type.id}>
                  <th scope="row">{type.name}</th>
                  <td><TruckDrawing height={type.height_m} length={type.length_m} /></td>
                  {SIZES.map((s) => <td key={s.key} className="number">{type[s.key]}</td>)}
                  <td><span className={`chip ${type.active ? "good" : ""}`}>{type.active ? "In use" : "Off"}</span></td>
                  {canEdit && (
                    <td>
                      <button className="quiet" aria-label={`Edit ${type.name}`}
                        onClick={() => setEditing(type)}>Edit</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <TypeForm key={editing === "new" ? "new" : editing.id}
          type={editing === "new" ? null : editing}
          onClose={() => setEditing(null)} onSaved={reload} />
      )}
    </main>
  );
}

type FormProps = { type: VehicleType | null; onClose: () => void; onSaved: () => Promise<void> };

function TypeForm({ type, onClose, onSaved }: FormProps) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(type ? `/vehicle-types/${type.id}` : "/vehicle-types", {
        method: type ? "PATCH" : "POST",
        body: {
          name: form.get("name"),
          active: form.has("active"),
          ...Object.fromEntries(SIZES.map((s) => [s.key, Number(form.get(s.key))])),
        },
      });
      await onSaved();
      onClose();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="type-title">
      <form onSubmit={submit}>
        <h2 id="type-title">{type ? `Edit ${type.name}` : "New truck type"}</h2>
        <Field label="Name" name="name" required maxLength={200} defaultValue={type?.name} autoFocus />
        <div className="sizes">
          {SIZES.map((s) => (
            <Field key={s.key} label={s.label} name={s.key} required type="number" min={0.01} step={0.01}
              max={s.max} defaultValue={type?.[s.key]} />
          ))}
        </div>
        <label>
          <input type="checkbox" name="active" defaultChecked={type?.active ?? true} /> In use
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="actions">
          <button disabled={busy}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="quiet" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
