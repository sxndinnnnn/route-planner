import type { Polygon } from "geojson";
import { ValidateNotSelfIntersecting } from "terra-draw";
import { distanceM } from "./geo";
import type { Geometry } from "./types";

const CLOSED_WITHIN = 0.05; // the gap between the ends, as a share of the line's length

/** The area inside a line that ends where it began, or null if it is not an outline. */
export function outlineOf(geometry: Geometry | null): Polygon | null {
  if (geometry?.type !== "LineString") return null;
  const points = geometry.coordinates;
  const first = points[0]!;
  const last = points.at(-1)!;
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += distanceM(points[i - 1]!, points[i]!);
  if (points.length < 4 || distanceM(first, last) > CLOSED_WITHIN * length) return null;
  const polygon: Polygon = { type: "Polygon", coordinates: [[...points.slice(0, -1), first]] };
  // A line that crosses itself, or runs up and back along one road, has no clear inside.
  const { valid } = ValidateNotSelfIntersecting({ type: "Feature", properties: {}, geometry: polygon });
  return valid ? polygon : null;
}
