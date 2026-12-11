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
import {
  DEFAULT_AWAI_VM_EXECUTION_POLICY,
  evaluateAwaiVmExecutionPlaneCompliance,
  validateAwaiVmExecutionPolicy,
  type AwaiVmExecutionPlaneSnapshot,
  type AwaiVmExecutionPolicyInput,
  type AwaiVmPlaneStatus,
  type ExecutionPlaneComplianceResult,
  type ExecutionPlaneKind,
} from "./awai-vm-policy.ts";
import {
  summarizeVmDappDebugHealth,
  validateVmDappDebugRun,
  type VmDappDebugHealthResult,
  type VmDappDebugRunInput,
} from "./vm-dapp-debug.ts";
import {
  DEFAULT_WORKTREE_CAP,
  computeOrgOsdkMigrationPlan,
  evaluatePrAutonomyPolicy,
  evaluateWorktreeGcPlan,
  isOwnedOrg,
  planNextEngineeringStep,
  validateDeployStageTransition,
  validateOsdkDeployExecutor,
  validateWorktreeReclaim,
  type DeployStage,
  type DeployTargetKind,
  type NextEngineeringStepPlan,
  type OrgOsdkAdoptionInput,
  type OrgOsdkDijkstraPlanResult,
  type PendingDeployInput,
  type PrGovernanceInput,
  type WorktreeGcEligibility,
  type WorktreeGcEvaluationResult,
  type WorktreeSnapshotInput,
  type WorktreeState,
} from "./delivery-control.ts";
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

export interface ComputeNextEngineeringPlanQueryResult {
  activeConstraint: string;
  requiresHumanDecision: boolean;
  hasNextAction: boolean;
  nextActionJson: string;
  runnerUpActionJson: string;
  rankedQueueCount: number;
  prunedCount: number;
  prunedReasons: string[];
  worktreeCount: number;
  worktreeCap: number;
  worktreeCapExceeded: boolean;
  failingCiPrCount: number;
  readyDeployCount: number;
  mergeablePrCount: number;
  osdkMigrationGapCount: number;
}

function toWorktreeSnapshot(row: Json): WorktreeSnapshotInput {
  return {
    worktreeId: String(row.worktreeId),
    hostId: String(row.hostId ?? ""),
    repoId: String(row.repoId ?? ""),
    org: String(row.org ?? ""),
    worktreePath: String(row.worktreePath ?? ""),
    branchName: String(row.branchName ?? ""),
    state: String(row.state ?? "active") as WorktreeState,
    gcEligibility: String(row.gcEligibility ?? "protected-active") as WorktreeGcEligibility,
    diskKiB: Number(row.diskKiB ?? 0),
    linkedPrId: typeof row.linkedPrId === "string" ? row.linkedPrId : undefined,
    linkedPrState:
      row.linkedPrState === "open" ||
      row.linkedPrState === "merged" ||
      row.linkedPrState === "closed" ||
      row.linkedPrState === "none"
        ? row.linkedPrState
        : undefined,
    worktreeCap: Number(row.worktreeCap ?? DEFAULT_WORKTREE_CAP),
    hasUncommittedChanges: Boolean(row.hasUncommittedChanges),
    hasActiveSession: Boolean(row.hasActiveSession),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
  };
}

function toOrgOsdkAdoptionInput(row: Json): OrgOsdkAdoptionInput {
  return {
    repoId: String(row.repoId),
    org: String(row.org ?? ""),
    hasOntologyMts: Boolean(row.hasOntologyMts),
    hasOsdkClient: Boolean(row.hasOsdkClient),
    shellScriptCount: Number(row.shellScriptCount ?? 0),
    osdkDeployReady: Boolean(row.osdkDeployReady),
    openPrCount: Number(row.openPrCount ?? 0),
    localWorktreeCount: Number(row.localWorktreeCount ?? 0),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
  };
}

export function queryEvaluateWorktreeGc(
  host: InProcessFoundryHost,
  hostId?: string,
  worktreeCap?: number,
): WorktreeGcEvaluationResult {
  const rows = host.readAllRows("WorktreeControlRecord").map(toWorktreeSnapshot);
  return evaluateWorktreeGcPlan(rows, {
    hostId: hostId && hostId.length > 0 ? hostId : undefined,
    worktreeCap: typeof worktreeCap === "number" && Number.isSafeInteger(worktreeCap) ? worktreeCap : undefined,
  });
}

export function queryComputeOrgOsdkDijkstraPlan(
  host: InProcessFoundryHost,
  orgs?: readonly string[],
): OrgOsdkDijkstraPlanResult {
  const rows = host.readAllRows("OrgOsdkAdoptionRecord").map(toOrgOsdkAdoptionInput);
  return computeOrgOsdkMigrationPlan(rows, {
    orgs: orgs && orgs.length > 0 ? orgs : undefined,
  });
}

const NEXT_DEPLOY_STAGE_BY_PASSED: Partial<Record<DeployStage, DeployStage>> = {
  precheck: "build",
  build: "verify",
  verify: "deploy",
  deploy: "live-readback",
  "live-readback": "completed",
};

