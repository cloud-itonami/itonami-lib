// Pure TypeScript type contracts for @itonami/series-app/digital-twin-views.
// Zero external runtime dependencies; zero domain-specific assumptions.

/** Theme preset applied to the scoped .itn-dt-root container (never overrides :root). */
export type TwinViewThemePreset = "auto" | "sumi-washi" | "orca";

/** Semantic badge and indicator tones used across all five view patterns. */
export type TwinBadgeTone = "default" | "ok" | "warn" | "danger";

/** High-level KPI metric rendered in the digital-twin shell header strip. */
export interface TwinKpiItem {
  readonly id?: string;
  readonly label: string;
  readonly value: string;
  readonly sublabel?: string;
  readonly tone?: TwinBadgeTone;
  readonly mono?: boolean;
}

/** Optional informational or caveat notice rendered beneath the KPI strip. */
export interface TwinNoticeItem {
  readonly id?: string;
  readonly title?: string;
  readonly text: string;
  readonly tone?: TwinBadgeTone;
}

/** Rendering options shared by individual view renderers, shell, and standalone export. */
export interface TwinRenderOptions {
  /** Prefix applied to generated DOM element IDs to keep multiple instances collision-free. */
  readonly idPrefix?: string;
  /** Theme preset override; defaults to spec.themePreset or "auto". */
  readonly themePreset?: TwinViewThemePreset;
  /** Whether to embed the scoped <style> tag inline inside shell/view output (default false for fragments, true for standalone). */
  readonly includeStyles?: boolean;
  /** Optional CSP nonce applied to inline <style> and <script> elements. */
  readonly nonce?: string;
  /** Document language attribute for standalone HTML export (default "en"). */
  readonly lang?: string;
}

// ---------------------------------------------------------------------------
// Pattern 1 — Object Explorer + Object View
// ---------------------------------------------------------------------------

/** Single typed field displayed in an ObjectView detail pane or preview row. */
export interface ObjectViewField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly badge?: TwinBadgeTone | boolean;
  /** Optional link target validated strictly by safeHref (https://, /, # only). */
  readonly url?: string;
}

/** Single record rendered in the Object Explorer list and inspected in ObjectView. */
export interface ObjectExplorerRecord {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly summary?: string;
  readonly badge?: {
    readonly label: string;
    readonly tone?: TwinBadgeTone;
  };
  /** Key/value facet tags enabling multi-facet filtering. */
  readonly facets?: Readonly<Record<string, string | readonly string[]>>;
  /** Compact metadata fields shown in the list row. */
  readonly previewFields?: readonly ObjectViewField[];
  /** Complete detail fields shown in the ObjectView pane when selected. */
  readonly fields: readonly ObjectViewField[];
  /** Optional extra text included in free-text search matching. */
  readonly searchText?: string;
}

/** Facet filter control rendered above the Object Explorer list. */
export interface ObjectExplorerFacet {
  readonly key: string;
  readonly label: string;
  /** Explicit ordered options; when omitted, unique values are derived from records. */
  readonly options?: readonly string[];
  readonly allLabel?: string;
}

/** View model for Pattern 1: searchable, multi-filterable Object Explorer + ObjectView. */
export interface ObjectExplorerModel {
  readonly title?: string;
  readonly description?: string;
  readonly searchPlaceholder?: string;
  readonly emptyMessage?: string;
  readonly detailHeading?: string;
  readonly facets?: readonly ObjectExplorerFacet[];
  readonly records: readonly ObjectExplorerRecord[];
  readonly initialSelectedId?: string;
}

// ---------------------------------------------------------------------------
// Pattern 2 — Vertex Graph (Routing / Power Dynamics / Veto & What-if Graph)
// ---------------------------------------------------------------------------

/** Semantic strength classification controlling SVG edge dash, width, and marker styling. */
export type VertexEdgeStrength = "hard-veto" | "binding" | "procedural" | "soft";

