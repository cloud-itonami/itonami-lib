// Pure SSR string renderers and deterministic state/math helpers for
// @itonami/series-app/digital-twin-views.
// Zero DOM required; zero external network requests; strict XSS escaping.

import {
  COSMIC_REFERENCE_FRAMES,
  parseCosmicScale,
} from "./cosmic-lod.ts";
import {
  escapeAttr,
  escapeHtml,
  safeDomId,
  safeHref,
  serializeSafeJsonForScript,
} from "./escape.ts";
import {
  isValidGeoCoordinate,
  validateYataverseBasemapManifest,
} from "./geo-sdk.ts";
import {
  DIGITAL_TWIN_STANDALONE_HOST_STYLES,
  DIGITAL_TWIN_STYLES,
} from "./styles.ts";
import type {
  DigitalTwinShellSpec,
  DigitalTwinTabSpec,
  ObjectExplorerModel,
  ObjectExplorerRecord,
  ObjectViewField,
  QuiverMetricsModel,
  QuiverStackedProgressItem,
  RealGeoPointContract,
  SpatialMapModel,
  SpatialRegionItem,
  SpatialRegionStatus,
  SpatialZoneNode,
  TwinBadgeTone,
  TwinKpiItem,
  TwinNoticeItem,
  TwinRenderOptions,
  TwinViewThemePreset,
  VertexEdge,
  VertexEdgeStrength,
  VertexExplanationResult,
  VertexExplanationRule,
  VertexGraphModel,
  VertexNode,
  WorkshopGateEvaluation,
  WorkshopGateState,
  WorkshopSqlCell,
  WorkshopSqlModel,
} from "./types.ts";

const VALID_TONES: ReadonlySet<string> = new Set(["default", "ok", "warn", "danger"]);
const VALID_STRENGTHS: ReadonlySet<string> = new Set([
  "hard-veto",
  "binding",
  "procedural",
  "soft",
]);
const VALID_REGION_STATUSES: ReadonlySet<string> = new Set([
  "covered",
  "partial",
  "pending",
  "unknown",
]);
const MAX_PRECOMPUTED_STATES = 256;

function normTone(tone: TwinBadgeTone | undefined): TwinBadgeTone {
  return tone && VALID_TONES.has(tone) ? tone : "default";
}

function normStrength(strength: VertexEdgeStrength | undefined): VertexEdgeStrength {
  return strength && VALID_STRENGTHS.has(strength) ? strength : "binding";
}

function normRegionStatus(status: SpatialRegionStatus): SpatialRegionStatus {
  return VALID_REGION_STATUSES.has(status) ? status : "unknown";
}

function rootThemeClass(preset: TwinViewThemePreset | undefined): string {
  if (preset === "sumi-washi") return "itn-dt-root itn-dt-sumi-washi";
  if (preset === "orca") return "itn-dt-root itn-dt-orca";
  return "itn-dt-root";
}

function formatNonceAttr(nonce: string | undefined): string {
  return nonce ? ` nonce="${escapeAttr(nonce)}"` : "";
}

function formatNumber(val: number): string {
  if (!Number.isFinite(val)) return "0";
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, "");
}

function padCellIndex(index: number): string {
  return String(index + 1).padStart(2, "0");
}

function renderInlineStyleTag(options?: TwinRenderOptions): string {
  if (!options?.includeStyles) return "";
  return `<style${formatNonceAttr(options.nonce)} data-itn-dt-styles="true">${DIGITAL_TWIN_STYLES}</style>`;
}

function renderFieldValueHtml(field: ObjectViewField): string {
  const safeUrl = field.url ? safeHref(field.url) : null;
  const classes: string[] = [];
  if (field.mono) classes.push("itn-dt-mono");
  let inner: string;
  if (field.badge) {
    const tone: TwinBadgeTone = field.badge === true ? "default" : normTone(field.badge);
    const badgeClass = classes.length > 0 ? `itn-dt-badge ${classes.join(" ")}` : "itn-dt-badge";
    inner = `<span class="${badgeClass}" data-tone="${escapeAttr(tone)}">${escapeHtml(field.value)}</span>`;
  } else {
    inner = escapeHtml(field.value);
  }

  if (safeUrl) {
    const linkClass = classes.length > 0 ? `itn-dt-link ${classes.join(" ")}` : "itn-dt-link";
    const isExternal = /^https:\/\//i.test(safeUrl);
    const relAttrs = isExternal ? ` target="_blank" rel="noopener noreferrer"` : "";
    return `<a class="${linkClass}" href="${escapeAttr(safeUrl)}"${relAttrs}>${inner}</a>`;
  }
  if (!field.badge && classes.length > 0) {
    return `<span class="${classes.join(" ")}">${inner}</span>`;
  }
  return inner;
}

// ---------------------------------------------------------------------------
// Exported pure helpers (shared by SSR renderers, mount.ts, and unit tests)
// ---------------------------------------------------------------------------

/** Collect ordered option lists for every declared Object Explorer facet. */
export function collectExplorerFacetOptions(
  model: ObjectExplorerModel,
): ReadonlyArray<{
  readonly key: string;
  readonly label: string;
  readonly allLabel: string;
  readonly options: readonly string[];
}> {
  return (model.facets ?? []).map((facet) => {
    if (facet.options) {
      return {
        key: facet.key,
        label: facet.label,
        allLabel: facet.allLabel ?? "All",
        options: [...facet.options],
      };
    }
    const seen = new Set<string>();
    for (const rec of model.records) {
      const val = rec.facets?.[facet.key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item !== "") seen.add(String(item));
        }
      } else if (typeof val === "string" && val !== "") {
        seen.add(val);
      }
    }
    return {
      key: facet.key,
      label: facet.label,
      allLabel: facet.allLabel ?? "All",
      options: [...seen].sort(),
    };
  });
}

function recordMatchesFacets(
  record: ObjectExplorerRecord,
  activeFacets?: Readonly<Record<string, string>>,
): boolean {
  if (!activeFacets) return true;
  for (const [key, expected] of Object.entries(activeFacets)) {
    if (!expected || expected === "__all__") continue;
    const raw = record.facets?.[key];
    if (Array.isArray(raw)) {
      if (!raw.map(String).includes(expected)) return false;
    } else if (String(raw ?? "") !== expected) {
      return false;
    }
  }
  return true;
}

function recordMatchesQuery(record: ObjectExplorerRecord, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const parts: string[] = [
    record.id,
    record.title,
    record.subtitle ?? "",
    record.summary ?? "",
    record.badge?.label ?? "",
    record.searchText ?? "",
  ];
  for (const field of record.fields) {
    parts.push(field.label, field.value);
  }
  if (record.facets) {
    for (const val of Object.values(record.facets)) {
      parts.push(Array.isArray(val) ? val.join(" ") : String(val));
    }
  }
  return parts.join("\n").toLowerCase().includes(needle);
}

/** Filter ObjectExplorer records by free-text query and active facet selections. */
export function filterObjectExplorerRecords(
  model: ObjectExplorerModel,
  query: string,
  activeFacets?: Readonly<Record<string, string>>,
): readonly ObjectExplorerRecord[] {
  return model.records.filter(
    (rec) => recordMatchesFacets(rec, activeFacets) && recordMatchesQuery(rec, query),
  );
}

/** Determine whether a Vertex edge is active under a given set of enabled toggle IDs. */
export function isVertexEdgeActive(
  edge: VertexEdge,
  activeToggleIds: ReadonlySet<string>,
): boolean {
  const cond = edge.conditionKey?.trim();
  if (!cond) return true;
  if (cond.startsWith("!")) {
    const target = cond.slice(1).trim();
    return target ? !activeToggleIds.has(target) : true;
  }
  return activeToggleIds.has(cond);
}

/** Compute default active What-if toggle IDs for a Vertex graph. */
export function defaultVertexToggleIds(model: VertexGraphModel): readonly string[] {
  return model.whatIfToggles.filter((t) => Boolean(t.defaultOn)).map((t) => t.id);
}

/** Canonical lookup key for a set of active toggle IDs. */
export function vertexToggleStateKey(activeToggleIds: readonly string[]): string {
  return [...new Set(activeToggleIds)].sort().join("|");
}

/** Evaluate active edges and explanation output for a VertexGraphModel. */
export function evaluateVertexGraphState(
  model: VertexGraphModel,
  activeToggleIds?: readonly string[],
): {
  readonly activeToggleIds: readonly string[];
  readonly activeEdgeIds: readonly string[];
  readonly explanation: VertexExplanationResult;
} {
  const active = activeToggleIds ? [...activeToggleIds] : [...defaultVertexToggleIds(model)];
  const activeSet = new Set(active);
  const activeEdgeIds = model.edges
    .map((edge, idx) => ({ edge, key: edge.id ?? `edge-${idx}` }))
    .filter(({ edge }) => isVertexEdgeActive(edge, activeSet))
    .map(({ key }) => key);
  const explanation = model.resolveExplanation(active);
  return { activeToggleIds: active, activeEdgeIds, explanation };
}

/** Return validated geographic point contracts supplied on a SpatialMapModel (never fabricated). */
export function extractRealGeoPoints(
  model: SpatialMapModel,
): readonly RealGeoPointContract[] {
  if (!model.realGeoPoints) return [];
  return model.realGeoPoints.filter(
    (pt) =>
      Number.isFinite(pt.latitude) &&
      Number.isFinite(pt.longitude) &&
      pt.latitude >= -90 &&
      pt.latitude <= 90 &&
      pt.longitude >= -180 &&
      pt.longitude <= 180,
  );
}

/** Compute a positive chart axis max covering all values, an optional reference line, and explicitMax. */
export function computeQuiverScaleMax(
  values: readonly number[],
  referenceValue?: number,
  explicitMax?: number,
): number {
  if (explicitMax !== undefined && Number.isFinite(explicitMax) && explicitMax > 0) {
    return explicitMax;
  }
  let max = 0;
  for (const v of values) {
    if (Number.isFinite(v) && v > max) max = v;
  }
  if (referenceValue !== undefined && Number.isFinite(referenceValue) && referenceValue > max) {
    max = referenceValue;
  }
  return max > 0 ? max : 1;
}

/** Clamp a datum value into a safe CSS width percentage [0, 100]. */
export function computeQuiverBarPercent(value: number, scaleMax: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) return 0;
  return Math.min(100, Math.max(0, (value / scaleMax) * 100));
}

/**
 * Compute raw and clamped rendered percentages for a stacked progress bar.
 * Handles zero or negative denominators safely and caps rendered segment widths to <= 100%.
 */
