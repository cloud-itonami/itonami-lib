import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILDING_LIFECYCLE_DOMAINS,
  JP_BUILDING_LAW_IDS,
  isValidNtaCorporateNumber13,
  validatePhotoBimElement,
  validateOwnerPiiAndCorporate,
  validateContractVisibilityBoundary,
  planSingleBuildingLazyBimLoad,
  evaluateBuildingCompoundWhatIf,
  type PhotoReconstructedBimElement,
  type BuildingOwnershipValuation,
  type BuildingContractRecord,
  type BuildingEquipmentAsset,
  type BuildingInsuranceRecord,
} from "../src/digital-twin-views/building-bim-lifecycle.ts";
import * as barrel from "../src/digital-twin-views/index.ts";

const VALID_SHA256 = "a".repeat(64);

const baseBim: PhotoReconstructedBimElement = {
  elementId: "el-1",
  buildingId: "bld-100",
  ifcClass: "IfcCurtainWall",
  visibilityTier: "observed-public",
  epistemicStatus: "observed",
  observedPromotionForbidden: false,
  confidence: 0.92,
  falsifiers: [],
  sourcePhotoLicenseVerified: true,
  commercialOk: true,
};

const baseEquipment: BuildingEquipmentAsset = {
  assetId: "eq-1",
  buildingId: "bld-100",
  category: "elevator",
  unspscCode: "24101600",
  usefulLifeYears: 20,
  inspectionOverdue: false,
};

const basePolicy: BuildingInsuranceRecord = {
  policyId: "pol-1",
  buildingId: "bld-100",
  kind: "fire-all-risk",
  visibilityTier: "observed-public",
  excludesUninspectedEquipment: true,
  coversFlood: false,
  coversBusinessInterruption: false,
};

// ── validatePhotoBimElement ──────────────────────────────────────────────────

test("photo BIM: observed element passes with verified license and commercialOk", () => {
  const res = validatePhotoBimElement(baseBim);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
});

test("photo BIM: hypothesis passes with falsifiers, guard flag, and sha256", () => {
  const res = validatePhotoBimElement({
    ...baseBim,
    visibilityTier: "hypothesis-public",
    epistemicStatus: "hypothesis",
    observedPromotionForbidden: true,
    falsifiers: ["field LiDAR scan diverges by > 0.3m"],
    promptSha256: VALID_SHA256,
  });
  assert.equal(res.ok, true);
});

test("photo BIM: hypothesis fails closed when falsifiers are missing", () => {
  const res = validatePhotoBimElement({
    ...baseBim,
    visibilityTier: "hypothesis-public",
    epistemicStatus: "hypothesis",
    observedPromotionForbidden: true,
    falsifiers: ["   "],
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("falsifier")));
});

test("photo BIM: hypothesis fails closed when observedPromotionForbidden is false", () => {
  const res = validatePhotoBimElement({
    ...baseBim,
    visibilityTier: "hypothesis-public",
    epistemicStatus: "hypothesis",
    observedPromotionForbidden: false,
    falsifiers: ["on-site measurement"],
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("observedPromotionForbidden")));
});

test("photo BIM: rejects unverified license or non-commercial source photo", () => {
  const noLic = validatePhotoBimElement({ ...baseBim, sourcePhotoLicenseVerified: false });
  assert.equal(noLic.ok, false);
  const noComm = validatePhotoBimElement({ ...baseBim, commercialOk: false });
  assert.equal(noComm.ok, false);
});

test("photo BIM: rejects observed-public with hypothesis and malformed promptSha256", () => {
  const res = validatePhotoBimElement({
    ...baseBim,
    visibilityTier: "observed-public",
    epistemicStatus: "hypothesis",
    observedPromotionForbidden: true,
    falsifiers: ["blueprint check"],
    promptSha256: "not-a-sha",
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("observed-public")));
  assert.ok(res.errors.some((e) => e.includes("promptSha256")));
});

// ── validateOwnerPiiAndCorporate ─────────────────────────────────────────────

test("owner validator: accepts official valid 13-digit NTA corporate numbers", () => {
  assert.equal(isValidNtaCorporateNumber13("8013401000626"), true);
  assert.equal(isValidNtaCorporateNumber13("1180301018771"), true);
  const owner: BuildingOwnershipValuation = {
    buildingId: "bld-100",
    ownerKind: "corporate-nta",
    corporateNumber13: "8013401000626",
    ownerDisplayLabel: "Example Corp",
    containsNaturalPersonPii: false,
    titleRight: "ownership",
  };
  assert.equal(validateOwnerPiiAndCorporate(owner).ok, true);
});

test("owner validator: rejects invalid NTA check digits and malformed numbers", () => {
  assert.equal(isValidNtaCorporateNumber13("9013401000626"), false);
  assert.equal(isValidNtaCorporateNumber13("0180301018771"), false);
  assert.equal(isValidNtaCorporateNumber13("12345"), false);
  const bad = validateOwnerPiiAndCorporate({
    buildingId: "bld-100",
    ownerKind: "corporate-nta",
    corporateNumber13: "9013401000626",
    ownerDisplayLabel: "Bad Corp",
    containsNaturalPersonPii: false,
    titleRight: "ownership",
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes("check-digit")));
});

