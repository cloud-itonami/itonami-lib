import type { Client } from "@osdk/client";
import type { ActionActorInput, ActionApprovalHandler, ActionOutcome, ActionPipeline } from "@itonami/series-app/action";
import {
  computeDijkstraWorkRoute,
  computeFlowEfficiencyReport,
  estimateWorkItemStages,
  evaluateTocDrumAndBuffers,
} from "../../.generated/work-control-sdk/index.js";
import type { FoundryActionRequest } from "../osdk-host/action-path.ts";
import type { InProcessFoundryHost, Json } from "../osdk-host/in-process-foundry.ts";
import { updateEwmaTelemetry, type EwmaObservation } from "./estimator.ts";
import {
  DEFAULT_AWAI_VM_EXECUTION_POLICY,
  type AwaiVmPlaneStatus,
  type ExecutionPlaneKind,
} from "./awai-vm-policy.ts";
import {
  VM_DAPP_DEBUG_EXECUTION_PLANE,
  type VmDappDebugDisplayMode,
  type VmDappDebugStatus,
} from "./vm-dapp-debug.ts";
import {
  DEFAULT_WORKTREE_CAP,
  DEPLOY_EXECUTOR_KIND,
  evaluatePrAutonomyPolicy,
  type DeliveryStage,
  type DeployStage,
  type DeployTargetKind,
  type OwnedOrg,
  type PrAutonomyEvaluation,
  type PrGovernanceInput,
  type WorktreeActionKind,
  type WorktreeGcEligibility,
  type WorktreeState,
} from "./delivery-control.ts";
import {
  createWorkControlClient,
  type ComputeDijkstraWorkRouteQueryResult,
  type ComputeFlowEfficiencyReportQueryResult,
  type EvaluateTocDrumQueryResult,
  type WorkItemStageEstimateQueryResult,
} from "./host.ts";
import {
  evaluateGoldrattBuffer,
  generateTocFiveFocusingSteps,
  validateWorkerScopeCeiling,
  type BufferZone,
  type DrumResourceType,
} from "./toc-dbr.ts";

export interface WorkControlActionContext {
  host: InProcessFoundryHost;
  client: Client;
  actionPath: ActionPipeline<FoundryActionRequest, Json, Json>;
  actor: ActionActorInput;
  approve: ActionApprovalHandler<Json, Record<string, unknown>>;
  nowIso?: () => string;
}

export interface ExecuteActionCheckedOptions {
  dryRun?: boolean;
  approve?: ActionApprovalHandler<Json, Record<string, unknown>> | null;
}

/**
 * Execute a canonical Work-Control OSDK mutation strictly through the AWAI-4380
 * createFoundryActionPath pipeline (VALIDATE_ONLY -> Approve -> VALIDATE_AND_EXECUTE
 * with returnEdits: "ALL").
 */
export async function executeWorkControlAction(
  ctx: WorkControlActionContext,
  op: string,
  args: Json,
  options: ExecuteActionCheckedOptions = {},
): Promise<ActionOutcome<Json, Json>> {
  const outcome = await ctx.actionPath.execute(
    {
      actor: ctx.actor,
      op,
      args,
      returnEdits: true,
    },
    {
      dryRun: options.dryRun,
      approve: options.approve !== undefined ? options.approve : ctx.approve,
    },
  );
  if (!outcome.ok) {
    throw new Error(`Work-control action ${op} ${outcome.status}: ${outcome.reason ?? "rejected"}`);
  }
  return outcome;
}

export interface SeedTopologyInput {
  drums?: Json[];
  workers?: Json[];
  nodes?: Json[];
  rails?: Json[];
  baselines?: Json[];
}

export async function seedWorkControlTopology(
  ctx: WorkControlActionContext,
  topology: SeedTopologyInput,
): Promise<{ seeded: number }> {
  let seeded = 0;
  for (const node of topology.nodes ?? []) {
    const { nodeId, ...rest } = node;
    await executeWorkControlAction(ctx, "register-compute-node", {
      objectToCreateOrModifyParameter: nodeId,
      ...rest,
    });
    seeded += 1;
  }
  for (const rail of topology.rails ?? []) {
    const { railId, ...rest } = rail;
    await executeWorkControlAction(ctx, "update-rail-and-node-telemetry", {
      objectToCreateOrModifyParameter: railId,
      ...rest,
    });
    seeded += 1;
  }
  for (const worker of topology.workers ?? []) {
    const { workerId, ...rest } = worker;
    await executeWorkControlAction(ctx, "register-worker-profile", {
      objectToCreateOrModifyParameter: workerId,
      ...rest,
    });
    seeded += 1;
  }
  for (const baseline of topology.baselines ?? []) {
    const { baselineId, ...rest } = baseline;
    await executeWorkControlAction(ctx, "upsert-stage-estimate-baseline", {
      objectToCreateOrModifyParameter: baselineId,
      ...rest,
    });
    seeded += 1;
  }
  for (const drum of topology.drums ?? []) {
    const { drumId, ...rest } = drum;
    await executeWorkControlAction(ctx, "rebalance-toc-drum", {
      objectToCreateOrModifyParameter: drumId,
      ...rest,
    });
    seeded += 1;
  }
  return { seeded };
}

