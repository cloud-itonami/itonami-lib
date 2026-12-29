// @itonami/series-app/digital-twin-views — Phase 4: Sub-Earth Street Ontology SDK
// Pure, zero-external-runtime-dependency L-1..L-4 reference frames,
// unified cosmic-to-sub-earth zoom hysteresis, IPFS tile manifest validation,
// strict frustum LOD, Street View PII gate, object ontology BFS,
// and deterministic compliance what-if (proposal-only, grants-authority-false).

import type { CosmicScaleId, ContinuousZoomDirection } from "./types.ts";
import { isValidGeoCoordinate } from "./geo-sdk.ts";

// ── Types ───────────────────────────────────────────────────────────────────

export type SubEarthScaleId = "L-1" | "L-2" | "L-3" | "L-4";
export type UnifiedDigitalTwinScaleId = CosmicScaleId | SubEarthScaleId;
export type SubEarthRenderingPlane =
  | "map-2.5d"
  | "3d-tiles-citygml"
  | "street-3d-first-person"
  | "object-graph-drilldown";

export interface SubEarthReferenceFrame {
  readonly scaleId: SubEarthScaleId;
  readonly label: string;
  readonly minSpanLog10Km: number;
  readonly maxSpanLog10Km: number;
  readonly h3ResolutionRange: readonly [number, number];
  readonly renderingPlane: SubEarthRenderingPlane;
  readonly lazyBudgetNote: string;
}

export interface UnifiedScaleThreshold {
  readonly scaleId: UnifiedDigitalTwinScaleId;
  readonly minSpanLog10Km: number;
  readonly maxSpanLog10Km: number;
  readonly hysteresisLog10: number;
}

export interface UnifiedZoomTransitionResult {
  readonly currentScaleId: UnifiedDigitalTwinScaleId;
  readonly targetScaleId: UnifiedDigitalTwinScaleId;
  readonly changed: boolean;
  readonly direction: ContinuousZoomDirection;
  readonly reason: "hysteresis-hold" | "threshold-crossed" | "within-scale" | "invalid-input";
  readonly spanLog10Km: number | null;
  readonly normalizedScaleProgress: number;
}

export interface SpatialBBox {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
}

export type SubEarthTileKind = "geometry-3d" | "semantic-graph";
export type StreetPiiGateStatus =
  | "not-applicable-cadastre"
  | "redacted-verified"
  | "metadata-only"
  | "rejected-pii-gate";

export interface SubEarthSpatialTilePin {
  readonly id: string;
  readonly scaleId: SubEarthScaleId;
  readonly kind: SubEarthTileKind;
  readonly url: string;
  readonly compressedSha256: string;
  readonly rawSha256: string;
  readonly bbox: SpatialBBox;
  readonly h3Resolution: number;
  readonly commercialOk: boolean;
  readonly licenseVerified: boolean;
  readonly piiGateStatus: StreetPiiGateStatus;
}

export interface SubEarthSpatialManifestContract {
  readonly schemaVersion: "yataverse.sub-earth-tiles-manifest.v1";
  readonly externalTileHostsAllowed: readonly [];
  readonly tiles: readonly SubEarthSpatialTilePin[];
}

export interface SubEarthTileSelection {
  readonly activeScaleId: UnifiedDigitalTwinScaleId;
  readonly activeTiles: readonly SubEarthSpatialTilePin[];
  readonly semanticGraphIncluded: boolean;
  readonly rejectedCount: number;
}

export interface StreetViewAdmissionInput {
  readonly tilePin: SubEarthSpatialTilePin;
  readonly containsPersonalOwnerPii: boolean;
  readonly facesRedacted: boolean;
  readonly platesRedacted: boolean;
}

export interface StreetViewAdmissionResult {
  readonly admitted: boolean;
  readonly piiGateStatus: StreetPiiGateStatus;
  readonly reason: string;
}

export type StreetOntologyDomain =
  | "space-3d"
  | "construction"
  | "procurement"
  | "commodity-unspsc"
  | "corporate"
  | "legal-statute";

export type StreetEpistemicStatus = "observed" | "hypothesis";