/** Node positioned in schematic SVG coordinate space inside a Vertex Graph. */
export interface VertexNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly subtitle?: string;
  readonly tone?: TwinBadgeTone;
  readonly group?: string;
}

/** Directed edge connecting two VertexNode IDs with optional What-if condition binding. */
export interface VertexEdge {
  readonly id?: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly kind?: string;
  readonly strength?: VertexEdgeStrength;
  /**
   * Toggle ID controlling whether this edge is active.
   * Prefix with "!" (e.g. "!flag") to invert the condition.
   */
  readonly conditionKey?: string;
}

/** Interactive What-if toggle bound to Vertex Graph edge highlighting and explanations. */
export interface VertexWhatIfToggle {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly defaultOn?: boolean;
}

/** Structured explanation rule returned by VertexGraphModel.resolveExplanation. */
export interface VertexExplanationRule {
  readonly label: string;
  readonly detail?: string;
  readonly tone?: TwinBadgeTone;
}

/** Explanation result produced for a given set of active What-if toggle IDs. */
export interface VertexExplanationResult {
  readonly rules: readonly (string | VertexExplanationRule)[];
  readonly summary?: string;
}

/** View model for Pattern 2: directed Vertex Graph with What-if toggles and explanations. */
export interface VertexGraphModel {
  readonly title?: string;
  readonly description?: string;
  readonly viewBoxWidth?: number;
  readonly viewBoxHeight?: number;
  readonly nodes: readonly VertexNode[];
  readonly edges: readonly VertexEdge[];
  readonly whatIfToggles: readonly VertexWhatIfToggle[];
  readonly resolveExplanation: (
    activeToggleIds: readonly string[],
  ) => VertexExplanationResult;
}

// ---------------------------------------------------------------------------
// Pattern 3 — Spatial Map (Schematic Zone SVG + Region Status Grid + Geo Hook)
// ---------------------------------------------------------------------------

/** Coverage/verification status rendered in the region status grid. */
export type SpatialRegionStatus = "covered" | "partial" | "pending" | "unknown";

/** Supported basemap vector layer classifications for self-hosted Yataverse manifests. */
export type YataverseBasemapLayerKind =
  | "countries"
  | "roads"
  | "places"
  | "admin1"
  | "coastline"
  | "custom";

/** Immutable, content-addressed basemap layer pin hosted on Yataverse (/ipfs/<cid>). */
export interface YataverseBasemapLayerPin {
  readonly id: string;
  readonly label: string;
  /** CIDv1 raw block identifier (e.g. bafkrei...). */
  readonly cid: string;
  /** Same-origin Yataverse IPFS path; MUST start with "/ipfs/". */
  readonly yataversePath: string;
  readonly encoding: "gzip" | "identity";
  readonly gzipBytes?: number;
  readonly upstream: string;
  /** Lowercase 64-character hex SHA-256 digest of the unencoded upstream payload. */
  readonly upstreamSha256: string;
  readonly upstreamBytes: number;
  readonly license: string;
  /** Cartographic scale label (e.g. "1:50m", "1:10m"). */
  readonly scale: string;
  readonly layerKind: YataverseBasemapLayerKind;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly defaultVisible?: boolean;
  readonly updatePolicy: "on-demand-pinned";
}

/** Manifest pinning self-hosted Yataverse basemap layers with zero external tile hosts. */
export interface YataverseBasemapManifestContract {
  readonly schema: "yataverse.geo.basemap-manifest/v1";
  readonly observedAt: string;
  readonly sameOriginDefault: true;
  readonly externalTileHostsAllowed: readonly [];
  readonly layers: readonly YataverseBasemapLayerPin[];
}

/** Palantir-compatible distance units for spatial radius filters. */
export type GeoDistanceUnit = "METERS" | "KILOMETERS" | "MILES" | "NAUTICAL_MILES";