test("owner validator: rejects natural-person PII, email/phone labels, and corporateNumber on redacted person", () => {
  const pii = validateOwnerPiiAndCorporate({
    buildingId: "bld-100",
    ownerKind: "natural-person-redacted",
    ownerDisplayLabel: "Redacted Individual",
    containsNaturalPersonPii: true,
    titleRight: "ownership",
  });
  assert.equal(pii.ok, false);

  const leak = validateOwnerPiiAndCorporate({
    buildingId: "bld-100",
    ownerKind: "natural-person-redacted",
    corporateNumber13: "8013401000626",
    ownerDisplayLabel: "contact user@example.invalid 03-1234-5678",
    containsNaturalPersonPii: false,
    titleRight: "ownership",
  });
  assert.equal(leak.ok, false);
  assert.ok(leak.errors.some((e) => e.includes("corporateNumber13")));
  assert.ok(leak.errors.some((e) => e.includes("email or phone")));

  const okRedacted = validateOwnerPiiAndCorporate({
    buildingId: "bld-100",
    ownerKind: "natural-person-redacted",
    ownerDisplayLabel: "Private Owner (Redacted)",
    containsNaturalPersonPii: false,
    titleRight: "ownership",
  });
  assert.equal(okRedacted.ok, true);
});

// ── validateContractVisibilityBoundary ───────────────────────────────────────

test("contract boundary: public summary passes on observed-public tier", () => {
  const rec: BuildingContractRecord = {
    contractId: "ct-1",
    buildingId: "bld-100",
    form: "fixed-term-lease",
    visibilityTier: "observed-public",
    publicSummaryOnly: true,
    containsRawContractText: false,
  };
  assert.equal(validateContractVisibilityBoundary(rec).ok, true);
});

test("contract boundary: rejects raw text or non-summary on public tiers", () => {
  const raw = validateContractVisibilityBoundary({
    contractId: "ct-2",
    buildingId: "bld-100",
    form: "ordinary-lease",
    visibilityTier: "observed-public",
    publicSummaryOnly: true,
    containsRawContractText: true,
  });
  assert.equal(raw.ok, false);

  const notSummary = validateContractVisibilityBoundary({
    contractId: "ct-3",
    buildingId: "bld-100",
    form: "ordinary-lease",
    visibilityTier: "hypothesis-public",
    publicSummaryOnly: false,
    containsRawContractText: false,
  });
  assert.equal(notSummary.ok, false);
});

test("contract boundary: private-e2ee requires dekKeyRef and privatePackCid and blocks public raw text", () => {
  const valid = validateContractVisibilityBoundary({
    contractId: "ct-4",
    buildingId: "bld-100",
    form: "fm-full-maintenance",
    visibilityTier: "private-e2ee",
    publicSummaryOnly: false,
    dekKeyRef: "kagitaba:dek/bld-100/ct-4",
    privatePackCid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    containsRawContractText: true,
  });
  assert.equal(valid.ok, true);

  const missingRefs = validateContractVisibilityBoundary({
    contractId: "ct-5",
    buildingId: "bld-100",
    form: "fm-full-maintenance",
    visibilityTier: "private-e2ee",
    publicSummaryOnly: true,
    containsRawContractText: true,
  });
  assert.equal(missingRefs.ok, false);
  assert.ok(missingRefs.errors.some((e) => e.includes("dekKeyRef")));
  assert.ok(missingRefs.errors.some((e) => e.includes("privatePackCid")));
  assert.ok(missingRefs.errors.some((e) => e.includes("public summary")));
});

// ── planSingleBuildingLazyBimLoad ────────────────────────────────────────────

test("lazy BIM LOD: L4 through L-2 always fetch 0 bytes even when building selected", () => {
  const bands = ["L4", "L3.5", "L3", "L2.5", "L2", "L1", "L0.5", "L0", "L-0.5", "L-1", "L-1.5", "L-2"];
  for (const band of bands) {
    const plan = planSingleBuildingLazyBimLoad(band, "bld-100");
    assert.equal(plan.shouldFetchBimBlock, false, `band ${band} must skip BIM block`);
    assert.equal(plan.shouldFetchLifecycleGraph, false, `band ${band} must skip graph`);
    assert.equal(plan.estimatedBytesToFetch, 0, `band ${band} must be 0 bytes`);
  }
});

