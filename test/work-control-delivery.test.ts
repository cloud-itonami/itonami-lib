import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import {
  DEFAULT_WORKTREE_CAP,
  DEPLOY_EXECUTOR_KIND,
  DeliveryStageRun,
  DeployExecutionReceipt,
  DeployPipelineTarget,
  OrgOsdkAdoptionRecord,
  PrGovernancePolicyRun,
  WorkControlledEntity,
  WorkItem,
  WorktreeControlRecord,
  computeNextEngineeringPlan,
  computeOrgOsdkDijkstraPlan,
  computeOrgOsdkMigrationPlan,
  createWorkControlClient,
  evaluatePrAutonomy,
  evaluatePrAutonomyPolicy,
  evaluateWorktreeGc,
  executeDeployStage,
  executeWorkControlAction,
  isForbiddenShellScriptPath,
  isOwnedOrg,
  planNextEngineeringStep,
  planNextEngineeringStepFromHost,
  recordControlledWorktreeAction,
  recordDeliveryStage,
  recordDeliveryStageRun,
  recordWorktreeAction,
  registerDeployTarget,
  registerOsdkDeployTarget,
  runAutonomousPrPolicy,
  runOrderedDeployStage,
  upsertOrgOsdkAdoption,
  upsertOrgOsdkAdoptionRecord,
  type ComputeNextEngineeringPlanQueryResult,
  type OrgOsdkDijkstraPlanResult,
  type WorkControlActionContext,
  type WorktreeGcEvaluationResult,
} from "@itonami/series-app/work-control";

const NOW = "2026-12-11T02:00:00.000Z";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function makeCtx(
  clientBundle: Awaited<ReturnType<typeof createWorkControlClient>>,
  actor: WorkControlActionContext["actor"] = { kind: "agent", id: "itonami-agent" },
): WorkControlActionContext {
  return {
    ...clientBundle,
    actor,
    approve: () => ({ approved: true, approver: "autonomous-policy" }),
    nowIso: () => NOW,
  };
}

function criteriaText(validation: {
  submissionCriteria?: Array<{ configuredFailureMessage?: string }>;
}): string {
  return (validation.submissionCriteria ?? [])
    .map((c) => String(c.configuredFailureMessage ?? ""))
    .join(" | ");
}

