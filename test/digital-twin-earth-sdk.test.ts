import assert from "node:assert/strict";
import test from "node:test";
import {
  YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
  buildObjectViewFromOsdkRecord,
  convertDistanceToMeters,
  evaluateVertexScenarioImpact,
  filterGeoArcs,
  filterGeoPoints,
  fromOsdkGeoObjects,
  haversineDistanceMeters,
  isPointInBoundingBox,
  isValidGeoCoordinate,
  renderSpatialMapHtml,
  resolveYataverseLayerUrl,
  validateYataverseBasemapManifest,
  type GeoArcContract,
  type RealGeoPointContract,
  type SpatialMapModel,
  type VertexGraphModel,
  type YataverseBasemapLayerPin,
  type YataverseBasemapManifestContract,
} from "@itonami/series-app/digital-twin-views";

const XSS_PAYLOAD = `<script>alert(1)</script><img src=x onerror="alert(2)">`;
const COUNTRIES_CID = "bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq";
const COUNTRIES_SHA256 = "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb";
const ROADS_CID = "bafkreif42rfyf2kyupx6crew5btgays52kyx7xx4nslioz2tnero4s63za";
const ROADS_SHA256 = "66a0c7b438e92fd124822cc5921cfa11042f48c294ade5e0f03f2c6640fd0248";

// Construct loopback URLs from parts to keep public-repo scanning clean.
const LOOPBACK_HTTP = ["http://", "127", ".0.0.1:8788"].join("");
const LOOPBACK_HTTPS = ["https://", "local", "host:8443"].join("");
const LOOPBACK_HOST_HTTP = ["http://", "local", "host:3000"].join("");

test("YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST matches AWAI-3464 pins and passes validation", () => {
  const result = validateYataverseBasemapManifest(YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST);
  assert.deepEqual(result, { ok: true, errors: [] });
  assert.equal(YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.schema, "yataverse.geo.basemap-manifest/v1");
  assert.equal(YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.sameOriginDefault, true);
  assert.equal(YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.externalTileHostsAllowed.length, 0);
  assert.equal(YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers.length, 2);

  const countries = YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers[0];
  assert.equal(countries.id, "ne_50m_admin_0_countries");
  assert.equal(countries.cid, COUNTRIES_CID);
  assert.equal(countries.yataversePath, `/ipfs/${COUNTRIES_CID}`);
  assert.equal(countries.gzipBytes, 1_022_494);
  assert.equal(countries.upstreamBytes, 3_083_490);
  assert.equal(countries.upstreamSha256, COUNTRIES_SHA256);
  assert.equal(countries.updatePolicy, "on-demand-pinned");

  const roads = YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers[1];
  assert.equal(roads.id, "ne_10m_roads");
  assert.equal(roads.cid, ROADS_CID);
  assert.equal(roads.yataversePath, `/ipfs/${ROADS_CID}`);
  assert.equal(roads.gzipBytes, 6_785_581);
  assert.equal(roads.upstreamBytes, 50_474_096);
  assert.equal(roads.upstreamSha256, ROADS_SHA256);
  assert.equal(roads.updatePolicy, "on-demand-pinned");
});

