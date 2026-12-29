// Pure, zero-external-runtime-dependency Cosmic Reference Frames (L0–L4),
// Bitemporal Window, Geotemporal Track interpolation, and scale-gated lazy LOD
// helpers for @itonami/series-app/digital-twin-views.
// Inactive scales perform zero computation and zero basemap preloading.

import { haversineDistanceMeters, isValidGeoCoordinate } from "./geo-sdk.ts";
import type {
  ContinuousScaleThreshold,
  ContinuousZoomTransitionResult,
  CosmicCatalogManifestValidationResult,
  CosmicCatalogSelection,
  CosmicEpistemicStatus,
  CosmicReferenceFrameContract,
  CosmicScaleId,
  CosmicVertexEdgeInput,
  CosmicVertexNodeInput,
  CosmicVertexScenarioInput,
  CosmicVertexScenarioResult,
  GeotemporalPointSample,
  GeotemporalTrackContract,
  RealtimeFeedAllowlistValidation,
  RealtimeFreshnessResult,
  RealtimeTelemetryFeedContract,
  RealtimeTelemetrySourceKind,
  ScaleComputeBudgetReceipt,
  ScaleLodPolicyContract,
  TemporalLayerSummary,
  TemporalProvenanceKind,
  TemporalRecordInterval,
  TemporalValidityInterval,
  YataverseCosmicCatalogManifestContract,
  YataverseCosmicCatalogPin,
} from "./types.ts";

/** Scale-scoped lazy computation entry evaluated only when its scale is active. */
export interface CosmicScaleEvaluator<TResult> {
  readonly modules: readonly string[];
  readonly epistemicStatus: CosmicEpistemicStatus;
  readonly compute: (quantizedEpochMs: number) => TResult;
}

/** Exhaustive evaluator registry covering every cosmic scale L0–L4. */
export type CosmicScaleEvaluatorMap<TResult> = Readonly<
  Record<CosmicScaleId, CosmicScaleEvaluator<TResult>>
>;

/** Optional overrides passed to evaluateWithScaleLod. */
export interface EvaluateWithScaleLodOptions {
  readonly timeQuantizationMs?: number;
}

/** Result returned by evaluateWithScaleLod together with its compute-budget receipt. */
export interface ScaleLodEvaluationResult<TResult> {
  readonly scale: CosmicScaleId;
  readonly value: TResult;
  readonly receipt: ScaleComputeBudgetReceipt;
}

/** Ordered progression of cosmic digital-twin spatial scales from finest (L0) to coarsest (L4). */
export const COSMIC_SCALE_ORDER: readonly CosmicScaleId[] = Object.freeze([
  "earth",
  "earth-moon",
  "solar-system",
  "milky-way",
  "cosmos",
] as const);

/** Default epoch quantization step in milliseconds for each cosmic scale. */
export const COSMIC_SCALE_TIME_QUANTIZATION_MS: Readonly<Record<CosmicScaleId, number>> =
  Object.freeze({
    earth: 60_000,
    "earth-moon": 300_000,
    "solar-system": 3_600_000,
    "milky-way": 86_400_000,
    cosmos: 31_557_600_000,
  });

/** Default per-frame rendered point budget for each cosmic scale. */
export const COSMIC_SCALE_DEFAULT_MAX_POINTS: Readonly<Record<CosmicScaleId, number>> =
  Object.freeze({
    earth: 10_000,
    "earth-moon": 4_000,
    "solar-system": 4_000,
    "milky-way": 8_000,
    cosmos: 8_000,
  });

/** Canonical L0–L4 hierarchical reference frames with enclosing parent links. */
export const COSMIC_REFERENCE_FRAMES: Readonly<
  Record<CosmicScaleId, CosmicReferenceFrameContract>
> = Object.freeze({
  earth: Object.freeze({
    frameId: "l0-earth-wgs84",
    scale: "earth",
    parentFrameId: "l1-earth-moon-gcrf",
    label: "L0 Earth (WGS84 / ITRS)",
    distanceUnit: "deg-km",
    typicalSpanLabel: "~40,075 km circumference",
    defaultPlaybackRateSecPerSec: 1,
    epistemicStatus: "observed-catalog",
  }),
  "earth-moon": Object.freeze({
    frameId: "l1-earth-moon-gcrf",
    scale: "earth-moon",
    parentFrameId: "l2-solar-system-icrf",
    label: "L1 Earth-Moon (GCRF / Geocentric)",
    distanceUnit: "km",
    typicalSpanLabel: "~384,400 km mean lunar distance",
    defaultPlaybackRateSecPerSec: 3_600,
    epistemicStatus: "analytical-kepler",
  }),
  "solar-system": Object.freeze({
    frameId: "l2-solar-system-icrf",
    scale: "solar-system",
    parentFrameId: "l3-milky-way-galactocentric",
    label: "L2 Solar System (ICRF / Heliocentric Ecliptic)",
    distanceUnit: "AU",
    typicalSpanLabel: "~40 AU planetary system",
    defaultPlaybackRateSecPerSec: 86_400,
    epistemicStatus: "analytical-kepler",
  }),
  "milky-way": Object.freeze({
    frameId: "l3-milky-way-galactocentric",
    scale: "milky-way",
    parentFrameId: "l4-cosmos-comoving",
    label: "L3 Milky Way (Galactocentric)",
    distanceUnit: "kpc",
    typicalSpanLabel: "~30 kpc galactic disk",
    defaultPlaybackRateSecPerSec: 31_557_600,
    epistemicStatus: "observed-catalog",
  }),
  cosmos: Object.freeze({
    frameId: "l4-cosmos-comoving",
    scale: "cosmos",
    parentFrameId: null,
    label: "L4 Cosmos (ICRS / Comoving)",
    distanceUnit: "Mpc",
    typicalSpanLabel: "~14,000 Mpc observable radius",
    defaultPlaybackRateSecPerSec: 31_557_600_000_000,
    epistemicStatus: "model-derived",
  }),
});