test("VALIDATE_ONLY -> VALIDATE_AND_EXECUTE for all 6 new OSDK actions, links, and WorkControlledEntity interface", async () => {
  const bundle = await createWorkControlClient();
  const { host, client, actionPath } = bundle;
  const ctx = makeCtx(bundle);

  // Verify generated SDK object & action exports
  assert.equal(DeliveryStageRun.apiName, "DeliveryStageRun");
  assert.equal(DeployPipelineTarget.apiName, "DeployPipelineTarget");
  assert.equal(DeployExecutionReceipt.apiName, "DeployExecutionReceipt");
  assert.equal(WorktreeControlRecord.apiName, "WorktreeControlRecord");
  assert.equal(PrGovernancePolicyRun.apiName, "PrGovernancePolicyRun");
  assert.equal(OrgOsdkAdoptionRecord.apiName, "OrgOsdkAdoptionRecord");
  assert.equal(recordDeliveryStageRun.apiName, "recordDeliveryStageRun");
  assert.equal(registerDeployTarget.apiName, "registerDeployTarget");
  assert.equal(executeDeployStage.apiName, "executeDeployStage");
  assert.equal(recordWorktreeAction.apiName, "recordWorktreeAction");
  assert.equal(evaluatePrAutonomy.apiName, "evaluatePrAutonomy");
  assert.equal(upsertOrgOsdkAdoption.apiName, "upsertOrgOsdkAdoption");

  // Seed parent WorkItem so links resolve
  await executeWorkControlAction(ctx, "estimate-and-gate-work-item", {
    objectToCreateOrModifyParameter: "wi-delivery-1",
    title: "Zero-.sh OSDK deploy & worktree rollout",
    doneMeans: "All deploy stages verified with live readback and zero .sh scripts.",
    taskClass: "feature",
    repoId: "cloud-itonami/itonami-lib",
    worktreeId: "wt-clean-1",
    stage: "implement",
    priority: 1,
    scopeScore: 20,
    estimatedTouchMs: 60_000,
    estimatedWaitMs: 10_000,
    estimatedTokens: 20_000,
    ceilingExceeded: false,
    bufferColor: "green",
    reworkCount: 0,
    updatedAt: NOW,
  });

  // 1. record-delivery-stage-run: dryRun leaves store empty, execute creates row + audit
  const stageDryRun = await recordDeliveryStage(
    ctx,
    {
      deliveryStageRunId: "dsr-1",
      workItemId: "wi-delivery-1",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      branchName: "feat/osdk-delivery",
      stage: "deploy",
      previousStage: "ci",
      status: "passed",
      entrypointPath: "scripts/deploy-worker.mts",
      startedAt: "2026-12-11T02:00:00.000Z",
      finishedAt: "2026-12-11T02:00:12.000Z",
      waitMs: 2_000,
      touchMs: 10_000,
      receiptSha256: SHA_A,
    },
    { dryRun: true },
  );
  assert.equal(stageDryRun.ok, true);
  assert.equal(stageDryRun.status, "dry-run");
  assert.equal(host.readRow("DeliveryStageRun", "dsr-1"), undefined);

  const stageExec = await recordDeliveryStage(ctx, {
    deliveryStageRunId: "dsr-1",
    workItemId: "wi-delivery-1",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    branchName: "feat/osdk-delivery",
    stage: "deploy",
    previousStage: "ci",
    status: "passed",
    entrypointPath: "scripts/deploy-worker.mts",
    startedAt: "2026-12-11T02:00:00.000Z",
    finishedAt: "2026-12-11T02:00:12.000Z",
    waitMs: 2_000,
    touchMs: 10_000,
    receiptSha256: SHA_A,
  });
  assert.equal(stageExec.status, "applied");
  assert.equal(host.readRow("DeliveryStageRun", "dsr-1")?.stage, "deploy");

  // 2. register-deploy-target: dryRun -> execute across Cloudflare/Tauri/Android/Mac mini targets
  const targetDryRun = await registerOsdkDeployTarget(
    ctx,
    {
      targetId: "tgt-cf-worker",
      displayName: "Itonami Edge Worker",
      repoId: "cloud-itonami/itonami-lib",
      targetOrg: "cloud-itonami",
      targetKind: "cloudflare-workers",
      entrypointPath: "src/deploy/cf-worker.mts",
      requiredPrechecks: ["pnpm typecheck", "pnpm test"],
      rollbackRef: "refs/tags/v0.1.3",
      liveReadbackEndpoint: "https://edge.example.invalid/health",
    },
    { dryRun: true },
  );
  assert.equal(targetDryRun.status, "dry-run");
  assert.equal(host.readRow("DeployPipelineTarget", "tgt-cf-worker"), undefined);

  await registerOsdkDeployTarget(ctx, {
    targetId: "tgt-cf-worker",
    displayName: "Itonami Edge Worker",
    repoId: "cloud-itonami/itonami-lib",
    targetOrg: "cloud-itonami",
    targetKind: "cloudflare-workers",
    entrypointPath: "src/deploy/cf-worker.mts",
    requiredPrechecks: ["pnpm typecheck", "pnpm test"],
    rollbackRef: "refs/tags/v0.1.3",
    liveReadbackEndpoint: "https://edge.example.invalid/health",
  });
  await registerOsdkDeployTarget(ctx, {
    targetId: "tgt-tauri-app",
    displayName: "Syachi macOS Tauri App",
    repoId: "cloud-itonami/app-itonami-syachi",
    targetOrg: "cloud-itonami",
    targetKind: "macos-tauri-app",
    entrypointPath: "src/deploy/tauri-app.mts",
    requiredPrechecks: ["cargo test"],
    rollbackRef: "refs/tags/syachi-0.1.0",
  });
  await registerOsdkDeployTarget(ctx, {
    targetId: "tgt-android-fdroid",
    displayName: "Awai Android APK / F-Droid",
    repoId: "network-awai/awai-mobile",
    targetOrg: "network-awai",
    targetKind: "android-apk-fdroid",
    entrypointPath: "src/deploy/android-fdroid.mts",
    requiredPrechecks: ["verify-apk"],
    rollbackRef: "refs/tags/awai-apk-1",
  });
  await registerOsdkDeployTarget(ctx, {
    targetId: "tgt-mac-mini-node",
    displayName: "Mac mini Inference Node",
    repoId: "kotoba-lang/murakumo-pool",
    targetOrg: "kotoba-lang",
    targetKind: "mac-mini-lan-node",
    entrypointPath: "src/deploy/mac-mini-node.mts",
    requiredPrechecks: ["health-probe"],
    rollbackRef: "refs/tags/pool-1",
  });
  assert.equal(host.readAllRows("DeployPipelineTarget").length, 4);

  // 3. execute-deploy-stage: full ordered pipeline precheck -> build -> verify -> deploy -> live-readback -> completed
  const deployStages: Array<{
    id: string;
    stage: "precheck" | "build" | "verify" | "deploy" | "live-readback" | "completed";
    previousStage?: string;
    liveReadbackStatus: "pending" | "healthy";
    artifactSha256?: string;
  }> = [
    { id: "rec-1", stage: "precheck", liveReadbackStatus: "pending" },
    { id: "rec-2", stage: "build", previousStage: "precheck", liveReadbackStatus: "pending", artifactSha256: SHA_A },
    { id: "rec-3", stage: "verify", previousStage: "build", liveReadbackStatus: "pending", artifactSha256: SHA_A },
    { id: "rec-4", stage: "deploy", previousStage: "verify", liveReadbackStatus: "pending", artifactSha256: SHA_A },
    { id: "rec-5", stage: "live-readback", previousStage: "deploy", liveReadbackStatus: "healthy", artifactSha256: SHA_A },
    { id: "rec-6", stage: "completed", previousStage: "live-readback", liveReadbackStatus: "healthy", artifactSha256: SHA_A },
  ];

  // Dry-run first stage leaves zero receipts
  const precheckDry = await runOrderedDeployStage(
    ctx,
    {
      receiptId: "rec-1",
      targetId: "tgt-cf-worker",
      deploymentId: "dep-1",
      workItemId: "wi-delivery-1",
      stage: "precheck",
      entrypointPath: "src/deploy/cf-worker.mts",
      precheckPassed: true,
      status: "passed",
      touchMs: 1_500,
      waitMs: 200,
      liveReadbackStatus: "pending",
      startedAt: "2026-12-11T02:01:00.000Z",
      finishedAt: "2026-12-11T02:01:02.000Z",
    },
    { dryRun: true },
  );
  assert.equal(precheckDry.status, "dry-run");
  assert.equal(host.readAllRows("DeployExecutionReceipt").length, 0);

  for (let i = 0; i < deployStages.length; i += 1) {
    const s = deployStages[i];
    const res = await runOrderedDeployStage(ctx, {
      receiptId: s.id,
      targetId: "tgt-cf-worker",
      deploymentId: "dep-1",
      workItemId: "wi-delivery-1",
      stage: s.stage,
      previousStage: s.previousStage,
      entrypointPath: "src/deploy/cf-worker.mts",
      precheckPassed: true,
      status: "passed",
      touchMs: 2_000,
      waitMs: 500,
      artifactSha256: s.artifactSha256,
      liveReadbackStatus: s.liveReadbackStatus,
      startedAt: `2026-12-11T02:0${i + 1}:00.000Z`,
      finishedAt: `2026-12-11T02:0${i + 1}:05.000Z`,
    });
    assert.equal(res.status, "applied");
  }
  assert.equal(host.readAllRows("DeployExecutionReceipt").length, 6);

  // Verify rollback path on a second deployment
  await runOrderedDeployStage(ctx, {
    receiptId: "rec-rb-1",
    targetId: "tgt-cf-worker",
    deploymentId: "dep-2",
    workItemId: "wi-delivery-1",
    stage: "precheck",
    entrypointPath: "src/deploy/cf-worker.mts",
    precheckPassed: true,
    status: "passed",
    touchMs: 1_000,
    waitMs: 100,
    liveReadbackStatus: "pending",
    startedAt: "2026-12-11T02:10:00.000Z",
    finishedAt: "2026-12-11T02:10:01.000Z",
  });
  await runOrderedDeployStage(ctx, {
    receiptId: "rec-rb-2",
    targetId: "tgt-cf-worker",
    deploymentId: "dep-2",
    workItemId: "wi-delivery-1",
    stage: "rolled-back",
    previousStage: "precheck",
    entrypointPath: "src/deploy/cf-worker.mts",
    precheckPassed: true,
    status: "rolled-back",
    touchMs: 1_200,
    waitMs: 100,
    liveReadbackStatus: "rolled-back",
    rollbackRef: "refs/tags/v0.1.3",
    startedAt: "2026-12-11T02:10:02.000Z",
    finishedAt: "2026-12-11T02:10:04.000Z",
  });

  // 4. upsert-org-osdk-adoption: dryRun -> execute
  const adoptDry = await upsertOrgOsdkAdoptionRecord(
    ctx,
    {
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      hasOntologyMts: true,
      hasOsdkClient: true,
      shellScriptCount: 0,
      osdkDeployReady: true,
      openPrCount: 1,
      localWorktreeCount: 2,
    },
    { dryRun: true },
  );
  assert.equal(adoptDry.status, "dry-run");
  assert.equal(host.readRow("OrgOsdkAdoptionRecord", "cloud-itonami/itonami-lib"), undefined);

  await upsertOrgOsdkAdoptionRecord(ctx, {
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    hasOntologyMts: true,
    hasOsdkClient: true,
    shellScriptCount: 0,
    osdkDeployReady: true,
    openPrCount: 1,
    localWorktreeCount: 2,
  });

  // 5. record-worktree-action: dryRun -> execute -> clean reclaim
  const wtDry = await recordControlledWorktreeAction(
    ctx,
    {
      worktreeId: "wt-clean-1",
      hostId: "21mbp",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      worktreePath: "/worktrees/itonami-lib-pr17",
      branchName: "feat/pr-17",
      state: "clean",
      gcEligibility: "eligible-merged",
      diskKiB: 120_000,
      linkedPrId: "cloud-itonami/itonami-lib#17",
      linkedPrState: "merged",
      worktreeCap: DEFAULT_WORKTREE_CAP,
      lastAction: "register",
      hasUncommittedChanges: false,
      hasActiveSession: false,
    },
    { dryRun: true },
  );
  assert.equal(wtDry.status, "dry-run");
  assert.equal(host.readRow("WorktreeControlRecord", "wt-clean-1"), undefined);

  await recordControlledWorktreeAction(ctx, {
    worktreeId: "wt-clean-1",
    hostId: "21mbp",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    worktreePath: "/worktrees/itonami-lib-pr17",
    branchName: "feat/pr-17",
    state: "clean",
    gcEligibility: "eligible-merged",
    diskKiB: 120_000,
    linkedPrId: "cloud-itonami/itonami-lib#17",
    linkedPrState: "merged",
    worktreeCap: DEFAULT_WORKTREE_CAP,
    lastAction: "register",
    hasUncommittedChanges: false,
    hasActiveSession: false,
  });

  // Verify evaluateWorktreeGc query sees clean candidate before reclaim
  const gcBefore = (await client(evaluateWorktreeGc).executeFunction({
    hostId: "21mbp",
  })) as WorktreeGcEvaluationResult;
  assert.equal(gcBefore.totalWorktrees, 1);
  assert.equal(gcBefore.cleanReclaimableCount, 1);
  assert.deepEqual(gcBefore.recommendedReclaimIds, ["wt-clean-1"]);

  // Clean worktree CAN be reclaimed
  await recordControlledWorktreeAction(ctx, {
    worktreeId: "wt-clean-1",
    hostId: "21mbp",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    worktreePath: "/worktrees/itonami-lib-pr17",
    branchName: "feat/pr-17",
    state: "reclaimed",
    gcEligibility: "reclaimed",
    diskKiB: 0,
    linkedPrId: "cloud-itonami/itonami-lib#17",
    linkedPrState: "merged",
    worktreeCap: DEFAULT_WORKTREE_CAP,
    lastAction: "reclaim",
    hasUncommittedChanges: false,
    hasActiveSession: false,
  });
  const gcAfter = (await client(evaluateWorktreeGc).executeFunction({
    hostId: "21mbp",
  })) as WorktreeGcEvaluationResult;
  assert.equal(gcAfter.totalWorktrees, 0);

  // 6. evaluate-pr-autonomy: dryRun -> execute
  const prDry = await runAutonomousPrPolicy(
    ctx,
    {
      policyRunId: "pol-1",
      prId: "cloud-itonami/itonami-lib#18",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      prNumber: 18,
      isDraft: false,
      ciStatus: "passing",
      mergeable: true,
      hasMergeConflicts: false,
      reviewState: "approved",
    },
    { dryRun: true },
  );
  assert.equal(prDry.evaluation.disposition, "auto-merge");
  assert.equal(prDry.evaluation.matchedRule, "P10");
  assert.equal(prDry.evaluation.requiresHumanDecision, false);
  assert.equal(prDry.outcome.status, "dry-run");
  assert.equal(host.readRow("PrGovernancePolicyRun", "pol-1"), undefined);

  const prExec = await runAutonomousPrPolicy(ctx, {
    policyRunId: "pol-1",
    prId: "cloud-itonami/itonami-lib#18",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    prNumber: 18,
    isDraft: false,
    ciStatus: "passing",
    mergeable: true,
    hasMergeConflicts: false,
    reviewState: "approved",
  });
  assert.equal(prExec.outcome.status, "applied");
  assert.equal(host.readRow("PrGovernancePolicyRun", "pol-1")?.disposition, "auto-merge");

  // Verify OSDK typed links and WorkControlledEntity interface narrowing
  const wi = await client(WorkItem).fetchOne("wi-delivery-1");
  const linkedStageRuns = await wi.$link.deliveryStageRuns.fetchPage();
  assert.equal(linkedStageRuns.data.length, 1);
  assert.equal(linkedStageRuns.data[0].deliveryStageRunId, "dsr-1");

  const linkedDeployReceipts = await wi.$link.deployReceipts.fetchPage();
  assert.equal(linkedDeployReceipts.data.length, 8);

  const targetObj = await client(DeployPipelineTarget).fetchOne("tgt-cf-worker");
  const targetReceipts = await targetObj.$link.receipts.fetchPage();
  assert.equal(targetReceipts.data.length, 8);

  const adoptObj = await client(OrgOsdkAdoptionRecord).fetchOne("cloud-itonami/itonami-lib");
  const repoWorktrees = await adoptObj.$link.worktrees.fetchPage();
  assert.equal(repoWorktrees.data.length, 1);

  const controlledEntities = await client(WorkControlledEntity).fetchPage();
  const types = new Set(controlledEntities.data.map((e) => e.$objectType));
  assert.ok(types.has("WorkItem"));
  assert.ok(types.has("DeliveryStageRun"));
  assert.ok(types.has("DeployExecutionReceipt"));

  // Every dryRun + execute produced append-only audit receipts
  assert.ok(actionPath.readAudit().length >= 16);
});

