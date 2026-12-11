// Pure, zero-dependency, browser-safe Cross-dApp Awai VM Debug & Verification OSDK engine.
// Uses zero Node built-ins so browser/WebView UI, CLI, and Foundry v2 host share one implementation.

import { isOwnedRepository } from "./awai-vm-policy.ts";
import { type ValidationDecision } from "./delivery-control.ts";

export const VM_DAPP_DEBUG_EXECUTION_PLANE = "awai-vm-linux" as const;

export const VM_DAPP_DEBUG_DISPLAY_MODES = ["xvfb-novnc", "xvfb-headless"] as const;
export type VmDappDebugDisplayMode = (typeof VM_DAPP_DEBUG_DISPLAY_MODES)[number];

export const VM_DAPP_DEBUG_STATUSES = ["pass", "warn", "fail"] as const;
export type VmDappDebugStatus = (typeof VM_DAPP_DEBUG_STATUSES)[number];

export const VM_DAPP_DEBUG_EXECUTOR_KIND = "osdk-awai-vm-ts" as const;
export const DEFAULT_AWAI_VM_DEBUG_NAME = "awai-vm" as const;
export const DEFAULT_AWAI_VM_DEBUG_VIEWPORT = "1440x900" as const;
export const DEFAULT_AWAI_VM_DEBUG_ENTRYPOINT = "scripts/awai-vm-debug.mts" as const;
export const DEFAULT_AWAI_VM_NOVNC_PORT = 6080 as const;
export const RESERVED_YATAVERSE_OSDK_PORT = 8788 as const;

const DISPLAY_MODE_SET = new Set<string>(VM_DAPP_DEBUG_DISPLAY_MODES);
const DEBUG_STATUS_SET = new Set<string>(VM_DAPP_DEBUG_STATUSES);
const VM_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const VIEWPORT_DIMS_RE = /^(\d{3,4})x(\d{3,4})$/;
const FORBIDDEN_SCRIPT_EXT_RE = /\.(?:sh|bash|zsh|ksh|fish|mjs|cjs|bat|cmd|ps1)$/i;
const ALLOWED_TS_SCRIPT_EXT_RE = /\.(?:ts|mts|tsx)$/i;

export interface VmDappDebugRunInput {
  runId: string;
  dappId: string;
  repoSlug: string;
  executionPlane: string;
  displayMode: VmDappDebugDisplayMode | string;
  viewport: string;
  status: VmDappDebugStatus | string;
  consoleErrorCount: number;
  pageErrorCount: number;
  failedRequestCount: number;
  horizontalOverflowPx: number;
  macosTccPrompts: number;
  screenshotRef?: string;
  capturedAt: string;
}

export interface VmDappDebugHealthResult {
  totalApps: number;
  passingApps: number;
  warningApps: number;
  failingApps: number;
  totalRuns: number;
  totalConsoleErrors: number;
  totalPageErrors: number;
  totalFailedRequests: number;
  totalMacosTccPrompts: number;
  maxHorizontalOverflowPx: number;
  allAwaiVmCompliant: boolean;
  nonCompliantRunIds: string[];
  failingDappIds: string[];
  summary: string;
}

export interface AwaiVmDebugCommandPlanInput {
  dappId: string;
  repoSlug: string;
  port: number;
  displayMode?: VmDappDebugDisplayMode;
  vmName?: string;
  viewport?: string;
  entrypointScript?: string;
  noVncPort?: number;
}

export interface AwaiVmDebugCommandStep {
  id: string;
  title: string;
  command: string;
  args: readonly string[];
  runsIn: "host-lima" | "awai-vm-linux";
}

export interface AwaiVmDebugCommandPlan {
  planVersion: "awai-vm-debug-plan-v1";
  dappId: string;
  repoSlug: string;
  executionPlane: typeof VM_DAPP_DEBUG_EXECUTION_PLANE;
  vmName: string;
  displayMode: VmDappDebugDisplayMode;
  viewport: string;
  port: number;
  noVncPort: number | null;
  zeroShellEnforced: true;
  macosTccRequired: false;
  executorKind: typeof VM_DAPP_DEBUG_EXECUTOR_KIND;
  entrypointScript: string;
  env: Readonly<Record<string, string>>;
  steps: readonly AwaiVmDebugCommandStep[];
}