const VALID_COSMIC_SCALES: ReadonlySet<string> = new Set<string>(COSMIC_SCALE_ORDER);

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** Parse an untrusted value into a valid CosmicScaleId, safely defaulting to "earth". */
export function parseCosmicScale(input: unknown): CosmicScaleId {
  if (typeof input !== "string") return "earth";
  const normalized = input.trim().toLowerCase();
  return VALID_COSMIC_SCALES.has(normalized) ? (normalized as CosmicScaleId) : "earth";
}

/** Return the enclosing coarser cosmic scale, or null at L4 Cosmos / unknown input. */
export function getParentCosmicScale(scale: CosmicScaleId): CosmicScaleId | null {
  const index = COSMIC_SCALE_ORDER.indexOf(scale);
  if (index < 0 || index >= COSMIC_SCALE_ORDER.length - 1) return null;
  return COSMIC_SCALE_ORDER[index + 1];
}

/** Return the nested finer cosmic scale, or null at L0 Earth / unknown input. */
export function getChildCosmicScale(scale: CosmicScaleId): CosmicScaleId | null {
  const index = COSMIC_SCALE_ORDER.indexOf(scale);
  if (index <= 0) return null;
  return COSMIC_SCALE_ORDER[index - 1];
}

/** Return true strictly when targetScale matches the valid activeScale. */
export function isScaleActive(
  activeScale: CosmicScaleId,
  targetScale: CosmicScaleId,
): boolean {
  return VALID_COSMIC_SCALES.has(activeScale) && activeScale === targetScale;
}

/** Return the canonical CosmicReferenceFrameContract for a scale (defaults to L0 Earth). */
export function getCosmicReferenceFrame(scale: CosmicScaleId): CosmicReferenceFrameContract {
  return COSMIC_REFERENCE_FRAMES[parseCosmicScale(scale)];
}

/** Build a fail-closed ScaleLodPolicyContract disabling inactive-scale compute and preloading. */
export function createScaleLodPolicy(
  activeScale: CosmicScaleId,
  options?: {
    readonly timeQuantizationMs?: number;
    readonly maxPointsPerFrame?: number;
  },
): ScaleLodPolicyContract {
  const resolved = parseCosmicScale(activeScale);
  const timeQuantizationMs =
    options?.timeQuantizationMs !== undefined &&
    Number.isFinite(options.timeQuantizationMs) &&
    options.timeQuantizationMs > 0
      ? options.timeQuantizationMs
      : COSMIC_SCALE_TIME_QUANTIZATION_MS[resolved];
  const maxPointsPerFrame =
    options?.maxPointsPerFrame !== undefined &&
    Number.isFinite(options.maxPointsPerFrame) &&
    options.maxPointsPerFrame > 0
      ? Math.floor(options.maxPointsPerFrame)
      : COSMIC_SCALE_DEFAULT_MAX_POINTS[resolved];
  return {
    activeScale: resolved,
    computeInactiveScales: false,
    preloadInactiveBasemaps: false,
    timeQuantizationMs,
    maxPointsPerFrame,
  };
}

/**
 * Quantize a physical epoch timestamp (ms) into deterministic scale-appropriate buckets
 * to prevent wasteful recomputation during smooth timeline scrubbing.
 * Returns NaN fail-closed on non-finite timestamps or non-positive custom steps.
 */
export function quantizeEpochForScale(
  epochMs: number,
  scale: CosmicScaleId,
  customStepMs?: number,
): number {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
    return Number.NaN;
  }
  if (
    customStepMs !== undefined &&
    (typeof customStepMs !== "number" || !Number.isFinite(customStepMs) || customStepMs <= 0)
  ) {
    return Number.NaN;
  }
  const stepMs = customStepMs ?? COSMIC_SCALE_TIME_QUANTIZATION_MS[parseCosmicScale(scale)];
  const quantized = Math.floor(epochMs / stepMs) * stepMs;
  return normalizeZero(quantized);
}

/**
 * Execute only the active cosmic scale's compute function against the quantized epoch,
 * guaranteeing zero calls to the four inactive scales and emitting an auditable receipt.
 */
export function evaluateWithScaleLod<TResult>(
  activeScale: CosmicScaleId,
  epochMs: number,
  evaluators: CosmicScaleEvaluatorMap<TResult>,
  options?: EvaluateWithScaleLodOptions,
): ScaleLodEvaluationResult<TResult> {
  const scale = parseCosmicScale(activeScale);
  const quantizedEpochMs = quantizeEpochForScale(epochMs, scale, options?.timeQuantizationMs);
  if (!Number.isFinite(quantizedEpochMs)) {
    throw new RangeError(
      "quantizeEpochForScale produced a non-finite timestamp; check epochMs and timeQuantizationMs",
    );
  }
  const activeEvaluator = evaluators[scale];
  const computedModules = [...activeEvaluator.modules];
  const skippedModules: string[] = [];
  for (const candidateScale of COSMIC_SCALE_ORDER) {
    if (candidateScale !== scale) {
      skippedModules.push(...evaluators[candidateScale].modules);
    }
  }
  const value = activeEvaluator.compute(quantizedEpochMs);
  return {
    scale,
    value,
    receipt: {
      activeScale: scale,
      computedModules,
      skippedModules,
      quantizedEpochMs,
      epistemicStatus: activeEvaluator.epistemicStatus,
    },
  };
}

/**
 * Evaluate whether epochMs falls within a half-open [validFromMs, validToMs) interval.
 * Inclusive start, exclusive end, open-ended null bounds; fails closed to false on invalid inputs.
 */
export function isValidAtPhysicalTime(
  interval: TemporalValidityInterval,
  epochMs: number,
): boolean {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return false;
  if (!interval || typeof interval !== "object") return false;
  if (interval.validFromMs !== null) {
    if (typeof interval.validFromMs !== "number" || !Number.isFinite(interval.validFromMs)) {
      return false;
    }
    if (epochMs < interval.validFromMs) return false;
  }
  if (interval.validToMs !== null) {
    if (typeof interval.validToMs !== "number" || !Number.isFinite(interval.validToMs)) {
      return false;
    }
    if (epochMs >= interval.validToMs) return false;
  }
  return true;
}