/** Geographic bounding box in WGS84 degrees (supports antimeridian crossing when west > east). */
export interface GeoViewportBBox {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/**
 * Verified GeoJSON-like feature shape contract carrying an explicit sourceRef.
 * Never fabricated by this package.
 */
export interface RealGeoShapeContract {
  readonly id: string;
  readonly label: string;
  readonly geometryType: "Point" | "LineString" | "Polygon" | "MultiPolygon";
  readonly coordinates: unknown;
  readonly sourceRef: string;
  readonly domainId?: string;
  readonly properties?: Readonly<Record<string, string | number | boolean | null>>;
}

/** Endpoint coordinate for a great-circle / geodesic flow arc. */
export interface GeoArcEndpoint {
  readonly longitude: number;
  readonly latitude: number;
  readonly label?: string;
}

/** Geodesic flow arc connecting two spatial entities or Object View anchors. */
export interface GeoArcContract {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly from: GeoArcEndpoint;
  readonly to: GeoArcEndpoint;
  readonly label?: string;
  readonly relationKind?: string;
  readonly tone?: TwinBadgeTone;
  readonly distanceKm?: number;
  readonly weight?: number;
  readonly sourceRef?: string;
  readonly scenarioAffected?: boolean;
}

/** Discriminated union matching Palantir OSDK spatial filter predicates. */
export type GeoSpatialFilterContract =
  | {
      readonly type: "withinBoundingBox";
      readonly bbox: GeoViewportBBox;
    }
  | {
      readonly type: "withinDistanceOf";
      readonly center: {
        readonly longitude: number;
        readonly latitude: number;
      };
      readonly distance: number;
      readonly unit: GeoDistanceUnit;
    };

/** Schematic zone node in SVG space (no fabricated geographic lat/lng). */
export interface SpatialZoneNode {
  readonly id: string;
  readonly label: string;
  readonly sublabel?: string;
  readonly x: number;
  readonly y: number;
  readonly r?: number;
  readonly tone?: TwinBadgeTone;
  readonly detail: string;
  readonly metrics?: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
  }>;
}

/** Optional directed or undirected schematic connector between two zones. */
export interface SpatialZoneLink {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly tone?: TwinBadgeTone;
}

/** Region pill/tile displayed in the optional coverage status grid. */
export interface SpatialRegionItem {
  readonly id: string;
  readonly code?: string;
  readonly label: string;
  readonly status: SpatialRegionStatus;
  readonly inBaseline?: boolean;
  readonly detail: string;
  readonly count?: number;
}

/**
 * Optional verified geographic coordinate contract for external Deck.gl / WebGL consumers.
 * Never fabricated by this package; only surfaced when supplied by the caller.
 */
export interface RealGeoPointContract {
  readonly id: string;
  readonly label: string;
  readonly longitude: number;
  readonly latitude: number;
  readonly sourceRef: string;
  readonly properties?: Readonly<Record<string, string | number | boolean | null>>;
}

// ---------------------------------------------------------------------------
// Cosmic-Scale Reference Frames (L0–L4), Bitemporal Window & Lazy LOD
// ---------------------------------------------------------------------------

/** Hierarchical cosmic digital-twin spatial scale identifiers (L0 Earth → L4 Cosmos). */
export type CosmicScaleId =
  | "earth"
  | "earth-moon"
  | "solar-system"
  | "milky-way"
  | "cosmos";

/** Provenance classification describing how a cosmic frame, track, or computation is sourced. */
export type CosmicEpistemicStatus =
  | "observed-catalog"
  | "analytical-kepler"
  | "model-derived";

/** Canonical distance unit associated with each cosmic reference frame tier. */
export type CosmicDistanceUnit = "deg-km" | "km" | "AU" | "kpc" | "Mpc";