export function isVmDappDebugDisplayMode(value: string): value is VmDappDebugDisplayMode {
  return DISPLAY_MODE_SET.has(value);
}

export function isVmDappDebugStatus(value: string): value is VmDappDebugStatus {
  return DEBUG_STATUS_SET.has(value);
}

/**
 * Fail-closed validator for `record-vm-dapp-debug-run`:
 * 1. Enforces `executionPlane === "awai-vm-linux"` (rejects macOS/Android/Web verification).
 * 2. Enforces `macosTccPrompts === 0` (rejects any macOS TCC/Keychain prompt).
 * 3. Enforces owned-org repository scope (`isOwnedRepository(repoSlug)`).
 * 4. Enforces valid `displayMode` (`xvfb-novnc` | `xvfb-headless`), `status` (`pass` | `warn` | `fail`),
 *    non-empty `dappId` and `viewport`, and non-negative finite telemetry counters.
 */
export function validateVmDappDebugRun(
  input: Partial<VmDappDebugRunInput>,
): ValidationDecision {
  const reasons: string[] = [];
  let code = "OK";
  const fail = (nextCode: string, reason: string) => {
    if (code === "OK") code = nextCode;
    reasons.push(reason);
  };

  const executionPlane = String(input.executionPlane ?? "").trim();
  if (executionPlane !== VM_DAPP_DEBUG_EXECUTION_PLANE) {
    fail(
      "EXECUTION_PLANE_MUST_BE_AWAI_VM_LINUX",
      `Fail-closed Awai VM debug violation: executionPlane must be '${VM_DAPP_DEBUG_EXECUTION_PLANE}', got '${executionPlane || "<empty>"}'. macOS GUI/TCC verification is forbidden.`,
    );
  }

  const tccPrompts = input.macosTccPrompts;
  if (typeof tccPrompts !== "number" || !Number.isSafeInteger(tccPrompts) || tccPrompts !== 0) {
    fail(
      "MACOS_TCC_PROMPTS_FORBIDDEN",
      `Fail-closed Awai VM debug violation: macosTccPrompts must be 0, got '${String(tccPrompts)}'.`,
    );
  }

  const dappId = String(input.dappId ?? "").trim();
  if (dappId.length === 0) {
    fail("DAPP_ID_REQUIRED", "dappId must be a non-empty string.");
  }

  const repoSlug = String(input.repoSlug ?? "").trim();
  if (!isOwnedRepository(repoSlug)) {
    fail(
      "SCOPE_EXCLUSION_NON_OWNED_REPO",
      `Fail-closed scope exclusion: repoSlug '${repoSlug || "<empty>"}' is not an owned repository.`,
    );
  }

  const displayMode = String(input.displayMode ?? "").trim();
  if (!isVmDappDebugDisplayMode(displayMode)) {
    fail(
      "INVALID_DISPLAY_MODE",
      `displayMode must be one of [${VM_DAPP_DEBUG_DISPLAY_MODES.join(", ")}], got '${displayMode || "<empty>"}'.`,
    );
  }

  const viewport = String(input.viewport ?? "").trim();
  if (viewport.length === 0) {
    fail("VIEWPORT_REQUIRED", "viewport must be a non-empty string (e.g. '1440x900').");
  }

  const status = String(input.status ?? "").trim();
  if (!isVmDappDebugStatus(status)) {
    fail(
      "INVALID_DEBUG_STATUS",
      `status must be one of [${VM_DAPP_DEBUG_STATUSES.join(", ")}], got '${status || "<empty>"}'.`,
    );
  }

  for (const [field, value] of [
    ["consoleErrorCount", input.consoleErrorCount],
    ["pageErrorCount", input.pageErrorCount],
    ["failedRequestCount", input.failedRequestCount],
  ] as const) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      fail("INVALID_METRIC_COUNT", `${field} must be a non-negative integer, got '${String(value)}'.`);
    }
  }

  if (
    typeof input.horizontalOverflowPx !== "number" ||
    !Number.isFinite(input.horizontalOverflowPx) ||
    input.horizontalOverflowPx < 0
  ) {
    fail(
      "INVALID_HORIZONTAL_OVERFLOW",
      `horizontalOverflowPx must be a non-negative finite number, got '${String(input.horizontalOverflowPx)}'.`,
    );
  }

  return {
    ok: reasons.length === 0,
    code,
    reasons,
  };
}