/** Filter arbitrary objects by physical-time validity interval (fails closed when missing). */
export function filterObjectsByPhysicalTime<T>(
  items: readonly T[],
  epochMs: number,
  getInterval: (item: T) => TemporalValidityInterval | null | undefined,
): readonly T[] {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return [];
  return items.filter((item) => {
    const interval = getInterval(item);
    return Boolean(interval && isValidAtPhysicalTime(interval, epochMs));
  });
}

function cloneSample(sample: GeotemporalPointSample): GeotemporalPointSample {
  const hasAltitude =
    typeof sample.altitudeMeters === "number" && Number.isFinite(sample.altitudeMeters);
  return {
    timeMs: normalizeZero(sample.timeMs),
    longitude: normalizeZero(sample.longitude),
    latitude: normalizeZero(sample.latitude),
    ...(hasAltitude ? { altitudeMeters: normalizeZero(sample.altitudeMeters as number) } : {}),
    ...(sample.properties ? { properties: { ...sample.properties } } : {}),
  };
}

/**
 * Deterministic linear interpolation along a GeotemporalTrackContract at epochMs.
 * Never extrapolates outside the track's temporal range (returns null).
 * Uses shortest-path antimeridian-safe longitude interpolation and does not mutate input samples.
 */
export function interpolateGeotemporalTrack(
  track: GeotemporalTrackContract,
  epochMs: number,
): GeotemporalPointSample | null {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return null;
  if (!track || !Array.isArray(track.samples) || track.samples.length === 0) return null;

  const validSamples = track.samples.filter(
    (s) =>
      s !== null &&
      typeof s === "object" &&
      typeof s.timeMs === "number" &&
      Number.isFinite(s.timeMs) &&
      isValidGeoCoordinate(s),
  );
  if (validSamples.length === 0) return null;

  const sorted = [...validSamples].sort((a, b) => a.timeMs - b.timeMs);
  if (epochMs < sorted[0].timeMs || epochMs > sorted[sorted.length - 1].timeMs) {
    return null;
  }

  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    if (current.timeMs === epochMs) {
      return cloneSample(current);
    }
    const next = sorted[i + 1];
    if (next && current.timeMs < epochMs && epochMs < next.timeMs) {
      const span = next.timeMs - current.timeMs;
      const t = Math.min(1, Math.max(0, (epochMs - current.timeMs) / span));
      const latitude = normalizeZero(current.latitude + (next.latitude - current.latitude) * t);

      let dLon = next.longitude - current.longitude;
      if (dLon > 180) dLon -= 360;
      else if (dLon < -180) dLon += 360;
      let longitude = current.longitude + dLon * t;
      if (longitude > 180) longitude -= 360;
      else if (longitude < -180) longitude += 360;
      longitude = normalizeZero(longitude);

      const hasBothAltitudes =
        typeof current.altitudeMeters === "number" &&
        Number.isFinite(current.altitudeMeters) &&
        typeof next.altitudeMeters === "number" &&
        Number.isFinite(next.altitudeMeters);
      const altitudeMeters = hasBothAltitudes
        ? normalizeZero(
            (current.altitudeMeters as number) +
              ((next.altitudeMeters as number) - (current.altitudeMeters as number)) * t,
          )
        : undefined;

      return {
        timeMs: normalizeZero(epochMs),
        longitude,
        latitude,
        ...(altitudeMeters !== undefined ? { altitudeMeters } : {}),
        ...(current.properties ? { properties: { ...current.properties } } : {}),
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Phase 2 — Cosmic Catalog /ipfs Manifest, Scale-Gated Selector & Bitemporal Summarizer
// ---------------------------------------------------------------------------

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const VALID_TEMPORAL_PROVENANCE_KINDS: ReadonlySet<string> = new Set<TemporalProvenanceKind>([
  "observed-outcome",
  "forecast-hypothesis",
  "catalog-snapshot",
  "analytical-track",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isValidCosmicCatalogCid(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (/\s/.test(value)) return false;
  if (value.includes("/") || value.includes("\\")) return false;
  if (CONTROL_CHAR_PATTERN.test(value)) return false;
  if (value.includes("..") || value.includes("?") || value.includes("#")) return false;
  return true;
}

/**
 * Fail-closed validator for YataverseCosmicCatalogManifestContract.
 * Enforces schemaVersion, zero external hosts, same-origin `/ipfs/<cid>` URLs,
 * lowercase SHA-256 digests, positive counts, unique pin IDs, and verified commercial licensing.
 */
export function validateCosmicCatalogManifest(
  manifest: YataverseCosmicCatalogManifestContract | unknown,
): CosmicCatalogManifestValidationResult {
  const violations: string[] = [];
  if (!isRecord(manifest)) {
    return { valid: false, violations: ["manifest must be a non-null object"] };
  }

  if (manifest.schemaVersion !== "yataverse.cosmic-catalog-manifest.v1") {
    violations.push('schemaVersion must be "yataverse.cosmic-catalog-manifest.v1"');
  }

  if (!Array.isArray(manifest.externalCatalogHostsAllowed)) {
    violations.push("externalCatalogHostsAllowed must be an empty array");
  } else if (manifest.externalCatalogHostsAllowed.length > 0) {
    violations.push(
      "externalCatalogHostsAllowed must be empty (zero external catalog hosts allowed)",
    );
  }

  if (!Array.isArray(manifest.pins) || manifest.pins.length === 0) {
    violations.push("pins must be a non-empty array");
  } else {
    const seenIds = new Set<string>();
    manifest.pins.forEach((rawPin, index) => {
      const prefix = `pins[${index}]`;
      if (!isRecord(rawPin)) {
        violations.push(`${prefix} must be a non-null object`);
        return;
      }

      if (!isNonEmptyString(rawPin.id)) {
        violations.push(`${prefix}.id must be a non-empty string`);
      } else if (seenIds.has(rawPin.id)) {
        violations.push(`${prefix}.id duplicates "${rawPin.id}"`);
      } else {
        seenIds.add(rawPin.id);
      }

      if (typeof rawPin.scaleId !== "string" || !VALID_COSMIC_SCALES.has(rawPin.scaleId)) {
        violations.push(`${prefix}.scaleId must be a valid cosmic scale (L0-L4)`);
      }

      const cidValid = isValidCosmicCatalogCid(rawPin.cid);
      if (!cidValid) {
        violations.push(`${prefix}.cid must be a non-empty CID with no whitespace or slashes`);
      }

      if (typeof rawPin.url !== "string") {
        violations.push(`${prefix}.url must be a string`);
      } else if (
        CONTROL_CHAR_PATTERN.test(rawPin.url) ||
        /^https?:\/\//i.test(rawPin.url) ||
        rawPin.url.includes("://") ||
        rawPin.url.includes("//") ||
        rawPin.url.includes("..") ||
        rawPin.url.includes("?") ||
        rawPin.url.includes("#") ||
        !rawPin.url.startsWith("/ipfs/")
      ) {
        violations.push(
          `${prefix}.url must be a same-origin /ipfs/<cid> path with no external host`,
        );
      } else if (cidValid && rawPin.url !== `/ipfs/${rawPin.cid}`) {
        violations.push(`${prefix}.url must match /ipfs/${rawPin.cid}`);
      }

      if (
        typeof rawPin.compressedSha256 !== "string" ||
        !SHA256_HEX_PATTERN.test(rawPin.compressedSha256)
      ) {
        violations.push(`${prefix}.compressedSha256 must be 64 lowercase hex characters`);
      }

      if (typeof rawPin.rawSha256 !== "string" || !SHA256_HEX_PATTERN.test(rawPin.rawSha256)) {
        violations.push(`${prefix}.rawSha256 must be 64 lowercase hex characters`);
      }

      if (!isPositiveInteger(rawPin.compressedBytes)) {
        violations.push(`${prefix}.compressedBytes must be a positive integer`);
      }

      if (!isPositiveInteger(rawPin.rawBytes)) {
        violations.push(`${prefix}.rawBytes must be a positive integer`);
      }

      if (!isPositiveInteger(rawPin.featureCount)) {
        violations.push(`${prefix}.featureCount must be a positive integer`);
      }

      if (rawPin.commercialOk !== true) {
        violations.push(`${prefix}.commercialOk must be true`);
      }

      if (rawPin.licenseVerified !== true) {
        violations.push(`${prefix}.licenseVerified must be true`);
      }

      if (!isNonEmptyString(rawPin.license)) {
        violations.push(`${prefix}.license must be a non-empty string`);
      }

      if (!isNonEmptyString(rawPin.sourceProvenance)) {
        violations.push(`${prefix}.sourceProvenance must be a non-empty string`);
      }
    });
  }

  return { valid: violations.length === 0, violations };
}

/**
 * Filter a cosmic catalog manifest to strictly the pins matching activeScaleId.
 * Fails closed to empty activePins if the manifest or activeScaleId is invalid.
 * Never mutates inputs.
 */
export function selectCatalogsForActiveScale(
  manifest: YataverseCosmicCatalogManifestContract,
  activeScaleId: CosmicScaleId,
): CosmicCatalogSelection {
  const allFrameScales = Object.keys(COSMIC_REFERENCE_FRAMES);
  const scaleIsValid = typeof activeScaleId === "string" && VALID_COSMIC_SCALES.has(activeScaleId);
  const skippedScalesCount = scaleIsValid
    ? allFrameScales.filter((scale) => scale !== activeScaleId).length
    : allFrameScales.length;

  const pins = isRecord(manifest) && Array.isArray(manifest.pins) ? manifest.pins : [];
  const validation = validateCosmicCatalogManifest(manifest);

  if (!scaleIsValid || !validation.valid) {
    const skippedCatalogIds: string[] = [];
    for (const pin of pins) {
      if (isRecord(pin) && isNonEmptyString(pin.id)) {
        skippedCatalogIds.push(pin.id);
      }
    }
    return {
      activeScaleId,
      activePins: [],
      skippedCatalogIds,
      skippedScalesCount,
    };
  }

  const activePins: YataverseCosmicCatalogPin[] = [];
  const skippedCatalogIds: string[] = [];
  for (const pin of manifest.pins) {
    if (pin.scaleId === activeScaleId) {
      activePins.push(pin);
    } else {
      skippedCatalogIds.push(pin.id);
    }
  }

  return {
    activeScaleId,
    activePins,
    skippedCatalogIds,
    skippedScalesCount,
  };
}

/**
 * Evaluate active TemporalRecordInterval entries at physical epoch tPhysMs using closed bounds
 * [validFromMs, validToMs] with open-ended null bounds and fail-closed rejection of inverted or
 * malformed bounds. Separates counts by provenance kind so observations and forecasts never mix.
 */
export function summarizeTemporalLayerAtTime(
  records: readonly TemporalRecordInterval[],
  tPhysMs: number,
): TemporalLayerSummary {
  const safeRecords = Array.isArray(records) ? records : [];
  const totalCount = safeRecords.length;
  const finiteTPhys = typeof tPhysMs === "number" && Number.isFinite(tPhysMs);
  const normalizedTPhysMs = finiteTPhys ? normalizeZero(tPhysMs) : tPhysMs;

  if (!finiteTPhys) {
    return {
      tPhysMs: normalizedTPhysMs,
      totalCount,
      activeCount: 0,
      skippedCount: totalCount,
      observedCount: 0,
      forecastCount: 0,
      snapshotCount: 0,
      analyticalCount: 0,
      activeIds: [],
    };
  }

  const activeIds: string[] = [];
  let observedCount = 0;
  let forecastCount = 0;
  let snapshotCount = 0;
  let analyticalCount = 0;

  for (const record of safeRecords) {
    if (
      !isRecord(record) ||
      !isNonEmptyString(record.id) ||
      typeof record.kind !== "string" ||
      !VALID_TEMPORAL_PROVENANCE_KINDS.has(record.kind)
    ) {
      continue;
    }

    const from = record.validFromMs;
    const to = record.validToMs;
    if (from !== null && (typeof from !== "number" || !Number.isFinite(from))) {
      continue;
    }
    if (to !== null && (typeof to !== "number" || !Number.isFinite(to))) {
      continue;
    }
    if (from !== null && to !== null && from > to) {
      continue;
    }
    if (from !== null && normalizedTPhysMs < from) {
      continue;
    }
    if (to !== null && normalizedTPhysMs > to) {
      continue;
    }

    activeIds.push(record.id);
    if (record.kind === "observed-outcome") {
      observedCount += 1;
    } else if (record.kind === "forecast-hypothesis") {
      forecastCount += 1;
    } else if (record.kind === "catalog-snapshot") {
      snapshotCount += 1;
    } else if (record.kind === "analytical-track") {
      analyticalCount += 1;
    }
  }

  const activeCount = activeIds.length;
  return {
    tPhysMs: normalizedTPhysMs,
    totalCount,
    activeCount,
    skippedCount: totalCount - activeCount,
    observedCount,
    forecastCount,
    snapshotCount,
    analyticalCount,
    activeIds,
  };
}

// ---------------------------------------------------------------------------
// Phase 3 — Continuous Zoom Hysteresis, Realtime Telemetry Ontology & Cosmic Vertex What-if
// ---------------------------------------------------------------------------

/** Ordered default log10-km zoom span thresholds with symmetric hysteresis for L0–L4 scales. */
export const DEFAULT_CONTINUOUS_SCALE_THRESHOLDS: readonly ContinuousScaleThreshold[] =
  Object.freeze([
    Object.freeze({
      scaleId: "earth",
      minSpanLog10Km: Number.NEGATIVE_INFINITY,
      maxSpanLog10Km: 4.4,
      hysteresisLog10: 0.18,
    }),
    Object.freeze({
      scaleId: "earth-moon",
      minSpanLog10Km: 4.4,
      maxSpanLog10Km: 6.2,
      hysteresisLog10: 0.18,
    }),
    Object.freeze({
      scaleId: "solar-system",
      minSpanLog10Km: 6.2,
      maxSpanLog10Km: 10.3,
      hysteresisLog10: 0.18,
    }),
    Object.freeze({
      scaleId: "milky-way",
      minSpanLog10Km: 10.3,
      maxSpanLog10Km: 18.5,
      hysteresisLog10: 0.18,
    }),
    Object.freeze({
      scaleId: "cosmos",
      minSpanLog10Km: 18.5,
      maxSpanLog10Km: Number.POSITIVE_INFINITY,
      hysteresisLog10: 0.18,
    }),
  ] as const);

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function computeNormalizedScaleProgress(
  spanLog10Km: number,
  threshold: ContinuousScaleThreshold,
): number {
  const { minSpanLog10Km: min, maxSpanLog10Km: max } = threshold;
  if (Number.isFinite(min) && Number.isFinite(max)) {
    return normalizeZero(clamp01((spanLog10Km - min) / (max - min)));
  }
  if (!Number.isFinite(min) && Number.isFinite(max)) {
    const effectiveMin = Math.min(0, max - 4.4);
    return normalizeZero(clamp01((spanLog10Km - effectiveMin) / (max - effectiveMin)));
  }
  if (Number.isFinite(min) && !Number.isFinite(max)) {
    const effectiveMax = min + 5.5;
    return normalizeZero(clamp01((spanLog10Km - min) / (effectiveMax - min)));
  }
  return 0.5;
}

function invalidZoomResult(currentScaleId: CosmicScaleId): ContinuousZoomTransitionResult {
  return {
    currentScaleId,
    targetScaleId: currentScaleId,
    changed: false,
    direction: "stay",
    reason: "invalid-input",
    spanLog10Km: null,
    normalizedScaleProgress: 0,
  };
}

/**
 * Pure, deterministic, fail-closed hysteresis resolver mapping a continuous view span (km)
 * to a target cosmic scale tier without boundary oscillation or flicker.
 */
export function resolveScaleFromZoomSpan(
  currentScaleId: CosmicScaleId,
  viewSpanKm: number,
  thresholds: readonly ContinuousScaleThreshold[] = DEFAULT_CONTINUOUS_SCALE_THRESHOLDS,
): ContinuousZoomTransitionResult {
  if (typeof currentScaleId !== "string" || !VALID_COSMIC_SCALES.has(currentScaleId)) {
    return invalidZoomResult(currentScaleId);
  }
  if (typeof viewSpanKm !== "number" || !Number.isFinite(viewSpanKm) || viewSpanKm <= 0) {
    return invalidZoomResult(currentScaleId);
  }
  if (!Array.isArray(thresholds) || thresholds.length === 0) {
    return invalidZoomResult(currentScaleId);
  }

  const seenScales = new Set<string>();
  const validated: ContinuousScaleThreshold[] = [];
  for (const raw of thresholds) {
    if (!isRecord(raw)) return invalidZoomResult(currentScaleId);
    if (
      typeof raw.scaleId !== "string" ||
      !VALID_COSMIC_SCALES.has(raw.scaleId) ||
      seenScales.has(raw.scaleId)
    ) {
      return invalidZoomResult(currentScaleId);
    }
    if (
      typeof raw.minSpanLog10Km !== "number" ||
      Number.isNaN(raw.minSpanLog10Km) ||
      typeof raw.maxSpanLog10Km !== "number" ||
      Number.isNaN(raw.maxSpanLog10Km) ||
      raw.minSpanLog10Km >= raw.maxSpanLog10Km
    ) {
      return invalidZoomResult(currentScaleId);
    }
    if (
      typeof raw.hysteresisLog10 !== "number" ||
      !Number.isFinite(raw.hysteresisLog10) ||
      raw.hysteresisLog10 < 0
    ) {
      return invalidZoomResult(currentScaleId);
    }
    seenScales.add(raw.scaleId);
    validated.push({
      scaleId: raw.scaleId as CosmicScaleId,
      minSpanLog10Km: raw.minSpanLog10Km,
      maxSpanLog10Km: raw.maxSpanLog10Km,
      hysteresisLog10: raw.hysteresisLog10,
    });
  }

  const ordered = validated.sort(
    (a, b) =>
      COSMIC_SCALE_ORDER.indexOf(a.scaleId) - COSMIC_SCALE_ORDER.indexOf(b.scaleId),
  );
  for (let i = 1; i < ordered.length; i += 1) {
    if (
      ordered[i].minSpanLog10Km < ordered[i - 1].minSpanLog10Km ||
      ordered[i].maxSpanLog10Km < ordered[i - 1].maxSpanLog10Km
    ) {
      return invalidZoomResult(currentScaleId);
    }
  }

  const currentIndex = ordered.findIndex((t) => t.scaleId === currentScaleId);
  if (currentIndex < 0) {
    return invalidZoomResult(currentScaleId);
  }

  const spanLog10Km = normalizeZero(Math.log10(viewSpanKm));
  const current = ordered[currentIndex];
  const hysteresis = current.hysteresisLog10;

  if (spanLog10Km >= current.minSpanLog10Km && spanLog10Km <= current.maxSpanLog10Km) {
    return {
      currentScaleId,
      targetScaleId: currentScaleId,
      changed: false,
      direction: "stay",
      reason: "within-scale",
      spanLog10Km,
      normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, current),
    };
  }

  if (spanLog10Km > current.maxSpanLog10Km) {
    if (currentIndex === ordered.length - 1) {
      return {
        currentScaleId,
        targetScaleId: currentScaleId,
        changed: false,
        direction: "stay",
        reason: "within-scale",
        spanLog10Km,
        normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, current),
      };
    }
    if (spanLog10Km <= current.maxSpanLog10Km + hysteresis) {
      return {
        currentScaleId,
        targetScaleId: currentScaleId,
        changed: false,
        direction: "stay",
        reason: "hysteresis-hold",
        spanLog10Km,
        normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, current),
      };
    }
    let targetIdx = currentIndex + 1;
    while (targetIdx < ordered.length - 1 && spanLog10Km > ordered[targetIdx].maxSpanLog10Km) {
      targetIdx += 1;
    }
    const target = ordered[targetIdx];
    return {
      currentScaleId,
      targetScaleId: target.scaleId,
      changed: true,
      direction: "zoom-out",
      reason: "threshold-crossed",
      spanLog10Km,
      normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, target),
    };
  }

  if (currentIndex === 0) {
    return {
      currentScaleId,
      targetScaleId: currentScaleId,
      changed: false,
      direction: "stay",
      reason: "within-scale",
      spanLog10Km,
      normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, current),
    };
  }
  if (spanLog10Km >= current.minSpanLog10Km - hysteresis) {
    return {
      currentScaleId,
      targetScaleId: currentScaleId,
      changed: false,
      direction: "stay",
      reason: "hysteresis-hold",
      spanLog10Km,
      normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, current),
    };
  }
  let targetIdx = currentIndex - 1;
  while (targetIdx > 0 && spanLog10Km < ordered[targetIdx].minSpanLog10Km) {
    targetIdx -= 1;
  }
  const target = ordered[targetIdx];
  return {
    currentScaleId,
    targetScaleId: target.scaleId,
    changed: true,
    direction: "zoom-in",
    reason: "threshold-crossed",
    spanLog10Km,
    normalizedScaleProgress: computeNormalizedScaleProgress(spanLog10Km, target),
  };
}

