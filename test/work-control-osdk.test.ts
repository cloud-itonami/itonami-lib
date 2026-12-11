import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { VIRTUAL_ORIGIN } from "@itonami/series-app/osdk-host";
import {
  $Actions,
  $Interfaces,
  $Objects,
  $Queries,
  ComputeNode,
  ConstrainedResource,
  ExecutionRun,
  InferenceRail,
  RoutingDecision,
  StageEstimateBaseline,
  StageTransition,
  TocConstraintDrum,
  WORK_CONTROL_ONTOLOGY_RID,
  WorkControlledEntity,
  WorkItem,
  WorkerProfile,
  admitAndRouteWorkItem,
  admitAndRouteWorkRun,
  applyEwmaTelemetryUpdate,
  completeExecutionRun,
  computeDijkstraWorkRoute,
  computeFlowEfficiencyReport,
  createWorkControlClient,
  decomposeOversizedWorkItem,
  decomposeWorkItem,
  estimateAndGateWorkItem,
  estimateWorkItemStages,
  evaluateTocDrumAndBuffers,
  executeWorkControlAction,
  rebalanceTocDrum,
  recordRoutingDecision,
  recordStageTransition,
  registerComputeNode,
  registerWorkerProfile,
  runWorkControlCli,
  runWorkControlScenario,
  seedWorkControlTopology,
  updateRailAndNodeTelemetry,
  upsertStageEstimateBaseline,
  type WorkControlActionContext,
} from "@itonami/series-app/work-control";

const runFile = promisify(execFile);
const j = (...parts: string[]) => parts.join("");

test("work-control ontology compiles all 18 objects, 2 interfaces, 14 links, 20 actions, and 9 queries (backwards-compatible superset)", async () => {
  const { ontology } = JSON.parse(
    await readFile(new URL("../.generated/work-control-ontology.json", import.meta.url), "utf8"),
  );

  assert.equal(WORK_CONTROL_ONTOLOGY_RID, "ri.ontology.yataverse.ontology.itonami-work-control");

  // 1. Interfaces
  assert.deepEqual(Object.keys(ontology.interfaceTypes).sort(), ["ConstrainedResource", "WorkControlledEntity"]);
  assert.deepEqual(Object.keys($Interfaces).sort(), ["ConstrainedResource", "WorkControlledEntity"]);

  // 2. 18 canonical PascalCase Object Types (9 original PR #17 + 6 PR #18 + 2 PR #19 + 1 VM dApp debug run)
  const expectedObjects = [
    "AwaiVmExecutionPlaneRecord",
    "AwaiVmExecutionPolicy",
    "ComputeNode",
    "DeliveryStageRun",
    "DeployExecutionReceipt",
    "DeployPipelineTarget",
    "ExecutionRun",
    "InferenceRail",
    "OrgOsdkAdoptionRecord",
    "PrGovernancePolicyRun",
    "RoutingDecision",
    "StageEstimateBaseline",
    "StageTransition",
    "TocConstraintDrum",
    "VmDappDebugRun",
    "WorkItem",
    "WorkerProfile",
    "WorktreeControlRecord",
  ];
  assert.deepEqual(Object.keys(ontology.objectTypes).sort(), expectedObjects);
  assert.deepEqual(Object.keys($Objects).sort(), expectedObjects);

  // 3. 14 canonical kebab-case Link Types (10 original + 4 delivery/deploy/worktree links)
  assert.deepEqual(Object.keys(ontology.linkTypes).sort(), [
    "deploy-target-receipts",
    "drum-work-items",
    "node-rails",
    "node-runs",
    "rail-runs",
    "repo-worktree-controls",
    "run-transitions",
    "work-item-children",
    "work-item-delivery-stage-runs",
    "work-item-deploy-receipts",
    "work-item-routing-decisions",
    "work-item-runs",
    "work-item-transitions",
    "worker-runs",
  ]);

  // 4. 9 canonical $Queries (4 original + 3 delivery/worktree/adoption + 1 execution plane compliance + 1 VM dApp debug health)
  assert.deepEqual(Object.keys($Queries).sort(), [
    "computeDijkstraWorkRoute",
    "computeFlowEfficiencyReport",
    "computeNextEngineeringPlan",
    "computeOrgOsdkDijkstraPlan",
    "estimateWorkItemStages",
    "evaluateExecutionPlaneCompliance",
    "evaluateTocDrumAndBuffers",
    "evaluateVmDappDebugHealth",
    "evaluateWorktreeGc",
  ]);

  // 5. All original 7 + 6 delivery + 2 Awai VM + 1 VM dApp debug domain Actions present
  for (const requiredAction of [
    "estimateAndGateWorkItem",
    "decomposeWorkItem",
    "admitAndRouteWorkRun",
    "recordStageTransition",
    "completeExecutionRun",
    "updateRailAndNodeTelemetry",
    "rebalanceTocDrum",
    "recordDeliveryStageRun",
    "registerDeployTarget",
    "executeDeployStage",
    "recordWorktreeAction",
    "evaluatePrAutonomy",
    "upsertOrgOsdkAdoption",
    "upsertAwaiVmExecutionPolicy",
    "registerAwaiVmExecutionPlane",
    "recordVmDappDebugRun",
  ]) {
    assert.ok(requiredAction in $Actions, `missing action ${requiredAction}`);
  }

  // Verify named exports match $Objects / $Actions barrels (camelCase SDK apiNames, kebab-case IR keys)
  assert.equal(RoutingDecision.apiName, "RoutingDecision");
  assert.equal(StageEstimateBaseline.apiName, "StageEstimateBaseline");
  assert.equal(StageTransition.apiName, "StageTransition");
  assert.equal(decomposeWorkItem.apiName, "decomposeWorkItem");
  assert.equal(recordStageTransition.apiName, "recordStageTransition");
  assert.equal(registerComputeNode.apiName, "registerComputeNode");
  assert.equal(registerWorkerProfile.apiName, "registerWorkerProfile");
  assert.equal(updateRailAndNodeTelemetry.apiName, "updateRailAndNodeTelemetry");
  assert.equal(upsertStageEstimateBaseline.apiName, "upsertStageEstimateBaseline");
  for (const kebabAction of [
    "estimate-and-gate-work-item",
    "decompose-work-item",
    "admit-and-route-work-run",
    "record-stage-transition",
    "complete-execution-run",
    "update-rail-and-node-telemetry",
    "rebalance-toc-drum",
    "record-delivery-stage-run",
    "register-deploy-target",
    "execute-deploy-stage",
    "record-worktree-action",
    "evaluate-pr-autonomy",
    "upsert-org-osdk-adoption",
    "upsert-awai-vm-execution-policy",
    "register-awai-vm-execution-plane",
    "record-vm-dapp-debug-run",
  ]) {
    assert.ok(kebabAction in ontology.actionTypes, `missing IR action ${kebabAction}`);
  }
});