/** Hierarchical reference frame contract linking L0 Earth through L4 Cosmos. */
export interface CosmicReferenceFrameContract {
  readonly frameId: string;
  readonly scale: CosmicScaleId;
  readonly parentFrameId: string | null;
  readonly label: string;
  readonly distanceUnit: CosmicDistanceUnit;
  readonly typicalSpanLabel: string;
  readonly defaultPlaybackRateSecPerSec: number;
  readonly epistemicStatus: CosmicEpistemicStatus;
}

/** Bitemporal window separating physical simulation time (t_phys) from ledger observation time (t_ledger). */
export interface BitemporalWindowContract {
  readonly physicalEpochMs: number;
  readonly physicalWindowStartMs?: number;
  readonly physicalWindowEndMs?: number;
  readonly ledgerObservedAt: string;
  readonly playbackRateSecPerSec?: number;
  readonly scale: CosmicScaleId;
}

/** Single timestamped WGS84 sample inside a Palantir geotimeSeriesReference-compatible track. */
export interface GeotemporalPointSample {
  readonly timeMs: number;
  readonly longitude: number;
  readonly latitude: number;
  readonly altitudeMeters?: number;
  readonly properties?: Readonly<Record<string, string | number | boolean | null>>;
}

/** Timestamped geotemporal trajectory bound to an ontology object RID and reference frame. */
export interface GeotemporalTrackContract {
  readonly id: string;
  readonly objectRid: string;
  readonly label: string;
  readonly frameId: string;
  readonly sourceRef: string;
  readonly epistemicStatus: CosmicEpistemicStatus;
  readonly samples: readonly GeotemporalPointSample[];
}

/** Half-open [validFromMs, validToMs) physical-time validity interval with open-ended null bounds. */
export interface TemporalValidityInterval {
  readonly validFromMs: number | null;
  readonly validToMs: number | null;
}

/** Strict scale-gated lazy LOD policy disabling inactive-scale compute and basemap preloading. */
export interface ScaleLodPolicyContract {
  readonly activeScale: CosmicScaleId;
  readonly computeInactiveScales: false;
  readonly preloadInactiveBasemaps: false;
  readonly timeQuantizationMs: number;
  readonly maxPointsPerFrame: number;
}

/** Auditable receipt recording which modules ran and which inactive-scale modules were skipped. */
export interface ScaleComputeBudgetReceipt {
  readonly activeScale: CosmicScaleId;
  readonly computedModules: readonly string[];
  readonly skippedModules: readonly string[];
  readonly quantizedEpochMs: number;
  readonly epistemicStatus: CosmicEpistemicStatus;
}

/** Immutable, license-verified cosmic catalog pin hosted on same-origin Yataverse (/ipfs/<cid>). */
export interface YataverseCosmicCatalogPin {
  readonly id: string;
  readonly scaleId: CosmicScaleId;
  readonly cid: string;
  /** Same-origin Yataverse IPFS URL; MUST strictly equal "/ipfs/<cid>". */
  readonly url: string;
  /** Lowercase 64-character hex SHA-256 digest of the compressed payload. */
  readonly compressedSha256: string;
  /** Lowercase 64-character hex SHA-256 digest of the raw payload. */
  readonly rawSha256: string;
  readonly compressedBytes: number;
  readonly rawBytes: number;
  readonly featureCount: number;
  readonly license: string;
  readonly commercialOk: boolean;
  readonly licenseVerified: boolean;
  readonly sourceProvenance: string;
}

/** Manifest pinning self-hosted Yataverse cosmic catalog layers with zero external hosts. */
export interface YataverseCosmicCatalogManifestContract {
  readonly schemaVersion: "yataverse.cosmic-catalog-manifest.v1";
  readonly externalCatalogHostsAllowed: readonly [];
  readonly pins: readonly YataverseCosmicCatalogPin[];
}

/** Fail-closed validation result returned by validateCosmicCatalogManifest. */
export interface CosmicCatalogManifestValidationResult {
  readonly valid: boolean;
  readonly violations: readonly string[];
}

