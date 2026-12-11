// Canonical Foundry v2 QueryTypeV2 metadata for the TOC + Dijkstra Work-Control ontology.
// Shared between scripts/generate-sdk.ts (to generate typed $Queries in the OSDK)
// and src/work-control/host.ts (to serve /queryTypes/{apiName} and /queries/{apiName}/execute).

export interface WireQueryDataType {
  type: string;
  subType?: WireQueryDataType;
  fields?: Array<{ name: string; fieldType: WireQueryDataType }>;
  unionTypes?: WireQueryDataType[];
  objectTypeApiName?: string;
}

export interface WireQueryParameter {
  description?: string;
  dataType: WireQueryDataType;
  required: boolean;
}

export interface WireQueryType {
  apiName: string;
  displayName: string;
  description: string;
  rid: string;
  version: string;
  parameters: Record<string, WireQueryParameter>;
  output: WireQueryDataType;
  typeReferences: Record<string, WireQueryDataType>;
}

const str = (): WireQueryDataType => ({ type: "string" });
const int = (): WireQueryDataType => ({ type: "integer" });
const dbl = (): WireQueryDataType => ({ type: "double" });
const bool = (): WireQueryDataType => ({ type: "boolean" });
const opt = (inner: WireQueryDataType): WireQueryDataType => ({
  type: "union",
  unionTypes: [inner, { type: "null" }],
});
const arr = (subType: WireQueryDataType): WireQueryDataType => ({ type: "array", subType });
const struct = (fields: Array<{ name: string; fieldType: WireQueryDataType }>): WireQueryDataType => ({
  type: "struct",
  fields,
});

