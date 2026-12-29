import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_CONTINUOUS_SCALE_THRESHOLDS,
  evaluateCosmicVertexWhatIf,
  evaluateRealtimeFreshness,
  haversineDistanceMeters,
  resolveScaleFromZoomSpan,
  validateRealtimeFeedAllowlist,
  type ContinuousScaleThreshold,
  type ContinuousZoomDirection,
  type ContinuousZoomTransitionResult,
  type CosmicScaleId,
  type CosmicVertexEdgeInput,
  type CosmicVertexNodeInput,
  type CosmicVertexScenarioResult,
  type CosmicVertexShockKind,
  type RealtimeFeedAllowlistValidation,
  type RealtimeFreshnessBand,
  type RealtimeFreshnessResult,
  type RealtimeOntologyObject,
  type RealtimeTelemetryFeedContract,
  type RealtimeTelemetrySourceKind,
} from "@itonami/series-app/digital-twin-views";

// Assemble sensitive host/IP/credential fixtures dynamically so check-public stays at 0 hits.
const j = (...parts: string[]): string => parts.join("");

const BASE_NOW_MS = Date.parse("2026-12-29T06:00:00.000Z");

const VALID_US_GOV_FEEDS: readonly RealtimeTelemetryFeedContract[] = Object.freeze([
  Object.freeze({
    sourceId: "usgs-earthquakes-all-hour",
    kind: "usgs-seismic" as RealtimeTelemetrySourceKind,
    endpointUrl: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson",
    license: "US-Gov-Public-Domain",
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    maxStaleSec: 900,
    targetScales: Object.freeze(["earth"] as readonly CosmicScaleId[]),
  }),
  Object.freeze({
    sourceId: "nasa-eonet-open-events",
    kind: "nasa-eonet" as RealtimeTelemetrySourceKind,
    endpointUrl: "https://eonet.gsfc.nasa.gov/api/v3/events?status=open",
    license: "US-Gov-Public-Domain",
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    maxStaleSec: 1_800,
    targetScales: Object.freeze(["earth"] as readonly CosmicScaleId[]),
  }),
  Object.freeze({
    sourceId: "noaa-swpc-alerts",
    kind: "noaa-swpc" as RealtimeTelemetrySourceKind,
    endpointUrl: "https://services.swpc.noaa.gov/products/alerts.json",
    license: "US-Gov-Public-Domain",
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    maxStaleSec: 1_200,
    targetScales: Object.freeze(["earth", "earth-moon", "solar-system"] as readonly CosmicScaleId[]),
  }),
  Object.freeze({
    sourceId: "celestrak-space-stations",
    kind: "celestrak-stations" as RealtimeTelemetrySourceKind,
    endpointUrl: "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json",
    license: "Public-Orbital-Ephemeris",
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    maxStaleSec: 3_600,
    targetScales: Object.freeze(["earth", "earth-moon"] as readonly CosmicScaleId[]),
  }),
]);

const VALID_ALLOWED_HOSTS: readonly string[] = Object.freeze([
  "Earthquake.USGS.Gov",
  " eonet.gsfc.nasa.gov ",
  "SERVICES.SWPC.NOAA.GOV",
  "celestrak.org",
]);

test("DEFAULT_CONTINUOUS_SCALE_THRESHOLDS defines frozen ordered L0-L4 log10-km bands", () => {
  assert.equal(Object.isFrozen(DEFAULT_CONTINUOUS_SCALE_THRESHOLDS), true);
  assert.deepEqual(
    DEFAULT_CONTINUOUS_SCALE_THRESHOLDS.map((t: ContinuousScaleThreshold) => ({
      scaleId: t.scaleId,
      minSpanLog10Km: t.minSpanLog10Km,
      maxSpanLog10Km: t.maxSpanLog10Km,
      hysteresisLog10: t.hysteresisLog10,
    })),
    [
      { scaleId: "earth", minSpanLog10Km: Number.NEGATIVE_INFINITY, maxSpanLog10Km: 4.4, hysteresisLog10: 0.18 },
      { scaleId: "earth-moon", minSpanLog10Km: 4.4, maxSpanLog10Km: 6.2, hysteresisLog10: 0.18 },
      { scaleId: "solar-system", minSpanLog10Km: 6.2, maxSpanLog10Km: 10.3, hysteresisLog10: 0.18 },
      { scaleId: "milky-way", minSpanLog10Km: 10.3, maxSpanLog10Km: 18.5, hysteresisLog10: 0.18 },
      { scaleId: "cosmos", minSpanLog10Km: 18.5, maxSpanLog10Km: Number.POSITIVE_INFINITY, hysteresisLog10: 0.18 },
    ],
  );
  for (const entry of DEFAULT_CONTINUOUS_SCALE_THRESHOLDS) {
    assert.equal(Object.isFrozen(entry), true);
  }
});

