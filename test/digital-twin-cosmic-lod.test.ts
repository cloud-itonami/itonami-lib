import assert from "node:assert/strict";
import test from "node:test";
import {
  COSMIC_REFERENCE_FRAMES,
  COSMIC_SCALE_DEFAULT_MAX_POINTS,
  COSMIC_SCALE_ORDER,
  COSMIC_SCALE_TIME_QUANTIZATION_MS,
  createScaleLodPolicy,
  evaluateWithScaleLod,
  filterObjectsByPhysicalTime,
  getChildCosmicScale,
  getCosmicReferenceFrame,
  getParentCosmicScale,
  interpolateGeotemporalTrack,
  isScaleActive,
  isValidAtPhysicalTime,
  parseCosmicScale,
  quantizeEpochForScale,
  renderSpatialMapHtml,
  type CosmicScaleEvaluatorMap,
  type CosmicScaleId,
  type GeotemporalTrackContract,
  type SpatialMapModel,
  type TemporalValidityInterval,
} from "@itonami/series-app/digital-twin-views";

const XSS_PAYLOAD = `<script>alert(1)</script><img src=x onerror="alert(2)">`;
const BASE_EPOCH_MS = Date.parse("2026-12-29T00:00:00.000Z");

test("COSMIC_SCALE_ORDER and COSMIC_REFERENCE_FRAMES define canonical L0-L4 hierarchy and helpers", () => {
  assert.deepEqual(COSMIC_SCALE_ORDER, [
    "earth",
    "earth-moon",
    "solar-system",
    "milky-way",
    "cosmos",
  ]);
  assert.equal(Object.isFrozen(COSMIC_SCALE_ORDER), true);
  assert.equal(Object.isFrozen(COSMIC_REFERENCE_FRAMES), true);

  assert.equal(COSMIC_REFERENCE_FRAMES.earth.parentFrameId, "l1-earth-moon-gcrf");
  assert.equal(COSMIC_REFERENCE_FRAMES["earth-moon"].parentFrameId, "l2-solar-system-icrf");
  assert.equal(COSMIC_REFERENCE_FRAMES["solar-system"].parentFrameId, "l3-milky-way-galactocentric");
  assert.equal(COSMIC_REFERENCE_FRAMES["milky-way"].parentFrameId, "l4-cosmos-comoving");
  assert.equal(COSMIC_REFERENCE_FRAMES.cosmos.parentFrameId, null);

  assert.equal(COSMIC_REFERENCE_FRAMES.earth.distanceUnit, "deg-km");
  assert.equal(COSMIC_REFERENCE_FRAMES["earth-moon"].distanceUnit, "km");
  assert.equal(COSMIC_REFERENCE_FRAMES["solar-system"].distanceUnit, "AU");
  assert.equal(COSMIC_REFERENCE_FRAMES["milky-way"].distanceUnit, "kpc");
  assert.equal(COSMIC_REFERENCE_FRAMES.cosmos.distanceUnit, "Mpc");

  assert.equal(COSMIC_REFERENCE_FRAMES.earth.epistemicStatus, "observed-catalog");
  assert.equal(COSMIC_REFERENCE_FRAMES["earth-moon"].epistemicStatus, "analytical-kepler");
  assert.equal(COSMIC_REFERENCE_FRAMES["solar-system"].epistemicStatus, "analytical-kepler");
  assert.equal(COSMIC_REFERENCE_FRAMES["milky-way"].epistemicStatus, "observed-catalog");
  assert.equal(COSMIC_REFERENCE_FRAMES.cosmos.epistemicStatus, "model-derived");

  for (const scale of COSMIC_SCALE_ORDER) {
    assert.equal(Object.isFrozen(COSMIC_REFERENCE_FRAMES[scale]), true);
    assert.equal(COSMIC_REFERENCE_FRAMES[scale].scale, scale);
    assert.deepEqual(getCosmicReferenceFrame(scale), COSMIC_REFERENCE_FRAMES[scale]);
    assert.equal(isScaleActive(scale, scale), true);
  }

  assert.equal(parseCosmicScale("SOLAR-SYSTEM"), "solar-system");
  assert.equal(parseCosmicScale("  earth-moon  "), "earth-moon");
  assert.equal(parseCosmicScale("invalid-scale"), "earth");
  assert.equal(parseCosmicScale(null), "earth");
  assert.equal(parseCosmicScale(42), "earth");

  assert.equal(getParentCosmicScale("earth"), "earth-moon");
  assert.equal(getParentCosmicScale("earth-moon"), "solar-system");
  assert.equal(getParentCosmicScale("solar-system"), "milky-way");
  assert.equal(getParentCosmicScale("milky-way"), "cosmos");
  assert.equal(getParentCosmicScale("cosmos"), null);
  assert.equal(getParentCosmicScale("unknown" as CosmicScaleId), null);

  assert.equal(getChildCosmicScale("earth"), null);
  assert.equal(getChildCosmicScale("earth-moon"), "earth");
  assert.equal(getChildCosmicScale("solar-system"), "earth-moon");
  assert.equal(getChildCosmicScale("milky-way"), "solar-system");
  assert.equal(getChildCosmicScale("cosmos"), "milky-way");
  assert.equal(getChildCosmicScale("unknown" as CosmicScaleId), null);

  assert.equal(isScaleActive("earth", "cosmos"), false);
  assert.equal(isScaleActive("unknown" as CosmicScaleId, "unknown" as CosmicScaleId), false);

  const defaultPolicy = createScaleLodPolicy("milky-way");
  assert.deepEqual(defaultPolicy, {
    activeScale: "milky-way",
    computeInactiveScales: false,
    preloadInactiveBasemaps: false,
    timeQuantizationMs: COSMIC_SCALE_TIME_QUANTIZATION_MS["milky-way"],
    maxPointsPerFrame: COSMIC_SCALE_DEFAULT_MAX_POINTS["milky-way"],
  });

  const customPolicy = createScaleLodPolicy("earth", {
    timeQuantizationMs: 10_000,
    maxPointsPerFrame: 250.9,
  });
  assert.equal(customPolicy.timeQuantizationMs, 10_000);
  assert.equal(customPolicy.maxPointsPerFrame, 250);

  const invalidOverridePolicy = createScaleLodPolicy("earth", {
    timeQuantizationMs: -5,
    maxPointsPerFrame: Number.NaN,
  });
  assert.equal(invalidOverridePolicy.timeQuantizationMs, COSMIC_SCALE_TIME_QUANTIZATION_MS.earth);
  assert.equal(invalidOverridePolicy.maxPointsPerFrame, COSMIC_SCALE_DEFAULT_MAX_POINTS.earth);
});

