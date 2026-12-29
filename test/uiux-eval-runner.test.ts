import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const runFile = promisify(execFile);
import { JSDOM } from "jsdom";
import {
  BROWSER_DOM_MEASURE_SCRIPT,
  CORE_VIEWPORT_PROFILES,
  STANDARD_VIEWPORT_PROFILES,
  analyzeAppDirectory,
  buildPlaywrightContextOptions,
  buildPlaywrightLaunchCandidates,
  certifyAppUiux,
  createPlaywrightAdapter,
  isLocalFoundryV2EngineFile,
  loadPlaywrightModule,
  measureResponsiveMatrix,
  parseUiuxEvalArgs,
  resolvePlaywrightPackagePath,
  resolveSystemChromiumPaths,
  runUiuxEvalCli,
  runUiuxEvaluation,
  type RuntimePageAdapter,
  type ViewportProfileSpec,
} from "@itonami/series-app/uiux-eval";

const templateDir = join(import.meta.dirname, "..", "templates", "osdk-react");

function createStubAdapter(
  measureFn: (profile: ViewportProfileSpec) => {
    scrollWidthPx?: number;
    viewportWidthPx?: number;
    minTapTargetPx?: number;
    textContrastRatio?: number;
    actionContrastRatio?: number;
    focusOutlinePx?: number;
    layoutModeObserved?: string;
    externalUrls?: string[];
    consoleErrors?: string[];
  },
): RuntimePageAdapter {
  let currentExternal: string[] = [];
  let currentErrors: string[] = [];
  return {
    resetTelemetry() {
      currentExternal = [];
      currentErrors = [];
    },
    async setViewportSize() {},
    async emulateMedia() {},
    async goto() {},
    async setRootFontScale() {},
    async measureDom(profile) {
      const m = measureFn(profile);
      currentExternal = m.externalUrls ?? [];
      currentErrors = m.consoleErrors ?? [];
      return {
        scrollWidthPx: m.scrollWidthPx ?? profile.widthPx,
        viewportWidthPx: m.viewportWidthPx ?? profile.widthPx,
        minTapTargetPx: m.minTapTargetPx ?? (profile.pointerType === "coarse" ? 48 : 44),
        textContrastRatio: m.textContrastRatio ?? 8.5,
        actionContrastRatio: m.actionContrastRatio ?? 4.8,
        focusOutlinePx: m.focusOutlinePx ?? 3,
        layoutModeObserved: m.layoutModeObserved ?? profile.viewportClass,
      };
    },
    getExternalRequestUrls() {
      return currentExternal;
    },
    getConsoleErrors() {
      return currentErrors;
    },
  };
}

test("static analyzer evaluates templates/osdk-react with zero errors and accurate OSDK metrics", () => {
  const result = analyzeAppDirectory(templateDir);
  assert.equal(result.uiStack, "osdk-react");
  assert.equal(result.osdkReactVersion, "2.107.0");
  assert.equal(result.hasOsdkProvider, true);
  assert.equal(result.hasOsdkThemeProvider, true);
  assert.equal(result.hasSemanticMain, true);
  assert.equal(result.hasLiveRegion, true);
  assert.equal(result.hasFocusVisibleRule, true);
  assert.ok(result.reactHookCount >= 1);
  assert.ok(result.reactHooksDetected.includes("useOsdkAction"));
  assert.ok(result.componentCount >= 1);

  const errors = result.findings.filter((f) => f.severity === "error");
  assert.deepEqual(errors, [], `expected zero errors on templates/osdk-react, got: ${JSON.stringify(errors)}`);
  assert.ok(
    result.findings.some((f) => f.ruleId === "osdk-foundry-v2-contract" && f.filePath === "src/mock-client.ts"),
    "flags missing fullMetadata/edits on template mock-client.ts as a warning",
  );
});