export interface AdmittedRoutedRunResult {
  runId: string;
  decisionId: string;
  route: ComputeDijkstraWorkRouteQueryResult;
  runOutcome: ActionOutcome<Json, Json>;
  decisionOutcome: ActionOutcome<Json, Json>;
}

/**
 * Compute Shortest-Expected-Delay Dijkstra route via $Queries and atomically admit
 * the ExecutionRun + record the RoutingDecision via AWAI-4380 action path.
 */
export async function admitAndRouteWorkItem(
  ctx: WorkControlActionContext,
  params: {
    workItemId: string;
    stage: string;
    runId: string;
    decisionId?: string;
    attempt?: number;
    leaseId: string;
    reasoningEffort?: string;
    executionMode?: string;
    authorityTier?: "L2-auto" | "L3-delegated" | "L4-owner";
    requireWriteAllowed?: boolean;
    expediteRed?: boolean;
    nowIso?: string;
  },
): Promise<AdmittedRoutedRunResult> {
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  const route = (await ctx.client(computeDijkstraWorkRoute).executeFunction({
    workItemId: params.workItemId,
    stage: params.stage,
    nowIso: now,
    requireWriteAllowed: params.requireWriteAllowed ?? true,
    expediteRed: params.expediteRed ?? false,
  })) as ComputeDijkstraWorkRouteQueryResult;

  if (!route.feasible) {
    throw new Error(
      `No feasible Dijkstra route for ${params.workItemId} (${params.stage}): ${route.prunedReasons.join(", ")}`,
    );
  }

  const decisionId = params.decisionId ?? `dec-${params.runId}`;
  const actorKind =
    typeof ctx.actor === "string"
      ? ctx.actor === "human"
        ? "human"
        : "agent"
      : ctx.actor?.kind === "human"
        ? "human"
        : "agent";

  const runOutcome = await executeWorkControlAction(ctx, "admit-and-route-work-run", {
    runId: params.runId,
    workItemId: params.workItemId,
    workerId: route.selectedWorkerId,
    nodeId: route.selectedNodeId,
    railId: route.selectedRailId,
    stage: params.stage,
    attempt: params.attempt ?? 1,
    admittedAt: now,
    startedAt: now,
    queueWaitMs: route.expectedWaitMs,
    reasoningEffort: params.reasoningEffort ?? "medium",
    leaseId: params.leaseId,
  });

  const decisionOutcome = await executeWorkControlAction(ctx, "record-routing-decision", {
    decisionId,
    workItemId: params.workItemId,
    stage: params.stage,
    selectedWorkerId: route.selectedWorkerId,
    selectedNodeId: route.selectedNodeId,
    selectedRailId: route.selectedRailId,
    expectedWaitMs: route.expectedWaitMs,
    expectedTouchMs: route.expectedTouchMs,
    expectedReworkPenaltyMs: route.expectedReworkPenaltyMs,
    expectedTotalDelayMs: route.expectedTotalDelayMs,
    edgeWeightsJson: route.edgeWeightsJson,
    runnerUpRouteJson: route.runnerUpRouteJson,
    drumBufferColor: route.drumBufferColor,
    decidedAt: now,
    executionMode: params.executionMode ?? "dijkstra-sed",
    authorityTier: params.authorityTier ?? "L2-auto",
    actorKind,
  });

  return {
    runId: params.runId,
    decisionId,
    route,
    runOutcome,
    decisionOutcome,
  };
}

/**
 * Split an oversized WorkItem into 2..10 scoped child WorkItems via `decompose-work-item`.
 */