test("lazy BIM LOD: L-3 requires selection; L-2.5/L-3 fetch BIM only; L-4 fetches graph", () => {
  const none = planSingleBuildingLazyBimLoad("L-3", null);
  assert.equal(none.shouldFetchBimBlock, false);
  assert.equal(none.estimatedBytesToFetch, 0);

  const l25 = planSingleBuildingLazyBimLoad("L-2.5", "bld-100", 120_000);
  assert.equal(l25.shouldFetchBimBlock, true);
  assert.equal(l25.shouldFetchLifecycleGraph, false);
  assert.equal(l25.estimatedBytesToFetch, 120_000);

  const l3 = planSingleBuildingLazyBimLoad("L-3", "bld-100", 120_000);
  assert.equal(l3.shouldFetchBimBlock, true);
  assert.equal(l3.shouldFetchLifecycleGraph, false);
  assert.equal(l3.estimatedBytesToFetch, 120_000);

  const l4 = planSingleBuildingLazyBimLoad("L-4", "bld-100", 120_000);
  assert.equal(l4.shouldFetchBimBlock, true);
  assert.equal(l4.shouldFetchLifecycleGraph, true);
  assert.ok(l4.estimatedBytesToFetch > 120_000);
});

// ── evaluateBuildingCompoundWhatIf ───────────────────────────────────────────

test("what-if flood-substation-bi flags statutes, coverage gaps, force-majeure lease, and critical risk", () => {
  const res = evaluateBuildingCompoundWhatIf({
    scenario: "flood-substation-bi",
    buildingId: "bld-100",
    floodDepthMeters: 0.8,
    backupGenHours: 12,
    affectedEquipment: [{ ...baseEquipment, assetId: "eq-sub", category: "cubicle-power" }],
    insurancePolicies: [basePolicy],
    contracts: [
      {
        contractId: "ct-lease",
        buildingId: "bld-100",
        form: "fixed-term-lease",
        visibilityTier: "observed-public",
        publicSummaryOnly: true,
        forceMajeureRentRelief: true,
        containsRawContractText: false,
      },
    ],
  });
  assert.equal(res.proposalOnly, true);
  assert.equal(res.grantsAuthority, false);
  assert.equal(res.riskLevel, "critical");
  assert.ok(res.triggeredStatuteLawIds.includes(JP_BUILDING_LAW_IDS.buildingStandardsAct));
  assert.ok(res.triggeredStatuteLawIds.includes(JP_BUILDING_LAW_IDS.electricityBusinessAct));
  assert.ok(res.insuranceExclusionWarnings.length >= 2);
  assert.deepEqual(res.impactedContractIds, ["ct-lease"]);
});

test("what-if elevator-recall-overdue-inspection and zeb-retrofit-valuation remain proposalOnly", () => {
  const recall = evaluateBuildingCompoundWhatIf({
    scenario: "elevator-recall-overdue-inspection",
    buildingId: "bld-100",
    affectedEquipment: [
      { ...baseEquipment, activeRecallNoticeId: "RCL-2027-01", inspectionOverdue: true },
    ],
    insurancePolicies: [basePolicy],
    contracts: [
      {
        contractId: "ct-fm",
        buildingId: "bld-100",
        form: "fm-full-maintenance",
        visibilityTier: "observed-public",
        publicSummaryOnly: true,
        maintenanceSlaHours: 4,
        containsRawContractText: false,
      },
    ],
  });
  assert.equal(recall.proposalOnly, true);
  assert.equal(recall.grantsAuthority, false);
  assert.equal(recall.riskLevel, "critical");
  assert.ok(recall.triggeredStatuteLawIds.includes(JP_BUILDING_LAW_IDS.buildingStandardsAct));
  assert.ok(recall.insuranceExclusionWarnings.some((w) => w.includes("uninspected")));
  assert.deepEqual(recall.impactedContractIds, ["ct-fm"]);

  const zeb = evaluateBuildingCompoundWhatIf({
    scenario: "zeb-retrofit-valuation",
    buildingId: "bld-100",
    affectedEquipment: [],
    insurancePolicies: [basePolicy],
    contracts: [],
    capexYen: 10_000_000,
    expectedNoiDeltaPercent: 1.5,
  });
  assert.equal(zeb.proposalOnly, true);
  assert.equal(zeb.grantsAuthority, false);
  assert.equal(zeb.riskLevel, "elevated");
  assert.ok(zeb.triggeredStatuteLawIds.includes(JP_BUILDING_LAW_IDS.airPollutionControlAct));
  assert.ok(zeb.triggeredStatuteLawIds.includes(JP_BUILDING_LAW_IDS.constructionBusinessAct));
  assert.ok(zeb.insuranceExclusionWarnings.some((w) => w.includes("car-ear-construction")));
});

test("barrel export exposes all 9 domains and Phase 6 functions", () => {
  assert.equal(BUILDING_LIFECYCLE_DOMAINS.length, 9);
  assert.equal(barrel.BUILDING_LIFECYCLE_DOMAINS.length, 9);
  assert.equal(typeof barrel.validatePhotoBimElement, "function");
  assert.equal(typeof barrel.validateOwnerPiiAndCorporate, "function");
  assert.equal(typeof barrel.validateContractVisibilityBoundary, "function");
  assert.equal(typeof barrel.planSingleBuildingLazyBimLoad, "function");
  assert.equal(typeof barrel.evaluateBuildingCompoundWhatIf, "function");
});
