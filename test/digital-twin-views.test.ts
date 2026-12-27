import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  DIGITAL_TWIN_STYLES,
  computeQuiverBarPercent,
  computeQuiverScaleMax,
  computeQuiverStackedRatios,
  createDigitalTwinAdapter,
  createDigitalTwinClientScript,
  defaultWorkshopGateState,
  escapeAttr,
  escapeHtml,
  evaluateVertexGraphState,
  extractRealGeoPoints,
  filterObjectExplorerRecords,
  fromOsdkRows,
  fromOsdkRowsToQuiverSeries,
  fromOsdkSqlResultToCell,
  isVertexEdgeActive,
  mountDigitalTwin,
  renderDigitalTwinShellHtml,
  renderDigitalTwinStandaloneDocument,
  renderObjectExplorerHtml,
  renderQuiverMetricsHtml,
  renderSpatialMapHtml,
  renderVertexGraphHtml,
  renderWorkshopSqlHtml,
  safeHref,
  serializeSafeJsonForScript,
  type DigitalTwinShellSpec,
  type ObjectExplorerModel,
  type QuiverMetricsModel,
  type SpatialMapModel,
  type VertexGraphModel,
  type WorkshopSqlModel,
} from "@itonami/series-app/digital-twin-views";

const PKG_DIR = fileURLToPath(new URL("../src/digital-twin-views/", import.meta.url));
const XSS_TEXT = `<script>alert(1)</script><img src=x onerror="alert(2)">' onmouseover='alert(3)`;
const XSS_SCRIPT_BREAK = `</script><img src=x onerror="alert(9)">`;

function makeSampleExplorer(): ObjectExplorerModel {
  return {
    title: "Case Registry",
    description: "Synthetic unit-test records with zero PII.",
    searchPlaceholder: "Search synthetic cases",
    emptyMessage: "No matching items.",
    detailHeading: "Record Details",
    facets: [
      { key: "agency", label: "Agency" },
      { key: "status", label: "Status" },
    ],
    records: [
      {
        id: "rec-1",
        title: "Case Alpha",
        subtitle: "Synthetic jurisdiction A",
        summary: "Baseline intake record",
        badge: { label: "active", tone: "ok" },
        facets: { agency: "example-a", status: "open" },
        previewFields: [{ key: "owner", label: "Owner", value: "Unit 1" }],
        fields: [
          { key: "owner", label: "Owner", value: "Unit 1", mono: true },
          { key: "doc", label: "Reference", value: "Spec", url: "https://example.com/spec" },
          { key: "local", label: "Section", value: "Jump", url: "/docs/a" },
          { key: "anchor", label: "Anchor", value: "Top", url: "#top" },
        ],
      },
      {
        id: "rec-2",
        title: "Case Beta",
        subtitle: "Synthetic jurisdiction B",
        summary: XSS_TEXT,
        badge: { label: "review", tone: "warn" },
        facets: { agency: "example-b", status: "pending" },
        fields: [
          { key: "owner", label: "Owner", value: "Unit 2" },
          { key: "badJs", label: "BadJS", value: "Click JS", url: "javascript:alert(1)" },
          { key: "badData", label: "BadData", value: "Click Data", url: "data:text/html,<script>alert(1)</script>" },
          { key: "badProtoRel", label: "BadProto", value: "Click PR", url: "//evil.example/payload" },
          { key: "badCtrl", label: "BadCtrl", value: "Click Ctrl", url: "java\tscript:alert(1)" },
          { key: "badHttp", label: "BadHttp", value: "Click Http", url: "http://example.com/insecure" },
          { key: "rawText", label: "Raw", value: XSS_SCRIPT_BREAK, badge: "danger" },
        ],
      },
      {
        id: "rec-3",
        title: "Case Gamma",
        facets: { agency: "example-a", status: "closed" },
        fields: [{ key: "tags", label: "Tags", value: "archived, verified" }],
      },
    ],
  };
}

