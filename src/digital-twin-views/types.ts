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