test("static analyzer catches every prohibited pattern and missing @osdk/react requirement", async () => {
  const dir = await mkdtemp(join(tmpdir(), "itonami-uiux-bad-"));
  try {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({
        name: "bad-fixture",
        dependencies: { "@osdk/react": "2.95.0", react: "18.3.1" },
      }),
    );
    await writeFile(
      join(dir, "src", "App.tsx"),
      [
        'import { Button } from "@osdk/react-components";',
        'import "./dds.css";',
        "export function BadView({ client, engine }: any) {",
        "  const rows = engine.getRows();",
        "  const p = client('Item').fetchPage();",
        "  if (rows.length === 0) window.alert('empty');",
        "  const legacy = 'figma-first-blocker';",
        "  return <div dangerouslySetInnerHTML={{ __html: legacy }}><Button /></div>;",
        "}",
      ].join("\n"),
    );

    const result = analyzeAppDirectory(dir);
    const ruleIds = new Set(result.findings.map((f) => f.ruleId));
    for (const expected of [
      "osdk-react-provider",
      "osdk-react-hooks",
      "osdk-theme-provider",
      "osdk-component-subpaths",
      "osdk-no-raw-bypass",
      "no-jp-go-dds",
      "no-dangerously-set-inner-html",
      "no-native-dialog",
      "no-figma-first-blocker",
      "a11y-semantic-landmarks",
    ]) {
      assert.ok(ruleIds.has(expected), `expected static finding ${expected}, got ${[...ruleIds].join(", ")}`);
    }
    assert.ok(result.scores.overall < 50);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runtime evaluator measures standard viewport matrix and flags overflow, tap targets, contrast, focus, network, and console errors", async () => {
  const passingAdapter = createStubAdapter(() => ({}));
  const passEval = await measureResponsiveMatrix(passingAdapter, {
    url: "https://uiux-eval.itonami.example/",
    profiles: CORE_VIEWPORT_PROFILES,
  });
  assert.equal(passEval.measurements.length, 4);
  assert.equal(passEval.compactPassed, true);
  assert.equal(passEval.expandedPassed, true);
  assert.equal(passEval.responsivePassed, true);
  assert.deepEqual(passEval.findings, []);

  const failingAdapter = createStubAdapter((profile) => {
    if (profile.profileId === "mobile-320") {
      return {
        scrollWidthPx: 380,
        minTapTargetPx: 32,
        textContrastRatio: 3.1,
        actionContrastRatio: 2.2,
        focusOutlinePx: 1,
        externalUrls: ["https://cdn.example.invalid/font.woff2"],
        consoleErrors: ["Uncaught ReferenceError: boom"],
      };
    }
    return {};
  });
  const failEval = await measureResponsiveMatrix(failingAdapter, {
    url: "https://uiux-eval.itonami.example/",
    profiles: CORE_VIEWPORT_PROFILES,
  });
  assert.equal(failEval.compactPassed, false);
  assert.equal(failEval.expandedPassed, true);
  assert.equal(failEval.responsivePassed, false);

  const findingRules = new Set(failEval.findings.map((f) => f.ruleId));
  for (const expected of [
    "responsive-zero-overflow",
    "responsive-tap-targets",
    "a11y-wcag-contrast",
    "a11y-focus-visible",
    "runtime-zero-external-requests",
    "runtime-zero-console-errors",
    "responsive-compact-expanded-adaptation",
  ]) {
    assert.ok(findingRules.has(expected), `expected runtime finding ${expected}`);
  }
});

test("unified runUiuxEvaluation persists full static + runtime results via OSDK Actions and allows certification", async () => {
  const report = await runUiuxEvaluation({
    appDir: templateDir,
    appId: "itonami-osdk-react-template",
    repoSlug: "cloud-itonami/itonami-lib",
    displayName: "OSDK React Template",
    surfaceKind: "template",
    commitSha: "e6620ea",
    runtime: {
      url: "https://uiux-eval.itonami.example/",
      adapter: createStubAdapter(() => ({})),
    },
  });

  assert.equal(report.mode, "full");
  assert.equal(report.readiness.openBlockingFindingsCount, 0);
  assert.equal(report.readiness.compactPassed, true);
  assert.equal(report.readiness.expandedPassed, true);
  assert.equal(report.readiness.readyForCertification, true);
  assert.equal(report.responsiveMatrix.allPassed, true);
  assert.equal(report.responsiveMatrix.totalViewports, 6);

  // Certification action succeeds because zero blocking findings and full compact+expanded matrix passed
  const validation = await report.client(certifyAppUiux).applyAction(
    {
      objectToModifyParameter: report.appId,
      certifiedAt: "2026-12-10T03:00:00.000Z",
      certifiedBy: "ci-evaluator",
    },
    { $validateOnly: true },
  );
  assert.equal(validation.result, "VALID");
});

