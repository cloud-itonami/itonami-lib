#!/usr/bin/env node
/**
 * Deterministic N / 10N Performance Contract for cloud-itonami/itonami-lib
 * (`perf-itonami-lib-spaces-items`, aligned with `perf-itonami-manimani-ipc-llm`,
 * AWAI-5020 / AWAI-4729 §7.4 / Bot Item #1753).
 *
 * Exercises real library primitives with zero external runtime dependencies:
 * - On-device Foundry host (`src/osdk-host/in-process-foundry.ts`) with AEAD sealing
 *   and `assertNoPlaintextPiiEgress`
 * - Shared action pipeline (`src/action.js`) & series view/storage (`src/view.js`)
 * - Digital twin adapters & SSR renderer (`src/digital-twin-views/`)
 *
 * Wall-clock timings, live Cuttlefish execution, CFR, and crash rates are preserved
 * explicitly as "unmeasured" per AWAI-18 (never coerced to 0 or "pass").
 *
 * Usage:
 *   node scripts/perf-contract-itonami-lib.mts [--check] [--json]
 */
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createActionAuditLog, createActionPipeline } from "../src/action.js";
import { fromOsdkRows } from "../src/digital-twin-views/adapters.ts";
import { renderObjectExplorerHtml } from "../src/digital-twin-views/renderers.ts";
import {
  InProcessFoundryHost,
  VIRTUAL_ORIGIN,
  assertNoPlaintextPiiEgress,
  loadOntologyModel,
  type Json,
} from "../src/osdk-host/in-process-foundry.ts";
import {
  TAB_CONSOLE,
  TAB_OVERVIEW,
  executeSeriesOp,
  writeSelectedTab,
} from "../src/view.js";

export const PERF_CONTRACT_ID = "perf-itonami-lib-spaces-items" as const;
export const ALIGNED_CONTRACT_ID = "perf-itonami-manimani-ipc-llm" as const;
export const PERF_CONTRACT_SCHEMA = "itonami.perf-contract.v1" as const;
export const HANDAN_SCOPE = "codex:AWAI-5020" as const;
export const UNMEASURED = "unmeasured" as const;

export type Unmeasured = typeof UNMEASURED;
export type PerfMode = "o1-active-item" | "synthetic-n-plus-one";

export const PERF_CONTRACT_BUDGETS = Object.freeze({
  contractId: PERF_CONTRACT_ID,
  alignedWith: ALIGNED_CONTRACT_ID,
  schemaVersion: PERF_CONTRACT_SCHEMA,
  scope: HANDAN_SCOPE,
  dataEqualsAuthority: false as const,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  macosGuiTccUsed: false as const,
  unmeasured: Object.freeze({
    wallClockMs: UNMEASURED,
    liveCuttlefishExecution: UNMEASURED,
    reconnectLatencyP95Ms: UNMEASURED,
    changeFailureRate: UNMEASURED,
    crashRate: UNMEASURED,
  }),
  nScale: Object.freeze({
    spaces: 5,
    maxSwitchIpcPerOp: 10,
    maxStoreWritesPerOp: 1,
    maxSingleWriteIpc: 2,
    maxSingleWriteEntriesMutated: 1,
    maxRenderedItemsPerSwitch: 1,
    idleLlmCalls: 0,
    maxIdleWakeupsPerSec: 1,
    maxNetworkAttempts: 0,
  }),
  tenNScale: Object.freeze({
    spaces: 50,
    maxSwitchIpcPerOp: 10,
    maxSwitchIpcDriftFromN: 1,
    maxStoreWritesPerOp: 1,
    maxSingleWriteIpc: 2,
    maxSingleWriteEntriesMutated: 1,
    maxRenderedItemsPerSwitch: 1,
    idleLlmCalls: 0,
    maxBurstWakeupsPerSec: 2,
    maxNetworkAttempts: 0,
  }),
});

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ONTOLOGY_FIXTURE = join(REPO_ROOT, "test", "fixtures", "osdk-host", "cloud-itonami-app.ontology.json");
const LLM_ENDPOINT_RE = /\/v1\/(?:chat\/completions|murakumo|manimani\/agent-chat|dapps\/invoke)/i;
const FIXED_TIMESTAMP = "2026-12-31T00:00:00.000Z";
const UPDATED_TIMESTAMP = "2026-12-31T00:01:00.000Z";
const IDLE_WINDOW_SEC = 10;