test("evaluateWithScaleLod invokes only active scale once and all 4 inactive scales zero times", () => {
  const modulesByScale: Record<CosmicScaleId, readonly string[]> = {
    earth: ["earth.basemap", "earth.weather"],
    "earth-moon": ["lunar.ephemeris", "lunar.libration"],
    "solar-system": ["solar.kepler", "solar.belt"],
    "milky-way": ["galaxy.arms", "galaxy.stars"],
    cosmos: ["cosmos.hubble", "cosmos.cmb"],
  };
  const allModules = COSMIC_SCALE_ORDER.flatMap((s) => modulesByScale[s]);
  const sampleEpoch = BASE_EPOCH_MS + 123_456;

  for (const activeScale of COSMIC_SCALE_ORDER) {
    const counts: Record<CosmicScaleId, number> = {
      earth: 0,
      "earth-moon": 0,
      "solar-system": 0,
      "milky-way": 0,
      cosmos: 0,
    };

    const evaluators: CosmicScaleEvaluatorMap<{ scale: CosmicScaleId; q: number }> = {
      earth: {
        modules: modulesByScale.earth,
        epistemicStatus: "observed-catalog",
        compute(q) {
          counts.earth += 1;
          return { scale: "earth", q };
        },
      },
      "earth-moon": {
        modules: modulesByScale["earth-moon"],
        epistemicStatus: "analytical-kepler",
        compute(q) {
          counts["earth-moon"] += 1;
          return { scale: "earth-moon", q };
        },
      },
      "solar-system": {
        modules: modulesByScale["solar-system"],
        epistemicStatus: "analytical-kepler",
        compute(q) {
          counts["solar-system"] += 1;
          return { scale: "solar-system", q };
        },
      },
      "milky-way": {
        modules: modulesByScale["milky-way"],
        epistemicStatus: "observed-catalog",
        compute(q) {
          counts["milky-way"] += 1;
          return { scale: "milky-way", q };
        },
      },
      cosmos: {
        modules: modulesByScale.cosmos,
        epistemicStatus: "model-derived",
        compute(q) {
          counts.cosmos += 1;
          return { scale: "cosmos", q };
        },
      },
    };

    const result = evaluateWithScaleLod(activeScale, sampleEpoch, evaluators);
    const expectedQuantized = quantizeEpochForScale(sampleEpoch, activeScale);
    const expectedSkipped = allModules.filter((m) => !modulesByScale[activeScale].includes(m));

    assert.equal(result.scale, activeScale);
    assert.deepEqual(result.value, { scale: activeScale, q: expectedQuantized });
    assert.equal(result.receipt.activeScale, activeScale);
    assert.deepEqual(result.receipt.computedModules, modulesByScale[activeScale]);
    assert.deepEqual(result.receipt.skippedModules, expectedSkipped);
    assert.equal(result.receipt.quantizedEpochMs, expectedQuantized);
    assert.equal(result.receipt.epistemicStatus, COSMIC_REFERENCE_FRAMES[activeScale].epistemicStatus);

    for (const candidate of COSMIC_SCALE_ORDER) {
      assert.equal(
        counts[candidate],
        candidate === activeScale ? 1 : 0,
        `expected ${candidate} count=${candidate === activeScale ? 1 : 0} when active=${activeScale}`,
      );
    }
  }

  // Custom quantization step & fail-closed validation before any compute call
  let calls = 0;
  const spyEvaluators: CosmicScaleEvaluatorMap<number> = Object.fromEntries(
    COSMIC_SCALE_ORDER.map((scale) => [
      scale,
      {
        modules: [`${scale}.mod`],
        epistemicStatus: COSMIC_REFERENCE_FRAMES[scale].epistemicStatus,
        compute(q: number) {
          calls += 1;
          return q;
        },
      },
    ]),
  ) as CosmicScaleEvaluatorMap<number>;

  const customRes = evaluateWithScaleLod("solar-system", BASE_EPOCH_MS + 95_000, spyEvaluators, {
    timeQuantizationMs: 30_000,
  });
  assert.equal(calls, 1);
  assert.equal(customRes.receipt.quantizedEpochMs, BASE_EPOCH_MS + 90_000);

  calls = 0;
  assert.throws(() => evaluateWithScaleLod("earth", Number.NaN, spyEvaluators), RangeError);
  assert.throws(
    () => evaluateWithScaleLod("earth", BASE_EPOCH_MS, spyEvaluators, { timeQuantizationMs: 0 }),
    RangeError,
  );
  assert.equal(calls, 0, "fail-closed error must invoke zero scale evaluators");
});