export function planNextEngineeringStepFromHost(
  host: InProcessFoundryHost,
  options: { hostId?: string; worktreeCap?: number; orgs?: readonly string[] } = {},
): NextEngineeringStepPlan {
  const worktrees = host.readAllRows("WorktreeControlRecord").map(toWorktreeSnapshot);
  const osdkAdoption = host.readAllRows("OrgOsdkAdoptionRecord").map(toOrgOsdkAdoptionInput);

  // Latest PrGovernancePolicyRun per prId
  const latestPrById = new Map<string, Json>();
  for (const row of host.readAllRows("PrGovernancePolicyRun")) {
    const prId = String(row.prId ?? "");
    if (!prId) continue;
    const prev = latestPrById.get(prId);
    if (!prev || String(row.evaluatedAt ?? "") >= String(prev.evaluatedAt ?? "")) {
      latestPrById.set(prId, row);
    }
  }
  const openPrs: PrGovernanceInput[] = [...latestPrById.values()].map((r) => ({
    prId: String(r.prId),
    repoId: String(r.repoId ?? ""),
    org: String(r.org ?? ""),
    prNumber: Number(r.prNumber ?? 0),
    isDraft: Boolean(r.isDraft),
    ciStatus: (String(r.ciStatus ?? "unknown") as PrGovernanceInput["ciStatus"]),
    mergeable: Boolean(r.mergeable),
    hasMergeConflicts: Boolean(r.hasMergeConflicts),
    reviewState: (String(r.reviewState ?? "none") as PrGovernanceInput["reviewState"]),
    hasSafetyViolation: Boolean(r.hasSafetyViolation),
    isEditorialSensitive: Boolean(r.isEditorialSensitive),
    waitingOnUpstream: Boolean(r.waitingOnUpstream),
  }));

  // Derive pending deploys from DeployPipelineTarget + DeployExecutionReceipt
  const receiptsByTarget = new Map<string, Json[]>();
  for (const rec of host.readAllRows("DeployExecutionReceipt")) {
    const tid = String(rec.targetId ?? "");
    if (!tid) continue;
    const list = receiptsByTarget.get(tid) ?? [];
    list.push(rec);
    receiptsByTarget.set(tid, list);
  }

  const pendingDeploys: PendingDeployInput[] = [];
  for (const target of host.readAllRows("DeployPipelineTarget")) {
    const targetId = String(target.targetId);
    const receipts = (receiptsByTarget.get(targetId) ?? []).sort((a, b) =>
      String(a.finishedAt ?? a.startedAt ?? "").localeCompare(String(b.finishedAt ?? b.startedAt ?? "")),
    );
    const latest = receipts[receipts.length - 1];
    if (latest && (latest.stage === "completed" || latest.stage === "rolled-back")) {
      continue;
    }

    let nextStage: DeployStage = "precheck";
    let precheckPassed = false;
    if (latest) {
      const latestStage = String(latest.stage) as DeployStage;
      if (latest.status === "passed") {
        const computedNext = NEXT_DEPLOY_STAGE_BY_PASSED[latestStage];
        if (!computedNext) continue;
        nextStage = computedNext;
        precheckPassed = Boolean(latest.precheckPassed);
      } else {
        nextStage = latestStage === "precheck" ? "precheck" : "rolled-back";
        precheckPassed = false;
      }
    }

    pendingDeploys.push({
      targetId,
      repoId: String(target.repoId ?? ""),
      org: String(target.targetOrg ?? ""),
      targetKind: String(target.targetKind ?? "cloudflare-workers") as DeployTargetKind,
      executorKind: String(target.executorKind ?? ""),
      entrypointPath: String(target.entrypointPath ?? ""),
      nextStage,
      precheckPassed,
      enabled: Boolean(target.enabled),
    });
  }

  return planNextEngineeringStep({
    hostId: options.hostId,
    worktreeCap: options.worktreeCap,
    worktrees,
    openPrs,
    pendingDeploys,
    osdkAdoption,
    targetOrgs: options.orgs,
  });
}

export function queryComputeNextEngineeringPlan(
  host: InProcessFoundryHost,
  options: { hostId?: string; worktreeCap?: number; orgs?: readonly string[] } = {},
): ComputeNextEngineeringPlanQueryResult {
  const plan = planNextEngineeringStepFromHost(host, options);
  return {
    activeConstraint: plan.activeConstraint,
    requiresHumanDecision: plan.requiresHumanDecision,
    hasNextAction: plan.nextAction !== null,
    nextActionJson: JSON.stringify(plan.nextAction),
    runnerUpActionJson: JSON.stringify(plan.runnerUpAction),
    rankedQueueCount: plan.rankedQueue.length,
    prunedCount: plan.prunedItems.length,
    prunedReasons: plan.prunedItems.map((p) => `${p.category}:${p.id}:${p.reasonCode}`),
    worktreeCount: plan.metrics.worktreeCount,
    worktreeCap: plan.metrics.worktreeCap,
    worktreeCapExceeded: plan.metrics.worktreeCapExceeded,
    failingCiPrCount: plan.metrics.failingCiPrCount,
    readyDeployCount: plan.metrics.readyDeployCount,
    mergeablePrCount: plan.metrics.mergeablePrCount,
    osdkMigrationGapCount: plan.metrics.osdkMigrationGapCount,
  };
}

function toAwaiVmExecutionPolicy(row: Json): AwaiVmExecutionPolicyInput {
  return {
    policyId: String(row.policyId),
    defaultExecutionPlane: String(row.defaultExecutionPlane ?? "awai-vm-linux") as ExecutionPlaneKind,
    macosVerificationRequired: Boolean(row.macosVerificationRequired),
    appleCodesignOnly: Boolean(row.appleCodesignOnly),
    canonicalItonamiRepo: String(row.canonicalItonamiRepo ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.canonicalItonamiRepo),
    awai60Decoupled: Boolean(row.awai60Decoupled),
    limaHomeHint: String(row.limaHomeHint ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.limaHomeHint),
    zeroShellEnforced: Boolean(row.zeroShellEnforced),
    updatedAt: String(row.updatedAt ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.updatedAt),
  };
}