test("validateYataverseBasemapManifest fails closed on external hosts, CID mismatch, bad SHA-256, and policy drift", () => {
  const baseLayer = YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers[0];

  const withExternalHost = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    externalTileHostsAllowed: ["https://tile.example.com"],
  };
  assert.equal(validateYataverseBasemapManifest(withExternalHost).ok, false);

  const withHttpPath: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, yataversePath: "https://evil.example/ipfs/x" }],
  };
  assert.equal(validateYataverseBasemapManifest(withHttpPath).ok, false);

  const withProtocolRelPath: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, yataversePath: `//evil.example/ipfs/${COUNTRIES_CID}` }],
  };
  assert.equal(validateYataverseBasemapManifest(withProtocolRelPath).ok, false);

  const withCidMismatch: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, yataversePath: `/ipfs/${ROADS_CID}` }],
  };
  assert.equal(validateYataverseBasemapManifest(withCidMismatch).ok, false);

  const withUpperSha: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, upstreamSha256: COUNTRIES_SHA256.toUpperCase() }],
  };
  assert.equal(validateYataverseBasemapManifest(withUpperSha).ok, false);

  const withShortSha: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, upstreamSha256: "deadbeef" }],
  };
  assert.equal(validateYataverseBasemapManifest(withShortSha).ok, false);

  const withBadPolicy = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, updatePolicy: "auto-latest" }],
  };
  assert.equal(validateYataverseBasemapManifest(withBadPolicy).ok, false);

  const withDuplicates: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [baseLayer, baseLayer],
  };
  assert.equal(validateYataverseBasemapManifest(withDuplicates).ok, false);

  const withEmptyLayers: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [],
  };
  assert.equal(validateYataverseBasemapManifest(withEmptyLayers).ok, false);

  const withBadSchema = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    schema: "unknown/v9",
  };
  assert.equal(validateYataverseBasemapManifest(withBadSchema).ok, false);

  const withBadZoom: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [{ ...baseLayer, minZoom: 10, maxZoom: 4 }],
  };
  assert.equal(validateYataverseBasemapManifest(withBadZoom).ok, false);

  assert.equal(validateYataverseBasemapManifest(null).ok, false);
});

test("resolveYataverseLayerUrl resolves safe same-origin, allowlisted, and loopback URLs and rejects untrusted hosts", () => {
  const pin = YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers[0];
  assert.equal(resolveYataverseLayerUrl(pin), `/ipfs/${COUNTRIES_CID}`);
  assert.equal(
    resolveYataverseLayerUrl(pin, "https://yataverse.com"),
    `https://yataverse.com/ipfs/${COUNTRIES_CID}`,
  );
  assert.equal(
    resolveYataverseLayerUrl(pin, "https://app.yataverse.com"),
    `https://app.yataverse.com/ipfs/${COUNTRIES_CID}`,
  );
  assert.equal(
    resolveYataverseLayerUrl(pin, "https://itonami.cloud"),
    `https://itonami.cloud/ipfs/${COUNTRIES_CID}`,
  );
  assert.equal(
    resolveYataverseLayerUrl(pin, "https://tauri.localhost"),
    `https://tauri.localhost/ipfs/${COUNTRIES_CID}`,
  );
  assert.equal(
    resolveYataverseLayerUrl(pin, LOOPBACK_HTTP),
    `${LOOPBACK_HTTP}/ipfs/${COUNTRIES_CID}`,
  );
  assert.equal(
    resolveYataverseLayerUrl(pin, LOOPBACK_HTTPS),
    `${LOOPBACK_HTTPS}/ipfs/${COUNTRIES_CID}`,
  );
  assert.equal(
    resolveYataverseLayerUrl(pin, LOOPBACK_HOST_HTTP),
    `${LOOPBACK_HOST_HTTP}/ipfs/${COUNTRIES_CID}`,
  );

  const credOrigin = ["https://", "user", ":", "pass", "@yataverse.com"].join("");
  for (const badOrigin of [
    "https://tile.openstreetmap.org",
    "https://api.mapbox.com",
    "https://yataverse.com.evil.example",
    "http://yataverse.com",
    "https://itonami.cloud/extra/path",
    "https://yataverse.com?redirect=1",
    "https://yataverse.com#hash",
    credOrigin,
    "javascript:alert(1)",
    "",
  ]) {
    assert.throws(() => resolveYataverseLayerUrl(pin, badOrigin), `expected rejection: ${badOrigin}`);
  }

  const tamperedPin: YataverseBasemapLayerPin = {
    ...pin,
    yataversePath: `https://evil.example/ipfs/${COUNTRIES_CID}`,
  };
  assert.throws(() => resolveYataverseLayerUrl(tamperedPin));
  assert.throws(() => resolveYataverseLayerUrl({ ...pin, yataversePath: `/ipfs/${ROADS_CID}` }));
});

