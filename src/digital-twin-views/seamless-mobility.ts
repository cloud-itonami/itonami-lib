// @itonami/series-app/digital-twin-views — Phase 5: Seamless 14-Band Continuous Scale
// Curves & Dynamic Urban/Mobility Ontology SDK. Pure, zero-external-runtime-dependency.
// Proposal-only what-if; never grants authority; fail-closed privacy validators.

// ── 14-Band Seamless Scale Ladder ────────────────────────────────────────────

export type SeamlessScaleBandId =
  | "L4" | "L3.5" | "L3" | "L2.5" | "L2" | "L1" | "L0.5" | "L0" | "L-0.5" | "L-1"
  | "L-1.5" | "L-2" | "L-2.5" | "L-3" | "L-4";

export interface SeamlessBandSpec {
  readonly id: SeamlessScaleBandId;
  readonly label: string;
  readonly isBridge: boolean;
  readonly minLog10Km: number;
  readonly maxLog10Km: number;
  readonly targetPitchDeg: number;
  readonly fadePadLog10: number;
  readonly renderer: "orbit" | "globe" | "persistent-map" | "object-drawer";
}

export const SEAMLESS_SCALE_BANDS: readonly SeamlessBandSpec[] = Object.freeze([
  { id: "L-4",   label: "Deep Space",      isBridge: false, minLog10Km: -3.8, maxLog10Km: -2.8, targetPitchDeg: -72, fadePadLog10: 0.35, renderer: "orbit" },
  { id: "L-3",   label: "Galactic Scale",  isBridge: false, minLog10Km: -2.8, maxLog10Km: -1.8, targetPitchDeg: -64, fadePadLog10: 0.35, renderer: "orbit" },
  { id: "L-2.5", label: "Interplanetary", isBridge: true,  minLog10Km: -1.8, maxLog10Km: -1.3, targetPitchDeg: -60, fadePadLog10: 0.35, renderer: "orbit" },
  { id: "L-2",   label: "Planetary",      isBridge: false, minLog10Km: -1.3, maxLog10Km: -0.8, targetPitchDeg: -52, fadePadLog10: 0.35, renderer: "orbit" },
  { id: "L-1.5", label: "Planetary Close",isBridge: true,  minLog10Km: -0.8, maxLog10Km: -0.5, targetPitchDeg: -40, fadePadLog10: 0.35, renderer: "orbit" },
  { id: "L-1",   label: "Sub-Earth",      isBridge: false, minLog10Km: -0.5, maxLog10Km:  0.0, targetPitchDeg: -22, fadePadLog10: 0.35, renderer: "globe" },
  { id: "L-0.5", label: "Regional",       isBridge: true,  minLog10Km:  0.0, maxLog10Km:  0.3, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "globe" },
  { id: "L0",    label: "Earth Surface",  isBridge: false, minLog10Km:  0.3, maxLog10Km:  0.8, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "globe" },
  { id: "L0.5",  label: "City Scale",     isBridge: true,  minLog10Km:  0.8, maxLog10Km:  1.0, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "persistent-map" },
  { id: "L1",    label: "City",           isBridge: false, minLog10Km:  1.0, maxLog10Km:  1.3, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "persistent-map" },
    { id: "L2",    label: "Neighborhood",   isBridge: false, minLog10Km:  1.3, maxLog10Km:  2.1, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "persistent-map" },
  { id: "L2.5",  label: "Block",          isBridge: true,  minLog10Km:  2.1, maxLog10Km:  2.5, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "persistent-map" },
  { id: "L3",    label: "Street",         isBridge: false, minLog10Km:  2.5, maxLog10Km:  3.0, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "object-drawer" },
  { id: "L3.5",  label: "Micro",          isBridge: true,  minLog10Km:  3.0, maxLog10Km:  3.5, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "object-drawer" },
  { id: "L4",    label: "Object",         isBridge: false, minLog10Km:  3.5, maxLog10Km:  4.0, targetPitchDeg:  0,  fadePadLog10: 0.35, renderer: "object-drawer" },
] as const);

// Pitch ramp anchor points (log10Km -> pitch degrees), ordered by log10Km ascending.
// L-0.5 (2.3) -> 0, L-1 (1.3) -> 22, L-1.5 (0.5) -> 40, L-2 (-0.2) -> 52,
// L-2.5 (-0.8) -> 60, L-3 (-1.3) -> 64.
const PITCH_ANCHORS: readonly (readonly [number, number])[] = Object.freeze([
  [2.3, 0], [1.3, 22], [0.5, 40], [-0.2, 52], [-0.8, 60], [-1.3, 64],
]);