export async function decomposeOversizedWorkItem(
  ctx: WorkControlActionContext,
  params: {
    parentWorkItemId: string;
    children: Array<{
      workItemId: string;
      title: string;
      doneMeans: string;
      scopeScore: number;
      estimatedTouchMs: number;
      estimatedWaitMs: number;
      estimatedTokens: number;
      priority?: number;
      assignedWorkerId?: string;
    }>;
    nowIso?: string;
  },
): Promise<{ parentWorkItemId: string; childIds: string[] }> {
  if (params.children.length < 2 || params.children.length > 10) {
    throw new Error(
      `WORKER_SCOPE_TOO_LARGE decomposition requires between 2 and 10 child WorkItems (got ${params.children.length}).`,
    );
  }
  const parent = ctx.host.readRow("WorkItem", params.parentWorkItemId);
  if (!parent) {
    throw new Error(`Parent WorkItem ${params.parentWorkItemId} not found.`);
  }
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  const childIds: string[] = [];

  for (const child of params.children) {
    await executeWorkControlAction(ctx, "decompose-work-item", {
      workItemId: child.workItemId,
      externalIssueId: typeof parent.externalIssueId === "string" ? parent.externalIssueId : "",
      parentWorkItemId: params.parentWorkItemId,
      title: child.title,
      doneMeans: child.doneMeans,
      taskClass: String(parent.taskClass ?? "feature"),
      repoId: typeof parent.repoId === "string" ? parent.repoId : "",
      worktreeId: typeof parent.worktreeId === "string" ? parent.worktreeId : "",
      priority: child.priority ?? Number(parent.priority ?? 1),
      scopeScore: child.scopeScore,
      estimatedTouchMs: child.estimatedTouchMs,
      estimatedWaitMs: child.estimatedWaitMs,
      estimatedTokens: child.estimatedTokens,
      bufferColor: (parent.bufferColor as BufferZone) ?? "green",
      constraintDrumId: typeof parent.constraintDrumId === "string" ? parent.constraintDrumId : "",
      assignedWorkerId: child.assignedWorkerId ?? (typeof parent.assignedWorkerId === "string" ? parent.assignedWorkerId : ""),
      updatedAt: now,
    });
    childIds.push(child.workItemId);
  }

  return { parentWorkItemId: params.parentWorkItemId, childIds };
}

/**
 * Apply an empirical EWMA telemetry update to an InferenceRail via `update-rail-and-node-telemetry`.
 */
export async function applyEwmaTelemetryUpdate(
  ctx: WorkControlActionContext,
  railId: string,
  observation: EwmaObservation,
  breakerDurationMs = 60_000,
  nowIso?: string,
): Promise<ActionOutcome<Json, Json>> {
  const existing = ctx.host.readRow("InferenceRail", railId);
  if (!existing) {
    throw new Error(`InferenceRail ${railId} not found.`);
  }
  const updated = updateEwmaTelemetry(
    {
      ewmaQueueWaitMs: Number(existing.ewmaQueueWaitMs ?? 0),
      ewmaTtftMs: Number(existing.ewmaTtftMs ?? 0),
      ewmaTokPerSec: Number(existing.ewmaTokPerSec ?? 40),
      recentErrorRate: Number(existing.recentErrorRate ?? 0),
      successCount: Number(existing.successCount ?? 0),
      failurePenalty: Number(existing.failurePenalty ?? 0),
    },
    observation,
  );
  const nowMs = Date.parse(nowIso ?? ctx.nowIso?.() ?? new Date().toISOString());
  const breakerOpenUntil = updated.recommendOpenBreaker
    ? new Date(nowMs + breakerDurationMs).toISOString()
    : typeof existing.breakerOpenUntil === "string"
      ? existing.breakerOpenUntil
      : undefined;

  return await executeWorkControlAction(ctx, "update-rail-and-node-telemetry", {
    objectToCreateOrModifyParameter: railId,
    provider: String(existing.provider),
    model: String(existing.model),
    nodeId: String(existing.nodeId),
    authorityHost: String(existing.authorityHost),
    isOptIn: Boolean(existing.isOptIn),
    agentCapable: Boolean(existing.agentCapable),
    ...(breakerOpenUntil ? { breakerOpenUntil } : {}),
    concurrencyLimit: Number(existing.concurrencyLimit),
    inFlightCount: Number(existing.inFlightCount),
    ewmaQueueWaitMs: updated.ewmaQueueWaitMs,
    ewmaTtftMs: updated.ewmaTtftMs,
    ewmaTokPerSec: updated.ewmaTokPerSec,
    recentErrorRate: updated.recentErrorRate,
    costPer1kTokensUsd: Number(existing.costPer1kTokensUsd ?? 0),
    maxOutputCap: Number(existing.maxOutputCap ?? 4096),
    successCount: updated.successCount,
    failurePenalty: updated.failurePenalty,
  });
}

export interface WorkControlSimulationReport {
  host: InProcessFoundryHost;
  client: Client;
  actionPath: ActionPipeline<FoundryActionRequest, Json, Json>;
  estimate: WorkItemStageEstimateQueryResult;
  tocDrum: EvaluateTocDrumQueryResult;
  route: ComputeDijkstraWorkRouteQueryResult;
  flowEfficiency: ComputeFlowEfficiencyReportQueryResult;
  auditCount: number;
}

