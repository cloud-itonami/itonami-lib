import assert from "node:assert/strict";
import test from "node:test";
import {
  COSMIC_REFERENCE_FRAMES,
  selectCatalogsForActiveScale,
  summarizeTemporalLayerAtTime,
  validateCosmicCatalogManifest,
  type CosmicCatalogManifestValidationResult,
  type CosmicCatalogSelection,
  type CosmicScaleId,
  type TemporalLayerSummary,
  type TemporalProvenanceKind,
  type TemporalRecordInterval,
  type YataverseCosmicCatalogManifestContract,
  type YataverseCosmicCatalogPin,
} from "@itonami/series-app/digital-twin-views";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);
const SHA_D = "d".repeat(64);
const SHA_E = "e".repeat(64);
const SHA_F = "f".repeat(64);

const L2_CID = "bafkreil2solarsystemcatalogpin00000000000000000000000000000001";
const L3_CID = "bafkreil3milkywaycatalogpin0000000000000000000000000000000002";
const L4_CID = "bafkreil4cosmoscatalogpin000000000000000000000000000000000003";

const L2_PIN: YataverseCosmicCatalogPin = Object.freeze({
  id: "catalog-l2-solar-ephemeris",
  scaleId: "solar-system",
  cid: L2_CID,
  url: `/ipfs/${L2_CID}`,
  compressedSha256: SHA_A,
  rawSha256: SHA_B,
  compressedBytes: 120_400,
  rawBytes: 480_800,
  featureCount: 1_024,
  license: "CC0-1.0",
  commercialOk: true,
  licenseVerified: true,
  sourceProvenance: "JPL-public-domain-snapshot",
});

const L3_PIN: YataverseCosmicCatalogPin = Object.freeze({
  id: "catalog-l3-milky-way-stars",
  scaleId: "milky-way",
  cid: L3_CID,
  url: `/ipfs/${L3_CID}`,
  compressedSha256: SHA_C,
  rawSha256: SHA_D,
  compressedBytes: 840_000,
  rawBytes: 2_600_000,
  featureCount: 12_500,
  license: "CC-BY-3.0-IGO",
  commercialOk: true,
  licenseVerified: true,
  sourceProvenance: "ESA-Gaia-DR3-subset",
});

const L4_PIN: YataverseCosmicCatalogPin = Object.freeze({
  id: "catalog-l4-cosmos-galaxies",
  scaleId: "cosmos",
  cid: L4_CID,
  url: `/ipfs/${L4_CID}`,
  compressedSha256: SHA_E,
  rawSha256: SHA_F,
  compressedBytes: 1_900_000,
  rawBytes: 6_400_000,
  featureCount: 25_000,
  license: "CC0-1.0",
  commercialOk: true,
  licenseVerified: true,
  sourceProvenance: "SDSS-public-catalog-subset",
});

const VALID_MANIFEST: YataverseCosmicCatalogManifestContract = Object.freeze({
  schemaVersion: "yataverse.cosmic-catalog-manifest.v1",
  externalCatalogHostsAllowed: Object.freeze([] as readonly []),
  pins: Object.freeze([L2_PIN, L3_PIN, L4_PIN] as readonly YataverseCosmicCatalogPin[]),
});

test("validateCosmicCatalogManifest accepts a valid L2/L3/L4 same-origin /ipfs manifest", () => {
  const result: CosmicCatalogManifestValidationResult =
    validateCosmicCatalogManifest(VALID_MANIFEST);
  assert.deepEqual(result, { valid: true, violations: [] });
});