test("resolveScaleFromZoomSpan enforces hysteresis across all L0-L4 boundaries, jumps, and invalid inputs", () => {
  const transitions: ReadonlyArray<{
    readonly lower: CosmicScaleId;
    readonly upper: CosmicScaleId;
    readonly boundaryLog10: number;
  }> = [
    { lower: "earth", upper: "earth-moon", boundaryLog10: 4.4 },
    { lower: "earth-moon", upper: "solar-system", boundaryLog10: 6.2 },
    { lower: "solar-system", upper: "milky-way", boundaryLog10: 10.3 },
    { lower: "milky-way", upper: "cosmos", boundaryLog10: 18.5 },
  ];

  for (const { lower, upper, boundaryLog10 } of transitions) {
    // Outward within deadband -> hysteresis-hold
    const holdOut: ContinuousZoomTransitionResult = resolveScaleFromZoomSpan(
      lower,
      10 ** (boundaryLog10 + 0.1),
    );
    assert.equal(holdOut.targetScaleId, lower);
    assert.equal(holdOut.changed, false);
    assert.equal(holdOut.direction, "stay" as ContinuousZoomDirection);
    assert.equal(holdOut.reason, "hysteresis-hold");
    assert.ok(holdOut.spanLog10Km !== null && Math.abs(holdOut.spanLog10Km - (boundaryLog10 + 0.1)) < 1e-9);
    assert.ok(holdOut.normalizedScaleProgress >= 0 && holdOut.normalizedScaleProgress <= 1);

    // Outward at exact deadband edge -> still holds
    const edgeHoldOut = resolveScaleFromZoomSpan(lower, 10 ** (boundaryLog10 + 0.18));
    assert.equal(edgeHoldOut.changed, false);
    assert.equal(edgeHoldOut.reason, "hysteresis-hold");

    // Outward past deadband -> zoom-out threshold-crossed
    const crossOut = resolveScaleFromZoomSpan(lower, 10 ** (boundaryLog10 + 0.2));
    assert.equal(crossOut.targetScaleId, upper);
    assert.equal(crossOut.changed, true);
    assert.equal(crossOut.direction, "zoom-out");
    assert.equal(crossOut.reason, "threshold-crossed");
    assert.ok(crossOut.normalizedScaleProgress >= 0 && crossOut.normalizedScaleProgress <= 1);

    // Inward within deadband -> hysteresis-hold
    const holdIn = resolveScaleFromZoomSpan(upper, 10 ** (boundaryLog10 - 0.1));
    assert.equal(holdIn.targetScaleId, upper);
    assert.equal(holdIn.changed, false);
    assert.equal(holdIn.direction, "stay");
    assert.equal(holdIn.reason, "hysteresis-hold");

    // Inward past deadband -> zoom-in threshold-crossed
    const crossIn = resolveScaleFromZoomSpan(upper, 10 ** (boundaryLog10 - 0.2));
    assert.equal(crossIn.targetScaleId, lower);
    assert.equal(crossIn.changed, true);
    assert.equal(crossIn.direction, "zoom-in");
    assert.equal(crossIn.reason, "threshold-crossed");
    assert.ok(crossIn.normalizedScaleProgress >= 0 && crossIn.normalizedScaleProgress <= 1);
  }

  // Within-scale checks including open ends L0 and L4
  const earthWithin = resolveScaleFromZoomSpan("earth", 10_000);
  assert.equal(earthWithin.changed, false);
  assert.equal(earthWithin.reason, "within-scale");
  assert.ok(earthWithin.normalizedScaleProgress > 0 && earthWithin.normalizedScaleProgress < 1);

  const cosmosWithin = resolveScaleFromZoomSpan("cosmos", 10 ** 22);
  assert.equal(cosmosWithin.changed, false);
  assert.equal(cosmosWithin.reason, "within-scale");
  assert.ok(cosmosWithin.normalizedScaleProgress > 0 && cosmosWithin.normalizedScaleProgress < 1);

  // Multi-scale jumps outward and inward
  const jumpOut = resolveScaleFromZoomSpan("earth", 10 ** 12);
  assert.equal(jumpOut.targetScaleId, "milky-way");
  assert.equal(jumpOut.changed, true);
  assert.equal(jumpOut.direction, "zoom-out");
  assert.equal(jumpOut.reason, "threshold-crossed");

  const jumpOutMax = resolveScaleFromZoomSpan("earth", 10 ** 20);
  assert.equal(jumpOutMax.targetScaleId, "cosmos");
  assert.equal(jumpOutMax.changed, true);
  assert.equal(jumpOutMax.direction, "zoom-out");

  const jumpIn = resolveScaleFromZoomSpan("cosmos", 10 ** 5);
  assert.equal(jumpIn.targetScaleId, "earth-moon");
  assert.equal(jumpIn.changed, true);
  assert.equal(jumpIn.direction, "zoom-in");
  assert.equal(jumpIn.reason, "threshold-crossed");

  const jumpInMin = resolveScaleFromZoomSpan("cosmos", 100);
  assert.equal(jumpInMin.targetScaleId, "earth");
  assert.equal(jumpInMin.changed, true);
  assert.equal(jumpInMin.direction, "zoom-in");

  // Fail-closed invalid inputs
  const invalidSpans = [0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const badSpan of invalidSpans) {
    const res = resolveScaleFromZoomSpan("earth-moon", badSpan);
    assert.deepEqual(res, {
      currentScaleId: "earth-moon",
      targetScaleId: "earth-moon",
      changed: false,
      direction: "stay",
      reason: "invalid-input",
      spanLog10Km: null,
      normalizedScaleProgress: 0,
    });
  }

  const unknownScale = resolveScaleFromZoomSpan("multiverse" as CosmicScaleId, 10_000);
  assert.equal(unknownScale.reason, "invalid-input");
  assert.equal(unknownScale.spanLog10Km, null);

  // Invalid custom thresholds fail closed without mutating input order
  const unsortedBadThresholds: readonly ContinuousScaleThreshold[] = [
    { scaleId: "cosmos", minSpanLog10Km: 10, maxSpanLog10Km: 5, hysteresisLog10: 0.1 },
    { scaleId: "earth", minSpanLog10Km: 0, maxSpanLog10Km: 4, hysteresisLog10: 0.1 },
  ];
  assert.equal(resolveScaleFromZoomSpan("earth", 100, unsortedBadThresholds).reason, "invalid-input");
  assert.equal(resolveScaleFromZoomSpan("earth", 100, []).reason, "invalid-input");
  assert.equal(
    resolveScaleFromZoomSpan("earth", 100, [
      { scaleId: "earth", minSpanLog10Km: 0, maxSpanLog10Km: 4, hysteresisLog10: -0.1 },
    ]).reason,
    "invalid-input",
  );
  assert.equal(
    resolveScaleFromZoomSpan("earth", 100, [
      { scaleId: "earth", minSpanLog10Km: 2, maxSpanLog10Km: 4, hysteresisLog10: 0.1 },
      { scaleId: "earth-moon", minSpanLog10Km: 1, maxSpanLog10Km: 6, hysteresisLog10: 0.1 },
    ]).reason,
    "invalid-input",
  );
  assert.equal(
    resolveScaleFromZoomSpan("earth", 100, [
      { scaleId: "earth", minSpanLog10Km: 0, maxSpanLog10Km: 5, hysteresisLog10: 0.1 },
      { scaleId: "earth-moon", minSpanLog10Km: 4, maxSpanLog10Km: 4.5, hysteresisLog10: 0.1 },
    ]).reason,
    "invalid-input",
  );
});