export interface SpaceScaleMeasurement {
  readonly spaces: number;
  readonly mode: PerfMode;
  readonly ops: number;
  readonly switchIpcTotal: number;
  readonly switchIpcPerOp: number;
  readonly storeWritesTotal: number;
  readonly storeWritesPerOp: number;
  readonly osdkCommitWritesDuringSwitch: number;
  readonly renderedItemsTotal: number;
  readonly renderedItemsPerSwitch: number;
  readonly renderedHtmlBytesLast: number;
  readonly singleWriteIpc: number;
  readonly singleWriteCommitDelta: number;
  readonly singleWriteEntriesMutated: number;
  readonly llmCalls: number;
  readonly wakeups: number;
  readonly wakeupsPerSec: number;
  readonly networkAttempts: number;
  readonly auditEntries: number;
  readonly wallClockMs: Unmeasured;
}

export interface PerfCheckResult {
  readonly id: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface PerfContractReport {
  readonly schemaVersion: typeof PERF_CONTRACT_SCHEMA;
  readonly contractId: typeof PERF_CONTRACT_ID;
  readonly alignedWith: typeof ALIGNED_CONTRACT_ID;
  readonly scope: typeof HANDAN_SCOPE;
  readonly mode: PerfMode;
  readonly ok: boolean;
  readonly dataEqualsAuthority: false;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly macosGuiTccUsed: false;
  readonly wallClockMs: Unmeasured;
  readonly liveCuttlefishExecution: Unmeasured;
  readonly reconnectLatencyP95Ms: Unmeasured;
  readonly changeFailureRate: Unmeasured;
  readonly crashRate: Unmeasured;
  readonly budgets: typeof PERF_CONTRACT_BUDGETS;
  readonly n5: SpaceScaleMeasurement;
  readonly n50: SpaceScaleMeasurement;
  readonly checks: PerfCheckResult[];
}

function makeDeterministicKeyBytes(): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = (i * 7 + 13) & 0xff;
  }
  return bytes;
}

function makeSpaceId(index: number): string {
  return `space-${String(index + 1).padStart(2, "0")}`;
}

function makeContentHash(label: string): string {
  return createHash("sha256").update(label).digest("hex");
}

function makeWorkItemParams(spaceId: string, index: number, priority: number, updatedAt: string): Json {
  return {
    objectToCreateOrModifyParameter: spaceId,
    workItemId: spaceId,
    organization: "cloud-itonami",
    project: "itonami-lib",
    title: `Space ${index + 1}`,
    capability: "manimani-space",
    yakuwari: "workspace",
    contentHash: makeContentHash(`${spaceId}:${priority}:${updatedAt}`),
    status: "ready",
    priority,
    submittedBy: "perf-contract",
    agentRun: "perf-run-01",
    createdAt: FIXED_TIMESTAMP,
    updatedAt,
  };
}

function makeSeriesData(spaceId: string) {
  return {
    identity: {
      source: "cloud-itonami-isco-2423",
      scheme: "isco",
      code: "2423",
      slug: "isco2423",
      id: "network.itonami.isco2423",
      title: `Perf Space ${spaceId}`,
      classification: "ISCO-08 unit group 2423",
      stateSchema: "itonami.series.isco2423.v1",
    },
    version: "0.1.3",
    blueprint: { "itonami.blueprint/name": spaceId },
    physics: null,
    console: { title: spaceId, badge: "sample", sections: [] },
    sources: { "blueprint.edn": makeContentHash(`bp:${spaceId}`) },
    descriptor: { operations: [] },
  };
}

async function applyWorkItemAction(
  fetchFn: typeof fetch,
  ontologyRid: string,
  params: Json,
  mode: "VALIDATE_ONLY" | "VALIDATE_AND_EXECUTE",
): Promise<Json> {
  const url = `${VIRTUAL_ORIGIN}/api/v2/ontologies/${encodeURIComponent(ontologyRid)}/actions/put-work-item/apply`;
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      parameters: params,
      options: { mode, ...(mode === "VALIDATE_AND_EXECUTE" ? { returnEdits: "ALL" } : {}) },
    }),
  });
  const body = (await res.json()) as Json;
  if (!res.ok) {
    throw new Error(`put-work-item ${mode} failed with HTTP ${res.status}: ${JSON.stringify(body)}`);
  }
  if (body?.validation?.result !== "VALID") {
    throw new Error(`put-work-item ${mode} invalid: ${JSON.stringify(body?.validation)}`);
  }
  return body;
}