test("validateCosmicCatalogManifest fails closed on policy, URL, integrity, uniqueness, and license violations", () => {
  assert.equal(validateCosmicCatalogManifest(null).valid, false);
  assert.equal(validateCosmicCatalogManifest("invalid").valid, false);

  assert.equal(
    validateCosmicCatalogManifest({
      ...VALID_MANIFEST,
      schemaVersion: "yataverse.cosmic-catalog-manifest.v0",
    }).valid,
    false,
  );

  assert.equal(
    validateCosmicCatalogManifest({
      ...VALID_MANIFEST,
      externalCatalogHostsAllowed: ["https://cdn.example.com"],
    }).valid,
    false,
  );

  assert.equal(
    validateCosmicCatalogManifest({
      ...VALID_MANIFEST,
      externalCatalogHostsAllowed: "none",
    }).valid,
    false,
  );

  assert.equal(
    validateCosmicCatalogManifest({
      ...VALID_MANIFEST,
      pins: [],
    }).valid,
    false,
  );

  const cases: readonly { readonly name: string; readonly pin: Record<string, unknown> }[] = [
    { name: "https URL", pin: { ...L2_PIN, url: `https://cdn.example.com/ipfs/${L2_CID}` } },
    { name: "http URL", pin: { ...L2_PIN, url: `http://cdn.example.com/ipfs/${L2_CID}` } },
    { name: "protocol-relative URL", pin: { ...L2_PIN, url: `//cdn.example.com/ipfs/${L2_CID}` } },
    { name: "mismatched /ipfs/<other>", pin: { ...L2_PIN, url: `/ipfs/${L3_CID}` } },
    { name: "query string URL", pin: { ...L2_PIN, url: `/ipfs/${L2_CID}?v=1` } },
    { name: "traversal URL", pin: { ...L2_PIN, url: `/ipfs/../${L2_CID}` } },
    { name: "empty cid", pin: { ...L2_PIN, cid: "", url: "/ipfs/" } },
    { name: "cid with whitespace", pin: { ...L2_PIN, cid: "bad cid", url: "/ipfs/bad cid" } },
    { name: "cid with slash", pin: { ...L2_PIN, cid: "bad/cid", url: "/ipfs/bad/cid" } },
    { name: "invalid scaleId", pin: { ...L2_PIN, scaleId: "multiverse" } },
    { name: "commercialOk false", pin: { ...L2_PIN, commercialOk: false } },
    { name: "licenseVerified false", pin: { ...L2_PIN, licenseVerified: false } },
    { name: "empty license", pin: { ...L2_PIN, license: "   " } },
    { name: "empty sourceProvenance", pin: { ...L2_PIN, sourceProvenance: "" } },
    { name: "uppercase compressedSha256", pin: { ...L2_PIN, compressedSha256: SHA_A.toUpperCase() } },
    { name: "short rawSha256", pin: { ...L2_PIN, rawSha256: "deadbeef" } },
    { name: "non-hex compressedSha256", pin: { ...L2_PIN, compressedSha256: "g".repeat(64) } },
    { name: "zero featureCount", pin: { ...L2_PIN, featureCount: 0 } },
    { name: "negative compressedBytes", pin: { ...L2_PIN, compressedBytes: -10 } },
    { name: "fractional rawBytes", pin: { ...L2_PIN, rawBytes: 100.5 } },
    { name: "NaN featureCount", pin: { ...L2_PIN, featureCount: Number.NaN } },
  ];

  for (const tc of cases) {
    const result = validateCosmicCatalogManifest({
      ...VALID_MANIFEST,
      pins: [tc.pin],
    });
    assert.equal(result.valid, false, `expected failure for case: ${tc.name}`);
    assert.ok(result.violations.length >= 1, `expected violation message for case: ${tc.name}`);
  }

  const duplicateResult = validateCosmicCatalogManifest({
    ...VALID_MANIFEST,
    pins: [L2_PIN, { ...L3_PIN, id: L2_PIN.id }],
  });
  assert.equal(duplicateResult.valid, false);
  assert.ok(duplicateResult.violations.some((v) => v.includes("duplicates")));
});