/**
 * Run a self-contained canonical Work-Control diagnostic scenario (seed topology,
 * estimate work item, check TOC drum, route via Dijkstra + Yen k=2, record transition,
 * complete run, and compute flow efficiency) strictly through OSDK Actions & $Queries.
 */
export async function runWorkControlScenario(options: {
  workItemId?: string;
  taskClass?: string;
  nowIso?: string;
} = {}): Promise<WorkControlSimulationReport> {
  const { host, client, actionPath } = await createWorkControlClient();
  const now = options.nowIso ?? "2026-12-10T12:00:00.000Z";
  const workItemId = options.workItemId ?? "wi-demo-1";
  const taskClass = options.taskClass ?? "feature";

  const ctx: WorkControlActionContext = {
    host,
    client,
    actionPath,
    actor: { kind: "agent", id: "work-control-cli" },
    approve: () => ({ approved: true, approver: "work-control-policy" }),
    nowIso: () => now,
  };

  const buf = evaluateGoldrattBuffer(180_000, 140_000);
  const steps = generateTocFiveFocusingSteps({
    drumId: "drum-primary",
    resourceType: "rail" as DrumResourceType,
    resourceId: "rail-local-a",
    wipCap: 4,
    currentWip: 1,
    zone: buf.zone,
    andonLevel: buf.andonLevel,
    penetrationPct: buf.penetrationPct,
    measuredThroughputPerHr: 3.5,
  });

  await seedWorkControlTopology(ctx, {
    nodes: [
      {
        nodeId: "node-a",
        did: "did:key:z6MkNodeA",
        url: "https://node-a.example.invalid",
        trusted: true,
        activeRuns: 0,
        maxRuns: 4,
        pressureLevel: 1,
        memFreePct: 68.5,
        loadAvg1m: 1.2,
        cachedBundleCidsJson: "[]",
        lastSeenAt: now,
      },
      {
        nodeId: "node-b",
        did: "did:key:z6MkNodeB",
        url: "https://node-b.example.invalid",
        trusted: true,
        activeRuns: 1,
        maxRuns: 4,
        pressureLevel: 2,
        memFreePct: 54.0,
        loadAvg1m: 2.1,
        cachedBundleCidsJson: "[]",
        lastSeenAt: now,
      },
    ],
    rails: [
      {
        railId: "rail-local-a",
        provider: "local-mlx",
        model: "qwen4-35b-a3b",
        nodeId: "node-a",
        authorityHost: "node-a.example.invalid",
        isOptIn: true,
        agentCapable: true,
        concurrencyLimit: 4,
        inFlightCount: 0,
        ewmaQueueWaitMs: 350,
        ewmaTtftMs: 420,
        ewmaTokPerSec: 85,
        recentErrorRate: 0.02,
        costPer1kTokensUsd: 0.0,
        maxOutputCap: 8192,
        successCount: 24,
        failurePenalty: 0,
      },
      {
        railId: "rail-local-b",
        provider: "local-mlx",
        model: "qwen4-35b-a3b",
        nodeId: "node-b",
        authorityHost: "node-b.example.invalid",
        isOptIn: true,
        agentCapable: true,
        concurrencyLimit: 4,
        inFlightCount: 1,
        ewmaQueueWaitMs: 900,
        ewmaTtftMs: 650,
        ewmaTokPerSec: 65,
        recentErrorRate: 0.05,
        costPer1kTokensUsd: 0.0,
        maxOutputCap: 8192,
        successCount: 10,
        failurePenalty: 0.2,
      },
    ],
    workers: [
      {
        workerId: "worker-impl-1",
        profileId: "implementer-default",
        profileArtifactId: "art-impl-v1",
        role: "implementer",
        circleId: "circle-core",
        scopeCeilingScore: 50,
        maxTouchMs: 600_000,
        maxTokensPerRun: 120_000,
        maxTurns: 25,
        wipLimit: 2,
        activeWip: 0,
        allowedRailsJson: JSON.stringify(["rail-local-a", "rail-local-b"]),
        stopped: false,
        leaseExpiresAt: "2026-12-10T18:00:00.000Z",
      },
    ],
    drums: [
      {
        drumId: "drum-primary",
        resourceType: "rail",
        resourceId: "rail-local-a",
        wipCap: 4,
        currentWip: 1,
        bufferTargetMs: buf.bufferTargetMs,
        bufferRemainingMs: buf.bufferRemainingMs,
        penetrationPct: buf.penetrationPct,
        zone: buf.zone,
        andonLevel: buf.andonLevel,
        ropeReleaseOpen: true,
        measuredThroughputPerHr: 3.5,
        ...steps,
        authorityTier: "L2-auto",
        updatedAt: now,
      },
    ],
  });

  const scopeCheck = validateWorkerScopeCeiling(
    {
      workItemId,
      doneMeans: "All work-control unit tests and typecheck pass cleanly.",
      scopeScore: 24,
      estimatedTouchMs: 120_000,
      estimatedTokens: 36_000,
    },
    {
      workerId: "worker-impl-1",
      scopeCeilingScore: 50,
      maxTouchMs: 600_000,
      maxTokensPerRun: 120_000,
      maxTurns: 25,
    },
  );

  await executeWorkControlAction(ctx, "estimate-and-gate-work-item", {
    objectToCreateOrModifyParameter: workItemId,
    externalIssueId: "ITONAMI-WORK-1",
    title: "Canonical work-control smoke task",
    doneMeans: "All work-control unit tests and typecheck pass cleanly.",
    taskClass,
    repoId: "cloud-itonami/itonami-lib",
    worktreeId: "wt-main",
    stage: "implement",
    priority: 1,
    scopeScore: 24,
    estimatedTouchMs: 120_000,
    estimatedWaitMs: 25_000,
    estimatedTokens: 36_000,
    ceilingExceeded: !scopeCheck.ok,
    bufferColor: "green",
    reworkCount: 0,
    constraintDrumId: "drum-primary",
    assignedWorkerId: "worker-impl-1",
    touchTimeMs: 0,
    waitTimeMs: 0,
    updatedAt: now,
  });

  const admitted = await admitAndRouteWorkItem(ctx, {
    workItemId,
    stage: "implement",
    runId: `run-${workItemId}-1`,
    leaseId: `lease-${workItemId}-1`,
    nowIso: now,
  });

  await executeWorkControlAction(ctx, "record-stage-transition", {
    transitionId: `tr-${workItemId}-1`,
    workItemId,
    runId: admitted.runId,
    fromStage: "queued",
    toStage: "implement",
    enteredAt: "2026-12-10T12:00:00.000Z",
    exitedAt: "2026-12-10T12:01:30.000Z",
    waitMs: 15_000,
    touchMs: 75_000,
    waitCategory: "llm",
    actorId: "worker-impl-1",
    actorKind: "agent",
    receiptSha256: "a".repeat(64),
  });

  await executeWorkControlAction(ctx, "complete-execution-run", {
    objectToModifyParameter: admitted.runId,
    status: "completed",
    startedAt: "2026-12-10T12:00:05.000Z",
    finishedAt: "2026-12-10T12:01:30.000Z",
    queueWaitMs: 5_000,
    touchMs: 85_000,
    inputTokens: 18_000,
    cachedTokens: 12_000,
    outputTokens: 4_500,
    reasoningTokens: 1_200,
    estimatedCostUsd: 0.0,
    originReceiptSha256: "b".repeat(64),
    stdoutSha256: "c".repeat(64),
    verdictDecision: "pass",
  });

  const estimate = (await client(estimateWorkItemStages).executeFunction({
    workItemId,
  })) as WorkItemStageEstimateQueryResult;
  const tocDrum = (await client(evaluateTocDrumAndBuffers).executeFunction({})) as EvaluateTocDrumQueryResult;
  const flowEfficiency = (await client(computeFlowEfficiencyReport).executeFunction({
    workItemId,
  })) as ComputeFlowEfficiencyReportQueryResult;

  return {
    host,
    client,
    actionPath,
    estimate,
    tocDrum,
    route: admitted.route,
    flowEfficiency,
    auditCount: actionPath.readAudit().length,
  };
}

