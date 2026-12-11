import {
  defineCreateObjectAction,
  defineCreateOrModifyObjectAction,
  defineInterface,
  defineLink,
  defineModifyObjectAction,
  defineObject,
  defineSharedPropertyType,
} from "@osdk/maker";

const oneOf = (...values: string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((v) => ({ label: v, value: { type: "string" as const, string: v } })),
});

const STAGES = [
  "queued",
  "estimate",
  "plan",
  "implement",
  "test",
  "review",
  "ci",
  "merge",
  "done",
  "canceled",
] as const;

const BUFFER_COLORS = ["green", "yellow", "red"] as const;
const AUTHORITY_TIERS = ["L2-auto", "L3-delegated", "L4-owner"] as const;
const ACTOR_KINDS = ["human", "agent"] as const;
const OWNED_ORGS = ["cloud-itonami", "network-awai", "kotoba-lang", "com-junkawasaki"] as const;
const DEPLOY_TARGET_KINDS = [
  "cloudflare-workers",
  "cloudflare-pages",
  "macos-tauri-app",
  "android-apk-fdroid",
  "mac-mini-lan-node",
] as const;
const DEPLOY_STAGES = [
  "precheck",
  "build",
  "verify",
  "deploy",
  "live-readback",
  "completed",
  "rolled-back",
] as const;
const DELIVERY_STAGES = [
  "plan",
  "implement",
  "test",
  "review",
  "ci",
  "merge",
  "deploy",
  "verify",
  "done",
  "rolled-back",
  "failed",
] as const;
const WORKTREE_STATES = ["clean", "dirty", "active", "reclaimed"] as const;
const WORKTREE_GC_ELIGIBILITY = [
  "eligible-merged",
  "eligible-stale",
  "protected-active",
  "protected-dirty",
  "protected-primary",
  "reclaimed",
] as const;
const WORKTREE_ACTIONS = [
  "register",
  "inspect",
  "allocate",
  "sync",
  "lock",
  "unlock",
  "reclaim",
  "prune",
] as const;
const PR_AUTONOMY_DISPOSITIONS = [
  "auto-merge",
  "auto-undraft-and-merge",
  "auto-remediate",
  "auto-wait-upstream",
  "auto-wait-ci",
  "auto-hold-safety",
  "auto-hold-editorial",
  "deny-external",
] as const;
const PR_POLICY_RULES = [
  "P0",
  "P1",
  "P2",
  "P3",
  "P4",
  "P5",
  "P6",
  "P7",
  "P8",
  "P9",
  "P10",
] as const;
const EXECUTION_PLANE_KINDS = [
  "awai-vm-linux",
  "desktop-macos",
  "mobile-android",
  "web-cloud",
] as const;
const AWAI_VM_PLANE_STATUSES = [
  "active",
  "provisioning",
  "stopped",
  "degraded",
] as const;
const VM_DAPP_DEBUG_DISPLAY_MODES = ["xvfb-novnc", "xvfb-headless"] as const;
const VM_DAPP_DEBUG_STATUSES = ["pass", "warn", "fail"] as const;

// ============================================================================
// 1. Shared Property Types (SPTs)
// ============================================================================

export const workItemIdSpt = defineSharedPropertyType({
  apiName: "workItemId",
  type: "string",
  displayName: "Work Item ID",
  description: "Canonical identifier of a work-controlled WorkItem.",
});

export const stageSpt = defineSharedPropertyType({
  apiName: "stage",
  type: "string",
  displayName: "Stage",
  description: "Lifecycle stage of a work item or execution run.",
});

export const taskClassSpt = defineSharedPropertyType({
  apiName: "taskClass",
  type: "string",
  displayName: "Task Class",
  description: "Reference class used for stage duration and token estimation.",
});

export const resourceIdSpt = defineSharedPropertyType({
  apiName: "resourceId",
  type: "string",
  displayName: "Resource ID",
  description: "Canonical identifier of a constrained TOC resource (worker, node, rail, stage, or approval).",
});

export const wipCapSpt = defineSharedPropertyType({
  apiName: "wipCap",
  type: "integer",
  displayName: "WIP Cap",
  description: "Maximum concurrent work-in-process capacity of the constrained resource.",
});

export const currentWipSpt = defineSharedPropertyType({
  apiName: "currentWip",
  type: "integer",
  displayName: "Current WIP",
  description: "Current active work-in-process count on the constrained resource.",
});

export const authorityTierSpt = defineSharedPropertyType({
  apiName: "authorityTier",
  type: "string",
  displayName: "Authority Tier",
  description: "Governance authority tier (L2-auto, L3-delegated, L4-owner).",
});

export const actorKindSpt = defineSharedPropertyType({
  apiName: "actorKind",
  type: "string",
  displayName: "Actor Kind",
  description: "Kind of actor executing or approving an operation (human, agent).",
});

export const updatedAtSpt = defineSharedPropertyType({
  apiName: "updatedAt",
  type: "timestamp",
  displayName: "Updated At",
  description: "ISO-8601 UTC timestamp of the latest update.",
});

// ============================================================================
// 2. Interfaces
// ============================================================================

export const workControlledEntity = defineInterface({
  apiName: "WorkControlledEntity",
  displayName: "Work Controlled Entity",
  description: "Polymorphic contract for entities participating in the TOC + Dijkstra work-control lifecycle.",
  properties: {
    workItemId: workItemIdSpt,
    stage: stageSpt,
  },
});

export const constrainedResource = defineInterface({
  apiName: "ConstrainedResource",
  displayName: "Constrained Resource",
  description: "Polymorphic contract for capacity-constrained TOC resources (drums, workers, nodes, rails).",
  properties: {
    resourceId: resourceIdSpt,
    wipCap: wipCapSpt,
    currentWip: currentWipSpt,
  },
});

// ============================================================================
// 3. Object Types (9 canonical unprefixed PascalCase entities)
// ============================================================================