test("quantizeEpochForScale buckets deterministically across scales, negative epochs, and rejects invalid inputs", () => {
  assert.equal(COSMIC_SCALE_TIME_QUANTIZATION_MS.earth, 60_000);
  assert.equal(COSMIC_SCALE_TIME_QUANTIZATION_MS["earth-moon"], 300_000);
  assert.equal(COSMIC_SCALE_TIME_QUANTIZATION_MS["solar-system"], 3_600_000);
  assert.equal(COSMIC_SCALE_TIME_QUANTIZATION_MS["milky-way"], 86_400_000);
  assert.equal(COSMIC_SCALE_TIME_QUANTIZATION_MS.cosmos, 31_557_600_000);

  const offset = 3_723_456; // 1h 2m 3.456s
  assert.equal(quantizeEpochForScale(BASE_EPOCH_MS + offset, "earth"), BASE_EPOCH_MS + 3_720_000);
  assert.equal(quantizeEpochForScale(BASE_EPOCH_MS + offset, "earth-moon"), BASE_EPOCH_MS + 3_600_000);
  assert.equal(quantizeEpochForScale(BASE_EPOCH_MS + offset, "solar-system"), BASE_EPOCH_MS + 3_600_000);
  assert.equal(quantizeEpochForScale(BASE_EPOCH_MS + offset, "milky-way"), BASE_EPOCH_MS);

  // Exact boundary & idempotence
  const qEarth = quantizeEpochForScale(BASE_EPOCH_MS + 60_000, "earth");
  assert.equal(qEarth, BASE_EPOCH_MS + 60_000);
  assert.equal(quantizeEpochForScale(qEarth, "earth"), qEarth);

  // Pre-1970 negative epoch floors downward and zero avoids -0
  assert.equal(quantizeEpochForScale(-1, "earth"), -60_000);
  assert.equal(Object.is(quantizeEpochForScale(0, "earth"), 0), true);
  assert.equal(Object.is(quantizeEpochForScale(59_999, "earth"), 0), true);

  // Custom step and fail-closed invalid inputs
  assert.equal(quantizeEpochForScale(BASE_EPOCH_MS + 14_999, "earth", 5_000), BASE_EPOCH_MS + 10_000);
  assert.ok(Number.isNaN(quantizeEpochForScale(Number.NaN, "earth")));
  assert.ok(Number.isNaN(quantizeEpochForScale(Number.POSITIVE_INFINITY, "earth")));
  assert.ok(Number.isNaN(quantizeEpochForScale(BASE_EPOCH_MS, "earth", 0)));
  assert.ok(Number.isNaN(quantizeEpochForScale(BASE_EPOCH_MS, "earth", -100)));
  assert.ok(Number.isNaN(quantizeEpochForScale(BASE_EPOCH_MS, "earth", Number.NaN)));
});