test("runUiuxEvalCli outputs canonical JSON and honors --strict exit codes", async () => {
  const lines: string[] = [];
  const code = await runUiuxEvalCli(
    [templateDir, "--app-id", "template-cli-check", "--json"],
    { stdout: (line) => lines.push(line) },
  );
  assert.equal(code, 0);
  const parsed = JSON.parse(lines.join("\n"));
  assert.equal(parsed.appId, "template-cli-check");
  assert.equal(parsed.openBlockingFindingsCount, 0);
  assert.equal(parsed.readyForCertification, false);

  // --strict without runtime coverage fails because readyForCertification is false
  const strictFail = await runUiuxEvalCli(
    [templateDir, "--app-id", "template-cli-strict", "--strict", "--json"],
    { stdout: () => {} },
  );
  assert.equal(strictFail, 1);

  // --strict with passing runtime adapter passes
  const strictPass = await runUiuxEvalCli(
    [templateDir, "--app-id", "template-cli-full", "--url", "https://uiux-eval.itonami.example/", "--strict", "--json"],
    { stdout: () => {}, adapter: createStubAdapter(() => ({})) },
  );
  assert.equal(strictPass, 0);
});

test("itonami-app uiux-eval and itonami-uiux-eval bin entrypoints execute cleanly", async () => {
  const root = join(import.meta.dirname, "..");
  const r1 = await runFile(process.execPath, [
    join(root, "dist", "bin", "itonami-app.js"),
    "uiux-eval",
    templateDir,
    "--app-id",
    "bin-subcmd-check",
    "--json",
  ]);
  const j1 = JSON.parse(r1.stdout);
  assert.equal(j1.appId, "bin-subcmd-check");
  assert.equal(j1.openBlockingFindingsCount, 0);

  const r2 = await runFile(process.execPath, [
    join(root, "dist", "bin", "itonami-uiux-eval.js"),
    templateDir,
    "--app-id",
    "bin-standalone-check",
    "--json",
  ]);
  const j2 = JSON.parse(r2.stdout);
  assert.equal(j2.appId, "bin-standalone-check");
  assert.equal(j2.openBlockingFindingsCount, 0);
});

test("Fix 1: buildPlaywrightContextOptions and createPlaywrightAdapter set hasTouch/isMobile for coarse profiles", async () => {
  const mobile320 = STANDARD_VIEWPORT_PROFILES.find((p) => p.profileId === "mobile-320")!;
  const tablet840 = STANDARD_VIEWPORT_PROFILES.find((p) => p.profileId === "tablet-840")!;
  const desktop1280 = STANDARD_VIEWPORT_PROFILES.find((p) => p.profileId === "desktop-1280")!;

  assert.deepEqual(buildPlaywrightContextOptions(mobile320), {
    viewport: { width: 320, height: 568 },
    colorScheme: "light",
    reducedMotion: "no-preference",
    hasTouch: true,
    isMobile: true,
  });
  assert.deepEqual(buildPlaywrightContextOptions(tablet840), {
    viewport: { width: 840, height: 900 },
    colorScheme: "light",
    reducedMotion: "no-preference",
    hasTouch: true,
    isMobile: true,
  });
  assert.deepEqual(buildPlaywrightContextOptions(desktop1280), {
    viewport: { width: 1280, height: 800 },
    colorScheme: "light",
    reducedMotion: "no-preference",
    hasTouch: false,
    isMobile: false,
  });

  const recordedContexts: Array<Record<string, unknown>> = [];
  let closedContexts = 0;
  let closedBrowser = false;

  const mockPw = {
    chromium: {
      async launch() {
        return {
          async newContext(ctxOpts: Record<string, unknown> = {}) {
            recordedContexts.push(ctxOpts);
            const hasTouch = Boolean(ctxOpts.hasTouch);
            const viewport = (ctxOpts.viewport as { width: number; height: number } | undefined) ?? {
              width: 1280,
              height: 800,
            };
            return {
              async newPage() {
                return {
                  on() {},
                  async setViewportSize() {},
                  async emulateMedia() {},
                  async goto() {},
                  async evaluate(fn: unknown) {
                    if (typeof fn === "string") {
                      return {
                        scrollWidthPx: viewport.width,
                        viewportWidthPx: viewport.width,
                        minTapTargetPx: hasTouch ? 48 : 44,
                        textContrastRatio: 16.5,
                        actionContrastRatio: 8.2,
                        focusOutlinePx: 3,
                        layoutModeObserved:
                          viewport.width <= 600 ? "compact" : viewport.width < 1024 ? "medium" : "expanded",
                      };
                    }
                    return undefined;
                  },
                };
              },
              async close() {
                closedContexts += 1;
              },
            };
          },
          async close() {
            closedBrowser = true;
          },
        };
      },
    },
  };

  const adapter = await createPlaywrightAdapter({ playwrightModule: mockPw });
  try {
    const evaluation = await measureResponsiveMatrix(adapter, {
      url: "https://uiux-eval.itonami.example/",
      profiles: STANDARD_VIEWPORT_PROFILES,
    });
    assert.equal(evaluation.responsivePassed, true);
    assert.equal(evaluation.findings.length, 0);
    assert.equal(recordedContexts.length, STANDARD_VIEWPORT_PROFILES.length);

    for (let i = 0; i < STANDARD_VIEWPORT_PROFILES.length; i += 1) {
      const profile = STANDARD_VIEWPORT_PROFILES[i];
      const expectedCoarse = profile.pointerType === "coarse";
      assert.equal(recordedContexts[i].hasTouch, expectedCoarse, `hasTouch mismatch on ${profile.profileId}`);
      assert.equal(recordedContexts[i].isMobile, expectedCoarse, `isMobile mismatch on ${profile.profileId}`);
    }
  } finally {
    await adapter.close?.();
  }
  assert.equal(closedContexts, STANDARD_VIEWPORT_PROFILES.length);
  assert.equal(closedBrowser, true);
});

