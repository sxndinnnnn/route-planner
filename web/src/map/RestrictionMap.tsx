import type { Feature, FeatureCollection } from "geojson";
import { AttributionControl, Map as MapLibre, NavigationControl, setWorkerUrl } from "maplibre-gl";
import type { GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import {
  TerraDraw,
  TerraDrawCircleMode,
  TerraDrawLineStringMode,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
  ValidateNotSelfIntersecting,
} from "terra-draw";
import type { GeoJSONStoreFeatures } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { Notice } from "../components";
import { circleFromPolygon, circlePolygon, geometryBounds } from "../lib/geo";
import type { Draft, Geometry, LinePreview, Restriction, Shape } from "../lib/types";

setWorkerUrl(workerUrl);

const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const SRI_LANKA = { center: [80.7, 7.85] as [number, number], zoom: 7 };
const DRAW_MODE = { circle: "circle", polygon: "polygon", line: "linestring" } as const;
const BLOCKED = "#c1261d";
const OFF = "#66727d";
const PICKED = "#0b5c8a";

export type Drawn = { geometry: Geometry; radius_m: number | null };

type Props = {
  restrictions: Restriction[];
  selected: Restriction | null;
  draft: Draft | null;
  preview: LinePreview | null;
  onSelect: (id: string) => void;
  onDrawn: (drawn: Drawn) => void;
};

type Validation = NonNullable<
  NonNullable<ConstructorParameters<typeof TerraDrawPolygonMode>[0]>["validation"]
>;
const noCrossing: Validation = (feature, { updateType }) =>
  updateType === "finish" || updateType === "commit"
    ? ValidateNotSelfIntersecting(feature)
    : { valid: true };

const collection = (features: Feature[]): FeatureCollection => ({
  type: "FeatureCollection",
  features,
});

const shown = (geometry: Geometry, radiusM: number | null) =>
  geometry.type === "Point" ? circlePolygon(geometry.coordinates, radiusM ?? 1) : geometry;

function fromDrawing(shape: Shape, feature: GeoJSONStoreFeatures): Drawn {
  if (shape === "circle" && feature.geometry.type === "Polygon") {
    const { centre, radiusM } = circleFromPolygon(feature.geometry);
    return { geometry: { type: "Point", coordinates: centre }, radius_m: radiusM };
  }
  return { geometry: feature.geometry as Geometry, radius_m: null };
}

function addLayers(map: MapLibre) {
  for (const id of ["restrictions", "preview"]) {
    map.addSource(id, { type: "geojson", data: collection([]) });
  }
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
  map.addLayer({
    id: "segments", type: "line", source: "preview",
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-cap": "round" },
    paint: { "line-color": BLOCKED, "line-width": 9, "line-opacity": 0.4 },
  });
  map.addLayer({
    id: "cuts", type: "line", source: "preview",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "line-color": BLOCKED, "line-width": 5 },
  });
}

function makeDraw(map: MapLibre): TerraDraw {
  const edit = { draggable: true, coordinates: { draggable: true, midpoints: true, deletable: true } };
  return new TerraDraw({
    adapter: new TerraDrawMapLibreGLAdapter({ map }),
    modes: [
      new TerraDrawCircleMode({ projection: "globe" }),
      new TerraDrawPolygonMode({ validation: noCrossing }),
      new TerraDrawLineStringMode(),
      new TerraDrawSelectMode({
        flags: {
          circle: { feature: { draggable: true } }, // the size is set in the form
          polygon: { feature: { ...edit, validation: noCrossing } },
          linestring: { feature: edit },
        },
      }),
    ],
  });
}