function toAwaiVmExecutionPlaneSnapshot(row: Json): AwaiVmExecutionPlaneSnapshot {
  return {
    vmId: String(row.vmId),
    name: String(row.name ?? ""),
    guestArch: String(row.guestArch ?? ""),
    coreEndpoint: String(row.coreEndpoint ?? ""),
    virtualDisplayEnabled: Boolean(row.virtualDisplayEnabled),
    persistentBrowserSessionsEnabled: Boolean(row.persistentBrowserSessionsEnabled),
    status: String(row.status ?? "stopped") as AwaiVmPlaneStatus,
  };
}

export function queryEvaluateExecutionPlaneCompliance(
  host: InProcessFoundryHost,
  options: {
    repoId?: string;
    policyId?: string;
    requestedExecutionPlane?: string;
    requireVirtualDisplay?: boolean;
    requirePersistentBrowserSessions?: boolean;
    appleCodesignOnly?: boolean;
  } = {},
): ExecutionPlaneComplianceResult {
  const allPolicies = host.readAllRows("AwaiVmExecutionPolicy");
  const matchedPolicyRow = options.policyId
    ? host.readRow("AwaiVmExecutionPolicy", options.policyId)
    : host.readRow("AwaiVmExecutionPolicy", DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId) ?? allPolicies[0];

  const policy = matchedPolicyRow ? toAwaiVmExecutionPolicy(matchedPolicyRow) : DEFAULT_AWAI_VM_EXECUTION_POLICY;
  const policySource = matchedPolicyRow ? "registered" : "default";
  const planes = host.readAllRows("AwaiVmExecutionPlaneRecord").map(toAwaiVmExecutionPlaneSnapshot);

  return evaluateAwaiVmExecutionPlaneCompliance({
    policy,
    policySource,
    planes,
    repoId: options.repoId,
    requestedExecutionPlane: options.requestedExecutionPlane,
    requireVirtualDisplay: options.requireVirtualDisplay,
    requirePersistentBrowserSessions: options.requirePersistentBrowserSessions,
    appleCodesignOnly: options.appleCodesignOnly,
  });
}

function toVmDappDebugRunInput(row: Json): VmDappDebugRunInput {
  return {
    runId: String(row.runId ?? ""),
    dappId: String(row.dappId ?? ""),
    repoSlug: String(row.repoSlug ?? ""),
    executionPlane: String(row.executionPlane ?? ""),
    displayMode: String(row.displayMode ?? ""),
    viewport: String(row.viewport ?? ""),
    status: String(row.status ?? ""),
    consoleErrorCount: Number(row.consoleErrorCount ?? 0),
    pageErrorCount: Number(row.pageErrorCount ?? 0),
    failedRequestCount: Number(row.failedRequestCount ?? 0),
    horizontalOverflowPx: Number(row.horizontalOverflowPx ?? 0),
    macosTccPrompts: Number(row.macosTccPrompts ?? 0),
    ...(typeof row.screenshotRef === "string" ? { screenshotRef: row.screenshotRef } : {}),
    capturedAt: String(row.capturedAt ?? ""),
  };
}