function makeSampleVertex(): VertexGraphModel {
  return {
    title: "Decision Power Graph",
    description: "Synthetic routing and veto rules.",
    nodes: [
      { id: "n1", x: 20, y: 120, w: 140, h: 60, title: "Intake", subtitle: "Tier 0", tone: "default" },
      { id: "n2", x: 280, y: 40, w: 160, h: 60, title: "Veto Gate", subtitle: "Hard Stop", tone: "danger" },
      { id: "n3", x: 280, y: 200, w: 160, h: 60, title: "Review Board", subtitle: "Procedural", tone: "warn" },
      { id: "n4", x: 560, y: 120, w: 140, h: 60, title: "Resolution", subtitle: "Outcome", tone: "ok" },
    ],
    edges: [
      { id: "e-veto", from: "n1", to: "n2", label: "Blocks", kind: "veto", strength: "hard-veto", conditionKey: "vetoOn" },
      { id: "e-bind", from: "n1", to: "n4", label: "Direct", kind: "route", strength: "binding", conditionKey: "!vetoOn" },
      { id: "e-proc", from: "n2", to: "n3", label: "Appeal", kind: "review", strength: "procedural", conditionKey: "appealOn" },
      { id: "e-soft", from: "n3", to: "n4", label: "Advisory", kind: "note", strength: "soft" },
    ],
    whatIfToggles: [
      { id: "vetoOn", label: "Hard veto active", defaultOn: true },
      { id: "appealOn", label: "Appeal path enabled", defaultOn: false },
    ],
    resolveExplanation(activeToggleIds) {
      const hasVeto = activeToggleIds.includes("vetoOn");
      const hasAppeal = activeToggleIds.includes("appealOn");
      const rules = [];
      if (hasVeto) rules.push({ label: "Veto", detail: "Direct path blocked.", tone: "danger" as const });
      else rules.push({ label: "Direct", detail: "Binding route open.", tone: "ok" as const });
      if (hasAppeal) rules.push("Appeal escalation enabled.");
      return {
        summary: hasVeto ? "Veto holds final approval." : "No active veto.",
        rules,
      };
    },
  };
}

function makeSampleSpatial(): SpatialMapModel {
  return {
    title: "Schematic Zone Map",
    description: "Abstract node layout only.",
    schematicNote: "Schematic diagram only — coordinates are layout positions, not real geographic lat/lng.",
    zones: [
      {
        id: "z-core",
        label: "Core",
        sublabel: "Hub",
        x: 200,
        y: 160,
        r: 36,
        tone: "ok",
        detail: "Primary processing hub",
        metrics: [{ label: "Slots", value: "4" }],
      },
      {
        id: "z-edge",
        label: "Edge",
        sublabel: "Relay",
        x: 480,
        y: 160,
        r: 30,
        tone: "warn",
        detail: "Secondary intake relay",
      },
    ],
    links: [{ from: "z-core", to: "z-edge", label: "sync", tone: "ok" }],
    regions: [
      { id: "r-1", code: "R1", label: "North Sector", status: "covered", inBaseline: true, count: 12, detail: "Verified coverage" },
      { id: "r-2", code: "R2", label: "East Sector", status: "partial", inBaseline: false, count: 4, detail: "Partial samples" },
      { id: "r-3", code: "R3", label: "West Sector", status: "pending", detail: "Queued" },
      { id: "r-4", code: "R4", label: "South Sector", status: "unknown", detail: "Unmeasured" },
    ],
    realGeoPoints: [
      { id: "gp-1", label: "Verified station", longitude: 139.7671, latitude: 35.6812, sourceRef: "synthetic-fixture" },
      { id: "gp-bad", label: "Out of range", longitude: 999, latitude: 40, sourceRef: "invalid-fixture" },
    ],
  };
}

function makeSampleQuiver(): QuiverMetricsModel {
  return {
    title: "Coverage & Latency Metrics",
    barSeries: [
      {
        id: "lat",
        title: "Latency P95",
        referenceLine: { value: 120, label: "SLO", tone: "danger" },
        items: [
          { label: "Node A", value: 60, unit: "ms", tone: "ok" },
          { label: "Node B", value: 100, unit: "ms", tone: "warn" },
        ],
      },
    ],
    timelineTitle: "Daily Throughput",
    timelineReferenceLine: { value: 50, label: "Target", tone: "ok" },
    timelineBars: [
      { label: "Day 1", value: 40, unit: "ops", tone: "default" },
      { label: "Day 2", value: 60, unit: "ops", tone: "ok" },
    ],
    stackedTitle: "Readiness Breakdown",
    stackedProgress: [
      {
        label: "Cohort A",
        denominator: 10,
        segments: [
          { label: "Done", value: 6, tone: "ok" },
          { label: "Pending", value: 4, tone: "warn" },
        ],
      },
      {
        label: "Overflow Cohort",
        denominator: 10,
        segments: [
          { label: "Alpha", value: 8, tone: "ok" },
          { label: "Beta", value: 7, tone: "danger" },
        ],
      },
      {
        label: "Zero Denom",
        denominator: 0,
        segments: [{ label: "Done", value: 3, tone: "ok" }],
      },
    ],
  };
}