export interface SeamlessBlendState {
  readonly viewSpanKm: number;
  readonly log10Km: number;
  readonly primaryBandId: SeamlessScaleBandId;
  readonly activeBandWeights: Readonly<Record<string, number>>;
  readonly cameraPitchDeg: number;
  readonly buildingElevationScale: number;
  readonly renderer: "orbit" | "globe" | "persistent-map" | "object-drawer";
  readonly isGlobeToMapHandoff: boolean;
}

/** Clamp value to [min, max]. */
function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Piecewise-linear interpolation over sorted anchors (log10Km ascending). */
function interpolatePiecewise(anchors: readonly (readonly [number, number])[], x: number): number {
  if (x <= anchors[0]![0]) return anchors[0]![1];
  if (x >= anchors[anchors.length - 1]![0]) return anchors[anchors.length - 1]![1];
  for (let i = 0; i < anchors.length - 1; i++) {
    const [x0, y0] = anchors[i]!;
    const [x1, y1] = anchors[i + 1]!;
    if (x >= x0 && x < x1) {
      return y0 + (x - x0) * ((y1 - y0) / (x1 - x0));
    }
  }
  return anchors[anchors.length - 1]![1];
}

/**
 * Compute continuous seamless scale blend for a given view span in km.
 * Fail-closed on non-finite or <= 0 input (safe default to L0 Earth span).
 */
export function computeSeamlessScaleBlend(viewSpanKm: number): SeamlessBlendState {
  // Fail-closed: non-finite or <= 0
  if (!Number.isFinite(viewSpanKm) || viewSpanKm <= 0) {
    return {
      viewSpanKm: Number.isFinite(viewSpanKm) ? viewSpanKm : 10_000,
      log10Km: 4.0,
      primaryBandId: "L0",
      activeBandWeights: { "L0": 1 },
      cameraPitchDeg: 0,
      buildingElevationScale: 0,
      renderer: "globe",
      isGlobeToMapHandoff: false,
    };
  }

  const log10Km = Math.log10(viewSpanKm);
  const activeWeights: Record<string, number> = {};
  let primaryBand: SeamlessScaleBandId | null = null;
  let primaryWeight = 0;
  let renderer: SeamlessBlendState["renderer"] = "globe";

  // Compute cross-fade weights for every band
  for (const band of SEAMLESS_SCALE_BANDS) {
    const lo = band.minLog10Km - band.fadePadLog10;
    const hi = band.maxLog10Km + band.fadePadLog10;
    if (log10Km < lo || log10Km > hi) {
      activeWeights[band.id] = 0;
      continue;
    }
    // Smooth trapezoid weight: 1 inside [minLog10Km, maxLog10Km], ramps to 0 at pad edges
    let w: number;
    if (log10Km >= band.minLog10Km && log10Km <= band.maxLog10Km) {
      w = 1;
    } else if (log10Km < band.minLog10Km) {
      w = clamp(1 - (band.minLog10Km - log10Km) / band.fadePadLog10, 0, 1);
    } else {
      w = clamp(1 - (log10Km - band.maxLog10Km) / band.fadePadLog10, 0, 1);
    }
    activeWeights[band.id] = Math.max(w, 0);
    if (w > primaryWeight) {
      primaryWeight = w;
      primaryBand = band.id;
      renderer = band.renderer;
    }
  }

  // If no band has weight (edge case), default to L0
  if (!primaryBand) {
    primaryBand = "L0";
    activeWeights["L0"] = 1;
    renderer = "globe";
  }

  // Smooth pitch ramp: piecewise-linear over anchors
  const cameraPitchDeg = interpolatePiecewise(PITCH_ANCHORS, log10Km);

  // Smooth building elevation scale: 0 for log10 >= 0.8, ramp 0->1 across [0.8, 0.1], 1 below 0.1
  let buildingElevationScale: number;
  if (log10Km >= 0.8) {
    buildingElevationScale = 0;
  } else if (log10Km <= 0.1) {
    buildingElevationScale = 1;
  } else {
    buildingElevationScale = clamp((0.8 - log10Km) / 0.7, 0, 1);
  }

  // Globe-to-map handoff seam: log10 in [2.15, 2.55] (~140-355 km)
  const isGlobeToMapHandoff = log10Km >= 2.15 && log10Km <= 2.55;

  return {
    viewSpanKm,
    log10Km,
    primaryBandId: primaryBand,
    activeBandWeights: activeWeights,
    cameraPitchDeg,
    buildingElevationScale,
    renderer,
    isGlobeToMapHandoff,
  };
}