export function computeQuiverStackedRatios(item: QuiverStackedProgressItem): {
  readonly denominatorValid: boolean;
  readonly totalValue: number;
  readonly totalRawPercent: number;
  readonly overflowed: boolean;
  readonly segments: ReadonlyArray<{
    readonly label: string;
    readonly value: number;
    readonly tone: TwinBadgeTone;
    readonly rawPercent: number;
    readonly renderedPercent: number;
  }>;
} {
  const denominatorValid = Number.isFinite(item.denominator) && item.denominator > 0;
  let totalValue = 0;
  for (const seg of item.segments) {
    if (Number.isFinite(seg.value) && seg.value > 0) {
      totalValue += seg.value;
    }
  }
  if (!denominatorValid) {
    return {
      denominatorValid: false,
      totalValue,
      totalRawPercent: 0,
      overflowed: false,
      segments: item.segments.map((seg) => ({
        label: seg.label,
        value: Number.isFinite(seg.value) && seg.value > 0 ? seg.value : 0,
        tone: normTone(seg.tone),
        rawPercent: 0,
        renderedPercent: 0,
      })),
    };
  }
  const totalRawPercent = (totalValue / item.denominator) * 100;
  const overflowed = totalRawPercent > 100 + 1e-9;
  const scaleFactor = overflowed ? 100 / totalRawPercent : 1;
  return {
    denominatorValid: true,
    totalValue,
    totalRawPercent,
    overflowed,
    segments: item.segments.map((seg) => {
      const safeVal = Number.isFinite(seg.value) && seg.value > 0 ? seg.value : 0;
      const rawPercent = (safeVal / item.denominator) * 100;
      return {
        label: seg.label,
        value: safeVal,
        tone: normTone(seg.tone),
        rawPercent,
        renderedPercent: rawPercent * scaleFactor,
      };
    }),
  };
}

/** Build the initial WorkshopGateState from field defaults. */
export function defaultWorkshopGateState(model: WorkshopSqlModel): WorkshopGateState {
  const selects: Record<string, string> = {};
  for (const field of model.selects) {
    selects[field.id] = field.defaultValue ?? field.options[0]?.value ?? "";
  }
  const toggles: Record<string, boolean> = {};
  for (const field of model.toggles) {
    toggles[field.id] = Boolean(field.defaultOn);
  }
  return { selects, toggles };
}

/** Canonical lookup key for a WorkshopGateState given ordered field definitions. */
export function workshopGateStateKey(
  model: WorkshopSqlModel,
  state: WorkshopGateState,
): string {
  const selectPart = model.selects.map((f) => `${f.id}=${state.selects[f.id] ?? ""}`).join("&");
  const togglePart = model.toggles.map((f) => `${f.id}=${state.toggles[f.id] ? "1" : "0"}`).join("&");
  return `${selectPart}||${togglePart}`;
}

// ---------------------------------------------------------------------------
// Internal SVG & HTML section builders
// ---------------------------------------------------------------------------

function renderObjectViewHtml(
  record: ObjectExplorerRecord | undefined,
  heading: string,
): string {
  if (!record) {
    return `<p class="itn-dt-empty">Select a record to inspect its fields.</p>`;
  }
  const badgeHtml = record.badge
    ? `<span class="itn-dt-badge" data-tone="${escapeAttr(normTone(record.badge.tone))}">${escapeHtml(record.badge.label)}</span>`
    : "";
  const subHtml = record.subtitle
    ? `<p class="itn-dt-record-sub">${escapeHtml(record.subtitle)}</p>`
    : "";
  const summaryHtml = record.summary
    ? `<p class="itn-dt-record-summary">${escapeHtml(record.summary)}</p>`
    : "";
  const fieldsHtml = record.fields
    .map(
      (field) =>
        `<dt>${escapeHtml(field.label)}</dt><dd>${renderFieldValueHtml(field)}</dd>`,
    )
    .join("");
  return [
    `<div class="itn-dt-record-top">`,
    `<h4 class="itn-dt-detail-heading">${escapeHtml(record.title)}</h4>`,
    badgeHtml,
    `</div>`,
    `<span class="itn-dt-muted-text">${escapeHtml(heading)}: <span class="itn-dt-mono">${escapeHtml(record.id)}</span></span>`,
    subHtml,
    summaryHtml,
    `<dl class="itn-dt-dl">${fieldsHtml}</dl>`,
  ].join("");
}

function renderExplorerSectionInner(
  model: ObjectExplorerModel,
  prefix: string,
): string {
  const facets = collectExplorerFacetOptions(model);
  const initialSelected =
    model.records.find((r) => r.id === model.initialSelectedId) ?? model.records[0];
  const detailHeading = model.detailHeading ?? "Object View";
  const emptyMessage = model.emptyMessage ?? "No matching records.";

  const headerHtml =
    model.title || model.description
      ? `<div class="itn-dt-section-head">${model.title ? `<h3 class="itn-dt-section-title">${escapeHtml(model.title)}</h3>` : ""}${model.description ? `<p class="itn-dt-section-desc">${escapeHtml(model.description)}</p>` : ""}</div>`
      : "";

  const searchId = `${prefix}-search`;
  const facetControls = facets
    .map((facet) => {
      const selectId = `${prefix}-facet-${safeDomId(facet.key)}`;
      const opts = [
        `<option value="__all__">${escapeHtml(facet.allLabel)}</option>`,
        ...facet.options.map(
          (opt) => `<option value="${escapeAttr(opt)}">${escapeHtml(opt)}</option>`,
        ),
      ].join("");
      return [
        `<div class="itn-dt-field-group">`,
        `<label class="itn-dt-label" for="${escapeAttr(selectId)}">${escapeHtml(facet.label)}</label>`,
        `<select class="itn-dt-select" id="${escapeAttr(selectId)}" data-dt-facet="${escapeAttr(facet.key)}">${opts}</select>`,
        `</div>`,
      ].join("");
    })
    .join("");

  const recordsHtml = model.records
    .map((rec) => {
      const isSelected = initialSelected?.id === rec.id;
      const preview = (rec.previewFields ?? rec.fields.slice(0, 3))
        .map(
          (f) =>
            `<span><strong>${escapeHtml(f.label)}:</strong> ${renderFieldValueHtml({ ...f, url: undefined })}</span>`,
        )
        .join("");
      const badgeHtml = rec.badge
        ? `<span class="itn-dt-badge" data-tone="${escapeAttr(normTone(rec.badge.tone))}">${escapeHtml(rec.badge.label)}</span>`
        : "";
      const facetData = rec.facets ? escapeAttr(JSON.stringify(rec.facets)) : "{}";
      return [
        `<button type="button" class="itn-dt-record" data-dt-record-id="${escapeAttr(rec.id)}" data-dt-facets="${facetData}" data-selected="${isSelected ? "true" : "false"}" aria-pressed="${isSelected ? "true" : "false"}">`,
        `<div class="itn-dt-record-top"><span class="itn-dt-record-title">${escapeHtml(rec.title)}</span>${badgeHtml}</div>`,
        rec.subtitle ? `<span class="itn-dt-record-sub">${escapeHtml(rec.subtitle)}</span>` : "",
        rec.summary ? `<span class="itn-dt-record-summary">${escapeHtml(rec.summary)}</span>` : "",
        preview ? `<div class="itn-dt-preview-row">${preview}</div>` : "",
        `</button>`,
      ].join("");
    })
    .join("");

  return [
    headerHtml,
    `<div class="itn-dt-toolbar">`,
    `<div class="itn-dt-field-group">`,
    `<label class="itn-dt-label" for="${escapeAttr(searchId)}">Search</label>`,
    `<input type="search" class="itn-dt-input" id="${escapeAttr(searchId)}" data-dt-search="true" placeholder="${escapeAttr(model.searchPlaceholder ?? "Filter records...")}" autocomplete="off">`,
    `</div>`,
    facetControls,
    `<div class="itn-dt-count" data-dt-count="true" aria-live="polite">${model.records.length} / ${model.records.length}</div>`,
    `</div>`,
    `<div class="itn-dt-split">`,
    `<div class="itn-dt-record-list" data-dt-record-list="true">`,
    recordsHtml,
    `<div class="itn-dt-empty" data-dt-empty="true"${model.records.length === 0 ? "" : " hidden"}>${escapeHtml(emptyMessage)}</div>`,
    `</div>`,
    `<aside class="itn-dt-detail" data-dt-detail="true" aria-label="${escapeAttr(detailHeading)}">`,
    renderObjectViewHtml(initialSelected, detailHeading),
    `</aside>`,
    `</div>`,
  ].join("");
}

function renderExplanationHtml(explanation: VertexExplanationResult): string {
  const summaryHtml = explanation.summary
    ? `<p class="itn-dt-record-summary">${escapeHtml(explanation.summary)}</p>`
    : "";
  const rulesHtml = explanation.rules
    .map((rule: string | VertexExplanationRule) => {
      if (typeof rule === "string") {
        return `<li>${escapeHtml(rule)}</li>`;
      }
      const badge = rule.tone
        ? `<span class="itn-dt-badge" data-tone="${escapeAttr(normTone(rule.tone))}">${escapeHtml(rule.label)}</span>`
        : `<strong>${escapeHtml(rule.label)}</strong>`;
      return `<li>${badge}${rule.detail ? ` — ${escapeHtml(rule.detail)}` : ""}</li>`;
    })
    .join("");
  return [
    `<h4 class="itn-dt-detail-heading">Active Path Explanation</h4>`,
    summaryHtml,
    rulesHtml
      ? `<ul class="itn-dt-rule-list">${rulesHtml}</ul>`
      : `<p class="itn-dt-muted-text">No active rules for this toggle combination.</p>`,
  ].join("");
}