function isRunAwaiVmCompliant(run: VmDappDebugRunInput): boolean {
  return (
    run.executionPlane === VM_DAPP_DEBUG_EXECUTION_PLANE &&
    run.macosTccPrompts === 0 &&
    isVmDappDebugDisplayMode(run.displayMode) &&
    isOwnedRepository(run.repoSlug)
  );
}

function parseTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Deterministic multi-dApp Awai VM debug readiness aggregator.
 * Evaluates all matching VmDappDebugRun rows, taking the latest run per `(dappId, viewport)`
 * for per-dApp pass/warn/fail classification while auditing every recorded run for strict
 * Awai VM compliance (`executionPlane === "awai-vm-linux"` and `macosTccPrompts === 0`).
 * Fails closed (`allAwaiVmCompliant: false`) when zero runs are recorded.
 */
export function summarizeVmDappDebugHealth(
  runs: readonly VmDappDebugRunInput[],
  filters: { repoSlug?: string; dappId?: string } = {},
): VmDappDebugHealthResult {
  const repoFilter = filters.repoSlug?.trim().toLowerCase() ?? "";
  const dappFilter = filters.dappId?.trim() ?? "";

  const matching = runs
    .filter((run) => {
      if (repoFilter && run.repoSlug.trim().toLowerCase() !== repoFilter) return false;
      if (dappFilter && run.dappId.trim() !== dappFilter) return false;
      return true;
    })
    .sort((a, b) => a.runId.localeCompare(b.runId));

  if (matching.length === 0) {
    return {
      totalApps: 0,
      passingApps: 0,
      warningApps: 0,
      failingApps: 0,
      totalRuns: 0,
      totalConsoleErrors: 0,
      totalPageErrors: 0,
      totalFailedRequests: 0,
      totalMacosTccPrompts: 0,
      maxHorizontalOverflowPx: 0,
      allAwaiVmCompliant: false,
      nonCompliantRunIds: [],
      failingDappIds: [],
      summary: "No VmDappDebugRun records found; fail-closed allAwaiVmCompliant=false.",
    };
  }

  const nonCompliantRunIds: string[] = [];
  let totalMacosTccPrompts = 0;

  // Group latest run per (dappId, viewport) deterministically by capturedAt, then runId.
  const latestByAppViewport = new Map<string, VmDappDebugRunInput>();
  const allApps = new Set<string>();
  const nonCompliantApps = new Set<string>();

  for (const run of matching) {
    allApps.add(run.dappId);
    totalMacosTccPrompts += Math.max(0, Number(run.macosTccPrompts) || 0);
    if (!isRunAwaiVmCompliant(run)) {
      nonCompliantRunIds.push(run.runId);
      nonCompliantApps.add(run.dappId);
    }

    const key = `${run.dappId}\u0000${run.viewport}`;
    const prev = latestByAppViewport.get(key);
    if (!prev) {
      latestByAppViewport.set(key, run);
    } else {
      const prevMs = parseTimestampMs(prev.capturedAt);
      const nextMs = parseTimestampMs(run.capturedAt);
      if (nextMs > prevMs || (nextMs === prevMs && run.runId.localeCompare(prev.runId) > 0)) {
        latestByAppViewport.set(key, run);
      }
    }
  }

  const activeRunsByApp = new Map<string, VmDappDebugRunInput[]>();
  let totalConsoleErrors = 0;
  let totalPageErrors = 0;
  let totalFailedRequests = 0;
  let maxHorizontalOverflowPx = 0;

  for (const run of latestByAppViewport.values()) {
    const list = activeRunsByApp.get(run.dappId) ?? [];
    list.push(run);
    activeRunsByApp.set(run.dappId, list);
    totalConsoleErrors += Math.max(0, Number(run.consoleErrorCount) || 0);
    totalPageErrors += Math.max(0, Number(run.pageErrorCount) || 0);
    totalFailedRequests += Math.max(0, Number(run.failedRequestCount) || 0);
    maxHorizontalOverflowPx = Math.max(maxHorizontalOverflowPx, Math.max(0, Number(run.horizontalOverflowPx) || 0));
  }

  let passingApps = 0;
  let warningApps = 0;
  let failingApps = 0;
  const failingDappIds: string[] = [];

  for (const dappId of [...allApps].sort((a, b) => a.localeCompare(b))) {
    const appRuns = activeRunsByApp.get(dappId) ?? [];
    const hasNonCompliant = nonCompliantApps.has(dappId);
    const hasFail = appRuns.some((r) => r.status === "fail") || hasNonCompliant;
    const hasWarn = !hasFail && appRuns.some((r) => r.status === "warn");

    if (hasFail) {
      failingApps += 1;
      failingDappIds.push(dappId);
    } else if (hasWarn) {
      warningApps += 1;
    } else {
      passingApps += 1;
    }
  }

  const totalApps = allApps.size;
  const allAwaiVmCompliant = nonCompliantRunIds.length === 0;
  const summary = allAwaiVmCompliant
    ? `${passingApps}/${totalApps} dApps passing (${warningApps} warn, ${failingApps} fail) across ${matching.length} Awai VM debug run(s); ${totalConsoleErrors} console error(s), 0 macOS TCC prompts.`
    : `Non-compliant Awai VM debug runs detected [${nonCompliantRunIds.join(", ")}]: ${passingApps}/${totalApps} dApps passing (${failingApps} fail), ${totalConsoleErrors} console error(s), ${totalMacosTccPrompts} macOS TCC prompt(s).`;

  return {
    totalApps,
    passingApps,
    warningApps,
    failingApps,
    totalRuns: matching.length,
    totalConsoleErrors,
    totalPageErrors,
    totalFailedRequests,
    totalMacosTccPrompts,
    maxHorizontalOverflowPx,
    allAwaiVmCompliant,
    nonCompliantRunIds,
    failingDappIds,
    summary,
  };
}