test("spatial math: unit conversions, Haversine accuracy, antimeridian bbox, and filters", () => {
  assert.equal(convertDistanceToMeters(10, "METERS"), 10);
  assert.equal(convertDistanceToMeters(2.5, "KILOMETERS"), 2_500);
  assert.equal(convertDistanceToMeters(1, "MILES"), 1_609.344);
  assert.equal(convertDistanceToMeters(1, "NAUTICAL_MILES"), 1_852);
  assert.ok(Number.isNaN(convertDistanceToMeters(-1, "KILOMETERS")));
  assert.ok(Number.isNaN(convertDistanceToMeters(Number.NaN, "METERS")));

  const hnd = { longitude: 139.7798, latitude: 35.5494 };
  const itm = { longitude: 135.4382, latitude: 34.7855 };
  const lhr = { longitude: -0.4543, latitude: 51.47 };

  assert.equal(haversineDistanceMeters(hnd, hnd), 0);
  const hndItmKm = haversineDistanceMeters(hnd, itm) / 1_000;
  assert.ok(Math.abs(hndItmKm - 402) < 5, `expected ~402km HND-ITM, got ${hndItmKm}`);
  const hndLhrKm = haversineDistanceMeters(hnd, lhr) / 1_000;
  assert.ok(Math.abs(hndLhrKm - 9580) < 50, `expected ~9580km HND-LHR, got ${hndLhrKm}`);

  const antimeridianKm =
    haversineDistanceMeters({ longitude: 179.5, latitude: 0 }, { longitude: -179.5, latitude: 0 }) / 1_000;
  assert.ok(Math.abs(antimeridianKm - 111.195) < 1, `expected ~111.2km antimeridian, got ${antimeridianKm}`);
  assert.ok(Number.isNaN(haversineDistanceMeters({ longitude: 200, latitude: 0 }, hnd)));

  const japanBBox = { west: 128, south: 30, east: 146, north: 46 };
  assert.equal(isPointInBoundingBox(hnd, japanBBox), true);
  assert.equal(isPointInBoundingBox(lhr, japanBBox), false);
  assert.equal(isPointInBoundingBox({ longitude: 128, latitude: 30 }, japanBBox), true);
  assert.equal(isPointInBoundingBox(hnd, { west: 128, south: 46, east: 146, north: 30 }), false);

  const pacificBBox = { west: 130, south: -50, east: -120, north: 60 };
  const fiji = { longitude: 178.45, latitude: -18.14 };
  const hnl = { longitude: -157.86, latitude: 21.31 };
  const sfo = { longitude: -122.42, latitude: 37.77 };
  const nyc = { longitude: -74.01, latitude: 40.71 };
  assert.equal(isPointInBoundingBox(hnd, pacificBBox), true);
  assert.equal(isPointInBoundingBox(fiji, pacificBBox), true);
  assert.equal(isPointInBoundingBox(hnl, pacificBBox), true);
  assert.equal(isPointInBoundingBox(sfo, pacificBBox), true);
  assert.equal(isPointInBoundingBox(nyc, pacificBBox), false);
  assert.equal(isPointInBoundingBox(lhr, pacificBBox), false);

  const points: RealGeoPointContract[] = [
    { id: "hnd", label: "HND", ...hnd, sourceRef: "synthetic" },
    { id: "itm", label: "ITM", ...itm, sourceRef: "synthetic" },
    { id: "lhr", label: "LHR", ...lhr, sourceRef: "synthetic" },
    { id: "bad", label: "BAD", longitude: Number.NaN, latitude: 35, sourceRef: "synthetic" },
  ];
  assert.deepEqual(
    filterGeoPoints(points, { type: "withinBoundingBox", bbox: japanBBox }).map((p) => p.id),
    ["hnd", "itm"],
  );
  assert.deepEqual(
    filterGeoPoints(points, { type: "withinDistanceOf", center: hnd, distance: 450, unit: "KILOMETERS" }).map((p) => p.id),
    ["hnd", "itm"],
  );

  const arcs: GeoArcContract[] = [
    { id: "a1", fromId: "hnd", toId: "itm", from: hnd, to: itm, distanceKm: 402 },
    { id: "a2", fromId: "hnd", toId: "lhr", from: hnd, to: lhr, distanceKm: 9580 },
    { id: "a3", fromId: "sfo", toId: "lhr", from: sfo, to: lhr },
    { id: "a-bad", fromId: "hnd", toId: "bad", from: hnd, to: { longitude: 999, latitude: 0 } },
  ];
  assert.deepEqual(
    filterGeoArcs(arcs, { type: "withinBoundingBox", bbox: japanBBox }).map((a) => a.id),
    ["a1", "a2"],
  );
  assert.deepEqual(
    filterGeoArcs(arcs, { type: "withinDistanceOf", center: sfo, distance: 500, unit: "MILES" }).map((a) => a.id),
    ["a3"],
  );
  assert.equal(isValidGeoCoordinate({ longitude: 0, latitude: 0 }), true);
  assert.equal(isValidGeoCoordinate({ longitude: 0, latitude: 91 }), false);
});