export interface StreetOntologyNode {
  readonly rid: string;
  readonly label: string;
  readonly domain: StreetOntologyDomain;
  readonly epistemicStatus: StreetEpistemicStatus;
}

export interface StreetOntologyEdge {
  readonly sourceRid: string;
  readonly targetRid: string;
  readonly edgeDomain: StreetOntologyDomain;
}

export interface StreetGraphTraversalResult {
  readonly rootRid: string;
  readonly visitedRids: readonly string[];
  readonly domainsReached: readonly StreetOntologyDomain[];
  readonly observedCount: number;
  readonly hypothesisCount: number;
  readonly hopCount: number;
}

export type StreetComplianceShockKind =
  | "roadwork-lane-closure"
  | "supplier-material-halt"
  | "permit-expiry-audit";

export interface StreetComplianceWhatIfInput {
  readonly shockKind: StreetComplianceShockKind;
  readonly affectedRids: readonly string[];
  readonly nodes: readonly StreetOntologyNode[];
  readonly edges: readonly StreetOntologyEdge[];
  readonly maxHops: number;
}

export interface StreetComplianceWhatIfResult {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly shockKind: StreetComplianceShockKind;
  readonly stressScoreByRid: Readonly<Record<string, number>>;
  readonly governingStatutes: readonly string[];
  readonly impactedCorporates: readonly string[];
  readonly impactedCommodities: readonly string[];
  readonly summary: string;
}

// ── Constants ───────────────────────────────────────────────────────────────

export const SUB_EARTH_REFERENCE_FRAMES: readonly SubEarthReferenceFrame[] = [
  {
    scaleId: "L-1", label: "L-1 City District",
    minSpanLog10Km: 0.3, maxSpanLog10Km: 2.3,
    h3ResolutionRange: [12, 9],
    renderingPlane: "3d-tiles-citygml",
    lazyBudgetNote: "street-level tiles, on-demand",
  },
  {
    scaleId: "L-2", label: "L-2 Metropolitan Ward",
    minSpanLog10Km: -0.82, maxSpanLog10Km: 0.3,
    h3ResolutionRange: [9, 7],
    renderingPlane: "map-2.5d",
    lazyBudgetNote: "ward-level tiles, cached",
  },
  {
    scaleId: "L-3", label: "L-3 Regional Corridor",
    minSpanLog10Km: -2.3, maxSpanLog10Km: -0.82,
    h3ResolutionRange: [7, 6],
    renderingPlane: "object-graph-drilldown",
    lazyBudgetNote: "corridor graph, lazy",
  },
  {
    scaleId: "L-4", label: "L-4 Continental Sub-Earth",
    minSpanLog10Km: -Infinity, maxSpanLog10Km: -2.3,
    h3ResolutionRange: [6, 4],
    renderingPlane: "object-graph-drilldown",
    lazyBudgetNote: "continental graph, preloaded",
  },
] as const;

const ALL_UNIFIED_SCALE_IDS = new Set<string>([
  "L-1", "L-2", "L-3", "L-4",
  "earth", "earth-moon", "solar-system", "milky-way", "cosmos",
]);

const DEFAULT_HYSTERESIS = 0.18;

export const UNIFIED_CONTINUOUS_SCALE_THRESHOLDS: readonly UnifiedScaleThreshold[] = [
  { scaleId: "L-4", minSpanLog10Km: -Infinity, maxSpanLog10Km: -2.3, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "L-3", minSpanLog10Km: -2.3, maxSpanLog10Km: -0.82, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "L-2", minSpanLog10Km: -0.82, maxSpanLog10Km: 0.3, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "L-1", minSpanLog10Km: 0.3, maxSpanLog10Km: 2.3, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "earth", minSpanLog10Km: 2.3, maxSpanLog10Km: 4.4, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "earth-moon", minSpanLog10Km: 4.4, maxSpanLog10Km: 6.2, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "solar-system", minSpanLog10Km: 6.2, maxSpanLog10Km: 10.3, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "milky-way", minSpanLog10Km: 10.3, maxSpanLog10Km: 18.5, hysteresisLog10: DEFAULT_HYSTERESIS },
  { scaleId: "cosmos", minSpanLog10Km: 18.5, maxSpanLog10Km: Infinity, hysteresisLog10: DEFAULT_HYSTERESIS },
] as const;