export const workItem = defineObject({
  apiName: "WorkItem",
  displayName: "Work Item",
  pluralDisplayName: "Work Items",
  primaryKeyPropertyApiName: "workItemId",
  titlePropertyApiName: "title",
  properties: {
    workItemId: { type: "string", displayName: "Work Item ID", sharedPropertyType: workItemIdSpt },
    externalIssueId: { type: "string", displayName: "External Issue ID" },
    parentWorkItemId: { type: "string", displayName: "Parent Work Item ID" },
    title: { type: "string", displayName: "Title" },
    doneMeans: { type: "string", displayName: "Done Means" },
    taskClass: { type: "string", displayName: "Task Class", sharedPropertyType: taskClassSpt },
    repoId: { type: "string", displayName: "Repository ID" },
    worktreeId: { type: "string", displayName: "Worktree ID" },
    stage: { type: "string", displayName: "Stage", sharedPropertyType: stageSpt },
    priority: { type: "integer", displayName: "Priority" },
    scopeScore: { type: "double", displayName: "Scope Score" },
    estimatedTouchMs: { type: "double", displayName: "Estimated Touch (ms)" },
    estimatedWaitMs: { type: "double", displayName: "Estimated Wait (ms)" },
    estimatedTokens: { type: "integer", displayName: "Estimated Tokens" },
    ceilingExceeded: { type: "boolean", displayName: "Ceiling Exceeded" },
    bufferColor: { type: "string", displayName: "Buffer Color" },
    dueAt: { type: "timestamp", displayName: "Due At" },
    reworkCount: { type: "integer", displayName: "Rework Count" },
    constraintDrumId: { type: "string", displayName: "Constraint Drum ID" },
    assignedWorkerId: { type: "string", displayName: "Assigned Worker ID" },
    touchTimeMs: { type: "double", displayName: "Touch Time (ms)" },
    waitTimeMs: { type: "double", displayName: "Wait Time (ms)" },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
  implementsInterfaces: [
    {
      implements: workControlledEntity,
      propertyMapping: [
        { interfaceProperty: "workItemId", mapsTo: "workItemId" },
        { interfaceProperty: "stage", mapsTo: "stage" },
      ],
    },
  ],
});

export const stageTransition = defineObject({
  apiName: "StageTransition",
  displayName: "Stage Transition",
  pluralDisplayName: "Stage Transitions",
  primaryKeyPropertyApiName: "transitionId",
  titlePropertyApiName: "transitionId",
  properties: {
    transitionId: { type: "string", displayName: "Transition ID" },
    workItemId: { type: "string", displayName: "Work Item ID", sharedPropertyType: workItemIdSpt },
    runId: { type: "string", displayName: "Run ID" },
    fromStage: { type: "string", displayName: "From Stage" },
    toStage: { type: "string", displayName: "To Stage", sharedPropertyType: stageSpt },
    enteredAt: { type: "timestamp", displayName: "Entered At" },
    exitedAt: { type: "timestamp", displayName: "Exited At" },
    waitMs: { type: "double", displayName: "Wait (ms)" },
    touchMs: { type: "double", displayName: "Touch (ms)" },
    waitCategory: { type: "string", displayName: "Wait Category" },
    actorId: { type: "string", displayName: "Actor ID" },
    actorKind: { type: "string", displayName: "Actor Kind", sharedPropertyType: actorKindSpt },
    receiptSha256: { type: "string", displayName: "Receipt SHA-256" },
  },
  implementsInterfaces: [
    {
      implements: workControlledEntity,
      propertyMapping: [
        { interfaceProperty: "workItemId", mapsTo: "workItemId" },
        { interfaceProperty: "stage", mapsTo: "toStage" },
      ],
    },
  ],
});

export const stageEstimateBaseline = defineObject({
  apiName: "StageEstimateBaseline",
  displayName: "Stage Estimate Baseline",
  pluralDisplayName: "Stage Estimate Baselines",
  primaryKeyPropertyApiName: "baselineId",
  titlePropertyApiName: "baselineId",
  properties: {
    baselineId: { type: "string", displayName: "Baseline ID" },
    taskClass: { type: "string", displayName: "Task Class", sharedPropertyType: taskClassSpt },
    stage: { type: "string", displayName: "Stage", sharedPropertyType: stageSpt },
    railId: { type: "string", displayName: "Rail ID" },
    modelId: { type: "string", displayName: "Model ID" },
    sampleCount: { type: "integer", displayName: "Sample Count" },
    basis: { type: "string", displayName: "Basis" },
    p50TouchMs: { type: "double", displayName: "P50 Touch (ms)" },
    p80TouchMs: { type: "double", displayName: "P80 Touch (ms)" },
    p95TouchMs: { type: "double", displayName: "P95 Touch (ms)" },
    p50WaitMs: { type: "double", displayName: "P50 Wait (ms)" },
    p80WaitMs: { type: "double", displayName: "P80 Wait (ms)" },
    p50Tokens: { type: "double", displayName: "P50 Tokens" },
    p80Tokens: { type: "double", displayName: "P80 Tokens" },
    reworkProbability: { type: "double", displayName: "Rework Probability" },
    errorProbability: { type: "double", displayName: "Error Probability" },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
});

export const workerProfile = defineObject({
  apiName: "WorkerProfile",
  displayName: "Worker Profile",
  pluralDisplayName: "Worker Profiles",
  primaryKeyPropertyApiName: "workerId",
  titlePropertyApiName: "profileId",
  properties: {
    workerId: { type: "string", displayName: "Worker ID", sharedPropertyType: resourceIdSpt },
    profileId: { type: "string", displayName: "Profile ID" },
    profileArtifactId: { type: "string", displayName: "Profile Artifact ID" },
    role: { type: "string", displayName: "Role" },
    circleId: { type: "string", displayName: "Circle ID" },
    scopeCeilingScore: { type: "double", displayName: "Scope Ceiling Score" },
    maxTouchMs: { type: "double", displayName: "Max Touch (ms)" },
    maxTokensPerRun: { type: "integer", displayName: "Max Tokens Per Run" },
    maxTurns: { type: "integer", displayName: "Max Turns" },
    wipLimit: { type: "integer", displayName: "WIP Limit", sharedPropertyType: wipCapSpt },
    activeWip: { type: "integer", displayName: "Active WIP", sharedPropertyType: currentWipSpt },
    allowedRailsJson: { type: "string", displayName: "Allowed Rails JSON" },
    stopped: { type: "boolean", displayName: "Stopped" },
    leaseExpiresAt: { type: "timestamp", displayName: "Lease Expires At" },
  },
  implementsInterfaces: [
    {
      implements: constrainedResource,
      propertyMapping: [
        { interfaceProperty: "resourceId", mapsTo: "workerId" },
        { interfaceProperty: "wipCap", mapsTo: "wipLimit" },
        { interfaceProperty: "currentWip", mapsTo: "activeWip" },
      ],
    },
  ],
});

export const computeNode = defineObject({
  apiName: "ComputeNode",
  displayName: "Compute Node",
  pluralDisplayName: "Compute Nodes",
  primaryKeyPropertyApiName: "nodeId",
  titlePropertyApiName: "nodeId",
  properties: {
    nodeId: { type: "string", displayName: "Node ID", sharedPropertyType: resourceIdSpt },
    did: { type: "string", displayName: "DID" },
    url: { type: "string", displayName: "URL" },
    trusted: { type: "boolean", displayName: "Trusted" },
    activeRuns: { type: "integer", displayName: "Active Runs", sharedPropertyType: currentWipSpt },
    maxRuns: { type: "integer", displayName: "Max Runs", sharedPropertyType: wipCapSpt },
    pressureLevel: { type: "integer", displayName: "Pressure Level" },
    memFreePct: { type: "double", displayName: "Free Memory (%)" },
    loadAvg1m: { type: "double", displayName: "Load Avg 1m" },
    cachedBundleCidsJson: { type: "string", displayName: "Cached Bundle CIDs JSON" },
    lastSeenAt: { type: "timestamp", displayName: "Last Seen At" },
  },
  implementsInterfaces: [
    {
      implements: constrainedResource,
      propertyMapping: [
        { interfaceProperty: "resourceId", mapsTo: "nodeId" },
        { interfaceProperty: "wipCap", mapsTo: "maxRuns" },
        { interfaceProperty: "currentWip", mapsTo: "activeRuns" },
      ],
    },
  ],
});

export const inferenceRail = defineObject({
  apiName: "InferenceRail",
  displayName: "Inference Rail",
  pluralDisplayName: "Inference Rails",
  primaryKeyPropertyApiName: "railId",
  titlePropertyApiName: "model",
  properties: {
    railId: { type: "string", displayName: "Rail ID", sharedPropertyType: resourceIdSpt },
    provider: { type: "string", displayName: "Provider" },
    model: { type: "string", displayName: "Model" },
    nodeId: { type: "string", displayName: "Node ID" },
    authorityHost: { type: "string", displayName: "Authority Host" },
    isOptIn: { type: "boolean", displayName: "Is Opt-In" },
    agentCapable: { type: "boolean", displayName: "Agent Capable" },
    breakerOpenUntil: { type: "timestamp", displayName: "Breaker Open Until" },
    concurrencyLimit: { type: "integer", displayName: "Concurrency Limit", sharedPropertyType: wipCapSpt },
    inFlightCount: { type: "integer", displayName: "In-Flight Count", sharedPropertyType: currentWipSpt },
    ewmaQueueWaitMs: { type: "double", displayName: "EWMA Queue Wait (ms)" },
    ewmaTtftMs: { type: "double", displayName: "EWMA TTFT (ms)" },
    ewmaTokPerSec: { type: "double", displayName: "EWMA Tokens/sec" },
    recentErrorRate: { type: "double", displayName: "Recent Error Rate" },
    costPer1kTokensUsd: { type: "double", displayName: "Cost per 1k Tokens (USD)" },
    maxOutputCap: { type: "integer", displayName: "Max Output Cap" },
    successCount: { type: "integer", displayName: "Success Count" },
    failurePenalty: { type: "double", displayName: "Failure Penalty" },
  },
  implementsInterfaces: [
    {
      implements: constrainedResource,
      propertyMapping: [
        { interfaceProperty: "resourceId", mapsTo: "railId" },
        { interfaceProperty: "wipCap", mapsTo: "concurrencyLimit" },
        { interfaceProperty: "currentWip", mapsTo: "inFlightCount" },
      ],
    },
  ],
});

export const tocConstraintDrum = defineObject({
  apiName: "TocConstraintDrum",
  displayName: "TOC Constraint Drum",
  pluralDisplayName: "TOC Constraint Drums",
  primaryKeyPropertyApiName: "drumId",
  titlePropertyApiName: "drumId",
  properties: {
    drumId: { type: "string", displayName: "Drum ID" },
    resourceType: { type: "string", displayName: "Resource Type" },
    resourceId: { type: "string", displayName: "Resource ID", sharedPropertyType: resourceIdSpt },
    wipCap: { type: "integer", displayName: "WIP Cap", sharedPropertyType: wipCapSpt },
    currentWip: { type: "integer", displayName: "Current WIP", sharedPropertyType: currentWipSpt },
    bufferTargetMs: { type: "double", displayName: "Buffer Target (ms)" },
    bufferRemainingMs: { type: "double", displayName: "Buffer Remaining (ms)" },
    penetrationPct: { type: "double", displayName: "Penetration (%)" },
    zone: { type: "string", displayName: "Buffer Zone" },
    andonLevel: { type: "string", displayName: "Andon Level" },
    ropeReleaseOpen: { type: "boolean", displayName: "Rope Release Open" },
    measuredThroughputPerHr: { type: "double", displayName: "Measured Throughput (/hr)" },
    step1Identify: { type: "string", displayName: "Step 1: Identify" },
    step2Exploit: { type: "string", displayName: "Step 2: Exploit" },
    step3Subordinate: { type: "string", displayName: "Step 3: Subordinate" },
    step4Elevate: { type: "string", displayName: "Step 4: Elevate" },
    step5PreventInertia: { type: "string", displayName: "Step 5: Prevent Inertia" },
    authorityTier: { type: "string", displayName: "Authority Tier", sharedPropertyType: authorityTierSpt },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
  implementsInterfaces: [
    {
      implements: constrainedResource,
      propertyMapping: [
        { interfaceProperty: "resourceId", mapsTo: "resourceId" },
        { interfaceProperty: "wipCap", mapsTo: "wipCap" },
        { interfaceProperty: "currentWip", mapsTo: "currentWip" },
      ],
    },
  ],
});

export const executionRun = defineObject({
  apiName: "ExecutionRun",
  displayName: "Execution Run",
  pluralDisplayName: "Execution Runs",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "runId",
  properties: {
    runId: { type: "string", displayName: "Run ID" },
    workItemId: { type: "string", displayName: "Work Item ID", sharedPropertyType: workItemIdSpt },
    workerId: { type: "string", displayName: "Worker ID" },
    nodeId: { type: "string", displayName: "Node ID" },
    railId: { type: "string", displayName: "Rail ID" },
    stage: { type: "string", displayName: "Stage", sharedPropertyType: stageSpt },
    attempt: { type: "integer", displayName: "Attempt" },
    status: { type: "string", displayName: "Status" },
    admittedAt: { type: "timestamp", displayName: "Admitted At" },
    startedAt: { type: "timestamp", displayName: "Started At" },
    finishedAt: { type: "timestamp", displayName: "Finished At" },
    queueWaitMs: { type: "double", displayName: "Queue Wait (ms)" },
    touchMs: { type: "double", displayName: "Touch (ms)" },
    inputTokens: { type: "integer", displayName: "Input Tokens" },
    cachedTokens: { type: "integer", displayName: "Cached Tokens" },
    outputTokens: { type: "integer", displayName: "Output Tokens" },
    reasoningTokens: { type: "integer", displayName: "Reasoning Tokens" },
    estimatedCostUsd: { type: "double", displayName: "Estimated Cost (USD)" },
    reasoningEffort: { type: "string", displayName: "Reasoning Effort" },
    originReceiptSha256: { type: "string", displayName: "Origin Receipt SHA-256" },
    stdoutSha256: { type: "string", displayName: "Stdout SHA-256" },
    verdictDecision: { type: "string", displayName: "Verdict Decision" },
    leaseId: { type: "string", displayName: "Lease ID" },
  },
  implementsInterfaces: [
    {
      implements: workControlledEntity,
      propertyMapping: [
        { interfaceProperty: "workItemId", mapsTo: "workItemId" },
        { interfaceProperty: "stage", mapsTo: "stage" },
      ],
    },
  ],
});

export const routingDecision = defineObject({
  apiName: "RoutingDecision",
  displayName: "Routing Decision",
  pluralDisplayName: "Routing Decisions",
  primaryKeyPropertyApiName: "decisionId",
  titlePropertyApiName: "decisionId",
  properties: {
    decisionId: { type: "string", displayName: "Decision ID" },
    workItemId: { type: "string", displayName: "Work Item ID", sharedPropertyType: workItemIdSpt },
    stage: { type: "string", displayName: "Stage", sharedPropertyType: stageSpt },
    selectedWorkerId: { type: "string", displayName: "Selected Worker ID" },
    selectedNodeId: { type: "string", displayName: "Selected Node ID" },
    selectedRailId: { type: "string", displayName: "Selected Rail ID" },
    expectedWaitMs: { type: "double", displayName: "Expected Wait (ms)" },
    expectedTouchMs: { type: "double", displayName: "Expected Touch (ms)" },
    expectedReworkPenaltyMs: { type: "double", displayName: "Expected Rework Penalty (ms)" },
    expectedTotalDelayMs: { type: "double", displayName: "Expected Total Delay (ms)" },
    edgeWeightsJson: { type: "string", displayName: "Edge Weights JSON" },
    runnerUpRouteJson: { type: "string", displayName: "Runner-Up Route JSON" },
    drumBufferColor: { type: "string", displayName: "Drum Buffer Color" },
    decidedAt: { type: "timestamp", displayName: "Decided At" },
    executionMode: { type: "string", displayName: "Execution Mode" },
    authorityTier: { type: "string", displayName: "Authority Tier", sharedPropertyType: authorityTierSpt },
    actorKind: { type: "string", displayName: "Actor Kind", sharedPropertyType: actorKindSpt },
  },
  implementsInterfaces: [
    {
      implements: workControlledEntity,
      propertyMapping: [
        { interfaceProperty: "workItemId", mapsTo: "workItemId" },
        { interfaceProperty: "stage", mapsTo: "stage" },
      ],
    },
  ],
});

// ============================================================================
// 4. Link Types (10 canonical kebab-case directed links)
// ============================================================================

export const workItemChildrenLink = defineLink({
  apiName: "work-item-children",
  one: {
    object: workItem,
    metadata: { apiName: "children", displayName: "Child Work Item", pluralDisplayName: "Child Work Items" },
  },
  toMany: {
    object: workItem,
    metadata: { apiName: "parentWorkItem", displayName: "Parent Work Item", pluralDisplayName: "Parent Work Items" },
  },
  manyForeignKeyProperty: "parentWorkItemId",
});

export const workItemTransitionsLink = defineLink({
  apiName: "work-item-transitions",
  one: {
    object: workItem,
    metadata: { apiName: "transitions", displayName: "Stage Transition", pluralDisplayName: "Stage Transitions" },
  },
  toMany: {
    object: stageTransition,
    metadata: { apiName: "workItem", displayName: "Work Item", pluralDisplayName: "Work Items" },
  },
  manyForeignKeyProperty: "workItemId",
});

export const workItemRunsLink = defineLink({
  apiName: "work-item-runs",
  one: {
    object: workItem,
    metadata: { apiName: "runs", displayName: "Execution Run", pluralDisplayName: "Execution Runs" },
  },
  toMany: {
    object: executionRun,
    metadata: { apiName: "workItem", displayName: "Work Item", pluralDisplayName: "Work Items" },
  },
  manyForeignKeyProperty: "workItemId",
});

export const workItemRoutingDecisionsLink = defineLink({
  apiName: "work-item-routing-decisions",
  one: {
    object: workItem,
    metadata: { apiName: "routingDecisions", displayName: "Routing Decision", pluralDisplayName: "Routing Decisions" },
  },
  toMany: {
    object: routingDecision,
    metadata: { apiName: "workItem", displayName: "Work Item", pluralDisplayName: "Work Items" },
  },
  manyForeignKeyProperty: "workItemId",
});

export const workerRunsLink = defineLink({
  apiName: "worker-runs",
  one: {
    object: workerProfile,
    metadata: { apiName: "runs", displayName: "Execution Run", pluralDisplayName: "Execution Runs" },
  },
  toMany: {
    object: executionRun,
    metadata: { apiName: "worker", displayName: "Worker Profile", pluralDisplayName: "Worker Profiles" },
  },
  manyForeignKeyProperty: "workerId",
});

export const nodeRailsLink = defineLink({
  apiName: "node-rails",
  one: {
    object: computeNode,
    metadata: { apiName: "rails", displayName: "Inference Rail", pluralDisplayName: "Inference Rails" },
  },
  toMany: {
    object: inferenceRail,
    metadata: { apiName: "node", displayName: "Compute Node", pluralDisplayName: "Compute Nodes" },
  },
  manyForeignKeyProperty: "nodeId",
});

export const nodeRunsLink = defineLink({
  apiName: "node-runs",
  one: {
    object: computeNode,
    metadata: { apiName: "runs", displayName: "Execution Run", pluralDisplayName: "Execution Runs" },
  },
  toMany: {
    object: executionRun,
    metadata: { apiName: "node", displayName: "Compute Node", pluralDisplayName: "Compute Nodes" },
  },
  manyForeignKeyProperty: "nodeId",
});

export const railRunsLink = defineLink({
  apiName: "rail-runs",
  one: {
    object: inferenceRail,
    metadata: { apiName: "runs", displayName: "Execution Run", pluralDisplayName: "Execution Runs" },
  },
  toMany: {
    object: executionRun,
    metadata: { apiName: "rail", displayName: "Inference Rail", pluralDisplayName: "Inference Rails" },
  },
  manyForeignKeyProperty: "railId",
});

export const runTransitionsLink = defineLink({
  apiName: "run-transitions",
  one: {
    object: executionRun,
    metadata: { apiName: "transitions", displayName: "Stage Transition", pluralDisplayName: "Stage Transitions" },
  },
  toMany: {
    object: stageTransition,
    metadata: { apiName: "run", displayName: "Execution Run", pluralDisplayName: "Execution Runs" },
  },
  manyForeignKeyProperty: "runId",
});

export const drumWorkItemsLink = defineLink({
  apiName: "drum-work-items",
  one: {
    object: tocConstraintDrum,
    metadata: { apiName: "workItems", displayName: "Work Item", pluralDisplayName: "Work Items" },
  },
  toMany: {
    object: workItem,
    metadata: { apiName: "constraintDrum", displayName: "Constraint Drum", pluralDisplayName: "Constraint Drums" },
  },
  manyForeignKeyProperty: "constraintDrumId",
});

// ============================================================================
// 5. Action Types (7 canonical domain actions + catalog/resource upserts)
// ============================================================================

export const estimateAndGateWorkItem = defineCreateOrModifyObjectAction({
  objectType: workItem,
  apiName: "estimate-and-gate-work-item",
  displayName: "Estimate and Gate Work Item",
  description: "Create or update a WorkItem with reference-class stage estimates, scope ceiling gate, and buffer color.",
  parameterConfiguration: {
    externalIssueId: { required: false },
    parentWorkItemId: { required: false },
    title: { required: true },
    doneMeans: { required: true },
    taskClass: { required: true },
    repoId: { required: false },
    worktreeId: { required: false },
    stage: { required: true, allowedValues: oneOf(...STAGES) },
    priority: { required: true },
    scopeScore: { required: true },
    estimatedTouchMs: { required: true },
    estimatedWaitMs: { required: true },
    estimatedTokens: { required: true },
    ceilingExceeded: { required: true },
    bufferColor: { required: true, allowedValues: oneOf(...BUFFER_COLORS) },
    dueAt: { required: false },
    reworkCount: { required: false },
    constraintDrumId: { required: false },
    assignedWorkerId: { required: false },
    touchTimeMs: { required: false },
    waitTimeMs: { required: false },
    updatedAt: { required: true },
  },
});

export const decomposeWorkItem = defineCreateObjectAction({
  objectType: workItem,
  apiName: "decompose-work-item",
  displayName: "Decompose Work Item",
  description: "Create a scoped child WorkItem linked to a parentWorkItemId, enforcing acyclic DAG and scope ceiling invariants.",
  primaryKeyOption: "userInput",
  excludedProperties: ["stage", "reworkCount", "ceilingExceeded", "touchTimeMs", "waitTimeMs"],
  nonParameterMappings: {
    stage: { type: "staticValue", staticValue: { type: "string", string: "queued" } },
    reworkCount: { type: "staticValue", staticValue: { type: "integer", integer: 0 } },
    ceilingExceeded: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    touchTimeMs: { type: "staticValue", staticValue: { type: "double", double: 0 } },
    waitTimeMs: { type: "staticValue", staticValue: { type: "double", double: 0 } },
  },
  parameterConfiguration: {
    workItemId: { required: true },
    externalIssueId: { required: false },
    parentWorkItemId: { required: true },
    title: { required: true },
    doneMeans: { required: true },
    taskClass: { required: true },
    repoId: { required: false },
    worktreeId: { required: false },
    priority: { required: true },
    scopeScore: { required: true },
    estimatedTouchMs: { required: true },
    estimatedWaitMs: { required: true },
    estimatedTokens: { required: true },
    bufferColor: { required: true, allowedValues: oneOf(...BUFFER_COLORS) },
    dueAt: { required: false },
    constraintDrumId: { required: false },
    assignedWorkerId: { required: false },
    updatedAt: { required: true },
  },
});

export const admitAndRouteWorkRun = defineCreateObjectAction({
  objectType: executionRun,
  apiName: "admit-and-route-work-run",
  displayName: "Admit and Route Work Run",
  description: "Admit an ExecutionRun after atomic TOC drum/rope, worker scope ceiling, node pressure, rail breaker, and lease verification.",
  primaryKeyOption: "userInput",
  excludedProperties: [
    "status",
    "finishedAt",
    "touchMs",
    "inputTokens",
    "cachedTokens",
    "outputTokens",
    "reasoningTokens",
    "estimatedCostUsd",
    "originReceiptSha256",
    "stdoutSha256",
    "verdictDecision",
  ],
  nonParameterMappings: {
    status: { type: "staticValue", staticValue: { type: "string", string: "admitted" } },
  },
  parameterConfiguration: {
    runId: { required: true },
    workItemId: { required: true },
    workerId: { required: true },
    nodeId: { required: true },
    railId: { required: true },
    stage: { required: true, allowedValues: oneOf(...STAGES) },
    attempt: { required: true },
    admittedAt: { required: true },
    startedAt: { required: false },
    queueWaitMs: { required: false },
    reasoningEffort: { required: false },
    leaseId: { required: true },
  },
});

export const recordStageTransition = defineCreateObjectAction({
  objectType: stageTransition,
  apiName: "record-stage-transition",
  displayName: "Record Stage Transition",
  description: "Record a monotonic stage transition with deterministic Touch vs Wait classification and receipt hash.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    transitionId: { required: true },
    workItemId: { required: true },
    runId: { required: false },
    fromStage: { required: true, allowedValues: oneOf(...STAGES) },
    toStage: { required: true, allowedValues: oneOf(...STAGES) },
    enteredAt: { required: true },
    exitedAt: { required: true },
    waitMs: { required: true },
    touchMs: { required: true },
    waitCategory: {
      required: true,
      allowedValues: oneOf(
        "queue",
        "setup",
        "llm",
        "tool",
        "human_approval",
        "review_queue",
        "ci_merge",
        "blocked",
      ),
    },
    actorId: { required: true },
    actorKind: { required: true, allowedValues: oneOf(...ACTOR_KINDS) },
    receiptSha256: { required: false },
  },
});

export const completeExecutionRun = defineModifyObjectAction({
  objectType: executionRun,
  apiName: "complete-execution-run",
  displayName: "Complete Execution Run",
  description: "Complete or fail an ExecutionRun with monotonic timestamps, token accounting, and mandatory 64-hex receipt hashes.",
  excludedProperties: [
    "workItemId",
    "workerId",
    "nodeId",
    "railId",
    "stage",
    "attempt",
    "admittedAt",
    "reasoningEffort",
    "leaseId",
  ],
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf("completed", "failed", "unknown", "escalated") },
    startedAt: { required: false },
    finishedAt: { required: true },
    queueWaitMs: { required: false },
    touchMs: { required: true },
    inputTokens: { required: true },
    cachedTokens: { required: false },
    outputTokens: { required: true },
    reasoningTokens: { required: false },
    estimatedCostUsd: { required: true },
    originReceiptSha256: { required: true },
    stdoutSha256: { required: true },
    verdictDecision: { required: false },
  },
});

