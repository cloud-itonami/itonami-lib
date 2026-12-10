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
