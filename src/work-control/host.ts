import { createClient, type Client } from "@osdk/client";
import {
  createActionAuditLog,
  type ActionApprovalHandler,
  type ActionAuditLog,
  type ActionExecutionOptions,
  type ActionOutcome,
  type ActionPipeline,
} from "@itonami/series-app/action";
import { WORK_CONTROL_ONTOLOGY_IR_JSON } from "../../.generated/work-control-sdk/ontology-ir.js";
import { WORK_CONTROL_QUERY_TYPES } from "../../ontology/work-control-queries.ts";
import {
  createFoundryActionPath,
  type FoundryActionRequest,
} from "../osdk-host/action-path.ts";
import {
  InProcessFoundryHost,
  VIRTUAL_ORIGIN,
  assertNoPlaintextPiiEgress,
  loadOntologyModel,
  ontologyRidOf,
  parseOntologyIr,
  type ActionValidator,
  type Json,
  type ParsedModel,
  type QueryHandler,
} from "../osdk-host/in-process-foundry.ts";
import { computeShortestWorkRoute, MIN_EDGE_WEIGHT } from "./dijkstra.ts";
import {
  aggregateFlowEfficiency,
  estimateWorkItemLifecycle,
  type StageBaselineInput,
  type WaitCategory,
  type WorkControlStage,
  type WorkItemStage,
} from "./estimator.ts";
import {
  checkAtomicResourceAdmission,
  computeLittlesLawLeadTimeDays,
  createInitialMimoPidState,
  detectWorkItemCycle,
  evaluateGoldrattBuffer,
  selectPrimaryTocDrum,
  stepMimoPidController,
  validateWorkerScopeCeiling,
  type AndonLevel,
  type BufferZone,
  type DrumResourceType,
} from "./toc-dbr.ts";

export const WORK_CONTROL_ONTOLOGY_ID = "itonami-work-control";
export const WORK_CONTROL_ONTOLOGY_RID = ontologyRidOf(WORK_CONTROL_ONTOLOGY_ID);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

/** Per-host counter of active human-approved L4-owner execution scopes. */
const humanL4ScopeDepth = new WeakMap<InProcessFoundryHost, number>();

export function isHumanL4ApprovalActive(host: InProcessFoundryHost): boolean {
  return (humanL4ScopeDepth.get(host) ?? 0) > 0;
}

/**
 * Explicitly scope a human-approved L4-owner operation on a host.
 * Direct calls or agent calls without this scope fail closed during VALIDATE_ONLY.
 */