export async function runSpaceScaleScenario(
  spaceCount: number,
  targetSpaceIds: readonly string[],
  mode: PerfMode = "o1-active-item",
): Promise<SpaceScaleMeasurement> {
  const model = await loadOntologyModel(ONTOLOGY_FIXTURE, { id: "itonami-cloud-itonami-app" });
  const host = new InProcessFoundryHost({
    model,
    keyBytes: makeDeterministicKeyBytes(),
    storeId: `perf-store-${spaceCount}-${mode}`,
    guard: assertNoPlaintextPiiEgress,
  });

  const seededIds: string[] = [];
  for (let i = 0; i < spaceCount; i += 1) {
    const id = makeSpaceId(i);
    seededIds.push(id);
    await applyWorkItemAction(host.fetchFn, model.rid, makeWorkItemParams(id, i, i + 1, FIXED_TIMESTAMP), "VALIDATE_AND_EXECUTE");
  }

  let ipcCalls = 0;
  let llmCalls = 0;
  let storeWrites = 0;
  let wakeups = 0;
  let renderedItemsTotal = 0;
  let renderedHtmlBytesLast = 0;

  const instrumentedFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    ipcCalls += 1;
    if (LLM_ENDPOINT_RE.test(urlStr)) llmCalls += 1;
    return host.fetchFn(input, init);
  };

  const memoryStorage = new Map<string, string>();
  const instrumentedStorage = {
    getItem: (key: string) => memoryStorage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storeWrites += 1;
      memoryStorage.set(key, value);
    },
  };

  const origSetInterval = globalThis.setInterval;
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
    wakeups += 1;
    return origSetInterval(...args);
  }) as typeof setInterval;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    wakeups += 1;
    return origSetTimeout(...args);
  }) as typeof setTimeout;

  try {
    const auditLog = createActionAuditLog({ now: () => FIXED_TIMESTAMP });
    const switchPipeline = createActionPipeline({
      auditLog,
      now: () => FIXED_TIMESTAMP,
      approve: () => ({ approved: true, approver: "perf-harness", reason: "READ_ONLY" }),
      validate: (req: { spaceId: string }) => {
        if (!req?.spaceId) return { valid: false, reason: "MISSING_SPACE_ID", field: "spaceId" };
        return { valid: true, preview: { spaceId: req.spaceId } };
      },
      apply: async (req: { spaceId: string; index: number }) => {
        if (mode === "synthetic-n-plus-one") {
          const rows: Json[] = [];
          for (const id of seededIds) {
            const url = `${VIRTUAL_ORIGIN}/api/v2/ontologies/${encodeURIComponent(model.rid)}/objects/WorkItem/${encodeURIComponent(id)}`;
            const res = await instrumentedFetch(url);
            if (!res.ok) throw new Error(`Object fetch failed for ${id}: ${res.status}`);
            rows.push((await res.json()) as Json);
          }
          return rows;
        }
        const url = `${VIRTUAL_ORIGIN}/api/v2/ontologies/${encodeURIComponent(model.rid)}/objects/WorkItem/${encodeURIComponent(req.spaceId)}`;
        const res = await instrumentedFetch(url);
        if (!res.ok) throw new Error(`Object fetch failed for ${req.spaceId}: ${res.status}`);
        return [(await res.json()) as Json];
      },
    });

    const commitBeforeSwitch = host.getCommitState().commitSeq;
    for (let opIdx = 0; opIdx < targetSpaceIds.length; opIdx += 1) {
      const spaceId = targetSpaceIds[opIdx]!;
      const outcome = await switchPipeline.execute({
        actor: { kind: "agent", id: "perf-contract" },
        op: "space.activate",
        args: { spaceId },
        spaceId,
        index: opIdx,
      });
      if (!outcome.ok) throw new Error(`space.activate failed: ${outcome.reason}`);
      const rows = outcome.result as Json[];
      const seriesData = makeSeriesData(spaceId);
      const nextTab = opIdx % 2 === 0 ? TAB_CONSOLE : TAB_OVERVIEW;
      executeSeriesOp(seriesData, TAB_OVERVIEW, {
        op: "series.tab.select",
        params: { tab: nextTab },
        actor: { kind: "agent" },
        targetObjectApiName: "SeriesAppRecord",
      });
      writeSelectedTab(instrumentedStorage, seriesData.identity.stateSchema, nextTab);
      const explorerModel = fromOsdkRows(rows, { idKey: "workItemId", titleKey: "title" });
      renderedItemsTotal += explorerModel.records.length;
      renderedHtmlBytesLast = renderObjectExplorerHtml(explorerModel).length;
    }

    const switchIpcTotal = ipcCalls;
    const storeWritesTotal = storeWrites;
    const osdkCommitWritesDuringSwitch = host.getCommitState().commitSeq - commitBeforeSwitch;

    // Phase 2: single-item O(1) mutation (VALIDATE_ONLY -> VALIDATE_AND_EXECUTE)
    ipcCalls = 0;
    const activeId = targetSpaceIds[0]!;
    const activeIndex = Math.max(0, seededIds.indexOf(activeId));
    const beforeSnap = host.exportEncryptedSnapshot();
    const commitBeforeWrite = host.getCommitState().commitSeq;
    const nextParams = makeWorkItemParams(activeId, activeIndex, 999, UPDATED_TIMESTAMP);

    await applyWorkItemAction(instrumentedFetch, model.rid, nextParams, "VALIDATE_ONLY");
    await applyWorkItemAction(instrumentedFetch, model.rid, nextParams, "VALIDATE_AND_EXECUTE");

    const afterSnap = host.exportEncryptedSnapshot();
    const singleWriteIpc = ipcCalls;
    const singleWriteCommitDelta = host.getCommitState().commitSeq - commitBeforeWrite;
    let singleWriteEntriesMutated = 0;
    const allKeys = new Set([...Object.keys(beforeSnap.entries), ...Object.keys(afterSnap.entries)]);
    for (const key of allKeys) {
      if (beforeSnap.entries[key]?.cid !== afterSnap.entries[key]?.cid) {
        singleWriteEntriesMutated += 1;
      }
    }

    const ops = targetSpaceIds.length;
    return {
      spaces: spaceCount,
      mode,
      ops,
      switchIpcTotal,
      switchIpcPerOp: switchIpcTotal / ops,
      storeWritesTotal,
      storeWritesPerOp: storeWritesTotal / ops,
      osdkCommitWritesDuringSwitch,
      renderedItemsTotal,
      renderedItemsPerSwitch: renderedItemsTotal / ops,
      renderedHtmlBytesLast,
      singleWriteIpc,
      singleWriteCommitDelta,
      singleWriteEntriesMutated,
      llmCalls,
      wakeups,
      wakeupsPerSec: wakeups / IDLE_WINDOW_SEC,
      networkAttempts: host.getNetworkAttemptCount(),
      auditEntries: auditLog.size(),
      wallClockMs: UNMEASURED,
    };
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.setTimeout = origSetTimeout;
  }
}

