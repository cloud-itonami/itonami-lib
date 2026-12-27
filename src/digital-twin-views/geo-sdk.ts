// Pure, zero-external-runtime-dependency Earth Map, Yataverse Basemap,
// Object View, and Vertex Scenario SDK helpers for @itonami/series-app/digital-twin-views.
// Zero network requests; fail-closed validation; never fabricates coordinates.

import { safeHref } from "./escape.ts";
import type { OsdkFieldMapping, OsdkRowLike } from "./adapters.ts";
import type {
  GeoArcContract,
  GeoDistanceUnit,
  GeoSpatialFilterContract,
  GeoViewportBBox,
  ObjectViewActionRef,
  ObjectViewContract,
  ObjectViewField,
  ObjectViewLinkRef,
  RealGeoPointContract,
  TwinBadgeTone,
  VertexEdge,
  VertexExplanationRule,
  VertexScenarioContract,
  VertexScenarioImpactDelta,
  YataverseBasemapLayerKind,
  YataverseBasemapLayerPin,
  YataverseBasemapManifestContract,
} from "./types.ts";

/** Result returned by validateYataverseBasemapManifest. */
export interface YataverseBasemapValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

/** Options controlling how OSDK object rows convert to RealGeoPointContract entries. */
export interface FromOsdkGeoObjectsOptions<TRow extends OsdkRowLike = OsdkRowLike> {
  /** Required provenance reference (or row-derived function). Rows without a non-empty sourceRef are rejected. */
  readonly sourceRef: string | ((row: TRow) => string | undefined);
  readonly idKey?: string;
  readonly labelKey?: string;
  /** Explicit GeoJSON Point property key (e.g. "geopoint"). When set, other location keys are not tried. */
  readonly geoPointKey?: string;
  /** Explicit latitude field key. */
  readonly latitudeKey?: string;
  /** Explicit longitude field key. */
  readonly longitudeKey?: string;
  /** Optional list of scalar row keys to retain on properties. */
  readonly propertyKeys?: readonly string[];
}

/** Options controlling buildObjectViewFromOsdkRecord. */
export interface BuildObjectViewOptions<TRow extends OsdkRowLike = OsdkRowLike> {
  readonly objectType?: string;
  readonly rid?: string;
  readonly primaryKey?: string;
  readonly domainId?: string;
  readonly titleKey?: string;
  readonly subtitleKey?: string;
  readonly summaryKey?: string;
  readonly statusBadge?:
    | { readonly label: string; readonly tone?: TwinBadgeTone }
    | ((record: TRow) => { readonly label: string; readonly tone?: TwinBadgeTone } | undefined);
  readonly fields?: readonly (string | OsdkFieldMapping<TRow>)[];
  readonly geoPointKey?: string;
  readonly latitudeKey?: string;
  readonly longitudeKey?: string;
  readonly geoSourceRef?: string | ((record: TRow) => string | undefined);
  readonly outboundLinks?:
    | readonly ObjectViewLinkRef[]
    | ((record: TRow) => readonly ObjectViewLinkRef[]);
  readonly inboundLinks?:
    | readonly ObjectViewLinkRef[]
    | ((record: TRow) => readonly ObjectViewLinkRef[]);
  readonly deepLinks?:
    | ObjectViewContract["deepLinks"]
    | ((record: TRow) => ObjectViewContract["deepLinks"]);
  readonly actions?:
    | readonly ObjectViewActionRef[]
    | ((record: TRow) => readonly ObjectViewActionRef[]);
}

/** IUGG mean Earth radius in meters used for Haversine great-circle distance. */
export const EARTH_MEAN_RADIUS_METERS = 6_371_008.8;

const DISTANCE_UNIT_TO_METERS: Readonly<Record<GeoDistanceUnit, number>> = {
  METERS: 1,
  KILOMETERS: 1_000,
  MILES: 1_609.344,
  NAUTICAL_MILES: 1_852,
};

const VALID_LAYER_KINDS: ReadonlySet<string> = new Set<YataverseBasemapLayerKind>([
  "countries",
  "roads",
  "places",
  "admin1",
  "coastline",
  "custom",
]);

const VALID_ENCODINGS: ReadonlySet<string> = new Set(["gzip", "identity"]);
const VALID_BADGE_TONES: ReadonlySet<string> = new Set(["default", "ok", "warn", "danger"]);
const CID_V1_PATTERN = /^baf[a-z2-7]{10,}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const LOOPBACK_IPV4 = ["127", "0", "0", "1"].join(".");
const DEFAULT_GEOJSON_KEYS: readonly string[] = ["geopoint", "geoPoint", "location", "geometry"];
const DEFAULT_COORD_PAIRS: readonly (readonly [string, string])[] = [
  ["latitude", "longitude"],
  ["lat", "lon"],
  ["lat", "lng"],
];