function clampToBoxEdge(
  cx: number,
  cy: number,
  tx: number,
  ty: number,
  w: number,
  h: number,
): { x: number; y: number } {
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const halfW = w / 2;
  const halfH = h / 2;
  const scaleX = dx !== 0 ? Math.abs(halfW / dx) : Number.POSITIVE_INFINITY;
  const scaleY = dy !== 0 ? Math.abs(halfH / dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(scaleX, scaleY);
  return { x: cx + dx * t, y: cy + dy * t };
}

function renderVertexSectionInner(
  model: VertexGraphModel,
  prefix: string,
): string {
  const viewW = model.viewBoxWidth && model.viewBoxWidth > 0 ? model.viewBoxWidth : 760;
  const viewH = model.viewBoxHeight && model.viewBoxHeight > 0 ? model.viewBoxHeight : 340;
  const nodeMap = new Map<string, VertexNode>(model.nodes.map((n) => [n.id, n]));
  const activeDefaults = defaultVertexToggleIds(model);
  const activeSet = new Set(activeDefaults);
  const explanation = model.resolveExplanation(activeDefaults);

  const headerHtml =
    model.title || model.description
      ? `<div class="itn-dt-section-head">${model.title ? `<h3 class="itn-dt-section-title">${escapeHtml(model.title)}</h3>` : ""}${model.description ? `<p class="itn-dt-section-desc">${escapeHtml(model.description)}</p>` : ""}</div>`
      : "";

  const togglesHtml = model.whatIfToggles
    .map((toggle) => {
      const checked = toggle.defaultOn ? " checked" : "";
      const titleAttr = toggle.description ? ` title="${escapeAttr(toggle.description)}"` : "";
      return [
        `<label class="itn-dt-toggle-chip"${titleAttr}>`,
        `<input type="checkbox" data-dt-vertex-toggle="${escapeAttr(toggle.id)}"${checked}>`,
        `<span>${escapeHtml(toggle.label)}</span>`,
        `</label>`,
      ].join("");
    })
    .join("");

  const markerColors: Readonly<Record<VertexEdgeStrength, string>> = {
    "hard-veto": "var(--itn-dt-danger)",
    binding: "var(--itn-dt-primary)",
    procedural: "var(--itn-dt-warn)",
    soft: "var(--itn-dt-muted-fg)",
  };

  const defsHtml = (Object.keys(markerColors) as VertexEdgeStrength[])
    .map(
      (strength) =>
        `<marker id="${escapeAttr(`${prefix}-arrow-${strength}`)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${markerColors[strength]}"></path></marker>`,
    )
    .join("");

  const edgesHtml = model.edges
    .map((edge, idx) => {
      const fromNode = nodeMap.get(edge.from);
      const toNode = nodeMap.get(edge.to);
      if (!fromNode || !toNode) return "";
      const strength = normStrength(edge.strength);
      const active = isVertexEdgeActive(edge, activeSet);
      const edgeId = edge.id ?? `edge-${idx}`;
      const fcX = fromNode.x + fromNode.w / 2;
      const fcY = fromNode.y + fromNode.h / 2;
      const tcX = toNode.x + toNode.w / 2;
      const tcY = toNode.y + toNode.h / 2;
      const start = clampToBoxEdge(fcX, fcY, tcX, tcY, fromNode.w, fromNode.h);
      const end = clampToBoxEdge(tcX, tcY, fcX, fcY, toNode.w, toNode.h);
      const midX = (start.x + end.x) / 2;
      const midY = (start.y + end.y) / 2 - 8;
      const condAttr = edge.conditionKey ? ` data-condition-key="${escapeAttr(edge.conditionKey)}"` : "";
      const kindAttr = edge.kind ? ` data-kind="${escapeAttr(edge.kind)}"` : "";
      const labelHtml = edge.label
        ? `<text class="itn-dt-edge-label" x="${formatNumber(midX)}" y="${formatNumber(midY)}" text-anchor="middle">${escapeHtml(edge.label)}</text>`
        : "";
      return [
        `<g class="itn-dt-edge" data-dt-edge-id="${escapeAttr(edgeId)}" data-strength="${escapeAttr(strength)}" data-active="${active ? "true" : "false"}"${condAttr}${kindAttr}>`,
        `<path d="M ${formatNumber(start.x)} ${formatNumber(start.y)} L ${formatNumber(end.x)} ${formatNumber(end.y)}" marker-end="url(#${escapeAttr(`${prefix}-arrow-${strength}`)})"></path>`,
        labelHtml,
        `</g>`,
      ].join("");
    })
    .join("");

  const nodesHtml = model.nodes
    .map((node) => {
      const tone = normTone(node.tone);
      const groupAttr = node.group ? ` data-group="${escapeAttr(node.group)}"` : "";
      const cx = node.x + node.w / 2;
      const titleY = node.subtitle ? node.y + node.h / 2 - 4 : node.y + node.h / 2 + 4;
      const subHtml = node.subtitle
        ? `<text class="itn-dt-node-sub" x="${formatNumber(cx)}" y="${formatNumber(node.y + node.h / 2 + 12)}" text-anchor="middle">${escapeHtml(node.subtitle)}</text>`
        : "";
      return [
        `<g class="itn-dt-node" data-dt-node-id="${escapeAttr(node.id)}" data-tone="${escapeAttr(tone)}"${groupAttr}>`,
        `<rect x="${formatNumber(node.x)}" y="${formatNumber(node.y)}" width="${formatNumber(node.w)}" height="${formatNumber(node.h)}" rx="6" ry="6"></rect>`,
        `<text class="itn-dt-node-title" x="${formatNumber(cx)}" y="${formatNumber(titleY)}" text-anchor="middle">${escapeHtml(node.title)}</text>`,
        subHtml,
        `</g>`,
      ].join("");
    })
    .join("");

  return [
    headerHtml,
    togglesHtml ? `<div class="itn-dt-toggle-row" role="group" aria-label="What-if toggles">${togglesHtml}</div>` : "",
    `<div class="itn-dt-svg-wrap">`,
    `<svg class="itn-dt-svg" viewBox="0 0 ${formatNumber(viewW)} ${formatNumber(viewH)}" role="img" aria-label="${escapeAttr(model.title ?? "Vertex graph")}">`,
    `<defs>${defsHtml}</defs>`,
    edgesHtml,
    nodesHtml,
    `</svg>`,
    `</div>`,
    `<div class="itn-dt-legend">`,
    `<span>hard-veto (solid danger)</span>`,
    `<span>binding (solid primary)</span>`,
    `<span>procedural (dashed warn)</span>`,
    `<span>soft (dotted muted)</span>`,
    `</div>`,
    `<div class="itn-dt-explanation" data-dt-explanation="true" aria-live="polite">${renderExplanationHtml(explanation)}</div>`,
  ].join("");
}

function renderSpatialInspectorHtml(
  zone: SpatialZoneNode | undefined,
  region: SpatialRegionItem | undefined,
): string {
  if (zone) {
    const metricsHtml = (zone.metrics ?? [])
      .map((m) => `<dt>${escapeHtml(m.label)}</dt><dd class="itn-dt-mono">${escapeHtml(m.value)}</dd>`)
      .join("");
    return [
      `<div class="itn-dt-record-top"><h4 class="itn-dt-detail-heading">${escapeHtml(zone.label)}</h4><span class="itn-dt-badge" data-tone="${escapeAttr(normTone(zone.tone))}">zone</span></div>`,
      zone.sublabel ? `<span class="itn-dt-record-sub">${escapeHtml(zone.sublabel)}</span>` : "",
      `<p class="itn-dt-record-summary">${escapeHtml(zone.detail)}</p>`,
      metricsHtml ? `<dl class="itn-dt-dl">${metricsHtml}</dl>` : "",
    ].join("");
  }
  if (region) {
    const status = normRegionStatus(region.status);
    const tone: TwinBadgeTone =
      status === "covered" ? "ok" : status === "partial" ? "warn" : status === "pending" ? "default" : "danger";
    const metaRows: string[] = [
      `<dt>Status</dt><dd>${escapeHtml(status)}</dd>`,
    ];
    if (region.code) metaRows.push(`<dt>Code</dt><dd class="itn-dt-mono">${escapeHtml(region.code)}</dd>`);
    if (region.inBaseline !== undefined) {
      metaRows.push(`<dt>In baseline</dt><dd>${region.inBaseline ? "yes" : "no"}</dd>`);
    }
    if (region.count !== undefined) {
      metaRows.push(`<dt>Count</dt><dd class="itn-dt-mono">${escapeHtml(String(region.count))}</dd>`);
    }
    return [
      `<div class="itn-dt-record-top"><h4 class="itn-dt-detail-heading">${escapeHtml(region.label)}</h4><span class="itn-dt-badge" data-tone="${escapeAttr(tone)}">${escapeHtml(status)}</span></div>`,
      `<p class="itn-dt-record-summary">${escapeHtml(region.detail)}</p>`,
      `<dl class="itn-dt-dl">${metaRows.join("")}</dl>`,
    ].join("");
  }
  return `<p class="itn-dt-empty">Select a zone or region to inspect details.</p>`;
}

function renderBasemapProvenanceHtml(
  model: SpatialMapModel,
  validGeoPointsCount: number,
): string {
  const manifest = model.basemapManifest;
  if (!manifest) return "";
  const validation = validateYataverseBasemapManifest(manifest);
  const validGeoArcsCount = (model.geoArcs ?? []).filter(
    (arc) => isValidGeoCoordinate(arc.from) && isValidGeoCoordinate(arc.to),
  ).length;
  if (!validation.ok) {
    return [
      `<div class="itn-dt-basemap-strip" role="note" data-dt-basemap-provenance="true" data-valid="false">`,
      `<div class="itn-dt-record-top">`,
      `<span class="itn-dt-badge" data-tone="danger">basemap validation failed</span>`,
      `<span class="itn-dt-muted-text">errors: <span class="itn-dt-mono">${validation.errors.length}</span> · realGeoPoints: <span class="itn-dt-mono">${validGeoPointsCount}</span> · geoArcs: <span class="itn-dt-mono">${validGeoArcsCount}</span></span>`,
      `</div>`,
      `</div>`,
    ].join("");
  }
  const pinsHtml = manifest.layers
    .map(
      (layer) =>
        `<span class="itn-dt-basemap-pin" title="${escapeAttr(layer.label)}"><span>${escapeHtml(layer.label)}</span> · <span class="itn-dt-mono">${escapeHtml(layer.scale)} · ${escapeHtml(layer.cid)}</span></span>`,
    )
    .join("");
  return [
    `<div class="itn-dt-basemap-strip" role="note" data-dt-basemap-provenance="true" data-valid="true" data-dt-basemap-layers="${manifest.layers.length}" data-dt-geo-arcs-count="${validGeoArcsCount}">`,
    `<div class="itn-dt-record-top">`,
    `<span><strong>Yataverse self-hosted basemap:</strong> <span class="itn-dt-mono">${manifest.layers.length}</span> layer(s)</span>`,
    `<span class="itn-dt-badge" data-tone="ok">0 external map hosts</span>`,
    `</div>`,
    `<div class="itn-dt-basemap-pins">${pinsHtml}</div>`,
    `<div class="itn-dt-muted-text">realGeoPoints: <span class="itn-dt-mono">${validGeoPointsCount}</span> · geoArcs: <span class="itn-dt-mono">${validGeoArcsCount}</span></div>`,
    `</div>`,
  ].join("");
}

function formatUtcEpoch(epochMs: number): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return "invalid-epoch";
  const d = new Date(epochMs);
  return Number.isNaN(d.getTime()) ? "invalid-epoch" : d.toISOString();
}