test("isValidAtPhysicalTime and filterObjectsByPhysicalTime enforce half-open intervals and open bounds", () => {
  const bounded: TemporalValidityInterval = { validFromMs: 1_000, validToMs: 2_000 };
  assert.equal(isValidAtPhysicalTime(bounded, 999), false);
  assert.equal(isValidAtPhysicalTime(bounded, 1_000), true, "inclusive start");
  assert.equal(isValidAtPhysicalTime(bounded, 1_500), true);
  assert.equal(isValidAtPhysicalTime(bounded, 1_999), true);
  assert.equal(isValidAtPhysicalTime(bounded, 2_000), false, "exclusive end");

  const openStart: TemporalValidityInterval = { validFromMs: null, validToMs: 2_000 };
  assert.equal(isValidAtPhysicalTime(openStart, -100_000), true);
  assert.equal(isValidAtPhysicalTime(openStart, 1_999), true);
  assert.equal(isValidAtPhysicalTime(openStart, 2_000), false);

  const openEnd: TemporalValidityInterval = { validFromMs: 1_000, validToMs: null };
  assert.equal(isValidAtPhysicalTime(openEnd, 999), false);
  assert.equal(isValidAtPhysicalTime(openEnd, 1_000), true);
  assert.equal(isValidAtPhysicalTime(openEnd, 999_999), true);

  const unbounded: TemporalValidityInterval = { validFromMs: null, validToMs: null };
  assert.equal(isValidAtPhysicalTime(unbounded, 0), true);

  const degenerate: TemporalValidityInterval = { validFromMs: 1_000, validToMs: 1_000 };
  const inverted: TemporalValidityInterval = { validFromMs: 2_000, validToMs: 1_000 };
  assert.equal(isValidAtPhysicalTime(degenerate, 1_000), false);
  assert.equal(isValidAtPhysicalTime(inverted, 1_500), false);
  assert.equal(isValidAtPhysicalTime(bounded, Number.NaN), false);
  assert.equal(isValidAtPhysicalTime({ validFromMs: Number.NaN, validToMs: 2_000 }, 1_500), false);

  const items: ReadonlyArray<{ id: string; interval?: TemporalValidityInterval | null }> = [
    { id: "bounded", interval: bounded },
    { id: "open-start", interval: openStart },
    { id: "open-end", interval: openEnd },
    { id: "unbounded", interval: unbounded },
    { id: "missing", interval: null },
  ];
  assert.deepEqual(
    filterObjectsByPhysicalTime(items, 1_000, (x) => x.interval).map((x) => x.id),
    ["bounded", "open-start", "open-end", "unbounded"],
  );
  assert.deepEqual(
    filterObjectsByPhysicalTime(items, 2_000, (x) => x.interval).map((x) => x.id),
    ["open-end", "unbounded"],
  );
  assert.deepEqual(filterObjectsByPhysicalTime(items, Number.NaN, (x) => x.interval), []);
});