export function queryEvaluateVmDappDebugHealth(
  host: InProcessFoundryHost,
  options: { repoSlug?: string; dappId?: string } = {},
): VmDappDebugHealthResult {
  const runs = host.readAllRows("VmDappDebugRun").map(toVmDappDebugRunInput);
  return summarizeVmDappDebugHealth(runs, {
    repoSlug: options.repoSlug,
    dappId: options.dappId,
  });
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
    evaluateWorktreeGc: {
      metadata: WORK_CONTROL_QUERY_TYPES.evaluateWorktreeGc,
      execute(params, host) {
        return queryEvaluateWorktreeGc(
          host,
          typeof params.hostId === "string" && params.hostId.length > 0 ? params.hostId : undefined,
          typeof params.worktreeCap === "number" ? params.worktreeCap : undefined,
        );
      },
    },
    computeOrgOsdkDijkstraPlan: {
      metadata: WORK_CONTROL_QUERY_TYPES.computeOrgOsdkDijkstraPlan,
      execute(params, host) {
        const orgs = Array.isArray(params.orgs)
          ? params.orgs.filter((o): o is string => typeof o === "string" && o.length > 0)
          : undefined;
        return queryComputeOrgOsdkDijkstraPlan(host, orgs);
      },
    },
    computeNextEngineeringPlan: {
      metadata: WORK_CONTROL_QUERY_TYPES.computeNextEngineeringPlan,
      execute(params, host) {
        const orgs = Array.isArray(params.orgs)
          ? params.orgs.filter((o): o is string => typeof o === "string" && o.length > 0)
          : undefined;
        return queryComputeNextEngineeringPlan(host, {
          hostId: typeof params.hostId === "string" && params.hostId.length > 0 ? params.hostId : undefined,
          worktreeCap: typeof params.worktreeCap === "number" ? params.worktreeCap : undefined,
          orgs,
        });
      },
    },
    evaluateExecutionPlaneCompliance: {
      metadata: WORK_CONTROL_QUERY_TYPES.evaluateExecutionPlaneCompliance,
      execute(params, host) {
        return queryEvaluateExecutionPlaneCompliance(host, {
          repoId: typeof params.repoId === "string" && params.repoId.length > 0 ? params.repoId : undefined,
          policyId: typeof params.policyId === "string" && params.policyId.length > 0 ? params.policyId : undefined,
          requestedExecutionPlane:
            typeof params.requestedExecutionPlane === "string" && params.requestedExecutionPlane.length > 0
              ? params.requestedExecutionPlane
              : undefined,
          requireVirtualDisplay:
            typeof params.requireVirtualDisplay === "boolean" ? params.requireVirtualDisplay : undefined,
          requirePersistentBrowserSessions:
            typeof params.requirePersistentBrowserSessions === "boolean"
              ? params.requirePersistentBrowserSessions
              : undefined,
          appleCodesignOnly: typeof params.appleCodesignOnly === "boolean" ? params.appleCodesignOnly : undefined,
        });
      },
    },
    evaluateVmDappDebugHealth: {
      metadata: WORK_CONTROL_QUERY_TYPES.evaluateVmDappDebugHealth,
      execute(params, host) {
        return queryEvaluateVmDappDebugHealth(host, {
          repoSlug: typeof params.repoSlug === "string" && params.repoSlug.length > 0 ? params.repoSlug : undefined,
          dappId: typeof params.dappId === "string" && params.dappId.length > 0 ? params.dappId : undefined,
        });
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

    "record-delivery-stage-run": ({ values, rawParams }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const org = String(rawParams.org ?? values.org ?? "");
      if (!isOwnedOrg(org)) {
        parameterErrors.org = [{ type: "scopeExclusion", reason: `External org '${org}' is denied fail-closed` }];
        submissionCriteria.push({
          configuredFailureMessage: `SCOPE_EXCLUSION_EXTERNAL_ORG: org '${org}' is not an owned org.`,
          result: "INVALID",
        });
      }

      const execCheck = validateOsdkDeployExecutor(
        String(rawParams.executorKind ?? values.executorKind ?? ""),
        String(rawParams.entrypointPath ?? values.entrypointPath ?? ""),
      );
      if (!execCheck.ok) {
        parameterErrors.entrypointPath = [{ type: execCheck.code, reason: execCheck.reasons.join(" ") }];
        submissionCriteria.push({
          configuredFailureMessage: `${execCheck.code}: ${execCheck.reasons.join(" ")}`,
          result: "INVALID",
        });
      }

      const startedMs = parseIsoMs(values.startedAt);
      const finishedMs = values.finishedAt !== undefined ? parseIsoMs(values.finishedAt) : null;
      if (startedMs === null) {
        parameterErrors.startedAt = [{ type: "timestamp", reason: "startedAt must be valid ISO-8601" }];
        submissionCriteria.push({ configuredFailureMessage: "startedAt must be valid ISO-8601.", result: "INVALID" });
      } else if (values.finishedAt !== undefined && (finishedMs === null || finishedMs < startedMs)) {
        parameterErrors.finishedAt = [{ type: "monotonicTimestamp", reason: "finishedAt must be >= startedAt" }];
        submissionCriteria.push({
          configuredFailureMessage: "Monotonic timestamp violated: finishedAt < startedAt.",
          result: "INVALID",
        });
      }
      if (Number(values.waitMs ?? -1) < 0) {
        parameterErrors.waitMs = [{ type: "nonNegative", reason: "waitMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "waitMs must be non-negative.", result: "INVALID" });
      }
      if (Number(values.touchMs ?? -1) < 0) {
        parameterErrors.touchMs = [{ type: "nonNegative", reason: "touchMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "touchMs must be non-negative.", result: "INVALID" });
      }
      const receiptSha = typeof values.receiptSha256 === "string" ? values.receiptSha256.trim() : "";
      if (receiptSha.length > 0 && !SHA256_HEX_RE.test(receiptSha)) {
        parameterErrors.receiptSha256 = [{ type: "sha256Hex", reason: "receiptSha256 must be 64 hex chars" }];
        submissionCriteria.push({
          configuredFailureMessage: "receiptSha256 must be a 64-character hex SHA-256 digest.",
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "register-deploy-target": ({ values, rawParams, host }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const targetOrg = String(rawParams.targetOrg ?? values.targetOrg ?? "");
      if (!isOwnedOrg(targetOrg)) {
        parameterErrors.targetOrg = [
          { type: "scopeExclusion", reason: `targetOrg '${targetOrg}' is outside owned orgs` },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `SCOPE_EXCLUSION_EXTERNAL_ORG: targetOrg '${targetOrg}' is denied fail-closed.`,
          result: "INVALID",
        });
      }

      const execCheck = validateOsdkDeployExecutor(
        String(rawParams.executorKind ?? values.executorKind ?? ""),
        String(rawParams.entrypointPath ?? values.entrypointPath ?? ""),
      );
      if (!execCheck.ok) {
        parameterErrors.entrypointPath = [{ type: execCheck.code, reason: execCheck.reasons.join(" ") }];
        submissionCriteria.push({
          configuredFailureMessage: `${execCheck.code}: ${execCheck.reasons.join(" ")}`,
          result: "INVALID",
        });
      }

      const rollbackRef = typeof values.rollbackRef === "string" ? values.rollbackRef.trim() : "";
      if (rollbackRef.length === 0) {
        parameterErrors.rollbackRef = [{ type: "nonEmptyString", reason: "rollbackRef must be non-empty" }];
        submissionCriteria.push({
          configuredFailureMessage: "DeployPipelineTarget requires a non-empty rollbackRef.",
          result: "INVALID",
        });
      }

      const rawPrechecks = typeof values.requiredPrechecksJson === "string" ? values.requiredPrechecksJson : "";
      let prechecksValid = false;
      try {
        const parsed = JSON.parse(rawPrechecks);
        prechecksValid =
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed.every((item) => typeof item === "string" && item.trim().length > 0);
      } catch {
        prechecksValid = false;
      }
      if (!prechecksValid) {
        parameterErrors.requiredPrechecksJson = [
          { type: "jsonStringArray", reason: "requiredPrechecksJson must be a non-empty JSON string array" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: "DeployPipelineTarget requires at least one precheck in requiredPrechecksJson.",
          result: "INVALID",
        });
      }

      if (String(values.authorityTier ?? "") === "L4-owner" && !isHumanL4ApprovalActive(host)) {
        parameterErrors.authorityTier = [
          { type: "l4OwnerHumanOnly", reason: "L4-owner deploy target registration requires human approval" },
        ];
        submissionCriteria.push({
          configuredFailureMessage:
            "L4_OWNER_APPROVAL_REQUIRED: L4-owner action register-deploy-target requires explicit human approval.",
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "execute-deploy-stage": ({ values, rawParams, host }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const targetId = String(values.targetId ?? rawParams.targetId ?? "");
      const deploymentId = String(values.deploymentId ?? rawParams.deploymentId ?? "");
      const targetRow = host.readRow("DeployPipelineTarget", targetId);

      if (!targetRow) {
        parameterErrors.targetId = [{ type: "objectNotFound", reason: `DeployPipelineTarget ${targetId} not found` }];
        submissionCriteria.push({
          configuredFailureMessage: `DeployPipelineTarget '${targetId}' must be registered before execute-deploy-stage.`,
          result: "INVALID",
        });
      } else {
        if (targetRow.enabled !== true) {
          submissionCriteria.push({
            configuredFailureMessage: `DeployPipelineTarget '${targetId}' is disabled.`,
            result: "INVALID",
          });
        }
        if (!isOwnedOrg(String(targetRow.targetOrg ?? ""))) {
          submissionCriteria.push({
            configuredFailureMessage: `SCOPE_EXCLUSION_EXTERNAL_ORG: DeployPipelineTarget '${targetId}' targetOrg is external.`,
            result: "INVALID",
          });
        }
      }

      const existingReceipts = host
        .readAllRows("DeployExecutionReceipt")
        .filter((r) => String(r.deploymentId) === deploymentId && String(r.targetId) === targetId)
        .map((r) => ({
          stage: String(r.stage ?? ""),
          status: String(r.status ?? ""),
          precheckPassed: Boolean(r.precheckPassed),
        }));

      const transitionCheck = validateDeployStageTransition({
        stage: String(rawParams.stage ?? values.stage ?? "") as DeployStage,
        previousStage: String(values.previousStage ?? rawParams.previousStage ?? ""),
        executorKind: String(rawParams.executorKind ?? values.executorKind ?? ""),
        entrypointPath: String(rawParams.entrypointPath ?? values.entrypointPath ?? ""),
        targetEntrypointPath: targetRow ? String(targetRow.entrypointPath ?? "") : undefined,
        precheckPassed: Boolean(values.precheckPassed),
        status: String(values.status ?? "failed") as "passed" | "failed" | "rolled-back",
        liveReadbackStatus: String(values.liveReadbackStatus ?? "pending") as
          | "pending"
          | "healthy"
          | "degraded"
          | "failed"
          | "rolled-back",
        artifactSha256: typeof values.artifactSha256 === "string" ? values.artifactSha256 : undefined,
        rollbackRef: typeof values.rollbackRef === "string" ? values.rollbackRef : undefined,
        targetRollbackRef: targetRow ? String(targetRow.rollbackRef ?? "") : undefined,
        existingReceipts,
      });

      if (!transitionCheck.ok) {
        parameterErrors.stage = [{ type: transitionCheck.code, reason: transitionCheck.reasons.join(" ") }];
        for (const reason of transitionCheck.reasons) {
          submissionCriteria.push({
            configuredFailureMessage: `${transitionCheck.code}: ${reason}`,
            result: "INVALID",
          });
        }
      }

      const startedMs = parseIsoMs(values.startedAt);
      const finishedMs = parseIsoMs(values.finishedAt);
      if (startedMs === null || finishedMs === null || finishedMs < startedMs) {
        parameterErrors.finishedAt = [
          { type: "monotonicTimestamp", reason: "finishedAt must be a valid ISO-8601 timestamp >= startedAt" },
        ];
        submissionCriteria.push({
          configuredFailureMessage: "Monotonic timestamp violated: finishedAt < startedAt.",
          result: "INVALID",
        });
      }
      if (Number(values.touchMs ?? -1) < 0) {
        parameterErrors.touchMs = [{ type: "nonNegative", reason: "touchMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "touchMs must be non-negative.", result: "INVALID" });
      }
      if (Number(values.waitMs ?? -1) < 0) {
        parameterErrors.waitMs = [{ type: "nonNegative", reason: "waitMs must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "waitMs must be non-negative.", result: "INVALID" });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "record-worktree-action": ({ values, rawParams, host }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const worktreeId = String(values.objectToCreateOrModifyParameter ?? "");
      const org = String(rawParams.org ?? values.org ?? "");
      const hostId = String(values.hostId ?? "");
      const state = String(values.state ?? "");
      const gcEligibility = String(values.gcEligibility ?? "");
      const lastAction = String(values.lastAction ?? "");
      const diskKiB = Number(values.diskKiB ?? -1);
      const worktreeCap = Number(values.worktreeCap ?? 0);
      const hasUncommittedChanges = Boolean(values.hasUncommittedChanges);
      const hasActiveSession = Boolean(values.hasActiveSession);

      if (!isOwnedOrg(org)) {
        parameterErrors.org = [{ type: "scopeExclusion", reason: `External org '${org}' is denied fail-closed` }];
        submissionCriteria.push({
          configuredFailureMessage: `SCOPE_EXCLUSION_EXTERNAL_ORG: org '${org}' is outside owned orgs.`,
          result: "INVALID",
        });
      }
      if (!Number.isSafeInteger(diskKiB) || diskKiB < 0) {
        parameterErrors.diskKiB = [{ type: "nonNegativeInt", reason: "diskKiB must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "diskKiB must be non-negative.", result: "INVALID" });
      }
      if (!Number.isSafeInteger(worktreeCap) || worktreeCap < 1) {
        parameterErrors.worktreeCap = [{ type: "positiveInt", reason: "worktreeCap must be >= 1" }];
        submissionCriteria.push({ configuredFailureMessage: "worktreeCap must be >= 1.", result: "INVALID" });
      }

      const existing = host.readRow("WorktreeControlRecord", worktreeId);
      const isReclaimRequest =
        lastAction === "reclaim" ||
        lastAction === "prune" ||
        state === "reclaimed" ||
        gcEligibility === "reclaimed";

      if (isReclaimRequest) {
        if (existing) {
          const existingCheck = validateWorktreeReclaim({
            worktreeId,
            state: String(existing.state ?? ""),
            gcEligibility: String(existing.gcEligibility ?? ""),
            hasUncommittedChanges: Boolean(existing.hasUncommittedChanges),
            hasActiveSession: Boolean(existing.hasActiveSession),
          });
          if (!existingCheck.ok) {
            parameterErrors.lastAction = [
              { type: existingCheck.code, reason: existingCheck.reasons.join(" ") },
            ];
            for (const r of existingCheck.reasons) {
              submissionCriteria.push({
                configuredFailureMessage: `${existingCheck.code}: ${r}`,
                result: "INVALID",
              });
            }
          }
        }
        const incomingCheck = validateWorktreeReclaim({
          worktreeId,
          state,
          gcEligibility,
          hasUncommittedChanges,
          hasActiveSession,
        });
        if (!incomingCheck.ok) {
          parameterErrors.state = [{ type: incomingCheck.code, reason: incomingCheck.reasons.join(" ") }];
          for (const r of incomingCheck.reasons) {
            submissionCriteria.push({
              configuredFailureMessage: `${incomingCheck.code}: ${r}`,
              result: "INVALID",
            });
          }
        }
      }

      if (lastAction === "allocate" && (!existing || existing.state === "reclaimed")) {
        const activeOnHost = host
          .readAllRows("WorktreeControlRecord")
          .filter((r) => String(r.hostId) === hostId && r.state !== "reclaimed").length;
        const effectiveCap = worktreeCap >= 1 ? worktreeCap : DEFAULT_WORKTREE_CAP;
        if (activeOnHost >= effectiveCap) {
          parameterErrors.worktreeCap = [
            {
              type: "WORKTREE_CAP_EXCEEDED",
              reason: `Host '${hostId}' has ${activeOnHost} active worktrees (cap ${effectiveCap}); reclaim clean worktrees first.`,
            },
          ];
          submissionCriteria.push({
            configuredFailureMessage: `WORKTREE_CAP_EXCEEDED: host '${hostId}' is at ${activeOnHost}/${effectiveCap} worktrees; reclaim clean worktrees before allocating.`,
            result: "INVALID",
          });
        }
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "evaluate-pr-autonomy": ({ values, rawParams }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      if (rawParams.requiresHumanDecision !== false || values.requiresHumanDecision !== false) {
        parameterErrors.requiresHumanDecision = [
          {
            type: "REQUIRES_HUMAN_DECISION_FORBIDDEN",
            reason: "autonomous-pr-policy-v1 requires requiresHumanDecision=false",
          },
        ];
        submissionCriteria.push({
          configuredFailureMessage:
            "REQUIRES_HUMAN_DECISION_FORBIDDEN: autonomous-pr-policy-v1 strictly forbids requiresHumanDecision=true.",
          result: "INVALID",
        });
      }

      const prId = String(values.prId ?? rawParams.prId ?? "");
      const repoId = String(values.repoId ?? rawParams.repoId ?? "");
      const org = String(values.org ?? rawParams.org ?? "");
      const mutationRequested = Boolean(values.mutationRequested);
      const submittedDisposition = String(values.disposition ?? rawParams.disposition ?? "");
      const submittedRule = String(values.matchedRule ?? rawParams.matchedRule ?? "");
      const submittedScopeExcluded = Boolean(values.scopeExcluded);

      const expected = evaluatePrAutonomyPolicy({
        prId,
        repoId,
        org,
        prNumber: Number(values.prNumber ?? 0),
        isDraft: Boolean(values.isDraft),
        ciStatus: String(values.ciStatus ?? "unknown") as PrGovernanceInput["ciStatus"],
        mergeable: Boolean(values.mergeable),
        hasMergeConflicts: Boolean(values.hasMergeConflicts),
        reviewState: String(values.reviewState ?? "none") as PrGovernanceInput["reviewState"],
        hasSafetyViolation: Boolean(values.hasSafetyViolation),
        isEditorialSensitive: Boolean(values.isEditorialSensitive),
        waitingOnUpstream: Boolean(values.waitingOnUpstream),
      });

      if (!isOwnedOrg(org)) {
        if (mutationRequested || submittedDisposition !== "deny-external") {
          parameterErrors.org = [
            {
              type: "SCOPE_EXCLUSION_EXTERNAL_ORG_MUTATION_DENIED",
              reason: `ScopeExclusionPolicy denies any mutation or non-deny disposition on external org '${org}'`,
            },
          ];
          submissionCriteria.push({
            configuredFailureMessage: `SCOPE_EXCLUSION_EXTERNAL_ORG_MUTATION_DENIED: external org '${org}' cannot be mutated; disposition must be 'deny-external' with mutationRequested=false.`,
            result: "INVALID",
          });
        }
      }

      if (submittedDisposition !== expected.disposition) {
        parameterErrors.disposition = [
          {
            type: "POLICY_DISPOSITION_MISMATCH",
            reason: `Expected '${expected.disposition}' (${expected.matchedRule}) under autonomous-pr-policy-v1, got '${submittedDisposition}'`,
          },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `POLICY_DISPOSITION_MISMATCH: autonomous-pr-policy-v1 computes '${expected.disposition}' (${expected.matchedRule}), not '${submittedDisposition}'.`,
          result: "INVALID",
        });
      }

      if (submittedRule !== expected.matchedRule) {
        parameterErrors.matchedRule = [
          {
            type: "POLICY_RULE_MISMATCH",
            reason: `Expected rule '${expected.matchedRule}', got '${submittedRule}'`,
          },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `POLICY_RULE_MISMATCH: expected rule '${expected.matchedRule}', got '${submittedRule}'.`,
          result: "INVALID",
        });
      }

      if (submittedScopeExcluded !== expected.scopeExcluded) {
        parameterErrors.scopeExcluded = [
          {
            type: "SCOPE_EXCLUSION_FLAG_MISMATCH",
            reason: `Expected scopeExcluded=${String(expected.scopeExcluded)}`,
          },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `SCOPE_EXCLUSION_FLAG_MISMATCH: scopeExcluded must be ${String(expected.scopeExcluded)}.`,
          result: "INVALID",
        });
      }

      if (mutationRequested && !expected.mutationAllowed) {
        parameterErrors.mutationRequested = [
          {
            type: "PR_MUTATION_NOT_ALLOWED_FOR_DISPOSITION",
            reason: `Disposition '${expected.disposition}' does not permit PR mutation`,
          },
        ];
        submissionCriteria.push({
          configuredFailureMessage: `PR_MUTATION_NOT_ALLOWED_FOR_DISPOSITION: mutationRequested=true is forbidden for '${expected.disposition}'.`,
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "upsert-org-osdk-adoption": ({ values, rawParams }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const org = String(rawParams.org ?? values.org ?? "");
      if (!isOwnedOrg(org)) {
        parameterErrors.org = [{ type: "scopeExclusion", reason: `External org '${org}' is excluded fail-closed` }];
        submissionCriteria.push({
          configuredFailureMessage: `SCOPE_EXCLUSION_EXTERNAL_ORG: org '${org}' is outside owned orgs.`,
          result: "INVALID",
        });
      }
      if (Number(values.shellScriptCount ?? -1) < 0) {
        parameterErrors.shellScriptCount = [{ type: "nonNegativeInt", reason: "shellScriptCount must be >= 0" }];
        submissionCriteria.push({
          configuredFailureMessage: "shellScriptCount must be non-negative.",
          result: "INVALID",
        });
      }
      if (Number(values.openPrCount ?? -1) < 0) {
        parameterErrors.openPrCount = [{ type: "nonNegativeInt", reason: "openPrCount must be >= 0" }];
        submissionCriteria.push({ configuredFailureMessage: "openPrCount must be non-negative.", result: "INVALID" });
      }
      if (Number(values.localWorktreeCount ?? -1) < 0) {
        parameterErrors.localWorktreeCount = [{ type: "nonNegativeInt", reason: "localWorktreeCount must be >= 0" }];
        submissionCriteria.push({
          configuredFailureMessage: "localWorktreeCount must be non-negative.",
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "upsert-awai-vm-execution-policy": ({ values, rawParams }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const policyId = String(values.objectToCreateOrModifyParameter ?? rawParams.objectToCreateOrModifyParameter ?? "").trim();
      const defaultExecutionPlane = String(rawParams.defaultExecutionPlane ?? values.defaultExecutionPlane ?? "");
      const macosVerificationRequired = Boolean(rawParams.macosVerificationRequired ?? values.macosVerificationRequired);
      const appleCodesignOnly = Boolean(rawParams.appleCodesignOnly ?? values.appleCodesignOnly);
      const canonicalItonamiRepo = String(rawParams.canonicalItonamiRepo ?? values.canonicalItonamiRepo ?? "");
      const limaHomeHint = String(rawParams.limaHomeHint ?? values.limaHomeHint ?? "");

      const check = validateAwaiVmExecutionPolicy({
        policyId,
        defaultExecutionPlane: defaultExecutionPlane as ExecutionPlaneKind,
        macosVerificationRequired,
        appleCodesignOnly,
        canonicalItonamiRepo,
        awai60Decoupled: Boolean(values.awai60Decoupled),
        limaHomeHint,
        zeroShellEnforced: Boolean(values.zeroShellEnforced),
        updatedAt: String(values.updatedAt ?? ""),
      });

      if (!check.ok) {
        for (const reason of check.reasons) {
          submissionCriteria.push({
            configuredFailureMessage: `${check.code}: ${reason}`,
            result: "INVALID",
          });
        }
        if (check.code === "MACOS_VERIFICATION_FORBIDDEN_ON_AWAI_VM") {
          parameterErrors.macosVerificationRequired = [
            { type: check.code, reason: check.reasons.join(" ") },
          ];
        } else if (check.code === "SCOPE_EXCLUSION_NON_OWNED_REPO") {
          parameterErrors.canonicalItonamiRepo = [
            { type: check.code, reason: check.reasons.join(" ") },
          ];
        } else if (check.code === "LIMA_HOME_HINT_REQUIRED") {
          parameterErrors.limaHomeHint = [
            { type: check.code, reason: check.reasons.join(" ") },
          ];
        } else {
          parameterErrors.defaultExecutionPlane = [
            { type: check.code, reason: check.reasons.join(" ") },
          ];
        }
      }

      if (parseIsoMs(values.updatedAt) === null) {
        parameterErrors.updatedAt = [{ type: "timestamp", reason: "updatedAt must be a valid ISO-8601 timestamp" }];
        submissionCriteria.push({
          configuredFailureMessage: "updatedAt must be a valid ISO-8601 timestamp.",
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "register-awai-vm-execution-plane": ({ values }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      if (String(values.name ?? "").trim().length === 0) {
        parameterErrors.name = [{ type: "nonEmptyString", reason: "name must be non-empty" }];
        submissionCriteria.push({ configuredFailureMessage: "Awai VM name must be non-empty.", result: "INVALID" });
      }
      if (String(values.guestArch ?? "").trim().length === 0) {
        parameterErrors.guestArch = [{ type: "nonEmptyString", reason: "guestArch must be non-empty" }];
        submissionCriteria.push({ configuredFailureMessage: "Awai VM guestArch must be non-empty.", result: "INVALID" });
      }
      if (String(values.coreEndpoint ?? "").trim().length === 0) {
        parameterErrors.coreEndpoint = [{ type: "nonEmptyString", reason: "coreEndpoint must be non-empty" }];
        submissionCriteria.push({
          configuredFailureMessage: "Awai VM coreEndpoint must be non-empty.",
          result: "INVALID",
        });
      }

      if (submissionCriteria.length > 0) return { valid: false, parameterErrors, submissionCriteria };
      return { valid: true };
    },

    "record-vm-dapp-debug-run": ({ values, rawParams }) => {
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};

      const runId = String(rawParams.runId ?? values.runId ?? "").trim();
      if (runId.length === 0) {
        parameterErrors.runId = [{ type: "nonEmptyString", reason: "runId must be non-empty" }];
        submissionCriteria.push({ configuredFailureMessage: "runId must be a non-empty string.", result: "INVALID" });
      }

      const executionPlane = String(rawParams.executionPlane ?? values.executionPlane ?? "");
      const displayMode = String(rawParams.displayMode ?? values.displayMode ?? "");
      const status = String(rawParams.status ?? values.status ?? "");
      const dappId = String(rawParams.dappId ?? values.dappId ?? "");
      const repoSlug = String(rawParams.repoSlug ?? values.repoSlug ?? "");
      const viewport = String(rawParams.viewport ?? values.viewport ?? "");
      const consoleErrorCount = (rawParams.consoleErrorCount ?? values.consoleErrorCount) as number;
      const pageErrorCount = (rawParams.pageErrorCount ?? values.pageErrorCount) as number;
      const failedRequestCount = (rawParams.failedRequestCount ?? values.failedRequestCount) as number;
      const horizontalOverflowPx = (rawParams.horizontalOverflowPx ?? values.horizontalOverflowPx) as number;
      const macosTccPrompts = (rawParams.macosTccPrompts ?? values.macosTccPrompts) as number;
      const capturedAt = String(rawParams.capturedAt ?? values.capturedAt ?? "");

      const check = validateVmDappDebugRun({
        runId,
        dappId,
        repoSlug,
        executionPlane,
        displayMode,
        viewport,
        status,
        consoleErrorCount,
        pageErrorCount,
        failedRequestCount,
        horizontalOverflowPx,
        macosTccPrompts,
        capturedAt,
      });

      if (!check.ok) {
        for (const reason of check.reasons) {
          submissionCriteria.push({
            configuredFailureMessage: `${check.code}: ${reason}`,
            result: "INVALID",
          });
        }
        if (check.code === "EXECUTION_PLANE_MUST_BE_AWAI_VM_LINUX") {
          parameterErrors.executionPlane = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "MACOS_TCC_PROMPTS_FORBIDDEN") {
          parameterErrors.macosTccPrompts = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "SCOPE_EXCLUSION_NON_OWNED_REPO") {
          parameterErrors.repoSlug = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "INVALID_DISPLAY_MODE") {
          parameterErrors.displayMode = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "INVALID_DEBUG_STATUS") {
          parameterErrors.status = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "DAPP_ID_REQUIRED") {
          parameterErrors.dappId = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "VIEWPORT_REQUIRED") {
          parameterErrors.viewport = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else if (check.code === "INVALID_HORIZONTAL_OVERFLOW") {
          parameterErrors.horizontalOverflowPx = [{ type: check.code, reason: check.reasons.join(" ") }];
        } else {
          parameterErrors.consoleErrorCount = [{ type: check.code, reason: check.reasons.join(" ") }];
        }
      }

      if (parseIsoMs(values.capturedAt) === null) {
        parameterErrors.capturedAt = [{ type: "timestamp", reason: "capturedAt must be a valid ISO-8601 timestamp" }];
        submissionCriteria.push({
          configuredFailureMessage: "capturedAt must be a valid ISO-8601 timestamp.",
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
