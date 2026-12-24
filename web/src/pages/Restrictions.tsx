import type { LineString } from "geojson";
import { Circle, Pentagon, Search, Spline } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Notice } from "../components/ui";
import { api } from "../lib/api";
import type { Draft, LinePreview, Restriction, Shape, VehicleType } from "../lib/types";
import { outlineOf } from "../lib/outline";
import { useLoad } from "../lib/useLoad";
import { RestrictionMap, type Drawn } from "../map/RestrictionMap";
import { RestrictionForm, type PreviewState } from "../components/RestrictionForm";

const EMPTY: Omit<Draft, "shape"> = {
  id: null, geometry: null, name: "", reason: "", radius_m: null, blocks_all_types: true,
  vehicle_type_ids: [], active: true, valid_from: null, valid_to: null,
};
const TOOLS = [
  { shape: "line", name: "Block a road", Icon: Spline },
  { shape: "polygon", name: "Block an area", Icon: Pentagon },
  { shape: "circle", name: "Block a circle", Icon: Circle },
] as const satisfies { shape: Shape; name: string; Icon: unknown }[];
const NO_RESTRICTIONS: Restriction[] = [];

function toDraft({ cuts: _, cuts_outdated: __, ...rest }: Restriction): Draft {
  const { id, name, reason, shape, geometry, radius_m, blocks_all_types, vehicle_type_ids, active,
    valid_from, valid_to } = rest;
  return { id, name, reason, shape, geometry, radius_m, blocks_all_types, vehicle_type_ids, active,
    valid_from, valid_to };
}

/** A closed line as an area, or null if the draft is not one. */
function asArea(draft: Draft): Draft | null {
  const area = draft.shape === "line" ? outlineOf(draft.geometry) : null;
  return area && {
    ...draft, shape: "polygon", geometry: area, outline: draft.geometry as LineString, keepLine: false,
  };
}

function statusOf(r: Restriction): string {
  const now = Date.now();
  if (!r.active) return "Off";
  if (r.valid_to && Date.parse(r.valid_to) < now) return "Ended";
  if (r.valid_from && Date.parse(r.valid_from) > now) return "Starts later";
  return "On";
}