test("interpolateGeotemporalTrack handles exact match, midpoint, altitude, antimeridian, and no extrapolation", () => {
  const originalSamples = [
    { timeMs: 2_000, longitude: 140, latitude: 40, altitudeMeters: 1_000, properties: { leg: 2 } },
    { timeMs: 1_000, longitude: 130, latitude: 30, altitudeMeters: 500, properties: { leg: 1 } },
    { timeMs: 1_500, longitude: 999, latitude: 35, properties: { invalid: true } }, // ignored
  ];
  const track: GeotemporalTrackContract = {
    id: "trk-1",
    objectRid: "ri.ontology.main.object.Vessel.v1",
    label: "Synthetic Track",
    frameId: "l0-earth-wgs84",
    sourceRef: "synthetic-fixture",
    epistemicStatus: "observed-catalog",
    samples: originalSamples,
  };

  // Out of bounds never extrapolates
  assert.equal(interpolateGeotemporalTrack(track, 999), null);
  assert.equal(interpolateGeotemporalTrack(track, 2_001), null);
  assert.equal(interpolateGeotemporalTrack(track, Number.NaN), null);

  // Exact endpoints
  assert.deepEqual(interpolateGeotemporalTrack(track, 1_000), {
    timeMs: 1_000,
    longitude: 130,
    latitude: 30,
    altitudeMeters: 500,
    properties: { leg: 1 },
  });
  assert.deepEqual(interpolateGeotemporalTrack(track, 2_000), {
    timeMs: 2_000,
    longitude: 140,
    latitude: 40,
    altitudeMeters: 1_000,
    properties: { leg: 2 },
  });

  // Midpoint interpolation (ignores invalid sample & does not mutate input order)
  assert.deepEqual(interpolateGeotemporalTrack(track, 1_500), {
    timeMs: 1_500,
    longitude: 135,
    latitude: 35,
    altitudeMeters: 750,
    properties: { leg: 1 },
  });
  assert.equal(originalSamples[0].timeMs, 2_000, "must not mutate caller sample array");

  // Missing altitude on one side omits altitudeMeters rather than fabricating
  const partialAltTrack: GeotemporalTrackContract = {
    ...track,
    samples: [
      { timeMs: 0, longitude: 0, latitude: 0, altitudeMeters: 100 },
      { timeMs: 100, longitude: 10, latitude: 10 },
    ],
  };
  const partialMid = interpolateGeotemporalTrack(partialAltTrack, 50);
  assert.deepEqual(partialMid, { timeMs: 50, longitude: 5, latitude: 5 });
  assert.equal("altitudeMeters" in partialMid!, false);

  // Antimeridian shortest-path crossing (179 -> -179 crosses +/-180, not 0)
  const antimeridianTrack: GeotemporalTrackContract = {
    ...track,
    samples: [
      { timeMs: 0, longitude: 179, latitude: 0 },
      { timeMs: 100, longitude: -179, latitude: 0 },
    ],
  };
  const atQuarter = interpolateGeotemporalTrack(antimeridianTrack, 25);
  assert.ok(atQuarter !== null);
  assert.ok(Math.abs(atQuarter.longitude - 179.5) < 1e-9);
  const atThreeQuarters = interpolateGeotemporalTrack(antimeridianTrack, 75);
  assert.ok(atThreeQuarters !== null);
  assert.ok(Math.abs(atThreeQuarters.longitude - -179.5) < 1e-9);

  // Single-sample and empty tracks
  const singleTrack: GeotemporalTrackContract = {
    ...track,
    samples: [{ timeMs: 500, longitude: 12, latitude: 34 }],
  };
  assert.deepEqual(interpolateGeotemporalTrack(singleTrack, 500), {
    timeMs: 500,
    longitude: 12,
    latitude: 34,
  });
  assert.equal(interpolateGeotemporalTrack(singleTrack, 499), null);
  assert.equal(interpolateGeotemporalTrack({ ...track, samples: [] }, 500), null);
});