function renderCosmicProvenanceHtml(model: SpatialMapModel): string {
  if (!model.lodReceipt && !model.temporalWindow) return "";
  const activeScale = parseCosmicScale(
    model.lodReceipt?.activeScale ?? model.temporalWindow?.scale ?? model.cosmicScale,
  );
  const frameLabel = model.referenceFrame?.label ?? COSMIC_REFERENCE_FRAMES[activeScale].label;
  const badges: string[] = [];
  const meta: string[] = [];

  if (model.lodReceipt) {
    const skippedCount = model.lodReceipt.skippedModules.length;
    badges.push(
      `<span class="itn-dt-badge" data-tone="ok" data-dt-lod-skipped-count="${skippedCount}">skipped ${skippedCount} modules</span>`,
      `<span class="itn-dt-badge" data-tone="default">${escapeHtml(model.lodReceipt.epistemicStatus)}</span>`,
    );
    meta.push(
      `<span>computed: <span class="itn-dt-mono">${escapeHtml(model.lodReceipt.computedModules.join(", ") || "none")}</span></span>`,
      `<span>quantized: <span class="itn-dt-mono">${escapeHtml(formatUtcEpoch(model.lodReceipt.quantizedEpochMs))}</span></span>`,
    );
  }

  if (model.temporalWindow) {
    const tPhys = formatUtcEpoch(model.temporalWindow.physicalEpochMs);
    meta.push(
      `<span>t_phys: <span class="itn-dt-mono" data-dt-t-phys="${escapeAttr(tPhys)}">${escapeHtml(tPhys)}</span></span>`,
      `<span>t_ledger: <span class="itn-dt-mono" data-dt-t-ledger="${escapeAttr(model.temporalWindow.ledgerObservedAt)}">${escapeHtml(model.temporalWindow.ledgerObservedAt)}</span></span>`,
    );
  }

  if (model.geotemporalTracks && model.geotemporalTracks.length > 0) {
    meta.push(
      `<span>tracks: <span class="itn-dt-mono" data-dt-geotemporal-tracks-count="${model.geotemporalTracks.length}">${model.geotemporalTracks.length}</span></span>`,
    );
  }

  return [
    `<div class="itn-dt-cosmic-strip" role="note" data-dt-cosmic-provenance="true" data-dt-cosmic-scale="${escapeAttr(activeScale)}">`,
    `<div class="itn-dt-record-top">`,
    `<span><strong>Cosmic Frame:</strong> ${escapeHtml(frameLabel)} (<span class="itn-dt-mono">${escapeHtml(activeScale)}</span>)</span>`,
    badges.length > 0 ? `<div class="itn-dt-cosmic-badges">${badges.join("")}</div>` : "",
    `</div>`,
    meta.length > 0 ? `<div class="itn-dt-cosmic-meta">${meta.join("")}</div>` : "",
    `</div>`,
  ].join("");
}

function renderSpatialSectionInner(model: SpatialMapModel): string {
  const viewW = model.viewBoxWidth && model.viewBoxWidth > 0 ? model.viewBoxWidth : 720;
  const viewH = model.viewBoxHeight && model.viewBoxHeight > 0 ? model.viewBoxHeight : 320;
  const zoneMap = new Map<string, SpatialZoneNode>(model.zones.map((z) => [z.id, z]));
  const selectedZone =
    model.zones.find((z) => z.id === model.initialSelectedId) ??
    (!model.initialSelectedId ? model.zones[0] : undefined);
  const selectedRegion = !selectedZone
    ? model.regions?.find((r) => r.id === model.initialSelectedId) ?? model.regions?.[0]
    : undefined;
  const validGeoPoints = extractRealGeoPoints(model);

  const headerHtml =
    model.title || model.description
      ? `<div class="itn-dt-section-head">${model.title ? `<h3 class="itn-dt-section-title">${escapeHtml(model.title)}</h3>` : ""}${model.description ? `<p class="itn-dt-section-desc">${escapeHtml(model.description)}</p>` : ""}</div>`
      : "";

  const linksHtml = (model.links ?? [])
    .map((link) => {
      const a = zoneMap.get(link.from);
      const b = zoneMap.get(link.to);
      if (!a || !b) return "";
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - 6;
      const tone = normTone(link.tone);
      const stroke =
        tone === "ok"
          ? "var(--itn-dt-ok)"
          : tone === "warn"
            ? "var(--itn-dt-warn)"
            : tone === "danger"
              ? "var(--itn-dt-danger)"
              : "var(--itn-dt-border)";
      return [
        `<g>`,
        `<line x1="${formatNumber(a.x)}" y1="${formatNumber(a.y)}" x2="${formatNumber(b.x)}" y2="${formatNumber(b.y)}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="4 3"></line>`,
        link.label ? `<text class="itn-dt-edge-label" x="${formatNumber(mx)}" y="${formatNumber(my)}" text-anchor="middle">${escapeHtml(link.label)}</text>` : "",
        `</g>`,
      ].join("");
    })
    .join("");

  const zonesHtml = model.zones
    .map((zone) => {
      const r = zone.r && zone.r > 0 ? zone.r : 28;
      const selected = selectedZone?.id === zone.id;
      const tone = normTone(zone.tone);
      return [
        `<g class="itn-dt-zone" role="button" tabindex="0" data-dt-zone-id="${escapeAttr(zone.id)}" data-tone="${escapeAttr(tone)}" data-selected="${selected ? "true" : "false"}" aria-pressed="${selected ? "true" : "false"}">`,
        `<circle cx="${formatNumber(zone.x)}" cy="${formatNumber(zone.y)}" r="${formatNumber(r)}"></circle>`,
        `<text class="itn-dt-zone-label" x="${formatNumber(zone.x)}" y="${formatNumber(zone.y + (zone.sublabel ? -2 : 4))}" text-anchor="middle">${escapeHtml(zone.label)}</text>`,
        zone.sublabel ? `<text class="itn-dt-zone-sub" x="${formatNumber(zone.x)}" y="${formatNumber(zone.y + 12)}" text-anchor="middle">${escapeHtml(zone.sublabel)}</text>` : "",
        `</g>`,
      ].join("");
    })
    .join("");

  const regionsHtml =
    model.regions && model.regions.length > 0
      ? [
          `<div class="itn-dt-region-grid" role="group" aria-label="Region coverage status">`,
          model.regions
            .map((region) => {
              const status = normRegionStatus(region.status);
              const selected = !selectedZone && selectedRegion?.id === region.id;
              const baselineAttr = region.inBaseline !== undefined ? ` data-in-baseline="${region.inBaseline ? "true" : "false"}"` : "";
              return [
                `<button type="button" class="itn-dt-region-pill" data-dt-region-id="${escapeAttr(region.id)}" data-status="${escapeAttr(status)}"${baselineAttr} data-selected="${selected ? "true" : "false"}" aria-pressed="${selected ? "true" : "false"}">`,
                `<span class="itn-dt-record-title">${region.code ? `<span class="itn-dt-mono">${escapeHtml(region.code)}</span> ` : ""}${escapeHtml(region.label)}</span>`,
                `<span class="itn-dt-muted-text">${escapeHtml(status)}${region.count !== undefined ? ` · ${escapeHtml(String(region.count))}` : ""}${region.inBaseline ? " · baseline" : ""}</span>`,
                `</button>`,
              ].join("");
            })
            .join(""),
          `</div>`,
        ].join("")
      : "";

  const geoHookNote =
    validGeoPoints.length > 0
      ? `<p class="itn-dt-muted-text" data-dt-geo-points-count="${validGeoPoints.length}">Verified geo-point contract attached: <span class="itn-dt-mono">${validGeoPoints.length}</span> point(s) available for external Deck.gl consumers.</p>`
      : "";
  const basemapStrip = renderBasemapProvenanceHtml(model, validGeoPoints.length);
  const cosmicStrip = renderCosmicProvenanceHtml(model);

  return [
    headerHtml,
    `<div class="itn-dt-schematic-note" role="note" data-dt-schematic-note="true">${escapeHtml(model.schematicNote)}</div>`,
    basemapStrip,
    cosmicStrip,
    `<div class="itn-dt-split">`,
    `<div class="itn-dt-panel">`,
    `<div class="itn-dt-svg-wrap">`,
    `<svg class="itn-dt-svg" viewBox="0 0 ${formatNumber(viewW)} ${formatNumber(viewH)}" role="img" aria-label="${escapeAttr(model.title ?? "Schematic spatial map")}">`,
    linksHtml,
    zonesHtml,
    `</svg>`,
    `</div>`,
    regionsHtml,
    geoHookNote,
    `</div>`,
    `<aside class="itn-dt-detail" data-dt-spatial-detail="true" aria-label="Spatial detail">`,
    renderSpatialInspectorHtml(selectedZone, selectedRegion),
    `</aside>`,
    `</div>`,
  ].join("");
}

function renderBarCardHtml(
  title: string,
  subtitle: string | undefined,
  items: QuiverMetricsModel["barSeries"][number]["items"],
  referenceLine: QuiverMetricsModel["timelineReferenceLine"],
  explicitMax: number | undefined,
): string {
  const scaleMax = computeQuiverScaleMax(
    items.map((item) => item.value),
    referenceLine?.value,
    explicitMax,
  );
  const refPct = referenceLine ? computeQuiverBarPercent(referenceLine.value, scaleMax) : null;
  const refTone = referenceLine ? normTone(referenceLine.tone) : "danger";

  const rowsHtml = items
    .map((item) => {
      const pct = computeQuiverBarPercent(item.value, scaleMax);
      const tone = normTone(item.tone);
      const valueText = `${formatNumber(item.value)}${item.unit ? ` ${item.unit}` : ""}`;
      const refHtml =
        refPct !== null
          ? `<span class="itn-dt-ref-line" data-tone="${escapeAttr(refTone)}" style="left:${formatNumber(refPct)}%" aria-hidden="true"></span>`
          : "";
      return [
        `<div class="itn-dt-bar-row">`,
        `<div class="itn-dt-bar-meta"><span>${escapeHtml(item.label)}</span><span class="itn-dt-bar-val">${escapeHtml(valueText)}</span></div>`,
        `<div class="itn-dt-bar-track" data-scale-max="${formatNumber(scaleMax)}">`,
        `<div class="itn-dt-bar-fill" data-tone="${escapeAttr(tone)}" style="width:${formatNumber(pct)}%"></div>`,
        refHtml,
        `</div>`,
        item.note ? `<span class="itn-dt-muted-text">${escapeHtml(item.note)}</span>` : "",
        `</div>`,
      ].join("");
    })
    .join("");

  const refCaption = referenceLine
    ? `<span class="itn-dt-ref-caption" data-ref-percent="${formatNumber(refPct ?? 0)}">Reference: ${escapeHtml(referenceLine.label)} (${escapeHtml(formatNumber(referenceLine.value))})</span>`
    : "";

  return [
    `<article class="itn-dt-chart-card">`,
    `<h4 class="itn-dt-chart-title">${escapeHtml(title)}</h4>`,
    subtitle ? `<p class="itn-dt-section-desc">${escapeHtml(subtitle)}</p>` : "",
    `<div class="itn-dt-bars">${rowsHtml}</div>`,
    refCaption,
    `</article>`,
  ].join("");
}