const VALID_REALTIME_SOURCE_KINDS: ReadonlySet<string> = new Set<RealtimeTelemetrySourceKind>([
  "usgs-seismic",
  "nasa-eonet",
  "noaa-swpc",
  "celestrak-stations",
]);

const FORBIDDEN_REALTIME_HOST_SUFFIXES: readonly string[] = Object.freeze([
  ".local",
  ".internal",
  ".localdomain",
  ".lan",
  ".corp",
  ".home.arpa",
  ".ts.net",
]);

function classifyForbiddenRealtimeHost(hostname: string): string | null {
  const canonical = hostname.toLowerCase().replace(/\.+$/, "");
  if (canonical.length === 0) {
    return "endpointUrl host must be non-empty";
  }
  if (canonical.startsWith("[") || canonical.includes(":")) {
    return "endpointUrl host must not be an IPv6 literal";
  }
  if (/^\d+(\.\d+){1,3}$/.test(canonical) || /^\d+$/.test(canonical)) {
    return "endpointUrl host must not be an IPv4 or numeric IP literal";
  }
  if (canonical === "localhost" || canonical.endsWith(".localhost")) {
    return "endpointUrl host must not target loopback";
  }
  if (FORBIDDEN_REALTIME_HOST_SUFFIXES.some((suffix) => canonical.endsWith(suffix))) {
    return "endpointUrl host must not use an internal or local suffix";
  }
  if (!canonical.includes(".")) {
    return "endpointUrl host must be a fully qualified public domain";
  }
  return null;
}