export const updateRailAndNodeTelemetry = defineCreateOrModifyObjectAction({
  objectType: inferenceRail,
  apiName: "update-rail-and-node-telemetry",
  displayName: "Update Rail and Node Telemetry",
  description: "Create or update InferenceRail EWMA latency, throughput, error rate, breaker, and concurrency telemetry.",
  parameterConfiguration: {
    provider: { required: true },
    model: { required: true },
    nodeId: { required: true },
    authorityHost: { required: true },
    isOptIn: { required: true },
    agentCapable: { required: true },
    breakerOpenUntil: { required: false },
    concurrencyLimit: { required: true },
    inFlightCount: { required: true },
    ewmaQueueWaitMs: { required: true },
    ewmaTtftMs: { required: true },
    ewmaTokPerSec: { required: true },
    recentErrorRate: { required: true },
    costPer1kTokensUsd: { required: true },
    maxOutputCap: { required: true },
    successCount: { required: true },
    failurePenalty: { required: true },
  },
});

export const rebalanceTocDrum = defineCreateOrModifyObjectAction({
  objectType: tocConstraintDrum,
  apiName: "rebalance-toc-drum",
  displayName: "Rebalance TOC Drum",
  description: "Create or rebalance a TocConstraintDrum with WIP cap, Goldratt buffer penetration, Andon status, and 5 Focusing Steps.",
  parameterConfiguration: {
    resourceType: { required: true, allowedValues: oneOf("worker", "rail", "node", "stage", "approval") },
    resourceId: { required: true },
    wipCap: { required: true },
    currentWip: { required: true },
    bufferTargetMs: { required: true },
    bufferRemainingMs: { required: true },
    penetrationPct: { required: true },
    zone: { required: true, allowedValues: oneOf(...BUFFER_COLORS) },
    andonLevel: { required: true, allowedValues: oneOf("green-ok", "yellow-warn", "red-stop") },
    ropeReleaseOpen: { required: true },
    measuredThroughputPerHr: { required: true },
    step1Identify: { required: true },
    step2Exploit: { required: true },
    step3Subordinate: { required: true },
    step4Elevate: { required: true },
    step5PreventInertia: { required: true },
    authorityTier: { required: true, allowedValues: oneOf(...AUTHORITY_TIERS) },
    updatedAt: { required: true },
  },
});

