import type { Map as MapLibre, MapLayerMouseEvent } from "maplibre-gl";
import { useEffect, useRef } from "react";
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
import { circleFromPolygon, geometryBounds } from "../lib/geo";
import type { Draft, Geometry, LinePreview, Restriction, Shape } from "../lib/types";
import { addRestrictionLayers, BLOCKED, collection, restrictionFeatures, setData, shown, useBaseMap } from "./baseMap";

const DRAW_MODE = { circle: "circle", polygon: "polygon", line: "linestring" } as const;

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

function fromDrawing(shape: Shape, feature: GeoJSONStoreFeatures): Drawn {
  if (shape === "circle" && feature.geometry.type === "Polygon") {
    const { centre, radiusM } = circleFromPolygon(feature.geometry);
    return { geometry: { type: "Point", coordinates: centre }, radius_m: radiusM };
  }
  return { geometry: feature.geometry as Geometry, radius_m: null };
}

function addPreviewLayers(map: MapLibre) {
  map.addSource("preview", { type: "geojson", data: collection([]) });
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
  const latest = useRef(props);
  latest.current = props;
  // What the drawing tool holds now, so its own edits are not sent back to it.
  const held = useRef<Drawn | null>(null);

  const { ready, view } = useBaseMap((map) => {
    addRestrictionLayers(map);
    addPreviewLayers(map);
    const draw = makeDraw(map);
    draw.start();
    draw.on("finish", (id) => {
      const { draft: current, onDrawn } = latest.current;
      const feature = draw.getSnapshotFeature(id);
      if (!current || !feature) return;
      const drawn = fromDrawing(current.shape, feature);
      // A circle is only moved on the map, so keep the exact radius from the form.
      if (current.geometry) drawn.radius_m = current.radius_m;
      held.current = drawn;
      onDrawn(drawn);
    });
    map.on("click", ["areas", "outlines"], (event: MapLayerMouseEvent) => {
      const id = event.features?.[0]?.properties.id;
      if (id && !latest.current.draft) latest.current.onSelect(id);
    });
    return { tools: draw, stop: () => draw.stop() };
  }, "map");

  useEffect(() => {
    if (!ready) return;
    const others = restrictions.filter((r) => r.id !== draft?.id);
    setData(ready.map, "restrictions", restrictionFeatures(others, selected?.id));
  }, [ready, restrictions, selected, draft?.id]);

  useEffect(() => {
    if (!ready) return;
    const shapes = preview ? [...preview.segments, ...preview.cuts] : [];
    setData(ready.map, "preview", shapes.map((geometry) => ({ type: "Feature", properties: {}, geometry })));
  }, [ready, preview]);

  // Keep the drawing tool in step with the draft.
  const shape = draft?.shape;
  const geometry = draft?.geometry ?? null;
  const radius = draft?.radius_m ?? null;
  const draftKey = draft ? (draft.id ?? "new") : null;
  useEffect(() => {
    if (!ready) return;
    const { map, tools: draw } = ready;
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

  return view;
}