export async function withHumanL4Approval<T>(host: InProcessFoundryHost, fn: () => Promise<T>): Promise<T> {
  humanL4ScopeDepth.set(host, (humanL4ScopeDepth.get(host) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const next = (humanL4ScopeDepth.get(host) ?? 1) - 1;
    if (next <= 0) humanL4ScopeDepth.delete(host);
    else humanL4ScopeDepth.set(host, next);
  }
}

export interface CreateWorkControlHostOptions {
  /** Pre-parsed model or raw ontology IR JSON text (for WebView/browser usage). */
  model?: ParsedModel;
  ontologyIrJson?: string;
  /** Override path to the compiled work-control-ontology.json file. */
  ontologyPath?: string | URL;
  /** Sealed-only PII guard. Defaults to assertNoPlaintextPiiEgress; pass null to disable. */
  guard?: ((payload: unknown, path: string) => void) | null;
  storeId?: string;
  appScope?: string;
  keyBytes?: Uint8Array;
}

export interface WorkItemStageEstimateQueryResult {
  workItemId: string;
  taskClass: string;
  basis: "prior" | "measured";
  totalP50TouchMs: number;
  totalP80TouchMs: number;
  totalP95TouchMs: number;
  totalP50WaitMs: number;
  totalP80WaitMs: number;
  ccpmProjectBufferMs: number;
  totalP50Tokens: number;
  totalP80Tokens: number;
  expectedFlowEfficiency: number;
  ceilingExceeded: boolean;
  ceilingViolationCode: string;
  recommendedChildCount: number;
  stages: Array<{
    stage: string;
    basis: string;
    sampleCount: number;
    p50TouchMs: number;
    p80TouchMs: number;
    p95TouchMs: number;
    p50WaitMs: number;
    p80WaitMs: number;
    p50Tokens: number;
    p80Tokens: number;
    reworkProbability: number;
    errorProbability: number;
  }>;
}

export interface EvaluateTocDrumQueryResult {
  selectedDrumId: string;
  resourceType: string;
  resourceId: string;
  wipCap: number;
  currentWip: number;
  utilizationPct: number;
  bufferTargetMs: number;
  bufferRemainingMs: number;
  penetrationPct: number;
  zone: BufferZone;
  andonLevel: AndonLevel;
  ropeReleaseOpen: boolean;
  littlesLawLeadTimeDays: number;
  pidDirective: string;
  hysteresisState: string;
  step1Identify: string;
  step2Exploit: string;
  step3Subordinate: string;
  step4Elevate: string;
  step5PreventInertia: string;
}

export interface ComputeDijkstraWorkRouteQueryResult {
  workItemId: string;
  stage: string;
  feasible: boolean;
  selectedWorkerId: string;
  selectedNodeId: string;
  selectedRailId: string;
  expectedWaitMs: number;
  expectedTouchMs: number;
  expectedReworkPenaltyMs: number;
  expectedTotalDelayMs: number;
  drumBufferColor: BufferZone;
  edgeWeightsJson: string;
  runnerUpRouteJson: string;
  hasRunnerUp: boolean;
  prunedReasons: string[];
}

export interface ComputeFlowEfficiencyReportQueryResult {
  scope: string;
  workItemCount: number;
  transitionCount: number;
  runCount: number;
  sumTouchMs: number;
  sumWaitMs: number;
  totalLeadTimeMs: number;
  flowEfficiency: number;
  totalReworkCount: number;
  dominantWaitCategory: string;
  waitBreakdown: Array<{
    category: string;
    waitMs: number;
    touchMs: number;
    sharePct: number;
  }>;
}

function parseIsoMs(val: unknown): number | null {
  if (typeof val !== "string" || val.trim().length === 0) return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : null;
}

function toBaselineInput(row: Json): StageBaselineInput {
  return {
    taskClass: String(row.taskClass ?? "default"),
    stage: String(row.stage ?? "implement") as WorkControlStage,
    railId: typeof row.railId === "string" ? row.railId : undefined,
    modelId: typeof row.modelId === "string" ? row.modelId : undefined,
    sampleCount: Number(row.sampleCount ?? 0),
    basis: row.basis === "measured" ? "measured" : "prior",
    p50TouchMs: Number(row.p50TouchMs ?? 0),
    p80TouchMs: Number(row.p80TouchMs ?? 0),
    p95TouchMs: Number(row.p95TouchMs ?? 0),
    p50WaitMs: Number(row.p50WaitMs ?? 0),
    p80WaitMs: Number(row.p80WaitMs ?? 0),
    p50Tokens: Number(row.p50Tokens ?? 0),
    p80Tokens: Number(row.p80Tokens ?? 0),
    reworkProbability: Number(row.reworkProbability ?? 0),
    errorProbability: Number(row.errorProbability ?? 0),
  };
}

export function queryEstimateWorkItemStages(
  host: InProcessFoundryHost,
  workItemId: string,
  workerId?: string,
): WorkItemStageEstimateQueryResult {
  const item = host.readRow("WorkItem", workItemId);
  const taskClass = String(item?.taskClass ?? "feature");
  const currentStage = (item?.stage as WorkItemStage | undefined) ?? "queued";
  const baselines = host.readAllRows("StageEstimateBaseline").map(toBaselineInput);

  const summary = estimateWorkItemLifecycle({
    taskClass,
    currentStage,
    baselines,
  });

  const targetWorkerId = workerId || (typeof item?.assignedWorkerId === "string" ? item.assignedWorkerId : "");
  const workerRow = targetWorkerId ? host.readRow("WorkerProfile", targetWorkerId) : undefined;

  let ceilingExceeded = Boolean(item?.ceilingExceeded ?? false);
  let ceilingViolationCode = "";
  let recommendedChildCount = 1;

  if (workerRow) {
    const check = validateWorkerScopeCeiling(
      {
        workItemId,
        doneMeans: String(item?.doneMeans ?? ""),
        scopeScore: Number(item?.scopeScore ?? 0),
        estimatedTouchMs: Number(item?.estimatedTouchMs ?? summary.totalP80TouchMs),
        estimatedTokens: Number(item?.estimatedTokens ?? Math.round(summary.totalP80Tokens)),
      },
      {
        workerId: String(workerRow.workerId),
        scopeCeilingScore: Number(workerRow.scopeCeilingScore ?? 0),
        maxTouchMs: Number(workerRow.maxTouchMs ?? 0),
        maxTokensPerRun: Number(workerRow.maxTokensPerRun ?? 0),
        maxTurns: Number(workerRow.maxTurns ?? 0),
      },
    );
    if (!check.ok) {
      ceilingExceeded = true;
      ceilingViolationCode = check.code;
      recommendedChildCount = check.recommendedChildCount;
    } else {
      ceilingExceeded = false;
      ceilingViolationCode = "";
      recommendedChildCount = 1;
    }
  }

  return {
    workItemId,
    taskClass: summary.taskClass,
    basis: summary.basis,
    totalP50TouchMs: summary.totalP50TouchMs,
    totalP80TouchMs: summary.totalP80TouchMs,
    totalP95TouchMs: summary.totalP95TouchMs,
    totalP50WaitMs: summary.totalP50WaitMs,
    totalP80WaitMs: summary.totalP80WaitMs,
    ccpmProjectBufferMs: summary.ccpmProjectBufferMs,
    totalP50Tokens: summary.totalP50Tokens,
    totalP80Tokens: summary.totalP80Tokens,
    expectedFlowEfficiency: summary.expectedFlowEfficiency,
    ceilingExceeded,
    ceilingViolationCode,
    recommendedChildCount,
    stages: summary.stages,
  };
}

export function queryEvaluateTocDrumAndBuffers(
  host: InProcessFoundryHost,
  drumId?: string,
  throughput7dOverride?: number,
): EvaluateTocDrumQueryResult {
  const allDrums = host.readAllRows("TocConstraintDrum");
  const scoped = drumId ? allDrums.filter((d) => String(d.drumId) === drumId) : allDrums;

  const selected = selectPrimaryTocDrum(
    scoped.map((d) => ({
      drumId: String(d.drumId),
      resourceType: String(d.resourceType ?? "worker") as DrumResourceType,
      resourceId: String(d.resourceId ?? d.drumId),
      wipCap: Number(d.wipCap ?? 1),
      currentWip: Number(d.currentWip ?? 0),
      bufferTargetMs: Number(d.bufferTargetMs ?? 0),
      bufferRemainingMs: Number(d.bufferRemainingMs ?? 0),
      measuredThroughputPerHr: Number(d.measuredThroughputPerHr ?? 0),
      ropeReleaseOpen: typeof d.ropeReleaseOpen === "boolean" ? d.ropeReleaseOpen : undefined,
    })),
  );

  if (!selected) {
    return {
      selectedDrumId: "",
      resourceType: "none",
      resourceId: "",
      wipCap: 0,
      currentWip: 0,
      utilizationPct: 0,
      bufferTargetMs: 0,
      bufferRemainingMs: 0,
      penetrationPct: 0,
      zone: "green",
      andonLevel: "green-ok",
      ropeReleaseOpen: false,
      littlesLawLeadTimeDays: 0,
      pidDirective: "nominal",
      hysteresisState: "clear",
      step1Identify: "No TocConstraintDrum registered.",
      step2Exploit: "Register a TocConstraintDrum before admitting runs.",
      step3Subordinate: "Hold rope closed until a constraint drum is declared.",
      step4Elevate: "N/A",
      step5PreventInertia: "Re-evaluate once drums are registered.",
    };
  }

  const throughput7d =
    typeof throughput7dOverride === "number" && Number.isFinite(throughput7dOverride)
      ? throughput7dOverride
      : selected.measuredThroughputPerHr * 24 * 7;
  const rawLeadTimeDays = computeLittlesLawLeadTimeDays(selected.currentWip, throughput7d);
  const littlesLawLeadTimeDays = Number.isFinite(rawLeadTimeDays) ? rawLeadTimeDays : -1;

  // Derive MIMO PID metrics from observed ExecutionRun rows
  const runs = host.readAllRows("ExecutionRun");
  const finishedRuns = runs.filter((r) => r.status === "completed" || r.status === "failed" || r.status === "escalated");
  let tokenEfficiencyPct = 75;
  let taskCycleTimeSec = 300;
  let qualityYieldPct = 95;
  if (finishedRuns.length > 0) {
    const completed = finishedRuns.filter((r) => r.status === "completed").length;
    qualityYieldPct = (completed / finishedRuns.length) * 100;
    let totalCycleMs = 0;
    let totalInput = 0;
    let totalCached = 0;
    for (const r of finishedRuns) {
      totalCycleMs += Number(r.touchMs ?? 0) + Number(r.queueWaitMs ?? 0);
      totalInput += Math.max(0, Number(r.inputTokens ?? 0));
      totalCached += Math.max(0, Number(r.cachedTokens ?? 0));
    }
    taskCycleTimeSec = totalCycleMs / finishedRuns.length / 1000;
    if (totalInput > 0) {
      tokenEfficiencyPct = Math.min(100, 50 + (totalCached / totalInput) * 50);
    }
  }

  const pid = stepMimoPidController(createInitialMimoPidState(), {
    tokenEfficiencyPct,
    taskCycleTimeSec,
    qualityYieldPct,
    andonLevel: selected.andonLevel,
  });

  return {
    selectedDrumId: selected.drumId,
    resourceType: selected.resourceType,
    resourceId: selected.resourceId,
    wipCap: selected.wipCap,
    currentWip: selected.currentWip,
    utilizationPct: selected.utilizationPct,
    bufferTargetMs: selected.bufferTargetMs,
    bufferRemainingMs: selected.bufferRemainingMs,
    penetrationPct: selected.penetrationPct,
    zone: selected.zone,
    andonLevel: selected.andonLevel,
    ropeReleaseOpen: selected.ropeReleaseOpen,
    littlesLawLeadTimeDays,
    pidDirective: pid.directive,
    hysteresisState: pid.hysteresisState,
    step1Identify: selected.step1Identify,
    step2Exploit: selected.step2Exploit,
    step3Subordinate: selected.step3Subordinate,
    step4Elevate: selected.step4Elevate,
    step5PreventInertia: selected.step5PreventInertia,
  };
}

export function queryComputeDijkstraWorkRoute(
  host: InProcessFoundryHost,
  params: {
    workItemId: string;
    stage: string;
    nowIso?: string;
    requireWriteAllowed?: boolean;
    expediteRed?: boolean;
  },
): ComputeDijkstraWorkRouteQueryResult {
  const item = host.readRow("WorkItem", params.workItemId);
  if (!item) {
    return {
      workItemId: params.workItemId,
      stage: params.stage,
      feasible: false,
      selectedWorkerId: "",
      selectedNodeId: "",
      selectedRailId: "",
      expectedWaitMs: 0,
      expectedTouchMs: 0,
      expectedReworkPenaltyMs: 0,
      expectedTotalDelayMs: 0,
      drumBufferColor: "red",
      edgeWeightsJson: "[]",
      runnerUpRouteJson: "null",
      hasRunnerUp: false,
      prunedReasons: [`workItem:${params.workItemId}:not-found`],
    };
  }

  const baselines = host
    .readAllRows("StageEstimateBaseline")
    .filter((b) => String(b.taskClass) === String(item.taskClass) && String(b.stage) === params.stage)
    .sort((a, b) => Number(b.sampleCount ?? 0) - Number(a.sampleCount ?? 0));
  const bestBaseline = baselines[0];

  const drumRow =
    typeof item.constraintDrumId === "string" && item.constraintDrumId.length > 0
      ? host.readRow("TocConstraintDrum", item.constraintDrumId)
      : undefined;
  const fallbackDrum = !drumRow
    ? selectPrimaryTocDrum(
        host.readAllRows("TocConstraintDrum").map((d) => ({
          drumId: String(d.drumId),
          resourceType: String(d.resourceType ?? "worker") as DrumResourceType,
          resourceId: String(d.resourceId ?? d.drumId),
          wipCap: Number(d.wipCap ?? 1),
          currentWip: Number(d.currentWip ?? 0),
          bufferTargetMs: Number(d.bufferTargetMs ?? 0),
          bufferRemainingMs: Number(d.bufferRemainingMs ?? 0),
          measuredThroughputPerHr: Number(d.measuredThroughputPerHr ?? 0),
          ropeReleaseOpen: typeof d.ropeReleaseOpen === "boolean" ? d.ropeReleaseOpen : undefined,
        })),
      )
    : null;

  const drum = drumRow
    ? {
        drumId: String(drumRow.drumId),
        zone: (drumRow.zone as BufferZone) ?? "green",
        andonLevel: (drumRow.andonLevel as AndonLevel) ?? "green-ok",
        ropeReleaseOpen: Boolean(drumRow.ropeReleaseOpen),
        wipCap: Number(drumRow.wipCap ?? 1),
        currentWip: Number(drumRow.currentWip ?? 0),
      }
    : fallbackDrum
      ? {
          drumId: fallbackDrum.drumId,
          zone: fallbackDrum.zone,
          andonLevel: fallbackDrum.andonLevel,
          ropeReleaseOpen: fallbackDrum.ropeReleaseOpen,
          wipCap: fallbackDrum.wipCap,
          currentWip: fallbackDrum.currentWip,
        }
      : null;

  const workers = host.readAllRows("WorkerProfile").map((w) => ({
    workerId: String(w.workerId),
    scopeCeilingScore: Number(w.scopeCeilingScore ?? 0),
    maxTouchMs: Number(w.maxTouchMs ?? 0),
    maxTokensPerRun: Number(w.maxTokensPerRun ?? 0),
    maxTurns: Number(w.maxTurns ?? 0),
    wipLimit: Number(w.wipLimit ?? 1),
    activeWip: Number(w.activeWip ?? 0),
    allowedRailsJson: typeof w.allowedRailsJson === "string" ? w.allowedRailsJson : "[]",
    stopped: Boolean(w.stopped),
    leaseExpiresAt: typeof w.leaseExpiresAt === "string" ? w.leaseExpiresAt : undefined,
  }));

  const nodes = host.readAllRows("ComputeNode").map((n) => ({
    nodeId: String(n.nodeId),
    trusted: Boolean(n.trusted),
    activeRuns: Number(n.activeRuns ?? 0),
    maxRuns: Number(n.maxRuns ?? 1),
    pressureLevel: Number(n.pressureLevel ?? 0),
    memFreePct: Number(n.memFreePct ?? 50),
    loadAvg1m: Number(n.loadAvg1m ?? 0),
  }));

  const rails = host.readAllRows("InferenceRail").map((r) => ({
    railId: String(r.railId),
    nodeId: String(r.nodeId ?? ""),
    isOptIn: Boolean(r.isOptIn),
    agentCapable: Boolean(r.agentCapable),
    breakerOpenUntil: typeof r.breakerOpenUntil === "string" ? r.breakerOpenUntil : undefined,
    concurrencyLimit: Number(r.concurrencyLimit ?? 1),
    inFlightCount: Number(r.inFlightCount ?? 0),
    ewmaQueueWaitMs: Number(r.ewmaQueueWaitMs ?? 0),
    ewmaTtftMs: Number(r.ewmaTtftMs ?? 0),
    ewmaTokPerSec: Number(r.ewmaTokPerSec ?? 40),
    recentErrorRate: Number(r.recentErrorRate ?? 0),
    costPer1kTokensUsd: Number(r.costPer1kTokensUsd ?? 0),
    maxOutputCap: Number(r.maxOutputCap ?? 4096),
    successCount: Number(r.successCount ?? 0),
    failurePenalty: Number(r.failurePenalty ?? 0),
  }));

  const route = computeShortestWorkRoute({
    workItem: {
      workItemId: String(item.workItemId),
      doneMeans: String(item.doneMeans ?? ""),
      scopeScore: Number(item.scopeScore ?? 0),
      estimatedTouchMs: Number(item.estimatedTouchMs ?? 0),
      estimatedWaitMs: Number(item.estimatedWaitMs ?? 0),
      estimatedTokens: Number(item.estimatedTokens ?? 0),
      bufferColor: (item.bufferColor as BufferZone) ?? "green",
      reworkProbability: bestBaseline ? Number(bestBaseline.reworkProbability ?? 0.08) : undefined,
      errorProbability: bestBaseline ? Number(bestBaseline.errorProbability ?? 0.02) : undefined,
    },
    stage: params.stage,
    workers,
    nodes,
    rails,
    drum,
    nowIso: params.nowIso,
    requireWriteAllowed: params.requireWriteAllowed,
    expediteRed: params.expediteRed,
  });

  return {
    workItemId: params.workItemId,
    stage: params.stage,
    feasible: route.feasible,
    selectedWorkerId: route.selected?.workerId ?? "",
    selectedNodeId: route.selected?.nodeId ?? "",
    selectedRailId: route.selected?.railId ?? "",
    expectedWaitMs: route.selected?.expectedWaitMs ?? 0,
    expectedTouchMs: route.selected?.expectedTouchMs ?? 0,
    expectedReworkPenaltyMs: route.selected?.expectedReworkPenaltyMs ?? 0,
    expectedTotalDelayMs: route.selected?.expectedTotalDelayMs ?? 0,
    drumBufferColor: route.drumBufferColor,
    edgeWeightsJson: JSON.stringify(route.edgeWeights),
    runnerUpRouteJson: JSON.stringify(route.runnerUp),
    hasRunnerUp: route.runnerUp !== null,
    prunedReasons: route.prunedReasons,
  };
}

export function queryComputeFlowEfficiencyReport(
  host: InProcessFoundryHost,
  workItemId?: string,
): ComputeFlowEfficiencyReportQueryResult {
  const allItems = host.readAllRows("WorkItem");
  const scopedItems = workItemId ? allItems.filter((w) => String(w.workItemId) === workItemId) : allItems;
  const allTransitions = host.readAllRows("StageTransition");
  const scopedTransitions = workItemId
    ? allTransitions.filter((t) => String(t.workItemId) === workItemId)
    : allTransitions;
  const allRuns = host.readAllRows("ExecutionRun");
  const scopedRuns = workItemId ? allRuns.filter((r) => String(r.workItemId) === workItemId) : allRuns;

  const records =
    scopedTransitions.length > 0
      ? scopedTransitions.map((t) => ({
          touchMs: Number(t.touchMs ?? 0),
          waitMs: Number(t.waitMs ?? 0),
          waitCategory: (t.waitCategory as WaitCategory | undefined) ?? "queue",
        }))
      : scopedRuns.length > 0
        ? scopedRuns.map((r) => ({
            touchMs: Number(r.touchMs ?? 0),
            waitMs: Number(r.queueWaitMs ?? 0),
            waitCategory: "queue" as WaitCategory,
          }))
        : scopedItems.map((w) => ({
            touchMs: Number(w.touchTimeMs ?? 0),
            waitMs: Number(w.waitTimeMs ?? 0),
            waitCategory: "queue" as WaitCategory,
          }));

  const agg = aggregateFlowEfficiency(records);
  const totalReworkCount = scopedItems.reduce((acc, w) => acc + Math.max(0, Number(w.reworkCount ?? 0)), 0);

  return {
    scope: workItemId ? `workItem:${workItemId}` : "all",
    workItemCount: scopedItems.length,
    transitionCount: scopedTransitions.length,
    runCount: scopedRuns.length,
    sumTouchMs: agg.sumTouchMs,
    sumWaitMs: agg.sumWaitMs,
    totalLeadTimeMs: agg.totalLeadTimeMs,
    flowEfficiency: agg.flowEfficiency,
    totalReworkCount,
    dominantWaitCategory: agg.dominantWaitCategory,
    waitBreakdown: agg.waitBreakdown,
  };
}

export function createWorkControlQueryHandlers(): Record<string, QueryHandler> {
  return {
    estimateWorkItemStages: {
      metadata: WORK_CONTROL_QUERY_TYPES.estimateWorkItemStages,
      execute(params, host) {
        return queryEstimateWorkItemStages(
          host,
          String(params.workItemId),
          typeof params.workerId === "string" && params.workerId.length > 0 ? params.workerId : undefined,
        );
      },
    },
    evaluateTocDrumAndBuffers: {
      metadata: WORK_CONTROL_QUERY_TYPES.evaluateTocDrumAndBuffers,
      execute(params, host) {
        return queryEvaluateTocDrumAndBuffers(
          host,
          typeof params.drumId === "string" && params.drumId.length > 0 ? params.drumId : undefined,
          typeof params.throughput7d === "number" ? params.throughput7d : undefined,
        );
      },
    },
    computeDijkstraWorkRoute: {
      metadata: WORK_CONTROL_QUERY_TYPES.computeDijkstraWorkRoute,
      execute(params, host) {
        return queryComputeDijkstraWorkRoute(host, {
          workItemId: String(params.workItemId),
          stage: String(params.stage),
          nowIso: typeof params.nowIso === "string" ? params.nowIso : undefined,
          requireWriteAllowed: typeof params.requireWriteAllowed === "boolean" ? params.requireWriteAllowed : undefined,
          expediteRed: typeof params.expediteRed === "boolean" ? params.expediteRed : undefined,
        });
      },
    },
    computeFlowEfficiencyReport: {
      metadata: WORK_CONTROL_QUERY_TYPES.computeFlowEfficiencyReport,
      execute(params, host) {
        return queryComputeFlowEfficiencyReport(
          host,
          typeof params.workItemId === "string" && params.workItemId.length > 0 ? params.workItemId : undefined,
        );
      },
    },
  };
}

export function createWorkControlActionValidators(): Record<string, ActionValidator> {
  return {
    "estimate-and-gate-work-item": ({ values, host }) => {
      const workItemId = String(values.objectToCreateOrModifyParameter ?? "");
      const doneMeans = typeof values.doneMeans === "string" ? values.doneMeans.trim() : "";
      const parentWorkItemId =
        typeof values.parentWorkItemId === "string" ? values.parentWorkItemId.trim() : "";
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];

      if (doneMeans.length === 0) {
        parameterErrors.doneMeans = [{ type: "nonEmptyString", reason: "doneMeans must be non-empty" }];
        submissionCriteria.push({
          configuredFailureMessage: "WorkItem requires non-empty doneMeans.",
          result: "INVALID",
        });
      }

      if (parentWorkItemId.length > 0) {
        const existingItems = host.readAllRows("WorkItem").map((w) => ({
          workItemId: String(w.workItemId),
          parentWorkItemId: typeof w.parentWorkItemId === "string" ? w.parentWorkItemId : undefined,
        }));
        const cycle = detectWorkItemCycle(existingItems, workItemId, parentWorkItemId);
        if (cycle.hasCycle) {
          parameterErrors.parentWorkItemId = [
            { type: "acyclicDag", reason: `parentWorkItemId cycle detected: ${cycle.cyclePath.join(" -> ")}` },
          ];
          submissionCriteria.push({
            configuredFailureMessage: `Acyclic parentWorkItemId violated: ${cycle.cyclePath.join(" -> ")}`,
            result: "INVALID",
          });
        }
      }

      const assignedWorkerId = typeof values.assignedWorkerId === "string" ? values.assignedWorkerId : "";
      if (assignedWorkerId && values.ceilingExceeded === false) {
        const worker = host.readRow("WorkerProfile", assignedWorkerId);
        if (worker) {
          const scopeCheck = validateWorkerScopeCeiling(
            {
              workItemId,
              doneMeans,
              scopeScore: Number(values.scopeScore ?? 0),
              estimatedTouchMs: Number(values.estimatedTouchMs ?? 0),
              estimatedTokens: Number(values.estimatedTokens ?? 0),
            },
            {
              workerId: String(worker.workerId),
              scopeCeilingScore: Number(worker.scopeCeilingScore ?? 0),
              maxTouchMs: Number(worker.maxTouchMs ?? 0),
              maxTokensPerRun: Number(worker.maxTokensPerRun ?? 0),
              maxTurns: Number(worker.maxTurns ?? 0),
            },
          );
          if (!scopeCheck.ok) {
            parameterErrors.scopeScore = [{ type: scopeCheck.code, reason: scopeCheck.violations.join(" ") }];
            submissionCriteria.push({
              configuredFailureMessage: `${scopeCheck.code}: ${scopeCheck.violations.join(" ")}`,
              result: "INVALID",
            });
          }
        }
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "decompose-work-item": ({ values, host }) => {
      const workItemId = String(values.workItemId ?? "");
      const parentWorkItemId =
        typeof values.parentWorkItemId === "string" ? values.parentWorkItemId.trim() : "";
      const doneMeans = typeof values.doneMeans === "string" ? values.doneMeans.trim() : "";
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];

      if (doneMeans.length === 0) {
        parameterErrors.doneMeans = [{ type: "nonEmptyString", reason: "doneMeans must be non-empty" }];
        submissionCriteria.push({
          configuredFailureMessage: "Decomposed child WorkItem requires non-empty doneMeans.",
          result: "INVALID",
        });
      }

      if (parentWorkItemId.length === 0 || !host.readRow("WorkItem", parentWorkItemId)) {
        parameterErrors.parentWorkItemId = [
          { type: "parentNotFound", reason: `Parent WorkItem ${parentWorkItemId} must exist` },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `Cannot decompose WorkItem: parent ${parentWorkItemId} does not exist.`,
          result: "INVALID",
        });
      } else {
        const existingItems = host.readAllRows("WorkItem").map((w) => ({
          workItemId: String(w.workItemId),
          parentWorkItemId: typeof w.parentWorkItemId === "string" ? w.parentWorkItemId : undefined,
        }));
        const cycle = detectWorkItemCycle(existingItems, workItemId, parentWorkItemId);
        if (cycle.hasCycle) {
          parameterErrors.parentWorkItemId = [
            { type: "acyclicDag", reason: `parentWorkItemId cycle detected: ${cycle.cyclePath.join(" -> ")}` },
          ];
          submissionCriteria.push({
            configuredFailureMessage: `Acyclic parentWorkItemId violated: ${cycle.cyclePath.join(" -> ")}`,
            result: "INVALID",
          });
        }
      }

      const assignedWorkerId = typeof values.assignedWorkerId === "string" ? values.assignedWorkerId : "";
      if (assignedWorkerId) {
        const worker = host.readRow("WorkerProfile", assignedWorkerId);
        if (worker) {
          const scopeCheck = validateWorkerScopeCeiling(
            {
              workItemId,
              doneMeans,
              scopeScore: Number(values.scopeScore ?? 0),
              estimatedTouchMs: Number(values.estimatedTouchMs ?? 0),
              estimatedTokens: Number(values.estimatedTokens ?? 0),
            },
            {
              workerId: String(worker.workerId),
              scopeCeilingScore: Number(worker.scopeCeilingScore ?? 0),
              maxTouchMs: Number(worker.maxTouchMs ?? 0),
              maxTokensPerRun: Number(worker.maxTokensPerRun ?? 0),
              maxTurns: Number(worker.maxTurns ?? 0),
            },
          );
          if (!scopeCheck.ok) {
            parameterErrors.scopeScore = [{ type: scopeCheck.code, reason: scopeCheck.violations.join(" ") }];
            submissionCriteria.push({
              configuredFailureMessage: `${scopeCheck.code}: child WorkItem still exceeds worker scope ceiling (${scopeCheck.violations.join(" ")})`,
              result: "INVALID",
            });
          }
        }
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "admit-and-route-work-run": ({ values, host }) => {
      const workItemId = String(values.workItemId ?? "");
      const workerId = String(values.workerId ?? "");
      const nodeId = String(values.nodeId ?? "");
      const railId = String(values.railId ?? "");
      const leaseId = typeof values.leaseId === "string" ? values.leaseId : "";
      const admittedAt = typeof values.admittedAt === "string" ? values.admittedAt : "";
      const startedAt = typeof values.startedAt === "string" ? values.startedAt : "";
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const workItemRow = host.readRow("WorkItem", workItemId);
      if (!workItemRow) {
        parameterErrors.workItemId = [{ type: "objectNotFound", reason: `WorkItem ${workItemId} not found` }];
        submissionCriteria.push({
          configuredFailureMessage: `WorkItem ${workItemId} must exist before run admission.`,
          result: "INVALID",
        });
        return { valid: false, parameterErrors, submissionCriteria };
      }

      if (workItemRow.ceilingExceeded === true) {
        submissionCriteria.push({
          configuredFailureMessage: `WORKER_SCOPE_TOO_LARGE: WorkItem ${workItemId} has ceilingExceeded=true; decompose into 2..10 children before admission.`,
          result: "INVALID",
        });
      }

      // Monotonic timestamp check
      const admittedMs = parseIsoMs(admittedAt);
      if (admittedMs === null) {
        parameterErrors.admittedAt = [{ type: "timestamp", reason: "admittedAt must be a valid ISO-8601 timestamp" }];
        submissionCriteria.push({
          configuredFailureMessage: "admittedAt must be a valid ISO-8601 timestamp.",
          result: "INVALID",
        });
      } else if (startedAt) {
        const startedMs = parseIsoMs(startedAt);
        if (startedMs === null || startedMs < admittedMs) {
          parameterErrors.startedAt = [{ type: "monotonicTimestamp", reason: "startedAt must be >= admittedAt" }];
          submissionCriteria.push({
            configuredFailureMessage: "Monotonic timestamp violated: startedAt < admittedAt.",
            result: "INVALID",
          });
        }
      }

      const drumRow =
        typeof workItemRow.constraintDrumId === "string" && workItemRow.constraintDrumId.length > 0
          ? host.readRow("TocConstraintDrum", workItemRow.constraintDrumId)
          : host.readAllRows("TocConstraintDrum")[0];
      const workerRow = host.readRow("WorkerProfile", workerId);
      const nodeRow = host.readRow("ComputeNode", nodeId);
      const railRow = host.readRow("InferenceRail", railId);

      const activeLeaseIds = new Set<string>(
        host
          .readAllRows("ExecutionRun")
          .filter((r) => (r.status === "admitted" || r.status === "running") && typeof r.leaseId === "string")
          .map((r) => String(r.leaseId)),
      );

      const admission = checkAtomicResourceAdmission({
        workItem: {
          workItemId,
          doneMeans: String(workItemRow.doneMeans ?? ""),
          scopeScore: Number(workItemRow.scopeScore ?? 0),
          estimatedTouchMs: Number(workItemRow.estimatedTouchMs ?? 0),
          estimatedTokens: Number(workItemRow.estimatedTokens ?? 0),
          bufferColor: (workItemRow.bufferColor as BufferZone) ?? "green",
        },
        drum: drumRow
          ? {
              drumId: String(drumRow.drumId),
              wipCap: Number(drumRow.wipCap ?? 0),
              currentWip: Number(drumRow.currentWip ?? 0),
              andonLevel: (drumRow.andonLevel as AndonLevel) ?? "green-ok",
              ropeReleaseOpen: Boolean(drumRow.ropeReleaseOpen),
            }
          : null,
        worker: workerRow
          ? {
              workerId: String(workerRow.workerId),
              scopeCeilingScore: Number(workerRow.scopeCeilingScore ?? 0),
              maxTouchMs: Number(workerRow.maxTouchMs ?? 0),
              maxTokensPerRun: Number(workerRow.maxTokensPerRun ?? 0),
              maxTurns: Number(workerRow.maxTurns ?? 0),
              wipLimit: Number(workerRow.wipLimit ?? 0),
              activeWip: Number(workerRow.activeWip ?? 0),
              allowedRailsJson: typeof workerRow.allowedRailsJson === "string" ? workerRow.allowedRailsJson : "[]",
              stopped: Boolean(workerRow.stopped),
              leaseExpiresAt: typeof workerRow.leaseExpiresAt === "string" ? workerRow.leaseExpiresAt : undefined,
            }
          : null,
        node: nodeRow
          ? {
              nodeId: String(nodeRow.nodeId),
              trusted: Boolean(nodeRow.trusted),
              activeRuns: Number(nodeRow.activeRuns ?? 0),
              maxRuns: Number(nodeRow.maxRuns ?? 0),
              pressureLevel: Number(nodeRow.pressureLevel ?? 0),
            }
          : null,
        rail: railRow
          ? {
              railId: String(railRow.railId),
              nodeId: typeof railRow.nodeId === "string" ? railRow.nodeId : undefined,
              isOptIn: Boolean(railRow.isOptIn),
              agentCapable: Boolean(railRow.agentCapable),
              breakerOpenUntil: typeof railRow.breakerOpenUntil === "string" ? railRow.breakerOpenUntil : undefined,
              concurrencyLimit: Number(railRow.concurrencyLimit ?? 0),
              inFlightCount: Number(railRow.inFlightCount ?? 0),
            }
          : null,
        leaseId,
        activeLeaseIds,
        nowIso: admittedMs !== null ? admittedAt : undefined,
      });

      if (!admission.admitted) {
        for (const reason of admission.reasons) {
          submissionCriteria.push({ configuredFailureMessage: reason, result: "INVALID" });
        }
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "record-stage-transition": ({ values }) => {
      const enteredMs = parseIsoMs(values.enteredAt);
      const exitedMs = parseIsoMs(values.exitedAt);
      const waitMs = Number(values.waitMs ?? -1);
      const touchMs = Number(values.touchMs ?? -1);
      const receiptSha256 = typeof values.receiptSha256 === "string" ? values.receiptSha256.trim() : "";
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];

      if (enteredMs === null || exitedMs === null || exitedMs < enteredMs) {
        parameterErrors.exitedAt = [
          { type: "monotonicTimestamp", reason: "exitedAt must be a valid ISO-8601 timestamp >= enteredAt" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: "Monotonic timestamp violated: exitedAt < enteredAt.",
          result: "INVALID",
        });
      }
      if (!Number.isFinite(waitMs) || waitMs < 0) {
        parameterErrors.waitMs = [{ type: "nonNegative", reason: "waitMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "waitMs must be non-negative.", result: "INVALID" });
      }
      if (!Number.isFinite(touchMs) || touchMs < 0) {
        parameterErrors.touchMs = [{ type: "nonNegative", reason: "touchMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "touchMs must be non-negative.", result: "INVALID" });
      }
      if (receiptSha256.length > 0 && !SHA256_HEX_RE.test(receiptSha256)) {
        parameterErrors.receiptSha256 = [{ type: "sha256Hex", reason: "receiptSha256 must be 64 hex characters" }];
        submissionCriteria.push({
          configuredFailureMessage: "receiptSha256 must be a 64-character lowercase hex SHA-256 digest.",
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "complete-execution-run": ({ values, host }) => {
      const runId = String(values.objectToModifyParameter ?? "");
      const existing = host.readRow("ExecutionRun", runId);
      const originHash = typeof values.originReceiptSha256 === "string" ? values.originReceiptSha256 : "";
      const stdoutHash = typeof values.stdoutSha256 === "string" ? values.stdoutSha256 : "";
      const finishedMs = parseIsoMs(values.finishedAt);
      const startedMs = parseIsoMs(values.startedAt ?? existing?.startedAt);
      const admittedMs = parseIsoMs(existing?.admittedAt);
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];

      if (!SHA256_HEX_RE.test(originHash)) {
        parameterErrors.originReceiptSha256 = [
          { type: "sha256Hex", reason: "originReceiptSha256 must be a 64-hex SHA-256 digest" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: "Completion invariant failed: originReceiptSha256 must be 64 hex characters.",
          result: "INVALID",
        });
      }
      if (!SHA256_HEX_RE.test(stdoutHash)) {
        parameterErrors.stdoutSha256 = [
          { type: "sha256Hex", reason: "stdoutSha256 must be a 64-hex SHA-256 digest" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: "Completion invariant failed: stdoutSha256 must be 64 hex characters.",
          result: "INVALID",
        });
      }
      if (finishedMs === null) {
        parameterErrors.finishedAt = [{ type: "timestamp", reason: "finishedAt must be a valid ISO-8601 timestamp" }];
        submissionCriteria.push({
          configuredFailureMessage: "finishedAt must be a valid ISO-8601 timestamp.",
          result: "INVALID",
        });
      } else {
        if (admittedMs !== null && finishedMs < admittedMs) {
          parameterErrors.finishedAt = [
            { type: "monotonicTimestamp", reason: "finishedAt must be >= admittedAt" },
          ];
          submissionCriteria.push({
            configuredFailureMessage: "Monotonic timestamp violated: finishedAt < admittedAt.",
            result: "INVALID",
          });
        }
        if (startedMs !== null && finishedMs < startedMs) {
          parameterErrors.finishedAt = [
            { type: "monotonicTimestamp", reason: "finishedAt must be >= startedAt" },
          ];
          submissionCriteria.push({
            configuredFailureMessage: "Monotonic timestamp violated: finishedAt < startedAt.",
            result: "INVALID",
          });
        }
        if (admittedMs !== null && startedMs !== null && startedMs < admittedMs) {
          parameterErrors.startedAt = [
            { type: "monotonicTimestamp", reason: "startedAt must be >= admittedAt" },
          ];
          submissionCriteria.push({
            configuredFailureMessage: "Monotonic timestamp violated: startedAt < admittedAt.",
            result: "INVALID",
          });
        }
      }
      if (Number(values.touchMs ?? -1) < 0) {
        parameterErrors.touchMs = [{ type: "nonNegative", reason: "touchMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "touchMs must be non-negative.", result: "INVALID" });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "record-routing-decision": ({ values }) => {
      const authorityTier = String(values.authorityTier ?? "");
      const actorKind = String(values.actorKind ?? "");
      const expectedTotalDelayMs = Number(values.expectedTotalDelayMs ?? 0);
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];

      if (authorityTier === "L4-owner" && actorKind !== "human") {
        parameterErrors.actorKind = [
          { type: "l4OwnerHumanOnly", reason: "L4-owner routing decisions require human approval (actorKind='human')" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: "L4_OWNER_APPROVAL_REQUIRED: L4-owner routing decision requires explicit human actorKind.",
          result: "INVALID",
        });
      }
      if (!Number.isFinite(expectedTotalDelayMs) || expectedTotalDelayMs < MIN_EDGE_WEIGHT) {
        parameterErrors.expectedTotalDelayMs = [
          { type: "minEdgeWeight", reason: `expectedTotalDelayMs must be >= ${MIN_EDGE_WEIGHT}` },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `expectedTotalDelayMs must be >= ${MIN_EDGE_WEIGHT}.`,
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "rebalance-toc-drum": ({ values, host }) => {
      const authorityTier = String(values.authorityTier ?? "");
      const wipCap = Number(values.wipCap ?? 0);
      const currentWip = Number(values.currentWip ?? -1);
      const bufferTargetMs = Number(values.bufferTargetMs ?? 0);
      const bufferRemainingMs = Number(values.bufferRemainingMs ?? 0);
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];

      if (authorityTier === "L4-owner" && !isHumanL4ApprovalActive(host)) {
        parameterErrors.authorityTier = [
          { type: "l4OwnerHumanOnly", reason: "L4-owner drum rebalance requires explicit human approval" },
        ];
        submissionCriteria.push({
          configuredFailureMessage:
            "L4_OWNER_APPROVAL_REQUIRED: L4-owner action rebalance-toc-drum requires explicit human approval.",
          result: "INVALID",
        });
      }
      if (!Number.isSafeInteger(wipCap) || wipCap < 1) {
        parameterErrors.wipCap = [{ type: "positiveInt", reason: "wipCap must be >= 1" }];
        submissionCriteria.push({ configuredFailureMessage: "wipCap must be >= 1.", result: "INVALID" });
      }
      if (!Number.isSafeInteger(currentWip) || currentWip < 0) {
        parameterErrors.currentWip = [{ type: "nonNegativeInt", reason: "currentWip must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "currentWip must be >= 0.", result: "INVALID" });
      }
      const expectedBuf = evaluateGoldrattBuffer(bufferTargetMs, bufferRemainingMs);
      if (values.andonLevel === "red-stop" && values.ropeReleaseOpen === true) {
        parameterErrors.ropeReleaseOpen = [
          { type: "redStopRopeClosed", reason: "ropeReleaseOpen must be false when andonLevel is red-stop" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `DBR Rope invariant: ropeReleaseOpen must be false in red-stop Andon (penetration ${expectedBuf.penetrationPct.toFixed(1)}%).`,
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "register-worker-profile": ({ values }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      if (Number(values.maxTurns ?? 0) <= 0) {
        parameterErrors.maxTurns = [{ type: "positiveInt", reason: "maxTurns must be > 0" }];
        submissionCriteria.push({ configuredFailureMessage: "WorkerProfile maxTurns must be > 0.", result: "INVALID" });
      }
      if (Number(values.wipLimit ?? 0) < 1) {
        parameterErrors.wipLimit = [{ type: "positiveInt", reason: "wipLimit must be >= 1" }];
        submissionCriteria.push({ configuredFailureMessage: "WorkerProfile wipLimit must be >= 1.", result: "INVALID" });
      }
      if (Number(values.scopeCeilingScore ?? 0) <= 0) {
        parameterErrors.scopeCeilingScore = [{ type: "positive", reason: "scopeCeilingScore must be > 0" }];
        submissionCriteria.push({
          configuredFailureMessage: "WorkerProfile scopeCeilingScore must be > 0.",
          result: "INVALID",
        });
      }
      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "update-rail-and-node-telemetry": ({ values }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const errRate = Number(values.recentErrorRate ?? -1);
      if (!Number.isFinite(errRate) || errRate < 0 || errRate > 1) {
        parameterErrors.recentErrorRate = [{ type: "range01", reason: "recentErrorRate must be in [0, 1]" }];
        submissionCriteria.push({
          configuredFailureMessage: "recentErrorRate must be between 0 and 1.",
          result: "INVALID",
        });
      }
      if (Number(values.failurePenalty ?? -1) < 0) {
        parameterErrors.failurePenalty = [{ type: "nonNegative", reason: "failurePenalty must be >= 0" }];
        submissionCriteria.push({
          configuredFailureMessage: "failurePenalty must be non-negative.",
          result: "INVALID",
        });
      }
      if (Number(values.concurrencyLimit ?? 0) < 1) {
        parameterErrors.concurrencyLimit = [{ type: "positiveInt", reason: "concurrencyLimit must be >= 1" }];
        submissionCriteria.push({
          configuredFailureMessage: "concurrencyLimit must be >= 1.",
          result: "INVALID",
        });
      }
      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },
  };
}

let cachedModel: ParsedModel | undefined;

export async function loadWorkControlOntologyModel(ontologyPath?: string | URL): Promise<ParsedModel> {
  if (ontologyPath) {
    return loadOntologyModel(ontologyPath, {
      id: WORK_CONTROL_ONTOLOGY_ID,
      displayName: "Itonami TOC + Dijkstra Work-Control",
      description: "Canonical TOC + Dijkstra Agent Work-Control ontology.",
    });
  }
  if (!cachedModel) {
    cachedModel = parseOntologyIr(WORK_CONTROL_ONTOLOGY_IR_JSON, {
      id: WORK_CONTROL_ONTOLOGY_ID,
      displayName: "Itonami TOC + Dijkstra Work-Control",
      description: "Canonical TOC + Dijkstra Agent Work-Control ontology.",
    });
  }
  return cachedModel;
}

export async function createWorkControlHost(
  options: CreateWorkControlHostOptions = {},
): Promise<InProcessFoundryHost> {
  const model =
    options.model ??
    (options.ontologyIrJson
      ? parseOntologyIr(options.ontologyIrJson, {
          id: WORK_CONTROL_ONTOLOGY_ID,
          displayName: "Itonami TOC + Dijkstra Work-Control",
          description: "Canonical TOC + Dijkstra Agent Work-Control ontology.",
        })
      : await loadWorkControlOntologyModel(options.ontologyPath));

  return new InProcessFoundryHost({
    model,
    guard: options.guard === null ? undefined : (options.guard ?? assertNoPlaintextPiiEgress),
    queries: createWorkControlQueryHandlers(),
    actionValidators: createWorkControlActionValidators(),
    appScope: options.appScope ?? "app-itonami-work-control",
    storeId: options.storeId ?? "itonami-work-control-store",
    keyBytes: options.keyBytes,
  });
}

export interface WorkControlActionPathConfig {
  host: InProcessFoundryHost;
  approve?: ActionApprovalHandler | null;
  auditLog?: ActionAuditLog;
  now?: () => string;
}

/**
 * AWAI-4380 action path for Work-Control backed by createFoundryActionPath:
 * VALIDATE_ONLY -> fail-closed Approve -> VALIDATE_AND_EXECUTE (returnEdits: "ALL").
 * Enforces L4-owner fail-closed guard: only explicit human actor + human approval can
 * pass an L4-owner operation.
 */
export function createWorkControlActionPath({
  host,
  approve = null,
  auditLog = createActionAuditLog(),
  now = () => new Date().toISOString(),
}: WorkControlActionPathConfig): ActionPipeline<FoundryActionRequest, Json, Json> {
  const basePath = createFoundryActionPath({ host, approve, auditLog, now });

  const isL4Request = (req: FoundryActionRequest): boolean =>
    req?.args?.authorityTier === "L4-owner";

  const isHumanActor = (req: FoundryActionRequest): boolean => {
    if (typeof req?.actor === "string") return req.actor === "human";
    return req?.actor?.kind === "human";
  };

  const wrapApprover = (
    req: FoundryActionRequest,
    overrideApprove?: ActionApprovalHandler<Json, Record<string, unknown>> | null,
  ): ActionApprovalHandler<Json, Record<string, unknown>> | null => {
    const chosen = (overrideApprove !== undefined ? overrideApprove : approve) as
      | ActionApprovalHandler<Json, Record<string, unknown>>
      | null;
    if (!isL4Request(req)) return chosen ?? null;
    if (!isHumanActor(req)) {
      return () => ({ approved: false, reason: "L4_OWNER_HUMAN_APPROVAL_REQUIRED" });
    }
    if (typeof chosen !== "function") {
      return () => ({ approved: false, reason: "L4_OWNER_HUMAN_APPROVAL_REQUIRED" });
    }
    return async (ctx) => {
      const decision = await chosen(ctx);
      if (decision === true) return { approved: true, approver: ctx.actor.id ?? "human" };
      if (decision && typeof decision === "object" && decision.approved === true) {
        return {
          approved: true,
          approver: decision.approver ?? ctx.actor.id ?? "human",
          reason: decision.reason ?? null,
        };
      }
      return decision;
    };
  };

  const runWithL4Scope = async <T>(req: FoundryActionRequest, fn: () => Promise<T>): Promise<T> => {
    if (isL4Request(req) && isHumanActor(req)) {
      return await withHumanL4Approval(host, fn);
    }
    return await fn();
  };

  return Object.freeze({
    dryRun(request: FoundryActionRequest, options?: Pick<ActionExecutionOptions<Json>, "recordAudit">): Promise<ActionOutcome<Json, Json>> {
      return runWithL4Scope(request, () => basePath.dryRun(request, options));
    },
    dryRunSync(): never {
      throw new TypeError("Work-Control Foundry action path is async; use dryRun()");
    },
    execute(request: FoundryActionRequest, options: ActionExecutionOptions<Json> = {}): Promise<ActionOutcome<Json, Json>> {
      const effectiveApprove = wrapApprover(request, options.approve);
      return runWithL4Scope(request, () =>
        basePath.execute(request, {
          ...options,
          approve: effectiveApprove,
        }),
      );
    },
    executeSync(): never {
      throw new TypeError("Work-Control Foundry action path is async; use execute()");
    },
    readAudit: () => auditLog.read(),
    auditLog,
  });
}

export async function createWorkControlClient(options: CreateWorkControlHostOptions = {}): Promise<{
  host: InProcessFoundryHost;
  client: Client;
  actionPath: ActionPipeline<FoundryActionRequest, Json, Json>;
}> {
  const host = await createWorkControlHost(options);
  const client = createClient(
    VIRTUAL_ORIGIN,
    host.model.rid,
    async () => "in-process",
    { logger: undefined } as never,
    host.fetchFn,
  );
  const actionPath = createWorkControlActionPath({ host });
  return { host, client, actionPath };
}