/**
 * Fail-closed validator for allowlisted HTTPS realtime telemetry feed contracts.
 * Enforces unique sourceIds, strict HTTPS with no credentials, allowlisted public domain
 * hosts (rejecting IP literals, loopback, and local/internal suffixes unconditionally),
 * verified commercial licensing, zero-PII exclusion, bounded staleness, and valid target scales.
 */
export function validateRealtimeFeedAllowlist(
  feeds: readonly RealtimeTelemetryFeedContract[] | unknown,
  allowedHosts: readonly string[] | unknown,
): RealtimeFeedAllowlistValidation {
  const violations: string[] = [];

  if (!Array.isArray(feeds) || feeds.length === 0) {
    violations.push("feeds must be a non-empty array");
  }

  const normalizedAllowedHosts = new Set<string>();
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) {
    violations.push("allowedHosts must be a non-empty array");
  } else {
    for (const host of allowedHosts) {
      if (typeof host === "string") {
        const normalized = host.trim().toLowerCase();
        if (normalized.length > 0) {
          normalizedAllowedHosts.add(normalized);
        }
      }
    }
    if (normalizedAllowedHosts.size === 0) {
      violations.push("allowedHosts must contain at least one non-empty hostname");
    }
  }

  if (Array.isArray(feeds)) {
    const seenSourceIds = new Set<string>();
    feeds.forEach((rawFeed, index) => {
      const prefix = `feeds[${index}]`;
      if (!isRecord(rawFeed)) {
        violations.push(`${prefix} must be a non-null object`);
        return;
      }

      if (!isNonEmptyString(rawFeed.sourceId)) {
        violations.push(`${prefix}.sourceId must be a non-empty string`);
      } else if (seenSourceIds.has(rawFeed.sourceId)) {
        violations.push(`${prefix}.sourceId duplicates "${rawFeed.sourceId}"`);
      } else {
        seenSourceIds.add(rawFeed.sourceId);
      }

      if (typeof rawFeed.kind !== "string" || !VALID_REALTIME_SOURCE_KINDS.has(rawFeed.kind)) {
        violations.push(`${prefix}.kind must be a supported realtime telemetry source kind`);
      }

      if (!isNonEmptyString(rawFeed.endpointUrl) || CONTROL_CHAR_PATTERN.test(rawFeed.endpointUrl)) {
        violations.push(`${prefix}.endpointUrl must be a valid HTTPS URL string`);
      } else {
        let parsed: URL | null = null;
        try {
          parsed = new URL(rawFeed.endpointUrl);
        } catch {
          violations.push(`${prefix}.endpointUrl must parse as a valid URL`);
        }
        if (parsed !== null) {
          if (parsed.protocol !== "https:") {
            violations.push(`${prefix}.endpointUrl must use https: protocol`);
          }
          if (parsed.username !== "" || parsed.password !== "") {
            violations.push(`${prefix}.endpointUrl must not contain embedded credentials`);
          }
          const hostname = parsed.hostname.toLowerCase();
          const forbiddenReason = classifyForbiddenRealtimeHost(hostname);
          if (forbiddenReason !== null) {
            violations.push(`${prefix}.${forbiddenReason}`);
          } else if (hostname.endsWith(".")) {
            violations.push(`${prefix}.endpointUrl host must not have a trailing dot`);
          } else if (!normalizedAllowedHosts.has(hostname)) {
            violations.push(`${prefix}.endpointUrl host "${hostname}" is not in allowedHosts`);
          }
        }
      }

      if (rawFeed.commercialOk !== true) {
        violations.push(`${prefix}.commercialOk must be true`);
      }
      if (rawFeed.licenseVerified !== true) {
        violations.push(`${prefix}.licenseVerified must be true`);
      }
      if (rawFeed.piiExcluded !== true) {
        violations.push(`${prefix}.piiExcluded must be true`);
      }
      if (!isNonEmptyString(rawFeed.license)) {
        violations.push(`${prefix}.license must be a non-empty string`);
      }

      if (
        typeof rawFeed.maxStaleSec !== "number" ||
        !Number.isInteger(rawFeed.maxStaleSec) ||
        rawFeed.maxStaleSec < 30 ||
        rawFeed.maxStaleSec > 3_600
      ) {
        violations.push(`${prefix}.maxStaleSec must be an integer in [30, 3600]`);
      }

      if (!Array.isArray(rawFeed.targetScales) || rawFeed.targetScales.length === 0) {
        violations.push(`${prefix}.targetScales must be a non-empty array of valid cosmic scales`);
      } else {
        for (const scale of rawFeed.targetScales) {
          if (typeof scale !== "string" || !VALID_COSMIC_SCALES.has(scale)) {
            violations.push(`${prefix}.targetScales must contain only valid cosmic scales (L0-L4)`);
            break;
          }
        }
      }
    });
  }

  return { valid: violations.length === 0, violations };
}