function makeSampleWorkshop(): WorkshopSqlModel {
  return {
    title: "Gate Checklist & SQL Notebook",
    zeroPiiNotice: "Zero-PII synthetic evaluation controls only.",
    selects: [
      {
        id: "mode",
        label: "Mode",
        defaultValue: "strict",
        options: [
          { value: "strict", label: "Strict" },
          { value: "draft", label: "Draft" },
        ],
      },
    ],
    toggles: [
      { id: "verified", label: "Evidence verified", defaultOn: false },
      { id: "reviewed", label: "Peer reviewed", defaultOn: true },
    ],
    evaluate(state) {
      const blockers: string[] = [];
      const warnings: string[] = [];
      const passed: string[] = [];
      if (state.toggles.verified) passed.push("Evidence hash verified");
      else if (state.selects.mode === "strict") blockers.push("Missing evidence verification");
      else warnings.push("Draft without evidence verification");
      if (state.toggles.reviewed) passed.push("Peer review completed");
      else warnings.push("Pending peer review");
      const tone = blockers.length > 0 ? "danger" : warnings.length > 0 ? "warn" : "ok";
      return {
        outcome: blockers.length > 0 ? "Hold" : warnings.length > 0 ? "Proceed with warning" : "Approved",
        tone,
        blockers,
        warnings,
        passed,
        metadata: { mode: state.selects.mode, blockerCount: blockers.length },
      };
    },
    sqlCells: [
      {
        id: "c1",
        title: "Summary counts",
        sql: "SELECT sector, count(*) AS n FROM synthetic_records GROUP BY sector;",
        columns: ["sector", "note"],
        rows: [
          ["north", "ok"],
          ["xss", XSS_TEXT],
        ],
        async execute() {
          return {
            columns: ["sector", "status"],
            rows: [
              ["executed", "<script>alert(7)</script>"],
              ["ok", "ready"],
            ],
            durationMs: 12.4,
            note: "live fixture",
          };
        },
      },
      {
        id: "c2",
        title: "Empty probe",
        sql: "SELECT id FROM synthetic_records WHERE 1 = 0;",
        columns: ["id"],
        rows: [],
      },
      {
        id: "c3",
        title: "Third cell",
        sql: "SELECT 'gamma' AS label;",
        columns: ["label"],
        rows: [["gamma"]],
      },
    ],
  };
}

function makeFullSpec(themePreset: DigitalTwinShellSpec["themePreset"] = "sumi-washi"): DigitalTwinShellSpec {
  return {
    title: `Digital Twin Spec ${XSS_SCRIPT_BREAK}`,
    subtitle: "Five reusable Foundry/OSDK patterns",
    version: "v1.0.0",
    themePreset,
    kpis: [
      { label: "Records", value: "3", tone: "ok", mono: true },
      { label: "Regions", value: "4", sublabel: "1 covered", tone: "warn" },
    ],
    notices: [{ title: "Synthetic", text: "Test fixture only.", tone: "default" }],
    defaultTabId: "explorer",
    tabs: [
      { id: "explorer", label: "Explorer", kind: "object-explorer", model: makeSampleExplorer() },
      { id: "vertex", label: "Vertex", kind: "vertex-graph", model: makeSampleVertex() },
      { id: "spatial", label: "Spatial", kind: "spatial-map", model: makeSampleSpatial() },
      { id: "quiver", label: "Quiver", kind: "quiver-metrics", model: makeSampleQuiver() },
      { id: "workshop", label: "Workshop", kind: "workshop-sql", model: makeSampleWorkshop() },
    ],
  };
}