function renderQuiverSectionInner(model: QuiverMetricsModel): string {
  const headerHtml =
    model.title || model.description
      ? `<div class="itn-dt-section-head">${model.title ? `<h3 class="itn-dt-section-title">${escapeHtml(model.title)}</h3>` : ""}${model.description ? `<p class="itn-dt-section-desc">${escapeHtml(model.description)}</p>` : ""}</div>`
      : "";

  const seriesCards = model.barSeries
    .map((series) =>
      renderBarCardHtml(
        series.title,
        series.subtitle,
        series.items,
        series.referenceLine,
        series.maxValue,
      ),
    )
    .join("");

  const timelineCard =
    model.timelineBars && model.timelineBars.length > 0
      ? renderBarCardHtml(
          model.timelineTitle ?? "Timeline",
          undefined,
          model.timelineBars,
          model.timelineReferenceLine,
          model.timelineMaxValue,
        )
      : "";

  const stackedHtml =
    model.stackedProgress && model.stackedProgress.length > 0
      ? [
          `<article class="itn-dt-chart-card">`,
          `<h4 class="itn-dt-chart-title">${escapeHtml(model.stackedTitle ?? "Stacked Progress")}</h4>`,
          model.stackedProgress
            .map((item) => {
              const ratios = computeQuiverStackedRatios(item);
              const segsHtml = ratios.segments
                .map(
                  (seg) =>
                    `<div class="itn-dt-stacked-seg" data-tone="${escapeAttr(seg.tone)}" style="width:${formatNumber(seg.renderedPercent)}%" title="${escapeAttr(`${seg.label}: ${formatNumber(seg.value)} (${formatNumber(seg.rawPercent)}%)`)}"></div>`,
                )
                .join("");
              const legendHtml = ratios.segments
                .map(
                  (seg) =>
                    `<span>${escapeHtml(seg.label)}: <span class="itn-dt-mono">${escapeHtml(formatNumber(seg.value))}</span> (${escapeHtml(formatNumber(seg.rawPercent))}%)</span>`,
                )
                .join("");
              const summaryText = ratios.denominatorValid
                ? `${formatNumber(ratios.totalValue)} / ${formatNumber(item.denominator)} (${formatNumber(ratios.totalRawPercent)}%)${ratios.overflowed ? " [capped]" : ""}`
                : "invalid denominator";
              return [
                `<div class="itn-dt-bar-row" data-overflowed="${ratios.overflowed ? "true" : "false"}">`,
                `<div class="itn-dt-bar-meta"><span>${escapeHtml(item.label)}</span><span class="itn-dt-bar-val">${escapeHtml(summaryText)}</span></div>`,
                `<div class="itn-dt-stacked-track">${segsHtml}</div>`,
                `<div class="itn-dt-legend">${legendHtml}</div>`,
                item.caption ? `<span class="itn-dt-muted-text">${escapeHtml(item.caption)}</span>` : "",
                `</div>`,
              ].join("");
            })
            .join(""),
          `</article>`,
        ].join("")
      : "";

  return [
    headerHtml,
    `<div class="itn-dt-series-grid">${seriesCards}${timelineCard}</div>`,
    stackedHtml,
  ].join("");
}

function renderVerdictHtml(evaluation: WorkshopGateEvaluation): string {
  const tone = normTone(evaluation.tone);
  const renderList = (title: string, items: readonly string[]) =>
    items.length > 0
      ? `<div><strong>${escapeHtml(title)}</strong><ul class="itn-dt-rule-list">${items.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>`
      : "";
  const metadataRows = evaluation.metadata
    ? Object.entries(evaluation.metadata)
        .map(
          ([k, v]) =>
            `<dt>${escapeHtml(k)}</dt><dd class="itn-dt-mono">${escapeHtml(String(v))}</dd>`,
        )
        .join("")
    : "";
  return [
    `<div class="itn-dt-record-top"><p class="itn-dt-verdict-outcome">${escapeHtml(evaluation.outcome)}</p><span class="itn-dt-badge" data-tone="${escapeAttr(tone)}">${escapeHtml(tone)}</span></div>`,
    renderList("Blockers", evaluation.blockers),
    renderList("Warnings", evaluation.warnings),
    renderList("Passed", evaluation.passed),
    metadataRows ? `<dl class="itn-dt-dl">${metadataRows}</dl>` : "",
  ].join("");
}

