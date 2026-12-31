import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeSeamlessScaleBlend,
  validateHumanFlowPrivacy,
  validateVehiclePrivacyAndEpistemic,
  evaluateCompoundUrbanWhatIf,
  SEAMLESS_SCALE_BANDS,
  type HumanFlowMeshRecord,
  type VehicleObservationRecord,
  type CompoundUrbanWhatIfInput,
} from "../src/digital-twin-views/seamless-mobility.ts";

// ── computeSeamlessScaleBlend ────────────────────────────────────────────────

test("computeSeamlessScaleBlend: continuous pitch ramp 0->64", () => {
  // At L-0.5 (log10=2.3), pitch should be ~0
  const atL05 = computeSeamlessScaleBlend(10 ** 2.3);
  assert.ok(Math.abs(atL05.cameraPitchDeg) < 1, `pitch at L-0.5 should be ~0, got ${atL05.cameraPitchDeg}`);
  // At L-3 (log10=-1.3), pitch should be ~64
  const atL3 = computeSeamlessScaleBlend(10 ** -1.3);
  assert.ok(atL3.cameraPitchDeg > 63 && atL3.cameraPitchDeg <= 64.5, `pitch at L-3 should be ~64, got ${atL3.cameraPitchDeg}`);
  // Monotonic: pitch INCREASES as log10 DECREASES (deeper into space)
  const p1 = computeSeamlessScaleBlend(10 ** 1.0);
  const p2 = computeSeamlessScaleBlend(10 ** 0.0);
  const p3 = computeSeamlessScaleBlend(10 ** -1.0);
  assert.ok(p1.cameraPitchDeg <= p2.cameraPitchDeg, "pitch should increase as log10 decreases");
  assert.ok(p2.cameraPitchDeg <= p3.cameraPitchDeg, "pitch should increase as log10 decreases");
});

test("computeSeamlessScaleBlend: buildingElevationScale 0->1", () => {
  const high = computeSeamlessScaleBlend(10 ** 1.0); // log10=1.0, well above 0.8
  assert.equal(high.buildingElevationScale, 0);
  const mid = computeSeamlessScaleBlend(10 ** 0.45); // log10=0.45, mid ramp
  assert.ok(mid.buildingElevationScale > 0 && mid.buildingElevationScale < 1);
  const low = computeSeamlessScaleBlend(10 ** -0.5); // log10=-0.5, below 0.1
  assert.equal(low.buildingElevationScale, 1);
});

test("computeSeamlessScaleBlend: isGlobeToMapHandoff at ~250 km", () => {
  const handoff = computeSeamlessScaleBlend(250); // log10 ~2.4, in [2.15, 2.55]
  assert.equal(handoff.isGlobeToMapHandoff, true);
  const outside = computeSeamlessScaleBlend(100); // log10=2.0, outside
  assert.equal(outside.isGlobeToMapHandoff, false);
});

test("computeSeamlessScaleBlend: cross-fade weights and Lazy LOD", () => {
  // At log10=1.15 (between L1 [1.0,1.3] and L0.5 [0.8,1.0]), L1 should have weight > 0
  const blend = computeSeamlessScaleBlend(10 ** 1.15);
  assert.ok(blend.activeBandWeights["L1"] > 0, "L1 should be active at 1.15");
  // Distant bands should be 0 (strict Lazy LOD)
  assert.equal(blend.activeBandWeights["L-4"], 0, "L-4 should be distant (0)");
  assert.equal(blend.activeBandWeights["L4"], 0, "L4 should be distant (0)");
  // Adjacent band L0.5 should have weight > 0
  assert.ok(blend.activeBandWeights["L0.5"] > 0, "L0.5 should be adjacent-active");
});

test("computeSeamlessScaleBlend: fail-closed on NaN and <=0", () => {
  const nan = computeSeamlessScaleBlend(NaN);
  assert.equal(nan.primaryBandId, "L0");
  assert.equal(nan.cameraPitchDeg, 0);
  assert.equal(nan.buildingElevationScale, 0);
  const zero = computeSeamlessScaleBlend(0);
  assert.equal(zero.primaryBandId, "L0");
  const neg = computeSeamlessScaleBlend(-100);
  assert.equal(neg.primaryBandId, "L0");
});

// ── validateHumanFlowPrivacy ────────────────────────────────────────────────

function makeFlow(overrides: Partial<HumanFlowMeshRecord> = {}): HumanFlowMeshRecord {
  return {
    meshId: "mesh-001", h3Cell: "8f2a3c", observedAtMs: 1000,
    aggregateCount: 50, densityPerSqM: 0.5, kAnonymityMin: 15,
    individualTrackingForbidden: true,
    ...overrides,
  } as HumanFlowMeshRecord;
}

test("validateHumanFlowPrivacy: accepts valid record", () => {
  const records = [makeFlow()];
  assert.doesNotThrow(() => validateHumanFlowPrivacy(records));
});