// ── 2. Dynamic Urban & Mobility Ontology Records ─────────────────────────────

export interface WeatherObservationRecord {
  readonly id: string;
  readonly source: string;
  readonly observedAtMs: number;
  readonly tempC: number | null;
  readonly precipitationMmH: number | null;
  readonly windSpeedMs: number | null;
  readonly warningLevel: "none" | "advisory" | "warning" | "emergency";
  readonly commercialOk: boolean;
  readonly licenseVerified: boolean;
}

export interface UrbanEventRecord {
  readonly id: string;
  readonly title: string;
  readonly category: "concert" | "exhibition" | "street-regulation" | "transit-disruption" | "disaster";
  readonly validFromMs: number;
  readonly validToMs: number;
  readonly expectedAttendance: number | null;
  readonly lat: number;
  readonly lon: number;
}

export interface HumanFlowMeshRecord {
  readonly meshId: string;
  readonly h3Cell: string;
  readonly observedAtMs: number;
  readonly aggregateCount: number;
  readonly densityPerSqM: number;
  readonly kAnonymityMin: number;
  readonly individualTrackingForbidden: true;
  readonly undergroundSharePct?: number | null;
}

export interface TrafficLinkRecord {
  readonly linkId: string;
  readonly roadName: string;
  readonly volumeVehPerHour: number;
  readonly avgSpeedKmH: number;
  readonly heavyVehicleRatioPct: number;
  readonly congestionIndex: number;
}

export interface VehicleObservationRecord {
  readonly id: string;
  readonly vehicleClass: "transit-bus" | "rail-train" | "freight-truck" | "construction-heavy" | "emergency" | "detected-hypothesis";
  readonly modelId: string | null;
  readonly piiPlateRedacted: boolean;
  readonly containsPrivatePlatePii?: boolean;
  readonly epistemicStatus: "observed" | "hypothesis";
  readonly gvwTons?: number | null;
}

export interface VehicleModelRecallRecord {
  readonly modelId: string;
  readonly manufacturerCorporateNumber: string;
  readonly powertrain: "ICE" | "HEV" | "BEV" | "FCEV";
  readonly gvwTons: number;
  readonly co2GramsPerKm: number;
  readonly unspscPartCodes: readonly string[];
  readonly activeRecallIds: readonly string[];
}

// ── Fail-Closed Privacy / Safety Validators ──────────────────────────────────

/** Validate human flow mesh records. Throws on any violation. */
export function validateHumanFlowPrivacy(records: readonly HumanFlowMeshRecord[]): void {
  for (const rec of records) {
    if (rec.individualTrackingForbidden !== true) {
      throw new Error(`HumanFlowMesh ${rec.meshId}: individualTrackingForbidden must be true`);
    }
    if (rec.kAnonymityMin < 15) {
      throw new Error(`HumanFlowMesh ${rec.meshId}: kAnonymityMin ${rec.kAnonymityMin} < 15`);
    }
    if (rec.aggregateCount !== 0 && rec.aggregateCount < 15) {
      throw new Error(`HumanFlowMesh ${rec.meshId}: aggregateCount ${rec.aggregateCount} < 15 (cell suppression)`);
    }
    if (!Number.isFinite(rec.densityPerSqM) || rec.densityPerSqM < 0) {
      throw new Error(`HumanFlowMesh ${rec.meshId}: densityPerSqM must be finite and non-negative`);
    }
  }
}

/** Validate vehicle observation records. Throws on any violation. */
export function validateVehiclePrivacyAndEpistemic(records: readonly VehicleObservationRecord[]): void {
  for (const rec of records) {
    if (rec.containsPrivatePlatePii === true) {
      throw new Error(`VehicleObservation ${rec.id}: containsPrivatePlatePii is true`);
    }
    if (rec.piiPlateRedacted !== true) {
      throw new Error(`VehicleObservation ${rec.id}: piiPlateRedacted must be true`);
    }
    if (rec.vehicleClass === "detected-hypothesis" && rec.epistemicStatus !== "hypothesis") {
      throw new Error(`VehicleObservation ${rec.id}: detected-hypothesis must not claim epistemicStatus 'observed'`);
    }
  }
}

// ── 3. Compound Urban / Mobility Vertex What-If ─────────────────────────────