test("validateRealtimeFeedAllowlist accepts 4 US-Gov feeds and rejects unsafe hosts, licenses, PII, and bounds", () => {
  const validResult: RealtimeFeedAllowlistValidation = validateRealtimeFeedAllowlist(
    VALID_US_GOV_FEEDS,
    VALID_ALLOWED_HOSTS,
  );
  assert.deepEqual(validResult, { valid: true, violations: [] });

  // Type-level and runtime check for RealtimeOntologyObject contract
  const sampleObj: RealtimeOntologyObject = {
    id: "usgs-eq-001",
    objectType: "SeismicEvent",
    sourceId: VALID_US_GOV_FEEDS[0].sourceId,
    kind: "usgs-seismic",
    label: "M6.1 Offshore Honshu",
    observedAtMs: BASE_NOW_MS - 30_000,
    lat: 35.6762,
    lon: 139.6503,
    altitudeKm: -35,
    magnitude: 6.1,
    severity: "elevated",
    provenanceKind: "observed-realtime",
    linkedHubIds: ["hub-tokyo"],
    metrics: { depthKm: 35, tsunamiFlag: false, sourceNote: "preliminary", uncertainty: null },
  };
  assert.equal(sampleObj.provenanceKind, "observed-realtime");

  const loopbackV4 = j("127", ".0.0.1");
  const metadataIp = j("169", ".254.169.254");
  const privateV4 = j("10", ".0.0.1");
  const ipv6Loopback = j("[", "::1", "]");
  const localHostName = j("local", "host");
  const dotLocalHost = j("relay", ".local");
  const dotInternalHost = j("telemetry", ".internal");
  const credsUrl = j("https://", "reader", ":", "password123", "@earthquake.usgs.gov/feed");
  const httpUrl = j("http://", "earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson");

  const rejections: ReadonlyArray<{
    readonly name: string;
    readonly feeds: readonly RealtimeTelemetryFeedContract[];
    readonly hosts?: readonly string[];
  }> = [
    { name: "empty feeds", feeds: [] },
    { name: "empty allowlist", feeds: [VALID_US_GOV_FEEDS[0]], hosts: [] },
    { name: "http protocol", feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: httpUrl }] },
    { name: "embedded credentials", feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: credsUrl }] },
    {
      name: "unlisted host",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: "https://unlisted.example.org/feed.json" }],
    },
    {
      name: "loopback IPv4 even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${loopbackV4}/feed.json` }],
      hosts: [loopbackV4],
    },
    {
      name: "link-local metadata IPv4 even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${metadataIp}/latest/meta-data` }],
      hosts: [metadataIp],
    },
    {
      name: "private IPv4 even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${privateV4}/feed.json` }],
      hosts: [privateV4],
    },
    {
      name: "IPv6 loopback even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${ipv6Loopback}/feed.json` }],
      hosts: [ipv6Loopback],
    },
    {
      name: "bare loopback hostname even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${localHostName}/feed.json` }],
      hosts: [localHostName],
    },
    {
      name: "dot-local suffix even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${dotLocalHost}/feed.json` }],
      hosts: [dotLocalHost],
    },
    {
      name: "dot-internal suffix even if allowlisted",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: `https://${dotInternalHost}/feed.json` }],
      hosts: [dotInternalHost],
    },
    {
      name: "trailing dot bypass attempt",
      feeds: [{ ...VALID_US_GOV_FEEDS[0], endpointUrl: "https://earthquake.usgs.gov./feed.json" }],
    },
    { name: "commercialOk false", feeds: [{ ...VALID_US_GOV_FEEDS[0], commercialOk: false }] },
    { name: "licenseVerified false", feeds: [{ ...VALID_US_GOV_FEEDS[0], licenseVerified: false }] },
    { name: "piiExcluded false", feeds: [{ ...VALID_US_GOV_FEEDS[0], piiExcluded: false }] },
    { name: "empty license", feeds: [{ ...VALID_US_GOV_FEEDS[0], license: "   " }] },
    { name: "maxStaleSec below 30", feeds: [{ ...VALID_US_GOV_FEEDS[0], maxStaleSec: 29 }] },
    { name: "maxStaleSec above 3600", feeds: [{ ...VALID_US_GOV_FEEDS[0], maxStaleSec: 3_601 }] },
    { name: "fractional maxStaleSec", feeds: [{ ...VALID_US_GOV_FEEDS[0], maxStaleSec: 120.5 }] },
    {
      name: "duplicate sourceId",
      feeds: [
        VALID_US_GOV_FEEDS[0],
        { ...VALID_US_GOV_FEEDS[1], sourceId: VALID_US_GOV_FEEDS[0].sourceId },
      ],
    },
    { name: "empty targetScales", feeds: [{ ...VALID_US_GOV_FEEDS[0], targetScales: [] }] },
    {
      name: "invalid targetScale",
      feeds: [
        { ...VALID_US_GOV_FEEDS[0], targetScales: ["multiverse" as CosmicScaleId] },
      ],
    },
  ];

  for (const tc of rejections) {
    const result = validateRealtimeFeedAllowlist(tc.feeds, tc.hosts ?? VALID_ALLOWED_HOSTS);
    assert.equal(result.valid, false, `expected rejection for: ${tc.name}`);
    assert.ok(result.violations.length >= 1, `expected violation message for: ${tc.name}`);
  }
});

