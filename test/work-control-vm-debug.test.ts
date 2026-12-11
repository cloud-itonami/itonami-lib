import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  DEFAULT_AWAI_VM_DEBUG_ENTRYPOINT,
  DEFAULT_AWAI_VM_DEBUG_NAME,
  DEFAULT_AWAI_VM_DEBUG_VIEWPORT,
  DEFAULT_AWAI_VM_NOVNC_PORT,
  RESERVED_YATAVERSE_OSDK_PORT,
  VM_DAPP_DEBUG_DISPLAY_MODES,
  VM_DAPP_DEBUG_EXECUTION_PLANE,
  VM_DAPP_DEBUG_EXECUTOR_KIND,
  VM_DAPP_DEBUG_STATUSES,
  VmDappDebugRun,
  buildAwaiVmDebugCommandPlan,
  createWorkControlClient,
  evaluateVmDappDebugHealth,
  isVmDappDebugDisplayMode,
  isVmDappDebugStatus,
  recordVmDappDebugRun,
  recordVmDappDebugRunRecord,
  summarizeVmDappDebugHealth,
  validateVmDappDebugRun,
  type VmDappDebugDisplayMode,
  type VmDappDebugHealthResult,
  type VmDappDebugRunInput,
  type VmDappDebugStatus,
  type WorkControlActionContext,
} from "@itonami/series-app/work-control";

const T0 = "2026-12-11T08:00:00.000Z";
const T1 = "2026-12-11T08:15:00.000Z";
const T2 = "2026-12-11T08:30:00.000Z";

function makeCtx(
  clientBundle: Awaited<ReturnType<typeof createWorkControlClient>>,
  actor: WorkControlActionContext["actor"] = { kind: "agent", id: "itonami-vm-debug-agent" },
): WorkControlActionContext {
  return {
    ...clientBundle,
    actor,
    approve: () => ({ approved: true, approver: "autonomous-policy" }),
    nowIso: () => T0,
  };
}

function criteriaText(validation: {
  submissionCriteria?: Array<{ configuredFailureMessage?: string }>;
}): string {
  return (validation.submissionCriteria ?? [])
    .map((c) => String(c.configuredFailureMessage ?? ""))
    .join(" | ");
}

test("VmDappDebugRun OSDK metadata, constants, and browser-safety invariants", async () => {
  const displayModes: readonly VmDappDebugDisplayMode[] = VM_DAPP_DEBUG_DISPLAY_MODES;
  const statuses: readonly VmDappDebugStatus[] = VM_DAPP_DEBUG_STATUSES;
  assert.deepEqual(displayModes, ["xvfb-novnc", "xvfb-headless"]);
  assert.deepEqual(statuses, ["pass", "warn", "fail"]);
  assert.equal(VM_DAPP_DEBUG_EXECUTION_PLANE, "awai-vm-linux");
  assert.equal(VM_DAPP_DEBUG_EXECUTOR_KIND, "osdk-awai-vm-ts");
  assert.equal(DEFAULT_AWAI_VM_DEBUG_NAME, "awai-vm");
  assert.equal(DEFAULT_AWAI_VM_DEBUG_VIEWPORT, "1440x900");
  assert.equal(DEFAULT_AWAI_VM_DEBUG_ENTRYPOINT, "scripts/awai-vm-debug.mts");
  assert.equal(DEFAULT_AWAI_VM_NOVNC_PORT, 6080);
  assert.equal(RESERVED_YATAVERSE_OSDK_PORT, 8788);

  assert.equal(isVmDappDebugDisplayMode("xvfb-novnc"), true);
  assert.equal(isVmDappDebugDisplayMode("xvfb-headless"), true);
  assert.equal(isVmDappDebugDisplayMode("macos-quartz"), false);
  assert.equal(isVmDappDebugStatus("pass"), true);
  assert.equal(isVmDappDebugStatus("warn"), true);
  assert.equal(isVmDappDebugStatus("fail"), true);
  assert.equal(isVmDappDebugStatus("skipped"), false);

  assert.equal(VmDappDebugRun.apiName, "VmDappDebugRun");
  assert.equal(recordVmDappDebugRun.apiName, "recordVmDappDebugRun");
  assert.equal(evaluateVmDappDebugHealth.apiName, "evaluateVmDappDebugHealth");

  // Browser-safe pure TypeScript: zero Node built-ins allowed
  const source = await readFile(new URL("../src/work-control/vm-dapp-debug.ts", import.meta.url), "utf8");
  assert.equal(/\bnode:[a-z]+/.test(source), false, "vm-dapp-debug.ts must not import Node built-ins");
});