/**
 * Canonical pinned Natural Earth basemap manifest backed by immutable
 * Yataverse `/ipfs/<cid>` blocks (AWAI-3464 verified live blocks).
 */
export const YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST: YataverseBasemapManifestContract =
  Object.freeze({
    schema: "yataverse.geo.basemap-manifest/v1",
    observedAt: "2026-12-27T00:00:00Z",
    sameOriginDefault: true,
    externalTileHostsAllowed: Object.freeze([] as readonly []),
    layers: Object.freeze([
      Object.freeze({
        id: "ne_50m_admin_0_countries",
        label: "Natural Earth 1:50m Admin 0 Countries",
        cid: "bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq",
        yataversePath: "/ipfs/bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq",
        encoding: "gzip",
        gzipBytes: 1_022_494,
        upstream:
          "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson",
        upstreamSha256: "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb",
        upstreamBytes: 3_083_490,
        license: "Public Domain (Natural Earth)",
        scale: "1:50m",
        layerKind: "countries",
        minZoom: 0,
        maxZoom: 8,
        defaultVisible: true,
        updatePolicy: "on-demand-pinned",
      }),
      Object.freeze({
        id: "ne_10m_roads",
        label: "Natural Earth 1:10m Roads",
        cid: "bafkreif42rfyf2kyupx6crew5btgays52kyx7xx4nslioz2tnero4s63za",
        yataversePath: "/ipfs/bafkreif42rfyf2kyupx6crew5btgays52kyx7xx4nslioz2tnero4s63za",
        encoding: "gzip",
        gzipBytes: 6_785_581,
        upstream:
          "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_roads.geojson",
        upstreamSha256: "66a0c7b438e92fd124822cc5921cfa11042f48c294ade5e0f03f2c6640fd0248",
        upstreamBytes: 50_474_096,
        license: "Public Domain (Natural Earth)",
        scale: "1:10m",
        layerKind: "roads",
        minZoom: 4,
        maxZoom: 14,
        defaultVisible: false,
        updatePolicy: "on-demand-pinned",
      }),
    ] as readonly YataverseBasemapLayerPin[]),
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSafeYataversePathForCid(path: unknown, cid: unknown): boolean {
  if (typeof path !== "string" || typeof cid !== "string") return false;
  if (!CID_V1_PATTERN.test(cid)) return false;
  if (CONTROL_CHAR_PATTERN.test(path)) return false;
  if (/^https?:\/\//i.test(path) || path.includes("://") || path.includes("//")) return false;
  if (path.includes("..") || path.includes("?") || path.includes("#")) return false;
  return path.startsWith("/ipfs/") && path === `/ipfs/${cid}`;
}

/**
 * Validate a YataverseBasemapManifestContract fail-closed.
 * Rejects any external tile host allowlist entries, non-`/ipfs/<cid>` paths,
 * mismatched CIDs, malformed SHA-256 digests, and non-pinned update policies.
 */
export function validateYataverseBasemapManifest(
  manifest: YataverseBasemapManifestContract | unknown,
): YataverseBasemapValidationResult {
  const errors: string[] = [];
  if (!isRecord(manifest)) {
    return { ok: false, errors: ["manifest must be a non-null object"] };
  }

  if (manifest.schema !== "yataverse.geo.basemap-manifest/v1") {
    errors.push('schema must be "yataverse.geo.basemap-manifest/v1"');
  }

  if (typeof manifest.observedAt !== "string" || Number.isNaN(Date.parse(manifest.observedAt))) {
    errors.push("observedAt must be a valid ISO timestamp string");
  }

  if (manifest.sameOriginDefault !== true) {
    errors.push("sameOriginDefault must be true");
  }

  if (!Array.isArray(manifest.externalTileHostsAllowed)) {
    errors.push("externalTileHostsAllowed must be an empty array");
  } else if (manifest.externalTileHostsAllowed.length > 0) {
    errors.push("externalTileHostsAllowed must be empty (zero external tile hosts allowed)");
  }

  if (!Array.isArray(manifest.layers) || manifest.layers.length === 0) {
    errors.push("layers must be a non-empty array");
  } else {
    const seenIds = new Set<string>();
    manifest.layers.forEach((rawLayer, index) => {
      const prefix = `layers[${index}]`;
      if (!isRecord(rawLayer)) {
        errors.push(`${prefix} must be an object`);
        return;
      }

      if (!isNonEmptyString(rawLayer.id)) {
        errors.push(`${prefix}.id must be a non-empty string`);
      } else if (seenIds.has(rawLayer.id)) {
        errors.push(`${prefix}.id duplicates "${rawLayer.id}"`);
      } else {
        seenIds.add(rawLayer.id);
      }

      if (!isNonEmptyString(rawLayer.label)) {
        errors.push(`${prefix}.label must be a non-empty string`);
      }

      const cidValid = typeof rawLayer.cid === "string" && CID_V1_PATTERN.test(rawLayer.cid);
      if (!cidValid) {
        errors.push(`${prefix}.cid must be a CIDv1 base32 identifier`);
      }

      if (typeof rawLayer.yataversePath !== "string") {
        errors.push(`${prefix}.yataversePath must be a string`);
      } else if (
        CONTROL_CHAR_PATTERN.test(rawLayer.yataversePath) ||
        /^https?:\/\//i.test(rawLayer.yataversePath) ||
        rawLayer.yataversePath.includes("://") ||
        rawLayer.yataversePath.includes("//") ||
        rawLayer.yataversePath.includes("..") ||
        rawLayer.yataversePath.includes("?") ||
        rawLayer.yataversePath.includes("#") ||
        !rawLayer.yataversePath.startsWith("/ipfs/")
      ) {
        errors.push(`${prefix}.yataversePath must be a relative /ipfs/<cid> path with no external host`);
      } else if (cidValid && rawLayer.yataversePath !== `/ipfs/${rawLayer.cid}`) {
        errors.push(`${prefix}.yataversePath must match /ipfs/${rawLayer.cid}`);
      }

      if (typeof rawLayer.encoding !== "string" || !VALID_ENCODINGS.has(rawLayer.encoding)) {
        errors.push(`${prefix}.encoding must be "gzip" or "identity"`);
      }

      if (
        rawLayer.gzipBytes !== undefined &&
        (typeof rawLayer.gzipBytes !== "number" ||
          !Number.isInteger(rawLayer.gzipBytes) ||
          rawLayer.gzipBytes < 0)
      ) {
        errors.push(`${prefix}.gzipBytes must be a non-negative integer`);
      }

      if (!isNonEmptyString(rawLayer.upstream)) {
        errors.push(`${prefix}.upstream must be a non-empty string`);
      }

      if (
        typeof rawLayer.upstreamSha256 !== "string" ||
        !SHA256_HEX_PATTERN.test(rawLayer.upstreamSha256)
      ) {
        errors.push(`${prefix}.upstreamSha256 must be 64 lowercase hex characters`);
      }

      if (
        typeof rawLayer.upstreamBytes !== "number" ||
        !Number.isInteger(rawLayer.upstreamBytes) ||
        rawLayer.upstreamBytes <= 0
      ) {
        errors.push(`${prefix}.upstreamBytes must be a positive integer`);
      }

      if (!isNonEmptyString(rawLayer.license)) {
        errors.push(`${prefix}.license must be a non-empty string`);
      }

      if (!isNonEmptyString(rawLayer.scale)) {
        errors.push(`${prefix}.scale must be a non-empty string`);
      }

      if (typeof rawLayer.layerKind !== "string" || !VALID_LAYER_KINDS.has(rawLayer.layerKind)) {
        errors.push(`${prefix}.layerKind is not a supported layer classification`);
      }

      const hasMinZoom = rawLayer.minZoom !== undefined;
      const hasMaxZoom = rawLayer.maxZoom !== undefined;
      if (
        hasMinZoom &&
        (typeof rawLayer.minZoom !== "number" ||
          !Number.isFinite(rawLayer.minZoom) ||
          rawLayer.minZoom < 0 ||
          rawLayer.minZoom > 24)
      ) {
        errors.push(`${prefix}.minZoom must be a finite number in [0, 24]`);
      }
      if (
        hasMaxZoom &&
        (typeof rawLayer.maxZoom !== "number" ||
          !Number.isFinite(rawLayer.maxZoom) ||
          rawLayer.maxZoom < 0 ||
          rawLayer.maxZoom > 24)
      ) {
        errors.push(`${prefix}.maxZoom must be a finite number in [0, 24]`);
      }
      if (
        typeof rawLayer.minZoom === "number" &&
        typeof rawLayer.maxZoom === "number" &&
        rawLayer.minZoom > rawLayer.maxZoom
      ) {
        errors.push(`${prefix}.minZoom must be <= maxZoom`);
      }

      if (rawLayer.defaultVisible !== undefined && typeof rawLayer.defaultVisible !== "boolean") {
        errors.push(`${prefix}.defaultVisible must be a boolean`);
      }

      if (rawLayer.updatePolicy !== "on-demand-pinned") {
        errors.push(`${prefix}.updatePolicy must be "on-demand-pinned"`);
      }
    });
  }

  return { ok: errors.length === 0, errors };
}

function isAllowlistedBasemapHost(hostname: string): boolean {
  return (
    hostname === "yataverse.com" ||
    hostname.endsWith(".yataverse.com") ||
    hostname === "itonami.cloud" ||
    hostname.endsWith(".itonami.cloud") ||
    hostname === "awai.network" ||
    hostname.endsWith(".awai.network") ||
    hostname === "tauri.localhost"
  );
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === LOOPBACK_IPV4 ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * Resolve a safe URL for a pinned Yataverse basemap layer.
 * Returns same-origin `/ipfs/<cid>` when `origin` is omitted.
 * When `origin` is provided (e.g. Tauri asset/host shells), only allowlisted
 * HTTPS origins (or loopback HTTP/HTTPS origins for local dev) are accepted.
 */
export function resolveYataverseLayerUrl(
  pin: YataverseBasemapLayerPin,
  origin?: string,
): string {
  if (!isSafeYataversePathForCid(pin.yataversePath, pin.cid)) {
    throw new Error("Invalid Yataverse basemap layer pin: expected /ipfs/<cid>");
  }

  if (origin === undefined) {
    return pin.yataversePath;
  }

  if (typeof origin !== "string" || CONTROL_CHAR_PATTERN.test(origin)) {
    throw new Error("Invalid origin for Yataverse basemap layer URL");
  }

  const trimmed = origin.trim();
  if (!trimmed) {
    throw new Error("Origin must not be empty");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Malformed origin URL for Yataverse basemap layer");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Origin must not contain embedded credentials");
  }
  if (parsed.search !== "" || parsed.hash !== "" || parsed.pathname !== "/") {
    throw new Error("Origin must not include a path, query, or fragment");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isLoopbackHost(hostname)) {
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported loopback protocol: ${parsed.protocol}`);
    }
    return `${parsed.origin}${pin.yataversePath}`;
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`Refusing non-HTTPS origin for Yataverse basemap layer: ${parsed.protocol}`);
  }
  if (!isAllowlistedBasemapHost(hostname)) {
    throw new Error(`Untrusted basemap origin host: ${hostname}`);
  }
  return `${parsed.origin}${pin.yataversePath}`;
}

/** Return true if a WGS84 `{ longitude, latitude }` pair is finite and within range. */
export function isValidGeoCoordinate(
  point: { readonly longitude: number; readonly latitude: number } | null | undefined,
): boolean {
  if (!point || typeof point !== "object") return false;
  return (
    typeof point.longitude === "number" &&
    typeof point.latitude === "number" &&
    Number.isFinite(point.longitude) &&
    Number.isFinite(point.latitude) &&
    point.longitude >= -180 &&
    point.longitude <= 180 &&
    point.latitude >= -90 &&
    point.latitude <= 90
  );
}

/** Convert a non-negative finite distance into meters (returns NaN fail-closed on invalid input). */
export function convertDistanceToMeters(distance: number, unit: GeoDistanceUnit): number {
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0) {
    return Number.NaN;
  }
  const factor = DISTANCE_UNIT_TO_METERS[unit];
  if (factor === undefined) return Number.NaN;
  return distance * factor;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Compute Haversine great-circle distance in meters between two WGS84 points (NaN if invalid). */
export function haversineDistanceMeters(
  a: { readonly longitude: number; readonly latitude: number },
  b: { readonly longitude: number; readonly latitude: number },
): number {
  if (!isValidGeoCoordinate(a) || !isValidGeoCoordinate(b)) {
    return Number.NaN;
  }
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLon = Math.sin(dLon / 2);
  const h = sinHalfLat * sinHalfLat + Math.cos(lat1) * Math.cos(lat2) * sinHalfLon * sinHalfLon;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_MEAN_RADIUS_METERS * Math.asin(Math.sqrt(clamped));
}

function isValidViewportBBox(bbox: GeoViewportBBox | null | undefined): boolean {
  if (!bbox || typeof bbox !== "object") return false;
  return (
    typeof bbox.west === "number" &&
    typeof bbox.south === "number" &&
    typeof bbox.east === "number" &&
    typeof bbox.north === "number" &&
    Number.isFinite(bbox.west) &&
    Number.isFinite(bbox.south) &&
    Number.isFinite(bbox.east) &&
    Number.isFinite(bbox.north) &&
    bbox.west >= -180 &&
    bbox.west <= 180 &&
    bbox.east >= -180 &&
    bbox.east <= 180 &&
    bbox.south >= -90 &&
    bbox.south <= 90 &&
    bbox.north >= -90 &&
    bbox.north <= 90 &&
    bbox.south <= bbox.north
  );
}

/**
 * Test whether a WGS84 point falls within a GeoViewportBBox (inclusive).
 * Correctly handles antimeridian-crossing boxes where `bbox.west > bbox.east`.
 */
export function isPointInBoundingBox(
  point: { readonly longitude: number; readonly latitude: number },
  bbox: GeoViewportBBox,
): boolean {
  if (!isValidGeoCoordinate(point) || !isValidViewportBBox(bbox)) {
    return false;
  }
  if (point.latitude < bbox.south || point.latitude > bbox.north) {
    return false;
  }
  if (bbox.west <= bbox.east) {
    return point.longitude >= bbox.west && point.longitude <= bbox.east;
  }
  return point.longitude >= bbox.west || point.longitude <= bbox.east;
}

function matchesSpatialFilter(
  point: { readonly longitude: number; readonly latitude: number },
  filter: GeoSpatialFilterContract,
): boolean {
  if (!isValidGeoCoordinate(point) || !filter || typeof filter !== "object") {
    return false;
  }
  if (filter.type === "withinBoundingBox") {
    return isPointInBoundingBox(point, filter.bbox);
  }
  if (filter.type === "withinDistanceOf") {
    const thresholdMeters = convertDistanceToMeters(filter.distance, filter.unit);
    if (!Number.isFinite(thresholdMeters)) return false;
    const dist = haversineDistanceMeters(point, filter.center);
    return Number.isFinite(dist) && dist <= thresholdMeters;
  }
  return false;
}

/** Filter RealGeoPointContract records by a Palantir-compatible GeoSpatialFilterContract. */
export function filterGeoPoints<T extends RealGeoPointContract>(
  points: readonly T[],
  filter: GeoSpatialFilterContract,
): readonly T[] {
  return points.filter((pt) => matchesSpatialFilter(pt, filter));
}

/**
 * Filter GeoArcContract entries by a GeoSpatialFilterContract.
 * Both endpoints must be valid WGS84 coordinates; matches when either endpoint satisfies the filter.
 */
export function filterGeoArcs<T extends GeoArcContract>(
  arcs: readonly T[],
  filter: GeoSpatialFilterContract,
): readonly T[] {
  return arcs.filter((arc) => {
    if (!isValidGeoCoordinate(arc.from) || !isValidGeoCoordinate(arc.to)) {
      return false;
    }
    return matchesSpatialFilter(arc.from, filter) || matchesSpatialFilter(arc.to, filter);
  });
}

function toStrictFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseGeoJsonPoint(value: unknown): { longitude: number; latitude: number } | null {
  if (!isRecord(value) || value.type !== "Point" || !Array.isArray(value.coordinates)) {
    return null;
  }
  if (value.coordinates.length < 2) return null;
  const longitude = toStrictFiniteNumber(value.coordinates[0]);
  const latitude = toStrictFiniteNumber(value.coordinates[1]);
  if (longitude === null || latitude === null) return null;
  const candidate = { longitude, latitude };
  return isValidGeoCoordinate(candidate) ? candidate : null;
}

function extractCoordinateFromRow(
  row: OsdkRowLike,
  options: {
    readonly geoPointKey?: string;
    readonly latitudeKey?: string;
    readonly longitudeKey?: string;
  },
): { longitude: number; latitude: number } | null {
  if (options.geoPointKey !== undefined) {
    return parseGeoJsonPoint(row[options.geoPointKey]);
  }
  if (options.latitudeKey !== undefined || options.longitudeKey !== undefined) {
    const latKey = options.latitudeKey ?? "latitude";
    const lonKey = options.longitudeKey ?? "longitude";
    const latitude = toStrictFiniteNumber(row[latKey]);
    const longitude = toStrictFiniteNumber(row[lonKey]);
    if (latitude === null || longitude === null) return null;
    const candidate = { longitude, latitude };
    return isValidGeoCoordinate(candidate) ? candidate : null;
  }

  for (const key of DEFAULT_GEOJSON_KEYS) {
    const parsed = parseGeoJsonPoint(row[key]);
    if (parsed) return parsed;
  }

  for (const [latKey, lonKey] of DEFAULT_COORD_PAIRS) {
    if (!(latKey in row) || !(lonKey in row)) continue;
    const latitude = toStrictFiniteNumber(row[latKey]);
    const longitude = toStrictFiniteNumber(row[lonKey]);
    if (latitude === null || longitude === null) continue;
    const candidate = { longitude, latitude };
    if (isValidGeoCoordinate(candidate)) return candidate;
  }
  return null;
}

function pickFirstString(row: OsdkRowLike, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim() !== "") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function isScalarPropertyValue(value: unknown): value is string | number | boolean | null {
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "boolean") return true;
  return typeof value === "number" && Number.isFinite(value);
}

function collectScalarProperties(
  row: OsdkRowLike,
  propertyKeys: readonly string[] | undefined,
  excludedKeys: ReadonlySet<string>,
): Readonly<Record<string, string | number | boolean | null>> | undefined {
  const out: Record<string, string | number | boolean | null> = {};
  const keys = propertyKeys ?? Object.keys(row).filter((k) => !k.startsWith("$") && !excludedKeys.has(k));
  for (const key of keys) {
    const value = row[key];
    if (isScalarPropertyValue(value)) {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Convert `@osdk/client` object rows into validated `RealGeoPointContract[]`.
 * Supports Palantir GeoJSON `geopoint` (`{ type: "Point", coordinates: [lon, lat] }`)
 * as well as `{ latitude, longitude }` / `{ lat, lon }` / `{ lat, lng }` fields.
 * Rejects invalid, NaN, out-of-range coordinates and missing `sourceRef` fail-closed.
 */
export function fromOsdkGeoObjects<TRow extends OsdkRowLike = OsdkRowLike>(
  rows: readonly TRow[],
  options: FromOsdkGeoObjectsOptions<TRow>,
): readonly RealGeoPointContract[] {
  const idKeys = options.idKey ? [options.idKey] : ["$primaryKey", "id", "rid", "key"];
  const labelKeys = options.labelKey
    ? [options.labelKey]
    : ["$title", "title", "label", "name", ...idKeys];
  const excluded = new Set<string>([
    ...DEFAULT_GEOJSON_KEYS,
    "latitude",
    "longitude",
    "lat",
    "lon",
    "lng",
    ...(options.geoPointKey ? [options.geoPointKey] : []),
    ...(options.latitudeKey ? [options.latitudeKey] : []),
    ...(options.longitudeKey ? [options.longitudeKey] : []),
  ]);

  const results: RealGeoPointContract[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isRecord(row)) continue;
    const rawSourceRef =
      typeof options.sourceRef === "function" ? options.sourceRef(row) : options.sourceRef;
    if (!isNonEmptyString(rawSourceRef)) continue;
    const coord = extractCoordinateFromRow(row, options);
    if (!coord) continue;
    const id = pickFirstString(row, idKeys) ?? `geo-${i + 1}`;
    const label = pickFirstString(row, labelKeys) ?? id;
    const properties = collectScalarProperties(row, options.propertyKeys, excluded);
    results.push({
      id,
      label,
      longitude: coord.longitude,
      latitude: coord.latitude,
      sourceRef: rawSourceRef.trim(),
      ...(properties ? { properties } : {}),
    });
  }
  return results;
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => formatFieldValue(item)).join(", ");
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function humanizeKey(key: string): string {
  return key
    .replace(/^\$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
}

function sanitizeObjectViewField(field: ObjectViewField): ObjectViewField {
  if (field.url === undefined) return field;
  const safeUrl = safeHref(field.url);
  if (safeUrl) return { ...field, url: safeUrl };
  const { url: _dropped, ...rest } = field;
  return rest;
}

function sanitizeLinkRef(link: ObjectViewLinkRef): ObjectViewLinkRef {
  const safeUrl = link.url !== undefined ? safeHref(link.url) : null;
  const validGeo = link.geoAnchor && isValidGeoCoordinate(link.geoAnchor) ? link.geoAnchor : undefined;
  const { url: _u, geoAnchor: _g, ...rest } = link;
  return {
    ...rest,
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(validGeo ? { geoAnchor: validGeo } : {}),
  };
}

function sanitizeDeepLinks(
  raw: ObjectViewContract["deepLinks"],
): ObjectViewContract["deepLinks"] | undefined {
  if (!raw) return undefined;
  const mapUrl = raw.mapUrl !== undefined ? safeHref(raw.mapUrl) : null;
  const wikiUrl = raw.wikiUrl !== undefined ? safeHref(raw.wikiUrl) : null;
  const observatoryUrl = raw.observatoryUrl !== undefined ? safeHref(raw.observatoryUrl) : null;
  const workbenchUrl = raw.workbenchUrl !== undefined ? safeHref(raw.workbenchUrl) : null;
  const out = {
    ...(mapUrl ? { mapUrl } : {}),
    ...(wikiUrl ? { wikiUrl } : {}),
    ...(observatoryUrl ? { observatoryUrl } : {}),
    ...(workbenchUrl ? { workbenchUrl } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseExplorerFieldArray(value: unknown): ObjectViewField[] | null {
  if (!Array.isArray(value)) return null;
  const fields: ObjectViewField[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    if (typeof item.key !== "string" || typeof item.label !== "string" || typeof item.value !== "string") {
      return null;
    }
    const badge =
      typeof item.badge === "boolean"
        ? item.badge
        : typeof item.badge === "string" && VALID_BADGE_TONES.has(item.badge)
          ? (item.badge as TwinBadgeTone)
          : undefined;
    fields.push(
      sanitizeObjectViewField({
        key: item.key,
        label: item.label,
        value: item.value,
        ...(typeof item.mono === "boolean" ? { mono: item.mono } : {}),
        ...(badge !== undefined ? { badge } : {}),
        ...(typeof item.url === "string" ? { url: item.url } : {}),
      }),
    );
  }
  return fields;
}

function parseBadgeObject(
  value: unknown,
): { readonly label: string; readonly tone?: TwinBadgeTone } | undefined {
  if (!isRecord(value) || !isNonEmptyString(value.label)) return undefined;
  const tone =
    typeof value.tone === "string" && VALID_BADGE_TONES.has(value.tone)
      ? (value.tone as TwinBadgeTone)
      : undefined;
  return tone ? { label: value.label, tone } : { label: value.label };
}

/**
 * Build a Palantir-compatible ObjectViewContract from either an `@osdk/client`
 * object record or an `ObjectExplorerRecord`. Sanitizes all URLs with `safeHref`
 * and attaches `geoAnchor` only when valid coordinates and `sourceRef` are present.
 */
export function buildObjectViewFromOsdkRecord<TRow extends OsdkRowLike = OsdkRowLike>(
  record: TRow,
  options: BuildObjectViewOptions<TRow> = {},
): ObjectViewContract {
  const objectType =
    options.objectType ??
    pickFirstString(record, ["$objectType", "objectType", "type"]) ??
    "Object";
  const primaryKey =
    options.primaryKey ??
    pickFirstString(record, ["$primaryKey", "primaryKey", "id", "key"]) ??
    "unknown";
  const rid =
    options.rid ??
    pickFirstString(record, ["$rid", "rid"]) ??
    `ri.ontology.main.object.${objectType}.${primaryKey}`;
  const titleKeys = options.titleKey
    ? [options.titleKey]
    : ["$title", "title", "name", "label", "$primaryKey", "id"];
  const title = pickFirstString(record, titleKeys) ?? primaryKey;
  const subtitle = options.subtitleKey
    ? pickFirstString(record, [options.subtitleKey])
    : pickFirstString(record, ["subtitle"]);
  const summary = options.summaryKey
    ? pickFirstString(record, [options.summaryKey])
    : pickFirstString(record, ["summary"]);

  const rawBadge =
    typeof options.statusBadge === "function"
      ? options.statusBadge(record)
      : options.statusBadge ?? parseBadgeObject(record.statusBadge) ?? parseBadgeObject(record.badge);

  let properties: ObjectViewField[];
  if (options.fields) {
    properties = options.fields.map((entry) => {
      const spec: OsdkFieldMapping<TRow> = typeof entry === "string" ? { key: entry } : entry;
      const raw = record[spec.key];
      const badgeVal = typeof spec.badge === "function" ? spec.badge(raw, record) : spec.badge;
      const urlVal = typeof spec.url === "function" ? spec.url(record) : spec.url;
      return sanitizeObjectViewField({
        key: spec.key,
        label: spec.label ?? humanizeKey(spec.key),
        value: spec.format ? spec.format(raw, record) : formatFieldValue(raw),
        ...(spec.mono !== undefined ? { mono: spec.mono } : {}),
        ...(badgeVal !== undefined ? { badge: badgeVal } : {}),
        ...(urlVal !== undefined ? { url: urlVal } : {}),
      });
    });
  } else {
    const explorerFields = parseExplorerFieldArray(record.fields);
    if (explorerFields) {
      properties = explorerFields;
    } else {
      properties = Object.keys(record)
        .filter((k) => !k.startsWith("$") && (isScalarPropertyValue(record[k]) || Array.isArray(record[k])))
        .map((k) =>
          sanitizeObjectViewField({
            key: k,
            label: humanizeKey(k),
            value: formatFieldValue(record[k]),
          }),
        );
    }
  }

  const rawSourceRef =
    typeof options.geoSourceRef === "function"
      ? options.geoSourceRef(record)
      : options.geoSourceRef ?? pickFirstString(record, ["sourceRef"]);
  let geoAnchor: RealGeoPointContract | undefined;
  if (isNonEmptyString(rawSourceRef)) {
    const coord = extractCoordinateFromRow(record, options);
    if (coord) {
      geoAnchor = {
        id: primaryKey,
        label: title,
        longitude: coord.longitude,
        latitude: coord.latitude,
        sourceRef: rawSourceRef.trim(),
      };
    }
  }

  const rawOutbound =
    typeof options.outboundLinks === "function"
      ? options.outboundLinks(record)
      : options.outboundLinks ?? [];
  const rawInbound =
    typeof options.inboundLinks === "function"
      ? options.inboundLinks(record)
      : options.inboundLinks ?? [];
  const rawDeepLinks =
    typeof options.deepLinks === "function" ? options.deepLinks(record) : options.deepLinks;
  const deepLinks = sanitizeDeepLinks(rawDeepLinks);
  const rawActions =
    typeof options.actions === "function" ? options.actions(record) : options.actions;

  return {
    rid,
    objectType,
    primaryKey,
    ...(options.domainId !== undefined ? { domainId: options.domainId } : {}),
    title,
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(rawBadge !== undefined ? { statusBadge: rawBadge } : {}),
    ...(geoAnchor !== undefined ? { geoAnchor } : {}),
    properties,
    outboundLinks: rawOutbound.map(sanitizeLinkRef),
    inboundLinks: rawInbound.map(sanitizeLinkRef),
    ...(deepLinks !== undefined ? { deepLinks } : {}),
    ...(rawActions !== undefined ? { actions: [...rawActions] } : {}),
  };
}

function isEdgeConditionActive(edge: VertexEdge, activeToggleIds: ReadonlySet<string>): boolean {
  const cond = edge.conditionKey?.trim();
  if (!cond) return true;
  if (cond.startsWith("!")) {
    const target = cond.slice(1).trim();
    return target ? !activeToggleIds.has(target) : true;
  }
  return activeToggleIds.has(cond);
}

/**
 * Deterministically evaluate What-if impact across a Vertex graph and its linked
 * GeoArcContract entries relative to the graph's default toggle baseline.
 */
export function evaluateVertexScenarioImpact(
  contract: Pick<VertexScenarioContract, "scenarioId" | "graph" | "linkedArcs">,
  activeToggleIds: readonly string[],
): VertexScenarioImpactDelta {
  const normalizedActive = [...new Set(activeToggleIds)];
  const activeSet = new Set(normalizedActive);
  const baselineSet = new Set(
    contract.graph.whatIfToggles.filter((t) => Boolean(t.defaultOn)).map((t) => t.id),
  );

  const impactedEdgeIds: string[] = [];
  const impactedEdgeSet = new Set<string>();
  const impactedNodeSet = new Set<string>();
  const activeAdjacency = new Map<string, string[]>();
  let activeEdgeCount = 0;

  contract.graph.edges.forEach((edge, idx) => {
    const edgeId = edge.id ?? `edge-${idx}`;
    const nowActive = isEdgeConditionActive(edge, activeSet);
    const wasActive = isEdgeConditionActive(edge, baselineSet);
    if (nowActive) {
      activeEdgeCount += 1;
      const list = activeAdjacency.get(edge.from) ?? [];
      list.push(edge.to);
      activeAdjacency.set(edge.from, list);
    }

    const cond = edge.conditionKey?.trim();
    const isActivePositiveCond = Boolean(cond && !cond.startsWith("!") && nowActive);
    if (nowActive !== wasActive || isActivePositiveCond) {
      impactedEdgeIds.push(edgeId);
      impactedEdgeSet.add(edgeId);
      impactedNodeSet.add(edge.from);
      impactedNodeSet.add(edge.to);
    }
  });

  // Propagate downstream impact along currently active edges (cycle-safe BFS).
  const queue = [...impactedNodeSet];
  let cursor = 0;
  while (cursor < queue.length) {
    const current = queue[cursor];
    cursor += 1;
    const neighbors = activeAdjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!impactedNodeSet.has(next)) {
        impactedNodeSet.add(next);
        queue.push(next);
      }
    }
  }

  // Order impacted node IDs deterministically by graph node declaration order.
  const impactedNodeIds: string[] = [];
  const addedNodes = new Set<string>();
  for (const node of contract.graph.nodes) {
    if (impactedNodeSet.has(node.id) && !addedNodes.has(node.id)) {
      impactedNodeIds.push(node.id);
      addedNodes.add(node.id);
    }
  }
  for (const id of impactedNodeSet) {
    if (!addedNodes.has(id)) {
      impactedNodeIds.push(id);
      addedNodes.add(id);
    }
  }

  const impactedArcIds: string[] = [];
  let totalDistanceKm = 0;
  let totalWeight = 0;
  for (const arc of contract.linkedArcs ?? []) {
    const impacted =
      arc.scenarioAffected === true ||
      impactedNodeSet.has(arc.fromId) ||
      impactedNodeSet.has(arc.toId) ||
      impactedEdgeSet.has(arc.id);
    if (!impacted) continue;
    impactedArcIds.push(arc.id);
    if (typeof arc.distanceKm === "number" && Number.isFinite(arc.distanceKm) && arc.distanceKm >= 0) {
      totalDistanceKm += arc.distanceKm;
    } else if (isValidGeoCoordinate(arc.from) && isValidGeoCoordinate(arc.to)) {
      const meters = haversineDistanceMeters(arc.from, arc.to);
      if (Number.isFinite(meters)) totalDistanceKm += meters / 1_000;
    }
    if (typeof arc.weight === "number" && Number.isFinite(arc.weight)) {
      totalWeight += arc.weight;
    }
  }

  const explanation = contract.graph.resolveExplanation(normalizedActive);
  const rules: VertexExplanationRule[] = explanation.rules.map((rule) =>
    typeof rule === "string" ? { label: rule } : rule,
  );
  const summary =
    explanation.summary ??
    `${impactedEdgeIds.length} edge(s), ${impactedNodeIds.length} node(s), and ${impactedArcIds.length} arc(s) impacted under ${normalizedActive.length} active toggle(s).`;

  return {
    scenarioId: contract.scenarioId,
    activeToggleIds: normalizedActive,
    impactedNodeIds,
    impactedEdgeIds,
    impactedArcIds,
    metrics: {
      activeToggleCount: normalizedActive.length,
      activeEdgeCount,
      totalEdgeCount: contract.graph.edges.length,
      impactedNodeCount: impactedNodeIds.length,
      impactedEdgeCount: impactedEdgeIds.length,
      impactedArcCount: impactedArcIds.length,
      impactedArcTotalDistanceKm: Math.round(totalDistanceKm * 1_000) / 1_000,
      impactedArcTotalWeight: Math.round(totalWeight * 1_000) / 1_000,
    },
    summary,
    rules,
  };
}