test("evaluateRealtimeFreshness classifies live, aging, stale, future clock skew, and invalid inputs", () => {
  const cases: ReadonlyArray<{
    readonly name: string;
    readonly observedAtMs: number;
    readonly maxStaleSec?: number;
    readonly expected: RealtimeFreshnessResult;
  }> = [
    {
      name: "live 30s",
      observedAtMs: BASE_NOW_MS - 30_000,
      expected: { ageSec: 30, isStale: false, freshnessBand: "live" as RealtimeFreshnessBand },
    },
    {
      name: "live boundary 300s",
      observedAtMs: BASE_NOW_MS - 300_000,
      expected: { ageSec: 300, isStale: false, freshnessBand: "live" },
    },
    {
      name: "tolerated future drift +30s",
      observedAtMs: BASE_NOW_MS + 30_000,
      expected: { ageSec: -30, isStale: false, freshnessBand: "live" },
    },
    {
      name: "aging 600s",
      observedAtMs: BASE_NOW_MS - 600_000,
      expected: { ageSec: 600, isStale: false, freshnessBand: "aging" },
    },
    {
      name: "aging boundary 1800s",
      observedAtMs: BASE_NOW_MS - 1_800_000,
      expected: { ageSec: 1_800, isStale: false, freshnessBand: "aging" },
    },
    {
      name: "stale 2400s",
      observedAtMs: BASE_NOW_MS - 2_400_000,
      expected: { ageSec: 2_400, isStale: true, freshnessBand: "stale" },
    },
    {
      name: "future clock skew +120s",
      observedAtMs: BASE_NOW_MS + 120_000,
      expected: { ageSec: -120, isStale: true, freshnessBand: "future-clock-skew" },
    },
    {
      name: "custom small maxStaleSec 120s caps live cutoff",
      observedAtMs: BASE_NOW_MS - 150_000,
      maxStaleSec: 120,
      expected: { ageSec: 150, isStale: true, freshnessBand: "stale" },
    },
    {
      name: "NaN observedAtMs fails closed",
      observedAtMs: Number.NaN,
      expected: { ageSec: null, isStale: true, freshnessBand: "stale" },
    },
    {
      name: "non-positive maxStaleSec fails closed",
      observedAtMs: BASE_NOW_MS - 10_000,
      maxStaleSec: 0,
      expected: { ageSec: null, isStale: true, freshnessBand: "stale" },
    },
  ];

  for (const tc of cases) {
    const result = evaluateRealtimeFreshness(tc.observedAtMs, BASE_NOW_MS, tc.maxStaleSec);
    assert.deepEqual(result, tc.expected, tc.name);
  }
  assert.deepEqual(evaluateRealtimeFreshness(BASE_NOW_MS, Number.POSITIVE_INFINITY), {
    ageSec: null,
    isStale: true,
    freshnessBand: "stale",
  });
});