test("fail-closed VALIDATE_ONLY guards: .sh deploy scripts, failed/out-of-order deploy stages, dirty/active worktree reclaim, worktree cap, external-org PR mutation, and requiresHumanDecision=true", async () => {
  const bundle = await createWorkControlClient();
  const { host, client, actionPath } = bundle;
  const ctx = makeCtx(bundle);

  assert.equal(isOwnedOrg("cloud-itonami"), true);
  assert.equal(isOwnedOrg("network-awai"), true);
  assert.equal(isOwnedOrg("kotoba-lang"), true);
  assert.equal(isOwnedOrg("com-junkawasaki"), true);
  assert.equal(isOwnedOrg("mithril-lang"), false);
  assert.equal(isForbiddenShellScriptPath("scripts/deploy.sh"), true);
  assert.equal(isForbiddenShellScriptPath("scripts/deploy.mjs"), true);
  assert.equal(isForbiddenShellScriptPath("/bin/bash deploy"), true);
  assert.equal(isForbiddenShellScriptPath("scripts/deploy.mts"), false);

  // 1. Reject .sh deploy script in register-deploy-target (both direct VALIDATE_ONLY and AWAI-4380 actionPath)
  const shTargetArgs = {
    objectToCreateOrModifyParameter: "tgt-bad-sh",
    displayName: "Bad Shell Deploy",
    repoId: "cloud-itonami/itonami-lib",
    targetOrg: "cloud-itonami",
    targetKind: "cloudflare-workers",
    executorKind: DEPLOY_EXECUTOR_KIND,
    entrypointPath: "scripts/deploy.sh",
    requiredPrechecksJson: JSON.stringify(["pnpm test"]),
    rollbackRef: "v0.1.0",
    authorityTier: "L2-auto",
    enabled: true,
    updatedAt: NOW,
  };
  const shTargetVal = await client(registerDeployTarget).applyAction(shTargetArgs as never, { $validateOnly: true });
  assert.equal(shTargetVal.result, "INVALID");
  assert.match(criteriaText(shTargetVal), /SHELL_SCRIPT_FORBIDDEN/i);
  const shTargetOutcome = await actionPath.execute(
    { actor: { kind: "agent", id: "itonami-agent" }, op: "register-deploy-target", args: shTargetArgs },
    { approve: () => true },
  );
  assert.equal(shTargetOutcome.ok, false);
  assert.equal(shTargetOutcome.status, "rejected");
  assert.equal(host.readRow("DeployPipelineTarget", "tgt-bad-sh"), undefined);

  // 2. Reject non-osdk-typescript executorKind in register-deploy-target
  const nonOsdkVal = await client(registerDeployTarget).applyAction(
    {
      ...shTargetArgs,
      objectToCreateOrModifyParameter: "tgt-bad-exec",
      executorKind: "shell",
      entrypointPath: "scripts/deploy.mts",
    } as never,
    { $validateOnly: true },
  );
  assert.equal(nonOsdkVal.result, "INVALID");
  assert.match(criteriaText(nonOsdkVal), /SHELL_EXECUTOR_FORBIDDEN/i);

  // 3. Reject external org (mithril-lang) deploy target
  const extTargetVal = await client(registerDeployTarget).applyAction(
    {
      ...shTargetArgs,
      objectToCreateOrModifyParameter: "tgt-ext",
      repoId: "mithril-lang/core",
      targetOrg: "mithril-lang",
      entrypointPath: "scripts/deploy.mts",
    } as never,
    { $validateOnly: true },
  );
  assert.equal(extTargetVal.result, "INVALID");
  assert.match(criteriaText(extTargetVal), /SCOPE_EXCLUSION_EXTERNAL_ORG/i);
  assert.equal(host.readRow("DeployPipelineTarget", "tgt-ext"), undefined);

  // Register a valid deploy target so we can test execute-deploy-stage fail-closed guards
  await registerOsdkDeployTarget(ctx, {
    targetId: "tgt-valid",
    displayName: "Valid OSDK Target",
    repoId: "cloud-itonami/itonami-lib",
    targetOrg: "cloud-itonami",
    targetKind: "cloudflare-pages",
    entrypointPath: "scripts/deploy-pages.mts",
    requiredPrechecks: ["pnpm test"],
    rollbackRef: "refs/tags/v0.1.3",
  });

  // 4. Reject .sh entrypoint in execute-deploy-stage
  const shStageVal = await client(executeDeployStage).applyAction(
    {
      receiptId: "rec-bad-sh",
      targetId: "tgt-valid",
      deploymentId: "dep-sh",
      workItemId: "wi-1",
      stage: "precheck",
      executorKind: DEPLOY_EXECUTOR_KIND,
      entrypointPath: "scripts/run-precheck.sh",
      precheckPassed: true,
      status: "passed",
      touchMs: 500,
      waitMs: 0,
      liveReadbackStatus: "pending",
      startedAt: NOW,
      finishedAt: NOW,
      actorId: "itonami-agent",
      actorKind: "agent",
    } as never,
    { $validateOnly: true },
  );
  assert.equal(shStageVal.result, "INVALID");
  assert.match(criteriaText(shStageVal), /SHELL_SCRIPT_FORBIDDEN/i);

  // 5. Reject out-of-order deploy stage (jumping to deploy without precheck/build/verify)
  const outOfOrderVal = await client(executeDeployStage).applyAction(
    {
      receiptId: "rec-skip",
      targetId: "tgt-valid",
      deploymentId: "dep-skip",
      workItemId: "wi-1",
      stage: "deploy",
      previousStage: "verify",
      executorKind: DEPLOY_EXECUTOR_KIND,
      entrypointPath: "scripts/deploy-pages.mts",
      precheckPassed: true,
      status: "passed",
      touchMs: 500,
      waitMs: 0,
      artifactSha256: SHA_B,
      liveReadbackStatus: "pending",
      startedAt: NOW,
      finishedAt: NOW,
      actorId: "itonami-agent",
      actorKind: "agent",
    } as never,
    { $validateOnly: true },
  );
  assert.equal(outOfOrderVal.result, "INVALID");
  assert.match(criteriaText(outOfOrderVal), /DEPLOY_PREDECESSOR_NOT_PASSED/i);

  // 6. Reject advancing after a failed precheck
  await runOrderedDeployStage(ctx, {
    receiptId: "rec-fail-pre",
    targetId: "tgt-valid",
    deploymentId: "dep-fail-pre",
    workItemId: "wi-1",
    stage: "precheck",
    entrypointPath: "scripts/deploy-pages.mts",
    precheckPassed: false,
    status: "failed",
    touchMs: 500,
    waitMs: 0,
    liveReadbackStatus: "failed",
    startedAt: NOW,
    finishedAt: NOW,
  });
  const afterFailedPrecheckVal = await client(executeDeployStage).applyAction(
    {
      receiptId: "rec-fail-build",
      targetId: "tgt-valid",
      deploymentId: "dep-fail-pre",
      workItemId: "wi-1",
      stage: "build",
      previousStage: "precheck",
      executorKind: DEPLOY_EXECUTOR_KIND,
      entrypointPath: "scripts/deploy-pages.mts",
      precheckPassed: false,
      status: "passed",
      touchMs: 500,
      waitMs: 0,
      artifactSha256: SHA_B,
      liveReadbackStatus: "pending",
      startedAt: NOW,
      finishedAt: NOW,
      actorId: "itonami-agent",
      actorKind: "agent",
    } as never,
    { $validateOnly: true },
  );
  assert.equal(afterFailedPrecheckVal.result, "INVALID");
  assert.match(criteriaText(afterFailedPrecheckVal), /DEPLOY_PRECHECK_FAILED/i);

  // 7. Reject reclaiming dirty or active worktrees fail-closed, AND enforce worktree cap on allocate
  await recordControlledWorktreeAction(ctx, {
    worktreeId: "wt-dirty",
    hostId: "21mbp",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    worktreePath: "/worktrees/dirty-branch",
    branchName: "wip/dirty",
    state: "dirty",
    gcEligibility: "protected-dirty",
    diskKiB: 50_000,
    worktreeCap: 2,
    lastAction: "register",
    hasUncommittedChanges: true,
    hasActiveSession: false,
  });
  await recordControlledWorktreeAction(ctx, {
    worktreeId: "wt-active",
    hostId: "21mbp",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    worktreePath: "/worktrees/active-branch",
    branchName: "feat/active",
    state: "active",
    gcEligibility: "protected-active",
    diskKiB: 60_000,
    worktreeCap: 2,
    lastAction: "register",
    hasUncommittedChanges: false,
    hasActiveSession: true,
  });

  const reclaimDirtyArgs = {
    objectToCreateOrModifyParameter: "wt-dirty",
    hostId: "21mbp",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    worktreePath: "/worktrees/dirty-branch",
    branchName: "wip/dirty",
    state: "reclaimed",
    gcEligibility: "reclaimed",
    diskKiB: 0,
    worktreeCap: 2,
    lastAction: "reclaim",
    hasUncommittedChanges: false,
    hasActiveSession: false,
    updatedAt: NOW,
  };
  const reclaimDirtyVal = await client(recordWorktreeAction).applyAction(reclaimDirtyArgs as never, {
    $validateOnly: true,
  });
  assert.equal(reclaimDirtyVal.result, "INVALID");
  assert.match(criteriaText(reclaimDirtyVal), /WORKTREE_RECLAIM_FORBIDDEN/i);
  const reclaimDirty = await actionPath.execute(
    { actor: { kind: "agent", id: "itonami-agent" }, op: "record-worktree-action", args: reclaimDirtyArgs },
    { approve: () => true },
  );
  assert.equal(reclaimDirty.ok, false);
  assert.equal(host.readRow("WorktreeControlRecord", "wt-dirty")?.state, "dirty");

  const reclaimActiveArgs = {
    objectToCreateOrModifyParameter: "wt-active",
    hostId: "21mbp",
    repoId: "cloud-itonami/itonami-lib",
    org: "cloud-itonami",
    worktreePath: "/worktrees/active-branch",
    branchName: "feat/active",
    state: "reclaimed",
    gcEligibility: "reclaimed",
    diskKiB: 0,
    worktreeCap: 2,
    lastAction: "reclaim",
    hasUncommittedChanges: false,
    hasActiveSession: false,
    updatedAt: NOW,
  };
  const reclaimActiveVal = await client(recordWorktreeAction).applyAction(reclaimActiveArgs as never, {
    $validateOnly: true,
  });
  assert.equal(reclaimActiveVal.result, "INVALID");
  assert.match(criteriaText(reclaimActiveVal), /WORKTREE_RECLAIM_FORBIDDEN/i);
  const reclaimActive = await actionPath.execute(
    { actor: { kind: "agent", id: "itonami-agent" }, op: "record-worktree-action", args: reclaimActiveArgs },
    { approve: () => true },
  );
  assert.equal(reclaimActive.ok, false);
  assert.equal(host.readRow("WorktreeControlRecord", "wt-active")?.state, "active");

  // Allocate fails closed when host already has 2/2 active worktrees
  const allocateOverCapVal = await client(recordWorktreeAction).applyAction(
    {
      objectToCreateOrModifyParameter: "wt-third",
      hostId: "21mbp",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      worktreePath: "/worktrees/third",
      branchName: "feat/third",
      state: "active",
      gcEligibility: "protected-active",
      diskKiB: 20_000,
      worktreeCap: 2,
      lastAction: "allocate",
      hasUncommittedChanges: false,
      hasActiveSession: true,
      updatedAt: NOW,
    } as never,
    { $validateOnly: true },
  );
  assert.equal(allocateOverCapVal.result, "INVALID");
  assert.match(criteriaText(allocateOverCapVal), /WORKTREE_CAP_EXCEEDED/i);

  // 8. Reject external-org (mithril-lang) PR mutation fail-closed
  const externalPrMutationArgs = {
    policyRunId: "pol-ext-bad",
    prId: "mithril-lang/mithril#99",
    repoId: "mithril-lang/mithril",
    org: "mithril-lang",
    prNumber: 99,
    policyVersion: "autonomous-pr-policy-v1",
    matchedRule: "P0",
    disposition: "deny-external",
    requiresHumanDecision: false,
    scopeExcluded: true,
    mutationRequested: true,
    isDraft: false,
    ciStatus: "passing",
    mergeable: true,
    hasMergeConflicts: false,
    reviewState: "approved",
    hasSafetyViolation: false,
    isEditorialSensitive: false,
    waitingOnUpstream: false,
    rationale: "Attempted mutation on external org",
    evaluatedAt: NOW,
  };
  const externalPrMutationVal = await client(evaluatePrAutonomy).applyAction(externalPrMutationArgs as never, {
    $validateOnly: true,
  });
  assert.equal(externalPrMutationVal.result, "INVALID");
  assert.match(criteriaText(externalPrMutationVal), /SCOPE_EXCLUSION_EXTERNAL_ORG_MUTATION_DENIED/i);
  const externalPrMutation = await actionPath.execute(
    { actor: { kind: "agent", id: "itonami-agent" }, op: "evaluate-pr-autonomy", args: externalPrMutationArgs },
    { approve: () => true },
  );
  assert.equal(externalPrMutation.ok, false);
  assert.equal(host.readRow("PrGovernancePolicyRun", "pol-ext-bad"), undefined);

  // Also reject attempting auto-merge on mithril-lang even with mutationRequested=false
  const externalPrAutoMergeVal = await client(evaluatePrAutonomy).applyAction(
    {
      ...externalPrMutationArgs,
      policyRunId: "pol-ext-merge",
      prId: "mithril-lang/mithril#100",
      prNumber: 100,
      matchedRule: "P10",
      disposition: "auto-merge",
      scopeExcluded: false,
      mutationRequested: false,
      rationale: "Bad external auto-merge",
    } as never,
    { $validateOnly: true },
  );
  assert.equal(externalPrAutoMergeVal.result, "INVALID");
  assert.match(criteriaText(externalPrAutoMergeVal), /SCOPE_EXCLUSION_EXTERNAL_ORG_MUTATION_DENIED/i);

  // 9. Reject requiresHumanDecision: true fail-closed
  const humanDecisionVal = await client(evaluatePrAutonomy).applyAction(
    {
      policyRunId: "pol-human-bad",
      prId: "cloud-itonami/itonami-lib#19",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      prNumber: 19,
      policyVersion: "autonomous-pr-policy-v1",
      matchedRule: "P10",
      disposition: "auto-merge",
      requiresHumanDecision: true,
      scopeExcluded: false,
      mutationRequested: true,
      isDraft: false,
      ciStatus: "passing",
      mergeable: true,
      hasMergeConflicts: false,
      reviewState: "approved",
      hasSafetyViolation: false,
      isEditorialSensitive: false,
      waitingOnUpstream: false,
      rationale: "Should never ask human",
      evaluatedAt: NOW,
    } as never,
    { $validateOnly: true },
  );
  assert.equal(humanDecisionVal.result, "INVALID");
  assert.match(criteriaText(humanDecisionVal), /REQUIRES_HUMAN_DECISION_FORBIDDEN/i);
  assert.equal(host.readRow("PrGovernancePolicyRun", "pol-human-bad"), undefined);
});