test("selectCatalogsForActiveScale returns only the active scale pin, exact skipped IDs, and fails closed", () => {
  const totalFrames = Object.keys(COSMIC_REFERENCE_FRAMES).length;
  assert.equal(totalFrames, 5);

  const expectations: ReadonlyArray<{
    readonly scale: CosmicScaleId;
    readonly activeIds: readonly string[];
    readonly skippedIds: readonly string[];
  }> = [
    { scale: "earth", activeIds: [], skippedIds: [L2_PIN.id, L3_PIN.id, L4_PIN.id] },
    { scale: "earth-moon", activeIds: [], skippedIds: [L2_PIN.id, L3_PIN.id, L4_PIN.id] },
    { scale: "solar-system", activeIds: [L2_PIN.id], skippedIds: [L3_PIN.id, L4_PIN.id] },
    { scale: "milky-way", activeIds: [L3_PIN.id], skippedIds: [L2_PIN.id, L4_PIN.id] },
    { scale: "cosmos", activeIds: [L4_PIN.id], skippedIds: [L2_PIN.id, L3_PIN.id] },
  ];

  for (const exp of expectations) {
    const selection: CosmicCatalogSelection = selectCatalogsForActiveScale(
      VALID_MANIFEST,
      exp.scale,
    );
    assert.equal(selection.activeScaleId, exp.scale);
    assert.deepEqual(
      selection.activePins.map((p) => p.id),
      exp.activeIds,
    );
    assert.deepEqual(selection.skippedCatalogIds, exp.skippedIds);
    assert.equal(selection.skippedScalesCount, 4);
  }

  // Fails closed on invalid manifest
  const invalidManifest = {
    ...VALID_MANIFEST,
    externalCatalogHostsAllowed: ["https://cdn.example.com"],
  } as unknown as YataverseCosmicCatalogManifestContract;
  const fromInvalid = selectCatalogsForActiveScale(invalidManifest, "solar-system");
  assert.deepEqual(fromInvalid.activePins, []);
  assert.deepEqual(fromInvalid.skippedCatalogIds, [L2_PIN.id, L3_PIN.id, L4_PIN.id]);
  assert.equal(fromInvalid.skippedScalesCount, 4);

  // Fails closed on unknown scaleId
  const fromUnknownScale = selectCatalogsForActiveScale(
    VALID_MANIFEST,
    "unknown-scale" as CosmicScaleId,
  );
  assert.deepEqual(fromUnknownScale.activePins, []);
  assert.deepEqual(fromUnknownScale.skippedCatalogIds, [L2_PIN.id, L3_PIN.id, L4_PIN.id]);
  assert.equal(fromUnknownScale.skippedScalesCount, 5);
});