/** Scale-gated catalog selection returned by selectCatalogsForActiveScale. */
export interface CosmicCatalogSelection {
  readonly activeScaleId: CosmicScaleId;
  readonly activePins: readonly YataverseCosmicCatalogPin[];
  readonly skippedCatalogIds: readonly string[];
  readonly skippedScalesCount: number;
}

/** Epistemic provenance kind separating observed outcomes from forecast hypotheses. */
export type TemporalProvenanceKind =
  | "observed-outcome"
  | "forecast-hypothesis"
  | "catalog-snapshot"
  | "analytical-track";

/** Closed-interval [validFromMs, validToMs] bitemporal layer record with open-ended null bounds. */
export interface TemporalRecordInterval {
  readonly id: string;
  readonly label: string;
  readonly domain: string;
  readonly validFromMs: number | null;
  readonly validToMs: number | null;
  readonly kind: TemporalProvenanceKind;
  readonly deltaValue?: number | null;
}

/** Provenance-separated summary of active temporal layer records at physical epoch tPhysMs. */
export interface TemporalLayerSummary {
  readonly tPhysMs: number;
  readonly totalCount: number;
  readonly activeCount: number;
  readonly skippedCount: number;
  readonly observedCount: number;
  readonly forecastCount: number;
  readonly snapshotCount: number;
  readonly analyticalCount: number;
  readonly activeIds: readonly string[];
}

// ---------------------------------------------------------------------------
// Phase 3 — Continuous Zoom Hysteresis, Realtime Telemetry Ontology & Cosmic Vertex What-if
// ---------------------------------------------------------------------------

/** Log10-km span threshold with symmetric boundary hysteresis for a cosmic scale tier. */
export interface ContinuousScaleThreshold {
  readonly scaleId: CosmicScaleId;
  readonly minSpanLog10Km: number;
  readonly maxSpanLog10Km: number;
  readonly hysteresisLog10: number;
}

/** Zoom transition direction returned by resolveScaleFromZoomSpan. */
export type ContinuousZoomDirection = "zoom-in" | "zoom-out" | "stay";

/** Deterministic hysteresis-guarded transition decision for continuous zoom spans. */
export interface ContinuousZoomTransitionResult {
  readonly currentScaleId: CosmicScaleId;
  readonly targetScaleId: CosmicScaleId;
  readonly changed: boolean;
  readonly direction: ContinuousZoomDirection;
  readonly reason:
    | "hysteresis-hold"
    | "threshold-crossed"
    | "within-scale"
    | "invalid-input";
  readonly spanLog10Km: number | null;
  readonly normalizedScaleProgress: number;
}

/** Supported public-domain realtime telemetry feed source classifications. */
export type RealtimeTelemetrySourceKind =
  | "usgs-seismic"
  | "nasa-eonet"
  | "noaa-swpc"
  | "celestrak-stations";

/** Freshness band evaluated against observedAtMs, nowMs, and maxStaleSec. */
export type RealtimeFreshnessBand =
  | "live"
  | "aging"
  | "stale"
  | "future-clock-skew";

/** Allowlisted HTTPS realtime telemetry feed contract with licensing and zero-PII gates. */
export interface RealtimeTelemetryFeedContract {
  readonly sourceId: string;
  readonly kind: RealtimeTelemetrySourceKind;
  readonly endpointUrl: string;
  readonly license: string;
  readonly commercialOk: boolean;
  readonly licenseVerified: boolean;
  readonly piiExcluded: boolean;
  readonly maxStaleSec: number;
  readonly targetScales: readonly CosmicScaleId[];
}

/** Fail-closed validation result returned by validateRealtimeFeedAllowlist. */
export interface RealtimeFeedAllowlistValidation {
  readonly valid: boolean;
  readonly violations: readonly string[];
}

/** Deterministic freshness evaluation returned by evaluateRealtimeFreshness. */
export interface RealtimeFreshnessResult {
  readonly ageSec: number | null;
  readonly isStale: boolean;
  readonly freshnessBand: RealtimeFreshnessBand;
}