// Supporting catalog & decision persistence actions so all 9 object types are writable via OSDK Actions
export const registerWorkerProfile = defineCreateOrModifyObjectAction({
  objectType: workerProfile,
  apiName: "register-worker-profile",
  displayName: "Register Worker Profile",
  description: "Create or update a WorkerProfile with scope ceiling, token/turn caps, WIP limit, and lease expiry.",
  parameterConfiguration: {
    profileId: { required: true },
    profileArtifactId: { required: false },
    role: { required: true, allowedValues: oneOf("implementer", "reviewer", "steward", "ops") },
    circleId: { required: false },
    scopeCeilingScore: { required: true },
    maxTouchMs: { required: true },
    maxTokensPerRun: { required: true },
    maxTurns: { required: true },
    wipLimit: { required: true },
    activeWip: { required: true },
    allowedRailsJson: { required: true },
    stopped: { required: true },
    leaseExpiresAt: { required: false },
  },
});

export const registerComputeNode = defineCreateOrModifyObjectAction({
  objectType: computeNode,
  apiName: "register-compute-node",
  displayName: "Register Compute Node",
  description: "Create or update a ComputeNode with capacity, pressure level, free memory, and cached bundle CIDs.",
  parameterConfiguration: {
    did: { required: true },
    url: { required: true },
    trusted: { required: true },
    activeRuns: { required: true },
    maxRuns: { required: true },
    pressureLevel: { required: true },
    memFreePct: { required: true },
    loadAvg1m: { required: true },
    cachedBundleCidsJson: { required: true },
    lastSeenAt: { required: true },
  },
});