test("validateVmDappDebugRun enforces fail-closed Awai VM executionPlane, zero macOS TCC prompts, and owned repos", () => {
  const baseRun: VmDappDebugRunInput = {
    runId: "vm-dbg-001",
    dappId: "itonami-web",
    repoSlug: "cloud-itonami/itonami",
    executionPlane: "awai-vm-linux",
    displayMode: "xvfb-headless",
    viewport: "1440x900",
    status: "pass",
    consoleErrorCount: 0,
    pageErrorCount: 0,
    failedRequestCount: 0,
    horizontalOverflowPx: 0,
    macosTccPrompts: 0,
    screenshotRef: "artifacts/vm-dbg-001.png",
    capturedAt: T0,
  };

  assert.equal(validateVmDappDebugRun(baseRun).ok, true);
  assert.equal(validateVmDappDebugRun({ ...baseRun, displayMode: "xvfb-novnc", status: "warn" }).ok, true);

  // Reject non-awai-vm-linux execution planes fail-closed
  for (const plane of ["desktop-macos", "mobile-android", "web-cloud", ""]) {
    const res = validateVmDappDebugRun({ ...baseRun, executionPlane: plane });
    assert.equal(res.ok, false);
    assert.equal(res.code, "EXECUTION_PLANE_MUST_BE_AWAI_VM_LINUX");
  }

  // Reject non-zero macOS TCC prompts fail-closed
  for (const prompts of [1, 3, -1, 0.5]) {
    const res = validateVmDappDebugRun({ ...baseRun, macosTccPrompts: prompts });
    assert.equal(res.ok, false);
    assert.equal(res.code, "MACOS_TCC_PROMPTS_FORBIDDEN");
  }

  // Reject external and explicitly excluded repositories fail-closed
  for (const badRepo of ["mithril-lang/app", "external-org/dapp", "kotoba-lang/hikari-baito-ludo", "invalid"]) {
    const res = validateVmDappDebugRun({ ...baseRun, repoSlug: badRepo });
    assert.equal(res.ok, false);
    assert.equal(res.code, "SCOPE_EXCLUSION_NON_OWNED_REPO");
  }

  // Reject invalid displayMode, status, empty dappId/viewport, negative telemetry
  assert.equal(validateVmDappDebugRun({ ...baseRun, displayMode: "macos-window" }).code, "INVALID_DISPLAY_MODE");
  assert.equal(validateVmDappDebugRun({ ...baseRun, status: "unknown" }).code, "INVALID_DEBUG_STATUS");
  assert.equal(validateVmDappDebugRun({ ...baseRun, dappId: "   " }).code, "DAPP_ID_REQUIRED");
  assert.equal(validateVmDappDebugRun({ ...baseRun, viewport: "" }).code, "VIEWPORT_REQUIRED");
  assert.equal(validateVmDappDebugRun({ ...baseRun, consoleErrorCount: -1 }).code, "INVALID_METRIC_COUNT");
  assert.equal(validateVmDappDebugRun({ ...baseRun, pageErrorCount: -2 }).code, "INVALID_METRIC_COUNT");
  assert.equal(validateVmDappDebugRun({ ...baseRun, failedRequestCount: 1.5 }).code, "INVALID_METRIC_COUNT");
  assert.equal(validateVmDappDebugRun({ ...baseRun, horizontalOverflowPx: -0.5 }).code, "INVALID_HORIZONTAL_OVERFLOW");
});