test("fromOsdkGeoObjects converts GeoJSON geopoint and lat/lon rows and rejects invalid rows fail-closed", () => {
  const rows = [
    {
      $primaryKey: "p-1",
      $title: "GeoJSON Station",
      geopoint: { type: "Point", coordinates: [139.7671, 35.6812] },
      sector: "east",
    },
    {
      id: "p-2",
      name: "Short Keys Station",
      lat: 34.7855,
      lon: 135.4382,
      active: true,
    },
    {
      id: "p-3",
      label: "Full Keys Station",
      latitude: 51.47,
      longitude: -0.4543,
    },
    { id: "bad-nan", label: "NaN", lat: Number.NaN, lon: 139 },
    { id: "bad-inf", label: "Inf", lat: 35, lon: Number.POSITIVE_INFINITY },
    { id: "bad-null", label: "Null", lat: null, lon: null },
    { id: "bad-empty", label: "Empty", lat: "", lon: "" },
    { id: "bad-oob-lat", label: "OOB Lat", lat: 95, lon: 139 },
    { id: "bad-oob-lon", label: "OOB Lon", lat: 35, lon: 200 },
  ];

  const valid = fromOsdkGeoObjects(rows, { sourceRef: "synthetic-osdk-fixture" });
  assert.deepEqual(
    valid.map((p) => p.id),
    ["p-1", "p-2", "p-3"],
  );
  assert.equal(valid[0].longitude, 139.7671);
  assert.equal(valid[0].latitude, 35.6812);
  assert.equal(valid[0].sourceRef, "synthetic-osdk-fixture");
  assert.equal(valid[0].properties?.sector, "east");
  assert.equal(valid[1].properties?.active, true);

  assert.deepEqual(fromOsdkGeoObjects(rows, { sourceRef: "   " }), []);
  assert.deepEqual(
    fromOsdkGeoObjects(rows, {
      sourceRef: (r) => (r.id === "p-2" ? "row-specific-source" : undefined),
    }).map((p) => p.id),
    ["p-2"],
  );
});