function validatePort(port: number, label: string): number {
  if (typeof port !== "number" || !Number.isSafeInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`INVALID_PORT: ${label} must be an integer between 1024 and 65535, got '${String(port)}'.`);
  }
  if (port === RESERVED_YATAVERSE_OSDK_PORT) {
    throw new Error(
      `RESERVED_OSDK_PORT_8788: ${label} cannot use reserved Yataverse OSDK port ${RESERVED_YATAVERSE_OSDK_PORT}.`,
    );
  }
  return port;
}

function xvfbScreenSpec(viewport: string): string {
  const match = VIEWPORT_DIMS_RE.exec(viewport);
  if (match) return `-screen 0 ${match[1]}x${match[2]}x24`;
  return `-screen 0 ${DEFAULT_AWAI_VM_DEBUG_VIEWPORT}x24`;
}

/**
 * Deterministically generate a zero-`.sh` / zero-`.mjs` Awai VM debug invocation plan for any
 * owned Itonami dApp consuming `@itonami/series-app/work-control`.
 * Enforces owned-org scope, reserved port 8788 exclusion, valid Xvfb displayMode, and typed
 * TypeScript entrypoints (rejects shell and `.mjs` scripts fail-closed).
 */
export function buildAwaiVmDebugCommandPlan(
  input: AwaiVmDebugCommandPlanInput,
): AwaiVmDebugCommandPlan {
  const dappId = String(input.dappId ?? "").trim();
  if (dappId.length === 0) {
    throw new Error("DAPP_ID_REQUIRED: dappId must be a non-empty string.");
  }

  const repoSlug = String(input.repoSlug ?? "").trim();
  if (!isOwnedRepository(repoSlug)) {
    throw new Error(
      `SCOPE_EXCLUSION_NON_OWNED_REPO: repoSlug '${repoSlug || "<empty>"}' is outside owned org allowlist or excluded.`,
    );
  }

  const port = validatePort(input.port, "port");

  const displayMode: VmDappDebugDisplayMode = input.displayMode ?? "xvfb-headless";
  if (!isVmDappDebugDisplayMode(displayMode)) {
    throw new Error(
      `INVALID_DISPLAY_MODE: displayMode must be one of [${VM_DAPP_DEBUG_DISPLAY_MODES.join(", ")}], got '${String(displayMode)}'.`,
    );
  }

  const vmName = String(input.vmName ?? DEFAULT_AWAI_VM_DEBUG_NAME).trim();
  if (!VM_NAME_RE.test(vmName)) {
    throw new Error(`INVALID_VM_NAME: vmName '${vmName}' contains invalid characters.`);
  }

  const viewport = String(input.viewport ?? DEFAULT_AWAI_VM_DEBUG_VIEWPORT).trim();
  if (viewport.length === 0) {
    throw new Error("VIEWPORT_REQUIRED: viewport must be a non-empty string.");
  }

  const entrypointScript = String(input.entrypointScript ?? DEFAULT_AWAI_VM_DEBUG_ENTRYPOINT).trim();
  if (
    entrypointScript.length === 0 ||
    FORBIDDEN_SCRIPT_EXT_RE.test(entrypointScript) ||
    !ALLOWED_TS_SCRIPT_EXT_RE.test(entrypointScript)
  ) {
    throw new Error(
      `ZERO_SHELL_VIOLATION: entrypointScript '${entrypointScript || "<empty>"}' must be a typed TypeScript file (.ts/.mts/.tsx); .sh and .mjs scripts are forbidden.`,
    );
  }

  let noVncPort: number | null = null;
  if (displayMode === "xvfb-novnc") {
    noVncPort = validatePort(input.noVncPort ?? DEFAULT_AWAI_VM_NOVNC_PORT, "noVncPort");
    if (noVncPort === port) {
      throw new Error(`PORT_CONFLICT: noVncPort (${noVncPort}) must differ from dApp port (${port}).`);
    }
  }

  const env: Record<string, string> = {
    AWAI_DAPP_ID: dappId,
    AWAI_DAPP_PORT: String(port),
    AWAI_DAPP_REPO: repoSlug,
    AWAI_DISPLAY_MODE: displayMode,
    AWAI_EXECUTION_PLANE: VM_DAPP_DEBUG_EXECUTION_PLANE,
    AWAI_MACOS_TCC_REQUIRED: "false",
    AWAI_VIEWPORT: viewport,
    AWAI_VM_NAME: vmName,
    ...(noVncPort !== null ? { AWAI_NOVNC_PORT: String(noVncPort) } : {}),
  };

  const debugArgs = [
    "shell",
    vmName,
    "--",
    "xvfb-run",
    "-a",
    "-s",
    xvfbScreenSpec(viewport),
    "node",
    entrypointScript,
    "--dapp-id",
    dappId,
    "--repo",
    repoSlug,
    "--port",
    String(port),
    "--display-mode",
    displayMode,
    ...(noVncPort !== null ? ["--novnc-port", String(noVncPort)] : []),
    "--viewport",
    viewport,
  ];

  const steps: AwaiVmDebugCommandStep[] = [
    {
      id: "ensure-vm",
      title: "Verify Awai VM runtime status via Lima",
      command: "limactl",
      args: ["list", "--json", vmName],
      runsIn: "host-lima",
    },
    {
      id: "run-vm-dapp-debug",
      title:
        displayMode === "xvfb-novnc"
          ? "Execute typed TypeScript dApp debug harness under Xvfb + noVNC inside Awai VM"
          : "Execute typed TypeScript dApp debug harness under headless Xvfb inside Awai VM",
      command: "limactl",
      args: debugArgs,
      runsIn: "awai-vm-linux",
    },
    {
      id: "record-vm-dapp-debug-run",
      title: "Record fail-closed VmDappDebugRun OSDK receipt",
      command: "pnpm",
      args: [
        "exec",
        "itonami-work-control",
        "record-vm-dapp-debug-run",
        "--dapp-id",
        dappId,
        "--repo",
        repoSlug,
        "--execution-plane",
        VM_DAPP_DEBUG_EXECUTION_PLANE,
        "--display-mode",
        displayMode,
        "--viewport",
        viewport,
      ],
      runsIn: "awai-vm-linux",
    },
  ];

  return {
    planVersion: "awai-vm-debug-plan-v1",
    dappId,
    repoSlug,
    executionPlane: VM_DAPP_DEBUG_EXECUTION_PLANE,
    vmName,
    displayMode,
    viewport,
    port,
    noVncPort,
    zeroShellEnforced: true,
    macosTccRequired: false,
    executorKind: VM_DAPP_DEBUG_EXECUTOR_KIND,
    entrypointScript,
    env,
    steps,
  };
}
