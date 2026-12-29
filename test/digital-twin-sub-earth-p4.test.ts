import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveUnifiedScaleFromZoomSpan,
  validateSubEarthTileManifest,
  selectSubEarthTilesForFrustum,
  evaluateStreetViewPiiGate,
  traverseStreetObjectOntology,
  evaluateStreetComplianceWhatIf,
  type SubEarthSpatialManifestContract,
  type SubEarthSpatialTilePin,
  type StreetOntologyNode,
  type StreetOntologyEdge,
} from "../src/digital-twin-views/sub-earth.ts";

const GOOD_SHA = "a".repeat(64);

function makeTile(overrides: Partial<SubEarthSpatialTilePin> = {}): SubEarthSpatialTilePin {
  return {
    id: "tile-001", scaleId: "L-1", kind: "geometry-3d",
    url: "/ipfs/QmTest", compressedSha256: GOOD_SHA, rawSha256: GOOD_SHA,
    bbox: { minLon: 139.7, minLat: 35.6, maxLon: 139.8, maxLat: 35.7 },
    h3Resolution: 12, commercialOk: true, licenseVerified: true,
    piiGateStatus: "redacted-verified",
    ...overrides,
  } as SubEarthSpatialTilePin;
}

test("resolveUnifiedScaleFromZoomSpan: hysteresis hold near boundary", () => {
  // L-1 range [0.3, 2.3], at 0.35 log10 (within 0.18 hysteresis of low boundary)
  const r = resolveUnifiedScaleFromZoomSpan("L-2", Math.pow(10, 0.35));
  assert.equal(r.changed, false);
  assert.equal(r.reason, "hysteresis-hold");
});

test("resolveUnifiedScaleFromZoomSpan: crosses threshold into L-1", () => {
  // 100km span = ~2.0 log10, inside L-1 [0.3, 2.3]
  const r = resolveUnifiedScaleFromZoomSpan("earth", Math.pow(10, 2.0));
  assert.equal(r.changed, true);
  assert.equal(r.targetScaleId, "L-1");
});

test("resolveUnifiedScaleFromZoomSpan: stays within-scale", () => {
  const r = resolveUnifiedScaleFromZoomSpan("L-2", Math.pow(10, 0.0));
  assert.equal(r.changed, false);
  assert.equal(r.reason, "within-scale");
});

test("resolveUnifiedScaleFromZoomSpan: rejects invalid inputs", () => {
  assert.equal(resolveUnifiedScaleFromZoomSpan("L-1", NaN).reason, "invalid-input");
  assert.equal(resolveUnifiedScaleFromZoomSpan("L-1", -5).reason, "invalid-input");
  assert.equal(resolveUnifiedScaleFromZoomSpan("unknown" as any, 100).reason, "invalid-input");
});

test("resolveUnifiedScaleFromZoomSpan: handles all 9 levels", () => {
  const levels: [string, number][] = [
    ["L-4", -5.0], ["L-3", -1.5], ["L-2", 0.0], ["L-1", 1.5],
    ["earth", 3.5], ["earth-moon", 5.0], ["solar-system", 8.0],
    ["milky-way", 14.0], ["cosmos", 25.0],
  ];
  for (const [scale, logKm] of levels) {
    const r = resolveUnifiedScaleFromZoomSpan(scale as any, Math.pow(10, logKm));
    assert.equal(r.reason, "within-scale", `${scale} at log10=${logKm}`);
  }
});

test("validateSubEarthTileManifest: accepts valid manifest", () => {
  const m: SubEarthSpatialManifestContract = {
    schemaVersion: "yataverse.sub-earth-tiles-manifest.v1",
    externalTileHostsAllowed: [],
    tiles: [makeTile()],
  };
  assert.equal(validateSubEarthTileManifest(m).valid, true);
});

test("validateSubEarthTileManifest: rejects wrong schemaVersion", () => {
  const m = { schemaVersion: "wrong", externalTileHostsAllowed: [], tiles: [] };
  assert.equal(validateSubEarthTileManifest(m).valid, false);
});

test("validateSubEarthTileManifest: rejects external tile hosts", () => {
  const m = { schemaVersion: "yataverse.sub-earth-tiles-manifest.v1", externalTileHostsAllowed: ["https://evil.com"], tiles: [] };
  assert.equal(validateSubEarthTileManifest(m).valid, false);
});

test("validateSubEarthTileManifest: rejects bad url, sha256, license, commercialOk", () => {
  const bad = makeTile({ url: "http://evil.com/file", compressedSha256: "nothex", licenseVerified: false, commercialOk: false });
  const m: SubEarthSpatialManifestContract = {
    schemaVersion: "yataverse.sub-earth-tiles-manifest.v1",
    externalTileHostsAllowed: [],
    tiles: [bad],
  };
  const result = validateSubEarthTileManifest(m);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("tile[0]-invalid-url"));
  assert.ok(result.errors.includes("tile[0]-bad-compressedSha256"));
  assert.ok(result.errors.includes("tile[0]-licenseVerified-false"));
  assert.ok(result.errors.includes("tile[0]-commercialOk-false"));
});