test("validateHumanFlowPrivacy: rejects kAnonymityMin < 15", () => {
  assert.throws(() => validateHumanFlowPrivacy([makeFlow({ kAnonymityMin: 5 })]), /kAnonymityMin/);
});

test("validateHumanFlowPrivacy: rejects aggregateCount 1..14", () => {
  assert.throws(() => validateHumanFlowPrivacy([makeFlow({ aggregateCount: 7 })]), /aggregateCount/);
  assert.throws(() => validateHumanFlowPrivacy([makeFlow({ aggregateCount: 14 })]), /aggregateCount/);
});

test("validateHumanFlowPrivacy: accepts aggregateCount 0 (suppressed cell)", () => {
  assert.doesNotThrow(() => validateHumanFlowPrivacy([makeFlow({ aggregateCount: 0 })]));
});

// ── validateVehiclePrivacyAndEpistemic ──────────────────────────────────────

function makeVehicle(overrides: Partial<VehicleObservationRecord> = {}): VehicleObservationRecord {
  return {
    id: "veh-001", vehicleClass: "freight-truck", modelId: null,
    piiPlateRedacted: true, epistemicStatus: "observed",
    ...overrides,
  } as VehicleObservationRecord;
}

test("validateVehiclePrivacyAndEpistemic: accepts valid record", () => {
  assert.doesNotThrow(() => validateVehiclePrivacyAndEpistemic([makeVehicle()]));
});

test("validateVehiclePrivacyAndEpistemic: rejects unredacted plates", () => {
  assert.throws(() => validateVehiclePrivacyAndEpistemic([makeVehicle({ piiPlateRedacted: false })]), /piiPlateRedacted/);
});

test("validateVehiclePrivacyAndEpistemic: rejects containsPrivatePlatePii", () => {
  assert.throws(() => validateVehiclePrivacyAndEpistemic([makeVehicle({ containsPrivatePlatePii: true })]), /containsPrivatePlatePii/);
});

test("validateVehiclePrivacyAndEpistemic: rejects hypothesis claiming observed", () => {
  assert.throws(() => validateVehiclePrivacyAndEpistemic([
    makeVehicle({ vehicleClass: "detected-hypothesis", epistemicStatus: "observed" })
  ]), /detected-hypothesis/);
});

// ── evaluateCompoundUrbanWhatIf ─────────────────────────────────────────────

test("evaluateCompoundUrbanWhatIf: compound storm + event + roadwork + recall", () => {
  const input: CompoundUrbanWhatIfInput = {
    scenarioId: "tokyo-storm-2026",
    precipitationMmH: 30,
    windSpeedMs: 15,
    eventAttendance: 5000,
    roadworkLaneReductionPct: 25,
    heavyVehicleGvwTons: 40,
    roadWeightLimitTons: 30,
    activeRecallCount: 2,
    basePedestrianDensityPerSqM: 2.0,
    baseTrafficSpeedKmH: 60,
  };
  const result = evaluateCompoundUrbanWhatIf(input);
  assert.equal(result.proposalOnly, true);
  assert.equal(result.grantsAuthority, false);
  assert.ok(result.triggeredStatutes.length >= 4, "should trigger multiple statutes");
  assert.ok(result.triggeredStatutes.includes("労働安全衛生規則・クレーン等安全規則（強風時作業中止）"));
  assert.ok(result.triggeredStatutes.includes("道路交通法 第77条（道路使用許可）"));
  assert.ok(result.triggeredStatutes.includes("道路法 第32条（道路占用許可）"));
  assert.ok(result.triggeredStatutes.includes("車両制限令・道路法 第47条（車両総重量制限）"));
  assert.ok(result.triggeredStatutes.includes("道路運送車両法 第63条の2（リコール届出・改善措置）"));
  assert.equal(result.vehicleWeightLimitExceeded, true);
  assert.equal(result.recallAuditFlag, true);
  assert.equal(result.craneWindHaltRecommended, true);
  assert.ok(result.compositeStressScore > 0 && result.compositeStressScore <= 100);
});

test("evaluateCompoundUrbanWhatIf: clean scenario has no statutes", () => {
  const input: CompoundUrbanWhatIfInput = {
    scenarioId: "calm-day",
    precipitationMmH: 0,
    windSpeedMs: 0,
    eventAttendance: 0,
    roadworkLaneReductionPct: 0,
    heavyVehicleGvwTons: 0,
    roadWeightLimitTons: 30,
    activeRecallCount: 0,
    basePedestrianDensityPerSqM: 1.0,
    baseTrafficSpeedKmH: 60,
  };
  const result = evaluateCompoundUrbanWhatIf(input);
  assert.equal(result.proposalOnly, true);
  assert.equal(result.triggeredStatutes.length, 0);
  assert.equal(result.compositeStressScore, 0);
});
