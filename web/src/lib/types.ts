import type { LineString, Point, Polygon } from "geojson";

export type Shape = "circle" | "polygon" | "line";
export type Geometry = Point | Polygon | LineString;

export type VehicleType = {
  id: string;
  name: string;
  height_m: number;
  width_m: number;
  length_m: number;
  weight_t: number;
  active: boolean;
};

export type RestrictionFields = {
  name: string;
  reason: string;
  shape: Shape;
  radius_m: number | null;
  blocks_all_types: boolean;
  vehicle_type_ids: string[];
  active: boolean;
  valid_from: string | null;
  valid_to: string | null;
};

export type Restriction = RestrictionFields & {
  id: string;
  geometry: Geometry;
  cuts: Polygon[];
  cuts_outdated: boolean;
};

/** A restriction being drawn or edited. It has no geometry until the shape is finished. */
export type Draft = RestrictionFields & { id: string | null; geometry: Geometry | null };

export type LinePreview = { segments: LineString[]; cuts: Polygon[]; warnings: string[] };