test("record-vm-dapp-debug-run OSDK action rejects macOS GUI/TCC runs fail-closed and persists valid Awai VM runs", async () => {
  const bundle = await createWorkControlClient();
  const { host, client, actionPath } = bundle;
  const ctx = makeCtx(bundle);

  const validArgs = {
    runId: "vm-dbg-itonami-01",
    dappId: "itonami-core-web",
    repoSlug: "cloud-itonami/itonami",
    executionPlane: "awai-vm-linux",
    displayMode: "xvfb-novnc" as const,
    viewport: "1440x900",
    status: "pass" as const,
    consoleErrorCount: 0,
    pageErrorCount: 0,
    failedRequestCount: 0,
    horizontalOverflowPx: 0,
    macosTccPrompts: 0,
    screenshotRef: "awai-vm/screens/vm-dbg-itonami-01.png",
    capturedAt: T0,
  };

  // 1. Reject desktop-macos executionPlane fail-closed during VALIDATE_ONLY & actionPath.dryRun
  const macosPlaneArgs = { ...validArgs, runId: "vm-dbg-bad-macos", executionPlane: "desktop-macos" };
  const macosVal = await client(recordVmDappDebugRun).applyAction(macosPlaneArgs as never, {
    $validateOnly: true,
  });
  assert.equal(macosVal.result, "INVALID");
  assert.match(criteriaText(macosVal), /EXECUTION_PLANE_MUST_BE_AWAI_VM_LINUX/);
  const macosDryRun = await actionPath.dryRun({
    actor: ctx.actor,
    op: "record-vm-dapp-debug-run",
    args: macosPlaneArgs,
  });
  assert.equal(macosDryRun.ok, false);
  assert.equal(host.readRow("VmDappDebugRun", "vm-dbg-bad-macos"), undefined);

  // 2. Reject macosTccPrompts > 0 fail-closed
  const tccArgs = { ...validArgs, runId: "vm-dbg-bad-tcc", macosTccPrompts: 1 };
  const tccVal = await client(recordVmDappDebugRun).applyAction(tccArgs as never, {
    $validateOnly: true,
  });
  assert.equal(tccVal.result, "INVALID");
  assert.match(criteriaText(tccVal), /MACOS_TCC_PROMPTS_FORBIDDEN/);
  await assert.rejects(
    () =>
      recordVmDappDebugRunRecord(ctx, {
        ...validArgs,
        runId: "vm-dbg-bad-tcc",
        macosTccPrompts: 2,
      }),
    /INVALID_PARAMETERS/,
  );
  assert.equal(host.readRow("VmDappDebugRun", "vm-dbg-bad-tcc"), undefined);

  // 3. Reject non-owned and excluded repositories fail-closed
  await assert.rejects(
    () =>
      recordVmDappDebugRunRecord(ctx, {
        ...validArgs,
        runId: "vm-dbg-bad-repo",
        repoSlug: "mithril-lang/web",
      }),
    /INVALID_PARAMETERS/,
  );
  assert.equal(host.readRow("VmDappDebugRun", "vm-dbg-bad-repo"), undefined);

  await assert.rejects(
    () =>
      recordVmDappDebugRunRecord(ctx, {
        ...validArgs,
        runId: "vm-dbg-excluded-repo",
        repoSlug: "kotoba-lang/hikari-baito-ludo",
      }),
    /INVALID_PARAMETERS/,
  );
  assert.equal(host.readRow("VmDappDebugRun", "vm-dbg-excluded-repo"), undefined);

  // 4. Reject invalid ISO timestamp
  const badTsVal = await client(recordVmDappDebugRun).applyAction(
    { ...validArgs, runId: "vm-dbg-bad-ts", capturedAt: "not-a-timestamp" } as never,
    { $validateOnly: true },
  );
  assert.equal(badTsVal.result, "INVALID");
  assert.match(criteriaText(badTsVal), /ISO-8601/);

  // 5. Dry-run valid Awai VM run leaves store untouched
  const dryRunValid = await recordVmDappDebugRunRecord(ctx, validArgs, { dryRun: true });
  assert.equal(dryRunValid.ok, true);
  assert.equal(host.readRow("VmDappDebugRun", validArgs.runId), undefined);

  // 6. Persist valid Awai VM run via VALIDATE_ONLY -> VALIDATE_AND_EXECUTE and read back via OSDK client
  const applied = await recordVmDappDebugRunRecord(ctx, validArgs);
  assert.equal(applied.ok, true);

  const fetched = await client(VmDappDebugRun).fetchOne(validArgs.runId);
  assert.equal(fetched.runId, validArgs.runId);
  assert.equal(fetched.dappId, "itonami-core-web");
  assert.equal(fetched.repoSlug, "cloud-itonami/itonami");
  assert.equal(fetched.executionPlane, "awai-vm-linux");
  assert.equal(fetched.displayMode, "xvfb-novnc");
  assert.equal(fetched.viewport, "1440x900");
  assert.equal(fetched.status, "pass");
  assert.equal(fetched.consoleErrorCount, 0);
  assert.equal(fetched.pageErrorCount, 0);
  assert.equal(fetched.failedRequestCount, 0);
  assert.equal(fetched.horizontalOverflowPx, 0);
  assert.equal(fetched.macosTccPrompts, 0);
  assert.equal(fetched.screenshotRef, "awai-vm/screens/vm-dbg-itonami-01.png");
  assert.equal(fetched.capturedAt, T0);

  // 7. Duplicate runId fails closed (immutable run receipt)
  await assert.rejects(() => recordVmDappDebugRunRecord(ctx, validArgs), /INVALID_PARAMETERS/);
});

