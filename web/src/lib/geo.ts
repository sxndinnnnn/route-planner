import type { Polygon, Position } from "geojson";
import type { Geometry } from "./types";

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;
const CIRCLE_POINTS = 64;
const round = (degrees: number) => Number(degrees.toFixed(7)); // about 1 cm

export function distanceM([lon1, lat1]: Position, [lon2, lat2]: Position): number {
  const a =
    Math.sin(((lat2! - lat1!) * RAD) / 2) ** 2 +
    Math.cos(lat1! * RAD) * Math.cos(lat2! * RAD) * Math.sin(((lon2! - lon1!) * RAD) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

/** For showing a circle only. The server works out the area that is blocked. */
export function circlePolygon([lon, lat]: Position, radiusM: number): Polygon {
  const dLat = radiusM / EARTH_RADIUS_M / RAD;
  const dLon = dLat / Math.cos(lat! * RAD);
  const ring = Array.from({ length: CIRCLE_POINTS }, (_, i) => {
    const angle = (i / CIRCLE_POINTS) * 2 * Math.PI;
    return [round(lon! + dLon * Math.cos(angle)), round(lat! + dLat * Math.sin(angle))];
  });
  return { type: "Polygon", coordinates: [[...ring, ring[0]!]] };
}

export function circleFromPolygon(polygon: Polygon): { centre: Position; radiusM: number } {
  const ring = polygon.coordinates[0]!;
  const [west, south, east, north] = bounds(ring);
  const centre = [round((west + east) / 2), round((south + north) / 2)];
  return { centre, radiusM: Math.max(1, Math.round(distanceM(centre, [centre[0]!, north]))) };
}

function bounds(points: Position[]): [number, number, number, number] {
  const lons = points.map((p) => p[0]!);
  const lats = points.map((p) => p[1]!);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

export function geometryBounds(geometry: Geometry, radiusM: number | null) {
  if (geometry.type === "Point") {
    return bounds(circlePolygon(geometry.coordinates, radiusM ?? 100).coordinates[0]!);
  }
  return bounds(geometry.type === "Polygon" ? geometry.coordinates[0]! : geometry.coordinates);
}