// ── Helpers ─────────────────────────────────────────────────────────────────

function unifiedInvalid(currentScaleId: UnifiedDigitalTwinScaleId): UnifiedZoomTransitionResult {
  return {
    currentScaleId, targetScaleId: currentScaleId, changed: false,
    direction: "stay", reason: "invalid-input",
    spanLog10Km: null, normalizedScaleProgress: 0,
  };
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function isSubEarthScale(id: string): boolean {
  return ["L-1", "L-2", "L-3", "L-4"].includes(id);
}

function isCosmicScale(id: string): boolean {
  return ["earth", "earth-moon", "solar-system", "milky-way", "cosmos"].includes(id);
}

// ── resolveUnifiedScaleFromZoomSpan ─────────────────────────────────────────

export function resolveUnifiedScaleFromZoomSpan(
  currentScaleId: UnifiedDigitalTwinScaleId,
  viewSpanKm: number,
  thresholds: readonly UnifiedScaleThreshold[] = UNIFIED_CONTINUOUS_SCALE_THRESHOLDS,
): UnifiedZoomTransitionResult {
  if (!ALL_UNIFIED_SCALE_IDS.has(currentScaleId)) return unifiedInvalid(currentScaleId);
  if (!Number.isFinite(viewSpanKm) || viewSpanKm <= 0) return unifiedInvalid(currentScaleId);
  if (!Array.isArray(thresholds) || thresholds.length === 0) return unifiedInvalid(currentScaleId);

  const log10Span = Math.log10(viewSpanKm);

  // find the threshold band that contains the span
  let band: UnifiedScaleThreshold | null = null;
  for (const t of thresholds) {
    if (log10Span >= t.minSpanLog10Km && log10Span < t.maxSpanLog10Km) {
      band = t;
      break;
    }
  }
  if (!band) {
    // span outside all bands — snap to last threshold whose max is exceeded
    for (const t of thresholds) {
      if (log10Span > t.maxSpanLog10Km) band = t;
    }
    if (!band) return unifiedInvalid(currentScaleId); // span below all bands
  }

  const hyst = band.hysteresisLog10;
  const inCurrent = currentScaleId === band.scaleId;
  const nearBoundaryLow = log10Span >= band.minSpanLog10Km && log10Span < band.minSpanLog10Km + hyst;
  const nearBoundaryHigh = log10Span > band.maxSpanLog10Km - hyst && log10Span <= band.maxSpanLog10Km;

  if (inCurrent) {
    return {
      currentScaleId, targetScaleId: currentScaleId, changed: false,
      direction: "stay", reason: "within-scale",
      spanLog10Km: log10Span, normalizedScaleProgress: 0,
    };
  }

  // determine direction relative to current
  const currentIdx = thresholds.findIndex((t) => t.scaleId === currentScaleId);
  const bandIdx = thresholds.findIndex((t) => t.scaleId === band.scaleId);
  const direction: ContinuousZoomDirection = bandIdx > currentIdx ? "zoom-in" : "zoom-out";

  // hysteresis hold at boundaries
  if ((nearBoundaryLow || nearBoundaryHigh) && currentScaleId !== band.scaleId) {
    return {
      currentScaleId, targetScaleId: band.scaleId, changed: false,
      direction: "stay", reason: "hysteresis-hold",
      spanLog10Km: log10Span, normalizedScaleProgress: 0,
    };
  }

  return {
    currentScaleId, targetScaleId: band.scaleId, changed: true,
    direction, reason: "threshold-crossed",
    spanLog10Km: log10Span,
    normalizedScaleProgress: Math.max(0, Math.min(1, (log10Span - band.minSpanLog10Km) / (band.maxSpanLog10Km - band.minSpanLog10Km || 1))),
  };
}

// ── validateSubEarthTileManifest ────────────────────────────────────────────

export function validateSubEarthTileManifest(
  manifest: unknown,
): { valid: boolean; errors: readonly string[] } {
  const errors: string[] = [];
  if (!manifest || typeof manifest !== "object") return { valid: false, errors: ["manifest-not-object"] };
  const m = manifest as Record<string, unknown>;
  if (m.schemaVersion !== "yataverse.sub-earth-tiles-manifest.v1") errors.push("invalid-schema-version");
  if (!Array.isArray(m.externalTileHostsAllowed) || m.externalTileHostsAllowed.length !== 0)
    errors.push("external-hosts-must-be-empty");
  const tiles = m.tiles;
  if (!Array.isArray(tiles)) return { valid: false, errors: [...errors, "tiles-not-array"] };

  const seenIds = new Set<string>();
  for (let i = 0; i < tiles.length; i++) {
    const pin = tiles[i] as Record<string, unknown>;
    if (!pin || typeof pin !== "object") { errors.push(`tile[${i}]-not-object`); continue; }
    const id = pin.id;
    if (typeof id !== "string" || id.length === 0 || seenIds.has(id)) errors.push(`tile[${i}]-bad-id`);
    seenIds.add(id as string);
    if (typeof pin.scaleId !== "string" || !isSubEarthScale(pin.scaleId)) errors.push(`tile[${i}]-invalid-scaleId`);
    if (typeof pin.kind !== "string" || (pin.kind !== "geometry-3d" && pin.kind !== "semantic-graph"))
      errors.push(`tile[${i}]-invalid-kind`);
    const url = pin.url;
    if (typeof url !== "string" || !url.startsWith("/ipfs/") || url === "/ipfs/")
      errors.push(`tile[${i}]-invalid-url`);
    const cSha = pin.compressedSha256;
    const rSha = pin.rawSha256;
    if (typeof cSha !== "string" || !SHA256_HEX_RE.test(cSha)) errors.push(`tile[${i}]-bad-compressedSha256`);
    if (typeof rSha !== "string" || !SHA256_HEX_RE.test(rSha)) errors.push(`tile[${i}]-bad-rawSha256`);
    const bbox = pin.bbox as Record<string, unknown> | undefined;
    if (!bbox) { errors.push(`tile[${i}]-missing-bbox`); }
    else {
      for (const k of ["minLon", "minLat", "maxLon", "maxLat"] as const) {
        if (typeof bbox[k] !== "number" || !Number.isFinite(bbox[k])) errors.push(`tile[${i}]-bbox-${k}-invalid`);
      }
      if (bbox) {
        if ((bbox.minLon as number) >= (bbox.maxLon as number)) errors.push(`tile[${i}]-bbox-lon-inverted`);
        if ((bbox.minLat as number) >= (bbox.maxLat as number)) errors.push(`tile[${i}]-bbox-lat-inverted`);
        const minLon = bbox.minLon as number;
        const minLat = bbox.minLat as number;
        const maxLon = bbox.maxLon as number;
        const maxLat = bbox.maxLat as number;
        if (minLon < -180 || minLon > 180 || maxLon < -180 || maxLon > 180 ||
            minLat < -90 || minLat > 90 || maxLat < -90 || maxLat > 90)
          errors.push(`tile[${i}]-bbox-out-of-range`);
      }
    }
    if (typeof pin.h3Resolution !== "number" || !Number.isInteger(pin.h3Resolution) || pin.h3Resolution <= 0)
      errors.push(`tile[${i}]-invalid-h3Resolution`);
    if (pin.commercialOk !== true) errors.push(`tile[${i}]-commercialOk-false`);
    if (pin.licenseVerified !== true) errors.push(`tile[${i}]-licenseVerified-false`);
    if (typeof pin.piiGateStatus !== "string" || !["not-applicable-cadastre", "redacted-verified", "metadata-only", "rejected-pii-gate"].includes(pin.piiGateStatus))
      errors.push(`tile[${i}]-invalid-piiGateStatus`);
  }
  return { valid: errors.length === 0, errors };
}

// ── selectSubEarthTilesForFrustum ───────────────────────────────────────────

export function selectSubEarthTilesForFrustum(
  manifest: SubEarthSpatialManifestContract,
  activeScaleId: UnifiedDigitalTwinScaleId,
  viewportBbox: SpatialBBox,
  includeSemanticGraph: boolean = false,
): SubEarthTileSelection {
  // STRICT LOD: L0..L4 (cosmic) return zero tiles
  if (!isSubEarthScale(activeScaleId)) {
    return { activeScaleId, activeTiles: [], semanticGraphIncluded: false, rejectedCount: 0 };
  }

  const activeTiles: SubEarthSpatialTilePin[] = [];
  let rejected = 0;
  const tiles = manifest.tiles;
  if (!Array.isArray(tiles)) return { activeScaleId, activeTiles: [], semanticGraphIncluded: false, rejectedCount: 0 };

  for (const pin of tiles) {
    // filter by active scale
    if (pin.scaleId !== activeScaleId) continue;
    // kind filter: geometry-3d always; semantic-graph only if requested
    if (pin.kind === "semantic-graph" && !includeSemanticGraph) { rejected++; continue; }
    // bbox intersection check
    if (!bboxIntersects(pin.bbox, viewportBbox)) { rejected++; continue; }
    activeTiles.push(pin);
  }
  return { activeScaleId, activeTiles, semanticGraphIncluded: includeSemanticGraph, rejectedCount: rejected };
}

function bboxIntersects(a: SpatialBBox, b: SpatialBBox): boolean {
  return !(a.minLon > b.maxLon || a.maxLon < b.minLon || a.minLat > b.maxLat || a.maxLat < b.minLat);
}

// ── evaluateStreetViewPiiGate ───────────────────────────────────────────────

export function evaluateStreetViewPiiGate(input: StreetViewAdmissionInput): StreetViewAdmissionResult {
  if (!input || typeof input !== "object")
    return { admitted: false, piiGateStatus: "rejected-pii-gate", reason: "invalid-input" };
  const { tilePin, containsPersonalOwnerPii, facesRedacted, platesRedacted } = input;
  if (tilePin.commercialOk !== true)
    return { admitted: false, piiGateStatus: "rejected-pii-gate", reason: "commercialOk-false" };
  if (tilePin.licenseVerified !== true)
    return { admitted: false, piiGateStatus: "rejected-pii-gate", reason: "licenseVerified-false" };
  if (containsPersonalOwnerPii === true)
    return { admitted: false, piiGateStatus: "rejected-pii-gate", reason: "personal-owner-pii-detected" };
  if (tilePin.piiGateStatus === "metadata-only")
    return { admitted: true, piiGateStatus: "metadata-only", reason: "metadata-only-no-face-data" };
  // for other non-metadata-only statuses, require full redaction
  if (!facesRedacted || !platesRedacted)
    return { admitted: false, piiGateStatus: "rejected-pii-gate", reason: "incomplete-redaction" };
  return { admitted: true, piiGateStatus: "redacted-verified", reason: "full-redaction-verified" };
}

// ── traverseStreetObjectOntology ────────────────────────────────────────────

export function traverseStreetObjectOntology(
  rootRid: string,
  nodes: readonly StreetOntologyNode[],
  edges: readonly StreetOntologyEdge[],
  maxHops: number = 7,
): StreetGraphTraversalResult {
  if (!rootRid || typeof rootRid !== "string")
    return { rootRid: rootRid ?? "", visitedRids: [], domainsReached: [], observedCount: 0, hypothesisCount: 0, hopCount: 0 };
  if (!Array.isArray(nodes) || !Array.isArray(edges))
    return { rootRid, visitedRids: [], domainsReached: [], observedCount: 0, hypothesisCount: 0, hopCount: 0 };

  const nodeMap = new Map<string, StreetOntologyNode>();
  for (const n of nodes) nodeMap.set(n.rid, n);

  // build adjacency (undirected)
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!adj.has(e.sourceRid)) adj.set(e.sourceRid, []);
    if (!adj.has(e.targetRid)) adj.set(e.targetRid, []);
    adj.get(e.sourceRid)!.push(e.targetRid);
    adj.get(e.targetRid)!.push(e.sourceRid);
  }

  // BFS
  const visited = new Set<string>([rootRid]);
  let currentFrontier = [rootRid];
  let hopCount = 0;
  const domainsReached = new Set<StreetOntologyDomain>();
  let observedCount = 0, hypothesisCount = 0;

  // count root
  const rootNode = nodeMap.get(rootRid);
  if (rootNode) {
    domainsReached.add(rootNode.domain);
    if (rootNode.epistemicStatus === "observed") observedCount++;
    else hypothesisCount++;
  }

  while (currentFrontier.length > 0 && hopCount < maxHops) {
    const nextFrontier: string[] = [];
    for (const rid of currentFrontier) {
      const neighbors = adj.get(rid) ?? [];
      for (const nb of neighbors) {
        if (visited.has(nb)) continue;
        visited.add(nb);
        const node = nodeMap.get(nb);
        if (node) {
          domainsReached.add(node.domain);
          if (node.epistemicStatus === "observed") observedCount++;
          else hypothesisCount++;
        }
        nextFrontier.push(nb);
      }
    }
    hopCount++;
    currentFrontier = nextFrontier;
  }

  const domainList = [...domainsReached].sort() as StreetOntologyDomain[];
  return {
    rootRid,
    visitedRids: [...visited].sort(),
    domainsReached: domainList,
    observedCount, hypothesisCount, hopCount,
  };
}

