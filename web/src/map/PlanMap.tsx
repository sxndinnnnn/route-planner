import type { LineString, Position } from "geojson";
import { LngLatBounds, Marker } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { addRestrictionLayers, collection, restrictionFeatures, setData, useBaseMap, type ShownRestriction } from "./baseMap";

export type MapRoute = { ref: string; colour: string; geometry: LineString };
export type MapMarker = {
  key: string;
  kind: "stop" | "depot" | "left-out" | "crossing";
  location: Position;
  label: string;
  title: string;
  colour?: string;
  ref?: string; // the truck it belongs to
};

type Props = {
  restrictions: ShownRestriction[];
  routes?: MapRoute[];
  markers: MapMarker[];
  highlighted?: string | null; // a truck; the others fade
  fitKey: string; // the view moves to show everything when this changes
  onPick?: (place: [number, number]) => void;
};

const NO_ROUTES: MapRoute[] = [];

export function PlanMap({ restrictions, routes = NO_ROUTES, markers, highlighted, fitKey, onPick }: Props) {
  const pick = useRef(onPick);
  pick.current = onPick;
  const { ready, view } = useBaseMap((map) => {
    addRestrictionLayers(map);
    map.addSource("routes", { type: "geojson", data: collection([]) });
    const layout = { "line-join": "round", "line-cap": "round" } as const;
    map.addLayer({ id: "route-edges", type: "line", source: "routes", layout,
      paint: { "line-color": "#fff", "line-width": 7, "line-opacity": ["get", "opacity"] } });
    map.addLayer({ id: "routes", type: "line", source: "routes", layout,
      paint: { "line-color": ["get", "colour"], "line-width": 4, "line-opacity": ["get", "opacity"] } });
    map.on("click", (event) => {
      const round = (degrees: number) => Number(degrees.toFixed(6));
      pick.current?.([round(event.lngLat.lng), round(event.lngLat.lat)]);
    });
    return { tools: null };
  });

  useEffect(() => {
    if (ready) setData(ready.map, "restrictions", restrictionFeatures(restrictions));
  }, [ready, restrictions]);

  useEffect(() => {
    if (!ready) return;
    setData(ready.map, "routes", routes.map(({ ref, colour, geometry }) => ({
      type: "Feature", geometry,
      properties: { colour, opacity: !highlighted || highlighted === ref ? 1 : 0.2 },
    })));
  }, [ready, routes, highlighted]);

  useEffect(() => {
    if (!ready) return;
    const placed = markers.map((marker) => {
      const element = document.createElement("div");
      element.className = `marker ${marker.kind}`;
      element.textContent = marker.label;
      element.title = marker.title;
      if (marker.colour) element.style.background = marker.colour;
      if (highlighted && marker.ref && marker.ref !== highlighted) element.style.opacity = "0.25";
      return new Marker({ element }).setLngLat(marker.location as [number, number]).addTo(ready.map);
    });
    return () => placed.forEach((marker) => marker.remove());
  }, [ready, markers, highlighted]);

  useEffect(() => {
    if (!ready) return;
    const bounds = new LngLatBounds();
    for (const { location } of markers) bounds.extend(location as [number, number]);
    for (const { geometry } of routes) {
      for (const point of geometry.coordinates) bounds.extend(point as [number, number]);
    }
    if (!bounds.isEmpty()) ready.map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
  }, [ready, fitKey]);

  return view;
}