const whoOf = (r: Restriction, types: VehicleType[]) =>
  r.blocks_all_types
    ? "All truck types"
    : r.vehicle_type_ids.map((id) => types.find((t) => t.id === id)?.name ?? "Unknown").join(", ");

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function Restrictions({ canEdit }: { canEdit: boolean }) {
  const list = useLoad<Restriction[]>("/restrictions");
  const types = useLoad<VehicleType[]>("/vehicle-types");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ status: "none" });

  const [search, setSearch] = useState("");

  const restrictions = list.data ?? NO_RESTRICTIONS;
  const selected = restrictions.find((r) => r.id === selectedId) ?? null;

  const change = useCallback(
    (part: Partial<Draft>) => setDraft((old) => old && { ...old, ...part }), [],
  );
  const drawn = useCallback((shape: Drawn) => setDraft((old) => {
    if (!old) return old;
    const next = { ...old, ...shape };
    // Someone who draws around a place means everything inside it.
    return old.keepLine ? next : asArea(next) ?? next;
  }), []);

  const line = draft?.shape === "line" ? draft.geometry : null;
  useEffect(() => {
    if (!line) {
      setPreview({ status: "none" });
      return;
    }
    let current = true; // a slow answer must not replace a newer one
    setPreview({ status: "loading" });
    api<LinePreview>("/restrictions/preview", { method: "POST", body: { geometry: line } }).then(
      (found) => current && setPreview({ status: "ready", preview: found }),
      (error: Error) => current && setPreview({ status: "error", message: error.message }),
    );
    return () => {
      current = false;
    };
  }, [line]);

  async function save() {
    const { id, geometry, outline: _, keepLine: __, ...fields } = draft!;
    const old = restrictions.find((r) => r.id === id);
    // Sending the geometry matches a line to the roads again, so only do it when needed.
    const body = old && old.geometry === geometry && !old.cuts_outdated ? fields : { ...fields, geometry };
    const saved = await api<Restriction>(id ? `/restrictions/${id}` : "/restrictions", {
      method: id ? "PATCH" : "POST", body,
    });
    await list.reload();
    setDraft(null);
    setSelectedId(saved.id);
  }

  const wanted = search.trim().toLowerCase();
  // The open one stays, so picking it on the map always shows it.
  const listed = restrictions.filter((r) => r.id === selectedId ||
    `${r.name} ${r.reason} ${whoOf(r, types.data ?? [])}`.toLowerCase().includes(wanted));
  const outdated = restrictions.filter((r) => r.cuts_outdated).length;
  return (
    <div className="split">
      <div className="stage">
        <RestrictionMap restrictions={restrictions} selected={selected} draft={draft}
          preview={preview.status === "ready" ? preview.preview : null}
          onSelect={setSelectedId} onDrawn={drawn} />
        {canEdit && !draft && (
          <div className="tools" role="group" aria-label="Block something new">
            {TOOLS.map(({ shape, name, Icon }) => (
              <button key={shape} onClick={() => setDraft({ ...EMPTY, shape })}>
                <Icon size={18} aria-hidden="true" /> {name}
              </button>
            ))}
          </div>
        )}
      </div>
      <section className="panel" aria-label="Restrictions">
        {draft ? (
          <RestrictionForm draft={draft} vehicleTypes={types.data ?? []} preview={preview}
            area={asArea(draft)} onChange={change} onSave={save} onCancel={() => setDraft(null)} />
        ) : (
          <div className="panel-body">
            <h1>Restrictions</h1>
            {(list.error || types.error) && (
              <Notice kind="error">
                {(list.error ?? types.error)!.message}{" "}
                <button className="link" onClick={() => { list.reload(); types.reload(); }}>
                  Try again
                </button>
              </Notice>
            )}
            {outdated > 0 && (
              <Notice kind="error">
                The road data has changed. {outdated} blocked {outdated === 1 ? "road needs" : "roads need"}{" "}
                checking: open each one marked “Check road”, choose Edit, then Save.
              </Notice>
            )}
            {!list.data && !list.error && <p>Loading restrictions…</p>}
            {list.data?.length === 0 && (
              <p>Nothing is blocked yet.{canEdit && " Choose a button on the map, then draw on the map."}</p>
            )}
            {restrictions.length > 0 && (
              <div className="search">
                <Search size={18} aria-hidden="true" />
                <input type="search" aria-label="Search restrictions" placeholder="Name, reason or truck type"
                  value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            )}
            {restrictions.length > 0 && listed.length === 0 && <p>No restriction matches that search.</p>}
            <ul className="list">
              {listed.map((r) => (
                <li key={r.id} className={r.id === selectedId ? "picked" : ""}>
                  <button className="row" aria-expanded={r.id === selectedId}
                    onClick={() => setSelectedId(r.id === selectedId ? null : r.id)}>
                    <span>{r.name}</span>
                    <span className={`tag ${statusOf(r) === "On" ? "on" : ""}`}>
                      {r.cuts_outdated ? "Check road" : statusOf(r)}
                    </span>
                    <small>{whoOf(r, types.data ?? [])}</small>
                  </button>
                  {r.id === selectedId && (
                    <Details key={r.id} restriction={r} types={types.data ?? []} canEdit={canEdit}
                      onEdit={() => setDraft(toDraft(r))} onChanged={list.reload} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

type DetailsProps = {
  restriction: Restriction;
  types: VehicleType[];
  canEdit: boolean;
  onEdit: () => void;
  onChanged: () => Promise<void>;
};

function Details({ restriction: r, types, canEdit, onEdit, onChanged }: DetailsProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(method: string, body?: unknown) {
    setBusy(true);
    setError("");
    try {
      await api(`/restrictions/${r.id}`, { method, body });
      await onChanged();
    } catch (problem) {
      setError((problem as Error).message);
    }
    setBusy(false);
    setConfirming(false);
  }

  return (
    <div className="details">
      {r.reason && <p>{r.reason}</p>}
      <p>
        {{ line: `Road, ${r.cuts.length} segments blocked`, polygon: "Area",
          circle: `Circle, ${r.radius_m} m radius` }[r.shape]}
        {" · "}
        {whoOf(r, types)}
      </p>
      {(r.valid_from || r.valid_to) && (
        <p>
          {r.valid_from && `From ${when(r.valid_from)} `}
          {r.valid_to && `Until ${when(r.valid_to)}`}
        </p>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {canEdit && !confirming && (
        <div className="actions">
          <button disabled={busy} onClick={onEdit}>Edit</button>
          <button className="quiet" disabled={busy} onClick={() => run("PATCH", { active: !r.active })}>
            {r.active ? "Turn off" : "Turn on"}
          </button>
          <button className="quiet" disabled={busy} onClick={() => setConfirming(true)}>Delete</button>
        </div>
      )}
      {confirming && (
        <div role="alertdialog" aria-label="Confirm delete">
          <p>Delete “{r.name}”? Trucks will be able to use this road or area again.</p>
          <div className="actions">
            <button className="danger" disabled={busy} onClick={() => run("DELETE")}>Delete it</button>
            <button className="quiet" autoFocus disabled={busy} onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