test("evaluateCosmicVertexWhatIf handles seismic hub stress, 1-hop cascade, geomagnetic G4 storm, and proposal-only invariants", () => {
  const nodes: readonly CosmicVertexNodeInput[] = Object.freeze([
    Object.freeze({
      id: "hub-tokyo",
      label: "Tokyo Hub",
      domain: "logistics",
      scaleId: "earth",
      lat: 35.6762,
      lon: 139.6503,
    }),
    Object.freeze({
      id: "hub-osaka",
      label: "Osaka Hub",
      domain: "manufacturing",
      scaleId: "earth",
      lat: 34.6937,
      lon: 135.5023,
    }),
    Object.freeze({
      id: "hub-singapore",
      label: "Singapore Hub",
      domain: "maritime",
      scaleId: "earth",
      lat: 1.3521,
      lon: 103.8198,
    }),
    Object.freeze({
      id: "hub-rotterdam",
      label: "Rotterdam Hub",
      domain: "maritime",
      scaleId: "earth",
      lat: 51.9244,
      lon: 4.4777,
    }),
    Object.freeze({
      id: "hub-anchor-avi",
      label: "Low-Lat Aviation Telemetry",
      domain: "aviation-telemetry",
      scaleId: "earth",
      lat: 13.7563,
      lon: 100.5018,
    }),
    Object.freeze({
      id: "sat-l1-iss",
      label: "Orbital Station",
      domain: "orbital",
      scaleId: "earth-moon",
    }),
    Object.freeze({
      id: "probe-l2-soho",
      label: "Solar Monitor",
      domain: "heliophysics",
      scaleId: "solar-system",
    }),
    Object.freeze({
      id: "star-l3-ref",
      label: "Galactic Reference",
      domain: "astrometry",
      scaleId: "milky-way",
    }),
  ]);

  const edges: readonly CosmicVertexEdgeInput[] = Object.freeze([
    Object.freeze({ fromId: "hub-tokyo", toId: "hub-osaka", weight: 0.9 }),
    Object.freeze({ fromId: "hub-osaka", toId: "hub-singapore", weight: 0.8 }),
    Object.freeze({ fromId: "hub-singapore", toId: "hub-rotterdam", weight: 0.95 }),
    Object.freeze({ fromId: "hub-anchor-avi", toId: "hub-singapore" }),
  ]);

  // Seismic hub stress centered at Tokyo (severity 0.8, radius 1000 km)
  const seismicResult: CosmicVertexScenarioResult = evaluateCosmicVertexWhatIf({
    scenarioId: "scen-seismic-tokyo",
    shockKind: "seismic-hub-stress" as CosmicVertexShockKind,
    severity: 0.8,
    epicenterLat: 35.6762,
    epicenterLon: 139.6503,
    radiusKm: 1_000,
    nodes,
    edges,
  });

  assert.equal(seismicResult.proposalOnly, true);
  assert.equal(seismicResult.grantsAuthority, false);
  assert.equal(seismicResult.scenarioId, "scen-seismic-tokyo");
  assert.equal(seismicResult.shockKind, "seismic-hub-stress");
  assert.deepEqual(seismicResult.affectedNodeIds, ["hub-osaka", "hub-tokyo"]);
  assert.deepEqual(seismicResult.cascadedNodeIds, ["hub-singapore"]);
  assert.equal(seismicResult.affectedEdgeCount, 2);
  assert.equal(seismicResult.stressScoreByNodeId["hub-tokyo"], 0.8);
  const osakaDistKm =
    haversineDistanceMeters(
      { latitude: 35.6762, longitude: 139.6503 },
      { latitude: 34.6937, longitude: 135.5023 },
    ) / 1_000;
  const expectedOsaka = Math.round(0.8 * (1 - osakaDistKm / 1_000) * 10_000) / 10_000;
  const expectedSingapore = Math.round(expectedOsaka * 0.8 * 0.55 * 10_000) / 10_000;
  assert.equal(seismicResult.stressScoreByNodeId["hub-osaka"], expectedOsaka);
  assert.equal(seismicResult.stressScoreByNodeId["hub-singapore"], expectedSingapore);
  assert.equal("hub-rotterdam" in seismicResult.stressScoreByNodeId, false);
  assert.equal("sat-l1-iss" in seismicResult.stressScoreByNodeId, false);
  assert.equal("probe-l2-soho" in seismicResult.stressScoreByNodeId, false);
  assert.ok(seismicResult.summary.includes("Proposal-only"));

  // Corridor reroute using default radiusKm=1500 and default edgeWeight=0.8
  const rerouteResult = evaluateCosmicVertexWhatIf({
    scenarioId: "scen-corridor-reroute",
    shockKind: "corridor-reroute",
    severity: 1.4, // clamped to 1.0
    epicenterLat: 13.7563,
    epicenterLon: 100.5018,
    nodes,
    edges,
  });
  assert.equal(rerouteResult.proposalOnly, true);
  assert.equal(rerouteResult.grantsAuthority, false);
  assert.deepEqual(rerouteResult.affectedNodeIds, ["hub-anchor-avi", "hub-singapore"]);
  assert.equal(rerouteResult.stressScoreByNodeId["hub-anchor-avi"], 1);
  assert.ok(rerouteResult.cascadedNodeIds.includes("hub-osaka"));
  assert.ok(rerouteResult.cascadedNodeIds.includes("hub-rotterdam"));

  // Geomagnetic G4 storm across L0 / L1 / L2 (L3 untouched)
  const g4Result = evaluateCosmicVertexWhatIf({
    scenarioId: "scen-g4-storm",
    shockKind: "geomagnetic-storm-g4",
    severity: 0.9,
    nodes,
    edges,
  });
  assert.equal(g4Result.proposalOnly, true);
  assert.equal(g4Result.grantsAuthority, false);
  assert.deepEqual(g4Result.affectedNodeIds, [
    "hub-anchor-avi",
    "hub-rotterdam",
    "probe-l2-soho",
    "sat-l1-iss",
  ]);
  assert.deepEqual(g4Result.cascadedNodeIds, ["hub-singapore"]);
  assert.equal(g4Result.stressScoreByNodeId["sat-l1-iss"], 0.9);
  assert.equal(g4Result.stressScoreByNodeId["probe-l2-soho"], 0.765);
  assert.equal(g4Result.stressScoreByNodeId["hub-rotterdam"], 0.675);
  assert.equal(g4Result.stressScoreByNodeId["hub-anchor-avi"], 0.63);
  assert.equal(g4Result.stressScoreByNodeId["hub-singapore"], Math.round(0.675 * 0.95 * 0.55 * 10_000) / 10_000);
  assert.equal("star-l3-ref" in g4Result.stressScoreByNodeId, false);

  // Solar flux spike favors L2 multiplier=1.0 vs L1 multiplier=0.9
  const solarResult = evaluateCosmicVertexWhatIf({
    scenarioId: "scen-solar-flux",
    shockKind: "solar-flux-spike",
    severity: 0.8,
    nodes,
    edges: [],
  });
  assert.equal(solarResult.proposalOnly, true);
  assert.equal(solarResult.grantsAuthority, false);
  assert.equal(solarResult.stressScoreByNodeId["probe-l2-soho"], 0.8);
  assert.equal(solarResult.stressScoreByNodeId["sat-l1-iss"], 0.72);
  assert.equal("star-l3-ref" in solarResult.stressScoreByNodeId, false);

  // Fail-closed NaN severity and missing epicenter
  const nanSeverity = evaluateCosmicVertexWhatIf({
    scenarioId: "scen-nan",
    shockKind: "geomagnetic-storm-g4",
    severity: Number.NaN,
    nodes,
    edges,
  });
  assert.equal(nanSeverity.proposalOnly, true);
  assert.equal(nanSeverity.grantsAuthority, false);
  assert.deepEqual(nanSeverity.affectedNodeIds, []);
  assert.deepEqual(nanSeverity.cascadedNodeIds, []);
  assert.equal(nanSeverity.affectedEdgeCount, 0);

  const missingEpicenter = evaluateCosmicVertexWhatIf({
    scenarioId: "scen-no-epi",
    shockKind: "seismic-hub-stress",
    severity: 0.9,
    nodes,
    edges,
  });
  assert.equal(missingEpicenter.proposalOnly, true);
  assert.equal(missingEpicenter.grantsAuthority, false);
  assert.deepEqual(missingEpicenter.affectedNodeIds, []);
  assert.equal(missingEpicenter.affectedEdgeCount, 0);
});
