import type { Feature, FeatureCollection } from "geojson";
import { AttributionControl, Map as MapLibre, NavigationControl, setWorkerUrl } from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Notice } from "../components";
import { circlePolygon } from "../lib/geo";
import type { Geometry, Restriction } from "../lib/types";

setWorkerUrl(workerUrl);

const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const SRI_LANKA = { center: [80.7, 7.85] as [number, number], zoom: 7 };
export const BLOCKED = "#c1261d";
const OFF = "#66727d";
const PICKED = "#0b5c8a";

type SetUp<Tools> = (map: MapLibre) => { tools: Tools; stop?: () => void };

/** The street map. `setUp` runs once, when the map has loaded. */
export function useBaseMap<Tools>(
  setUp: SetUp<Tools>,
  hash?: string,
): { ready: { map: MapLibre; tools: Tools } | undefined; view: ReactNode } {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: MapLibre; tools: Tools }>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current!, style: STYLE_URL, ...SRI_LANKA, attributionControl: false,
        hash: hash ?? false, // keeps the view on reload
      });
    } catch {
      setFailed(true);
      return;
    }
    map.addControl(new AttributionControl({ compact: false }));
    map.addControl(new NavigationControl({ showCompass: false }));
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    let made: ReturnType<SetUp<Tools>> | undefined;
    map.on("error", () => {
      if (!map.isStyleLoaded() && !made) setFailed(true);
    });
    map.on("load", () => {
      setFailed(false);
      made = setUp(map);
      setReady({ map, tools: made.tools });
    });
    return () => {
      made?.stop?.();
      map.remove();
    };
  }, []);

  const view = (
    <div className="map">
      <div ref={container} className="canvas" data-ready={Boolean(ready)} />
      {!ready && !failed && <p className="map-note">Loading map…</p>}
      {failed && !ready && (
        <div className="map-note">
          <Notice kind="error">
            The map could not load. Check your connection and reload the page.
          </Notice>
        </div>
      )}
    </div>
  );
  return { ready, view };
}

export const collection = (features: Feature[]): FeatureCollection => ({
  type: "FeatureCollection",
  features,
});

export const setData = (map: MapLibre, source: string, features: Feature[]) =>
  map.getSource<GeoJSONSource>(source)!.setData(collection(features));

export const shown = (geometry: Geometry, radiusM: number | null) =>
  geometry.type === "Point" ? circlePolygon(geometry.coordinates, radiusM ?? 1) : geometry;

export function addRestrictionLayers(map: MapLibre) {
  map.addSource("restrictions", { type: "geojson", data: collection([]) });
  const colour = [
    "case",
    ["get", "selected"], PICKED,
    ["get", "active"], BLOCKED,
    OFF,
  ] as unknown as string;
  map.addLayer({
    id: "areas", type: "fill", source: "restrictions",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": colour, "fill-opacity": ["case", ["get", "cut"], 0.7, 0.22] },
  });
  map.addLayer({
    id: "outlines", type: "line", source: "restrictions",
    paint: { "line-color": colour, "line-width": ["case", ["get", "cut"], 1.5, 3] },
  });
}

export type ShownRestriction = Pick<Restriction, "id" | "geometry" | "radius_m" | "cuts" | "active">;

export const restrictionFeatures = (restrictions: ShownRestriction[], selectedId?: string): Feature[] =>
  restrictions.flatMap((r) => {
    const properties = { id: r.id, active: r.active, selected: r.id === selectedId };
    return [
      { type: "Feature" as const, properties: { ...properties, cut: false },
        geometry: shown(r.geometry, r.radius_m) },
      ...r.cuts.map((geometry) => ({
        type: "Feature" as const, properties: { ...properties, cut: true }, geometry,
      })),
    ];
  });