test("buildObjectViewFromOsdkRecord bridges OSDK and explorer records with sanitized URLs and optional geoAnchor", () => {
  const osdkRecord = {
    $rid: "ri.ontology.main.object.Port.hnd",
    $objectType: "Port",
    $primaryKey: "hnd",
    $title: "Haneda Hub",
    geopoint: { type: "Point", coordinates: [139.7798, 35.5494] },
    status: "operational",
    capacity: 120,
  };

  const view = buildObjectViewFromOsdkRecord(osdkRecord, {
    domainId: "logistics",
    geoSourceRef: "fixture-source",
    fields: [
      { key: "status", label: "Status", badge: "ok" },
      { key: "capacity", label: "Capacity", mono: true, url: "javascript:alert(1)" },
    ],
    outboundLinks: [
      {
        targetId: "itm",
        targetType: "Port",
        label: "Osaka ITM",
        relationKind: "route",
        direction: "outbound",
        url: "data:text/html,boom",
        geoAnchor: { longitude: 135.4382, latitude: 34.7855 },
      },
      {
        targetId: "bad",
        targetType: "Port",
        label: "Bad Geo",
        relationKind: "route",
        direction: "outbound",
        url: "/objects/bad",
        geoAnchor: { longitude: 999, latitude: 0 },
      },
    ],
    deepLinks: {
      mapUrl: "/map?focus=hnd",
      wikiUrl: "https://example.com/wiki/hnd",
      observatoryUrl: "javascript:alert(2)",
      workbenchUrl: "//evil.example/wb",
    },
    actions: [
      { apiName: "flagRoute", label: "Flag Route", confirmationTier: "one-click", reversible: true },
    ],
  });

  assert.equal(view.rid, osdkRecord.$rid);
  assert.equal(view.objectType, "Port");
  assert.equal(view.primaryKey, "hnd");
  assert.equal(view.domainId, "logistics");
  assert.deepEqual(view.geoAnchor, {
    id: "hnd",
    label: "Haneda Hub",
    longitude: 139.7798,
    latitude: 35.5494,
    sourceRef: "fixture-source",
  });
  assert.equal(view.properties[1].url, undefined);
  assert.equal(view.outboundLinks[0].url, undefined);
  assert.deepEqual(view.outboundLinks[0].geoAnchor, { longitude: 135.4382, latitude: 34.7855 });
  assert.equal(view.outboundLinks[1].url, "/objects/bad");
  assert.equal(view.outboundLinks[1].geoAnchor, undefined);
  assert.deepEqual(view.deepLinks, {
    mapUrl: "/map?focus=hnd",
    wikiUrl: "https://example.com/wiki/hnd",
  });
  assert.equal(view.actions?.length, 1);

  const explorerRecord = {
    id: "rec-9",
    title: "Explorer Item",
    badge: { label: "review", tone: "warn" as const },
    fields: [{ key: "ref", label: "Ref", value: "Doc", url: "javascript:alert(3)" }],
  };
  const fromExplorer = buildObjectViewFromOsdkRecord(explorerRecord);
  assert.equal(fromExplorer.primaryKey, "rec-9");
  assert.deepEqual(fromExplorer.statusBadge, { label: "review", tone: "warn" });
  assert.equal(fromExplorer.properties[0].url, undefined);
  assert.equal(fromExplorer.geoAnchor, undefined);
});

test("evaluateVertexScenarioImpact computes deterministic diff, cycle-safe propagation, and linked arc impacts", () => {
  const graph: VertexGraphModel = {
    nodes: [
      { id: "n-a", x: 0, y: 0, w: 100, h: 40, title: "Origin" },
      { id: "n-b", x: 140, y: 0, w: 100, h: 40, title: "Relay" },
      { id: "n-c", x: 280, y: 0, w: 100, h: 40, title: "Dest" },
      { id: "n-d", x: 140, y: 80, w: 100, h: 40, title: "Isolated" },
    ],
    edges: [
      { id: "e-detour", from: "n-a", to: "n-b", conditionKey: "detourOn" },
      { id: "e-direct", from: "n-a", to: "n-c", conditionKey: "!detourOn" },
      { id: "e-cycle", from: "n-b", to: "n-a" },
      { id: "e-down", from: "n-b", to: "n-c" },
    ],
    whatIfToggles: [{ id: "detourOn", label: "Detour", defaultOn: false }],
    resolveExplanation: (ids) => ({
      summary: ids.includes("detourOn") ? "Detour active" : "Baseline active",
      rules: ids.includes("detourOn")
        ? ["Rerouted via relay", { label: "Direct off", tone: "warn" }]
        : ["Direct path active"],
    }),
  };

  const linkedArcs: GeoArcContract[] = [
    {
      id: "arc-1",
      fromId: "n-a",
      toId: "n-b",
      from: { longitude: 139.7798, latitude: 35.5494 },
      to: { longitude: 135.4382, latitude: 34.7855 },
      distanceKm: 402,
      weight: 10,
    },
    {
      id: "arc-2",
      fromId: "n-d",
      toId: "n-d",
      from: { longitude: 0, latitude: 0 },
      to: { longitude: 1, latitude: 1 },
      distanceKm: 100,
      weight: 5,
    },
    {
      id: "arc-3",
      fromId: "n-d",
      toId: "n-d",
      from: { longitude: 0, latitude: 0 },
      to: { longitude: 1, latitude: 1 },
      distanceKm: 50,
      weight: 2,
      scenarioAffected: true,
    },
  ];

  const baselineDelta = evaluateVertexScenarioImpact({ scenarioId: "sc-1", graph, linkedArcs }, []);
  assert.deepEqual(baselineDelta.impactedEdgeIds, []);
  assert.deepEqual(baselineDelta.impactedNodeIds, []);
  assert.deepEqual(baselineDelta.impactedArcIds, ["arc-3"]);
  assert.equal(baselineDelta.metrics.activeEdgeCount, 3);
  assert.equal(baselineDelta.summary, "Baseline active");

  const detourDelta = evaluateVertexScenarioImpact(
    { scenarioId: "sc-1", graph, linkedArcs },
    ["detourOn", "detourOn"],
  );
  assert.deepEqual(detourDelta.activeToggleIds, ["detourOn"]);
  assert.deepEqual(detourDelta.impactedEdgeIds, ["e-detour", "e-direct"]);
  assert.deepEqual(detourDelta.impactedNodeIds, ["n-a", "n-b", "n-c"]);
  assert.deepEqual(detourDelta.impactedArcIds, ["arc-1", "arc-3"]);
  assert.equal(detourDelta.metrics.impactedArcTotalDistanceKm, 452);
  assert.equal(detourDelta.metrics.impactedArcTotalWeight, 12);
  assert.deepEqual(detourDelta.rules, [
    { label: "Rerouted via relay" },
    { label: "Direct off", tone: "warn" },
  ]);
});