/**
 * Deterministically classify telemetry freshness against nowMs and maxStaleSec.
 * Fails closed to stale on non-finite timestamps, non-positive maxStaleSec, or future clock skew (>60s).
 */
export function evaluateRealtimeFreshness(
  observedAtMs: number,
  nowMs: number,
  maxStaleSec = 1_800,
): RealtimeFreshnessResult {
  if (
    typeof observedAtMs !== "number" ||
    !Number.isFinite(observedAtMs) ||
    typeof nowMs !== "number" ||
    !Number.isFinite(nowMs) ||
    typeof maxStaleSec !== "number" ||
    !Number.isFinite(maxStaleSec) ||
    maxStaleSec <= 0
  ) {
    return { ageSec: null, isStale: true, freshnessBand: "stale" };
  }

  const ageSec = normalizeZero((nowMs - observedAtMs) / 1_000);
  if (observedAtMs > nowMs + 60_000) {
    return { ageSec, isStale: true, freshnessBand: "future-clock-skew" };
  }

  const liveCutoffSec = Math.min(300, maxStaleSec);
  if (ageSec <= liveCutoffSec) {
    return { ageSec, isStale: false, freshnessBand: "live" };
  }
  if (ageSec <= maxStaleSec) {
    return { ageSec, isStale: false, freshnessBand: "aging" };
  }
  return { ageSec, isStale: true, freshnessBand: "stale" };
}