/** Normalized realtime ontology object emitted from allowlisted public telemetry feeds. */
export interface RealtimeOntologyObject {
  readonly id: string;
  readonly objectType: string;
  readonly sourceId: string;
  readonly kind: RealtimeTelemetrySourceKind;
  readonly label: string;
  readonly observedAtMs: number;
  readonly lat?: number;
  readonly lon?: number;
  readonly altitudeKm?: number;
  readonly magnitude?: number | null;
  readonly severity: "info" | "watch" | "elevated" | "severe";
  readonly provenanceKind: "observed-realtime";
  readonly linkedHubIds: readonly string[];
  readonly metrics: Readonly<Record<string, number | string | boolean | null>>;
}

/** Supported cosmic / realtime shock kinds for deterministic Vertex What-if analysis. */
export type CosmicVertexShockKind =
  | "seismic-hub-stress"
  | "geomagnetic-storm-g4"
  | "corridor-reroute"
  | "solar-flux-spike";

/** Input node for evaluateCosmicVertexWhatIf. */
export interface CosmicVertexNodeInput {
  readonly id: string;
  readonly label: string;
  readonly domain: string;
  readonly scaleId: CosmicScaleId;
  readonly lat?: number;
  readonly lon?: number;
}

/** Input edge connecting two node IDs for 1-hop cascade propagation. */
export interface CosmicVertexEdgeInput {
  readonly fromId: string;
  readonly toId: string;
  readonly weight?: number;
}

/** Input scenario payload for evaluateCosmicVertexWhatIf. */
export interface CosmicVertexScenarioInput {
  readonly scenarioId: string;
  readonly shockKind: CosmicVertexShockKind;
  readonly severity: number;
  readonly epicenterLat?: number;
  readonly epicenterLon?: number;
  readonly radiusKm?: number;
  readonly nodes: readonly CosmicVertexNodeInput[];
  readonly edges: readonly CosmicVertexEdgeInput[];
}

/** Deterministic, proposal-only What-if stress propagation output (never grants authority). */
export interface CosmicVertexScenarioResult {
  readonly scenarioId: string;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly shockKind: CosmicVertexShockKind;
  readonly affectedNodeIds: readonly string[];
  readonly cascadedNodeIds: readonly string[];
  readonly affectedEdgeCount: number;
  readonly stressScoreByNodeId: Readonly<Record<string, number>>;
  readonly summary: string;
}

/** View model for Pattern 3: schematic Spatial Map with explicit disclaimer and optional geo hook. */
export interface SpatialMapModel {
  readonly title?: string;
  readonly description?: string;
  /** Explicit disclaimer clarifying schematic layout vs real geographic coordinates. */
  readonly schematicNote: string;
  readonly viewBoxWidth?: number;
  readonly viewBoxHeight?: number;
  readonly zones: readonly SpatialZoneNode[];
  readonly links?: readonly SpatialZoneLink[];
  readonly regions?: readonly SpatialRegionItem[];
  readonly realGeoPoints?: readonly RealGeoPointContract[];
  readonly initialSelectedId?: string;
  readonly defaultProjection?: "map-2d" | "globe-3d" | "schematic";
  readonly basemapManifest?: YataverseBasemapManifestContract;
  readonly geoShapes?: readonly RealGeoShapeContract[];
  readonly geoArcs?: readonly GeoArcContract[];
  readonly viewportBBox?: GeoViewportBBox;
  readonly spatialFilter?: GeoSpatialFilterContract;
  readonly cosmicScale?: CosmicScaleId;
  readonly referenceFrame?: CosmicReferenceFrameContract;
  readonly temporalWindow?: BitemporalWindowContract;
  readonly geotemporalTracks?: readonly GeotemporalTrackContract[];
  readonly lodReceipt?: ScaleComputeBudgetReceipt;
}

// ---------------------------------------------------------------------------
// Palantir Object View & Vertex Scenario Contracts
// ---------------------------------------------------------------------------