export function RestrictionMap(props: Props) {
  const { restrictions, selected, draft, preview } = props;
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: MapLibre; draw: TerraDraw }>();
  const [failed, setFailed] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  // What the drawing tool holds now, so its own edits are not sent back to it.
  const held = useRef<Drawn | null>(null);

  useEffect(() => {
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current!, style: STYLE_URL, ...SRI_LANKA, attributionControl: false,
        hash: "map", // keeps the view on reload
      });
    } catch {
      setFailed(true);
      return;
    }
    map.addControl(new AttributionControl({ compact: false }));
    map.addControl(new NavigationControl({ showCompass: false }));
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    let draw: TerraDraw | undefined;
    map.on("error", () => {
      if (!map.isStyleLoaded() && !draw) setFailed(true);
    });
    map.on("load", () => {
      setFailed(false);
      addLayers(map);
      draw = makeDraw(map);
      draw.start();
      draw.on("finish", (id) => {
        const { draft: current, onDrawn } = latest.current;
        const feature = draw!.getSnapshotFeature(id);
        if (!current || !feature) return;
        const drawn = fromDrawing(current.shape, feature);
        // A circle is only moved on the map, so keep the exact radius from the form.
        if (current.geometry) drawn.radius_m = current.radius_m;
        held.current = drawn;
        onDrawn(drawn);
      });
      const pick = (event: MapLayerMouseEvent) => {
        const id = event.features?.[0]?.properties.id;
        if (id && !latest.current.draft) latest.current.onSelect(id);
      };
      map.on("click", ["areas", "outlines"], pick);
      setReady({ map, draw });
    });
    return () => {
      draw?.stop();
      map.remove();
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const features = restrictions
      .filter((r) => r.id !== draft?.id)
      .flatMap((r) => {
        const properties = { id: r.id, active: r.active, selected: r.id === selected?.id };
        return [
          { type: "Feature" as const, properties: { ...properties, cut: false },
            geometry: shown(r.geometry, r.radius_m) },
          ...r.cuts.map((geometry) => ({
            type: "Feature" as const, properties: { ...properties, cut: true }, geometry,
          })),
        ];
      });
    ready.map.getSource<GeoJSONSource>("restrictions")!.setData(collection(features));
  }, [ready, restrictions, selected, draft?.id]);

  useEffect(() => {
    if (!ready) return;
    const shapes = preview ? [...preview.segments, ...preview.cuts] : [];
    ready.map.getSource<GeoJSONSource>("preview")!.setData(
      collection(shapes.map((geometry) => ({ type: "Feature", properties: {}, geometry }))),
    );
  }, [ready, preview]);

  // Keep the drawing tool in step with the draft.
  const shape = draft?.shape;
  const geometry = draft?.geometry ?? null;
  const radius = draft?.radius_m ?? null;
  const draftKey = draft ? (draft.id ?? "new") : null;
  useEffect(() => {
    if (!ready) return;
    const { map, draw } = ready;
    if (!shape) {
      held.current = null;
      draw.clear();
      draw.setMode("static");
      map.doubleClickZoom.enable();
      return;
    }
    map.doubleClickZoom.disable();
    if (!geometry) {
      held.current = null;
      draw.clear();
      draw.setMode(DRAW_MODE[shape]);
      return;
    }
    if (held.current?.geometry !== geometry || held.current.radius_m !== radius) {
      held.current = { geometry, radius_m: radius };
      draw.clear();
      draw.addFeatures([{
        type: "Feature",
        properties: { mode: DRAW_MODE[shape] },
        geometry: shown(geometry, radius) as GeoJSONStoreFeatures["geometry"],
      }]);
    }
    if (draw.getMode() !== "select") draw.setMode("select");
    const drawn = draw.getSnapshot().find((f) => f.properties.mode === DRAW_MODE[shape]);
    if (drawn && !drawn.properties.selected) draw.selectFeature(drawn.id!);
  }, [ready, draftKey, shape, geometry, radius]);

  const target = draft?.id ? restrictions.find((r) => r.id === draft.id) : selected;
  const targetId = target?.id;
  useEffect(() => {
    if (!ready || !target) return;
    ready.map.fitBounds(geometryBounds(target.geometry, target.radius_m), {
      padding: 80, maxZoom: 16, duration: 600,
    });
    // Only when another restriction is picked, not whenever its data is refreshed.
  }, [ready, targetId]);

  return (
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
}