// ── evaluateStreetComplianceWhatIf ──────────────────────────────────────────

const DECAY_FACTOR = 0.72;

export function evaluateStreetComplianceWhatIf(
  input: StreetComplianceWhatIfInput,
): StreetComplianceWhatIfResult {
  const { shockKind, affectedRids, nodes, edges, maxHops } = input;
  const stressScoreByRid: Record<string, number> = {};
  const governingStatutes = new Set<string>();
  const impactedCorporates = new Set<string>();
  const impactedCommodities = new Set<string>();

  if (!Array.isArray(nodes) || !Array.isArray(edges) || !Array.isArray(affectedRids)) {
    return {
      proposalOnly: true, grantsAuthority: false, shockKind,
      stressScoreByRid: {}, governingStatutes: [], impactedCorporates: [],
      impactedCommodities: [], summary: "empty-graph",
    };
  }

  const nodeMap = new Map<string, StreetOntologyNode>();
  for (const n of nodes) nodeMap.set(n.rid, n);

  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!adj.has(e.sourceRid)) adj.set(e.sourceRid, []);
    if (!adj.has(e.targetRid)) adj.set(e.targetRid, []);
    adj.get(e.sourceRid)!.push(e.targetRid);
    adj.get(e.targetRid)!.push(e.sourceRid);
  }

  // BFS from all affected RIDs with hop-decay
  const visited = new Set<string>();
  let frontier = affectedRids.filter((r) => nodeMap.has(r));
  for (const r of frontier) { visited.add(r); stressScoreByRid[r] = 1; }
  let hop = 0;

  while (frontier.length > 0 && hop < maxHops) {
    const next: string[] = [];
    for (const rid of frontier) {
      const decay = Math.pow(DECAY_FACTOR, hop + 1);
      const neighbors = adj.get(rid) ?? [];
      for (const nb of neighbors) {
        if (visited.has(nb)) continue;
        visited.add(nb);
        stressScoreByRid[nb] = decay;
        const node = nodeMap.get(nb);
        if (node) {
          if (node.domain === "legal-statute") governingStatutes.add(node.label);
          if (node.domain === "corporate") impactedCorporates.add(node.label);
          if (node.domain === "commodity-unspsc") impactedCommodities.add(node.label);
        }
        next.push(nb);
      }
    }
    hop++;
    frontier = next;
  }

  const statutes = [...governingStatutes].sort();
  const corporates = [...impactedCorporates].sort();
  const commodities = [...impactedCommodities].sort();

  const summary = `shock=${shockKind} nodes=${Object.keys(stressScoreByRid).length} ` +
    `statutes=${statutes.length} corporates=${corporates.length} commodities=${commodities.length}`;

  return {
    proposalOnly: true, grantsAuthority: false, shockKind,
    stressScoreByRid, governingStatutes: statutes,
    impactedCorporates: corporates, impactedCommodities: commodities, summary,
  };
}