test("autonomous-pr-policy-v1 (P0..P10) returns every deterministic disposition with requiresHumanDecision=false", () => {
  const cases = [
    {
      name: "P0 external org",
      input: { prId: "mithril-lang/a#1", repoId: "mithril-lang/a", isDraft: false, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const },
      rule: "P0",
      disposition: "deny-external",
    },
    {
      name: "P1 safety hold",
      input: { prId: "cloud-itonami/a#2", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const, hasSafetyViolation: true },
      rule: "P1",
      disposition: "auto-hold-safety",
    },
    {
      name: "P2 editorial hold",
      input: { prId: "cloud-itonami/a#3", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const, isEditorialSensitive: true },
      rule: "P2",
      disposition: "auto-hold-editorial",
    },
    {
      name: "P3 upstream wait",
      input: { prId: "network-awai/a#4", repoId: "network-awai/a", isDraft: false, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const, waitingOnUpstream: true },
      rule: "P3",
      disposition: "auto-wait-upstream",
    },
    {
      name: "P4 conflict remediate",
      input: { prId: "cloud-itonami/a#5", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "passing" as const, mergeable: false, hasMergeConflicts: true, reviewState: "approved" as const },
      rule: "P4",
      disposition: "auto-remediate",
    },
    {
      name: "P5 failing CI remediate",
      input: { prId: "cloud-itonami/a#6", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "failing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const },
      rule: "P5",
      disposition: "auto-remediate",
    },
    {
      name: "P6 review changes requested",
      input: { prId: "cloud-itonami/a#7", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "changes-requested" as const },
      rule: "P6",
      disposition: "auto-remediate",
    },
    {
      name: "P7 pending CI wait",
      input: { prId: "cloud-itonami/a#8", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "pending" as const, mergeable: true, hasMergeConflicts: false, reviewState: "none" as const },
      rule: "P7",
      disposition: "auto-wait-ci",
    },
    {
      name: "P8 green draft auto-undraft-and-merge",
      input: { prId: "network-awai/a#9", repoId: "network-awai/a", isDraft: true, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const },
      rule: "P8",
      disposition: "auto-undraft-and-merge",
    },
    {
      name: "P9 unready draft remediate",
      input: { prId: "network-awai/a#10", repoId: "network-awai/a", isDraft: true, ciStatus: "unknown" as const, mergeable: false, hasMergeConflicts: false, reviewState: "none" as const },
      rule: "P9",
      disposition: "auto-remediate",
    },
    {
      name: "P10 green owned auto-merge",
      input: { prId: "cloud-itonami/a#11", repoId: "cloud-itonami/a", isDraft: false, ciStatus: "passing" as const, mergeable: true, hasMergeConflicts: false, reviewState: "approved" as const },
      rule: "P10",
      disposition: "auto-merge",
    },
  ];

  for (const tc of cases) {
    const res = evaluatePrAutonomyPolicy(tc.input);
    assert.equal(res.matchedRule, tc.rule, tc.name);
    assert.equal(res.disposition, tc.disposition, tc.name);
    assert.equal(res.requiresHumanDecision, false, tc.name);
  }
});

test("TOC + Dijkstra planNextEngineeringStep prioritizes worktree cap breach > failing CI > ready deploy > mergeable PR > OSDK migration deterministically", async () => {
  const worktrees = [
    // 51 worktrees on 21mbp -> cap breach (default 50): 49 protected active/dirty + 2 clean reclaimable
    ...Array.from({ length: 49 }, (_, i) => ({
      worktreeId: `wt-prot-${i + 1}`,
      hostId: "21mbp",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      worktreePath: `/worktrees/prot-${i + 1}`,
      branchName: `feat/prot-${i + 1}`,
      state: (i % 2 === 0 ? "active" : "dirty") as "active" | "dirty",
      gcEligibility: (i % 2 === 0 ? "protected-active" : "protected-dirty") as "protected-active" | "protected-dirty",
      diskKiB: 100_000,
      hasUncommittedChanges: i % 2 !== 0,
      hasActiveSession: i % 2 === 0,
    })),
    {
      worktreeId: "wt-clean-small",
      hostId: "21mbp",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      worktreePath: "/worktrees/clean-small",
      branchName: "feat/old-small",
      state: "clean" as const,
      gcEligibility: "eligible-stale" as const,
      diskKiB: 40_000,
      hasUncommittedChanges: false,
      hasActiveSession: false,
    },
    {
      worktreeId: "wt-clean-merged-big",
      hostId: "21mbp",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      worktreePath: "/worktrees/clean-big",
      branchName: "feat/merged-big",
      state: "clean" as const,
      gcEligibility: "eligible-merged" as const,
      diskKiB: 450_000,
      linkedPrId: "cloud-itonami/itonami-lib#17",
      linkedPrState: "merged" as const,
      hasUncommittedChanges: false,
      hasActiveSession: false,
    },
  ];

  const openPrs = [
    {
      prId: "mithril-lang/ext#5",
      repoId: "mithril-lang/ext",
      org: "mithril-lang",
      isDraft: false,
      ciStatus: "passing" as const,
      mergeable: true,
      hasMergeConflicts: false,
      reviewState: "approved" as const,
    },
    {
      prId: "cloud-itonami/itonami-lib#21",
      repoId: "cloud-itonami/itonami-lib",
      org: "cloud-itonami",
      isDraft: false,
      ciStatus: "failing" as const,
      mergeable: true,
      hasMergeConflicts: false,
      reviewState: "none" as const,
      expectedDelayMs: 22_000,
    },
    {
      prId: "network-awai/awai-app#42",
      repoId: "network-awai/awai-app",
      org: "network-awai",
      isDraft: false,
      ciStatus: "passing" as const,
      mergeable: true,
      hasMergeConflicts: false,
      reviewState: "approved" as const,
      expectedDelayMs: 7_000,
    },
  ];

  const pendingDeploys = [
    {
      targetId: "tgt-bad-sh",
      repoId: "cloud-itonami/legacy",
      org: "cloud-itonami",
      targetKind: "cloudflare-workers" as const,
      executorKind: DEPLOY_EXECUTOR_KIND,
      entrypointPath: "scripts/deploy.sh",
      nextStage: "precheck" as const,
      precheckPassed: false,
    },
    {
      targetId: "tgt-syachi-verify",
      repoId: "cloud-itonami/app-itonami-syachi",
      org: "cloud-itonami",
      targetKind: "macos-tauri-app" as const,
      executorKind: DEPLOY_EXECUTOR_KIND,
      entrypointPath: "scripts/deploy-syachi.mts",
      nextStage: "verify" as const,
      precheckPassed: true,
      expectedDelayMs: 9_000,
    },
  ];

  const osdkAdoption = [
    {
      repoId: "cloud-itonami/app-itonami-syachi",
      org: "cloud-itonami",
      hasOntologyMts: true,
      hasOsdkClient: true,
      shellScriptCount: 1,
      osdkDeployReady: false,
      openPrCount: 0,
      localWorktreeCount: 1,
    },
    {
      repoId: "network-awai/awai-web",
      org: "network-awai",
      hasOntologyMts: false,
      hasOsdkClient: false,
      shellScriptCount: 3,
      osdkDeployReady: false,
      openPrCount: 2,
      localWorktreeCount: 2,
    },
    {
      repoId: "mithril-lang/ignored",
      org: "mithril-lang",
      hasOntologyMts: false,
      hasOsdkClient: false,
      shellScriptCount: 5,
      osdkDeployReady: false,
      openPrCount: 1,
      localWorktreeCount: 0,
    },
  ];

  // Phase 1: Worktree cap breach (51/50) wins over failing CI, deploy, mergeable PR, and OSDK migration
  const p1 = planNextEngineeringStep({
    hostId: "21mbp",
    worktreeCap: 50,
    worktrees,
    openPrs,
    pendingDeploys,
    osdkAdoption,
  });
  assert.equal(p1.activeConstraint, "worktree-cap-breach");
  assert.equal(p1.requiresHumanDecision, false);
  assert.equal(p1.nextAction?.kind, "reclaim-worktree");
  assert.equal(p1.nextAction?.targetId, "wt-clean-merged-big");
  // External org PR, .sh deploy, and dirty/active worktrees were all pruned fail-closed
  assert.ok(p1.prunedItems.some((p) => p.id === "mithril-lang/ext#5" && p.reasonCode === "SCOPE_EXCLUSION_EXTERNAL_ORG"));
  assert.ok(p1.prunedItems.some((p) => p.id === "tgt-bad-sh" && p.reasonCode === "SHELL_SCRIPT_FORBIDDEN"));
  assert.ok(p1.prunedItems.some((p) => p.category === "worktree" && p.reasonCode === "WORKTREE_RECLAIM_FORBIDDEN"));
  assert.ok(p1.prunedItems.some((p) => p.id === "mithril-lang/ignored" && p.reasonCode === "SCOPE_EXCLUSION_EXTERNAL_ORG"));

  // Phase 2: Once worktree cap is relieved (<= 50), failing CI PR remediation wins
  const p2 = planNextEngineeringStep({
    hostId: "21mbp",
    worktreeCap: 50,
    worktrees: worktrees.slice(0, 49),
    openPrs,
    pendingDeploys,
    osdkAdoption,
  });
  assert.equal(p2.activeConstraint, "failing-ci-remediation");
  assert.equal(p2.nextAction?.kind, "remediate-pr");
  assert.equal(p2.nextAction?.targetId, "cloud-itonami/itonami-lib#21");

  // Phase 3: Once failing CI is fixed, ready zero-.sh OSDK deploy verification wins over mergeable PR
  const p3 = planNextEngineeringStep({
    hostId: "21mbp",
    worktreeCap: 50,
    worktrees: worktrees.slice(0, 49),
    openPrs: openPrs.filter((pr) => pr.ciStatus !== "failing"),
    pendingDeploys,
    osdkAdoption,
  });
  assert.equal(p3.activeConstraint, "ready-deploy-verification");
  assert.equal(p3.nextAction?.kind, "execute-deploy-stage");
  assert.equal(p3.nextAction?.targetId, "tgt-syachi-verify");

  // Phase 4: Once deploy is complete, clean mergeable owned PR wins over OSDK migration
  const p4 = planNextEngineeringStep({
    hostId: "21mbp",
    worktreeCap: 50,
    worktrees: worktrees.slice(0, 49),
    openPrs: openPrs.filter((pr) => pr.ciStatus !== "failing"),
    pendingDeploys: [],
    osdkAdoption,
  });
  assert.equal(p4.activeConstraint, "mergeable-pr");
  assert.equal(p4.nextAction?.kind, "merge-pr");
  assert.equal(p4.nextAction?.targetId, "network-awai/awai-app#42");

  // Phase 5: Once PR queue is clear, shortest-expected-delay OSDK migration across cloud-itonami / network-awai wins
  const p5 = planNextEngineeringStep({
    hostId: "21mbp",
    worktreeCap: 50,
    worktrees: worktrees.slice(0, 49),
    openPrs: [],
    pendingDeploys: [],
    osdkAdoption,
  });
  assert.equal(p5.activeConstraint, "osdk-migration");
  assert.equal(p5.nextAction?.kind, "migrate-osdk-repo");
  // app-itonami-syachi has much shorter Dijkstra migration path than awai-web
  assert.equal(p5.nextAction?.targetId, "cloud-itonami/app-itonami-syachi");
  assert.equal(p5.runnerUpAction?.targetId, "network-awai/awai-web");

  // Verify pure computeOrgOsdkMigrationPlan TOC bottleneck & cross-org summaries
  const orgPlan = computeOrgOsdkMigrationPlan(osdkAdoption);
  assert.equal(orgPlan.totalOwnedRepos, 2);
  assert.deepEqual(orgPlan.excludedExternalRepos, ["mithril-lang/ignored"]);
  assert.equal(orgPlan.tocBottleneck, "shell-script-elimination");
  assert.equal(orgPlan.orgSummaries.length, 2);
  assert.equal(orgPlan.migrationQueue[0].repoId, "cloud-itonami/app-itonami-syachi");
  assert.equal(orgPlan.migrationQueue[1].repoId, "network-awai/awai-web");

  // Verify host-backed $Queries.computeOrgOsdkDijkstraPlan and $Queries.computeNextEngineeringPlan end-to-end
  const bundle = await createWorkControlClient();
  const ctx = makeCtx(bundle);
  await upsertOrgOsdkAdoptionRecord(ctx, {
    repoId: "cloud-itonami/app-itonami-syachi",
    org: "cloud-itonami",
    hasOntologyMts: true,
    hasOsdkClient: true,
    shellScriptCount: 1,
    osdkDeployReady: false,
    openPrCount: 0,
    localWorktreeCount: 1,
  });
  await upsertOrgOsdkAdoptionRecord(ctx, {
    repoId: "network-awai/awai-web",
    org: "network-awai",
    hasOntologyMts: false,
    hasOsdkClient: false,
    shellScriptCount: 3,
    osdkDeployReady: false,
    openPrCount: 2,
    localWorktreeCount: 2,
  });
  await runAutonomousPrPolicy(ctx, {
    policyRunId: "pol-live-1",
    prId: "network-awai/awai-web#7",
    repoId: "network-awai/awai-web",
    org: "network-awai",
    prNumber: 7,
    isDraft: false,
    ciStatus: "passing",
    mergeable: true,
    hasMergeConflicts: false,
    reviewState: "approved",
  });

  const qOrg = (await bundle.client(computeOrgOsdkDijkstraPlan).executeFunction({
    orgs: ["cloud-itonami", "network-awai"],
  })) as OrgOsdkDijkstraPlanResult;
  assert.equal(qOrg.totalOwnedRepos, 2);
  assert.equal(qOrg.migrationQueue[0].repoId, "cloud-itonami/app-itonami-syachi");

  const qPlan = (await bundle.client(computeNextEngineeringPlan).executeFunction({
    hostId: "21mbp",
    worktreeCap: 50,
    orgs: ["cloud-itonami", "network-awai"],
  })) as ComputeNextEngineeringPlanQueryResult;
  assert.equal(qPlan.activeConstraint, "mergeable-pr");
  assert.equal(qPlan.requiresHumanDecision, false);
  assert.equal(qPlan.hasNextAction, true);
  assert.equal(JSON.parse(qPlan.nextActionJson).targetId, "network-awai/awai-web#7");

  const hostPlan = planNextEngineeringStepFromHost(bundle.host, {
    hostId: "21mbp",
    worktreeCap: 50,
    orgs: ["cloud-itonami", "network-awai"],
  });
  assert.equal(hostPlan.nextAction?.targetId, "network-awai/awai-web#7");
});

test("zero .sh or .mjs files exist in work-control sources or tests", () => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  const workControlShellOrMjs = files.filter(
    (f) =>
      (f.includes("work-control") || f.includes("delivery")) &&
      (/\.(?:sh|bash|zsh|mjs)$/i.test(f)),
  );
  assert.deepEqual(workControlShellOrMjs, []);
});