test("escape helpers and strict safeHref allowlist neutralize XSS vectors", () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  assert.equal(escapeAttr("`\"'<>&"), "&#96;&quot;&#39;&lt;&gt;&amp;");
  assert.equal(safeHref("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(safeHref("/relative/path"), "/relative/path");
  assert.equal(safeHref("#section-1"), "#section-1");

  for (const bad of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.example/path",
    "http://example.com/plain",
    ["https://", "user", ":", "pass", "@example.com/sample"].join(""),
    "ftp://example.com/file",
    "relative-no-slash.html",
    "",
    null,
    undefined,
  ]) {
    assert.equal(safeHref(bad), null, `expected safeHref to reject: ${String(bad)}`);
  }

  const serialized = serializeSafeJsonForScript({ payload: XSS_SCRIPT_BREAK, amp: "a&b" });
  assert.equal(serialized.includes("</script>"), false);
  assert.ok(serialized.includes("\\u003c/script\\u003e"));
  assert.ok(serialized.includes("\\u0026"));
});

test("all five renderers, shell, and standalone document emit scoped markup with zero external URLs or XSS leaks", () => {
  const explorerHtml = renderObjectExplorerHtml(makeSampleExplorer(), { themePreset: "sumi-washi" });
  const vertexHtml = renderVertexGraphHtml(makeSampleVertex(), { themePreset: "orca" });
  const spatialHtml = renderSpatialMapHtml(makeSampleSpatial(), { themePreset: "auto" });
  const quiverHtml = renderQuiverMetricsHtml(makeSampleQuiver(), { includeStyles: true });
  const workshopHtml = renderWorkshopSqlHtml(makeSampleWorkshop());
  const shellHtml = renderDigitalTwinShellHtml(makeFullSpec("sumi-washi"));
  const standalone = renderDigitalTwinStandaloneDocument(makeFullSpec("orca"), {
    idPrefix: "test-dt",
    lang: "en",
  });

  for (const [name, html] of [
    ["explorer", explorerHtml],
    ["vertex", vertexHtml],
    ["spatial", spatialHtml],
    ["quiver", quiverHtml],
    ["workshop", workshopHtml],
    ["shell", shellHtml],
    ["standalone", standalone],
  ] as const) {
    assert.ok(html.includes("itn-dt-"), `${name} uses scoped .itn-dt-* classes`);
    assert.equal(html.includes("<script>alert("), false, `${name} blocks raw script injection`);
    assert.equal(html.includes('onerror="alert('), false, `${name} blocks raw event handler injection`);
    assert.equal(html.includes("javascript:alert("), false, `${name} blocks javascript: href`);
    assert.equal(html.includes("data:text/html"), false, `${name} blocks data: href`);
    assert.equal(html.includes('href="//evil.example'), false, `${name} blocks protocol-relative href`);
    assert.equal(/<script[^>]+src=/i.test(html), false, `${name} has zero external script src`);
    assert.equal(/<link[^>]+rel=["']?stylesheet/i.test(html), false, `${name} has zero external stylesheet links`);
    assert.equal(/cdn\.jsdelivr|unpkg\.com|fonts\.googleapis|cdnjs\.cloudflare/i.test(html), false, `${name} has zero CDN references`);
  }

  assert.ok(explorerHtml.includes('href="https://example.com/spec"'));
  assert.ok(explorerHtml.includes('href="/docs/a"'));
  assert.ok(explorerHtml.includes('href="#top"'));
  assert.ok(standalone.startsWith("<!doctype html>"));
  assert.ok(standalone.includes("itn-dt-orca"));
  assert.ok(standalone.includes("\\u003c/script\\u003e"));
  assert.equal((standalone.match(/<\/script>/gi) ?? []).length, 2, "only the two real closing script tags exist");

  // Strict Unicode hygiene: no replacement characters or Hangul
  assert.equal(standalone.includes("\uFFFD"), false, "zero U+FFFD replacement chars");
  assert.equal(/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/.test(standalone), false, "zero Hangul characters");
});

test("CSS scoping, 3-target theming, zero innerHTML, and zero .sh/.mjs files", () => {
  assert.equal(/:root\b/.test(DIGITAL_TWIN_STYLES), false, "never redefines :root");
  assert.equal(/(^|[}\s])(?:html|body)\s*[{,]/m.test(DIGITAL_TWIN_STYLES), false, "never styles global html/body");
  assert.equal(/\b100d?vh\b/i.test(DIGITAL_TWIN_STYLES), false, "never uses 100vh/100dvh");
  assert.equal(/@import\b|https?:\/\//i.test(DIGITAL_TWIN_STYLES), false, "no external CSS imports or URLs");

  // Sumi & Washi palette tokens
  assert.ok(DIGITAL_TWIN_STYLES.includes(".itn-dt-sumi-washi"));
  assert.ok(DIGITAL_TWIN_STYLES.includes("#f7f5f0"));
  assert.ok(DIGITAL_TWIN_STYLES.includes("#161614"));
  assert.ok(DIGITAL_TWIN_STYLES.includes("#b93815"));

  // Orca inline visual variables with browser fallbacks
  for (const tok of [
    "--background",
    "--foreground",
    "--card",
    "--muted",
    "--border",
    "--primary",
    "--chart-1",
    "--chart-2",
    "--chart-3",
    "--chart-4",
    "--chart-5",
    "--radius",
    "--font-sans",
    "--font-mono",
  ]) {
    assert.ok(DIGITAL_TWIN_STYLES.includes(`var(${tok},`), `binds Orca token ${tok} with fallback`);
  }

  const files = readdirSync(PKG_DIR);
  assert.ok(files.length >= 7);
  for (const file of files) {
    assert.equal(/\.(sh|mjs)$/i.test(file), false, `no .sh/.mjs files: ${file}`);
    const content = readFileSync(join(PKG_DIR, file), "utf8");
    assert.equal(/\.innerHTML\s*=|dangerouslySetInnerHTML/.test(content), false, `zero innerHTML in ${file}`);
  }
});

test("pattern pure logic: filtering, Vertex toggles, Spatial schematic/geo hook, Quiver math, Workshop gate", () => {
  const explorer = makeSampleExplorer();
  assert.equal(filterObjectExplorerRecords(explorer, "").length, 3);
  assert.equal(filterObjectExplorerRecords(explorer, "", { agency: "example-a" }).length, 2);
  assert.equal(filterObjectExplorerRecords(explorer, "beta", { agency: "example-b", status: "pending" }).length, 1);
  assert.equal(filterObjectExplorerRecords(explorer, "missing-token").length, 0);

  const vertex = makeSampleVertex();
  assert.equal(isVertexEdgeActive(vertex.edges[0], new Set(["vetoOn"])), true);
  assert.equal(isVertexEdgeActive(vertex.edges[1], new Set(["vetoOn"])), false);
  assert.equal(isVertexEdgeActive(vertex.edges[1], new Set()), true);
  assert.equal(isVertexEdgeActive(vertex.edges[3], new Set()), true);
  const vState = evaluateVertexGraphState(vertex, ["appealOn"]);
  assert.deepEqual(vState.activeEdgeIds, ["e-bind", "e-proc", "e-soft"]);
  assert.equal(vState.explanation.summary, "No active veto.");

  const spatial = makeSampleSpatial();
  const spatialHtml = renderSpatialMapHtml(spatial);
  assert.ok(spatialHtml.includes(spatial.schematicNote));
  assert.ok(spatialHtml.includes('data-in-baseline="true"'));
  assert.equal(extractRealGeoPoints(spatial).length, 1, "filters out out-of-range latitude/longitude");

  const quiver = makeSampleQuiver();
  assert.equal(computeQuiverScaleMax([60, 100], 120), 120);
  assert.equal(computeQuiverScaleMax([60, 100], 120, 200), 200);
  assert.equal(computeQuiverBarPercent(60, 120), 50);
  assert.equal(computeQuiverBarPercent(150, 100), 100);
  const overflow = computeQuiverStackedRatios(quiver.stackedProgress![1]);
  assert.equal(overflow.overflowed, true);
  const renderedSum = overflow.segments.reduce((acc, s) => acc + s.renderedPercent, 0);
  assert.ok(renderedSum <= 100.0001, "overflowed stacked widths cap at 100%");
  const zeroDenom = computeQuiverStackedRatios(quiver.stackedProgress![2]);
  assert.equal(zeroDenom.denominatorValid, false);
  assert.equal(zeroDenom.totalRawPercent, 0);

  const workshop = makeSampleWorkshop();
  const defState = defaultWorkshopGateState(workshop);
  assert.equal(workshop.evaluate(defState).tone, "danger");
  assert.equal(workshop.evaluate({ selects: { mode: "strict" }, toggles: { verified: true, reviewed: true } }).tone, "ok");
  const wsHtml = renderWorkshopSqlHtml(workshop);
  assert.ok(wsHtml.includes("[01] Summary counts"));
  assert.ok(wsHtml.includes("[02] Empty probe"));
  assert.ok(wsHtml.includes("[03] Third cell"));
});

test("mountDigitalTwin hydrates all five patterns interactively in JSDOM", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='app'></div></body></html>", {
    url: "https://digital-twin.itonami.example/",
  });
  const container = dom.window.document.getElementById("app")!;
  const visitedTabs: string[] = [];
  const handle = mountDigitalTwin(container, makeFullSpec("sumi-washi"), {
    onTabChange(id) {
      visitedTabs.push(id);
    },
  });

  try {
    // 1. Object Explorer search + facet + selection
    const search = container.querySelector<HTMLInputElement>("[data-dt-search]")!;
    search.value = "Beta";
    search.dispatchEvent(new dom.window.Event("input"));
    assert.equal(container.querySelector("[data-dt-count]")?.textContent, "1 / 3");
    assert.ok(container.querySelector("[data-dt-detail]")?.textContent?.includes("Case Beta"));
    assert.equal(container.querySelectorAll('[data-dt-detail] a[href^="javascript:"]').length, 0);

    // 2. Switch to Vertex tab & toggle veto off
    handle.selectTab("vertex");
    assert.equal(handle.getActiveTabId(), "vertex");
    const vetoToggle = container.querySelector<HTMLInputElement>('[data-dt-vertex-toggle="vetoOn"]')!;
    vetoToggle.checked = false;
    vetoToggle.dispatchEvent(new dom.window.Event("change"));
    assert.equal(container.querySelector('[data-dt-edge-id="e-veto"]')?.getAttribute("data-active"), "false");
    assert.equal(container.querySelector('[data-dt-edge-id="e-bind"]')?.getAttribute("data-active"), "true");
    assert.ok(container.querySelector("[data-dt-explanation]")?.textContent?.includes("No active veto."));

    // 3. Switch to Spatial tab & click zone + region
    handle.selectTab("spatial");
    container.querySelector<HTMLElement>('[data-dt-region-id="r-2"]')?.click();
    assert.ok(container.querySelector("[data-dt-spatial-detail]")?.textContent?.includes("East Sector"));
    const edgeZone = container.querySelector('[data-dt-zone-id="z-edge"]')!;
    edgeZone.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    assert.ok(container.querySelector("[data-dt-spatial-detail]")?.textContent?.includes("Secondary intake relay"));

    // 4. Switch to Workshop tab, change gate state, switch SQL cell & run async execute
    handle.selectTab("workshop");
    const verifiedToggle = container.querySelector<HTMLInputElement>('[data-dt-gate-toggle="verified"]')!;
    verifiedToggle.checked = true;
    verifiedToggle.dispatchEvent(new dom.window.Event("change"));
    assert.equal(container.querySelector("[data-dt-verdict]")?.getAttribute("data-tone"), "ok");

    container.querySelector<HTMLButtonElement>('[data-dt-sql-tab="c2"]')?.click();
    assert.equal(container.querySelector('[data-dt-sql-cell="c2"]')?.hasAttribute("hidden"), false);
    container.querySelector<HTMLButtonElement>('[data-dt-sql-tab="c1"]')?.click();
    container.querySelector<HTMLButtonElement>('[data-dt-sql-run="c1"]')?.click();

    await new Promise((r) => setTimeout(r, 20));
    const output = container.querySelector('[data-dt-sql-output="c1"]')!;
    assert.ok(output.textContent?.includes("<script>alert(7)</script>"), "escaped text rendered literally");
    assert.equal(output.querySelectorAll("script").length, 0, "zero script tags created in DOM");
    assert.deepEqual(visitedTabs, ["vertex", "spatial", "workshop"]);
  } finally {
    handle.destroy();
    dom.window.close();
  }
});

