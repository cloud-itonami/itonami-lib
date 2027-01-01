import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GLOBAL_FLAGSHIP_REGIONS,
  GLOBAL_195_FALLBACK_REGION,
  GLOBAL_LAW_CROSSWALK,
  isValidGleifLei20,
  validateGlobalCorporateId,
  resolveGlobalRegionAtPoint,
  planGlobalSpatialLazyLoad,
  evaluateGlobalBuildingWhatIf,
  type GlobalJurisdictionCode,
} from "../src/digital-twin-views/global-building-twin.ts";
import * as barrel from "../src/digital-twin-views/index.ts";

// ── ISO 17442 GLEIF LEI MOD-97-10 Validation ─────────────────────────────────

test("GLEIF LEI: accepts official valid 20-char ISO 17442 LEIs", () => {
  assert.equal(isValidGleifLei20("5493006MHB84DD0ZWV18"), true);
  assert.equal(isValidGleifLei20("213800WAVVOPS85N2205"), true);
  const res = validateGlobalCorporateId({
    registry: "gleif-lei-20",
    value: "5493006MHB84DD0ZWV18",
    legalName: "Example Global Holdings PLC",
    jurisdiction: "GLOBAL",
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
});

test("GLEIF LEI: rejects corrupted check digits, malformed length, lowercase, and out-of-range check digits", () => {
  assert.equal(isValidGleifLei20("5493006MHB84DD0ZWV19"), false);
  assert.equal(isValidGleifLei20("213800WAVVOPS85N2206"), false);
  assert.equal(isValidGleifLei20("5493006mhb84dd0zwv18"), false);
  assert.equal(isValidGleifLei20("5493006MHB84DD0ZWV1"), false);
  assert.equal(isValidGleifLei20("00000000000000000001"), false);
  const res = validateGlobalCorporateId({
    registry: "gleif-lei-20",
    value: "5493006MHB84DD0ZWV99",
    legalName: "Invalid LEI Corp",
    jurisdiction: "US",
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("ISO 17442")));
});

// ── National Corporate Registry Check-Digit Validators ───────────────────────

test("corporate ID: FR INSEE SIREN 9-digit Luhn pass and reject", () => {
  const valid1 = validateGlobalCorporateId({
    registry: "fr-insee-siren",
    value: "542051180",
    legalName: "Example Tour La Defense SA",
    jurisdiction: "FR",
  });
  assert.equal(valid1.ok, true);

  const valid2 = validateGlobalCorporateId({
    registry: "fr-insee-siren",
    value: "552081317",
    legalName: "Example Energy France SA",
    jurisdiction: "FR",
  });
  assert.equal(valid2.ok, true);

  const badCheck = validateGlobalCorporateId({
    registry: "fr-insee-siren",
    value: "542051181",
    legalName: "Bad Luhn SA",
    jurisdiction: "FR",
  });
  assert.equal(badCheck.ok, false);
  assert.ok(badCheck.errors.some((e) => e.includes("Luhn")));

  const allZeros = validateGlobalCorporateId({
    registry: "fr-insee-siren",
    value: "000000000",
    legalName: "Zero SIREN SA",
    jurisdiction: "FR",
  });
  assert.equal(allZeros.ok, false);
});

test("corporate ID: AU ABN 11-digit official MOD-89 pass and reject", () => {
  const valid1 = validateGlobalCorporateId({
    registry: "au-abn-11",
    value: "51824753556",
    legalName: "Australian Taxation Office Example Pty Ltd",
    jurisdiction: "AU",
  });
  assert.equal(valid1.ok, true);

  const valid2 = validateGlobalCorporateId({
    registry: "au-abn-11",
    value: "53004085616",
    legalName: "Sydney CBD Trust Pty Ltd",
    jurisdiction: "AU",
  });
  assert.equal(valid2.ok, true);

  const badMod89 = validateGlobalCorporateId({
    registry: "au-abn-11",
    value: "51824753557",
    legalName: "Bad ABN Pty Ltd",
    jurisdiction: "AU",
  });
  assert.equal(badMod89.ok, false);
  assert.ok(badMod89.errors.some((e) => e.includes("MOD-89")));

  const leadingZero = validateGlobalCorporateId({
    registry: "au-abn-11",
    value: "01824753556",
    legalName: "Leading Zero ABN",
    jurisdiction: "AU",
  });
  assert.equal(leadingZero.ok, false);
});

test("corporate ID: JP NTA 13-digit check-digit pass and reject", () => {
  const valid = validateGlobalCorporateId({
    registry: "jp-nta-13",
    value: "8013401000626",
    legalName: "Marunouchi Real Estate K.K.",
    jurisdiction: "JP",
  });
  assert.equal(valid.ok, true);

  const invalid = validateGlobalCorporateId({
    registry: "jp-nta-13",
    value: "9013401000626",
    legalName: "Invalid NTA K.K.",
    jurisdiction: "JP",
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((e) => e.includes("NTA")));
});

test("corporate ID: US SEC CIK, UK Companies House, and SG ACRA UEN pass and reject", () => {
  assert.equal(
    validateGlobalCorporateId({
      registry: "us-sec-cik",
      value: "0000320193",
      legalName: "Example US REIT Inc.",
      jurisdiction: "US",
    }).ok,
    true,
  );
  assert.equal(
    validateGlobalCorporateId({
      registry: "us-sec-cik",
      value: "0000000000",
      legalName: "Zero CIK Inc.",
      jurisdiction: "US",
    }).ok,
    false,
  );
  assert.equal(
    validateGlobalCorporateId({
      registry: "us-sec-cik",
      value: "12345678901",
      legalName: "Too Long CIK Inc.",
      jurisdiction: "US",
    }).ok,
    false,
  );

  assert.equal(
    validateGlobalCorporateId({
      registry: "gb-companies-house",
      value: "00102498",
      legalName: "City Property Ltd",
      jurisdiction: "GB",
    }).ok,
    true,
  );
  assert.equal(
    validateGlobalCorporateId({
      registry: "gb-companies-house",
      value: "SC123456",
      legalName: "Scottish Estates Ltd",
      jurisdiction: "GB",
    }).ok,
    true,
  );
  assert.equal(
    validateGlobalCorporateId({
      registry: "gb-companies-house",
      value: "sc123456",
      legalName: "Lowercase UK Ltd",
      jurisdiction: "GB",
    }).ok,
    false,
  );

  assert.equal(
    validateGlobalCorporateId({
      registry: "sg-acra-uen",
      value: "200812345K",
      legalName: "Marina Bay Holdings Pte Ltd",
      jurisdiction: "SG",
    }).ok,
    true,
  );
  assert.equal(
    validateGlobalCorporateId({
      registry: "sg-acra-uen",
      value: "53123456X",
      legalName: "Marina Ops LLP",
      jurisdiction: "SG",
    }).ok,
    true,
  );
  assert.equal(
    validateGlobalCorporateId({
      registry: "sg-acra-uen",
      value: "2008-1234",
      legalName: "Bad Punctuation UEN",
      jurisdiction: "SG",
    }).ok,
    false,
  );
});

test("corporate ID: fails closed when legalName is empty", () => {
  const res = validateGlobalCorporateId({
    registry: "gleif-lei-20",
    value: "5493006MHB84DD0ZWV18",
    legalName: "   ",
    jurisdiction: "GLOBAL",
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("legalName")));
});

// ── Global Spatial Router (6 Flagship Cities + 195-Country Fallback) ─────────

test("spatial router: resolves all 6 flagship world cities accurately", () => {
  assert.equal(GLOBAL_FLAGSHIP_REGIONS.length, 6);
  const probes: ReadonlyArray<{ lat: number; lon: number; expectedId: string; expectedJur: GlobalJurisdictionCode }> = [
    { lat: 35.6812, lon: 139.7671, expectedId: "jp-tokyo-marunouchi", expectedJur: "JP" },
    { lat: 40.7549, lon: -73.984, expectedId: "us-nyc-midtown", expectedJur: "US" },
    { lat: 51.5145, lon: -0.0886, expectedId: "gb-london-city", expectedJur: "GB" },
    { lat: 48.8917, lon: 2.2417, expectedId: "fr-paris-ladefense", expectedJur: "FR" },
    { lat: 1.2804, lon: 103.8545, expectedId: "sg-singapore-marina", expectedJur: "SG" },
    { lat: -33.8688, lon: 151.2093, expectedId: "au-sydney-cbd", expectedJur: "AU" },
  ];
  for (const probe of probes) {
    const resolved = resolveGlobalRegionAtPoint(probe.lat, probe.lon);
    assert.ok(resolved !== null, `expected flagship region for ${probe.expectedId}`);
    assert.equal(resolved.regionId, probe.expectedId);
    assert.equal(resolved.jurisdiction, probe.expectedJur);
  }
});

test("spatial router: returns null for out-of-bbox cities (Cairo, Sao Paulo) and invalid coordinates", () => {
  assert.equal(resolveGlobalRegionAtPoint(30.0444, 31.2357), null); // Cairo
  assert.equal(resolveGlobalRegionAtPoint(-23.5505, -46.6333), null); // Sao Paulo
  assert.equal(resolveGlobalRegionAtPoint(Number.NaN, 0), null);
  assert.equal(resolveGlobalRegionAtPoint(95, 10), null);
  assert.equal(resolveGlobalRegionAtPoint(10, 185), null);
});

// ── Strict Lazy LOD Route Planning ───────────────────────────────────────────

test("lazy LOD: L4 through L0 always fetch 0 bytes and skip all 6 flagship regions", () => {
  const coarseBands = ["L4", "L3.5", "L3", "L2.5", "L2", "L1", "L0.5", "L0"];
  for (const scaleBand of coarseBands) {
    const plan = planGlobalSpatialLazyLoad({
      scaleBand,
      lat: 40.7549,
      lon: -73.984,
      selectedBuildingId: "nyc-bldg-001",
    });
    assert.equal(plan.resolvedRegionId, null, `${scaleBand} must not resolve region`);
    assert.equal(plan.jurisdiction, null, `${scaleBand} must not resolve jurisdiction`);
    assert.equal(plan.shouldFetchRegionManifest, false);
    assert.equal(plan.shouldFetchBuildingsIndex, false);
    assert.equal(plan.shouldFetchSingleBuildingBim, false);
    assert.equal(plan.inactiveRegionsSkippedCount, 6);
    assert.equal(plan.estimatedBytesToFetch, 0);
  }
});

test("lazy LOD: L-0.5..L-1.5 fetch only 1 region manifest (5 skipped for flagship, 6 for global fallback)", () => {
  const nyc = planGlobalSpatialLazyLoad({
    scaleBand: "L-1",
    lat: 40.7549,
    lon: -73.984,
  });
  assert.equal(nyc.resolvedRegionId, "us-nyc-midtown");
  assert.equal(nyc.jurisdiction, "US");
  assert.equal(nyc.shouldFetchRegionManifest, true);
  assert.equal(nyc.shouldFetchBuildingsIndex, false);
  assert.equal(nyc.shouldFetchSingleBuildingBim, false);
  assert.equal(nyc.inactiveRegionsSkippedCount, 5);
  assert.ok(nyc.estimatedBytesToFetch > 0);

  const cairo = planGlobalSpatialLazyLoad({
    scaleBand: "L-0.5",
    lat: 30.0444,
    lon: 31.2357,
  });
  assert.equal(cairo.resolvedRegionId, "global-195-fallback");
  assert.equal(cairo.jurisdiction, "GLOBAL");
  assert.equal(cairo.shouldFetchRegionManifest, true);
  assert.equal(cairo.shouldFetchBuildingsIndex, false);
  assert.equal(cairo.shouldFetchSingleBuildingBim, false);
  assert.equal(cairo.inactiveRegionsSkippedCount, 6);
});

test("lazy LOD: L-2 fetches buildings index only without BIM pack", () => {
  const plan = planGlobalSpatialLazyLoad({
    scaleBand: "L-2",
    lat: 51.5145,
    lon: -0.0886,
    selectedBuildingId: "ldn-tower-01",
    regionIndexBytes: 42_000,
    buildingBimBytes: 300_000,
  });
  assert.equal(plan.resolvedRegionId, "gb-london-city");
  assert.equal(plan.jurisdiction, "GB");
  assert.equal(plan.shouldFetchRegionManifest, true);
  assert.equal(plan.shouldFetchBuildingsIndex, true);
  assert.equal(plan.shouldFetchSingleBuildingBim, false);
  assert.equal(plan.inactiveRegionsSkippedCount, 5);
  assert.equal(plan.estimatedBytesToFetch, 42_000);
});

test("lazy LOD: L-3 without selection fetches no BIM; L-3 with selection fetches exactly 1 building BIM pack", () => {
  const noSel = planGlobalSpatialLazyLoad({
    scaleBand: "L-3",
    lat: 35.6812,
    lon: 139.7671,
    selectedBuildingId: "   ",
    regionIndexBytes: 50_000,
    buildingBimBytes: 180_000,
  });
  assert.equal(noSel.resolvedRegionId, "jp-tokyo-marunouchi");
  assert.equal(noSel.shouldFetchBuildingsIndex, true);
  assert.equal(noSel.shouldFetchSingleBuildingBim, false);
  assert.equal(noSel.selectedBuildingId, null);
  assert.equal(noSel.estimatedBytesToFetch, 50_000);

  const withSel = planGlobalSpatialLazyLoad({
    scaleBand: "L-3",
    lat: 35.6812,
    lon: 139.7671,
    selectedBuildingId: "jp-marunouchi-01",
    regionIndexBytes: 50_000,
    buildingBimBytes: 180_000,
  });
  assert.equal(withSel.resolvedRegionId, "jp-tokyo-marunouchi");
  assert.equal(withSel.shouldFetchBuildingsIndex, true);
  assert.equal(withSel.shouldFetchSingleBuildingBim, true);
  assert.equal(withSel.selectedBuildingId, "jp-marunouchi-01");
  assert.equal(withSel.inactiveRegionsSkippedCount, 5);
  assert.equal(withSel.estimatedBytesToFetch, 230_000);
});

test("lazy LOD: fails closed on unrecognized scale band or invalid coordinates", () => {
  const badBand = planGlobalSpatialLazyLoad({
    scaleBand: "L-99",
    lat: 35.6812,
    lon: 139.7671,
    selectedBuildingId: "jp-marunouchi-01",
  });
  assert.equal(badBand.resolvedRegionId, null);
  assert.equal(badBand.shouldFetchRegionManifest, false);
  assert.equal(badBand.shouldFetchBuildingsIndex, false);
  assert.equal(badBand.shouldFetchSingleBuildingBim, false);
  assert.equal(badBand.estimatedBytesToFetch, 0);
  assert.equal(badBand.inactiveRegionsSkippedCount, 6);

  const badCoord = planGlobalSpatialLazyLoad({
    scaleBand: "L-3",
    lat: Number.NaN,
    lon: 139.7671,
    selectedBuildingId: "jp-marunouchi-01",
  });
  assert.equal(badCoord.resolvedRegionId, null);
  assert.equal(badCoord.estimatedBytesToFetch, 0);
  assert.equal(badCoord.inactiveRegionsSkippedCount, 6);
});

// ── Multi-Jurisdiction Proposal-Only What-If Evaluator ───────────────────────

test("what-if US: NYC LL97 carbon mandate and FEMA coastal storm surge return proposalOnly", () => {
  const carbon = evaluateGlobalBuildingWhatIf({
    scenario: "carbon-mandate-ll97-epbd",
    regionId: "us-nyc-midtown",
    jurisdiction: "US",
    buildingId: "nyc-midtown-01",
    annualCo2KgPerSqm: 110,
    coversBusinessInterruption: false,
  });
  assert.equal(carbon.proposalOnly, true);
  assert.equal(carbon.grantsAuthority, false);
  assert.equal(carbon.riskLevel, "critical");
  assert.ok(carbon.triggeredCodeRefs.some((r) => r.includes("LL97")));
  assert.ok(carbon.insuranceWarnings.some((w) => w.includes("FEMA")));

  const surge = evaluateGlobalBuildingWhatIf({
    scenario: "hurricane-coastal-surge-bi",
    regionId: "us-nyc-midtown",
    jurisdiction: "US",
    buildingId: "nyc-midtown-01",
    stormSurgeMeters: 1.8,
    coversFloodOrSurge: false,
    coversBusinessInterruption: false,
  });
  assert.equal(surge.proposalOnly, true);
  assert.equal(surge.grantsAuthority, false);
  assert.equal(surge.riskLevel, "critical");
  assert.ok(surge.triggeredCodeRefs.some((r) => r.includes("FEMA")));
  assert.ok(surge.insuranceWarnings.length >= 2);
});

test("what-if GB: UK BSA cited on building safety and overdue inspection", () => {
  const res = evaluateGlobalBuildingWhatIf({
    scenario: "hurricane-coastal-surge-bi",
    regionId: "gb-london-city",
    jurisdiction: "GB",
    buildingId: "ldn-city-01",
    stormSurgeMeters: 0.7,
    coversFloodOrSurge: false,
    coversBusinessInterruption: true,
    inspectionOverdue: true,
  });
  assert.equal(res.proposalOnly, true);
  assert.equal(res.grantsAuthority, false);
  assert.equal(res.riskLevel, "critical");
  assert.ok(res.triggeredCodeRefs.some((r) => r.includes("UK BSA")));
  assert.ok(res.insuranceWarnings.some((w) => w.includes("overdue")));
});

test("what-if FR: EU EPBD cited on carbon mandate exceedance in La Defense", () => {
  const res = evaluateGlobalBuildingWhatIf({
    scenario: "carbon-mandate-ll97-epbd",
    regionId: "fr-paris-ladefense",
    jurisdiction: "FR",
    buildingId: "par-ld-01",
    annualCo2KgPerSqm: 78,
  });
  assert.equal(res.proposalOnly, true);
  assert.equal(res.grantsAuthority, false);
  assert.equal(res.riskLevel, "critical");
  assert.ok(res.triggeredCodeRefs.some((r) => r.includes("EU EPBD")));
});

test("what-if SG and AU: BCA (Singapore) and NCC (Australia) cited accurately", () => {
  const sg = evaluateGlobalBuildingWhatIf({
    scenario: "carbon-mandate-ll97-epbd",
    regionId: "sg-singapore-marina",
    jurisdiction: "SG",
    buildingId: "sg-mbfc-01",
    annualCo2KgPerSqm: 55,
  });
  assert.equal(sg.proposalOnly, true);
  assert.equal(sg.grantsAuthority, false);
  assert.equal(sg.riskLevel, "elevated");
  assert.ok(sg.triggeredCodeRefs.some((r) => r.includes("BCA")));

  const au = evaluateGlobalBuildingWhatIf({
    scenario: "hurricane-coastal-surge-bi",
    regionId: "au-sydney-cbd",
    jurisdiction: "AU",
    buildingId: "au-syd-01",
    stormSurgeMeters: 0.9,
    coversFloodOrSurge: true,
    coversBusinessInterruption: true,
  });
  assert.equal(au.proposalOnly, true);
  assert.equal(au.grantsAuthority, false);
  assert.equal(au.riskLevel, "elevated");
  assert.ok(au.triggeredCodeRefs.some((r) => r.includes("NCC")));
});

test("what-if JP and GLOBAL: e-Gov law IDs cited for JP seismic PML and ISO baseline for GLOBAL", () => {
  const jp = evaluateGlobalBuildingWhatIf({
    scenario: "seismic-pml-multi-region",
    regionId: "jp-tokyo-marunouchi",
    jurisdiction: "JP",
    buildingId: "jp-marunouchi-01",
    pmlPercent: 22,
    sumInsuredLocal: 10_000_000_000,
    coversBusinessInterruption: false,
  });
  assert.equal(jp.proposalOnly, true);
  assert.equal(jp.grantsAuthority, false);
  assert.equal(jp.riskLevel, "critical");
  assert.ok(jp.triggeredCodeRefs.some((r) => r.includes("e-Gov")));
  assert.ok(jp.summaryNotes.some((n) => n.includes("2200000000")));

  const globalFallback = evaluateGlobalBuildingWhatIf({
    scenario: "seismic-pml-multi-region",
    regionId: "global-195-fallback",
    jurisdiction: "GLOBAL",
    buildingId: "cairo-tower-01",
    pmlPercent: 8,
  });
  assert.equal(globalFallback.proposalOnly, true);
  assert.equal(globalFallback.grantsAuthority, false);
  assert.equal(globalFallback.riskLevel, "low");
  assert.ok(globalFallback.triggeredCodeRefs.some((r) => r.includes("ISO 2394")));
});

test("law crosswalk covers all 7 jurisdictions with ISO standard bridge and barrel re-exports Phase 7", () => {
  const expected: GlobalJurisdictionCode[] = ["JP", "US", "GB", "FR", "SG", "AU", "GLOBAL"];
  for (const code of expected) {
    const entry = GLOBAL_LAW_CROSSWALK[code];
    assert.equal(entry.jurisdiction, code);
    assert.equal(entry.isoStandardBridge, "ISO-19650 / IFC-4.3 / Brick / UNSPSC-v26");
  }
  assert.equal(GLOBAL_195_FALLBACK_REGION.regionId, "global-195-fallback");
  assert.equal(barrel.GLOBAL_FLAGSHIP_REGIONS.length, 6);
  assert.equal(typeof barrel.isValidGleifLei20, "function");
  assert.equal(typeof barrel.validateGlobalCorporateId, "function");
  assert.equal(typeof barrel.resolveGlobalRegionAtPoint, "function");
  assert.equal(typeof barrel.planGlobalSpatialLazyLoad, "function");
  assert.equal(typeof barrel.evaluateGlobalBuildingWhatIf, "function");
});