/** Directed link reference surfaced in a Palantir-compatible Object View. */
export interface ObjectViewLinkRef {
  readonly targetId: string;
  readonly targetType: string;
  readonly targetDomain?: string;
  readonly label: string;
  readonly relationKind: string;
  readonly direction: "outbound" | "inbound";
  readonly url?: string;
  readonly geoAnchor?: {
    readonly longitude: number;
    readonly latitude: number;
  };
}

/** Action descriptor surfaced inside an Object View action bar. */
export interface ObjectViewActionRef {
  readonly apiName: string;
  readonly label: string;
  readonly confirmationTier: "one-click" | "double-confirm" | "host-confirm";
  readonly reversible: boolean;
}

/** Palantir Object View contract bridging Map selection and Object Explorer detail panes. */
export interface ObjectViewContract {
  readonly rid: string;
  readonly objectType: string;
  readonly primaryKey: string;
  readonly domainId?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly summary?: string;
  readonly statusBadge?: {
    readonly label: string;
    readonly tone?: TwinBadgeTone;
  };
  readonly geoAnchor?: RealGeoPointContract;
  readonly properties: readonly ObjectViewField[];
  readonly outboundLinks: readonly ObjectViewLinkRef[];
  readonly inboundLinks: readonly ObjectViewLinkRef[];
  readonly deepLinks?: {
    readonly mapUrl?: string;
    readonly wikiUrl?: string;
    readonly observatoryUrl?: string;
    readonly workbenchUrl?: string;
  };
  readonly actions?: readonly ObjectViewActionRef[];
}

/** Deterministic What-if scenario impact delta across Vertex graph elements and linked geo arcs. */
export interface VertexScenarioImpactDelta {
  readonly scenarioId: string;
  readonly activeToggleIds: readonly string[];
  readonly impactedNodeIds: readonly string[];
  readonly impactedEdgeIds: readonly string[];
  readonly impactedArcIds: readonly string[];
  readonly metrics: Readonly<Record<string, number>>;
  readonly summary: string;
  readonly rules: readonly VertexExplanationRule[];
}

/** Palantir Vertex scenario contract combining a Vertex graph with optional linked geodesic arcs. */
export interface VertexScenarioContract {
  readonly scenarioId: string;
  readonly title: string;
  readonly baselineRef: string;
  readonly graph: VertexGraphModel;
  readonly linkedArcs?: readonly GeoArcContract[];
  readonly evaluateImpact: (
    activeToggleIds: readonly string[],
  ) => VertexScenarioImpactDelta;
}

// ---------------------------------------------------------------------------
// Pattern 4 — Quiver Metrics (Horizontal Bars + Timeline + Stacked Progress)
// ---------------------------------------------------------------------------

/** Reference threshold line overlaid on a horizontal bar or timeline series. */
export interface QuiverReferenceLine {
  readonly value: number;
  readonly label: string;
  readonly tone?: TwinBadgeTone;
}

/** Single bar datum rendered inside a Quiver horizontal bar or timeline chart. */
export interface QuiverBarDatum {
  readonly id?: string;
  readonly label: string;
  readonly value: number;
  readonly unit?: string;
  readonly tone?: TwinBadgeTone;
  readonly note?: string;
}

/** Horizontal bar series with optional shared reference line and explicit axis max. */
export interface QuiverBarSeries {
  readonly id?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly maxValue?: number;
  readonly referenceLine?: QuiverReferenceLine;
  readonly items: readonly QuiverBarDatum[];
}

/** Single segment within a stacked progress ratio bar. */
export interface QuiverStackedSegment {
  readonly label: string;
  readonly value: number;
  readonly tone?: TwinBadgeTone;
}

/** Stacked progress bar normalized against an explicit denominator. */
export interface QuiverStackedProgressItem {
  readonly id?: string;
  readonly label: string;
  readonly segments: readonly QuiverStackedSegment[];
  readonly denominator: number;
  readonly caption?: string;
}