test("validateSubEarthTileManifest: rejects inverted bbox", () => {
  const bad = makeTile({ bbox: { minLon: 140, minLat: 35, maxLon: 139, maxLat: 36 } });
  const m: SubEarthSpatialManifestContract = {
    schemaVersion: "yataverse.sub-earth-tiles-manifest.v1",
    externalTileHostsAllowed: [],
    tiles: [bad],
  };
  assert.equal(validateSubEarthTileManifest(m).valid, false);
});

test("selectSubEarthTilesForFrustum: returns 0 tiles for cosmic scale", () => {
  const manifest: SubEarthSpatialManifestContract = {
    schemaVersion: "yataverse.sub-earth-tiles-manifest.v1",
    externalTileHostsAllowed: [],
    tiles: [makeTile({ id: "t-geo-L1", scaleId: "L-1" }), makeTile({ id: "t-geo-L2", scaleId: "L-2" })],
  };
  const viewport = { minLon: 139.5, minLat: 35.4, maxLon: 140.0, maxLat: 35.8 };
  const r = selectSubEarthTilesForFrustum(manifest, "earth", viewport);
  assert.equal(r.activeTiles.length, 0);
});

test("selectSubEarthTilesForFrustum: L-1 returns only matching geometry tiles", () => {
  const manifest: SubEarthSpatialManifestContract = {
    schemaVersion: "yataverse.sub-earth-tiles-manifest.v1",
    externalTileHostsAllowed: [],
    tiles: [
      makeTile({ id: "t-geo-L1", scaleId: "L-1" }),
      makeTile({ id: "t-geo-L2", scaleId: "L-2" }),
      makeTile({ id: "t-sem-L1", scaleId: "L-1", kind: "semantic-graph" }),
    ],
  };
  const viewport = { minLon: 139.5, minLat: 35.4, maxLon: 140.0, maxLat: 35.8 };
  const r = selectSubEarthTilesForFrustum(manifest, "L-1", viewport, false);
  assert.equal(r.activeTiles.length, 1);
  assert.equal(r.activeTiles[0].id, "t-geo-L1");
});

test("selectSubEarthTilesForFrustum: includes semantic graph when requested", () => {
  const manifest: SubEarthSpatialManifestContract = {
    schemaVersion: "yataverse.sub-earth-tiles-manifest.v1",
    externalTileHostsAllowed: [],
    tiles: [
      makeTile({ id: "t-geo-L1", scaleId: "L-1" }),
      makeTile({ id: "t-sem-L1", scaleId: "L-1", kind: "semantic-graph" }),
    ],
  };
  const viewport = { minLon: 139.5, minLat: 35.4, maxLon: 140.0, maxLat: 35.8 };
  const r = selectSubEarthTilesForFrustum(manifest, "L-1", viewport, true);
  const ids = r.activeTiles.map((t) => t.id);
  assert.ok(ids.includes("t-geo-L1"));
  assert.ok(ids.includes("t-sem-L1"));
});

test("evaluateStreetViewPiiGate: admits fully redacted tile", () => {
  const r = evaluateStreetViewPiiGate({
    tilePin: makeTile(), containsPersonalOwnerPii: false,
    facesRedacted: true, platesRedacted: true,
  });
  assert.equal(r.admitted, true);
});

test("evaluateStreetViewPiiGate: rejects when PII detected", () => {
  const r = evaluateStreetViewPiiGate({
    tilePin: makeTile(), containsPersonalOwnerPii: true,
    facesRedacted: true, platesRedacted: true,
  });
  assert.equal(r.admitted, false);
  assert.equal(r.piiGateStatus, "rejected-pii-gate");
});

test("evaluateStreetViewPiiGate: rejects unverified license", () => {
  const r = evaluateStreetViewPiiGate({
    tilePin: makeTile({ licenseVerified: false }), containsPersonalOwnerPii: false,
    facesRedacted: true, platesRedacted: true,
  });
  assert.equal(r.admitted, false);
});

test("evaluateStreetViewPiiGate: admits metadata-only without face data", () => {
  const r = evaluateStreetViewPiiGate({
    tilePin: makeTile({ piiGateStatus: "metadata-only" }),
    containsPersonalOwnerPii: false, facesRedacted: false, platesRedacted: false,
  });
  assert.equal(r.admitted, true);
  assert.equal(r.piiGateStatus, "metadata-only");
});