export const WORK_CONTROL_QUERY_TYPES: Record<string, WireQueryType> = {
  estimateWorkItemStages: {
    apiName: "estimateWorkItemStages",
    displayName: "Estimate Work Item Stages",
    description:
      "Estimate per-stage P50/P80/P95 touch and wait durations, CCPM Root-Sum-Square project buffer, token budget, and scope ceiling check for a WorkItem.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.estimateWorkItemStages",
    version: "1.0.0",
    parameters: {
      workItemId: {
        description: "Primary key of the WorkItem to estimate.",
        dataType: str(),
        required: true,
      },
      workerId: {
        description: "Optional WorkerProfile ID to check against scope ceiling.",
        dataType: opt(str()),
        required: false,
      },
    },
    output: struct([
      { name: "workItemId", fieldType: str() },
      { name: "taskClass", fieldType: str() },
      { name: "basis", fieldType: str() },
      { name: "totalP50TouchMs", fieldType: dbl() },
      { name: "totalP80TouchMs", fieldType: dbl() },
      { name: "totalP95TouchMs", fieldType: dbl() },
      { name: "totalP50WaitMs", fieldType: dbl() },
      { name: "totalP80WaitMs", fieldType: dbl() },
      { name: "ccpmProjectBufferMs", fieldType: dbl() },
      { name: "totalP50Tokens", fieldType: dbl() },
      { name: "totalP80Tokens", fieldType: dbl() },
      { name: "expectedFlowEfficiency", fieldType: dbl() },
      { name: "ceilingExceeded", fieldType: bool() },
      { name: "ceilingViolationCode", fieldType: str() },
      { name: "recommendedChildCount", fieldType: int() },
      {
        name: "stages",
        fieldType: arr(
          struct([
            { name: "stage", fieldType: str() },
            { name: "basis", fieldType: str() },
            { name: "sampleCount", fieldType: int() },
            { name: "p50TouchMs", fieldType: dbl() },
            { name: "p80TouchMs", fieldType: dbl() },
            { name: "p95TouchMs", fieldType: dbl() },
            { name: "p50WaitMs", fieldType: dbl() },
            { name: "p80WaitMs", fieldType: dbl() },
            { name: "p50Tokens", fieldType: dbl() },
            { name: "p80Tokens", fieldType: dbl() },
            { name: "reworkProbability", fieldType: dbl() },
            { name: "errorProbability", fieldType: dbl() },
          ]),
        ),
      },
    ]),
    typeReferences: {},
  },

  evaluateTocDrumAndBuffers: {
    apiName: "evaluateTocDrumAndBuffers",
    displayName: "Evaluate TOC Drum and Buffers",
    description:
      "Select the active single-drum constraint, evaluate Goldratt thirds buffer penetration, Andon status, Little's Law lead time, TOC 5 Focusing Steps, and MIMO PID directive.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.evaluateTocDrumAndBuffers",
    version: "1.0.0",
    parameters: {
      drumId: {
        description: "Optional specific TocConstraintDrum ID; when omitted selects the highest-priority bottleneck drum.",
        dataType: opt(str()),
        required: false,
      },
      throughput7d: {
        description: "Optional 7-day completed throughput count for Little's Law calculation.",
        dataType: opt(dbl()),
        required: false,
      },
    },
    output: struct([
      { name: "selectedDrumId", fieldType: str() },
      { name: "resourceType", fieldType: str() },
      { name: "resourceId", fieldType: str() },
      { name: "wipCap", fieldType: int() },
      { name: "currentWip", fieldType: int() },
      { name: "utilizationPct", fieldType: dbl() },
      { name: "bufferTargetMs", fieldType: dbl() },
      { name: "bufferRemainingMs", fieldType: dbl() },
      { name: "penetrationPct", fieldType: dbl() },
      { name: "zone", fieldType: str() },
      { name: "andonLevel", fieldType: str() },
      { name: "ropeReleaseOpen", fieldType: bool() },
      { name: "littlesLawLeadTimeDays", fieldType: dbl() },
      { name: "pidDirective", fieldType: str() },
      { name: "hysteresisState", fieldType: str() },
      { name: "step1Identify", fieldType: str() },
      { name: "step2Exploit", fieldType: str() },
      { name: "step3Subordinate", fieldType: str() },
      { name: "step4Elevate", fieldType: str() },
      { name: "step5PreventInertia", fieldType: str() },
    ]),
    typeReferences: {},
  },

  computeDijkstraWorkRoute: {
    apiName: "computeDijkstraWorkRoute",
    displayName: "Compute Dijkstra Work Route",
    description:
      "Compute the Shortest-Expected-Delay Dijkstra route (worker -> node -> rail) and Yen k=2 runner-up failover route with fail-closed constraint pruning.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.computeDijkstraWorkRoute",
    version: "1.0.0",
    parameters: {
      workItemId: {
        description: "Primary key of the WorkItem to route.",
        dataType: str(),
        required: true,
      },
      stage: {
        description: "Target lifecycle stage to route.",
        dataType: str(),
        required: true,
      },
      nowIso: {
        description: "Optional ISO-8601 evaluation timestamp for breaker and lease checks.",
        dataType: opt(str()),
        required: false,
      },
      requireWriteAllowed: {
        description: "When true, prunes non-trusted nodes and non-agentCapable rails.",
        dataType: opt(bool()),
        required: false,
      },
      expediteRed: {
        description: "When true, allows Red-buffer expedite override when rope is closed.",
        dataType: opt(bool()),
        required: false,
      },
    },
    output: struct([
      { name: "workItemId", fieldType: str() },
      { name: "stage", fieldType: str() },
      { name: "feasible", fieldType: bool() },
      { name: "selectedWorkerId", fieldType: str() },
      { name: "selectedNodeId", fieldType: str() },
      { name: "selectedRailId", fieldType: str() },
      { name: "expectedWaitMs", fieldType: dbl() },
      { name: "expectedTouchMs", fieldType: dbl() },
      { name: "expectedReworkPenaltyMs", fieldType: dbl() },
      { name: "expectedTotalDelayMs", fieldType: dbl() },
      { name: "drumBufferColor", fieldType: str() },
      { name: "edgeWeightsJson", fieldType: str() },
      { name: "runnerUpRouteJson", fieldType: str() },
      { name: "hasRunnerUp", fieldType: bool() },
      { name: "prunedReasons", fieldType: arr(str()) },
    ]),
    typeReferences: {},
  },

  computeFlowEfficiencyReport: {
    apiName: "computeFlowEfficiencyReport",
    displayName: "Compute Flow Efficiency Report",
    description:
      "Aggregate deterministic Touch vs Wait times, Flow Efficiency eta = sumTouchMs / (sumTouchMs + sumWaitMs), wait-category breakdown, and rework counts.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.computeFlowEfficiencyReport",
    version: "1.0.0",
    parameters: {
      workItemId: {
        description: "Optional WorkItem ID; when omitted aggregates across all WorkItems and StageTransitions.",
        dataType: opt(str()),
        required: false,
      },
    },
    output: struct([
      { name: "scope", fieldType: str() },
      { name: "workItemCount", fieldType: int() },
      { name: "transitionCount", fieldType: int() },
      { name: "runCount", fieldType: int() },
      { name: "sumTouchMs", fieldType: dbl() },
      { name: "sumWaitMs", fieldType: dbl() },
      { name: "totalLeadTimeMs", fieldType: dbl() },
      { name: "flowEfficiency", fieldType: dbl() },
      { name: "totalReworkCount", fieldType: int() },
      { name: "dominantWaitCategory", fieldType: str() },
      {
        name: "waitBreakdown",
        fieldType: arr(
          struct([
            { name: "category", fieldType: str() },
            { name: "waitMs", fieldType: dbl() },
            { name: "touchMs", fieldType: dbl() },
            { name: "sharePct", fieldType: dbl() },
          ]),
        ),
      },
    ]),
    typeReferences: {},
  },

  evaluateWorktreeGc: {
    apiName: "evaluateWorktreeGc",
    displayName: "Evaluate Worktree GC",
    description:
      "Evaluate local WorktreeControlRecord entries against the TOC worktree cap (default 50), rank clean reclaimable candidates, and protect dirty/active worktrees fail-closed.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.evaluateWorktreeGc",
    version: "1.0.0",
    parameters: {
      hostId: {
        description: "Optional host ID filter (e.g. '21mbp'); evaluates all hosts when omitted.",
        dataType: opt(str()),
        required: false,
      },
      worktreeCap: {
        description: "Optional TOC worktree cap override (defaults to 50).",
        dataType: opt(int()),
        required: false,
      },
    },
    output: struct([
      { name: "hostId", fieldType: str() },
      { name: "totalWorktrees", fieldType: int() },
      { name: "worktreeCap", fieldType: int() },
      { name: "capExceeded", fieldType: bool() },
      { name: "atOrOverCap", fieldType: bool() },
      { name: "overCapBy", fieldType: int() },
      { name: "cleanReclaimableCount", fieldType: int() },
      { name: "dirtyCount", fieldType: int() },
      { name: "activeCount", fieldType: int() },
      { name: "reclaimableDiskKiB", fieldType: int() },
      { name: "recommendedReclaimIds", fieldType: arr(str()) },
      { name: "protectedWorktreeIds", fieldType: arr(str()) },
      {
        name: "candidates",
        fieldType: arr(
          struct([
            { name: "worktreeId", fieldType: str() },
            { name: "repoId", fieldType: str() },
            { name: "branchName", fieldType: str() },
            { name: "gcEligibility", fieldType: str() },
            { name: "diskKiB", fieldType: int() },
            { name: "linkedPrId", fieldType: str() },
            { name: "priorityRank", fieldType: int() },
            { name: "expectedGcDelayMs", fieldType: dbl() },
          ]),
        ),
      },
    ]),
    typeReferences: {},
  },

  computeOrgOsdkDijkstraPlan: {
    apiName: "computeOrgOsdkDijkstraPlan",
    displayName: "Compute Org OSDK Dijkstra Plan",
    description:
      "Compute Dijkstra shortest-path OSDK migration priorities and single-constraint TOC bottleneck across cloud-itonami and network-awai repositories.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.computeOrgOsdkDijkstraPlan",
    version: "1.0.0",
    parameters: {
      orgs: {
        description: "Optional list of owned orgs to plan (defaults to ['cloud-itonami', 'network-awai']).",
        dataType: opt(arr(str())),
        required: false,
      },
    },
    output: struct([
      { name: "targetOrgs", fieldType: arr(str()) },
      { name: "totalOwnedRepos", fieldType: int() },
      { name: "fullyAdoptedRepos", fieldType: int() },
      { name: "excludedExternalRepos", fieldType: arr(str()) },
      { name: "tocBottleneck", fieldType: str() },
      { name: "tocBottleneckReason", fieldType: str() },
      { name: "totalShellScripts", fieldType: int() },
      { name: "totalOpenPrs", fieldType: int() },
      { name: "totalLocalWorktrees", fieldType: int() },
      {
        name: "orgSummaries",
        fieldType: arr(
          struct([
            { name: "org", fieldType: str() },
            { name: "repoCount", fieldType: int() },
            { name: "fullyAdoptedCount", fieldType: int() },
            { name: "avgAdoptionScorePct", fieldType: dbl() },
            { name: "shellScriptCount", fieldType: int() },
            { name: "openPrCount", fieldType: int() },
            { name: "localWorktreeCount", fieldType: int() },
          ]),
        ),
      },
      {
        name: "migrationQueue",
        fieldType: arr(
          struct([
            { name: "repoId", fieldType: str() },
            { name: "org", fieldType: str() },
            { name: "fullyAdopted", fieldType: bool() },
            { name: "adoptionScorePct", fieldType: int() },
            { name: "missingSteps", fieldType: arr(str()) },
            { name: "nextStep", fieldType: str() },
            { name: "shellScriptCount", fieldType: int() },
            { name: "openPrCount", fieldType: int() },
            { name: "localWorktreeCount", fieldType: int() },
            { name: "expectedMigrationDelayMs", fieldType: dbl() },
            { name: "dijkstraPath", fieldType: arr(str()) },
            { name: "priorityRank", fieldType: int() },
          ]),
        ),
      },
    ]),
    typeReferences: {},
  },

  computeNextEngineeringPlan: {
    apiName: "computeNextEngineeringPlan",
    displayName: "Compute Next Engineering Plan",
    description:
      "Combine local worktree cap pressure, open PR governance runs, pending zero-.sh deploys, and cross-org OSDK adoption gaps via TOC + Dijkstra shortest-expected-delay.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.computeNextEngineeringPlan",
    version: "1.0.0",
    parameters: {
      hostId: {
        description: "Optional local host ID filter (e.g. '21mbp').",
        dataType: opt(str()),
        required: false,
      },
      worktreeCap: {
        description: "Optional TOC worktree cap override (defaults to 50).",
        dataType: opt(int()),
        required: false,
      },
      orgs: {
        description: "Optional list of owned orgs for OSDK adoption gap planning.",
        dataType: opt(arr(str())),
        required: false,
      },
    },
    output: struct([
      { name: "activeConstraint", fieldType: str() },
      { name: "requiresHumanDecision", fieldType: bool() },
      { name: "hasNextAction", fieldType: bool() },
      { name: "nextActionJson", fieldType: str() },
      { name: "runnerUpActionJson", fieldType: str() },
      { name: "rankedQueueCount", fieldType: int() },
      { name: "prunedCount", fieldType: int() },
      { name: "prunedReasons", fieldType: arr(str()) },
      { name: "worktreeCount", fieldType: int() },
      { name: "worktreeCap", fieldType: int() },
      { name: "worktreeCapExceeded", fieldType: bool() },
      { name: "failingCiPrCount", fieldType: int() },
      { name: "readyDeployCount", fieldType: int() },
      { name: "mergeablePrCount", fieldType: int() },
      { name: "osdkMigrationGapCount", fieldType: int() },
    ]),
    typeReferences: {},
  },

  evaluateExecutionPlaneCompliance: {
    apiName: "evaluateExecutionPlaneCompliance",
    displayName: "Evaluate Execution Plane Compliance",
    description:
      "Evaluate Awai VM-first execution plane compliance, macosVerificationRequired=false enforcement, canonical cloud-itonami/itonami policy, AWAI-60 decoupling, zero-.sh enforcement, and active VM capabilities.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.evaluateExecutionPlaneCompliance",
    version: "1.0.0",
    parameters: {
      repoId: {
        description: "Optional target repository slug (e.g. 'cloud-itonami/itonami'); defaults to policy canonicalItonamiRepo.",
        dataType: opt(str()),
        required: false,
      },
      policyId: {
        description: "Optional AwaiVmExecutionPolicy ID; defaults to registered default policy or DEFAULT_AWAI_VM_EXECUTION_POLICY.",
        dataType: opt(str()),
        required: false,
      },
      requestedExecutionPlane: {
        description: "Optional execution plane kind being requested ('awai-vm-linux' | 'desktop-macos' | 'mobile-android' | 'web-cloud').",
        dataType: opt(str()),
        required: false,
      },
      requireVirtualDisplay: {
        description: "When true, verifies an active AwaiVmExecutionPlaneRecord provides virtualDisplayEnabled=true.",
        dataType: opt(bool()),
        required: false,
      },
      requirePersistentBrowserSessions: {
        description: "When true, verifies an active AwaiVmExecutionPlaneRecord provides persistentBrowserSessionsEnabled=true.",
        dataType: opt(bool()),
        required: false,
      },
      appleCodesignOnly: {
        description: "When true, permits desktop-macos verification strictly for Apple codesign/notarization.",
        dataType: opt(bool()),
        required: false,
      },
    },
    output: struct([
      { name: "compliant", fieldType: bool() },
      { name: "policyId", fieldType: str() },
      { name: "policySource", fieldType: str() },
      { name: "repoId", fieldType: str() },
      { name: "ownedRepo", fieldType: bool() },
      { name: "defaultExecutionPlane", fieldType: str() },
      { name: "effectiveExecutionPlane", fieldType: str() },
      { name: "macosVerificationRequired", fieldType: bool() },
      { name: "canonicalItonamiRepo", fieldType: str() },
      { name: "awai60Decoupled", fieldType: bool() },
      { name: "zeroShellEnforced", fieldType: bool() },
      { name: "activeVmCount", fieldType: int() },
      { name: "virtualDisplayReady", fieldType: bool() },
      { name: "persistentBrowserSessionsReady", fieldType: bool() },
      { name: "selectedVmId", fieldType: str() },
      { name: "violations", fieldType: arr(str()) },
      { name: "violationCodes", fieldType: arr(str()) },
      { name: "rationale", fieldType: str() },
    ]),
    typeReferences: {},
  },

  evaluateVmDappDebugHealth: {
    apiName: "evaluateVmDappDebugHealth",
    displayName: "Evaluate VM dApp Debug Health",
    description:
      "Summarize cross-dApp Awai VM debug & verification readiness (totalApps, passingApps, failingApps, totalConsoleErrors, allAwaiVmCompliant) across VmDappDebugRun records.",
    rid: "ri.function-registry.yataverse.function.itonami-work-control.evaluateVmDappDebugHealth",
    version: "1.0.0",
    parameters: {
      repoSlug: {
        description: "Optional owned repository slug filter (e.g. 'cloud-itonami/itonami').",
        dataType: opt(str()),
        required: false,
      },
      dappId: {
        description: "Optional dApp identifier filter.",
        dataType: opt(str()),
        required: false,
      },
    },
    output: struct([
      { name: "totalApps", fieldType: int() },
      { name: "passingApps", fieldType: int() },
      { name: "warningApps", fieldType: int() },
      { name: "failingApps", fieldType: int() },
      { name: "totalRuns", fieldType: int() },
      { name: "totalConsoleErrors", fieldType: int() },
      { name: "totalPageErrors", fieldType: int() },
      { name: "totalFailedRequests", fieldType: int() },
      { name: "totalMacosTccPrompts", fieldType: int() },
      { name: "maxHorizontalOverflowPx", fieldType: dbl() },
      { name: "allAwaiVmCompliant", fieldType: bool() },
      { name: "nonCompliantRunIds", fieldType: arr(str()) },
      { name: "failingDappIds", fieldType: arr(str()) },
      { name: "summary", fieldType: str() },
    ]),
    typeReferences: {},
  },
};