test("end-to-end OSDK work-control lifecycle: interfaces + $as, all 10 links, AWAI-4380 actions, and all 4 $Queries", async () => {
  const { host, client, actionPath } = await createWorkControlClient();
  const now = "2026-12-10T12:00:00.000Z";
  const ctx: WorkControlActionContext = {
    host,
    client,
    actionPath,
    actor: { kind: "agent", id: "planner-agent" },
    approve: () => ({ approved: true, approver: "policy-auto" }),
    nowIso: () => now,
  };

  assert.equal(host.model.rid, WORK_CONTROL_ONTOLOGY_RID);

  // Verify Foundry v2 fullMetadata endpoint carries interfaces and links
  const fullMetaRes = await host.fetchFn(
    `${VIRTUAL_ORIGIN}/api/v2/ontologies/${host.model.rid}/objectTypes/WorkItem/fullMetadata`,
  );
  assert.equal(fullMetaRes.status, 200);
  const fullMeta = await fullMetaRes.json();
  assert.equal(fullMeta.objectType.status, "ACTIVE");
  assert.deepEqual(fullMeta.implementsInterfaces, ["WorkControlledEntity"]);
  assert.ok(fullMeta.linkTypes.some((l: any) => l.apiName === "children" && l.objectTypeApiName === "WorkItem"));

  await seedWorkControlTopology(ctx, {
    nodes: [
      {
        nodeId: "node-1",
        did: "did:key:z6MkNode1",
        url: "https://node-1.example.invalid",
        trusted: true,
        activeRuns: 0,
        maxRuns: 4,
        pressureLevel: 1,
        memFreePct: 72.0,
        loadAvg1m: 0.9,
        cachedBundleCidsJson: "[]",
        lastSeenAt: now,
      },
      {
        nodeId: "node-2",
        did: "did:key:z6MkNode2",
        url: "https://node-2.example.invalid",
        trusted: true,
        activeRuns: 1,
        maxRuns: 4,
        pressureLevel: 2,
        memFreePct: 55.0,
        loadAvg1m: 1.8,
        cachedBundleCidsJson: "[]",
        lastSeenAt: now,
      },
    ],
    rails: [
      {
        railId: "rail-1",
        provider: "local-mlx",
        model: "qwen4-35b-a3b",
        nodeId: "node-1",
        authorityHost: "node-1.example.invalid",
        isOptIn: true,
        agentCapable: true,
        concurrencyLimit: 4,
        inFlightCount: 0,
        ewmaQueueWaitMs: 250,
        ewmaTtftMs: 300,
        ewmaTokPerSec: 90,
        recentErrorRate: 0.01,
        costPer1kTokensUsd: 0.0,
        maxOutputCap: 8192,
        successCount: 20,
        failurePenalty: 0,
      },
      {
        railId: "rail-2",
        provider: "local-mlx",
        model: "qwen4-35b-a3b",
        nodeId: "node-2",
        authorityHost: "node-2.example.invalid",
        isOptIn: true,
        agentCapable: true,
        concurrencyLimit: 4,
        inFlightCount: 0,
        ewmaQueueWaitMs: 850,
        ewmaTtftMs: 550,
        ewmaTokPerSec: 65,
        recentErrorRate: 0.04,
        costPer1kTokensUsd: 0.001,
        maxOutputCap: 8192,
        successCount: 8,
        failurePenalty: 0.2,
      },
    ],
    workers: [
      {
        workerId: "worker-1",
        profileId: "impl-default",
        profileArtifactId: "art-1",
        role: "implementer",
        circleId: "circle-1",
        scopeCeilingScore: 50,
        maxTouchMs: 600_000,
        maxTokensPerRun: 120_000,
        maxTurns: 25,
        wipLimit: 2,
        activeWip: 0,
        allowedRailsJson: JSON.stringify(["rail-1", "rail-2"]),
        stopped: false,
        leaseExpiresAt: "2026-12-10T18:00:00.000Z",
      },
    ],
    baselines: [
      {
        baselineId: "base-feature-implement",
        taskClass: "feature",
        stage: "implement",
        railId: "rail-1",
        modelId: "qwen4-35b-a3b",
        sampleCount: 12,
        basis: "measured",
        p50TouchMs: 80_000,
        p80TouchMs: 120_000,
        p95TouchMs: 160_000,
        p50WaitMs: 10_000,
        p80WaitMs: 25_000,
        p50Tokens: 25_000,
        p80Tokens: 42_000,
        reworkProbability: 0.08,
        errorProbability: 0.02,
        updatedAt: now,
      },
    ],
    drums: [
      {
        drumId: "drum-1",
        resourceType: "rail",
        resourceId: "rail-1",
        wipCap: 4,
        currentWip: 1,
        bufferTargetMs: 120_000,
        bufferRemainingMs: 90_000,
        penetrationPct: 25,
        zone: "green",
        andonLevel: "green-ok",
        ropeReleaseOpen: true,
        measuredThroughputPerHr: 4,
        step1Identify: "rail-1",
        step2Exploit: "feed scoped work",
        step3Subordinate: "pace to wipCap 4",
        step4Elevate: "defer",
        step5PreventInertia: "re-evaluate",
        authorityTier: "L2-auto",
        updatedAt: now,
      },
    ],
  });

  // Create oversized parent WorkItem (ceilingExceeded=true), then decompose into 2 scoped children
  await executeWorkControlAction(ctx, "estimate-and-gate-work-item", {
    objectToCreateOrModifyParameter: "wi-parent",
    externalIssueId: "ISS-100",
    title: "Oversized feature epic",
    doneMeans: "All child slices verified and merged",
    taskClass: "feature",
    repoId: "cloud-itonami/itonami-lib",
    worktreeId: "wt-epic",
    stage: "estimate",
    priority: 1,
    scopeScore: 90,
    estimatedTouchMs: 700_000,
    estimatedWaitMs: 50_000,
    estimatedTokens: 160_000,
    ceilingExceeded: true,
    bufferColor: "yellow",
    reworkCount: 0,
    constraintDrumId: "drum-1",
    assignedWorkerId: "worker-1",
    touchTimeMs: 0,
    waitTimeMs: 0,
    updatedAt: now,
  });

  const decomposed = await decomposeOversizedWorkItem(ctx, {
    parentWorkItemId: "wi-parent",
    children: [
      {
        workItemId: "wi-child-1",
        title: "Slice 1: Ontology & IR",
        doneMeans: "Ontology compiles cleanly",
        scopeScore: 30,
        estimatedTouchMs: 120_000,
        estimatedWaitMs: 15_000,
        estimatedTokens: 35_000,
      },
      {
        workItemId: "wi-child-2",
        title: "Slice 2: Engines & Host",
        doneMeans: "All unit tests pass",
        scopeScore: 35,
        estimatedTouchMs: 140_000,
        estimatedWaitMs: 20_000,
        estimatedTokens: 40_000,
      },
    ],
    nowIso: now,
  });
  assert.deepEqual(decomposed.childIds, ["wi-child-1", "wi-child-2"]);

  // Admit + route child-1 via Dijkstra + Yen k=2
  const admitted = await admitAndRouteWorkItem(ctx, {
    workItemId: "wi-child-1",
    stage: "implement",
    runId: "run-1",
    leaseId: "lease-run-1",
    nowIso: now,
  });
  assert.equal(admitted.route.feasible, true);
  assert.equal(admitted.route.selectedWorkerId, "worker-1");
  assert.equal(admitted.route.selectedNodeId, "node-1");
  assert.equal(admitted.route.selectedRailId, "rail-1");
  assert.equal(admitted.route.hasRunnerUp, true);

  // Record stage transition + complete execution run + update rail EWMA telemetry
  await executeWorkControlAction(ctx, "record-stage-transition", {
    transitionId: "tr-1",
    workItemId: "wi-child-1",
    runId: "run-1",
    fromStage: "queued",
    toStage: "implement",
    enteredAt: "2026-12-10T12:00:00.000Z",
    exitedAt: "2026-12-10T12:02:00.000Z",
    waitMs: 20_000,
    touchMs: 100_000,
    waitCategory: "llm",
    actorId: "worker-1",
    actorKind: "agent",
    receiptSha256: "1".repeat(64),
  });

  await executeWorkControlAction(ctx, "complete-execution-run", {
    objectToModifyParameter: "run-1",
    status: "completed",
    startedAt: "2026-12-10T12:00:05.000Z",
    finishedAt: "2026-12-10T12:02:00.000Z",
    queueWaitMs: 5_000,
    touchMs: 115_000,
    inputTokens: 20_000,
    cachedTokens: 14_000,
    outputTokens: 5_000,
    reasoningTokens: 1_500,
    estimatedCostUsd: 0.0,
    originReceiptSha256: "2".repeat(64),
    stdoutSha256: "3".repeat(64),
    verdictDecision: "pass",
  });

  await applyEwmaTelemetryUpdate(ctx, "rail-1", { outcome: "ok", queueWaitMs: 200, ttftMs: 250, tokPerSec: 95 });
  const updatedRail = await client(InferenceRail).fetchOne("rail-1");
  assert.equal(updatedRail.successCount, 21);

  // Polymorphic Interface queries + $as() narrowing
  const resources = await client(ConstrainedResource).fetchPage({ $includeAllBaseObjectProperties: true });
  const resourceTypes = new Set(resources.data.map((r) => r.$objectType));
  assert.deepEqual([...resourceTypes].sort(), ["ComputeNode", "InferenceRail", "TocConstraintDrum", "WorkerProfile"]);
  const drumFromIface = resources.data.find((r) => r.$objectType === "TocConstraintDrum");
  assert.ok(drumFromIface);
  assert.equal(drumFromIface.$as(TocConstraintDrum).drumId, "drum-1");

  const controlled = await client(WorkControlledEntity).fetchPage({ $includeAllBaseObjectProperties: true });
  const controlledTypes = new Set(controlled.data.map((r) => r.$objectType));
  assert.deepEqual([...controlledTypes].sort(), ["ExecutionRun", "RoutingDecision", "StageTransition", "WorkItem"]);

  // Verify link traversal across all 10 links via @osdk/client $link
  const parentObj = await client(WorkItem).fetchOne("wi-parent");
  const childPage = await parentObj.$link.children.fetchPage();
  assert.equal(childPage.data.length, 2);

  const childObj = await client(WorkItem).fetchOne("wi-child-1");
  assert.equal((await childObj.$link.transitions.fetchPage()).data.length, 1);
  assert.equal((await childObj.$link.runs.fetchPage()).data.length, 1);
  assert.equal((await childObj.$link.routingDecisions.fetchPage()).data.length, 1);

  const workerObj = await client(WorkerProfile).fetchOne("worker-1");
  assert.equal((await workerObj.$link.runs.fetchPage()).data.length, 1);

  const nodeObj = await client(ComputeNode).fetchOne("node-1");
  assert.equal((await nodeObj.$link.rails.fetchPage()).data.length, 1);
  assert.equal((await nodeObj.$link.runs.fetchPage()).data.length, 1);

  const railObj = await client(InferenceRail).fetchOne("rail-1");
  assert.equal((await railObj.$link.runs.fetchPage()).data.length, 1);

  const runObj = await client(ExecutionRun).fetchOne("run-1");
  assert.equal((await runObj.$link.transitions.fetchPage()).data.length, 1);

  const drumObj = await client(TocConstraintDrum).fetchOne("drum-1");
  assert.equal((await drumObj.$link.workItems.fetchPage()).data.length, 3);

  // Execute all 4 $Queries via @osdk/client
  const estRes = await client(estimateWorkItemStages).executeFunction({
    workItemId: "wi-parent",
    workerId: "worker-1",
  });
  assert.equal(estRes.ceilingExceeded, true);
  assert.equal(estRes.ceilingViolationCode, "WORKER_SCOPE_TOO_LARGE");
  assert.ok(estRes.recommendedChildCount >= 2 && estRes.recommendedChildCount <= 10);
  assert.ok(estRes.ccpmProjectBufferMs > 0);

  const drumRes = await client(evaluateTocDrumAndBuffers).executeFunction({});
  assert.equal(drumRes.selectedDrumId, "drum-1");
  assert.equal(drumRes.zone, "green");
  assert.equal(drumRes.andonLevel, "green-ok");

  const routeRes = await client(computeDijkstraWorkRoute).executeFunction({
    workItemId: "wi-child-2",
    stage: "implement",
    nowIso: now,
  });
  assert.equal(routeRes.feasible, true);
  assert.equal(routeRes.selectedRailId, "rail-1");
  assert.equal(routeRes.hasRunnerUp, true);

  const flowRes = await client(computeFlowEfficiencyReport).executeFunction({ workItemId: "wi-child-1" });
  assert.equal(flowRes.sumTouchMs, 100_000);
  assert.equal(flowRes.sumWaitMs, 20_000);
  assert.ok(Math.abs(flowRes.flowEfficiency - 100_000 / 120_000) < 1e-9);

  // AWAI-4380 append-only audit log recorded every mutation
  assert.ok(actionPath.readAudit().length >= 12);
  assert.equal(host.getNetworkAttemptCount(), 0);
});