test("summarizeTemporalLayerAtTime filters closed intervals across epochs and separates provenance kinds", () => {
  const EPOCH_NEG_400 = Date.UTC(-400, 0, 1);
  const EPOCH_1687 = Date.UTC(1687, 6, 5);
  const EPOCH_2026 = Date.UTC(2026, 11, 29);
  const EPOCH_2027 = Date.UTC(2027, 0, 1);
  const EPOCH_2030 = Date.UTC(2030, 0, 1);

  const kinds: readonly TemporalProvenanceKind[] = [
    "observed-outcome",
    "forecast-hypothesis",
    "catalog-snapshot",
    "analytical-track",
  ];
  assert.equal(kinds.length, 4);

  const records: readonly TemporalRecordInterval[] = Object.freeze([
    Object.freeze({
      id: "hist-neg400",
      label: "Ancient sky record",
      domain: "astronomy",
      validFromMs: EPOCH_NEG_400,
      validToMs: EPOCH_NEG_400,
      kind: "catalog-snapshot" as const,
    }),
    Object.freeze({
      id: "newton-1687-2026",
      label: "Classical orbital track",
      domain: "mechanics",
      validFromMs: EPOCH_1687,
      validToMs: EPOCH_2026,
      kind: "analytical-track" as const,
    }),
    Object.freeze({
      id: "open-start-2026",
      label: "Baseline catalog snapshot",
      domain: "cosmos",
      validFromMs: null,
      validToMs: EPOCH_2026,
      kind: "catalog-snapshot" as const,
    }),
    Object.freeze({
      id: "obs-2026",
      label: "Observed epoch reading",
      domain: "earth",
      validFromMs: EPOCH_2026,
      validToMs: EPOCH_2026,
      kind: "observed-outcome" as const,
      deltaValue: 1.25,
    }),
    Object.freeze({
      id: "fcst-2027-open",
      label: "Projected trajectory hypothesis",
      domain: "earth",
      validFromMs: EPOCH_2027,
      validToMs: null,
      kind: "forecast-hypothesis" as const,
      deltaValue: 2.5,
    }),
    Object.freeze({
      id: "unbounded-track",
      label: "Continuous reference frame",
      domain: "solar-system",
      validFromMs: null,
      validToMs: null,
      kind: "analytical-track" as const,
    }),
    Object.freeze({
      id: "inverted-bounds",
      label: "Malformed inverted record",
      domain: "earth",
      validFromMs: EPOCH_2030,
      validToMs: EPOCH_2026,
      kind: "observed-outcome" as const,
    }),
  ]);

  const atNeg400: TemporalLayerSummary = summarizeTemporalLayerAtTime(records, EPOCH_NEG_400);
  assert.deepEqual(atNeg400, {
    tPhysMs: EPOCH_NEG_400,
    totalCount: 7,
    activeCount: 3,
    skippedCount: 4,
    observedCount: 0,
    forecastCount: 0,
    snapshotCount: 2,
    analyticalCount: 1,
    activeIds: ["hist-neg400", "open-start-2026", "unbounded-track"],
  });

  const at1687 = summarizeTemporalLayerAtTime(records, EPOCH_1687);
  assert.deepEqual(at1687, {
    tPhysMs: EPOCH_1687,
    totalCount: 7,
    activeCount: 3,
    skippedCount: 4,
    observedCount: 0,
    forecastCount: 0,
    snapshotCount: 1,
    analyticalCount: 2,
    activeIds: ["newton-1687-2026", "open-start-2026", "unbounded-track"],
  });

  const at2026 = summarizeTemporalLayerAtTime(records, EPOCH_2026);
  assert.deepEqual(at2026, {
    tPhysMs: EPOCH_2026,
    totalCount: 7,
    activeCount: 4,
    skippedCount: 3,
    observedCount: 1,
    forecastCount: 0,
    snapshotCount: 1,
    analyticalCount: 2,
    activeIds: ["newton-1687-2026", "open-start-2026", "obs-2026", "unbounded-track"],
  });

  const at2030 = summarizeTemporalLayerAtTime(records, EPOCH_2030);
  assert.deepEqual(at2030, {
    tPhysMs: EPOCH_2030,
    totalCount: 7,
    activeCount: 2,
    skippedCount: 5,
    observedCount: 0,
    forecastCount: 1,
    snapshotCount: 0,
    analyticalCount: 1,
    activeIds: ["fcst-2027-open", "unbounded-track"],
  });

  // Fail-closed on non-finite tPhysMs and non-finite bounds
  const atNaN = summarizeTemporalLayerAtTime(records, Number.NaN);
  assert.equal(Number.isNaN(atNaN.tPhysMs), true);
  assert.equal(atNaN.totalCount, 7);
  assert.equal(atNaN.activeCount, 0);
  assert.equal(atNaN.skippedCount, 7);
  assert.deepEqual(atNaN.activeIds, []);

  const atInf = summarizeTemporalLayerAtTime(records, Number.POSITIVE_INFINITY);
  assert.equal(atInf.activeCount, 0);
  assert.equal(atInf.skippedCount, 7);

  const nanBoundSummary = summarizeTemporalLayerAtTime(
    [
      {
        id: "nan-from",
        label: "Bad from bound",
        domain: "test",
        validFromMs: Number.NaN,
        validToMs: EPOCH_2030,
        kind: "observed-outcome",
      },
      {
        id: "nan-to",
        label: "Bad to bound",
        domain: "test",
        validFromMs: EPOCH_2026,
        validToMs: Number.POSITIVE_INFINITY,
        kind: "forecast-hypothesis",
      },
    ],
    EPOCH_2026,
  );
  assert.equal(nanBoundSummary.activeCount, 0);
  assert.equal(nanBoundSummary.skippedCount, 2);
});