export const upsertStageEstimateBaseline = defineCreateOrModifyObjectAction({
  objectType: stageEstimateBaseline,
  apiName: "upsert-stage-estimate-baseline",
  displayName: "Upsert Stage Estimate Baseline",
  description: "Create or update a StageEstimateBaseline reference-class prior or measured baseline.",
  parameterConfiguration: {
    taskClass: { required: true },
    stage: { required: true, allowedValues: oneOf(...STAGES) },
    railId: { required: false },
    modelId: { required: false },
    sampleCount: { required: true },
    basis: { required: true, allowedValues: oneOf("prior", "measured") },
    p50TouchMs: { required: true },
    p80TouchMs: { required: true },
    p95TouchMs: { required: true },
    p50WaitMs: { required: true },
    p80WaitMs: { required: true },
    p50Tokens: { required: true },
    p80Tokens: { required: true },
    reworkProbability: { required: true },
    errorProbability: { required: true },
    updatedAt: { required: true },
  },
});

export const recordRoutingDecision = defineCreateObjectAction({
  objectType: routingDecision,
  apiName: "record-routing-decision",
  displayName: "Record Routing Decision",
  description: "Record a Shortest-Expected-Delay Dijkstra RoutingDecision and Yen k=2 runner-up route.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    decisionId: { required: true },
    workItemId: { required: true },
    stage: { required: true, allowedValues: oneOf(...STAGES) },
    selectedWorkerId: { required: true },
    selectedNodeId: { required: true },
    selectedRailId: { required: true },
    expectedWaitMs: { required: true },
    expectedTouchMs: { required: true },
    expectedReworkPenaltyMs: { required: true },
    expectedTotalDelayMs: { required: true },
    edgeWeightsJson: { required: true },
    runnerUpRouteJson: { required: true },
    drumBufferColor: { required: true, allowedValues: oneOf(...BUFFER_COLORS) },
    decidedAt: { required: true },
    executionMode: { required: true },
    authorityTier: { required: true, allowedValues: oneOf(...AUTHORITY_TIERS) },
    actorKind: { required: true, allowedValues: oneOf(...ACTOR_KINDS) },
  },
});

// ============================================================================
// 6. Delivery Pipeline, Zero-.sh Deploy, Worktree, Autonomous PR Governance,
//    and Cross-Org OSDK Adoption Extensions (6 Object Types, 4 Links, 6 Actions)
// ============================================================================