test("evaluateVmDappDebugHealth $Queries summarizes multi-dApp readiness, superseding runs, filters, and non-compliant rows", async () => {
  const bundle = await createWorkControlClient();
  const { host, client } = bundle;
  const ctx = makeCtx(bundle);

  // 1. Empty store fails closed (allAwaiVmCompliant=false)
  const emptyHealth = (await client(evaluateVmDappDebugHealth).executeFunction({})) as VmDappDebugHealthResult;
  assert.equal(emptyHealth.totalApps, 0);
  assert.equal(emptyHealth.passingApps, 0);
  assert.equal(emptyHealth.failingApps, 0);
  assert.equal(emptyHealth.totalConsoleErrors, 0);
  assert.equal(emptyHealth.allAwaiVmCompliant, false);

  // 2. Record multi-dApp runs across cloud-itonami and network-awai
  // dapp-a: initial fail at T0 on 1440x900, superseded by pass at T1 on 1440x900 + pass on 390x844
  await recordVmDappDebugRunRecord(ctx, {
    runId: "run-a-1",
    dappId: "dapp-a",
    repoSlug: "cloud-itonami/itonami",
    displayMode: "xvfb-headless",
    viewport: "1440x900",
    status: "fail",
    consoleErrorCount: 4,
    pageErrorCount: 1,
    failedRequestCount: 1,
    horizontalOverflowPx: 24,
    capturedAt: T0,
  });
  await recordVmDappDebugRunRecord(ctx, {
    runId: "run-a-2",
    dappId: "dapp-a",
    repoSlug: "cloud-itonami/itonami",
    displayMode: "xvfb-headless",
    viewport: "1440x900",
    status: "pass",
    consoleErrorCount: 0,
    pageErrorCount: 0,
    failedRequestCount: 0,
    horizontalOverflowPx: 0,
    capturedAt: T1,
  });
  await recordVmDappDebugRunRecord(ctx, {
    runId: "run-a-3",
    dappId: "dapp-a",
    repoSlug: "cloud-itonami/itonami",
    displayMode: "xvfb-novnc",
    viewport: "390x844",
    status: "pass",
    consoleErrorCount: 0,
    pageErrorCount: 0,
    failedRequestCount: 0,
    horizontalOverflowPx: 0,
    capturedAt: T1,
  });

  // dapp-b: warn on 1440x900 (1 console warning/error, 0 page errors)
  await recordVmDappDebugRunRecord(ctx, {
    runId: "run-b-1",
    dappId: "dapp-b",
    repoSlug: "cloud-itonami/app-itonami-cloud-itonami-isco-2423",
    displayMode: "xvfb-headless",
    viewport: "1440x900",
    status: "warn",
    consoleErrorCount: 1,
    pageErrorCount: 0,
    failedRequestCount: 0,
    horizontalOverflowPx: 2.5,
    capturedAt: T1,
  });

  // dapp-c: fail on 390x844 (3 console errors, 1 page error, 2 failed requests, 18px overflow)
  await recordVmDappDebugRunRecord(ctx, {
    runId: "run-c-1",
    dappId: "dapp-c",
    repoSlug: "network-awai/awai-web",
    displayMode: "xvfb-novnc",
    viewport: "390x844",
    status: "fail",
    consoleErrorCount: 3,
    pageErrorCount: 1,
    failedRequestCount: 2,
    horizontalOverflowPx: 18,
    capturedAt: T2,
  });

  const overall = (await client(evaluateVmDappDebugHealth).executeFunction({})) as VmDappDebugHealthResult;
  assert.equal(overall.totalApps, 3);
  assert.equal(overall.passingApps, 1);
  assert.equal(overall.warningApps, 1);
  assert.equal(overall.failingApps, 1);
  assert.equal(overall.totalRuns, 5);
  assert.equal(overall.totalConsoleErrors, 4); // latest runs only: 0 + 0 + 1 + 3
  assert.equal(overall.totalPageErrors, 1);
  assert.equal(overall.totalFailedRequests, 2);
  assert.equal(overall.totalMacosTccPrompts, 0);
  assert.equal(overall.maxHorizontalOverflowPx, 18);
  assert.equal(overall.allAwaiVmCompliant, true);
  assert.deepEqual(overall.nonCompliantRunIds, []);
  assert.deepEqual(overall.failingDappIds, ["dapp-c"]);

  // 3. Repo & dApp filters narrow aggregation accurately
  const itonamiOnly = (await client(evaluateVmDappDebugHealth).executeFunction({
    repoSlug: "cloud-itonami/itonami",
  })) as VmDappDebugHealthResult;
  assert.equal(itonamiOnly.totalApps, 1);
  assert.equal(itonamiOnly.passingApps, 1);
  assert.equal(itonamiOnly.failingApps, 0);
  assert.equal(itonamiOnly.totalConsoleErrors, 0);
  assert.equal(itonamiOnly.allAwaiVmCompliant, true);

  const dappCOnly = (await client(evaluateVmDappDebugHealth).executeFunction({
    dappId: "dapp-c",
  })) as VmDappDebugHealthResult;
  assert.equal(dappCOnly.totalApps, 1);
  assert.equal(dappCOnly.failingApps, 1);
  assert.equal(dappCOnly.totalConsoleErrors, 3);
  assert.equal(dappCOnly.allAwaiVmCompliant, true);

  // 4. Legacy/non-compliant macOS row evaluated by summarizeVmDappDebugHealth flips allAwaiVmCompliant=false fail-closed
  const persistedRows = host.readAllRows("VmDappDebugRun") as unknown as VmDappDebugRunInput[];
  const afterTamper = summarizeVmDappDebugHealth([
    ...persistedRows,
    {
      runId: "run-legacy-macos",
      dappId: "dapp-legacy",
      repoSlug: "cloud-itonami/itonami",
      executionPlane: "desktop-macos",
      displayMode: "xvfb-headless",
      viewport: "1440x900",
      status: "pass",
      consoleErrorCount: 0,
      pageErrorCount: 0,
      failedRequestCount: 0,
      horizontalOverflowPx: 0,
      macosTccPrompts: 2,
      capturedAt: T2,
    },
  ]);

  assert.equal(afterTamper.totalApps, 4);
  assert.equal(afterTamper.passingApps, 1);
  assert.equal(afterTamper.failingApps, 2);
  assert.equal(afterTamper.totalMacosTccPrompts, 2);
  assert.equal(afterTamper.allAwaiVmCompliant, false);
  assert.deepEqual(afterTamper.nonCompliantRunIds, ["run-legacy-macos"]);
  assert.deepEqual(afterTamper.failingDappIds, ["dapp-c", "dapp-legacy"]);

  // Direct pure helper check matches empty fail-closed semantics
  const pureDirect = summarizeVmDappDebugHealth([]);
  assert.equal(pureDirect.allAwaiVmCompliant, false);
});