test("standalone document client script runs cleanly with zero errors in JSDOM", () => {
  const html = renderDigitalTwinStandaloneDocument(makeFullSpec("orca"), { idPrefix: "sa" });
  const errors: unknown[] = [];
  const dom = new JSDOM(html, {
    url: "https://digital-twin.itonami.example/",
    runScripts: "dangerously",
    beforeParse(win) {
      win.addEventListener("error", (ev) => errors.push(ev.error ?? ev.message));
    },
  });
  try {
    assert.ok(createDigitalTwinClientScript("sa-spec").includes("sa-spec"));
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('[data-dt-tab-trigger="workshop"]')?.click();
    assert.equal(doc.querySelector('[data-dt-tab-panel="workshop"]')?.hasAttribute("hidden"), false);

    const verified = doc.querySelector<HTMLInputElement>('[data-dt-gate-toggle="verified"]')!;
    verified.checked = true;
    verified.dispatchEvent(new dom.window.Event("change"));
    assert.equal(doc.querySelector("[data-dt-verdict]")?.getAttribute("data-tone"), "ok");

    doc.querySelector<HTMLButtonElement>('[data-dt-sql-run="c1"]')?.click();
    assert.ok(doc.querySelector('[data-dt-sql-status="c1"]')?.textContent?.includes("Snapshot replayed"));

    doc.querySelector<HTMLButtonElement>('[data-dt-tab-trigger="vertex"]')?.click();
    const veto = doc.querySelector<HTMLInputElement>('[data-dt-vertex-toggle="vetoOn"]')!;
    veto.checked = false;
    veto.dispatchEvent(new dom.window.Event("change"));
    assert.equal(doc.querySelector('[data-dt-edge-id="e-veto"]')?.getAttribute("data-active"), "false");

    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("adapters round-trip @osdk/client rows and columnar SQL results cleanly", () => {
  const osdkRows = [
    { $primaryKey: "k-1", $title: "Alpha Entity", sector: "north", score: 80, status: "active" },
    { $primaryKey: "k-2", $title: "Beta Entity", sector: "south", score: 45, status: "review" },
  ];
  const explorer = fromOsdkRows(osdkRows, {
    title: "OSDK Entities",
    facets: [{ key: "sector", label: "Sector" }],
    previewFieldKeys: ["sector", "score"],
    getBadge: (row) => ({ label: String(row.status), tone: row.status === "active" ? "ok" : "warn" }),
  });
  assert.equal(explorer.records.length, 2);
  assert.equal(explorer.records[0].id, "k-1");
  assert.equal(explorer.records[0].title, "Alpha Entity");
  assert.equal(explorer.records[0].badge?.tone, "ok");

  const sqlTable = {
    columns: ["id", "title", "value", "note"],
    rows: [
      ["s-1", "Metric One", 90, "good"],
      ["s-2", "Metric Two", 30, "low"],
    ],
  };
  const sqlExplorer = fromOsdkRows(sqlTable, { title: "SQL Entities" });
  assert.equal(sqlExplorer.records[1].id, "s-2");
  assert.equal(sqlExplorer.records[1].title, "Metric Two");

  const series = fromOsdkRowsToQuiverSeries(sqlTable, {
    title: "Scores",
    labelKey: "title",
    valueKey: "value",
    unit: "pts",
    noteKey: "note",
    referenceLine: { value: 75, label: "Pass", tone: "ok" },
  });
  assert.equal(series.items.length, 2);
  assert.equal(series.items[0].value, 90);

  const cell = fromOsdkSqlResultToCell("c-sql", "Snapshot", "SELECT * FROM t", sqlTable);
  const adapter = createDigitalTwinAdapter({
    id: "synthetic-adapter",
    toShellSpec: (rows: typeof osdkRows): DigitalTwinShellSpec => ({
      title: "Adapted Twin",
      tabs: [
        { id: "e", label: "Explorer", kind: "object-explorer", model: fromOsdkRows(rows) },
        { id: "q", label: "Quiver", kind: "quiver-metrics", model: { barSeries: [series] } },
        {
          id: "w",
          label: "Workshop",
          kind: "workshop-sql",
          model: {
            selects: [],
            toggles: [],
            evaluate: () => ({ outcome: "Ready", tone: "ok", blockers: [], warnings: [], passed: ["OK"] }),
            sqlCells: [cell],
          },
        },
      ],
    }),
  });

  const html = renderDigitalTwinShellHtml(adapter.toShellSpec(osdkRows));
  assert.ok(html.includes("Alpha Entity"));
  assert.ok(html.includes("Metric One"));
  assert.ok(html.includes("Adapted Twin"));
});