const SPACE_WEATHER_EARTH_DOMAINS: readonly string[] = Object.freeze([
  "aviation",
  "telemetry",
  "gnss",
  "gps",
  "satellite",
  "satcom",
  "comms",
  "communications",
  "power-grid",
  "grid",
  "radio",
  "space-weather",
  "orbital",
  "aerospace",
]);

function roundStress(value: number): number {
  return normalizeZero(Math.round(clamp01(value) * 10_000) / 10_000);
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isSpaceWeatherExposedEarthDomain(domain: unknown): boolean {
  if (typeof domain !== "string") return false;
  const normalized = domain.trim().toLowerCase();
  if (normalized.length === 0) return false;
  return SPACE_WEATHER_EARTH_DOMAINS.some((keyword) => normalized.includes(keyword));
}

/**
 * Pure deterministic evaluator for cosmic / realtime Vertex What-if shock scenarios
 * with 1-hop corridor cascade propagation. Always proposal-only and never grants authority.
 */
export function evaluateCosmicVertexWhatIf(
  input: CosmicVertexScenarioInput,
): CosmicVertexScenarioResult {
  const scenarioId =
    isRecord(input) && isNonEmptyString(input.scenarioId)
      ? input.scenarioId.trim()
      : "unknown-scenario";
  const shockKind = input.shockKind;
  const clampedSeverity =
    typeof input?.severity === "number" && Number.isFinite(input.severity)
      ? clamp01(input.severity)
      : 0;
  const radiusKm =
    typeof input?.radiusKm === "number" && Number.isFinite(input.radiusKm) && input.radiusKm > 0
      ? input.radiusKm
      : 1_500;

  const nodeMap = new Map<string, CosmicVertexNodeInput>();
  if (Array.isArray(input?.nodes)) {
    for (const rawNode of input.nodes) {
      if (isRecord(rawNode) && isNonEmptyString(rawNode.id)) {
        nodeMap.set(rawNode.id, rawNode as unknown as CosmicVertexNodeInput);
      }
    }
  }

  const directStressByNodeId = new Map<string, number>();
  if (clampedSeverity > 0) {
    if (shockKind === "seismic-hub-stress" || shockKind === "corridor-reroute") {
      const hasValidEpicenter =
        typeof input.epicenterLat === "number" &&
        typeof input.epicenterLon === "number" &&
        isValidGeoCoordinate({ latitude: input.epicenterLat, longitude: input.epicenterLon });

      if (hasValidEpicenter) {
        const epicenter = {
          latitude: input.epicenterLat as number,
          longitude: input.epicenterLon as number,
        };
        for (const node of nodeMap.values()) {
          if (node.scaleId !== "earth") continue;
          if (typeof node.lat !== "number" || typeof node.lon !== "number") continue;
          const nodeCoord = { latitude: node.lat, longitude: node.lon };
          if (!isValidGeoCoordinate(nodeCoord)) continue;
          const distKm = haversineDistanceMeters(epicenter, nodeCoord) / 1_000;
          if (Number.isFinite(distKm) && distKm < radiusKm) {
            const stress = roundStress(clampedSeverity * (1 - distKm / radiusKm));
            if (stress > 0) {
              directStressByNodeId.set(node.id, stress);
            }
          }
        }
      }
    } else if (shockKind === "geomagnetic-storm-g4" || shockKind === "solar-flux-spike") {
      for (const node of nodeMap.values()) {
        let multiplier = 0;
        if (node.scaleId === "earth-moon") {
          multiplier = shockKind === "geomagnetic-storm-g4" ? 1.0 : 0.9;
        } else if (node.scaleId === "solar-system") {
          multiplier = shockKind === "solar-flux-spike" ? 1.0 : 0.85;
        } else if (node.scaleId === "earth") {
          const highLat =
            typeof node.lat === "number" &&
            Number.isFinite(node.lat) &&
            Math.abs(node.lat) <= 90 &&
            Math.abs(node.lat) >= 45;
          const domainMatch = isSpaceWeatherExposedEarthDomain(node.domain);
          if (highLat && domainMatch) {
            multiplier = 0.9;
          } else if (highLat) {
            multiplier = 0.75;
          } else if (domainMatch) {
            multiplier = 0.7;
          }
        }
        if (multiplier > 0) {
          const stress = roundStress(clampedSeverity * multiplier);
          if (stress > 0) {
            directStressByNodeId.set(node.id, stress);
          }
        }
      }
    }
  }

  const stressMap = new Map<string, number>(directStressByNodeId);
  const cascadedSet = new Set<string>();
  let affectedEdgeCount = 0;

  if (Array.isArray(input?.edges)) {
    for (const rawEdge of input.edges) {
      if (!isRecord(rawEdge)) continue;
      const edge = rawEdge as unknown as CosmicVertexEdgeInput;
      if (!nodeMap.has(edge.fromId) || !nodeMap.has(edge.toId) || edge.fromId === edge.toId) {
        continue;
      }
      const fromDirect = directStressByNodeId.get(edge.fromId) ?? 0;
      const toDirect = directStressByNodeId.get(edge.toId) ?? 0;
      if (fromDirect === 0 && toDirect === 0) continue;

      affectedEdgeCount += 1;
      const edgeWeight =
        typeof edge.weight === "number" && Number.isFinite(edge.weight)
          ? clamp01(edge.weight)
          : 0.8;

      if (fromDirect > 0) {
        const cascaded = roundStress(fromDirect * edgeWeight * 0.55);
        if (cascaded > 0) {
          stressMap.set(edge.toId, Math.max(stressMap.get(edge.toId) ?? 0, cascaded));
          if (!directStressByNodeId.has(edge.toId)) {
            cascadedSet.add(edge.toId);
          }
        }
      }
      if (toDirect > 0) {
        const cascaded = roundStress(toDirect * edgeWeight * 0.55);
        if (cascaded > 0) {
          stressMap.set(edge.fromId, Math.max(stressMap.get(edge.fromId) ?? 0, cascaded));
          if (!directStressByNodeId.has(edge.fromId)) {
            cascadedSet.add(edge.fromId);
          }
        }
      }
    }
  }

  const affectedNodeIds = [...directStressByNodeId.keys()].sort(compareIds);
  const cascadedNodeIds = [...cascadedSet].sort(compareIds);
  const stressScoreByNodeId: Record<string, number> = {};
  for (const nodeId of [...stressMap.keys()].sort(compareIds)) {
    stressScoreByNodeId[nodeId] = stressMap.get(nodeId) as number;
  }

  return {
    scenarioId,
    proposalOnly: true,
    grantsAuthority: false,
    shockKind,
    affectedNodeIds,
    cascadedNodeIds,
    affectedEdgeCount,
    stressScoreByNodeId,
    summary: `Proposal-only what-if (${shockKind}, severity=${clampedSeverity.toFixed(2)}): ${affectedNodeIds.length} directly affected node(s), ${cascadedNodeIds.length} 1-hop cascaded node(s), ${affectedEdgeCount} affected edge(s).`,
  };
}