test("Fix 2: BROWSER_DOM_MEASURE_SCRIPT resolves transparent rgba backgrounds via ancestor chain and light/dark canvas fallback", () => {
  // Light scheme with transparent rgba(0, 0, 0, 0) body & button inside an explicit card background
  const lightDom = new JSDOM(
    `<!doctype html>
    <html lang="en">
      <head><meta name="color-scheme" content="light dark"></head>
      <body style="color: rgb(0, 0, 0); background-color: rgba(0, 0, 0, 0);">
        <div id="card" style="background-color: rgb(245, 245, 245);">
          <button id="btn" style="color: rgb(26, 26, 26); background-color: rgba(0, 0, 0, 0); outline: 3px solid rgb(11, 95, 255);">Action</button>
        </div>
      </body>
    </html>`,
    { runScripts: "outside-only", url: "https://uiux-eval.itonami.example/" },
  );
  Object.defineProperty(lightDom.window, "innerWidth", { value: 360, configurable: true });
  Object.defineProperty(lightDom.window.document.documentElement, "scrollWidth", { value: 360, configurable: true });
  lightDom.window.matchMedia = () => ({ matches: false }) as unknown as MediaQueryList;
  const lightBtn = lightDom.window.document.getElementById("btn")!;
  lightBtn.getBoundingClientRect = () =>
    ({ width: 96, height: 48, top: 0, left: 0, right: 96, bottom: 48, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

  const lightSnap = lightDom.window.eval(BROWSER_DOM_MEASURE_SCRIPT) as {
    textContrastRatio: number;
    actionContrastRatio: number;
    minTapTargetPx: number;
    focusOutlinePx: number;
  };
  // Body text [0,0,0] on default light canvas [255,255,255] = 21:1 (NOT 1:1 from rgba(0,0,0,0)!)
  assert.equal(lightSnap.textContrastRatio, 21);
  // Button text [26,26,26] on ancestor #card [245,245,245] > 15:1
  assert.ok(lightSnap.actionContrastRatio >= 15, `expected actionContrastRatio >= 15, got ${lightSnap.actionContrastRatio}`);
  assert.equal(lightSnap.minTapTargetPx, 48);
  assert.equal(lightSnap.focusOutlinePx, 3);
  lightDom.window.close();

  // Dark scheme with transparent body and white text falls back to dark canvas
  const darkDom = new JSDOM(
    `<!doctype html>
    <html lang="en">
      <head><meta name="color-scheme" content="light dark"></head>
      <body style="color: rgb(245, 245, 245); background-color: rgba(0, 0, 0, 0);">
        <button id="dark-btn" style="color: rgb(255, 255, 255); background-color: rgba(255, 255, 255, 0.08); outline: 3px solid rgb(138, 180, 255);">Save</button>
      </body>
    </html>`,
    { runScripts: "outside-only", url: "https://uiux-eval.itonami.example/" },
  );
  Object.defineProperty(darkDom.window, "innerWidth", { value: 360, configurable: true });
  Object.defineProperty(darkDom.window.document.documentElement, "scrollWidth", { value: 360, configurable: true });
  darkDom.window.matchMedia = (query: string) =>
    ({ matches: query.includes("prefers-color-scheme: dark") }) as unknown as MediaQueryList;
  const darkBtn = darkDom.window.document.getElementById("dark-btn")!;
  darkBtn.getBoundingClientRect = () =>
    ({ width: 100, height: 50, top: 0, left: 0, right: 100, bottom: 50, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

  const darkSnap = darkDom.window.eval(BROWSER_DOM_MEASURE_SCRIPT) as {
    textContrastRatio: number;
    actionContrastRatio: number;
  };
  assert.ok(darkSnap.textContrastRatio >= 15, `expected dark textContrastRatio >= 15, got ${darkSnap.textContrastRatio}`);
  assert.ok(darkSnap.actionContrastRatio >= 10, `expected dark actionContrastRatio >= 10, got ${darkSnap.actionContrastRatio}`);
  darkDom.window.close();
});

test("Fix 2: BROWSER_DOM_MEASURE_SCRIPT descends into accessible guest iframe and Playwright adapter falls back to child frames", async () => {
  // Accessible same-origin / srcdoc guest iframe inside empty outer shell (#app > iframe)
  const shellDom = new JSDOM(
    `<!doctype html>
    <html>
      <head><meta name="color-scheme" content="light dark"></head>
      <body style="color: rgb(0, 0, 0); background-color: rgba(0, 0, 0, 0);">
        <div id="app"><iframe id="guest"></iframe></div>
      </body>
    </html>`,
    { runScripts: "outside-only", url: "https://uiux-eval.itonami.example/" },
  );
  Object.defineProperty(shellDom.window, "innerWidth", { value: 360, configurable: true });
  Object.defineProperty(shellDom.window.document.documentElement, "scrollWidth", { value: 360, configurable: true });

  const guestDom = new JSDOM(
    `<!doctype html>
    <html>
      <body style="color: rgb(26, 26, 26); background-color: rgb(255, 255, 255);">
        <button id="guest-tab" role="tab" style="color: rgb(26, 26, 26); background-color: rgb(245, 245, 245); outline: 3px solid rgb(11, 95, 255);">Orders</button>
      </body>
    </html>`,
    { url: "https://uiux-eval.itonami.example/" },
  );
  Object.defineProperty(guestDom.window, "innerWidth", { value: 360, configurable: true });
  Object.defineProperty(guestDom.window.document.documentElement, "scrollWidth", { value: 384, configurable: true });
  const guestBtn = guestDom.window.document.getElementById("guest-tab")!;
  guestBtn.getBoundingClientRect = () =>
    ({ width: 120, height: 42, top: 0, left: 0, right: 120, bottom: 42, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

  const iframeEl = shellDom.window.document.getElementById("guest")!;
  Object.defineProperty(iframeEl, "contentDocument", { value: guestDom.window.document, configurable: true });
  Object.defineProperty(iframeEl, "contentWindow", { value: guestDom.window, configurable: true });

  const snap = shellDom.window.eval(BROWSER_DOM_MEASURE_SCRIPT) as {
    scrollWidthPx: number;
    viewportWidthPx: number;
    minTapTargetPx: number;
    textContrastRatio: number;
    actionContrastRatio: number;
    focusOutlinePx: number;
  };
  assert.equal(snap.viewportWidthPx, 360);
  assert.equal(snap.scrollWidthPx, 384, "captures guest iframe horizontal overflow");
  assert.equal(snap.minTapTargetPx, 42, "measures guest iframe tap target size");
  assert.ok(snap.textContrastRatio >= 15);
  assert.ok(snap.actionContrastRatio >= 14);
  assert.equal(snap.focusOutlinePx, 3);
  guestDom.window.close();
  shellDom.window.close();

  // Opaque-origin sandboxed guest iframe fallback via Playwright page.frames()
  let childFontScaleApplied = 0;
  let childEvaluated = false;
  const mainFrame = { id: "main" };
  const childFrame = {
    id: "sandboxed-guest",
    isDetached: () => false,
    async evaluate(fn: unknown, arg?: unknown) {
      if (typeof fn === "function" && typeof arg === "number") {
        childFontScaleApplied = arg;
        return undefined;
      }
      if (typeof fn === "function") {
        return true; // has interactive controls
      }
      childEvaluated = true;
      return {
        scrollWidthPx: 360,
        viewportWidthPx: 360,
        minTapTargetPx: 48,
        textContrastRatio: 17.4,
        actionContrastRatio: 12.6,
        focusOutlinePx: 3,
        layoutModeObserved: "compact",
      };
    },
  };

  const mockPwSandboxed = {
    chromium: {
      async launch() {
        return {
          async newContext() {
            return {
              async newPage() {
                return {
                  on() {},
                  async setViewportSize() {},
                  async emulateMedia() {},
                  async goto() {},
                  mainFrame: () => mainFrame,
                  frames: () => [mainFrame, childFrame],
                  async evaluate(fn: unknown) {
                    if (typeof fn === "string") {
                      return {
                        scrollWidthPx: 360,
                        viewportWidthPx: 360,
                        minTapTargetPx: 48,
                        textContrastRatio: 21,
                        actionContrastRatio: 21,
                        focusOutlinePx: 3,
                        layoutModeObserved: "compact",
                      };
                    }
                    // Outer shell has 0 accessible controls
                    return false;
                  },
                };
              },
              async close() {},
            };
          },
          async close() {},
        };
      },
    },
  };

  const adapter = await createPlaywrightAdapter({ playwrightModule: mockPwSandboxed });
  try {
    await adapter.setRootFontScale?.(200);
    const measured = await adapter.measureDom(STANDARD_VIEWPORT_PROFILES[0]);
    assert.equal(childFontScaleApplied, 200);
    assert.equal(childEvaluated, true);
    assert.equal(measured.textContrastRatio, 17.4);
    assert.equal(measured.actionContrastRatio, 12.6);
  } finally {
    await adapter.close?.();
  }
});

test("Fix 3: static analyzer excludes tests from no-jp-go-dds, ignores shadowed/member confirm helpers, and scopes osdk-foundry-v2-contract", async () => {
  const dir = await mkdtemp(join(tmpdir(), "itonami-uiux-fix3-"));
  try {
    await mkdir(join(dir, "src", "__tests__"), { recursive: true });
    await mkdir(join(dir, "osdk"), { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({
        name: "fix3-fixture",
        dependencies: { "@osdk/react": "2.101.0", "@osdk/client": "2.95.0", react: "18.3.1" },
      }),
    );

    // Valid OSDK React entrypoint
    await writeFile(
      join(dir, "src", "App.tsx"),
      [
        'import { OsdkProvider, useOsdkAction } from "@osdk/react";',
        'import { OsdkThemeProvider } from "@osdk/react-components/experimental/theme";',
        "export function App({ client }: any) {",
        "  useOsdkAction({} as any);",
        '  return <OsdkProvider client={client}><OsdkThemeProvider><main><div role="status">ok</div></main></OsdkThemeProvider></OsdkProvider>;',
        "}",
      ].join("\n"),
    );

    // Test files asserting absence of jp-go-dds / dads-* must NOT trigger no-jp-go-dds or osdk-foundry-v2-contract
    await writeFile(
      join(dir, "osdk", "osdk.test.mts"),
      [
        'const serialized = "clean";',
        'if (serialized.includes("jp-go-dds") || serialized.includes("dads-button")) throw new Error("bad");',
        'const mockPath = "/api/v2/ontologies/test/actions/run/apply";',
        "export const testStub = () => Response.json({ validation: { result: 'VALID' } });",
      ].join("\n"),
    );
    await writeFile(
      join(dir, "src", "theme.spec.ts"),
      'export const forbiddenToken = "jp-go-dds";\n',
    );
    await writeFile(
      join(dir, "src", "__tests__", "dds.css"),
      ".dads-legacy { color: red; }\n",
    );

    // Local helper function `function confirm(...)` + member calls like Torihiki src/order-view.ts must NOT trigger no-native-dialog
    await writeFile(
      join(dir, "src", "order-view.ts"),
      [
        "export function createOrderView(dialogService: { confirm: (id: string) => Promise<boolean> }) {",
        "  function confirm(draft: string, target: string) {",
        "    return Promise.resolve({ draft, target });",
        "  }",
        "  const helper = { async prompt(label: string) { return label; } };",
        "  return {",
        "    async confirm(id: string) {",
        "      await dialogService.confirm(id);",
        "      await helper.prompt(id);",
        '      return await confirm(id, "target");',
        "    },",
        "  };",
        "}",
      ].join("\n"),
    );

    // @osdk/client consumer adapter (like Yotei / Torihiki osdk/client.mts, including `await response.json()`) must NOT trigger osdk-foundry-v2-contract
    await writeFile(
      join(dir, "osdk", "client.mts"),
      [
        'import { createClient } from "@osdk/client";',
        'const origin = "https://offline.invalid";',
        "export async function resolveOsdk(transport: typeof fetch, rid: string) {",
        '  const actionPath = "/api/v2/ontologies/" + rid + "/actions/preview/apply";',
        "  const boundedFetch: typeof fetch = async (input, init) => {",
        "    const req = new Request(input, init);",
        "    const url = new URL(req.url);",
        '    if (url.pathname !== "/api/v2/ontologies" && url.pathname !== actionPath) throw new Error("REFUSED");',
        "    return transport(req);",
        "  };",
        '  const response = await boundedFetch(origin + "/api/v2/ontologies");',
        "  const list = await response.json();",
        "  void list;",
        '  return createClient(origin, rid, async () => "token", undefined, boundedFetch);',
        "}",
      ].join("\n"),
    );

    const cleanResult = analyzeAppDirectory(dir);
    assert.deepEqual(
      cleanResult.findings,
      [],
      `expected zero findings on clean fixture, got: ${JSON.stringify(cleanResult.findings)}`,
    );

    // Direct helper check for local Foundry v2 engine vs consumer adapter
    assert.equal(
      isLocalFoundryV2EngineFile(
        'if (url.pathname === "/api/v2/ontologies/x/actions/a/apply") return Response.json({ validation: {} });',
        "src/local-engine.ts",
      ),
      true,
    );
    assert.equal(
      isLocalFoundryV2EngineFile(
        'if (url.pathname === "/api/v2/ontologies/x/actions/a/apply") return transport(req);',
        "osdk/client.mts",
      ),
      false,
    );

    // Now add genuine violations: explicit window.confirm even when shadowed, unshadowed bare confirm(),
    // a production jp-go-dds reference, and a real local Foundry v2 engine missing fullMetadata/edits.
    await writeFile(
      join(dir, "src", "bad-dialogs.ts"),
      [
        "function confirm(x: string) { return x; }",
        'export const a = confirm("local-ok");',
        'export const b = window.confirm("native-bad");',
        'export const c = globalThis.prompt("native-bad-2");',
      ].join("\n"),
    );
    await writeFile(
      join(dir, "src", "bare-dialog.ts"),
      'export function ask() { return confirm("unshadowed-native"); }\n',
    );
    await writeFile(
      join(dir, "src", "prod-theme.css"),
      ".dads-button { min-height: 44px; }\n",
    );
    await writeFile(
      join(dir, "src", "local-foundry-engine.ts"),
      [
        "export const handler: typeof fetch = async (input) => {",
        "  const url = new URL(String(input));",
        '  if (url.pathname.startsWith("/api/v2/ontologies/")) return Response.json({ data: [] });',
        '  return new Response("not found", { status: 404 });',
        "};",
      ].join("\n"),
    );

    const badResult = analyzeAppDirectory(dir);
    const dialogFindings = badResult.findings.filter((f) => f.ruleId === "no-native-dialog");
    assert.equal(dialogFindings.length, 3, `expected 3 native dialog findings, got ${JSON.stringify(dialogFindings)}`);
    assert.ok(dialogFindings.some((f) => f.filePath === "src/bad-dialogs.ts" && f.lineNumber === 3));
    assert.ok(dialogFindings.some((f) => f.filePath === "src/bad-dialogs.ts" && f.lineNumber === 4));
    assert.ok(dialogFindings.some((f) => f.filePath === "src/bare-dialog.ts" && f.lineNumber === 1));

    const ddsFindings = badResult.findings.filter((f) => f.ruleId === "no-jp-go-dds");
    assert.equal(ddsFindings.length, 1);
    assert.equal(ddsFindings[0].filePath, "src/prod-theme.css");

    const engineFindings = badResult.findings.filter((f) => f.ruleId === "osdk-foundry-v2-contract");
    assert.equal(engineFindings.length, 1);
    assert.equal(engineFindings[0].filePath, "src/local-foundry-engine.ts");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Fix 4: playwright-core ESM/createRequire resolution, system Chrome/Chromium fallback, and CLI --chrome-path", async () => {
  // 1. Resolve playwright-core from an arbitrary workspace node_modules via createRequire
  const workspaceDir = await mkdtemp(join(tmpdir(), "itonami-pw-resolve-"));
  try {
    const pwPkgDir = join(workspaceDir, "node_modules", "playwright-core");
    await mkdir(pwPkgDir, { recursive: true });
    await writeFile(
      join(pwPkgDir, "package.json"),
      JSON.stringify({ name: "playwright-core", version: "1.0.0", main: "index.cjs" }),
    );
    await writeFile(
      join(pwPkgDir, "index.cjs"),
      'module.exports = { chromium: { launch: async () => ({ __fromFixture: true }) } };\n',
    );

    const resolvedPath = resolvePlaywrightPackagePath({
      searchDirs: [workspaceDir],
      includeDefaults: false,
    });
    assert.ok(resolvedPath && resolvedPath.endsWith(join("playwright-core", "index.cjs")), `got ${resolvedPath}`);

    const loaded = await loadPlaywrightModule({ searchDirs: [workspaceDir] });
    assert.ok(typeof loaded?.chromium?.launch === "function");
    const launched = await loaded.chromium.launch();
    assert.equal(launched.__fromFixture, true);
  } finally {
    await rm(workspaceDir, { recursive: true, force: true });
  }

  // 2. System Chromium path detection on Linux (Awai VM) and macOS
  const linuxPaths = resolveSystemChromiumPaths({
    platform: "linux",
    env: {},
    fileExists: (p) => p === "/usr/bin/chromium" || p === "/usr/bin/google-chrome",
  });
  assert.deepEqual(linuxPaths, ["/usr/bin/chromium", "/usr/bin/google-chrome"]);

  const linuxCandidates = buildPlaywrightLaunchCandidates({
    platform: "linux",
    env: {},
    fileExists: (p) => p === "/usr/bin/chromium-browser",
  });
  assert.deepEqual(
    linuxCandidates.map((c) => c.options),
    [
      { headless: true },
      { headless: true, channel: "chrome" },
      { headless: true, executablePath: "/usr/bin/chromium-browser" },
    ],
  );

  // Explicit --chrome-path / executablePath overrides fallbacks
  const explicitCandidates = buildPlaywrightLaunchCandidates({
    executablePath: "/usr/bin/chromium",
    platform: "linux",
    env: {},
  });
  assert.deepEqual(explicitCandidates.map((c) => c.options), [
    { headless: true, executablePath: "/usr/bin/chromium" },
  ]);

  // createPlaywrightAdapter falls back from bundled -> channel: "chrome" -> /usr/bin/chromium
  const launchAttempts: Array<Record<string, unknown>> = [];
  const fallbackPw = {
    chromium: {
      async launch(opts: Record<string, unknown> = {}) {
        launchAttempts.push(opts);
        if (opts.executablePath !== "/usr/bin/chromium") {
          throw new Error("Executable doesn't exist");
        }
        return {
          async newContext() {
            return { async newPage() { return { on() {} }; }, async close() {} };
          },
          async close() {},
        };
      },
    },
  };
  const fallbackAdapter = await createPlaywrightAdapter({
    playwrightModule: fallbackPw,
    platform: "linux",
    env: {},
    fileExists: (p) => p === "/usr/bin/chromium",
  });
  await fallbackAdapter.close?.();
  assert.deepEqual(launchAttempts, [
    { headless: true },
    { headless: true, channel: "chrome" },
    { headless: true, executablePath: "/usr/bin/chromium" },
  ]);

  // 3. CLI parses --chrome-path and --chrome-path=... and forwards executablePath
  const parsedSplit = parseUiuxEvalArgs([templateDir, "--chrome-path", "/usr/bin/chromium", "--json"]);
  assert.equal(parsedSplit.chromePath, "/usr/bin/chromium");
  const parsedEq = parseUiuxEvalArgs([templateDir, "--chrome-path=/usr/bin/google-chrome"]);
  assert.equal(parsedEq.chromePath, "/usr/bin/google-chrome");
  assert.throws(() => parseUiuxEvalArgs([templateDir, "--chrome-path"]), /Missing value for --chrome-path/);

  let cliLaunchedExecPath: string | undefined;
  const cliPw = {
    chromium: {
      async launch(opts: Record<string, unknown> = {}) {
        cliLaunchedExecPath = opts.executablePath as string | undefined;
        return {
          async newContext(ctxOpts: Record<string, unknown> = {}) {
            const vp = (ctxOpts.viewport as { width: number; height: number } | undefined) ?? {
              width: 1280,
              height: 800,
            };
            const coarse = Boolean(ctxOpts.hasTouch);
            return {
              async newPage() {
                return {
                  on() {},
                  async setViewportSize() {},
                  async emulateMedia() {},
                  async goto() {},
                  async evaluate(fn: unknown) {
                    if (typeof fn === "string") {
                      return {
                        scrollWidthPx: vp.width,
                        viewportWidthPx: vp.width,
                        minTapTargetPx: coarse ? 48 : 44,
                        textContrastRatio: 16,
                        actionContrastRatio: 9,
                        focusOutlinePx: 3,
                        layoutModeObserved: vp.width <= 600 ? "compact" : vp.width < 1024 ? "medium" : "expanded",
                      };
                    }
                    return undefined;
                  },
                };
              },
              async close() {},
            };
          },
          async close() {},
        };
      },
    },
  };
  const exitCode = await runUiuxEvalCli(
    [templateDir, "--url", "https://uiux-eval.itonami.example/", "--chrome-path", "/usr/bin/chromium", "--strict", "--json"],
    { stdout: () => {}, playwrightModule: cliPw },
  );
  assert.equal(exitCode, 0);
  assert.equal(cliLaunchedExecPath, "/usr/bin/chromium");
});