// Shared ontology graph: Tokyo construction → procurement → UNSPSC → corporate → Road Traffic Act
const ontologyNodes: readonly StreetOntologyNode[] = [
  { rid: "R1", label: "Tokyo Station", domain: "space-3d", epistemicStatus: "observed" },
  { rid: "R2", label: "Shinjuku Construction Co", domain: "construction", epistemicStatus: "observed" },
  { rid: "R3", label: "UNSPSC Steel", domain: "commodity-unspsc", epistemicStatus: "hypothesis" },
  { rid: "R4", label: "Mitsui Corp", domain: "corporate", epistemicStatus: "observed" },
  { rid: "R5", label: "Road Traffic Act", domain: "legal-statute", epistemicStatus: "observed" },
  { rid: "R6", label: "Procurement Platform", domain: "procurement", epistemicStatus: "hypothesis" },
  { rid: "R7", label: "Municipal Bureau", domain: "corporate", epistemicStatus: "observed" },
] as const;

const ontologyEdges: readonly StreetOntologyEdge[] = [
  { sourceRid: "R1", targetRid: "R2", edgeDomain: "construction" },
  { sourceRid: "R2", targetRid: "R3", edgeDomain: "commodity-unspsc" },
  { sourceRid: "R3", targetRid: "R4", edgeDomain: "corporate" },
  { sourceRid: "R4", targetRid: "R5", edgeDomain: "legal-statute" },
  { sourceRid: "R2", targetRid: "R6", edgeDomain: "procurement" },
  { sourceRid: "R7", targetRid: "R4", edgeDomain: "corporate" },
] as const;

test("traverseStreetObjectOntology: 7-hop Tokyo traversal covers all domains", () => {
  const r = traverseStreetObjectOntology("R1", ontologyNodes, ontologyEdges, 7);
  assert.ok(r.hopCount <= 7);
  for (const d of ["space-3d", "construction", "commodity-unspsc", "corporate", "legal-statute", "procurement"] as const) {
    assert.ok(r.domainsReached.includes(d), `missing domain: ${d}`);
  }
});

test("traverseStreetObjectOntology: never promotes hypothesis to observed", () => {
  const r = traverseStreetObjectOntology("R1", ontologyNodes, ontologyEdges, 7);
  // R3 and R6 are hypothesis; R4, R5, R7 are observed
  assert.equal(r.hypothesisCount, 2);
  assert.equal(r.observedCount + r.hypothesisCount, ontologyNodes.length);
});

test("traverseStreetObjectOntology: 1-hop only reaches immediate neighbors", () => {
  const r = traverseStreetObjectOntology("R1", ontologyNodes, ontologyEdges, 1);
  assert.equal(r.hopCount, 1);
  assert.ok(r.domainsReached.includes("construction"));
  assert.ok(!r.domainsReached.includes("legal-statute"));
});

test("evaluateStreetComplianceWhatIf: proposalOnly true, grantsAuthority false", () => {
  const r = evaluateStreetComplianceWhatIf({
    shockKind: "roadwork-lane-closure",
    affectedRids: ["R1"], nodes: ontologyNodes, edges: ontologyEdges, maxHops: 5,
  });
  assert.equal(r.proposalOnly, true);
  assert.equal(r.grantsAuthority, false);
});

test("evaluateStreetComplianceWhatIf: computes 5-hop decay scores", () => {
  const r = evaluateStreetComplianceWhatIf({
    shockKind: "roadwork-lane-closure",
    affectedRids: ["R1"], nodes: ontologyNodes, edges: ontologyEdges, maxHops: 5,
  });
  assert.equal(r.stressScoreByRid["R1"], 1);
  assert.ok(Math.abs(r.stressScoreByRid["R2"] - 0.72) < 0.01);
  assert.ok(Math.abs(r.stressScoreByRid["R3"] - 0.72 * 0.72) < 0.01);
});

test("evaluateStreetComplianceWhatIf: extracts governing statutes and corporates", () => {
  const r = evaluateStreetComplianceWhatIf({
    shockKind: "permit-expiry-audit",
    affectedRids: ["R2"], nodes: ontologyNodes, edges: ontologyEdges, maxHops: 7,
  });
  assert.ok(r.governingStatutes.includes("Road Traffic Act"));
  assert.ok(r.impactedCorporates.includes("Mitsui Corp"));
});

test("evaluateStreetComplianceWhatIf: handles empty graph gracefully", () => {
  const r = evaluateStreetComplianceWhatIf({
    shockKind: "supplier-material-halt",
    affectedRids: [], nodes: [], edges: [], maxHops: 5,
  });
  assert.equal(r.proposalOnly, true);
  assert.equal(r.summary, "shock=supplier-material-halt nodes=0 statutes=0 corporates=0 commodities=0");
});