/** View model for Pattern 4: Quiver-style metrics, reference lines, timeline, and stacked progress. */
export interface QuiverMetricsModel {
  readonly title?: string;
  readonly description?: string;
  readonly barSeries: readonly QuiverBarSeries[];
  readonly timelineBars?: readonly QuiverBarDatum[];
  readonly timelineTitle?: string;
  readonly timelineReferenceLine?: QuiverReferenceLine;
  readonly timelineMaxValue?: number;
  readonly stackedProgress?: readonly QuiverStackedProgressItem[];
  readonly stackedTitle?: string;
}

// ---------------------------------------------------------------------------
// Pattern 5 — Workshop Gate Checklist + Living Research Notebook SQL Cells
// ---------------------------------------------------------------------------

/** Select option inside a Workshop gate input control. */
export interface WorkshopSelectOption {
  readonly value: string;
  readonly label: string;
}

/** Select dropdown input controlling the Workshop gate evaluator. */
export interface WorkshopSelectField {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly options: readonly WorkshopSelectOption[];
  readonly defaultValue?: string;
}

/** Boolean toggle input controlling the Workshop gate evaluator. */
export interface WorkshopToggleField {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly defaultOn?: boolean;
}

/** Current input state passed to WorkshopSqlModel.evaluate. */
export interface WorkshopGateState {
  readonly selects: Readonly<Record<string, string>>;
  readonly toggles: Readonly<Record<string, boolean>>;
}

/** Deterministic evaluation output rendered in the Workshop verdict panel. */
export interface WorkshopGateEvaluation {
  readonly outcome: string;
  readonly tone: TwinBadgeTone;
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly passed: readonly string[];
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

/** Tabular result returned by an async SQL cell executor. */
export interface WorkshopSqlExecutionResult {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | number | boolean | null)[])[];
  readonly durationMs?: number;
  readonly note?: string;
}

/** Living Research Notebook SQL cell with static snapshot rows and optional async executor. */
export interface WorkshopSqlCell {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly sql: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | number | boolean | null)[])[];
  readonly execute?: (sql: string) => Promise<WorkshopSqlExecutionResult>;
}

/** View model for Pattern 5: zero-PII Workshop gate checklist and SQL notebook cells. */
export interface WorkshopSqlModel {
  readonly title?: string;
  readonly description?: string;
  readonly zeroPiiNotice?: string;
  readonly selects: readonly WorkshopSelectField[];
  readonly toggles: readonly WorkshopToggleField[];
  readonly evaluate: (state: WorkshopGateState) => WorkshopGateEvaluation;
  readonly sqlCells: readonly WorkshopSqlCell[];
}

// ---------------------------------------------------------------------------
// Unified Digital Twin Shell Specification
// ---------------------------------------------------------------------------

/** Discriminated union of the five supported digital-twin tab specifications. */
export type DigitalTwinTabSpec =
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "object-explorer";
      readonly model: ObjectExplorerModel;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "vertex-graph";
      readonly model: VertexGraphModel;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "spatial-map";
      readonly model: SpatialMapModel;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "quiver-metrics";
      readonly model: QuiverMetricsModel;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "workshop-sql";
      readonly model: WorkshopSqlModel;
    };

/** String union of supported digital-twin tab kinds. */
export type DigitalTwinTabKind = DigitalTwinTabSpec["kind"];

/** Unified specification for a multi-tab digital-twin application shell or standalone HTML report. */
export interface DigitalTwinShellSpec {
  readonly title: string;
  readonly subtitle?: string;
  readonly version?: string;
  readonly kpis?: readonly TwinKpiItem[];
  readonly notices?: readonly TwinNoticeItem[];
  readonly tabs: readonly DigitalTwinTabSpec[];
  readonly defaultTabId?: string;
  readonly themePreset?: TwinViewThemePreset;
}
