import type { Feature, FeatureCollection } from "geojson";
import { AttributionControl, Map as MapLibre, NavigationControl, setWorkerUrl } from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Notice } from "../components/ui";
import { circlePolygon } from "../lib/geo";
import { useTheme, type Theme } from "../lib/theme";
import type { Geometry, Restriction } from "../lib/types";

setWorkerUrl(workerUrl);

const STYLES: Record<Theme, string> = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const SRI_LANKA = { center: [80.7, 7.85] as [number, number], zoom: 7 };
const COLOURS = {
  light: { blocked: "#c1261d", off: "#66727d", picked: "#0b5c8a", halo: "#ffffff" },
  dark: { blocked: "#ff6f61", off: "#93a3ab", picked: "#7fd0ff", halo: "#0e1a1b" },
};

/** The colours of this app's own layers, by layer. */
function paints(theme: Theme): Record<string, Record<string, unknown>> {
  const { blocked, off, picked, halo } = COLOURS[theme];
  const restriction = ["case", ["get", "selected"], picked, ["get", "active"], blocked, off];
  return {
    areas: { "fill-color": restriction },
    outlines: { "line-color": restriction },
    segments: { "line-color": blocked },
    cuts: { "line-color": blocked },
    "route-edges": { "line-color": halo },
  };
}

// OpenFreeMap's dark map is close to black, which hides the roads people need to pick out.
const DARK_STREETS: [layers: RegExp, paint: Record<string, string>][] = [
  [/^background$/, { "background-color": "#1c2d2e" }],
  [/^(water|waterway)$/, { "fill-color": "#0b1718", "line-color": "#0b1718" }],
  [/^landuse_residential$/, { "fill-color": "#203334" }],
  [/^(landcover_wood|landuse_park)$/, { "fill-color": "#1d3a33" }],
  [/^building$/, { "fill-color": "#263a3b", "fill-outline-color": "#314849" }],
  [/^highway_path$/, { "line-color": "#3a4f50" }],
  [/^highway_minor$/, { "line-color": "#456061" }],
  [/^highway_major_(inner|subtle)$/, { "line-color": "#688283" }],
  [/^highway_motorway_(inner|subtle)$/, { "line-color": "#a07632" }],
  [/^highway_\w+_casing$/, { "line-color": "#142324" }],
  [/^railway/, { "line-color": "#33484a" }],
  [/^(highway_name|place)_/, { "text-color": "#bccccc", "text-halo-color": "#0e1a1b" }],
  [/^water_name$/, { "text-color": "#8fb0b5", "text-halo-color": "#0b1718" }],
];

function brighten(style: StyleSpecification): StyleSpecification {
  const layers = style.layers.map((layer) => {
    const extra = DARK_STREETS.find(([ids]) => ids.test(layer.id))?.[1];
    if (!extra) return layer;
    // Each kind of layer only accepts its own colours.
    const own = Object.entries(extra).filter(([name]) => name.startsWith(layer.type === "symbol" ? "text" : layer.type));
    return { ...layer, paint: { ...layer.paint, ...Object.fromEntries(own) } } as typeof layer;
  });
  return { ...style, layers };
}

/** Show or swap the street map, keeping everything this app and the drawing tool added. */
function changeStyle(map: MapLibre, theme: Theme, street: Set<string>) {
  const colours = paints(theme);
  map.setStyle(STYLES[theme], {
    transformStyle: (old, plain) => {
      const next = theme === "dark" ? brighten(plain) : plain;
      if (!old) {
        Object.keys(next.sources).forEach((id) => street.add(id));
        return next;
      }
      const ours = Object.entries(old.sources).filter(([id]) => !street.has(id));
      const ids = new Set(ours.map(([id]) => id));
      const layers = old.layers
        .filter((layer) => "source" in layer && ids.has(layer.source as string))
        .map((layer) => ({ ...layer, paint: { ...layer.paint, ...colours[layer.id] } }) as typeof layer);
      street.clear();
      Object.keys(next.sources).forEach((id) => street.add(id));
      return {
        ...next, sources: { ...next.sources, ...Object.fromEntries(ours) }, layers: [...next.layers, ...layers],
      };
    },
  });
}

type SetUp<Tools> = (map: MapLibre) => { tools: Tools; stop?: () => void };

/** The street map. `setUp` runs once, when the map has loaded. */
export function useBaseMap<Tools>(
  setUp: SetUp<Tools>,
  hash?: string,
): { ready: { map: MapLibre; tools: Tools } | undefined; view: ReactNode } {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: MapLibre; tools: Tools }>();
  const [failed, setFailed] = useState(false);
  const theme = useTheme();
  const drawnIn = useRef(theme);
  const street = useRef(new Set<string>()); // the sources that belong to the street map

  useEffect(() => {
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current!, ...SRI_LANKA, attributionControl: false,
        hash: hash ?? false, // keeps the view on reload
      });
    } catch {
      setFailed(true);
      return;
    }
    changeStyle(map, drawnIn.current, street.current);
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
      for (const [layer, colours] of Object.entries(paints(drawnIn.current))) {
        if (!map.getLayer(layer)) continue;
        for (const [name, value] of Object.entries(colours)) map.setPaintProperty(layer, name as "line-color", value as string);
      }
      setReady({ map, tools: made.tools });
    });
    return () => {
      made?.stop?.();
      map.remove();
    };
  }, []);

  useEffect(() => {
    if (!ready || drawnIn.current === theme) return;
    drawnIn.current = theme;
    changeStyle(ready.map, theme, street.current);
  }, [ready, theme]);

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

/** The colours come from `paints`, once every layer is there. */
export function addRestrictionLayers(map: MapLibre) {
  map.addSource("restrictions", { type: "geojson", data: collection([]) });
  map.addLayer({
    id: "areas", type: "fill", source: "restrictions",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-opacity": ["case", ["get", "cut"], 0.7, 0.22] },
  });
  map.addLayer({
    id: "outlines", type: "line", source: "restrictions",
    paint: { "line-width": ["case", ["get", "cut"], 1.5, 3] },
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