function renderSqlTableHtml(
  columns: readonly string[],
  rows: WorkshopSqlCell["rows"],
): string {
  const head = columns.map((col) => `<th>${escapeHtml(col)}</th>`).join("");
  const body =
    rows.length > 0
      ? rows
          .map(
            (row) =>
              `<tr>${columns.map((_, colIdx) => `<td>${escapeHtml(row[colIdx] ?? "")}</td>`).join("")}</tr>`,
          )
          .join("")
      : `<tr><td colspan="${Math.max(1, columns.length)}" class="itn-dt-muted-text">No rows returned.</td></tr>`;
  return `<div class="itn-dt-table-scroll"><table class="itn-dt-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderWorkshopSectionInner(
  model: WorkshopSqlModel,
  prefix: string,
): string {
  const initialState = defaultWorkshopGateState(model);
  const evaluation = model.evaluate(initialState);

  const headerHtml =
    model.title || model.description
      ? `<div class="itn-dt-section-head">${model.title ? `<h3 class="itn-dt-section-title">${escapeHtml(model.title)}</h3>` : ""}${model.description ? `<p class="itn-dt-section-desc">${escapeHtml(model.description)}</p>` : ""}</div>`
      : "";

  const piiNoteHtml = model.zeroPiiNotice
    ? `<div class="itn-dt-notice" data-tone="ok" role="note">${escapeHtml(model.zeroPiiNotice)}</div>`
    : "";

  const selectsHtml = model.selects
    .map((field) => {
      const id = `${prefix}-sel-${safeDomId(field.id)}`;
      const current = initialState.selects[field.id] ?? "";
      const optionsHtml = field.options
        .map(
          (opt) =>
            `<option value="${escapeAttr(opt.value)}"${opt.value === current ? " selected" : ""}>${escapeHtml(opt.label)}</option>`,
        )
        .join("");
      return [
        `<div class="itn-dt-field-group">`,
        `<label class="itn-dt-label" for="${escapeAttr(id)}">${escapeHtml(field.label)}</label>`,
        `<select class="itn-dt-select" id="${escapeAttr(id)}" data-dt-gate-select="${escapeAttr(field.id)}">${optionsHtml}</select>`,
        field.description ? `<span class="itn-dt-muted-text">${escapeHtml(field.description)}</span>` : "",
        `</div>`,
      ].join("");
    })
    .join("");

  const togglesHtml = model.toggles
    .map((field) => {
      const checked = initialState.toggles[field.id] ? " checked" : "";
      const titleAttr = field.description ? ` title="${escapeAttr(field.description)}"` : "";
      return [
        `<label class="itn-dt-toggle-chip"${titleAttr}>`,
        `<input type="checkbox" data-dt-gate-toggle="${escapeAttr(field.id)}"${checked}>`,
        `<span>${escapeHtml(field.label)}</span>`,
        `</label>`,
      ].join("");
    })
    .join("");

  const sqlTabsHtml = model.sqlCells
    .map(
      (cell, idx) =>
        `<button type="button" role="tab" class="itn-dt-sql-tab" data-dt-sql-tab="${escapeAttr(cell.id)}" aria-selected="${idx === 0 ? "true" : "false"}">[${padCellIndex(idx)}] ${escapeHtml(cell.title)}</button>`,
    )
    .join("");

  const sqlCellsHtml = model.sqlCells
    .map(
      (cell, idx) => [
        `<div class="itn-dt-sql-cell" data-dt-sql-cell="${escapeAttr(cell.id)}"${idx === 0 ? "" : " hidden"}>`,
        `<div class="itn-dt-sql-bar">`,
        `<div><strong>[${padCellIndex(idx)}] ${escapeHtml(cell.title)}</strong>${cell.description ? `<div class="itn-dt-muted-text">${escapeHtml(cell.description)}</div>` : ""}</div>`,
        `<button type="button" class="itn-dt-btn" data-dt-sql-run="${escapeAttr(cell.id)}">Run Cell</button>`,
        `</div>`,
        `<pre class="itn-dt-sql-pre"><code>${escapeHtml(cell.sql)}</code></pre>`,
        `<span class="itn-dt-sql-status" data-dt-sql-status="${escapeAttr(cell.id)}" aria-live="polite">Snapshot: ${cell.rows.length} row(s)</span>`,
        `<div data-dt-sql-output="${escapeAttr(cell.id)}">${renderSqlTableHtml(cell.columns, cell.rows)}</div>`,
        `</div>`,
      ].join(""),
    )
    .join("");

  return [
    headerHtml,
    piiNoteHtml,
    selectsHtml ? `<div class="itn-dt-controls-grid">${selectsHtml}</div>` : "",
    togglesHtml ? `<div class="itn-dt-toggle-row" role="group" aria-label="Gate toggles">${togglesHtml}</div>` : "",
    `<div class="itn-dt-verdict" data-dt-verdict="true" data-tone="${escapeAttr(normTone(evaluation.tone))}" aria-live="polite">${renderVerdictHtml(evaluation)}</div>`,
    model.sqlCells.length > 0
      ? [
          `<div class="itn-dt-section-head"><h4 class="itn-dt-detail-heading">SQL Notebook Cells</h4></div>`,
          `<div class="itn-dt-sql-tabs" role="tablist" aria-label="SQL notebook cells">${sqlTabsHtml}</div>`,
          sqlCellsHtml,
        ].join("")
      : "",
  ].join("");
}

function renderKpiStripHtml(kpis: readonly TwinKpiItem[] | undefined): string {
  if (!kpis || kpis.length === 0) return "";
  return `<div class="itn-dt-kpi-strip">${kpis
    .map((kpi) => {
      const valueClass = kpi.mono ? "itn-dt-kpi-value itn-dt-mono" : "itn-dt-kpi-value";
      return [
        `<div class="itn-dt-kpi" data-tone="${escapeAttr(normTone(kpi.tone))}">`,
        `<span class="itn-dt-kpi-label">${escapeHtml(kpi.label)}</span>`,
        `<span class="${valueClass}">${escapeHtml(kpi.value)}</span>`,
        kpi.sublabel ? `<span class="itn-dt-kpi-sub">${escapeHtml(kpi.sublabel)}</span>` : "",
        `</div>`,
      ].join("");
    })
    .join("")}</div>`;
}

function renderNoticesHtml(notices: readonly TwinNoticeItem[] | undefined): string {
  if (!notices || notices.length === 0) return "";
  return `<div class="itn-dt-notices">${notices
    .map(
      (n) =>
        `<div class="itn-dt-notice" data-tone="${escapeAttr(normTone(n.tone))}" role="note">${n.title ? `<strong>${escapeHtml(n.title)}:</strong> ` : ""}${escapeHtml(n.text)}</div>`,
    )
    .join("")}</div>`;
}

// ---------------------------------------------------------------------------
// Public pure SSR renderers
// ---------------------------------------------------------------------------

/** Render Pattern 1 (Object Explorer + Object View) as scoped, XSS-safe HTML. */
export function renderObjectExplorerHtml(
  model: ObjectExplorerModel,
  options?: TwinRenderOptions,
): string {
  const prefix = safeDomId(options?.idPrefix ?? "itn-dt-oe");
  return [
    renderInlineStyleTag(options),
    `<div class="${rootThemeClass(options?.themePreset)}">`,
    `<section class="itn-dt-section" data-dt-view="object-explorer" data-dt-prefix="${escapeAttr(prefix)}">`,
    renderExplorerSectionInner(model, prefix),
    `</section></div>`,
  ].join("");
}

/** Render Pattern 2 (Vertex Graph + What-if Toggles) as scoped, XSS-safe HTML + SVG. */
export function renderVertexGraphHtml(
  model: VertexGraphModel,
  options?: TwinRenderOptions,
): string {
  const prefix = safeDomId(options?.idPrefix ?? "itn-dt-vg");
  return [
    renderInlineStyleTag(options),
    `<div class="${rootThemeClass(options?.themePreset)}">`,
    `<section class="itn-dt-section" data-dt-view="vertex-graph" data-dt-prefix="${escapeAttr(prefix)}">`,
    renderVertexSectionInner(model, prefix),
    `</section></div>`,
  ].join("");
}

/** Render Pattern 3 (Schematic Spatial Map + Region Status Grid) as scoped, XSS-safe HTML + SVG. */
export function renderSpatialMapHtml(
  model: SpatialMapModel,
  options?: TwinRenderOptions,
): string {
  const prefix = safeDomId(options?.idPrefix ?? "itn-dt-sm");
  return [
    renderInlineStyleTag(options),
    `<div class="${rootThemeClass(options?.themePreset)}">`,
    `<section class="itn-dt-section" data-dt-view="spatial-map" data-dt-prefix="${escapeAttr(prefix)}">`,
    renderSpatialSectionInner(model),
    `</section></div>`,
  ].join("");
}

/** Render Pattern 4 (Quiver Metrics, Reference Lines, Timeline, Stacked Progress) as scoped, XSS-safe HTML. */
export function renderQuiverMetricsHtml(
  model: QuiverMetricsModel,
  options?: TwinRenderOptions,
): string {
  const prefix = safeDomId(options?.idPrefix ?? "itn-dt-qm");
  return [
    renderInlineStyleTag(options),
    `<div class="${rootThemeClass(options?.themePreset)}">`,
    `<section class="itn-dt-section" data-dt-view="quiver-metrics" data-dt-prefix="${escapeAttr(prefix)}">`,
    renderQuiverSectionInner(model),
    `</section></div>`,
  ].join("");
}

/** Render Pattern 5 (Workshop Gate Checklist + SQL Notebook Cells) as scoped, XSS-safe HTML. */
export function renderWorkshopSqlHtml(
  model: WorkshopSqlModel,
  options?: TwinRenderOptions,
): string {
  const prefix = safeDomId(options?.idPrefix ?? "itn-dt-ws");
  return [
    renderInlineStyleTag(options),
    `<div class="${rootThemeClass(options?.themePreset)}">`,
    `<section class="itn-dt-section" data-dt-view="workshop-sql" data-dt-prefix="${escapeAttr(prefix)}">`,
    renderWorkshopSectionInner(model, prefix),
    `</section></div>`,
  ].join("");
}

function renderTabInner(tab: DigitalTwinTabSpec, prefix: string): string {
  const tabPrefix = `${prefix}-${safeDomId(tab.id)}`;
  switch (tab.kind) {
    case "object-explorer":
      return `<section class="itn-dt-section" data-dt-view="object-explorer" data-dt-tab-id="${escapeAttr(tab.id)}" data-dt-prefix="${escapeAttr(tabPrefix)}">${renderExplorerSectionInner(tab.model, tabPrefix)}</section>`;
    case "vertex-graph":
      return `<section class="itn-dt-section" data-dt-view="vertex-graph" data-dt-tab-id="${escapeAttr(tab.id)}" data-dt-prefix="${escapeAttr(tabPrefix)}">${renderVertexSectionInner(tab.model, tabPrefix)}</section>`;
    case "spatial-map":
      return `<section class="itn-dt-section" data-dt-view="spatial-map" data-dt-tab-id="${escapeAttr(tab.id)}" data-dt-prefix="${escapeAttr(tabPrefix)}">${renderSpatialSectionInner(tab.model)}</section>`;
    case "quiver-metrics":
      return `<section class="itn-dt-section" data-dt-view="quiver-metrics" data-dt-tab-id="${escapeAttr(tab.id)}" data-dt-prefix="${escapeAttr(tabPrefix)}">${renderQuiverSectionInner(tab.model)}</section>`;
    case "workshop-sql":
      return `<section class="itn-dt-section" data-dt-view="workshop-sql" data-dt-tab-id="${escapeAttr(tab.id)}" data-dt-prefix="${escapeAttr(tabPrefix)}">${renderWorkshopSectionInner(tab.model, tabPrefix)}</section>`;
  }
}

/** Render the complete multi-tab DigitalTwinShellSpec as scoped, XSS-safe HTML. */
export function renderDigitalTwinShellHtml(
  spec: DigitalTwinShellSpec,
  options?: TwinRenderOptions,
): string {
  const prefix = safeDomId(options?.idPrefix ?? "itn-dt");
  const theme = options?.themePreset ?? spec.themePreset ?? "auto";
  const activeTabId =
    spec.tabs.find((t) => t.id === spec.defaultTabId)?.id ?? spec.tabs[0]?.id ?? "";

  const tabButtons = spec.tabs
    .map((tab) => {
      const active = tab.id === activeTabId;
      const tabDomId = `${prefix}-tab-${safeDomId(tab.id)}`;
      const panelDomId = `${prefix}-panel-${safeDomId(tab.id)}`;
      return `<button type="button" role="tab" class="itn-dt-tab" id="${escapeAttr(tabDomId)}" aria-controls="${escapeAttr(panelDomId)}" aria-selected="${active ? "true" : "false"}" data-dt-tab-trigger="${escapeAttr(tab.id)}">${escapeHtml(tab.label)}</button>`;
    })
    .join("");

  const panels = spec.tabs
    .map((tab) => {
      const active = tab.id === activeTabId;
      const tabDomId = `${prefix}-tab-${safeDomId(tab.id)}`;
      const panelDomId = `${prefix}-panel-${safeDomId(tab.id)}`;
      return `<div class="itn-dt-panel" role="tabpanel" id="${escapeAttr(panelDomId)}" aria-labelledby="${escapeAttr(tabDomId)}" data-dt-tab-panel="${escapeAttr(tab.id)}"${active ? "" : " hidden"}>${renderTabInner(tab, prefix)}</div>`;
    })
    .join("");

  return [
    renderInlineStyleTag(options),
    `<div class="${rootThemeClass(theme)}" data-dt-shell="true" data-dt-theme="${escapeAttr(theme)}" data-dt-prefix="${escapeAttr(prefix)}">`,
    `<div class="itn-dt-shell">`,
    `<header class="itn-dt-header">`,
    `<div class="itn-dt-header-text">`,
    `<h2 class="itn-dt-title">${escapeHtml(spec.title)}</h2>`,
    spec.subtitle ? `<p class="itn-dt-subtitle">${escapeHtml(spec.subtitle)}</p>` : "",
    `</div>`,
    spec.version ? `<span class="itn-dt-version">${escapeHtml(spec.version)}</span>` : "",
    `</header>`,
    renderKpiStripHtml(spec.kpis),
    renderNoticesHtml(spec.notices),
    `<nav class="itn-dt-tabs" role="tablist" aria-label="${escapeAttr(spec.title)}">${tabButtons}</nav>`,
    panels,
    `</div></div>`,
  ].join("");
}

// ---------------------------------------------------------------------------
// Standalone Document Serialization & Inline Client Hydration Script
// ---------------------------------------------------------------------------

function precomputeVertexExplanations(
  model: VertexGraphModel,
): Record<string, VertexExplanationResult> {
  const out: Record<string, VertexExplanationResult> = {};
  const toggles = model.whatIfToggles;
  if (toggles.length <= 8) {
    const total = 1 << toggles.length;
    for (let mask = 0; mask < total; mask += 1) {
      const ids: string[] = [];
      for (let i = 0; i < toggles.length; i += 1) {
        if (mask & (1 << i)) ids.push(toggles[i].id);
      }
      out[vertexToggleStateKey(ids)] = model.resolveExplanation(ids);
    }
    return out;
  }
  const defaults = defaultVertexToggleIds(model);
  out[vertexToggleStateKey(defaults)] = model.resolveExplanation(defaults);
  for (const t of toggles) {
    const set = new Set(defaults);
    if (set.has(t.id)) set.delete(t.id);
    else set.add(t.id);
    const flipped = [...set];
    out[vertexToggleStateKey(flipped)] = model.resolveExplanation(flipped);
  }
  return out;
}

function precomputeWorkshopEvaluations(
  model: WorkshopSqlModel,
): Record<string, WorkshopGateEvaluation> {
  const out: Record<string, WorkshopGateEvaluation> = {};
  const selectCounts = model.selects.map((s) => Math.max(1, s.options.length));
  let total = 1;
  for (const count of selectCounts) {
    total *= count;
    if (total > MAX_PRECOMPUTED_STATES) break;
  }
  if (total <= MAX_PRECOMPUTED_STATES) {
    for (let i = 0; i < model.toggles.length; i += 1) {
      total *= 2;
      if (total > MAX_PRECOMPUTED_STATES) break;
    }
  }

  if (total <= MAX_PRECOMPUTED_STATES) {
    const walkSelects = (idx: number, selects: Record<string, string>) => {
      if (idx === model.selects.length) {
        walkToggles(0, selects, {});
        return;
      }
      const field = model.selects[idx];
      if (field.options.length === 0) {
        selects[field.id] = "";
        walkSelects(idx + 1, selects);
        return;
      }
      for (const opt of field.options) {
        selects[field.id] = opt.value;
        walkSelects(idx + 1, selects);
      }
    };
    const walkToggles = (
      idx: number,
      selects: Record<string, string>,
      toggles: Record<string, boolean>,
    ) => {
      if (idx === model.toggles.length) {
        const state: WorkshopGateState = { selects: { ...selects }, toggles: { ...toggles } };
        out[workshopGateStateKey(model, state)] = model.evaluate(state);
        return;
      }
      const field = model.toggles[idx];
      toggles[field.id] = false;
      walkToggles(idx + 1, selects, toggles);
      toggles[field.id] = true;
      walkToggles(idx + 1, selects, toggles);
    };
    walkSelects(0, {});
    return out;
  }

  const def = defaultWorkshopGateState(model);
  out[workshopGateStateKey(model, def)] = model.evaluate(def);
  for (const field of model.selects) {
    for (const opt of field.options) {
      const next: WorkshopGateState = {
        selects: { ...def.selects, [field.id]: opt.value },
        toggles: { ...def.toggles },
      };
      out[workshopGateStateKey(model, next)] = model.evaluate(next);
    }
  }
  for (const field of model.toggles) {
    const next: WorkshopGateState = {
      selects: { ...def.selects },
      toggles: { ...def.toggles, [field.id]: !def.toggles[field.id] },
    };
    out[workshopGateStateKey(model, next)] = model.evaluate(next);
  }
  return out;
}

function sanitizeStandaloneField(field: ObjectViewField): ObjectViewField {
  if (field.url === undefined) return field;
  const safeUrl = safeHref(field.url);
  if (safeUrl) {
    return { ...field, url: safeUrl };
  }
  const { url: _dropped, ...rest } = field;
  return rest;
}

function buildStandalonePayload(spec: DigitalTwinShellSpec) {
  return {
    tabs: spec.tabs.map((tab) => {
      switch (tab.kind) {
        case "object-explorer":
          return {
            id: tab.id,
            kind: tab.kind,
            detailHeading: tab.model.detailHeading ?? "Object View",
            emptyMessage: tab.model.emptyMessage ?? "No matching records.",
            records: tab.model.records.map((rec) => ({
              ...rec,
              ...(rec.previewFields
                ? { previewFields: rec.previewFields.map(sanitizeStandaloneField) }
                : {}),
              fields: rec.fields.map(sanitizeStandaloneField),
            })),
          };
        case "vertex-graph":
          return {
            id: tab.id,
            kind: tab.kind,
            resolvedExplanations: precomputeVertexExplanations(tab.model),
          };
        case "spatial-map":
          return {
            id: tab.id,
            kind: tab.kind,
            zones: tab.model.zones,
            regions: tab.model.regions ?? [],
          };
        case "quiver-metrics":
          return { id: tab.id, kind: tab.kind };
        case "workshop-sql":
          return {
            id: tab.id,
            kind: tab.kind,
            selectOrder: tab.model.selects.map((s) => s.id),
            toggleOrder: tab.model.toggles.map((t) => t.id),
            evaluations: precomputeWorkshopEvaluations(tab.model),
            sqlCells: tab.model.sqlCells.map((c) => ({
              id: c.id,
              columns: c.columns,
              rows: c.rows,
            })),
          };
      }
    }),
  };
}

/**
 * Generate a self-contained browser hydration script (zero external dependencies,
 * zero innerHTML, zero eval, zero network calls) for standalone HTML documents.
 */
export function createDigitalTwinClientScript(specId = "itn-dt-spec"): string {
  const safeIdLiteral = JSON.stringify(safeDomId(specId, "itn-dt-spec"));
  return `(function(){
var el=document.getElementById(${safeIdLiteral});
if(!el)return;
var data;
try{data=JSON.parse(el.textContent||"{}");}catch(_){return;}
var root=document.querySelector('[data-dt-shell="true"]');
if(!root||!Array.isArray(data.tabs))return;
var VALID_TONES={default:1,ok:1,warn:1,danger:1};
function normTone(t){return t&&VALID_TONES[t]?t:"default";}
function safeUrl(raw){
if(typeof raw!=="string")return null;
if(/[\\u0000-\\u001f\\u007f]/.test(raw))return null;
var s=raw.trim();
if(!s)return null;
if(s.charAt(0)==="#")return s;
if(s.charAt(0)==="/")return s.charAt(1)==="/"?null:s;
if(!/^https:\\/\\//i.test(s))return null;
try{var u=new URL(s);if(u.protocol!=="https:"||u.username||u.password)return null;return u.href;}catch(_){return null;}
}
function mk(tag,cls,text){
var n=document.createElement(tag);
if(cls)n.className=cls;
if(text!==undefined)n.textContent=text;
return n;
}
function makeFieldValue(field){
var frag=document.createDocumentFragment();
var url=field.url?safeUrl(field.url):null;
var content;
if(field.badge){
var tone=field.badge===true?"default":normTone(field.badge);
content=mk("span","itn-dt-badge"+(field.mono?" itn-dt-mono":""),String(field.value==null?"":field.value));
content.setAttribute("data-tone",tone);
}else if(field.mono&&!url){
content=mk("span","itn-dt-mono",String(field.value==null?"":field.value));
}else{
content=document.createTextNode(String(field.value==null?"":field.value));
}
if(url){
var a=mk("a","itn-dt-link"+(field.mono?" itn-dt-mono":""));
a.setAttribute("href",url);
if(/^https:\\/\\//i.test(url)){a.setAttribute("target","_blank");a.setAttribute("rel","noopener noreferrer");}
a.appendChild(content);
frag.appendChild(a);
}else{
frag.appendChild(content);
}
return frag;
}
function renderDl(entries){
var dl=mk("dl","itn-dt-dl");
for(var i=0;i<entries.length;i++){
dl.appendChild(mk("dt","",entries[i].label));
var dd=mk("dd",entries[i].mono?"itn-dt-mono":"");
if(entries[i].node)dd.appendChild(entries[i].node);
else dd.textContent=entries[i].value;
dl.appendChild(dd);
}
return dl;
}
var tabBtns=Array.prototype.slice.call(root.querySelectorAll("[data-dt-tab-trigger]"));
var tabPanels=Array.prototype.slice.call(root.querySelectorAll("[data-dt-tab-panel]"));
function selectTab(id){
for(var i=0;i<tabBtns.length;i++){
var active=tabBtns[i].getAttribute("data-dt-tab-trigger")===id;
tabBtns[i].setAttribute("aria-selected",active?"true":"false");
}
for(var j=0;j<tabPanels.length;j++){
var match=tabPanels[j].getAttribute("data-dt-tab-panel")===id;
if(match)tabPanels[j].removeAttribute("hidden");
else tabPanels[j].setAttribute("hidden","");
}
}
for(var t=0;t<tabBtns.length;t++){
(function(idx){
tabBtns[idx].addEventListener("click",function(){
selectTab(tabBtns[idx].getAttribute("data-dt-tab-trigger"));
});
tabBtns[idx].addEventListener("keydown",function(ev){
var next=-1;
if(ev.key==="ArrowRight")next=(idx+1)%tabBtns.length;
else if(ev.key==="ArrowLeft")next=(idx-1+tabBtns.length)%tabBtns.length;
if(next>=0){ev.preventDefault();tabBtns[next].focus();selectTab(tabBtns[next].getAttribute("data-dt-tab-trigger"));}
});
})(t);
}
for(var k=0;k<data.tabs.length;k++){
(function(tab){
var section=null;
var allSections=root.querySelectorAll("[data-dt-tab-id]");
for(var s=0;s<allSections.length;s++){
if(allSections[s].getAttribute("data-dt-tab-id")===tab.id){section=allSections[s];break;}
}
if(!section)return;
if(tab.kind==="object-explorer"){
var searchEl=section.querySelector("[data-dt-search]");
var facetEls=Array.prototype.slice.call(section.querySelectorAll("[data-dt-facet]"));
var recBtns=Array.prototype.slice.call(section.querySelectorAll("[data-dt-record-id]"));
var countEl=section.querySelector("[data-dt-count]");
var emptyEl=section.querySelector("[data-dt-empty]");
var detailEl=section.querySelector("[data-dt-detail]");
var recMap={};
for(var ri=0;ri<tab.records.length;ri++)recMap[tab.records[ri].id]=tab.records[ri];
function showRecord(id){
var rec=recMap[id];
for(var b=0;b<recBtns.length;b++){
var sel=recBtns[b].getAttribute("data-dt-record-id")===id;
recBtns[b].setAttribute("data-selected",sel?"true":"false");
recBtns[b].setAttribute("aria-pressed",sel?"true":"false");
}
if(!detailEl)return;
if(!rec){detailEl.replaceChildren(mk("p","itn-dt-empty","Select a record to inspect its fields."));return;}
var kids=[];
var top=mk("div","itn-dt-record-top");
top.appendChild(mk("h4","itn-dt-detail-heading",rec.title));
if(rec.badge){var bd=mk("span","itn-dt-badge",rec.badge.label);bd.setAttribute("data-tone",normTone(rec.badge.tone));top.appendChild(bd);}
kids.push(top);
var idLine=mk("span","itn-dt-muted-text",tab.detailHeading+": ");
idLine.appendChild(mk("span","itn-dt-mono",rec.id));
kids.push(idLine);
if(rec.subtitle)kids.push(mk("p","itn-dt-record-sub",rec.subtitle));
if(rec.summary)kids.push(mk("p","itn-dt-record-summary",rec.summary));
var entries=[];
for(var fi=0;fi<rec.fields.length;fi++){
entries.push({label:rec.fields[fi].label,node:makeFieldValue(rec.fields[fi])});
}
kids.push(renderDl(entries));
detailEl.replaceChildren.apply(detailEl,kids);
}
function applyFilter(){
var q=searchEl?String(searchEl.value||"").trim().toLowerCase():"";
var active={};
for(var fi=0;fi<facetEls.length;fi++){
var fv=facetEls[fi].value;
if(fv&&fv!=="__all__")active[facetEls[fi].getAttribute("data-dt-facet")]=fv;
}
var shown=0,firstVisible=null;
for(var ri=0;ri<tab.records.length;ri++){
var rec=tab.records[ri],ok=true;
for(var fk in active){
if(!Object.prototype.hasOwnProperty.call(active,fk))continue;
var val=rec.facets&&rec.facets[fk];
if(Array.isArray(val)){if(val.map(String).indexOf(active[fk])===-1)ok=false;}
else if(String(val==null?"":val)!==active[fk])ok=false;
}
if(ok&&q){
var hay=[rec.id,rec.title,rec.subtitle||"",rec.summary||"",rec.searchText||""];
for(var f=0;f<rec.fields.length;f++)hay.push(rec.fields[f].label,rec.fields[f].value);
if(hay.join("\\n").toLowerCase().indexOf(q)===-1)ok=false;
}
var btn=recBtns[ri];
if(btn){if(ok)btn.removeAttribute("hidden");else btn.setAttribute("hidden","");}
if(ok){shown++;if(firstVisible===null)firstVisible=rec.id;}
}
if(countEl)countEl.textContent=shown+" / "+tab.records.length;
if(emptyEl){if(shown===0)emptyEl.removeAttribute("hidden");else emptyEl.setAttribute("hidden","");}
if(firstVisible!==null){
var cur=section.querySelector('[data-dt-record-id][data-selected="true"]');
if(!cur||cur.hasAttribute("hidden"))showRecord(firstVisible);
}else if(detailEl){
detailEl.replaceChildren(mk("p","itn-dt-empty",tab.emptyMessage));
}
}
if(searchEl)searchEl.addEventListener("input",applyFilter);
for(var fc=0;fc<facetEls.length;fc++)facetEls[fc].addEventListener("change",applyFilter);
for(var rb=0;rb<recBtns.length;rb++){
(function(btn){
btn.addEventListener("click",function(){showRecord(btn.getAttribute("data-dt-record-id"));});
})(recBtns[rb]);
}
}else if(tab.kind==="vertex-graph"){
var vToggles=Array.prototype.slice.call(section.querySelectorAll("[data-dt-vertex-toggle]"));
var vEdges=Array.prototype.slice.call(section.querySelectorAll("[data-dt-edge-id]"));
var expEl=section.querySelector("[data-dt-explanation]");
function updateVertex(){
var activeSet={},activeIds=[];
for(var i=0;i<vToggles.length;i++){
if(vToggles[i].checked){var tid=vToggles[i].getAttribute("data-dt-vertex-toggle");activeSet[tid]=true;activeIds.push(tid);}
}
for(var e=0;e<vEdges.length;e++){
var cond=(vEdges[e].getAttribute("data-condition-key")||"").trim();
var isOn=true;
if(cond){isOn=cond.charAt(0)==="!"?!activeSet[cond.slice(1).trim()]:!!activeSet[cond];}
vEdges[e].setAttribute("data-active",isOn?"true":"false");
}
if(!expEl)return;
var key=activeIds.slice().sort().join("|");
var exp=tab.resolvedExplanations&&tab.resolvedExplanations[key];
var kids=[mk("h4","itn-dt-detail-heading","Active Path Explanation")];
if(exp){
if(exp.summary)kids.push(mk("p","itn-dt-record-summary",exp.summary));
if(Array.isArray(exp.rules)&&exp.rules.length>0){
var ul=mk("ul","itn-dt-rule-list");
for(var r=0;r<exp.rules.length;r++){
var rule=exp.rules[r],li=mk("li","");
if(typeof rule==="string"){li.textContent=rule;}
else{
if(rule.tone){var b=mk("span","itn-dt-badge",rule.label);b.setAttribute("data-tone",normTone(rule.tone));li.appendChild(b);}
else{li.appendChild(mk("strong","",rule.label));}
if(rule.detail)li.appendChild(document.createTextNode(" \u2014 "+rule.detail));
}
ul.appendChild(li);
}
kids.push(ul);
}else{kids.push(mk("p","itn-dt-muted-text","No active rules for this toggle combination."));}
}else{kids.push(mk("p","itn-dt-muted-text","Explanation not precomputed for this combination in standalone export."));}
expEl.replaceChildren.apply(expEl,kids);
}
for(var vt=0;vt<vToggles.length;vt++)vToggles[vt].addEventListener("change",updateVertex);
}else if(tab.kind==="spatial-map"){
var zones=Array.prototype.slice.call(section.querySelectorAll("[data-dt-zone-id]"));
var regions=Array.prototype.slice.call(section.querySelectorAll("[data-dt-region-id]"));
var sDetail=section.querySelector("[data-dt-spatial-detail]");
var zMap={},rMap={};
for(var zi=0;zi<tab.zones.length;zi++)zMap[tab.zones[zi].id]=tab.zones[zi];
for(var rgi=0;rgi<tab.regions.length;rgi++)rMap[tab.regions[rgi].id]=tab.regions[rgi];
function clearSel(){
for(var i=0;i<zones.length;i++){zones[i].setAttribute("data-selected","false");zones[i].setAttribute("aria-pressed","false");}
for(var j=0;j<regions.length;j++){regions[j].setAttribute("data-selected","false");regions[j].setAttribute("aria-pressed","false");}
}
function showZone(id){
var z=zMap[id];if(!z||!sDetail)return;clearSel();
for(var i=0;i<zones.length;i++){if(zones[i].getAttribute("data-dt-zone-id")===id){zones[i].setAttribute("data-selected","true");zones[i].setAttribute("aria-pressed","true");}}
var kids=[];
var top=mk("div","itn-dt-record-top");top.appendChild(mk("h4","itn-dt-detail-heading",z.label));
var bd=mk("span","itn-dt-badge","zone");bd.setAttribute("data-tone",normTone(z.tone));top.appendChild(bd);kids.push(top);
if(z.sublabel)kids.push(mk("span","itn-dt-record-sub",z.sublabel));
kids.push(mk("p","itn-dt-record-summary",z.detail));
if(Array.isArray(z.metrics)&&z.metrics.length>0){
var ent=[];for(var m=0;m<z.metrics.length;m++)ent.push({label:z.metrics[m].label,value:z.metrics[m].value,mono:true});
kids.push(renderDl(ent));
}
sDetail.replaceChildren.apply(sDetail,kids);
}
function showRegion(id){
var r=rMap[id];if(!r||!sDetail)return;clearSel();
for(var i=0;i<regions.length;i++){if(regions[i].getAttribute("data-dt-region-id")===id){regions[i].setAttribute("data-selected","true");regions[i].setAttribute("aria-pressed","true");}}
var st=r.status||"unknown";
var tone=st==="covered"?"ok":st==="partial"?"warn":st==="pending"?"default":"danger";
var kids=[];
var top=mk("div","itn-dt-record-top");top.appendChild(mk("h4","itn-dt-detail-heading",r.label));
var bd=mk("span","itn-dt-badge",st);bd.setAttribute("data-tone",tone);top.appendChild(bd);kids.push(top);
kids.push(mk("p","itn-dt-record-summary",r.detail));
var ent=[{label:"Status",value:st}];
if(r.code)ent.push({label:"Code",value:r.code,mono:true});
if(r.inBaseline!==undefined)ent.push({label:"In baseline",value:r.inBaseline?"yes":"no"});
if(r.count!==undefined)ent.push({label:"Count",value:String(r.count),mono:true});
kids.push(renderDl(ent));
sDetail.replaceChildren.apply(sDetail,kids);
}
for(var zp=0;zp<zones.length;zp++){
(function(el){
var id=el.getAttribute("data-dt-zone-id");
el.addEventListener("click",function(){showZone(id);});
el.addEventListener("keydown",function(ev){if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();showZone(id);}});
})(zones[zp]);
}
for(var rp=0;rp<regions.length;rp++){
(function(el){
var id=el.getAttribute("data-dt-region-id");
el.addEventListener("click",function(){showRegion(id);});
})(regions[rp]);
}
}else if(tab.kind==="workshop-sql"){
var sels=Array.prototype.slice.call(section.querySelectorAll("[data-dt-gate-select]"));
var togs=Array.prototype.slice.call(section.querySelectorAll("[data-dt-gate-toggle]"));
var verd=section.querySelector("[data-dt-verdict]");
function updateGate(){
var sm={},tm={};
for(var i=0;i<sels.length;i++)sm[sels[i].getAttribute("data-dt-gate-select")]=sels[i].value;
for(var j=0;j<togs.length;j++)tm[togs[j].getAttribute("data-dt-gate-toggle")]=!!togs[j].checked;
var sp=tab.selectOrder.map(function(id){return id+"="+(sm[id]||"");}).join("&");
var tp=tab.toggleOrder.map(function(id){return id+"="+(tm[id]?"1":"0");}).join("&");
var ev=tab.evaluations&&tab.evaluations[sp+"||"+tp];
if(!verd)return;
if(!ev){verd.setAttribute("data-tone","default");verd.replaceChildren(mk("p","itn-dt-muted-text","Evaluation not precomputed for this combination in standalone export."));return;}
var tone=normTone(ev.tone);
verd.setAttribute("data-tone",tone);
var kids=[];
var top=mk("div","itn-dt-record-top");top.appendChild(mk("p","itn-dt-verdict-outcome",ev.outcome));
var bd=mk("span","itn-dt-badge",tone);bd.setAttribute("data-tone",tone);top.appendChild(bd);kids.push(top);
[["Blockers",ev.blockers],["Warnings",ev.warnings],["Passed",ev.passed]].forEach(function(pair){
if(Array.isArray(pair[1])&&pair[1].length>0){
var wrap=mk("div","");wrap.appendChild(mk("strong","",pair[0]));
var ul=mk("ul","itn-dt-rule-list");
for(var li=0;li<pair[1].length;li++)ul.appendChild(mk("li","",pair[1][li]));
wrap.appendChild(ul);kids.push(wrap);
}
});
if(ev.metadata){
var ent=[];
for(var mk2 in ev.metadata){if(Object.prototype.hasOwnProperty.call(ev.metadata,mk2))ent.push({label:mk2,value:String(ev.metadata[mk2]),mono:true});}
if(ent.length>0)kids.push(renderDl(ent));
}
verd.replaceChildren.apply(verd,kids);
}
for(var si=0;si<sels.length;si++)sels[si].addEventListener("change",updateGate);
for(var ti=0;ti<togs.length;ti++)togs[ti].addEventListener("change",updateGate);
var sqlTabs=Array.prototype.slice.call(section.querySelectorAll("[data-dt-sql-tab]"));
var sqlCells=Array.prototype.slice.call(section.querySelectorAll("[data-dt-sql-cell]"));
var sqlRuns=Array.prototype.slice.call(section.querySelectorAll("[data-dt-sql-run]"));
var cellMap={};
for(var ci=0;ci<tab.sqlCells.length;ci++)cellMap[tab.sqlCells[ci].id]=tab.sqlCells[ci];
function selectSql(id){
for(var i=0;i<sqlTabs.length;i++)sqlTabs[i].setAttribute("aria-selected",sqlTabs[i].getAttribute("data-dt-sql-tab")===id?"true":"false");
for(var j=0;j<sqlCells.length;j++){if(sqlCells[j].getAttribute("data-dt-sql-cell")===id)sqlCells[j].removeAttribute("hidden");else sqlCells[j].setAttribute("hidden","");}
}
for(var st=0;st<sqlTabs.length;st++){
(function(btn){btn.addEventListener("click",function(){selectSql(btn.getAttribute("data-dt-sql-tab"));});})(sqlTabs[st]);
}
for(var sr=0;sr<sqlRuns.length;sr++){
(function(btn){
var cid=btn.getAttribute("data-dt-sql-run");
btn.addEventListener("click",function(){
var cell=cellMap[cid];
var statusEl=section.querySelector('[data-dt-sql-status="'+cid+'"]');
var outEl=section.querySelector('[data-dt-sql-output="'+cid+'"]');
if(!cell||!outEl)return;
var wrap=mk("div","itn-dt-table-scroll");
var tbl=mk("table","itn-dt-table");
var thead=mk("thead",""),htr=mk("tr","");
for(var c=0;c<cell.columns.length;c++)htr.appendChild(mk("th","",String(cell.columns[c])));
thead.appendChild(htr);tbl.appendChild(thead);
var tbody=mk("tbody","");
for(var r=0;r<cell.rows.length;r++){
var tr=mk("tr","");
for(var c2=0;c2<cell.columns.length;c2++)tr.appendChild(mk("td","",cell.rows[r][c2]==null?"":String(cell.rows[r][c2])));
tbody.appendChild(tr);
}
tbl.appendChild(tbody);wrap.appendChild(tbl);
outEl.replaceChildren(wrap);
if(statusEl)statusEl.textContent="Snapshot replayed: "+cell.rows.length+" row(s) (static standalone export)";
});
})(sqlRuns[sr]);
}
}
})(data.tabs[k]);
}
})();`;
}

/**
 * Render a complete, self-contained HTML document ready for Orca inline visuals,
 * Tauri WebView, or static file export. Contains zero external network requests.
 */
export function renderDigitalTwinStandaloneDocument(
  spec: DigitalTwinShellSpec,
  options?: TwinRenderOptions,
): string {
  const lang = options?.lang ?? "en";
  const nonceAttr = formatNonceAttr(options?.nonce);
  const specId = safeDomId(`${options?.idPrefix ?? "itn-dt"}-spec`, "itn-dt-spec");
  const bodyHtml = renderDigitalTwinShellHtml(spec, {
    ...options,
    includeStyles: false,
  });
  const payload = serializeSafeJsonForScript(buildStandalonePayload(spec));
  const script = createDigitalTwinClientScript(specId);

  return [
    `<!doctype html>`,
    `<html lang="${escapeAttr(lang)}">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(spec.title)}</title>`,
    `<style${nonceAttr} data-itn-dt-styles="true">${DIGITAL_TWIN_STANDALONE_HOST_STYLES}${DIGITAL_TWIN_STYLES}</style>`,
    `</head>`,
    `<body>`,
    bodyHtml,
    `<script type="application/json" id="${escapeAttr(specId)}"${nonceAttr}>${payload}</script>`,
    `<script${nonceAttr}>${script}</script>`,
    `</body>`,
    `</html>`,
  ].join("");
}