test("VALIDATE_ONLY fail-closed guards: scope too large, closed rope, cycle, bad receipt SHA256, L4-owner block, PII block", async () => {
  const { host, client, actionPath } = await createWorkControlClient();
  const now = "2026-12-10T12:00:00.000Z";
  const ctx: WorkControlActionContext = {
    host,
    client,
    actionPath,
    actor: { kind: "agent", id: "guard-test" },
    approve: () => ({ approved: true, approver: "test-auto" }),
    nowIso: () => now,
  };

  await seedWorkControlTopology(ctx, {
    nodes: [
      {
        nodeId: "n1",
        did: "did:key:z6MkN1",
        url: "https://n1.example.invalid",
        trusted: true,
        activeRuns: 0,
        maxRuns: 4,
        pressureLevel: 1,
        memFreePct: 70,
        loadAvg1m: 1.0,
        cachedBundleCidsJson: "[]",
        lastSeenAt: now,
      },
    ],
    rails: [
      {
        railId: "r1",
        provider: "local-mlx",
        model: "qwen4-35b-a3b",
        nodeId: "n1",
        authorityHost: "n1.example.invalid",
        isOptIn: true,
        agentCapable: true,
        concurrencyLimit: 4,
        inFlightCount: 0,
        ewmaQueueWaitMs: 100,
        ewmaTtftMs: 200,
        ewmaTokPerSec: 80,
        recentErrorRate: 0.01,
        costPer1kTokensUsd: 0,
        maxOutputCap: 8192,
        successCount: 5,
        failurePenalty: 0,
      },
    ],
    workers: [
      {
        workerId: "w1",
        profileId: "impl-small",
        role: "implementer",
        scopeCeilingScore: 30,
        maxTouchMs: 120_000,
        maxTokensPerRun: 50_000,
        maxTurns: 15,
        wipLimit: 2,
        activeWip: 0,
        allowedRailsJson: JSON.stringify(["r1"]),
        stopped: false,
        leaseExpiresAt: "2026-12-10T18:00:00.000Z",
      },
    ],
    drums: [
      {
        drumId: "d-closed",
        resourceType: "rail",
        resourceId: "r1",
        wipCap: 2,
        currentWip: 1,
        bufferTargetMs: 100_000,
        bufferRemainingMs: 50_000,
        penetrationPct: 50,
        zone: "yellow",
        andonLevel: "yellow-warn",
        ropeReleaseOpen: false,
        measuredThroughputPerHr: 2,
        step1Identify: "r1",
        step2Exploit: "exploit",
        step3Subordinate: "hold rope",
        step4Elevate: "elevate",
        step5PreventInertia: "re-evaluate",
        authorityTier: "L2-auto",
        updatedAt: now,
      },
    ],
  });

  // 1. Scope too large when claiming ceilingExceeded=false -> INVALID
  const badScopeGate = await client(estimateAndGateWorkItem).applyAction(
    {
      objectToCreateOrModifyParameter: "wi-too-big",
      title: "Too big",
      doneMeans: "Complete everything",
      taskClass: "feature",
      stage: "estimate",
      priority: 1,
      scopeScore: 80,
      estimatedTouchMs: 200_000,
      estimatedWaitMs: 10_000,
      estimatedTokens: 90_000,
      ceilingExceeded: false,
      bufferColor: "green",
      constraintDrumId: "d-closed",
      assignedWorkerId: "w1",
      updatedAt: now,
    },
    { $validateOnly: true },
  );
  assert.equal(badScopeGate.result, "INVALID");
  assert.ok(
    badScopeGate.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("WORKER_SCOPE_TOO_LARGE")),
  );

  // Create valid scoped work item
  await executeWorkControlAction(ctx, "estimate-and-gate-work-item", {
    objectToCreateOrModifyParameter: "wi-ok",
    title: "Scoped item",
    doneMeans: "Tests pass",
    taskClass: "bugfix",
    stage: "implement",
    priority: 1,
    scopeScore: 20,
    estimatedTouchMs: 60_000,
    estimatedWaitMs: 5_000,
    estimatedTokens: 20_000,
    ceilingExceeded: false,
    bufferColor: "green",
    constraintDrumId: "d-closed",
    assignedWorkerId: "w1",
    updatedAt: now,
  });

  // 2. Closed DBR rope blocks admit-and-route-work-run in VALIDATE_ONLY
  const closedRopeCheck = await client(admitAndRouteWorkRun).applyAction(
    {
      runId: "run-blocked",
      workItemId: "wi-ok",
      workerId: "w1",
      nodeId: "n1",
      railId: "r1",
      stage: "implement",
      attempt: 1,
      admittedAt: now,
      leaseId: "lease-blocked",
    },
    { $validateOnly: true },
  );
  assert.equal(closedRopeCheck.result, "INVALID");
  assert.ok(closedRopeCheck.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("rope is closed")));

  // Open rope, admit run, then verify missing/invalid 64-hex receipt SHA256 fails VALIDATE_ONLY
  await executeWorkControlAction(ctx, "rebalance-toc-drum", {
    objectToCreateOrModifyParameter: "d-closed",
    resourceType: "rail",
    resourceId: "r1",
    wipCap: 2,
    currentWip: 0,
    bufferTargetMs: 100_000,
    bufferRemainingMs: 85_000,
    penetrationPct: 15,
    zone: "green",
    andonLevel: "green-ok",
    ropeReleaseOpen: true,
    measuredThroughputPerHr: 3,
    step1Identify: "r1",
    step2Exploit: "exploit",
    step3Subordinate: "open rope",
    step4Elevate: "defer",
    step5PreventInertia: "re-evaluate",
    authorityTier: "L2-auto",
    updatedAt: now,
  });

  await executeWorkControlAction(ctx, "admit-and-route-work-run", {
    runId: "run-ok",
    workItemId: "wi-ok",
    workerId: "w1",
    nodeId: "n1",
    railId: "r1",
    stage: "implement",
    attempt: 1,
    admittedAt: now,
    startedAt: now,
    leaseId: "lease-ok",
  });

  // 3. Invalid 64-hex receipt hash & non-monotonic finishedAt fail VALIDATE_ONLY
  const badReceipt = await client(completeExecutionRun).applyAction(
    {
      objectToModifyParameter: "run-ok",
      status: "completed",
      finishedAt: "2026-12-10T11:59:00.000Z", // earlier than admittedAt
      touchMs: 10_000,
      inputTokens: 1000,
      outputTokens: 500,
      estimatedCostUsd: 0,
      originReceiptSha256: "not-a-64-hex-digest",
      stdoutSha256: "short",
    },
    { $validateOnly: true },
  );
  assert.equal(badReceipt.result, "INVALID");
  assert.ok(badReceipt.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("originReceiptSha256")));
  assert.ok(badReceipt.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("stdoutSha256")));
  assert.ok(badReceipt.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("Monotonic timestamp")));

  // 4. Cycle prevention on parentWorkItemId
  await executeWorkControlAction(ctx, "decompose-work-item", {
    workItemId: "wi-child",
    parentWorkItemId: "wi-ok",
    title: "Child",
    doneMeans: "Child done",
    taskClass: "bugfix",
    priority: 1,
    scopeScore: 10,
    estimatedTouchMs: 20_000,
    estimatedWaitMs: 1_000,
    estimatedTokens: 5_000,
    bufferColor: "green",
    assignedWorkerId: "w1",
    updatedAt: now,
  });
  const cycleAttempt = await client(estimateAndGateWorkItem).applyAction(
    {
      objectToCreateOrModifyParameter: "wi-ok",
      parentWorkItemId: "wi-child",
      title: "Scoped item",
      doneMeans: "Tests pass",
      taskClass: "bugfix",
      stage: "implement",
      priority: 1,
      scopeScore: 20,
      estimatedTouchMs: 60_000,
      estimatedWaitMs: 5_000,
      estimatedTokens: 20_000,
      ceilingExceeded: false,
      bufferColor: "green",
      updatedAt: now,
    },
    { $validateOnly: true },
  );
  assert.equal(cycleAttempt.result, "INVALID");
  assert.ok(cycleAttempt.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("Acyclic")));

  // 5. L4-owner fail-closed guard
  const l4Args = {
    objectToCreateOrModifyParameter: "d-closed",
    resourceType: "rail",
    resourceId: "r1",
    wipCap: 6,
    currentWip: 0,
    bufferTargetMs: 100_000,
    bufferRemainingMs: 90_000,
    penetrationPct: 10,
    zone: "green",
    andonLevel: "green-ok",
    ropeReleaseOpen: true,
    measuredThroughputPerHr: 5,
    step1Identify: "r1",
    step2Exploit: "exploit",
    step3Subordinate: "subordinate",
    step4Elevate: "elevate wipCap to 6",
    step5PreventInertia: "re-evaluate",
    authorityTier: "L4-owner",
    updatedAt: now,
  };

  // 5a. Direct client call without human approval fails VALIDATE_ONLY
  const directL4 = await client(rebalanceTocDrum).applyAction(l4Args, { $validateOnly: true });
  assert.equal(directL4.result, "INVALID");
  assert.ok(directL4.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("L4_OWNER_APPROVAL_REQUIRED")));

  // 5b. Agent actor on actionPath fails closed even if approve returns true
  const seqBeforeL4 = host.getCommitState().commitSeq;
  const agentL4 = await actionPath.execute(
    { actor: { kind: "agent", id: "autonomous-bot" }, op: "rebalance-toc-drum", args: l4Args },
    { approve: () => true },
  );
  assert.equal(agentL4.ok, false);
  assert.equal(host.getCommitState().commitSeq, seqBeforeL4);

  // 5c. Human actor WITHOUT approve callback is denied fail-closed
  const humanNoApproveL4 = await actionPath.execute({
    actor: { kind: "human", id: "owner-1" },
    op: "rebalance-toc-drum",
    args: l4Args,
  });
  assert.equal(humanNoApproveL4.ok, false);
  assert.equal(humanNoApproveL4.status, "denied");
  assert.equal(host.getCommitState().commitSeq, seqBeforeL4);

  // 5d. Human actor WITH explicit approval succeeds with edits and audit record
  const humanApprovedL4 = await actionPath.execute(
    { actor: { kind: "human", id: "owner-1" }, op: "rebalance-toc-drum", args: l4Args },
    { approve: () => ({ approved: true, approver: "owner-1" }) },
  );
  assert.equal(humanApprovedL4.ok, true);
  assert.equal(humanApprovedL4.status, "applied");
  assert.equal((await client(TocConstraintDrum).fetchOne("d-closed")).wipCap, 6);

  // 5e. L4-owner RoutingDecision with agent actorKind fails VALIDATE_ONLY
  const agentL4Decision = await client(recordRoutingDecision).applyAction(
    {
      decisionId: "dec-l4-agent",
      workItemId: "wi-ok",
      stage: "implement",
      selectedWorkerId: "w1",
      selectedNodeId: "n1",
      selectedRailId: "r1",
      expectedWaitMs: 100,
      expectedTouchMs: 500,
      expectedReworkPenaltyMs: 50,
      expectedTotalDelayMs: 650,
      edgeWeightsJson: "[]",
      runnerUpRouteJson: "null",
      drumBufferColor: "green",
      decidedAt: now,
      executionMode: "dijkstra-sed",
      authorityTier: "L4-owner",
      actorKind: "agent",
    },
    { $validateOnly: true },
  );
  assert.equal(agentL4Decision.result, "INVALID");

  // 6. Sealed-only PII egress guard refuses plaintext email in both actions and queries
  const seqBeforePii = host.getCommitState().commitSeq;
  const fakeEmail = j("person", "@", "example.com");
  const piiOutcome = await actionPath.execute(
    {
      actor: { kind: "agent", id: "pii-test" },
      op: "estimate-and-gate-work-item",
      args: {
        objectToCreateOrModifyParameter: "wi-pii",
        title: `Contact ${fakeEmail}`,
        doneMeans: "Never sealed",
        taskClass: "bugfix",
        stage: "queued",
        priority: 1,
        scopeScore: 10,
        estimatedTouchMs: 10_000,
        estimatedWaitMs: 1_000,
        estimatedTokens: 1_000,
        ceilingExceeded: false,
        bufferColor: "green",
        updatedAt: now,
      },
    },
    { approve: () => true },
  );
  assert.equal(piiOutcome.ok, false);
  assert.equal(piiOutcome.reason, "PLAINTEXT_PII_FORBIDDEN");
  await assert.rejects(client(estimateWorkItemStages).executeFunction({ workItemId: fakeEmail }));
  assert.equal(host.getCommitState().commitSeq, seqBeforePii);
  assert.equal(host.getNetworkAttemptCount(), 0);
});