test("renderSpatialMapHtml renders escaped cosmic provenance strip and preserves default byte compatibility", () => {
  const baseSpatial: SpatialMapModel = {
    schematicNote: "Schematic diagram only.",
    zones: [{ id: "z1", label: "Core", x: 100, y: 100, detail: "Core zone" }],
  };
  const baselineHtml = renderSpatialMapHtml(baseSpatial);
  assert.equal(baselineHtml.includes("data-dt-cosmic-provenance"), false);
  assert.equal(
    renderSpatialMapHtml({
      ...baseSpatial,
      cosmicScale: undefined,
      referenceFrame: undefined,
      temporalWindow: undefined,
      geotemporalTracks: undefined,
      lodReceipt: undefined,
    }),
    baselineHtml,
  );

  const fullHtml = renderSpatialMapHtml({
    ...baseSpatial,
    cosmicScale: "solar-system",
    referenceFrame: {
      ...COSMIC_REFERENCE_FRAMES["solar-system"],
      label: `Solar ${XSS_PAYLOAD}`,
    },
    temporalWindow: {
      physicalEpochMs: BASE_EPOCH_MS,
      ledgerObservedAt: `2026-12-29T01:00:00Z ${XSS_PAYLOAD}`,
      scale: "solar-system",
    },
    geotemporalTracks: [
      {
        id: "t1",
        objectRid: "ri.test.1",
        label: "Probe",
        frameId: "l2-solar-system-icrf",
        sourceRef: "synthetic",
        epistemicStatus: "analytical-kepler",
        samples: [{ timeMs: BASE_EPOCH_MS, longitude: 10, latitude: 20 }],
      },
    ],
    lodReceipt: {
      activeScale: "solar-system",
      computedModules: [`solar.kepler ${XSS_PAYLOAD}`],
      skippedModules: ["a", "b", "c", "d"],
      quantizedEpochMs: BASE_EPOCH_MS,
      epistemicStatus: "analytical-kepler",
    },
  });

  assert.ok(fullHtml.includes('data-dt-cosmic-provenance="true"'));
  assert.ok(fullHtml.includes('data-dt-cosmic-scale="solar-system"'));
  assert.ok(fullHtml.includes('data-dt-lod-skipped-count="4"'));
  assert.ok(fullHtml.includes("skipped 4 modules"));
  assert.ok(fullHtml.includes("analytical-kepler"));
  assert.ok(fullHtml.includes("t_phys:"));
  assert.ok(fullHtml.includes("2026-12-29T00:00:00.000Z"));
  assert.ok(fullHtml.includes("t_ledger:"));
  assert.ok(fullHtml.includes('data-dt-geotemporal-tracks-count="1"'));
  assert.equal(fullHtml.includes("<script>alert("), false);
  assert.equal(fullHtml.includes('onerror="alert('), false);
  assert.equal(/https?:\/\//i.test(fullHtml), false, "zero external URLs emitted");

  // Single-field variants render cleanly with no "undefined"
  const receiptOnly = renderSpatialMapHtml({
    ...baseSpatial,
    lodReceipt: {
      activeScale: "cosmos",
      computedModules: ["cosmos.cmb"],
      skippedModules: ["earth.map"],
      quantizedEpochMs: Number.NaN,
      epistemicStatus: "model-derived",
    },
  });
  assert.ok(receiptOnly.includes("skipped 1 modules"));
  assert.ok(receiptOnly.includes("invalid-epoch"));
  assert.equal(receiptOnly.includes("t_phys:"), false);
  assert.equal(receiptOnly.includes("undefined"), false);

  const windowOnly = renderSpatialMapHtml({
    ...baseSpatial,
    temporalWindow: {
      physicalEpochMs: BASE_EPOCH_MS,
      ledgerObservedAt: "2026-12-29T02:00:00Z",
      scale: "earth-moon",
    },
  });
  assert.ok(windowOnly.includes('data-dt-cosmic-scale="earth-moon"'));
  assert.ok(windowOnly.includes("t_phys:"));
  assert.ok(windowOnly.includes("t_ledger:"));
  assert.equal(windowOnly.includes("skipped "), false);
  assert.equal(windowOnly.includes("undefined"), false);
});