test("buildAwaiVmDebugCommandPlan generates deterministic, zero-.sh/.mjs Awai VM debug invocation plans", () => {
  const headlessPlan = buildAwaiVmDebugCommandPlan({
    dappId: "itonami-isco-2423",
    repoSlug: "cloud-itonami/app-itonami-cloud-itonami-isco-2423",
    port: 4173,
    displayMode: "xvfb-headless",
  });
  const headlessPlanRepeat = buildAwaiVmDebugCommandPlan({
    dappId: "itonami-isco-2423",
    repoSlug: "cloud-itonami/app-itonami-cloud-itonami-isco-2423",
    port: 4173,
    displayMode: "xvfb-headless",
  });

  // Deterministic equality
  assert.deepEqual(headlessPlan, headlessPlanRepeat);
  assert.equal(headlessPlan.planVersion, "awai-vm-debug-plan-v1");
  assert.equal(headlessPlan.executionPlane, "awai-vm-linux");
  assert.equal(headlessPlan.displayMode, "xvfb-headless");
  assert.equal(headlessPlan.port, 4173);
  assert.equal(headlessPlan.noVncPort, null);
  assert.equal(headlessPlan.zeroShellEnforced, true);
  assert.equal(headlessPlan.macosTccRequired, false);
  assert.equal(headlessPlan.executorKind, "osdk-awai-vm-ts");
  assert.equal(headlessPlan.entrypointScript, "scripts/awai-vm-debug.mts");
  assert.equal(headlessPlan.env.AWAI_EXECUTION_PLANE, "awai-vm-linux");
  assert.equal(headlessPlan.env.AWAI_DISPLAY_MODE, "xvfb-headless");
  assert.equal(headlessPlan.env.AWAI_NOVNC_PORT, undefined);
  assert.equal(headlessPlan.steps.length, 3);

  // Zero .sh, zero .mjs, zero shell binary invocation in any step
  for (const step of headlessPlan.steps) {
    assert.equal(/^(?:sh|bash|zsh)$/i.test(step.command), false);
    for (const token of [step.command, ...step.args]) {
      assert.equal(/\.(?:sh|bash|zsh|mjs)\b/i.test(token), false, `forbidden shell/mjs token: ${token}`);
    }
  }

  // xvfb-novnc plan includes noVNC port and custom viewport/entrypoint
  const novncPlan = buildAwaiVmDebugCommandPlan({
    dappId: "itonami-console",
    repoSlug: "cloud-itonami/itonami",
    port: 5173,
    displayMode: "xvfb-novnc",
    viewport: "390x844",
    noVncPort: 6081,
    entrypointScript: "scripts/custom-debug.ts",
  });
  assert.equal(novncPlan.displayMode, "xvfb-novnc");
  assert.equal(novncPlan.noVncPort, 6081);
  assert.equal(novncPlan.env.AWAI_NOVNC_PORT, "6081");
  assert.equal(novncPlan.env.AWAI_VIEWPORT, "390x844");
  const runStep = novncPlan.steps.find((s) => s.id === "run-vm-dapp-debug");
  assert.ok(runStep);
  assert.equal(runStep.command, "limactl");
  assert.ok(runStep.args.includes("-screen 0 390x844x24"));
  assert.ok(runStep.args.includes("scripts/custom-debug.ts"));
  assert.ok(runStep.args.includes("--novnc-port"));
  assert.ok(runStep.args.includes("6081"));

  // Fail-closed rejections
  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "bad-port-app",
        repoSlug: "cloud-itonami/itonami",
        port: RESERVED_YATAVERSE_OSDK_PORT,
        displayMode: "xvfb-headless",
      }),
    /RESERVED_OSDK_PORT_8788/,
  );

  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "external-app",
        repoSlug: "mithril-lang/web",
        port: 4173,
        displayMode: "xvfb-headless",
      }),
    /SCOPE_EXCLUSION_NON_OWNED_REPO/,
  );

  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "excluded-app",
        repoSlug: "kotoba-lang/hikari-baito-ludo",
        port: 4173,
        displayMode: "xvfb-headless",
      }),
    /SCOPE_EXCLUSION_NON_OWNED_REPO/,
  );

  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "shell-app",
        repoSlug: "cloud-itonami/itonami",
        port: 4173,
        displayMode: "xvfb-headless",
        entrypointScript: "scripts/debug.sh",
      }),
    /ZERO_SHELL_VIOLATION/,
  );

  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "mjs-app",
        repoSlug: "cloud-itonami/itonami",
        port: 4173,
        displayMode: "xvfb-headless",
        entrypointScript: "scripts/debug.mjs",
      }),
    /ZERO_SHELL_VIOLATION/,
  );

  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "conflict-port-app",
        repoSlug: "cloud-itonami/itonami",
        port: 6080,
        displayMode: "xvfb-novnc",
        noVncPort: 6080,
      }),
    /PORT_CONFLICT/,
  );

  assert.throws(
    () =>
      buildAwaiVmDebugCommandPlan({
        dappId: "bad-mode-app",
        repoSlug: "cloud-itonami/itonami",
        port: 4173,
        displayMode: "macos-gui" as unknown as VmDappDebugDisplayMode,
      }),
    /INVALID_DISPLAY_MODE/,
  );
});
