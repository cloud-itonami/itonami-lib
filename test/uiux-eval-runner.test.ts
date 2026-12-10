import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const runFile = promisify(execFile);
import {
  CORE_VIEWPORT_PROFILES,
  analyzeAppDirectory,
  certifyAppUiux,
  measureResponsiveMatrix,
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
  assert.equal(result.osdkReactVersion, "2.96.0");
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