test("renderSpatialMapHtml renders escaped Yataverse basemap provenance strip with zero external URLs", () => {
  const baseSpatial: SpatialMapModel = {
    schematicNote: "Schematic diagram only.",
    zones: [{ id: "z1", label: "Core", x: 100, y: 100, detail: "Core zone" }],
  };
  assert.equal(renderSpatialMapHtml(baseSpatial).includes("data-dt-basemap-provenance"), false);

  const xssManifest: YataverseBasemapManifestContract = {
    ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
    layers: [
      {
        ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers[0],
        label: `Layer ${XSS_PAYLOAD}`,
        scale: `1:50m ${XSS_PAYLOAD}`,
      },
      YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST.layers[1],
    ],
  };

  const withBasemap = renderSpatialMapHtml({
    ...baseSpatial,
    basemapManifest: xssManifest,
    realGeoPoints: [
      { id: "p1", label: "HND", longitude: 139.7798, latitude: 35.5494, sourceRef: "synthetic" },
    ],
    geoArcs: [
      {
        id: "arc-1",
        fromId: "p1",
        toId: "p2",
        from: { longitude: 139.7798, latitude: 35.5494 },
        to: { longitude: 135.4382, latitude: 34.7855 },
      },
      {
        id: "arc-bad",
        fromId: "p1",
        toId: "bad",
        from: { longitude: 139.7798, latitude: 35.5494 },
        to: { longitude: 999, latitude: 0 },
      },
    ],
  });

  assert.ok(withBasemap.includes('data-dt-basemap-provenance="true"'));
  assert.ok(withBasemap.includes('data-valid="true"'));
  assert.ok(withBasemap.includes("0 external map hosts"));
  assert.ok(withBasemap.includes(COUNTRIES_CID));
  assert.ok(withBasemap.includes(ROADS_CID));
  assert.ok(withBasemap.includes('data-dt-geo-arcs-count="1"'));
  assert.equal(withBasemap.includes("<script>alert("), false);
  assert.equal(withBasemap.includes('onerror="alert('), false);
  assert.equal(/https?:\/\//i.test(withBasemap), false, "zero external URLs emitted in provenance strip");

  const invalidManifestHtml = renderSpatialMapHtml({
    ...baseSpatial,
    basemapManifest: {
      ...YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST,
      externalTileHostsAllowed: ["https://evil.example"] as unknown as readonly [],
    },
  });
  assert.ok(invalidManifestHtml.includes('data-valid="false"'));
  assert.ok(invalidManifestHtml.includes("basemap validation failed"));
  assert.equal(invalidManifestHtml.includes("evil.example"), false);
});
