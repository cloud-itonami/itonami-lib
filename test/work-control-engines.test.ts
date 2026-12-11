import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  BinaryMinHeap,
  EWMA_ALPHA,
  MIN_EDGE_WEIGHT,
  PID_SETPOINTS,
  WORK_CONTROL_STAGES,
  aggregateFlowEfficiency,
  checkAtomicResourceAdmission,
  classifyEstimateBasis,
  classifyTouchAndWait,
  computeCcpmProjectBufferMs,
  computeDynamicRouteWeight,
  computeFlowEfficiency,
  computeLittlesLawLeadTimeDays,
  computePercentile,
  computeReliabilityBonus,
  computeRunnerUpPath,
  computeShortestWorkRoute,
  createInitialMimoPidState,
  detectWorkItemCycle,
  estimateWorkItemLifecycle,
  evaluateGoldrattBuffer,
  runDijkstra,
  selectPrimaryTocDrum,
  stepMimoPidController,
  updateEwmaTelemetry,
  validateWorkerScopeCeiling,
} from "@itonami/series-app/work-control";

test("isomorphic engines use zero Node built-ins for browser/WebView portability", async () => {
  for (const file of ["estimator.ts", "toc-dbr.ts", "dijkstra.ts", "delivery-control.ts"]) {
    const src = await readFile(new URL(`../src/work-control/${file}`, import.meta.url), "utf8");
    assert.equal(/\bfrom\s+["']node:/.test(src), false, `${file} must remain zero-dep isomorphic`);
  }
});

test("9-stage lifecycle, deterministic Touch vs Wait classification, and Flow Efficiency", () => {
  assert.deepEqual(WORK_CONTROL_STAGES, [
    "queued",
    "estimate",
    "plan",
    "implement",
    "test",
    "review",
    "ci",
    "merge",
    "done",
  ]);

  assert.deepEqual(classifyTouchAndWait({ elapsedMs: 1200, waitCategory: "llm" }), {
    touchMs: 1200,
    waitMs: 0,
    category: "llm",
  });
  assert.deepEqual(classifyTouchAndWait({ elapsedMs: 800, waitCategory: "tool" }), {
    touchMs: 800,
    waitMs: 0,
    category: "tool",
  });
  assert.deepEqual(classifyTouchAndWait({ elapsedMs: 5000, waitCategory: "review_queue" }), {
    touchMs: 0,
    waitMs: 5000,
    category: "review_queue",
  });

  assert.equal(computeFlowEfficiency(0, 0), 0);
  assert.equal(computeFlowEfficiency(300, 700), 0.3);

  const report = aggregateFlowEfficiency([
    { elapsedMs: 2_000, waitCategory: "llm" },
    { elapsedMs: 1_000, waitCategory: "tool" },
    { elapsedMs: 5_000, waitCategory: "review_queue" },
    { elapsedMs: 2_000, waitCategory: "queue" },
  ]);
  assert.equal(report.sumTouchMs, 3_000);
  assert.equal(report.sumWaitMs, 7_000);
  assert.equal(report.totalLeadTimeMs, 10_000);
  assert.equal(report.flowEfficiency, 0.3);
  assert.equal(report.dominantWaitCategory, "review_queue");
});

test("Reference-Class P50/P80/P95 estimator and CCPM Root-Sum-Square Project Buffer", () => {
  assert.equal(classifyEstimateBasis(0), "prior");
  assert.equal(classifyEstimateBasis(4), "prior");
  assert.equal(classifyEstimateBasis(5), "measured");

  assert.equal(computePercentile([10, 20, 30, 40, 50], 0.5), 30);
  assert.equal(computePercentile([10, 20, 30, 40, 50], 0.8), 42);
  assert.equal(computePercentile([10, 20, 30, 40, 50], 0.95), 48);

  // RSS of (3, 4) = 5
  assert.equal(
    computeCcpmProjectBufferMs([
      { p50TouchMs: 10, p80TouchMs: 13 },
      { p50TouchMs: 20, p80TouchMs: 24 },
    ]),
    5,
  );

  const priorEst = estimateWorkItemLifecycle({
    taskClass: "feature",
    currentStage: "implement",
    baselines: [
      {
        taskClass: "feature",
        stage: "implement",
        sampleCount: 4,
        p50TouchMs: 100_000,
        p80TouchMs: 130_000,
        p95TouchMs: 170_000,
        p50WaitMs: 10_000,
        p80WaitMs: 25_000,
        p50Tokens: 20_000,
        p80Tokens: 35_000,
        reworkProbability: 0.1,
        errorProbability: 0.03,
      },
    ],
  });
  assert.equal(priorEst.basis, "prior");
  assert.equal(priorEst.stages[0].basis, "prior");

  const measuredStages = (["implement", "test", "review", "ci", "merge"] as const).map((stage) => ({
    taskClass: "bugfix",
    stage,
    sampleCount: 8,
    p50TouchMs: 10_000,
    p80TouchMs: 13_000,
    p95TouchMs: 16_000,
    p50WaitMs: 5_000,
    p80WaitMs: 9_000,
    p50Tokens: 4_000,
    p80Tokens: 6_000,
    reworkProbability: 0.05,
    errorProbability: 0.02,
  }));
  const measuredEst = estimateWorkItemLifecycle({
    taskClass: "bugfix",
    currentStage: "implement",
    baselines: measuredStages,
  });
  assert.equal(measuredEst.basis, "measured");
  assert.ok(Math.abs(measuredEst.ccpmProjectBufferMs - Math.sqrt(5 * 3_000 * 3_000)) < 1e-6);
});

test("EWMA empirical updates: alpha=0.35, reliability bonus, 0.65 decay zeroed <0.05, failed/blocked escalation", () => {
  assert.equal(EWMA_ALPHA, 0.35);

  const bonusLow = computeReliabilityBonus(10, 5);
  assert.ok(Math.abs(bonusLow - 0.12 * Math.log(6)) < 1e-9);
  const bonusCapped = computeReliabilityBonus(1, 100_000);
  assert.equal(bonusCapped, 0.35);

  // ok observation updates EWMA with alpha=0.35 and decays failurePenalty * 0.65
  const afterOk = updateEwmaTelemetry(
    {
      ewmaQueueWaitMs: 100,
      ewmaTtftMs: 200,
      ewmaTokPerSec: 50,
      recentErrorRate: 0.2,
      successCount: 4,
      failurePenalty: 1.0,
    },
    { outcome: "ok", queueWaitMs: 200, ttftMs: 100, tokPerSec: 100 },
  );
  assert.ok(Math.abs(afterOk.ewmaQueueWaitMs - (0.35 * 200 + 0.65 * 100)) < 1e-9);
  assert.ok(Math.abs(afterOk.ewmaTtftMs - (0.35 * 100 + 0.65 * 200)) < 1e-9);
  assert.ok(Math.abs(afterOk.ewmaTokPerSec - (0.35 * 100 + 0.65 * 50)) < 1e-9);
  assert.equal(afterOk.successCount, 5);
  assert.ok(Math.abs(afterOk.failurePenalty - 0.65) < 1e-9);
  assert.equal(afterOk.recommendOpenBreaker, false);

  // Decay below 0.05 zeros failurePenalty
  const afterSmallDecay = updateEwmaTelemetry(
    { ...afterOk, failurePenalty: 0.07 },
    { outcome: "ok" },
  );
  assert.equal(afterSmallDecay.failurePenalty, 0);

  // Failed escalates penalty and error rate; blocked escalates sharply and recommends opening breaker
  const afterFailed = updateEwmaTelemetry(afterSmallDecay, { outcome: "failed" });
  assert.ok(afterFailed.failurePenalty >= 1.0);
  assert.ok(afterFailed.recentErrorRate > afterSmallDecay.recentErrorRate);

  const afterBlocked = updateEwmaTelemetry(afterFailed, { outcome: "blocked" });
  assert.ok(afterBlocked.failurePenalty > afterFailed.failurePenalty);
  assert.equal(afterBlocked.recommendOpenBreaker, true);
});

test("TOC Goldratt thirds, Single-Drum selector + 5 Focusing Steps, Little's Law, Scope Ceiling, Banker's admission, DAG cycle", () => {
  assert.equal(evaluateGoldrattBuffer(100, 80).zone, "green");
  assert.equal(evaluateGoldrattBuffer(100, 80).andonLevel, "green-ok");
  assert.equal(evaluateGoldrattBuffer(100, 67).zone, "yellow");
  assert.equal(evaluateGoldrattBuffer(100, 67).andonLevel, "yellow-warn");
  assert.equal(evaluateGoldrattBuffer(100, 33).zone, "red");
  assert.equal(evaluateGoldrattBuffer(100, 33).andonLevel, "yellow-warn");
  assert.equal(evaluateGoldrattBuffer(100, 0).zone, "red");
  assert.equal(evaluateGoldrattBuffer(100, 0).andonLevel, "red-stop");

  const selected = selectPrimaryTocDrum([
    {
      drumId: "drum-green",
      resourceType: "worker",
      resourceId: "w-1",
      wipCap: 4,
      currentWip: 1,
      bufferTargetMs: 100_000,
      bufferRemainingMs: 90_000,
      measuredThroughputPerHr: 5,
    },
    {
      drumId: "drum-bottleneck",
      resourceType: "rail",
      resourceId: "rail-a",
      wipCap: 2,
      currentWip: 2,
      bufferTargetMs: 100_000,
      bufferRemainingMs: 20_000,
      measuredThroughputPerHr: 2,
    },
  ]);
  assert.ok(selected);
  assert.equal(selected.drumId, "drum-bottleneck");
  assert.equal(selected.zone, "red");
  assert.equal(selected.ropeReleaseOpen, false);
  assert.ok(selected.step1Identify.includes("drum-bottleneck"));
  assert.ok(selected.step2Exploit.length > 0);
  assert.ok(selected.step3Subordinate.length > 0);
  assert.ok(selected.step4Elevate.length > 0);
  assert.ok(selected.step5PreventInertia.length > 0);

  // Little's Law: WIP = 6, throughput7d = 14 => daily rate = 2 => L = 3 days
  assert.equal(computeLittlesLawLeadTimeDays(6, 14), 3);
  assert.equal(computeLittlesLawLeadTimeDays(0, 14), 0);
  assert.equal(computeLittlesLawLeadTimeDays(4, 0), Number.POSITIVE_INFINITY);

  // Scope ceiling validator -> WORKER_SCOPE_TOO_LARGE with 2..10 child split
  const scopeFail = validateWorkerScopeCeiling(
    { doneMeans: "Ship feature", scopeScore: 120, estimatedTouchMs: 400_000, estimatedTokens: 250_000 },
    { workerId: "w-1", scopeCeilingScore: 40, maxTouchMs: 300_000, maxTokensPerRun: 100_000, maxTurns: 20 },
  );
  assert.equal(scopeFail.ok, false);
  assert.equal(scopeFail.code, "WORKER_SCOPE_TOO_LARGE");
  assert.deepEqual(scopeFail.requiredSplitRange, { minChildren: 2, maxChildren: 10 });
  assert.ok(scopeFail.recommendedChildCount >= 2 && scopeFail.recommendedChildCount <= 10);

  // Banker's atomic multi-resource admission check
  const baseAdmission = {
    workItem: {
      workItemId: "wi-1",
      doneMeans: "Tests pass",
      scopeScore: 20,
      estimatedTouchMs: 60_000,
      estimatedTokens: 20_000,
      bufferColor: "green" as const,
    },
    drum: { drumId: "d-1", wipCap: 4, currentWip: 1, andonLevel: "green-ok" as const, ropeReleaseOpen: true },
    worker: {
      workerId: "w-1",
      scopeCeilingScore: 50,
      maxTouchMs: 300_000,
      maxTokensPerRun: 100_000,
      maxTurns: 20,
      wipLimit: 2,
      activeWip: 0,
      allowedRailsJson: '["r-1"]',
      stopped: false,
      leaseExpiresAt: "2026-12-10T18:00:00.000Z",
    },
    node: { nodeId: "n-1", trusted: true, activeRuns: 0, maxRuns: 4, pressureLevel: 1 },
    rail: {
      railId: "r-1",
      nodeId: "n-1",
      isOptIn: true,
      agentCapable: true,
      concurrencyLimit: 4,
      inFlightCount: 0,
    },
    leaseId: "lease-1",
    activeLeaseIds: new Set<string>(),
    nowIso: "2026-12-10T12:00:00.000Z",
    requireWriteAllowed: true,
  };
  assert.equal(checkAtomicResourceAdmission(baseAdmission).admitted, true);

  // Any single resource blocked denies atomic admission
  const leaseBusy = checkAtomicResourceAdmission({
    ...baseAdmission,
    activeLeaseIds: new Set(["lease-1"]),
  });
  assert.equal(leaseBusy.admitted, false);
  assert.deepEqual(leaseBusy.failedChecks, ["lease"]);

  const multiFail = checkAtomicResourceAdmission({
    ...baseAdmission,
    drum: { ...baseAdmission.drum, ropeReleaseOpen: false },
    node: { ...baseAdmission.node, pressureLevel: 4 },
  });
  assert.equal(multiFail.admitted, false);
  assert.ok(multiFail.failedChecks.includes("drum"));
  assert.ok(multiFail.failedChecks.includes("node"));

  // Acyclic parentWorkItemId DAG cycle detection
  const items = [
    { workItemId: "A" },
    { workItemId: "B", parentWorkItemId: "A" },
    { workItemId: "C", parentWorkItemId: "B" },
  ];
  assert.equal(detectWorkItemCycle(items, "D", "C").hasCycle, false);
  assert.equal(detectWorkItemCycle(items, "A", "A").hasCycle, true);
  assert.equal(detectWorkItemCycle(items, "A", "C").hasCycle, true);
});

test("3-axis MIMO PID controller with anti-windup clamping and 4-state hysteresis transitions", () => {
  assert.deepEqual(PID_SETPOINTS, {
    tokenEfficiencyPct: 75,
    taskCycleTimeSec: 300,
    qualityYieldPct: 90,
  });

  let state = createInitialMimoPidState();
  // 1. Nominal -> clear / nominal
  const step1 = stepMimoPidController(state, {
    tokenEfficiencyPct: 80,
    taskCycleTimeSec: 250,
    qualityYieldPct: 95,
  });
  assert.equal(step1.hysteresisState, "clear");
  assert.equal(step1.directive, "nominal");
  state = step1.nextState;

  // 2. Moderate token efficiency drop -> armed / advisory-tune
  const step2 = stepMimoPidController(state, {
    tokenEfficiencyPct: 50,
    taskCycleTimeSec: 300,
    qualityYieldPct: 92,
  });
  assert.equal(step2.hysteresisState, "armed");
  assert.equal(step2.directive, "advisory-tune");
  state = step2.nextState;

  // 3. Sustained token efficiency drop -> active / compact-context
  const step3 = stepMimoPidController(state, {
    tokenEfficiencyPct: 45,
    taskCycleTimeSec: 300,
    qualityYieldPct: 92,
  });
  assert.equal(step3.hysteresisState, "active");
  assert.equal(step3.directive, "compact-context");
  state = step3.nextState;

  // 4. Severe cycle time congestion -> active / throttle-wip
  const step4 = stepMimoPidController(state, {
    tokenEfficiencyPct: 75,
    taskCycleTimeSec: 750,
    qualityYieldPct: 92,
  });
  assert.equal(step4.hysteresisState, "active");
  assert.equal(step4.directive, "throttle-wip");
  state = step4.nextState;

  // 5. Quality collapse -> jidoka-stop
  const step5 = stepMimoPidController(state, {
    tokenEfficiencyPct: 75,
    taskCycleTimeSec: 300,
    qualityYieldPct: 50,
  });
  assert.equal(step5.hysteresisState, "active");
  assert.equal(step5.directive, "jidoka-stop");
  state = step5.nextState;

  // Anti-windup clamping holds integrals within finite bounds under extreme sustained error
  let windupState = state;
  for (let i = 0; i < 200; i += 1) {
    windupState = stepMimoPidController(windupState, {
      tokenEfficiencyPct: 0,
      taskCycleTimeSec: 3_000,
      qualityYieldPct: 0,
      dtSec: 600,
    }).nextState;
  }
  assert.ok(windupState.tokenEfficiency.integral <= 50);
  assert.ok(windupState.taskCycleTime.integral <= 60);
  assert.ok(windupState.qualityYield.integral <= 40);

  // 6. Recovery transitions active -> cooldown -> clear
  const cool1 = stepMimoPidController(state, {
    tokenEfficiencyPct: 85,
    taskCycleTimeSec: 200,
    qualityYieldPct: 98,
  });
  assert.equal(cool1.hysteresisState, "cooldown");
  const cool2 = stepMimoPidController(cool1.nextState, {
    tokenEfficiencyPct: 85,
    taskCycleTimeSec: 200,
    qualityYieldPct: 98,
  });
  assert.equal(cool2.hysteresisState, "cooldown");
  const cleared = stepMimoPidController(cool2.nextState, {
    tokenEfficiencyPct: 85,
    taskCycleTimeSec: 200,
    qualityYieldPct: 98,
  });
  assert.equal(cleared.hysteresisState, "clear");
  assert.equal(cleared.directive, "nominal");
});

test("BinaryMinHeap, Dijkstra non-negativity, Yen k=2 runner-up, and fail-closed constraint pruning", () => {
  const heap = new BinaryMinHeap<string>();
  heap.push(10, "c");
  heap.push(2, "a");
  heap.push(5, "b");
  assert.equal(heap.size, 3);
  assert.equal(heap.pop()?.value, "a");
  assert.equal(heap.pop()?.value, "b");
  assert.equal(heap.pop()?.value, "c");
  assert.equal(heap.isEmpty(), true);

  // Negative edge weight fails closed
  assert.throws(() => runDijkstra([{ from: "s", to: "t", weight: -1 }], "s", "t"), RangeError);
  assert.equal(MIN_EDGE_WEIGHT, 0.01);

  // Generic Dijkstra + Yen k=2 runner-up
  const graph = [
    { from: "S", to: "A", weight: 1 },
    { from: "A", to: "T", weight: 2 },
    { from: "S", to: "B", weight: 2 },
    { from: "B", to: "T", weight: 3 },
    { from: "S", to: "C", weight: Number.POSITIVE_INFINITY },
    { from: "C", to: "T", weight: 1 },
  ];
  const best = runDijkstra(graph, "S", "T");
  assert.equal(best.reachable, true);
  assert.deepEqual(best.nodes, ["S", "A", "T"]);
  assert.equal(best.totalWeight, 3);

  const runnerUp = computeRunnerUpPath(graph, "S", "T", best);
  assert.ok(runnerUp);
  assert.deepEqual(runnerUp.nodes, ["S", "B", "T"]);
  assert.equal(runnerUp.totalWeight, 5);

  // Dynamic edge weight non-negativity even with huge reliability bonus
  const wTiny = computeDynamicRouteWeight({
    workItem: {
      workItemId: "wi-tiny",
      doneMeans: "done",
      scopeScore: 1,
      estimatedTouchMs: 0,
      estimatedWaitMs: 0,
      estimatedTokens: 0,
      bufferColor: "green",
      reworkProbability: 0,
      errorProbability: 0,
    },
    worker: {
      workerId: "w1",
      scopeCeilingScore: 50,
      maxTouchMs: 100_000,
      maxTokensPerRun: 50_000,
      maxTurns: 10,
      wipLimit: 2,
      activeWip: 0,
      stopped: false,
    },
    node: { nodeId: "n1", trusted: true, activeRuns: 0, maxRuns: 4, pressureLevel: 0 },
    rail: {
      railId: "r1",
      nodeId: "n1",
      isOptIn: true,
      agentCapable: true,
      concurrencyLimit: 4,
      inFlightCount: 0,
      ewmaQueueWaitMs: 0,
      ewmaTtftMs: 0,
      ewmaTokPerSec: 100,
      recentErrorRate: 0,
      costPer1kTokensUsd: 0,
      successCount: 10_000,
      failurePenalty: 0,
    },
  });
  assert.ok(wTiny.totalDelayMs >= MIN_EDGE_WEIGHT);

  // Full work-control routing with pruning + Yen k=2 runner-up + Red expedite override
  const now = "2026-12-10T12:00:00.000Z";
  const workers = [
    {
      workerId: "w-stopped",
      scopeCeilingScore: 50,
      maxTouchMs: 300_000,
      maxTokensPerRun: 100_000,
      maxTurns: 20,
      wipLimit: 2,
      activeWip: 0,
      stopped: true,
    },
    {
      workerId: "w-small",
      scopeCeilingScore: 10,
      maxTouchMs: 300_000,
      maxTokensPerRun: 100_000,
      maxTurns: 20,
      wipLimit: 2,
      activeWip: 0,
      stopped: false,
    },
    {
      workerId: "w-good",
      scopeCeilingScore: 50,
      maxTouchMs: 300_000,
      maxTokensPerRun: 100_000,
      maxTurns: 20,
      wipLimit: 2,
      activeWip: 0,
      allowedRailsJson: JSON.stringify(["r-fast", "r-backup", "r-breaker", "r-untrusted"]),
      stopped: false,
    },
  ];
  const nodes = [
    { nodeId: "n-hot", trusted: true, activeRuns: 0, maxRuns: 4, pressureLevel: 4 },
    { nodeId: "n-untrusted", trusted: false, activeRuns: 0, maxRuns: 4, pressureLevel: 0 },
    { nodeId: "n-a", trusted: true, activeRuns: 0, maxRuns: 4, pressureLevel: 0 },
    { nodeId: "n-b", trusted: true, activeRuns: 1, maxRuns: 4, pressureLevel: 1 },
  ];
  const rails = [
    {
      railId: "r-fast",
      nodeId: "n-a",
      isOptIn: true,
      agentCapable: true,
      concurrencyLimit: 4,
      inFlightCount: 0,
      ewmaQueueWaitMs: 200,
      ewmaTtftMs: 250,
      ewmaTokPerSec: 90,
      recentErrorRate: 0.01,
      costPer1kTokensUsd: 0,
      successCount: 30,
      failurePenalty: 0,
    },
    {
      railId: "r-backup",
      nodeId: "n-b",
      isOptIn: true,
      agentCapable: true,
      concurrencyLimit: 4,
      inFlightCount: 0,
      ewmaQueueWaitMs: 900,
      ewmaTtftMs: 600,
      ewmaTokPerSec: 60,
      recentErrorRate: 0.05,
      costPer1kTokensUsd: 0.002,
      successCount: 5,
      failurePenalty: 0.3,
    },
    {
      railId: "r-breaker",
      nodeId: "n-a",
      isOptIn: true,
      agentCapable: true,
      breakerOpenUntil: "2026-12-10T12:30:00.000Z",
      concurrencyLimit: 4,
      inFlightCount: 0,
      ewmaQueueWaitMs: 10,
      ewmaTtftMs: 10,
      ewmaTokPerSec: 200,
      recentErrorRate: 0,
      costPer1kTokensUsd: 0,
      successCount: 100,
      failurePenalty: 0,
    },
    {
      railId: "r-unauth",
      nodeId: "n-a",
      isOptIn: true,
      agentCapable: true,
      concurrencyLimit: 4,
      inFlightCount: 0,
      ewmaQueueWaitMs: 10,
      ewmaTtftMs: 10,
      ewmaTokPerSec: 200,
      recentErrorRate: 0,
      costPer1kTokensUsd: 0,
      successCount: 100,
      failurePenalty: 0,
    },
    {
      railId: "r-untrusted",
      nodeId: "n-untrusted",
      isOptIn: true,
      agentCapable: true,
      concurrencyLimit: 4,
      inFlightCount: 0,
      ewmaQueueWaitMs: 10,
      ewmaTtftMs: 10,
      ewmaTokPerSec: 200,
      recentErrorRate: 0,
      costPer1kTokensUsd: 0,
      successCount: 100,
      failurePenalty: 0,
    },
  ];

  const route = computeShortestWorkRoute({
    workItem: {
      workItemId: "wi-route-1",
      doneMeans: "Pass tests",
      scopeScore: 25,
      estimatedTouchMs: 60_000,
      estimatedWaitMs: 10_000,
      estimatedTokens: 20_000,
      bufferColor: "green",
    },
    stage: "implement",
    workers,
    nodes,
    rails,
    drum: {
      drumId: "d-1",
      zone: "green",
      andonLevel: "green-ok",
      ropeReleaseOpen: true,
      wipCap: 4,
      currentWip: 1,
    },
    nowIso: now,
    requireWriteAllowed: true,
  });

  assert.equal(route.feasible, true);
  assert.equal(route.selected?.workerId, "w-good");
  assert.equal(route.selected?.nodeId, "n-a");
  assert.equal(route.selected?.railId, "r-fast");
  assert.equal(route.runnerUp?.nodeId, "n-b");
  assert.equal(route.runnerUp?.railId, "r-backup");
  assert.ok(route.selected!.expectedTotalDelayMs < route.runnerUp!.expectedTotalDelayMs);
  assert.ok(route.prunedReasons.includes("worker:w-stopped:stopped"));
  assert.ok(route.prunedReasons.includes("worker:w-small:WORKER_SCOPE_TOO_LARGE"));
  assert.ok(route.prunedReasons.includes("node:n-hot:pressure-4"));
  assert.ok(route.prunedReasons.includes("node:n-untrusted:untrusted-write"));
  assert.ok(route.prunedReasons.includes("rail:r-breaker:breaker-open"));
  assert.ok(route.prunedReasons.includes("edge:w-good->r-unauth:unauthorized-rail"));

  // Closed rope blocks green work items, but allows Red expedite override
  const closedRopeGreen = computeShortestWorkRoute({
    workItem: {
      workItemId: "wi-green",
      doneMeans: "Pass",
      scopeScore: 20,
      estimatedTouchMs: 30_000,
      estimatedWaitMs: 5_000,
      estimatedTokens: 10_000,
      bufferColor: "green",
    },
    stage: "implement",
    workers,
    nodes,
    rails,
    drum: {
      drumId: "d-1",
      zone: "yellow",
      andonLevel: "yellow-warn",
      ropeReleaseOpen: false,
      wipCap: 4,
      currentWip: 2,
    },
    nowIso: now,
    requireWriteAllowed: true,
    expediteRed: true,
  });
  assert.equal(closedRopeGreen.feasible, false);
  assert.ok(closedRopeGreen.prunedReasons.includes("drum:d-1:rope-closed"));

  const closedRopeRedExpedite = computeShortestWorkRoute({
    workItem: {
      workItemId: "wi-red",
      doneMeans: "Urgent fix",
      scopeScore: 20,
      estimatedTouchMs: 30_000,
      estimatedWaitMs: 5_000,
      estimatedTokens: 10_000,
      bufferColor: "red",
    },
    stage: "implement",
    workers,
    nodes,
    rails,
    drum: {
      drumId: "d-1",
      zone: "red",
      andonLevel: "yellow-warn",
      ropeReleaseOpen: false,
      wipCap: 4,
      currentWip: 2,
    },
    nowIso: now,
    requireWriteAllowed: true,
    expediteRed: true,
  });
  assert.equal(closedRopeRedExpedite.feasible, true);
  assert.equal(closedRopeRedExpedite.selected?.railId, "r-fast");
});