test("runWorkControlScenario, CLI runner, and itonami-work-control bin execute cleanly", async () => {
  const report = await runWorkControlScenario({ workItemId: "wi-sim-1", taskClass: "feature" });
  assert.equal(report.route.feasible, true);
  assert.equal(report.route.hasRunnerUp, true);
  assert.equal(report.tocDrum.selectedDrumId, "drum-primary");
  assert.ok(report.flowEfficiency.flowEfficiency > 0);

  const lines: string[] = [];
  const code = await runWorkControlCli(["simulate", "--work-item", "wi-cli-test", "--json"], {
    stdout: (l) => lines.push(l),
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(lines.join("\n"));
  assert.equal(parsed.ontologyRid, WORK_CONTROL_ONTOLOGY_RID);
  assert.equal(parsed.workItemId, "wi-cli-test");
  assert.equal(parsed.route.feasible, true);

  const root = join(import.meta.dirname, "..");
  const binRes = await runFile(process.execPath, [
    join(root, "dist", "bin", "itonami-work-control.js"),
    "status",
    "--work-item",
    "wi-bin-check",
    "--json",
  ]);
  const binJson = JSON.parse(binRes.stdout);
  assert.equal(binJson.workItemId, "wi-bin-check");
  assert.equal(binJson.route.feasible, true);
});