export interface CompoundUrbanWhatIfInput {
  readonly scenarioId: string;
  readonly precipitationMmH: number;
  readonly windSpeedMs: number;
  readonly eventAttendance: number;
  readonly roadworkLaneReductionPct: number;
  readonly heavyVehicleGvwTons: number;
  readonly roadWeightLimitTons: number;
  readonly activeRecallCount: number;
  readonly basePedestrianDensityPerSqM: number;
  readonly baseTrafficSpeedKmH: number;
}

export interface CompoundUrbanWhatIfResult {
  readonly scenarioId: string;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly undergroundShiftPct: number;
  readonly projectedPedestrianDensityPerSqM: number;
  readonly projectedTrafficSpeedKmH: number;
  readonly craneWindHaltRecommended: boolean;
  readonly vehicleWeightLimitExceeded: boolean;
  readonly triggeredStatutes: readonly string[];
  readonly recallAuditFlag: boolean;
  readonly compositeStressScore: number;
  readonly summary: string;
}

/**
 * Pure deterministic physics/rule cascade. Always returns proposalOnly: true,
 * grantsAuthority: false. Never grants authority; never modifies external state.
 */
export function evaluateCompoundUrbanWhatIf(input: CompoundUrbanWhatIfInput): CompoundUrbanWhatIfResult {
  const statutes: string[] = [];

  // Underground shift: rainfall/wind pushes pedestrians underground, clamped 0..85
  const rawShift = (input.precipitationMmH * 12) + (input.windSpeedMs * 5);
  const undergroundShiftPct = clamp(rawShift, 0, 85);

  // Projected pedestrian density: event attendance increases surface density
  const eventBoost = input.eventAttendance * 0.0001;
  const projectedPedestrianDensityPerSqM = input.basePedestrianDensityPerSqM + eventBoost;

  // Traffic speed: precipitation + lane closure reduce speed
  const rainSpeedFactor = Math.max(0.3, 1 - (input.precipitationMmH * 0.004));
  const laneReductionFactor = Math.max(0.1, 1 - (input.roadworkLaneReductionPct / 100 * 0.6));
  const projectedTrafficSpeedKmH = input.baseTrafficSpeedKmH * rainSpeedFactor * laneReductionFactor;

  // Crane wind halt
  const craneWindHaltRecommended = input.windSpeedMs >= 10;
  if (craneWindHaltRecommended) {
    statutes.push("労働安全衛生規則・クレーン等安全規則（強風時作業中止）");
  }

  // Roadwork permits
  if (input.roadworkLaneReductionPct > 0) {
    statutes.push("道路交通法 第77条（道路使用許可）");
    statutes.push("道路法 第32条（道路占用許可）");
  }

  // Vehicle weight limit
  const vehicleWeightLimitExceeded = input.heavyVehicleGvwTons > input.roadWeightLimitTons;
  if (vehicleWeightLimitExceeded) {
    statutes.push("車両制限令・道路法 第47条（車両総重量制限）");
  }

  // Recall audit
  const recallAuditFlag = input.activeRecallCount > 0;
  if (recallAuditFlag) {
    statutes.push("道路運送車両法 第63条の2（リコール届出・改善措置）");
  }

  // Composite stress score 0..100
  const stressScore = clamp(
    (input.precipitationMmH * 0.8) +
    (input.windSpeedMs * 1.2) +
    (input.eventAttendance / 10000 * 0.5) +
    (input.roadworkLaneReductionPct * 0.6) +
    (vehicleWeightLimitExceeded ? 15 : 0) +
    (recallAuditFlag ? 10 : 0) +
    (undergroundShiftPct * 0.3),
    0,
    100
  );

  const summary = `Compound scenario ${input.scenarioId}: undergroundShift=${undergroundShiftPct.toFixed(1)}%, ` +
    `density=${projectedPedestrianDensityPerSqM.toFixed(2)}/m², speed=${projectedTrafficSpeedKmH.toFixed(1)}km/h, ` +
    `stress=${stressScore.toFixed(1)}/100. Proposal-only; grants no authority.`;

  return {
    scenarioId: input.scenarioId,
    proposalOnly: true,
    grantsAuthority: false,
    undergroundShiftPct,
    projectedPedestrianDensityPerSqM,
    projectedTrafficSpeedKmH,
    craneWindHaltRecommended,
    vehicleWeightLimitExceeded,
    triggeredStatutes: statutes,
    recallAuditFlag,
    compositeStressScore: stressScore,
    summary,
  };
}