/**
 * Register a zero-.sh OSDK deploy target via `register-deploy-target` (VALIDATE_ONLY -> Approve -> VALIDATE_AND_EXECUTE).
 */
export async function registerOsdkDeployTarget(
  ctx: WorkControlActionContext,
  params: {
    targetId: string;
    displayName: string;
    repoId: string;
    targetOrg: OwnedOrg | string;
    targetKind: DeployTargetKind;
    entrypointPath: string;
    requiredPrechecks: readonly string[];
    rollbackRef: string;
    liveReadbackEndpoint?: string;
    authorityTier?: "L2-auto" | "L3-delegated" | "L4-owner";
    enabled?: boolean;
    executorKind?: string;
    nowIso?: string;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  return await executeWorkControlAction(
    ctx,
    "register-deploy-target",
    {
      objectToCreateOrModifyParameter: params.targetId,
      displayName: params.displayName,
      repoId: params.repoId,
      targetOrg: params.targetOrg,
      targetKind: params.targetKind,
      executorKind: params.executorKind ?? DEPLOY_EXECUTOR_KIND,
      entrypointPath: params.entrypointPath,
      requiredPrechecksJson: JSON.stringify(params.requiredPrechecks),
      rollbackRef: params.rollbackRef,
      ...(params.liveReadbackEndpoint ? { liveReadbackEndpoint: params.liveReadbackEndpoint } : {}),
      authorityTier: params.authorityTier ?? "L2-auto",
      enabled: params.enabled ?? true,
      updatedAt: now,
    },
    options,
  );
}

/**
 * Execute and receipt one ordered zero-.sh deploy stage via `execute-deploy-stage`.
 */
export async function runOrderedDeployStage(
  ctx: WorkControlActionContext,
  params: {
    receiptId: string;
    targetId: string;
    deploymentId: string;
    workItemId: string;
    stage: DeployStage;
    previousStage?: string;
    entrypointPath: string;
    executorKind?: string;
    precheckPassed: boolean;
    status: "passed" | "failed" | "rolled-back";
    touchMs: number;
    waitMs: number;
    artifactSha256?: string;
    liveReadbackStatus: "pending" | "healthy" | "degraded" | "failed" | "rolled-back";
    rollbackRef?: string;
    startedAt: string;
    finishedAt: string;
    actorId?: string;
    actorKind?: "human" | "agent";
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const actorKind =
    params.actorKind ??
    (typeof ctx.actor === "string"
      ? ctx.actor === "human"
        ? "human"
        : "agent"
      : ctx.actor?.kind === "human"
        ? "human"
        : "agent");
  const actorId =
    params.actorId ??
    (typeof ctx.actor === "string" ? ctx.actor : ctx.actor?.id ?? "itonami-agent");

  return await executeWorkControlAction(
    ctx,
    "execute-deploy-stage",
    {
      receiptId: params.receiptId,
      targetId: params.targetId,
      deploymentId: params.deploymentId,
      workItemId: params.workItemId,
      stage: params.stage,
      ...(params.previousStage ? { previousStage: params.previousStage } : {}),
      executorKind: params.executorKind ?? DEPLOY_EXECUTOR_KIND,
      entrypointPath: params.entrypointPath,
      precheckPassed: params.precheckPassed,
      status: params.status,
      touchMs: params.touchMs,
      waitMs: params.waitMs,
      ...(params.artifactSha256 ? { artifactSha256: params.artifactSha256 } : {}),
      liveReadbackStatus: params.liveReadbackStatus,
      ...(params.rollbackRef ? { rollbackRef: params.rollbackRef } : {}),
      startedAt: params.startedAt,
      finishedAt: params.finishedAt,
      actorId,
      actorKind,
    },
    options,
  );
}

/**
 * Record a DeliveryStageRun through `record-delivery-stage-run`.
 */
export async function recordDeliveryStage(
  ctx: WorkControlActionContext,
  params: {
    deliveryStageRunId: string;
    workItemId: string;
    repoId: string;
    org: string;
    branchName: string;
    stage: DeliveryStage;
    previousStage?: string;
    status: "pending" | "running" | "passed" | "failed" | "rolled-back" | "skipped";
    entrypointPath: string;
    executorKind?: string;
    worktreeId?: string;
    deployTargetId?: string;
    prPolicyRunId?: string;
    startedAt: string;
    finishedAt?: string;
    waitMs: number;
    touchMs: number;
    receiptSha256?: string;
    actorId?: string;
    actorKind?: "human" | "agent";
    nowIso?: string;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  const actorKind =
    params.actorKind ??
    (typeof ctx.actor === "string"
      ? ctx.actor === "human"
        ? "human"
        : "agent"
      : ctx.actor?.kind === "human"
        ? "human"
        : "agent");
  const actorId =
    params.actorId ??
    (typeof ctx.actor === "string" ? ctx.actor : ctx.actor?.id ?? "itonami-agent");

  return await executeWorkControlAction(
    ctx,
    "record-delivery-stage-run",
    {
      objectToCreateOrModifyParameter: params.deliveryStageRunId,
      workItemId: params.workItemId,
      repoId: params.repoId,
      org: params.org,
      branchName: params.branchName,
      stage: params.stage,
      ...(params.previousStage ? { previousStage: params.previousStage } : {}),
      status: params.status,
      executorKind: params.executorKind ?? DEPLOY_EXECUTOR_KIND,
      entrypointPath: params.entrypointPath,
      ...(params.worktreeId ? { worktreeId: params.worktreeId } : {}),
      ...(params.deployTargetId ? { deployTargetId: params.deployTargetId } : {}),
      ...(params.prPolicyRunId ? { prPolicyRunId: params.prPolicyRunId } : {}),
      startedAt: params.startedAt,
      ...(params.finishedAt ? { finishedAt: params.finishedAt } : {}),
      waitMs: params.waitMs,
      touchMs: params.touchMs,
      ...(params.receiptSha256 ? { receiptSha256: params.receiptSha256 } : {}),
      actorId,
      actorKind,
      updatedAt: now,
    },
    options,
  );
}

/**
 * Record a local worktree lifecycle action via `record-worktree-action`.
 */
export async function recordControlledWorktreeAction(
  ctx: WorkControlActionContext,
  params: {
    worktreeId: string;
    hostId: string;
    repoId: string;
    org: string;
    worktreePath: string;
    branchName: string;
    state: WorktreeState;
    gcEligibility: WorktreeGcEligibility;
    diskKiB: number;
    linkedPrId?: string;
    linkedPrState?: "open" | "merged" | "closed" | "none";
    worktreeCap?: number;
    lastAction: WorktreeActionKind;
    hasUncommittedChanges: boolean;
    hasActiveSession: boolean;
    nowIso?: string;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  return await executeWorkControlAction(
    ctx,
    "record-worktree-action",
    {
      objectToCreateOrModifyParameter: params.worktreeId,
      hostId: params.hostId,
      repoId: params.repoId,
      org: params.org,
      worktreePath: params.worktreePath,
      branchName: params.branchName,
      state: params.state,
      gcEligibility: params.gcEligibility,
      diskKiB: params.diskKiB,
      ...(params.linkedPrId ? { linkedPrId: params.linkedPrId } : {}),
      ...(params.linkedPrState ? { linkedPrState: params.linkedPrState } : {}),
      worktreeCap: params.worktreeCap ?? DEFAULT_WORKTREE_CAP,
      lastAction: params.lastAction,
      hasUncommittedChanges: params.hasUncommittedChanges,
      hasActiveSession: params.hasActiveSession,
      updatedAt: now,
    },
    options,
  );
}

/**
 * Deterministically evaluate a PR under autonomous-pr-policy-v1 (P0..P10) and persist the
 * PrGovernancePolicyRun receipt via `evaluate-pr-autonomy`.
 */
export async function runAutonomousPrPolicy(
  ctx: WorkControlActionContext,
  params: PrGovernanceInput & {
    policyRunId: string;
    mutationRequested?: boolean;
    evaluatedAt?: string;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<{ evaluation: PrAutonomyEvaluation; outcome: ActionOutcome<Json, Json> }> {
  const evaluatedAt = params.evaluatedAt ?? ctx.nowIso?.() ?? new Date().toISOString();
  const evaluation = evaluatePrAutonomyPolicy(params);
  const outcome = await executeWorkControlAction(
    ctx,
    "evaluate-pr-autonomy",
    {
      policyRunId: params.policyRunId,
      prId: params.prId,
      repoId: params.repoId,
      org: evaluation.org,
      prNumber: params.prNumber ?? 0,
      policyVersion: evaluation.policyVersion,
      matchedRule: evaluation.matchedRule,
      disposition: evaluation.disposition,
      requiresHumanDecision: false,
      scopeExcluded: evaluation.scopeExcluded,
      mutationRequested: params.mutationRequested ?? evaluation.mutationAllowed,
      isDraft: params.isDraft,
      ciStatus: params.ciStatus,
      mergeable: params.mergeable,
      hasMergeConflicts: params.hasMergeConflicts,
      reviewState: params.reviewState,
      hasSafetyViolation: Boolean(params.hasSafetyViolation || params.hasSecretLeak || params.isDestructiveChange),
      isEditorialSensitive: Boolean(params.isEditorialSensitive),
      waitingOnUpstream: Boolean(params.waitingOnUpstream),
      rationale: evaluation.rationale,
      evaluatedAt,
    },
    options,
  );
  return { evaluation, outcome };
}

/**
 * Upsert a repository-level OrgOsdkAdoptionRecord via `upsert-org-osdk-adoption`.
 */
export async function upsertOrgOsdkAdoptionRecord(
  ctx: WorkControlActionContext,
  params: {
    repoId: string;
    org: string;
    hasOntologyMts: boolean;
    hasOsdkClient: boolean;
    shellScriptCount: number;
    osdkDeployReady: boolean;
    openPrCount: number;
    localWorktreeCount: number;
    nowIso?: string;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  return await executeWorkControlAction(
    ctx,
    "upsert-org-osdk-adoption",
    {
      objectToCreateOrModifyParameter: params.repoId,
      org: params.org,
      hasOntologyMts: params.hasOntologyMts,
      hasOsdkClient: params.hasOsdkClient,
      shellScriptCount: params.shellScriptCount,
      osdkDeployReady: params.osdkDeployReady,
      openPrCount: params.openPrCount,
      localWorktreeCount: params.localWorktreeCount,
      updatedAt: now,
    },
    options,
  );
}

/**
 * Upsert an AwaiVmExecutionPolicy via `upsert-awai-vm-execution-policy`.
 */
export async function upsertAwaiVmExecutionPolicyRecord(
  ctx: WorkControlActionContext,
  params: {
    policyId?: string;
    defaultExecutionPlane?: ExecutionPlaneKind;
    macosVerificationRequired?: boolean;
    appleCodesignOnly?: boolean;
    canonicalItonamiRepo?: string;
    awai60Decoupled?: boolean;
    limaHomeHint?: string;
    zeroShellEnforced?: boolean;
    nowIso?: string;
  } = {},
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const now = params.nowIso ?? ctx.nowIso?.() ?? new Date().toISOString();
  return await executeWorkControlAction(
    ctx,
    "upsert-awai-vm-execution-policy",
    {
      objectToCreateOrModifyParameter: params.policyId ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId,
      defaultExecutionPlane: params.defaultExecutionPlane ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.defaultExecutionPlane,
      macosVerificationRequired:
        params.macosVerificationRequired ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.macosVerificationRequired,
      ...(params.appleCodesignOnly !== undefined ? { appleCodesignOnly: params.appleCodesignOnly } : {}),
      canonicalItonamiRepo: params.canonicalItonamiRepo ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.canonicalItonamiRepo,
      awai60Decoupled: params.awai60Decoupled ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.awai60Decoupled,
      limaHomeHint: params.limaHomeHint ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.limaHomeHint,
      zeroShellEnforced: params.zeroShellEnforced ?? DEFAULT_AWAI_VM_EXECUTION_POLICY.zeroShellEnforced,
      updatedAt: now,
    },
    options,
  );
}

/**
 * Register or update an AwaiVmExecutionPlaneRecord via `register-awai-vm-execution-plane`.
 */
export async function registerAwaiVmExecutionPlaneRecord(
  ctx: WorkControlActionContext,
  params: {
    vmId: string;
    name: string;
    guestArch: string;
    coreEndpoint: string;
    virtualDisplayEnabled: boolean;
    persistentBrowserSessionsEnabled: boolean;
    status: AwaiVmPlaneStatus;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  return await executeWorkControlAction(
    ctx,
    "register-awai-vm-execution-plane",
    {
      objectToCreateOrModifyParameter: params.vmId,
      name: params.name,
      guestArch: params.guestArch,
      coreEndpoint: params.coreEndpoint,
      virtualDisplayEnabled: params.virtualDisplayEnabled,
      persistentBrowserSessionsEnabled: params.persistentBrowserSessionsEnabled,
      status: params.status,
    },
    options,
  );
}

/**
 * Record a cross-dApp Awai VM debug & verification run via `record-vm-dapp-debug-run`.
 * Enforces fail-closed `executionPlane === "awai-vm-linux"` and `macosTccPrompts === 0`
 * through the AWAI-4380 VALIDATE_ONLY -> VALIDATE_AND_EXECUTE action pipeline.
 */
export async function recordVmDappDebugRunRecord(
  ctx: WorkControlActionContext,
  params: {
    runId: string;
    dappId: string;
    repoSlug: string;
    executionPlane?: string;
    displayMode: VmDappDebugDisplayMode;
    viewport: string;
    status: VmDappDebugStatus;
    consoleErrorCount: number;
    pageErrorCount: number;
    failedRequestCount: number;
    horizontalOverflowPx: number;
    macosTccPrompts?: number;
    screenshotRef?: string;
    capturedAt?: string;
  },
  options?: ExecuteActionCheckedOptions,
): Promise<ActionOutcome<Json, Json>> {
  const capturedAt = params.capturedAt ?? ctx.nowIso?.() ?? new Date().toISOString();
  return await executeWorkControlAction(
    ctx,
    "record-vm-dapp-debug-run",
    {
      runId: params.runId,
      dappId: params.dappId,
      repoSlug: params.repoSlug,
      executionPlane: params.executionPlane ?? VM_DAPP_DEBUG_EXECUTION_PLANE,
      displayMode: params.displayMode,
      viewport: params.viewport,
      status: params.status,
      consoleErrorCount: params.consoleErrorCount,
      pageErrorCount: params.pageErrorCount,
      failedRequestCount: params.failedRequestCount,
      horizontalOverflowPx: params.horizontalOverflowPx,
      macosTccPrompts: params.macosTccPrompts ?? 0,
      ...(params.screenshotRef !== undefined ? { screenshotRef: params.screenshotRef } : {}),
      capturedAt,
    },
    options,
  );
}