export const deliveryStageRun = defineObject({
  apiName: "DeliveryStageRun",
  displayName: "Delivery Stage Run",
  pluralDisplayName: "Delivery Stage Runs",
  primaryKeyPropertyApiName: "deliveryStageRunId",
  titlePropertyApiName: "deliveryStageRunId",
  properties: {
    deliveryStageRunId: { type: "string", displayName: "Delivery Stage Run ID" },
    workItemId: { type: "string", displayName: "Work Item ID", sharedPropertyType: workItemIdSpt },
    repoId: { type: "string", displayName: "Repository ID" },
    org: { type: "string", displayName: "Organization" },
    branchName: { type: "string", displayName: "Branch Name" },
    stage: { type: "string", displayName: "Delivery Stage", sharedPropertyType: stageSpt },
    previousStage: { type: "string", displayName: "Previous Stage" },
    status: { type: "string", displayName: "Status" },
    executorKind: { type: "string", displayName: "Executor Kind" },
    entrypointPath: { type: "string", displayName: "Entrypoint Path" },
    worktreeId: { type: "string", displayName: "Worktree ID" },
    deployTargetId: { type: "string", displayName: "Deploy Target ID" },
    prPolicyRunId: { type: "string", displayName: "PR Policy Run ID" },
    startedAt: { type: "timestamp", displayName: "Started At" },
    finishedAt: { type: "timestamp", displayName: "Finished At" },
    waitMs: { type: "double", displayName: "Wait (ms)" },
    touchMs: { type: "double", displayName: "Touch (ms)" },
    receiptSha256: { type: "string", displayName: "Receipt SHA-256" },
    actorId: { type: "string", displayName: "Actor ID" },
    actorKind: { type: "string", displayName: "Actor Kind", sharedPropertyType: actorKindSpt },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
  implementsInterfaces: [
    {
      implements: workControlledEntity,
      propertyMapping: [
        { interfaceProperty: "workItemId", mapsTo: "workItemId" },
        { interfaceProperty: "stage", mapsTo: "stage" },
      ],
    },
  ],
});

export const deployPipelineTarget = defineObject({
  apiName: "DeployPipelineTarget",
  displayName: "Deploy Pipeline Target",
  pluralDisplayName: "Deploy Pipeline Targets",
  primaryKeyPropertyApiName: "targetId",
  titlePropertyApiName: "displayName",
  properties: {
    targetId: { type: "string", displayName: "Target ID" },
    displayName: { type: "string", displayName: "Display Name" },
    repoId: { type: "string", displayName: "Repository ID" },
    targetOrg: { type: "string", displayName: "Target Org" },
    targetKind: { type: "string", displayName: "Target Kind" },
    executorKind: { type: "string", displayName: "Executor Kind" },
    entrypointPath: { type: "string", displayName: "Entrypoint Path" },
    requiredPrechecksJson: { type: "string", displayName: "Required Prechecks JSON" },
    rollbackRef: { type: "string", displayName: "Rollback Ref" },
    liveReadbackEndpoint: { type: "string", displayName: "Live Readback Endpoint" },
    authorityTier: { type: "string", displayName: "Authority Tier", sharedPropertyType: authorityTierSpt },
    enabled: { type: "boolean", displayName: "Enabled" },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
});

export const deployExecutionReceipt = defineObject({
  apiName: "DeployExecutionReceipt",
  displayName: "Deploy Execution Receipt",
  pluralDisplayName: "Deploy Execution Receipts",
  primaryKeyPropertyApiName: "receiptId",
  titlePropertyApiName: "receiptId",
  properties: {
    receiptId: { type: "string", displayName: "Receipt ID" },
    targetId: { type: "string", displayName: "Target ID" },
    deploymentId: { type: "string", displayName: "Deployment ID" },
    workItemId: { type: "string", displayName: "Work Item ID", sharedPropertyType: workItemIdSpt },
    stage: { type: "string", displayName: "Deploy Stage", sharedPropertyType: stageSpt },
    previousStage: { type: "string", displayName: "Previous Stage" },
    executorKind: { type: "string", displayName: "Executor Kind" },
    entrypointPath: { type: "string", displayName: "Entrypoint Path" },
    precheckPassed: { type: "boolean", displayName: "Precheck Passed" },
    status: { type: "string", displayName: "Status" },
    touchMs: { type: "double", displayName: "Touch (ms)" },
    waitMs: { type: "double", displayName: "Wait (ms)" },
    artifactSha256: { type: "string", displayName: "Artifact SHA-256" },
    liveReadbackStatus: { type: "string", displayName: "Live Readback Status" },
    rollbackRef: { type: "string", displayName: "Rollback Ref" },
    startedAt: { type: "timestamp", displayName: "Started At" },
    finishedAt: { type: "timestamp", displayName: "Finished At" },
    actorId: { type: "string", displayName: "Actor ID" },
    actorKind: { type: "string", displayName: "Actor Kind", sharedPropertyType: actorKindSpt },
  },
  implementsInterfaces: [
    {
      implements: workControlledEntity,
      propertyMapping: [
        { interfaceProperty: "workItemId", mapsTo: "workItemId" },
        { interfaceProperty: "stage", mapsTo: "stage" },
      ],
    },
  ],
});

export const worktreeControlRecord = defineObject({
  apiName: "WorktreeControlRecord",
  displayName: "Worktree Control Record",
  pluralDisplayName: "Worktree Control Records",
  primaryKeyPropertyApiName: "worktreeId",
  titlePropertyApiName: "branchName",
  properties: {
    worktreeId: { type: "string", displayName: "Worktree ID" },
    hostId: { type: "string", displayName: "Host ID" },
    repoId: { type: "string", displayName: "Repository ID" },
    org: { type: "string", displayName: "Organization" },
    worktreePath: { type: "string", displayName: "Worktree Path" },
    branchName: { type: "string", displayName: "Branch Name" },
    state: { type: "string", displayName: "Worktree State" },
    gcEligibility: { type: "string", displayName: "GC Eligibility" },
    diskKiB: { type: "integer", displayName: "Disk Usage (KiB)" },
    linkedPrId: { type: "string", displayName: "Linked PR ID" },
    linkedPrState: { type: "string", displayName: "Linked PR State" },
    worktreeCap: { type: "integer", displayName: "Worktree Cap" },
    lastAction: { type: "string", displayName: "Last Action" },
    hasUncommittedChanges: { type: "boolean", displayName: "Has Uncommitted Changes" },
    hasActiveSession: { type: "boolean", displayName: "Has Active Session" },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
});

export const prGovernancePolicyRun = defineObject({
  apiName: "PrGovernancePolicyRun",
  displayName: "PR Governance Policy Run",
  pluralDisplayName: "PR Governance Policy Runs",
  primaryKeyPropertyApiName: "policyRunId",
  titlePropertyApiName: "prId",
  properties: {
    policyRunId: { type: "string", displayName: "Policy Run ID" },
    prId: { type: "string", displayName: "PR ID" },
    repoId: { type: "string", displayName: "Repository ID" },
    org: { type: "string", displayName: "Organization" },
    prNumber: { type: "integer", displayName: "PR Number" },
    policyVersion: { type: "string", displayName: "Policy Version" },
    matchedRule: { type: "string", displayName: "Matched Policy Rule" },
    disposition: { type: "string", displayName: "Disposition" },
    requiresHumanDecision: { type: "boolean", displayName: "Requires Human Decision" },
    scopeExcluded: { type: "boolean", displayName: "Scope Excluded" },
    mutationRequested: { type: "boolean", displayName: "Mutation Requested" },
    isDraft: { type: "boolean", displayName: "Is Draft" },
    ciStatus: { type: "string", displayName: "CI Status" },
    mergeable: { type: "boolean", displayName: "Mergeable" },
    hasMergeConflicts: { type: "boolean", displayName: "Has Merge Conflicts" },
    reviewState: { type: "string", displayName: "Review State" },
    hasSafetyViolation: { type: "boolean", displayName: "Has Safety Violation" },
    isEditorialSensitive: { type: "boolean", displayName: "Is Editorial Sensitive" },
    waitingOnUpstream: { type: "boolean", displayName: "Waiting On Upstream" },
    rationale: { type: "string", displayName: "Rationale" },
    evaluatedAt: { type: "timestamp", displayName: "Evaluated At" },
  },
});

export const orgOsdkAdoptionRecord = defineObject({
  apiName: "OrgOsdkAdoptionRecord",
  displayName: "Org OSDK Adoption Record",
  pluralDisplayName: "Org OSDK Adoption Records",
  primaryKeyPropertyApiName: "repoId",
  titlePropertyApiName: "repoId",
  properties: {
    repoId: { type: "string", displayName: "Repository ID" },
    org: { type: "string", displayName: "Organization" },
    hasOntologyMts: { type: "boolean", displayName: "Has Ontology .mts" },
    hasOsdkClient: { type: "boolean", displayName: "Has OSDK Client" },
    shellScriptCount: { type: "integer", displayName: "Shell Script Count" },
    osdkDeployReady: { type: "boolean", displayName: "OSDK Deploy Ready" },
    openPrCount: { type: "integer", displayName: "Open PR Count" },
    localWorktreeCount: { type: "integer", displayName: "Local Worktree Count" },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
});

// Additional canonical kebab-case links for delivery, deploy, and worktree governance
export const deployTargetReceiptsLink = defineLink({
  apiName: "deploy-target-receipts",
  one: {
    object: deployPipelineTarget,
    metadata: {
      apiName: "receipts",
      displayName: "Deploy Execution Receipt",
      pluralDisplayName: "Deploy Execution Receipts",
    },
  },
  toMany: {
    object: deployExecutionReceipt,
    metadata: {
      apiName: "deployTarget",
      displayName: "Deploy Pipeline Target",
      pluralDisplayName: "Deploy Pipeline Targets",
    },
  },
  manyForeignKeyProperty: "targetId",
});

export const workItemDeliveryStageRunsLink = defineLink({
  apiName: "work-item-delivery-stage-runs",
  one: {
    object: workItem,
    metadata: {
      apiName: "deliveryStageRuns",
      displayName: "Delivery Stage Run",
      pluralDisplayName: "Delivery Stage Runs",
    },
  },
  toMany: {
    object: deliveryStageRun,
    metadata: {
      apiName: "workItem",
      displayName: "Work Item",
      pluralDisplayName: "Work Items",
    },
  },
  manyForeignKeyProperty: "workItemId",
});

export const workItemDeployReceiptsLink = defineLink({
  apiName: "work-item-deploy-receipts",
  one: {
    object: workItem,
    metadata: {
      apiName: "deployReceipts",
      displayName: "Deploy Execution Receipt",
      pluralDisplayName: "Deploy Execution Receipts",
    },
  },
  toMany: {
    object: deployExecutionReceipt,
    metadata: {
      apiName: "workItem",
      displayName: "Work Item",
      pluralDisplayName: "Work Items",
    },
  },
  manyForeignKeyProperty: "workItemId",
});

export const repoWorktreeControlsLink = defineLink({
  apiName: "repo-worktree-controls",
  one: {
    object: orgOsdkAdoptionRecord,
    metadata: {
      apiName: "worktrees",
      displayName: "Worktree Control Record",
      pluralDisplayName: "Worktree Control Records",
    },
  },
  toMany: {
    object: worktreeControlRecord,
    metadata: {
      apiName: "repoAdoption",
      displayName: "Org OSDK Adoption Record",
      pluralDisplayName: "Org OSDK Adoption Records",
    },
  },
  manyForeignKeyProperty: "repoId",
});

// Additional canonical OSDK Actions (all validated via VALIDATE_ONLY -> VALIDATE_AND_EXECUTE)
export const recordDeliveryStageRun = defineCreateOrModifyObjectAction({
  objectType: deliveryStageRun,
  apiName: "record-delivery-stage-run",
  displayName: "Record Delivery Stage Run",
  description:
    "Create or update a DeliveryStageRun with zero-.sh executor enforcement, owned-org scope validation, and Touch/Wait accounting.",
  parameterConfiguration: {
    workItemId: { required: true },
    repoId: { required: true },
    org: { required: true },
    branchName: { required: true },
    stage: { required: true, allowedValues: oneOf(...DELIVERY_STAGES) },
    previousStage: { required: false },
    status: { required: true, allowedValues: oneOf("pending", "running", "passed", "failed", "rolled-back", "skipped") },
    executorKind: { required: true },
    entrypointPath: { required: true },
    worktreeId: { required: false },
    deployTargetId: { required: false },
    prPolicyRunId: { required: false },
    startedAt: { required: true },
    finishedAt: { required: false },
    waitMs: { required: true },
    touchMs: { required: true },
    receiptSha256: { required: false },
    actorId: { required: true },
    actorKind: { required: true, allowedValues: oneOf(...ACTOR_KINDS) },
    updatedAt: { required: true },
  },
});

export const registerDeployTarget = defineCreateOrModifyObjectAction({
  objectType: deployPipelineTarget,
  apiName: "register-deploy-target",
  displayName: "Register Deploy Target",
  description:
    "Declare a zero-.sh OSDK deploy target (Cloudflare Workers/Pages, macOS Tauri .app, Android APK/F-Droid, Mac mini LAN node) with fail-closed shell rejection.",
  parameterConfiguration: {
    displayName: { required: true },
    repoId: { required: true },
    targetOrg: { required: true, allowedValues: oneOf(...OWNED_ORGS) },
    targetKind: { required: true, allowedValues: oneOf(...DEPLOY_TARGET_KINDS) },
    executorKind: { required: true },
    entrypointPath: { required: true },
    requiredPrechecksJson: { required: true },
    rollbackRef: { required: true },
    liveReadbackEndpoint: { required: false },
    authorityTier: { required: true, allowedValues: oneOf(...AUTHORITY_TIERS) },
    enabled: { required: true },
    updatedAt: { required: true },
  },
});

export const executeDeployStage = defineCreateObjectAction({
  objectType: deployExecutionReceipt,
  apiName: "execute-deploy-stage",
  displayName: "Execute Deploy Stage",
  description:
    "Execute and receipt an ordered zero-.sh deploy stage (precheck -> build -> verify -> deploy -> live-readback -> completed | rolled-back) with fail-closed precheck and SHA-256 verification.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    receiptId: { required: true },
    targetId: { required: true },
    deploymentId: { required: true },
    workItemId: { required: true },
    stage: { required: true, allowedValues: oneOf(...DEPLOY_STAGES) },
    previousStage: { required: false },
    executorKind: { required: true },
    entrypointPath: { required: true },
    precheckPassed: { required: true },
    status: { required: true, allowedValues: oneOf("passed", "failed", "rolled-back") },
    touchMs: { required: true },
    waitMs: { required: true },
    artifactSha256: { required: false },
    liveReadbackStatus: { required: true, allowedValues: oneOf("pending", "healthy", "degraded", "failed", "rolled-back") },
    rollbackRef: { required: false },
    startedAt: { required: true },
    finishedAt: { required: true },
    actorId: { required: true },
    actorKind: { required: true, allowedValues: oneOf(...ACTOR_KINDS) },
  },
});

export const recordWorktreeAction = defineCreateOrModifyObjectAction({
  objectType: worktreeControlRecord,
  apiName: "record-worktree-action",
  displayName: "Record Worktree Action",
  description:
    "Record local worktree lifecycle state, enforce TOC worktree cap (default 50), and fail closed on reclaiming dirty or active worktrees.",
  parameterConfiguration: {
    hostId: { required: true },
    repoId: { required: true },
    org: { required: true },
    worktreePath: { required: true },
    branchName: { required: true },
    state: { required: true, allowedValues: oneOf(...WORKTREE_STATES) },
    gcEligibility: { required: true, allowedValues: oneOf(...WORKTREE_GC_ELIGIBILITY) },
    diskKiB: { required: true },
    linkedPrId: { required: false },
    linkedPrState: { required: false, allowedValues: oneOf("open", "merged", "closed", "none") },
    worktreeCap: { required: true },
    lastAction: { required: true, allowedValues: oneOf(...WORKTREE_ACTIONS) },
    hasUncommittedChanges: { required: true },
    hasActiveSession: { required: true },
    updatedAt: { required: true },
  },
});

export const evaluatePrAutonomy = defineCreateObjectAction({
  objectType: prGovernancePolicyRun,
  apiName: "evaluate-pr-autonomy",
  displayName: "Evaluate PR Autonomy",
  description:
    "Evaluate and record an autonomous-pr-policy-v1 (P0..P10) PR governance run with fail-closed ScopeExclusionPolicy and requiresHumanDecision=false.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    policyRunId: { required: true },
    prId: { required: true },
    repoId: { required: true },
    org: { required: true },
    prNumber: { required: true },
    policyVersion: { required: true, allowedValues: oneOf("autonomous-pr-policy-v1") },
    matchedRule: { required: true, allowedValues: oneOf(...PR_POLICY_RULES) },
    disposition: { required: true, allowedValues: oneOf(...PR_AUTONOMY_DISPOSITIONS) },
    requiresHumanDecision: { required: true },
    scopeExcluded: { required: true },
    mutationRequested: { required: true },
    isDraft: { required: true },
    ciStatus: { required: true, allowedValues: oneOf("passing", "failing", "pending", "running", "unknown") },
    mergeable: { required: true },
    hasMergeConflicts: { required: true },
    reviewState: { required: true, allowedValues: oneOf("approved", "changes-requested", "commented", "pending", "none") },
    hasSafetyViolation: { required: true },
    isEditorialSensitive: { required: true },
    waitingOnUpstream: { required: true },
    rationale: { required: true },
    evaluatedAt: { required: true },
  },
});

export const upsertOrgOsdkAdoption = defineCreateOrModifyObjectAction({
  objectType: orgOsdkAdoptionRecord,
  apiName: "upsert-org-osdk-adoption",
  displayName: "Upsert Org OSDK Adoption",
  description:
    "Record repository-level OSDK adoption metrics across cloud-itonami and network-awai for Dijkstra migration planning.",
  parameterConfiguration: {
    org: { required: true },
    hasOntologyMts: { required: true },
    hasOsdkClient: { required: true },
    shellScriptCount: { required: true },
    osdkDeployReady: { required: true },
    openPrCount: { required: true },
    localWorktreeCount: { required: true },
    updatedAt: { required: true },
  },
});

// ============================================================================
// 7. Awai VM-First & Canonical Itonami Execution Plane Policy (2 Object Types, 2 Actions)
// ============================================================================

export const awaiVmExecutionPolicy = defineObject({
  apiName: "AwaiVmExecutionPolicy",
  displayName: "Awai VM Execution Policy",
  pluralDisplayName: "Awai VM Execution Policies",
  primaryKeyPropertyApiName: "policyId",
  titlePropertyApiName: "policyId",
  properties: {
    policyId: { type: "string", displayName: "Policy ID" },
    defaultExecutionPlane: { type: "string", displayName: "Default Execution Plane" },
    macosVerificationRequired: { type: "boolean", displayName: "macOS Verification Required" },
    appleCodesignOnly: { type: "boolean", displayName: "Apple Codesign Only" },
    canonicalItonamiRepo: { type: "string", displayName: "Canonical Itonami Repo" },
    awai60Decoupled: { type: "boolean", displayName: "AWAI-60 Decoupled" },
    limaHomeHint: { type: "string", displayName: "Lima Home Hint" },
    zeroShellEnforced: { type: "boolean", displayName: "Zero-.sh Enforced" },
    updatedAt: { type: "timestamp", displayName: "Updated At", sharedPropertyType: updatedAtSpt },
  },
});

export const awaiVmExecutionPlaneRecord = defineObject({
  apiName: "AwaiVmExecutionPlaneRecord",
  displayName: "Awai VM Execution Plane Record",
  pluralDisplayName: "Awai VM Execution Plane Records",
  primaryKeyPropertyApiName: "vmId",
  titlePropertyApiName: "name",
  properties: {
    vmId: { type: "string", displayName: "VM ID" },
    name: { type: "string", displayName: "VM Name" },
    guestArch: { type: "string", displayName: "Guest Architecture" },
    coreEndpoint: { type: "string", displayName: "Itonami Core Endpoint" },
    virtualDisplayEnabled: { type: "boolean", displayName: "Virtual Display Enabled" },
    persistentBrowserSessionsEnabled: {
      type: "boolean",
      displayName: "Persistent Browser Sessions Enabled",
    },
    status: { type: "string", displayName: "VM Status" },
  },
});

export const upsertAwaiVmExecutionPolicy = defineCreateOrModifyObjectAction({
  objectType: awaiVmExecutionPolicy,
  apiName: "upsert-awai-vm-execution-policy",
  displayName: "Upsert Awai VM Execution Policy",
  description:
    "Create or update an AwaiVmExecutionPolicy enforcing Awai VM-first execution (macosVerificationRequired=false unless appleCodesignOnly) and owned-org canonical repositories.",
  parameterConfiguration: {
    defaultExecutionPlane: { required: true, allowedValues: oneOf(...EXECUTION_PLANE_KINDS) },
    macosVerificationRequired: { required: true },
    appleCodesignOnly: { required: false },
    canonicalItonamiRepo: { required: true },
    awai60Decoupled: { required: true },
    limaHomeHint: { required: true },
    zeroShellEnforced: { required: true },
    updatedAt: { required: true },
  },
});

export const registerAwaiVmExecutionPlane = defineCreateOrModifyObjectAction({
  objectType: awaiVmExecutionPlaneRecord,
  apiName: "register-awai-vm-execution-plane",
  displayName: "Register Awai VM Execution Plane",
  description:
    "Register or update an AwaiVmExecutionPlaneRecord describing a Linux Awai VM execution node, virtual display, and persistent browser session capability.",
  parameterConfiguration: {
    name: { required: true },
    guestArch: { required: true },
    coreEndpoint: { required: true },
    virtualDisplayEnabled: { required: true },
    persistentBrowserSessionsEnabled: { required: true },
    status: { required: true, allowedValues: oneOf(...AWAI_VM_PLANE_STATUSES) },
  },
});

// ============================================================================
// 8. Cross-dApp Awai VM Debug & Verification OSDK Contract (1 Object Type, 1 Action)
// ============================================================================

export const vmDappDebugRun = defineObject({
  apiName: "VmDappDebugRun",
  displayName: "VM dApp Debug Run",
  pluralDisplayName: "VM dApp Debug Runs",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "dappId",
  properties: {
    runId: { type: "string", displayName: "Run ID" },
    dappId: { type: "string", displayName: "dApp ID" },
    repoSlug: { type: "string", displayName: "Repository Slug" },
    executionPlane: { type: "string", displayName: "Execution Plane" },
    displayMode: { type: "string", displayName: "Display Mode" },
    viewport: { type: "string", displayName: "Viewport" },
    status: { type: "string", displayName: "Status" },
    consoleErrorCount: { type: "integer", displayName: "Console Error Count" },
    pageErrorCount: { type: "integer", displayName: "Page Error Count" },
    failedRequestCount: { type: "integer", displayName: "Failed Request Count" },
    horizontalOverflowPx: { type: "double", displayName: "Horizontal Overflow (px)" },
    macosTccPrompts: { type: "integer", displayName: "macOS TCC Prompts" },
    screenshotRef: { type: "string", displayName: "Screenshot Ref" },
    capturedAt: { type: "timestamp", displayName: "Captured At" },
  },
});

export const recordVmDappDebugRun = defineCreateObjectAction({
  objectType: vmDappDebugRun,
  apiName: "record-vm-dapp-debug-run",
  displayName: "Record VM dApp Debug Run",
  description:
    "Record a cross-dApp Awai VM debug & verification run with fail-closed enforcement of executionPlane='awai-vm-linux', macosTccPrompts=0, and owned-org repoSlug.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    runId: { required: true },
    dappId: { required: true },
    repoSlug: { required: true },
    executionPlane: { required: true, allowedValues: oneOf("awai-vm-linux") },
    displayMode: { required: true, allowedValues: oneOf(...VM_DAPP_DEBUG_DISPLAY_MODES) },
    viewport: { required: true },
    status: { required: true, allowedValues: oneOf(...VM_DAPP_DEBUG_STATUSES) },
    consoleErrorCount: { required: true },
    pageErrorCount: { required: true },
    failedRequestCount: { required: true },
    horizontalOverflowPx: { required: true },
    macosTccPrompts: { required: true },
    screenshotRef: { required: false },
    capturedAt: { required: true },
  },
});