export async function evaluatePerfContract(
  options: { readonly mode?: PerfMode } = {},
): Promise<PerfContractReport> {
  const mode = options.mode ?? "o1-active-item";
  const n5Targets = ["space-01", "space-02", "space-03", "space-04", "space-05"];
  const n50Targets = ["space-06", "space-15", "space-28", "space-41", "space-50"];

  const n5 = await runSpaceScaleScenario(PERF_CONTRACT_BUDGETS.nScale.spaces, n5Targets, mode);
  const n50 = await runSpaceScaleScenario(PERF_CONTRACT_BUDGETS.tenNScale.spaces, n50Targets, mode);

  const b5 = PERF_CONTRACT_BUDGETS.nScale;
  const b50 = PERF_CONTRACT_BUDGETS.tenNScale;

  const checks: PerfCheckResult[] = [
    {
      id: "n5-switch-ipc-per-op",
      passed: n5.switchIpcPerOp <= b5.maxSwitchIpcPerOp,
      detail: `${n5.switchIpcPerOp} <= ${b5.maxSwitchIpcPerOp}`,
    },
    {
      id: "n5-store-writes-per-op",
      passed: n5.storeWritesPerOp <= b5.maxStoreWritesPerOp && n5.osdkCommitWritesDuringSwitch === 0,
      detail: `store=${n5.storeWritesPerOp} <= ${b5.maxStoreWritesPerOp}, osdkCommits=${n5.osdkCommitWritesDuringSwitch}`,
    },
    {
      id: "n5-single-write-o1",
      passed: n5.singleWriteIpc <= b5.maxSingleWriteIpc && n5.singleWriteEntriesMutated <= b5.maxSingleWriteEntriesMutated && n5.singleWriteCommitDelta === 1,
      detail: `ipc=${n5.singleWriteIpc}, mutatedEntries=${n5.singleWriteEntriesMutated}, commitDelta=${n5.singleWriteCommitDelta}`,
    },
    {
      id: "n5-rendered-items-o1",
      passed: n5.renderedItemsPerSwitch <= b5.maxRenderedItemsPerSwitch,
      detail: `${n5.renderedItemsPerSwitch} <= ${b5.maxRenderedItemsPerSwitch}`,
    },
    {
      id: "n5-idle-llm-wakeups-network-zero",
      passed: n5.llmCalls === b5.idleLlmCalls && n5.wakeupsPerSec <= b5.maxIdleWakeupsPerSec && n5.networkAttempts <= b5.maxNetworkAttempts,
      detail: `llm=${n5.llmCalls}, wakeups/s=${n5.wakeupsPerSec}, net=${n5.networkAttempts}`,
    },
    {
      id: "n50-switch-ipc-o1-no-fanout",
      passed: n50.switchIpcPerOp <= b50.maxSwitchIpcPerOp && n50.switchIpcPerOp <= n5.switchIpcPerOp + b50.maxSwitchIpcDriftFromN,
      detail: `n50=${n50.switchIpcPerOp}, n5=${n5.switchIpcPerOp}, maxDrift=${b50.maxSwitchIpcDriftFromN}`,
    },
    {
      id: "n50-store-writes-per-op",
      passed: n50.storeWritesPerOp <= b50.maxStoreWritesPerOp && n50.osdkCommitWritesDuringSwitch === 0,
      detail: `store=${n50.storeWritesPerOp} <= ${b50.maxStoreWritesPerOp}, osdkCommits=${n50.osdkCommitWritesDuringSwitch}`,
    },
    {
      id: "n50-single-write-o1-inactive-untouched",
      passed: n50.singleWriteIpc <= b50.maxSingleWriteIpc && n50.singleWriteEntriesMutated <= b50.maxSingleWriteEntriesMutated && n50.singleWriteCommitDelta === 1,
      detail: `ipc=${n50.singleWriteIpc}, mutatedEntries=${n50.singleWriteEntriesMutated}, commitDelta=${n50.singleWriteCommitDelta}`,
    },
    {
      id: "n50-rendered-items-o1",
      passed: n50.renderedItemsPerSwitch <= b50.maxRenderedItemsPerSwitch,
      detail: `${n50.renderedItemsPerSwitch} <= ${b50.maxRenderedItemsPerSwitch}`,
    },
    {
      id: "n50-idle-llm-wakeups-network-zero",
      passed: n50.llmCalls === b50.idleLlmCalls && n50.wakeupsPerSec <= b50.maxBurstWakeupsPerSec && n50.networkAttempts <= b50.maxNetworkAttempts,
      detail: `llm=${n50.llmCalls}, wakeups/s=${n50.wakeupsPerSec}, net=${n50.networkAttempts}`,
    },
  ];

  return {
    schemaVersion: PERF_CONTRACT_SCHEMA,
    contractId: PERF_CONTRACT_ID,
    alignedWith: ALIGNED_CONTRACT_ID,
    scope: HANDAN_SCOPE,
    mode,
    ok: checks.every((c) => c.passed),
    dataEqualsAuthority: false,
    proposalOnly: true,
    grantsAuthority: false,
    macosGuiTccUsed: false,
    wallClockMs: UNMEASURED,
    liveCuttlefishExecution: UNMEASURED,
    reconnectLatencyP95Ms: UNMEASURED,
    changeFailureRate: UNMEASURED,
    crashRate: UNMEASURED,
    budgets: PERF_CONTRACT_BUDGETS,
    n5,
    n50,
    checks,
  };
}

const isEntrypoint =
  typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const report = await evaluatePerfContract();
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `Perf Contract (${report.contractId}, aligned: ${report.alignedWith}) — ${report.ok ? "PASS" : "FAIL"} [wallClockMs=${report.wallClockMs}, liveCuttlefish=${report.liveCuttlefishExecution}]`,
    );
    for (const c of report.checks) {
      console.log(`  [${c.passed ? "OK" : "FAIL"}] ${c.id}: ${c.detail}`);
    }
  }
  process.exitCode = report.ok ? 0 : 1;
}
