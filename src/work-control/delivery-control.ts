// Pure, zero-dependency, isomorphic OSDK Delivery, Deploy, Worktree, Autonomous PR Governance,
// Cross-Org OSDK Adoption, and TOC + Dijkstra Engineering Step Planner.
// Uses zero Node built-ins so both Syachi WebView/browser UI and itonami-agent share one engine.

import { BinaryMinHeap, MIN_EDGE_WEIGHT } from "./dijkstra.ts";

// ============================================================================
// 1. Canonical Constants & Shared Domain Types
// ============================================================================

export const OWNED_ORGS = [
  "cloud-itonami",
  "network-awai",
  "kotoba-lang",
  "com-junkawasaki",
] as const;
export type OwnedOrg = (typeof OWNED_ORGS)[number];

export const EXCLUDED_EXTERNAL_ORGS = ["mithril-lang"] as const;

export const DEPLOY_TARGET_KINDS = [
  "cloudflare-workers",
  "cloudflare-pages",
  "macos-tauri-app",
  "android-apk-fdroid",
  "mac-mini-lan-node",
] as const;
export type DeployTargetKind = (typeof DEPLOY_TARGET_KINDS)[number];

export const DEPLOY_EXECUTOR_KIND = "osdk-typescript" as const;
export type DeployExecutorKind = typeof DEPLOY_EXECUTOR_KIND;

export const DEPLOY_STAGES = [
  "precheck",
  "build",
  "verify",
  "deploy",
  "live-readback",
  "completed",
  "rolled-back",
] as const;
export type DeployStage = (typeof DEPLOY_STAGES)[number];

export const DELIVERY_STAGES = [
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
export type DeliveryStage = (typeof DELIVERY_STAGES)[number];

export const WORKTREE_STATES = ["clean", "dirty", "active", "reclaimed"] as const;
export type WorktreeState = (typeof WORKTREE_STATES)[number];

export const WORKTREE_GC_ELIGIBILITY = [
  "eligible-merged",
  "eligible-stale",
  "protected-active",
  "protected-dirty",
  "protected-primary",
  "reclaimed",
] as const;
export type WorktreeGcEligibility = (typeof WORKTREE_GC_ELIGIBILITY)[number];

export const WORKTREE_ACTIONS = [
  "register",
  "inspect",
  "allocate",
  "sync",
  "lock",
  "unlock",
  "reclaim",
  "prune",
] as const;
export type WorktreeActionKind = (typeof WORKTREE_ACTIONS)[number];

export const DEFAULT_WORKTREE_CAP = 50;

export const PR_POLICY_VERSION = "autonomous-pr-policy-v1" as const;

export const PR_AUTONOMY_DISPOSITIONS = [
  "auto-merge",
  "auto-undraft-and-merge",
  "auto-remediate",
  "auto-wait-upstream",
  "auto-wait-ci",
  "auto-hold-safety",
  "auto-hold-editorial",
  "deny-external",
] as const;
export type PrAutonomyDisposition = (typeof PR_AUTONOMY_DISPOSITIONS)[number];

export const PR_POLICY_RULES = [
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
export type PrPolicyRule = (typeof PR_POLICY_RULES)[number];

const OWNED_ORG_SET = new Set<string>(OWNED_ORGS);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const FORBIDDEN_SCRIPT_EXT_RE = /\.(?:sh|bash|zsh|ksh|fish|csh|mjs|cjs|bat|cmd|ps1)(?:$|[?#\s])/i;
const FORBIDDEN_SHELL_CMD_RE = /^\s*(?:\/bin\/|\/usr\/bin\/env\s+)?(?:sh|bash|zsh|dash)\b/i;
const FORBIDDEN_SHEBANG_RE = /^\s*#!/;
const FORBIDDEN_INLINE_SHELL_RE = /(?:^|[\s;&|`$])(?:\/bin\/)?(?:sh|bash|zsh)\s+/i;

// ============================================================================
// 2. Scope Exclusion & Zero-.sh Fail-Closed Validators
// ============================================================================

export function isOwnedOrg(org: string): org is OwnedOrg {
  return OWNED_ORG_SET.has(org.trim().toLowerCase());
}

export function extractOrgFromRepo(repoId: string): string {
  const trimmed = repoId.trim();
  const slash = trimmed.indexOf("/");
  return slash > 0 ? trimmed.slice(0, slash).toLowerCase() : trimmed.toLowerCase();
}

export function isForbiddenShellScriptPath(entrypointPath: string): boolean {
  const trimmed = entrypointPath.trim();
  if (trimmed.length === 0) return false;
  return (
    FORBIDDEN_SCRIPT_EXT_RE.test(trimmed) ||
    FORBIDDEN_SHELL_CMD_RE.test(trimmed) ||
    FORBIDDEN_SHEBANG_RE.test(trimmed) ||
    FORBIDDEN_INLINE_SHELL_RE.test(trimmed)
  );
}

export interface ValidationDecision {
  ok: boolean;
  code: string;
  reasons: string[];
}

export function validateOsdkDeployExecutor(
  executorKind: string,
  entrypointPath: string,
): ValidationDecision {
  const reasons: string[] = [];
  let code = "OK";

  if (executorKind !== DEPLOY_EXECUTOR_KIND) {
    code = "SHELL_EXECUTOR_FORBIDDEN";
    reasons.push(
      `executorKind must be '${DEPLOY_EXECUTOR_KIND}' (got '${executorKind || "<empty>"}'); shell/non-OSDK executors are forbidden.`,
    );
  }

  const trimmedEntry = entrypointPath.trim();
  if (trimmedEntry.length === 0) {
    if (code === "OK") code = "EMPTY_DEPLOY_ENTRYPOINT";
    reasons.push("entrypointPath must be a non-empty TypeScript/OSDK entrypoint.");
  } else if (isForbiddenShellScriptPath(trimmedEntry)) {
    code = "SHELL_SCRIPT_FORBIDDEN";
    reasons.push(
      `Zero-.sh invariant violated: entrypointPath '${trimmedEntry}' references a prohibited shell script or .mjs file; use an osdk-typescript (.ts/.mts) action.`,
    );
  }

  return { ok: reasons.length === 0, code, reasons };
}

// ============================================================================
// 3. Ordered Deploy Stage State Machine
// ============================================================================

export const DEPLOY_STAGE_PREDECESSORS: Record<DeployStage, readonly (DeployStage | "")[]> = {
  precheck: [""],
  build: ["precheck"],
  verify: ["build"],
  deploy: ["verify"],
  "live-readback": ["deploy"],
  completed: ["live-readback"],
  "rolled-back": ["precheck", "build", "verify", "deploy", "live-readback"],
};

const ARTIFACT_REQUIRED_STAGES = new Set<DeployStage>([
  "build",
  "verify",
  "deploy",
  "live-readback",
  "completed",
]);

export interface DeployStageTransitionInput {
  stage: DeployStage;
  previousStage: string;
  executorKind: string;
  entrypointPath: string;
  targetEntrypointPath?: string;
  precheckPassed: boolean;
  status: "passed" | "failed" | "rolled-back";
  liveReadbackStatus: "pending" | "healthy" | "degraded" | "failed" | "rolled-back";
  artifactSha256?: string;
  rollbackRef?: string;
  targetRollbackRef?: string;
  existingReceipts?: ReadonlyArray<{
    stage: string;
    status: string;
    precheckPassed: boolean;
  }>;
}

export function validateDeployStageTransition(
  input: DeployStageTransitionInput,
): ValidationDecision {
  const reasons: string[] = [];
  let code = "OK";
  const fail = (nextCode: string, reason: string) => {
    if (code === "OK") code = nextCode;
    reasons.push(reason);
  };

  const execCheck = validateOsdkDeployExecutor(input.executorKind, input.entrypointPath);
  if (!execCheck.ok) {
    fail(execCheck.code, execCheck.reasons.join(" "));
  }
  if (input.targetEntrypointPath && isForbiddenShellScriptPath(input.targetEntrypointPath)) {
    fail(
      "SHELL_SCRIPT_FORBIDDEN",
      `Target entrypointPath '${input.targetEntrypointPath}' violates zero-.sh deploy policy.`,
    );
  }

  const allowedPrev = DEPLOY_STAGE_PREDECESSORS[input.stage];
  if (!allowedPrev) {
    fail("INVALID_DEPLOY_STAGE", `Unknown deploy stage '${String(input.stage)}'.`);
    return { ok: false, code, reasons };
  }

  const prev = input.previousStage.trim();
  if (!allowedPrev.includes(prev as DeployStage | "")) {
    fail(
      "DEPLOY_STAGE_OUT_OF_ORDER",
      `Deploy stage '${input.stage}' requires previousStage in [${allowedPrev.map((s) => s || "<initial>").join(", ")}], got '${prev || "<initial>"}'.`,
    );
  }

  const prior = input.existingReceipts ?? [];
  const failedPrecheck = prior.some(
    (r) => r.stage === "precheck" && (r.status !== "passed" || r.precheckPassed !== true),
  );
  if (failedPrecheck && input.stage !== "rolled-back") {
    fail(
      "DEPLOY_PRECHECK_FAILED",
      `Cannot advance to '${input.stage}': prior precheck stage failed for this deployment.`,
    );
  }

  if (input.stage !== "precheck" && input.stage !== "rolled-back") {
    if (input.precheckPassed !== true) {
      fail(
        "DEPLOY_PRECHECK_FAILED",
        `Cannot execute deploy stage '${input.stage}' when precheckPassed is false.`,
      );
    }
    const passedPrev = prior.some((r) => r.stage === prev && r.status === "passed");
    if (!passedPrev) {
      fail(
        "DEPLOY_PREDECESSOR_NOT_PASSED",
        `Ordered deploy invariant violated: predecessor stage '${prev || "<none>"}' has not passed for this deployment.`,
      );
    }
  }

  const sha = (input.artifactSha256 ?? "").trim();
  if (ARTIFACT_REQUIRED_STAGES.has(input.stage)) {
    if (!SHA256_HEX_RE.test(sha)) {
      fail(
        "ARTIFACT_SHA256_REQUIRED",
        `Deploy stage '${input.stage}' requires a 64-character hex artifactSha256 digest.`,
      );
    }
  } else if (sha.length > 0 && !SHA256_HEX_RE.test(sha)) {
    fail("ARTIFACT_SHA256_INVALID", "artifactSha256 must be a 64-character hex SHA-256 digest.");
  }

  if (input.stage === "completed") {
    if (input.status !== "passed") {
      fail("DEPLOY_COMPLETION_STATUS_INVALID", "completed stage must have status='passed'.");
    }
    if (input.liveReadbackStatus !== "healthy") {
      fail(
        "DEPLOY_LIVE_READBACK_UNHEALTHY",
        `Cannot mark deploy completed with liveReadbackStatus='${input.liveReadbackStatus}'; requires 'healthy'.`,
      );
    }
  }

  if (input.stage === "rolled-back") {
    const effectiveRollback = (input.rollbackRef ?? "").trim() || (input.targetRollbackRef ?? "").trim();
    if (effectiveRollback.length === 0) {
      fail("ROLLBACK_REF_REQUIRED", "rolled-back stage requires a non-empty rollbackRef.");
    }
  }

  return { ok: reasons.length === 0, code, reasons };
}

// ============================================================================
// 4. Local Worktree Control & GC Evaluation
// ============================================================================

export interface WorktreeSnapshotInput {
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
  hasUncommittedChanges?: boolean;
  hasActiveSession?: boolean;
  updatedAt?: string;
}

export interface WorktreeGcCandidate {
  worktreeId: string;
  repoId: string;
  branchName: string;
  gcEligibility: WorktreeGcEligibility;
  diskKiB: number;
  linkedPrId: string;
  priorityRank: number;
  expectedGcDelayMs: number;
}

export interface WorktreeGcEvaluationResult {
  hostId: string;
  totalWorktrees: number;
  worktreeCap: number;
  capExceeded: boolean;
  atOrOverCap: boolean;
  overCapBy: number;
  cleanReclaimableCount: number;
  dirtyCount: number;
  activeCount: number;
  reclaimableDiskKiB: number;
  recommendedReclaimIds: string[];
  protectedWorktreeIds: string[];
  candidates: WorktreeGcCandidate[];
}

export function validateWorktreeReclaim(record: {
  worktreeId: string;
  state: string;
  gcEligibility: string;
  hasUncommittedChanges?: boolean;
  hasActiveSession?: boolean;
}): ValidationDecision {
  const reasons: string[] = [];
  if (record.state === "dirty" || record.hasUncommittedChanges === true) {
    reasons.push(
      `Worktree '${record.worktreeId}' is dirty (uncommitted changes present); reclaim is forbidden.`,
    );
  }
  if (record.state === "active" || record.hasActiveSession === true) {
    reasons.push(
      `Worktree '${record.worktreeId}' is active (live session attached); reclaim is forbidden.`,
    );
  }
  if (
    record.gcEligibility === "protected-dirty" ||
    record.gcEligibility === "protected-active" ||
    record.gcEligibility === "protected-primary"
  ) {
    reasons.push(
      `Worktree '${record.worktreeId}' has protected gcEligibility='${record.gcEligibility}'; reclaim is forbidden.`,
    );
  }
  return {
    ok: reasons.length === 0,
    code: reasons.length === 0 ? "OK" : "WORKTREE_RECLAIM_FORBIDDEN",
    reasons,
  };
}

export function evaluateWorktreeGcPlan(
  records: readonly WorktreeSnapshotInput[],
  options: { hostId?: string; worktreeCap?: number } = {},
): WorktreeGcEvaluationResult {
  const hostId = options.hostId?.trim() || "all";
  const scoped = records.filter(
    (r) => r.state !== "reclaimed" && (hostId === "all" || r.hostId === hostId),
  );
  const inferredCap =
    options.worktreeCap ??
    scoped.reduce((minCap, r) => (r.worktreeCap && r.worktreeCap > 0 ? Math.min(minCap, r.worktreeCap) : minCap), DEFAULT_WORKTREE_CAP);
  const worktreeCap = Math.max(1, Math.floor(inferredCap));

  let dirtyCount = 0;
  let activeCount = 0;
  const protectedWorktreeIds: string[] = [];
  const rawCandidates: Array<{
    record: WorktreeSnapshotInput;
    tierWeight: number;
    expectedGcDelayMs: number;
  }> = [];

  for (const r of scoped) {
    if (r.state === "dirty" || r.hasUncommittedChanges) dirtyCount += 1;
    if (r.state === "active" || r.hasActiveSession) activeCount += 1;

    const reclaimCheck = validateWorktreeReclaim(r);
    const eligible =
      reclaimCheck.ok &&
      r.state === "clean" &&
      (r.gcEligibility === "eligible-merged" || r.gcEligibility === "eligible-stale");

    if (!eligible) {
      protectedWorktreeIds.push(r.worktreeId);
      continue;
    }

    const tierWeight = r.gcEligibility === "eligible-merged" ? 0 : 1;
    // Shorter expected delay for merged clean worktrees, slightly amortized by larger disk relief
    const baseDelayMs = r.gcEligibility === "eligible-merged" ? 1_500 : 3_000;
    const diskReliefBonus = Math.min(800, Math.floor(Math.max(0, r.diskKiB) / 10_000));
    const expectedGcDelayMs = Math.max(MIN_EDGE_WEIGHT, baseDelayMs - diskReliefBonus);
    rawCandidates.push({ record: r, tierWeight, expectedGcDelayMs });
  }

  rawCandidates.sort((a, b) => {
    if (a.tierWeight !== b.tierWeight) return a.tierWeight - b.tierWeight;
    if (b.record.diskKiB !== a.record.diskKiB) return b.record.diskKiB - a.record.diskKiB;
    return a.record.worktreeId.localeCompare(b.record.worktreeId);
  });

  const candidates: WorktreeGcCandidate[] = rawCandidates.map((entry, idx) => ({
    worktreeId: entry.record.worktreeId,
    repoId: entry.record.repoId,
    branchName: entry.record.branchName,
    gcEligibility: entry.record.gcEligibility,
    diskKiB: Math.max(0, Math.round(entry.record.diskKiB)),
    linkedPrId: entry.record.linkedPrId ?? "",
    priorityRank: idx + 1,
    expectedGcDelayMs: entry.expectedGcDelayMs,
  }));

  const totalWorktrees = scoped.length;
  const overCapBy = Math.max(0, totalWorktrees - worktreeCap);
  const capExceeded = totalWorktrees > worktreeCap;
  const atOrOverCap = totalWorktrees >= worktreeCap;
  const reclaimableDiskKiB = candidates.reduce((acc, c) => acc + c.diskKiB, 0);

  // Recommend reclaiming at least overCapBy + 2 headroom if over/at cap, else all merged clean candidates
  const recommendedCount = atOrOverCap
    ? Math.min(candidates.length, Math.max(overCapBy + 2, 1))
    : candidates.filter((c) => c.gcEligibility === "eligible-merged").length;

  return {
    hostId,
    totalWorktrees,
    worktreeCap,
    capExceeded,
    atOrOverCap,
    overCapBy,
    cleanReclaimableCount: candidates.length,
    dirtyCount,
    activeCount,
    reclaimableDiskKiB,
    recommendedReclaimIds: candidates.slice(0, recommendedCount).map((c) => c.worktreeId),
    protectedWorktreeIds: protectedWorktreeIds.sort(),
    candidates,
  };
}

// ============================================================================
// 5. Autonomous PR Governance Policy Engine (autonomous-pr-policy-v1, P0..P10)
// ============================================================================

export interface PrGovernanceInput {
  prId: string;
  repoId: string;
  org?: string;
  prNumber?: number;
  isDraft: boolean;
  ciStatus: "passing" | "failing" | "pending" | "running" | "unknown";
  mergeable: boolean;
  hasMergeConflicts: boolean;
  reviewState: "approved" | "changes-requested" | "commented" | "pending" | "none";
  hasSafetyViolation?: boolean;
  hasSecretLeak?: boolean;
  isDestructiveChange?: boolean;
  isEditorialSensitive?: boolean;
  waitingOnUpstream?: boolean;
  autoReadyEligible?: boolean;
  expectedDelayMs?: number;
}

export interface PrAutonomyEvaluation {
  prId: string;
  repoId: string;
  org: string;
  policyVersion: typeof PR_POLICY_VERSION;
  matchedRule: PrPolicyRule;
  disposition: PrAutonomyDisposition;
  requiresHumanDecision: false;
  scopeExcluded: boolean;
  mutationAllowed: boolean;
  rationale: string;
  expectedDelayMs: number;
}

/**
 * Deterministic implementation of autonomous-pr-policy-v1 (P0..P10):
 * - P0: ScopeExclusionPolicy (fail-closed for external orgs / mithril-lang)
 * - P1: Safety / secret / destructive change hold
 * - P2: Editorial / legal / trademark hold
 * - P3: Upstream dependency wait
 * - P4: Merge conflict auto-remediation
 * - P5: Failing CI auto-remediation
 * - P6: Review changes-requested auto-remediation
 * - P7: Pending / running CI wait
 * - P8: Green mergeable draft PR -> auto-undraft-and-merge
 * - P9: Unready draft PR -> auto-remediate
 * - P10: Green mergeable owned PR -> auto-merge
 * Always returns requiresHumanDecision: false.
 */
export function evaluatePrAutonomyPolicy(input: PrGovernanceInput): PrAutonomyEvaluation {
  const org = (input.org?.trim() || extractOrgFromRepo(input.repoId)).toLowerCase();
  const base = {
    prId: input.prId,
    repoId: input.repoId,
    org,
    policyVersion: PR_POLICY_VERSION,
    requiresHumanDecision: false as const,
  };

  // P0: ScopeExclusionPolicy (fail-closed external org / mithril-lang)
  if (!isOwnedOrg(org)) {
    return {
      ...base,
      matchedRule: "P0",
      disposition: "deny-external",
      scopeExcluded: true,
      mutationAllowed: false,
      rationale: `P0 ScopeExclusionPolicy: org '${org || "<unknown>"}' is outside owned orgs [${OWNED_ORGS.join(", ")}]; mutation denied fail-closed.`,
      expectedDelayMs: Number.POSITIVE_INFINITY,
    };
  }

  // P1: Safety / security / secret leak / destructive hold
  if (input.hasSafetyViolation || input.hasSecretLeak || input.isDestructiveChange) {
    return {
      ...base,
      matchedRule: "P1",
      disposition: "auto-hold-safety",
      scopeExcluded: false,
      mutationAllowed: false,
      rationale: "P1 safety gate: security, secret-scan, or destructive change flag active; holding automatically.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 120_000),
    };
  }

  // P2: Editorial / legal wording hold
  if (input.isEditorialSensitive) {
    return {
      ...base,
      matchedRule: "P2",
      disposition: "auto-hold-editorial",
      scopeExcluded: false,
      mutationAllowed: false,
      rationale: "P2 editorial gate: legal/trademark/editorial wording sensitivity flagged; holding automatically.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 120_000),
    };
  }

  // P3: Upstream dependency wait
  if (input.waitingOnUpstream) {
    return {
      ...base,
      matchedRule: "P3",
      disposition: "auto-wait-upstream",
      scopeExcluded: false,
      mutationAllowed: false,
      rationale: "P3 upstream wait: blocked on upstream dependency PR or release pin.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 90_000),
    };
  }

  // P4: Merge conflicts -> auto-remediate
  if (input.hasMergeConflicts) {
    return {
      ...base,
      matchedRule: "P4",
      disposition: "auto-remediate",
      scopeExcluded: false,
      mutationAllowed: true,
      rationale: "P4 conflict remediation: PR has merge conflicts with base branch; rebase/resolve autonomously.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 45_000),
    };
  }

  // P5: Failing CI -> auto-remediate
  if (input.ciStatus === "failing") {
    return {
      ...base,
      matchedRule: "P5",
      disposition: "auto-remediate",
      scopeExcluded: false,
      mutationAllowed: true,
      rationale: "P5 CI remediation: GitHub Actions checks failing; diagnose and push fix autonomously.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 30_000),
    };
  }

  // P6: Review requested changes -> auto-remediate
  if (input.reviewState === "changes-requested") {
    return {
      ...base,
      matchedRule: "P6",
      disposition: "auto-remediate",
      scopeExcluded: false,
      mutationAllowed: true,
      rationale: "P6 review remediation: changes requested; address review comments autonomously.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 40_000),
    };
  }

  // P7: Pending / running CI -> auto-wait-ci
  if (input.ciStatus === "pending" || input.ciStatus === "running") {
    return {
      ...base,
      matchedRule: "P7",
      disposition: "auto-wait-ci",
      scopeExcluded: false,
      mutationAllowed: false,
      rationale: `P7 CI wait: checks are currently '${input.ciStatus}'; await completion without interrupting.`,
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 60_000),
    };
  }

  // P8: Green mergeable draft PR -> auto-undraft-and-merge
  if (
    input.isDraft &&
    input.ciStatus === "passing" &&
    input.mergeable &&
    input.autoReadyEligible !== false
  ) {
    return {
      ...base,
      matchedRule: "P8",
      disposition: "auto-undraft-and-merge",
      scopeExcluded: false,
      mutationAllowed: true,
      rationale: "P8 draft promotion: CI green and mergeable; mark ready for review and squash-merge autonomously.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 12_000),
    };
  }

  // P9: Draft PR not yet mergeable / unknown CI -> auto-remediate
  if (input.isDraft) {
    return {
      ...base,
      matchedRule: "P9",
      disposition: "auto-remediate",
      scopeExcluded: false,
      mutationAllowed: true,
      rationale: "P9 draft completion: draft PR is not yet merge-ready; complete implementation/checks autonomously.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 50_000),
    };
  }

  // P10: Green mergeable owned PR -> auto-merge
  if (input.ciStatus === "passing" && input.mergeable) {
    return {
      ...base,
      matchedRule: "P10",
      disposition: "auto-merge",
      scopeExcluded: false,
      mutationAllowed: true,
      rationale: "P10 autonomous merge: owned-org PR is green, conflict-free, and mergeable; squash-merge immediately.",
      expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 8_000),
    };
  }

  // Fallback for unknown CI or unmergeable non-draft PR
  return {
    ...base,
    matchedRule: "P6",
    disposition: "auto-remediate",
    scopeExcluded: false,
    mutationAllowed: true,
    rationale: "P6 remediation fallback: PR is not yet mergeable or CI status is unknown; verify and remediate autonomously.",
    expectedDelayMs: Math.max(MIN_EDGE_WEIGHT, input.expectedDelayMs ?? 45_000),
  };
}

// ============================================================================
// 6. Cross-Org OSDK Adoption & Dijkstra Shortest-Path Migration Planner
// ============================================================================

export interface OrgOsdkAdoptionInput {
  repoId: string;
  org: string;
  hasOntologyMts: boolean;
  hasOsdkClient: boolean;
  shellScriptCount: number;
  osdkDeployReady: boolean;
  openPrCount: number;
  localWorktreeCount: number;
  updatedAt?: string;
}

export interface RepoOsdkMigrationStepPlan {
  repoId: string;
  org: string;
  fullyAdopted: boolean;
  adoptionScorePct: number;
  missingSteps: string[];
  nextStep: string;
  shellScriptCount: number;
  openPrCount: number;
  localWorktreeCount: number;
  expectedMigrationDelayMs: number;
  dijkstraPath: string[];
  priorityRank: number;
}

export interface OrgOsdkAdoptionSummary {
  org: string;
  repoCount: number;
  fullyAdoptedCount: number;
  avgAdoptionScorePct: number;
  shellScriptCount: number;
  openPrCount: number;
  localWorktreeCount: number;
}

export interface OrgOsdkDijkstraPlanResult {
  targetOrgs: string[];
  totalOwnedRepos: number;
  fullyAdoptedRepos: number;
  excludedExternalRepos: string[];
  tocBottleneck: string;
  tocBottleneckReason: string;
  totalShellScripts: number;
  totalOpenPrs: number;
  totalLocalWorktrees: number;
  orgSummaries: OrgOsdkAdoptionSummary[];
  migrationQueue: RepoOsdkMigrationStepPlan[];
}

function runRepoAdoptionDijkstra(record: OrgOsdkAdoptionInput): {
  totalDelayMs: number;
  dijkstraPath: string[];
  missingSteps: string[];
} {
  // Directed acyclic migration graph:
  // start -> ontology -> client -> zero-sh -> osdk-deploy
  // Non-negative edge weights (>= MIN_EDGE_WEIGHT) solved via BinaryMinHeap Dijkstra.
  const shellCount = Math.max(0, Math.floor(record.shellScriptCount));
  const openPrDrag = Math.max(0, Math.floor(record.openPrCount)) * 4_000;
  const worktreeDrag = Math.max(0, Math.floor(record.localWorktreeCount)) * 2_000;

  const missingSteps: string[] = [];
  if (!record.hasOntologyMts) missingSteps.push("ontology-mts");
  if (!record.hasOsdkClient) missingSteps.push("osdk-client");
  if (shellCount > 0) missingSteps.push("eliminate-shell-scripts");
  if (!record.osdkDeployReady) missingSteps.push("osdk-deploy-target");

  const graph: Record<string, Array<{ to: string; weight: number }>> = {
    start: [
      {
        to: "ontology-mts",
        weight: record.hasOntologyMts ? MIN_EDGE_WEIGHT : 25_000 + openPrDrag,
      },
    ],
    "ontology-mts": [
      {
        to: "osdk-client",
        weight: record.hasOsdkClient ? MIN_EDGE_WEIGHT : 20_000,
      },
    ],
    "osdk-client": [
      {
        to: "zero-sh",
        weight: shellCount === 0 ? MIN_EDGE_WEIGHT : 15_000 * shellCount + worktreeDrag,
      },
    ],
    "zero-sh": [
      {
        to: "osdk-deploy-ready",
        weight: record.osdkDeployReady ? MIN_EDGE_WEIGHT : 18_000,
      },
    ],
    "osdk-deploy-ready": [],
  };

  const dist = new Map<string, number>([["start", 0]]);
  const prev = new Map<string, string>();
  const heap = new BinaryMinHeap<string>();
  heap.push(0, "start");

  while (!heap.isEmpty()) {
    const cur = heap.pop()!;
    if (cur.key > (dist.get(cur.value) ?? Number.POSITIVE_INFINITY)) continue;
    for (const edge of graph[cur.value] ?? []) {
      const nextCost = cur.key + Math.max(MIN_EDGE_WEIGHT, edge.weight);
      if (nextCost < (dist.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        dist.set(edge.to, nextCost);
        prev.set(edge.to, cur.value);
        heap.push(nextCost, edge.to);
      }
    }
  }

  const dijkstraPath: string[] = [];
  let cursor: string | undefined = "osdk-deploy-ready";
  while (cursor) {
    dijkstraPath.unshift(cursor);
    cursor = prev.get(cursor);
  }

  return {
    totalDelayMs: Math.round((dist.get("osdk-deploy-ready") ?? 0) * 100) / 100,
    dijkstraPath,
    missingSteps,
  };
}

export function computeOrgOsdkMigrationPlan(
  records: readonly OrgOsdkAdoptionInput[],
  options: { orgs?: readonly string[] } = {},
): OrgOsdkDijkstraPlanResult {
  const requestedOrgs =
    options.orgs && options.orgs.length > 0
      ? options.orgs.map((o) => o.trim().toLowerCase()).filter(Boolean)
      : ["cloud-itonami", "network-awai"];

  const excludedExternalRepos: string[] = [];
  const ownedRecords: OrgOsdkAdoptionInput[] = [];

  for (const r of records) {
    const normalizedOrg = (r.org?.trim() || extractOrgFromRepo(r.repoId)).toLowerCase();
    if (!isOwnedOrg(normalizedOrg)) {
      excludedExternalRepos.push(r.repoId);
      continue;
    }
    if (requestedOrgs.length > 0 && !requestedOrgs.includes(normalizedOrg)) {
      continue;
    }
    ownedRecords.push({ ...r, org: normalizedOrg });
  }

  let totalShellScripts = 0;
  let totalOpenPrs = 0;
  let totalLocalWorktrees = 0;
  let missingOntologyCount = 0;
  let missingClientCount = 0;
  let missingDeployCount = 0;
  let shellReposCount = 0;

  const plans: Omit<RepoOsdkMigrationStepPlan, "priorityRank">[] = [];
  const byOrg = new Map<string, OrgOsdkAdoptionInput[]>();

  for (const r of ownedRecords) {
    const shellCount = Math.max(0, Math.floor(r.shellScriptCount));
    const openPrs = Math.max(0, Math.floor(r.openPrCount));
    const worktrees = Math.max(0, Math.floor(r.localWorktreeCount));
    totalShellScripts += shellCount;
    totalOpenPrs += openPrs;
    totalLocalWorktrees += worktrees;
    if (!r.hasOntologyMts) missingOntologyCount += 1;
    if (!r.hasOsdkClient) missingClientCount += 1;
    if (shellCount > 0) shellReposCount += 1;
    if (!r.osdkDeployReady) missingDeployCount += 1;

    const list = byOrg.get(r.org) ?? [];
    list.push(r);
    byOrg.set(r.org, list);

    const { totalDelayMs, dijkstraPath, missingSteps } = runRepoAdoptionDijkstra(r);
    const adoptedDimensions =
      (r.hasOntologyMts ? 1 : 0) +
      (r.hasOsdkClient ? 1 : 0) +
      (shellCount === 0 ? 1 : 0) +
      (r.osdkDeployReady ? 1 : 0);
    const adoptionScorePct = Math.round((adoptedDimensions / 4) * 100);
    const fullyAdopted = missingSteps.length === 0;

    plans.push({
      repoId: r.repoId,
      org: r.org,
      fullyAdopted,
      adoptionScorePct,
      missingSteps,
      nextStep: missingSteps[0] ?? "none",
      shellScriptCount: shellCount,
      openPrCount: openPrs,
      localWorktreeCount: worktrees,
      expectedMigrationDelayMs: totalDelayMs,
      dijkstraPath,
    });
  }

  // Sort incomplete repos by shortest-expected-delay first (fastest OSDK throughput gains)
  const incomplete = plans
    .filter((p) => !p.fullyAdopted)
    .sort((a, b) => {
      if (a.expectedMigrationDelayMs !== b.expectedMigrationDelayMs) {
        return a.expectedMigrationDelayMs - b.expectedMigrationDelayMs;
      }
      return a.repoId.localeCompare(b.repoId);
    });

  const migrationQueue: RepoOsdkMigrationStepPlan[] = incomplete.map((item, idx) => ({
    ...item,
    priorityRank: idx + 1,
  }));

  // Single-constraint TOC bottleneck identification across the target orgs
  let tocBottleneck = "none-fully-adopted";
  let tocBottleneckReason = "All scoped owned repositories are fully OSDK-adopted with zero shell scripts.";

  if (ownedRecords.length === 0) {
    tocBottleneck = "no-repos-registered";
    tocBottleneckReason = "No owned repositories registered for the requested target orgs.";
  } else if (totalLocalWorktrees > DEFAULT_WORKTREE_CAP) {
    tocBottleneck = "worktree-sprawl";
    tocBottleneckReason = `Combined local worktrees (${totalLocalWorktrees}) exceed TOC cap (${DEFAULT_WORKTREE_CAP}); reclaim clean worktrees before expanding migration WIP.`;
  } else if (totalShellScripts > 0 && shellReposCount >= Math.max(missingOntologyCount, missingClientCount, missingDeployCount)) {
    tocBottleneck = "shell-script-elimination";
    tocBottleneckReason = `${totalShellScripts} shell script(s) remain across ${shellReposCount} repo(s); eliminate .sh entrypoints to unlock zero-.sh OSDK deploy parity.`;
  } else if (missingOntologyCount > 0 && missingOntologyCount >= Math.max(missingClientCount, missingDeployCount)) {
    tocBottleneck = "missing-ontology-mts";
    tocBottleneckReason = `${missingOntologyCount} repo(s) lack canonical ontology .mts definitions; author ontology schemas first.`;
  } else if (missingClientCount > 0 && missingClientCount >= missingDeployCount) {
    tocBottleneck = "missing-osdk-client";
    tocBottleneckReason = `${missingClientCount} repo(s) lack generated @osdk/client bindings; generate and wire typed OSDK clients.`;
  } else if (missingDeployCount > 0) {
    tocBottleneck = "missing-osdk-deploy";
    tocBottleneckReason = `${missingDeployCount} repo(s) lack osdk-typescript DeployPipelineTarget registration; complete deploy control cutover.`;
  } else if (totalOpenPrs > 0) {
    tocBottleneck = "open-pr-queue";
    tocBottleneckReason = `OSDK adoption is complete, with ${totalOpenPrs} open PR(s) remaining in the delivery queue.`;
  }

  const orgSummaries: OrgOsdkAdoptionSummary[] = [...byOrg.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([org, list]) => {
      let fullyAdoptedCount = 0;
      let scoreSum = 0;
      let shellSum = 0;
      let prSum = 0;
      let wtSum = 0;
      for (const r of list) {
        const sc = Math.max(0, Math.floor(r.shellScriptCount));
        const dims =
          (r.hasOntologyMts ? 1 : 0) +
          (r.hasOsdkClient ? 1 : 0) +
          (sc === 0 ? 1 : 0) +
          (r.osdkDeployReady ? 1 : 0);
        if (dims === 4) fullyAdoptedCount += 1;
        scoreSum += (dims / 4) * 100;
        shellSum += sc;
        prSum += Math.max(0, Math.floor(r.openPrCount));
        wtSum += Math.max(0, Math.floor(r.localWorktreeCount));
      }
      return {
        org,
        repoCount: list.length,
        fullyAdoptedCount,
        avgAdoptionScorePct: list.length > 0 ? Math.round((scoreSum / list.length) * 10) / 10 : 0,
        shellScriptCount: shellSum,
        openPrCount: prSum,
        localWorktreeCount: wtSum,
      };
    });

  return {
    targetOrgs: requestedOrgs,
    totalOwnedRepos: ownedRecords.length,
    fullyAdoptedRepos: ownedRecords.length - incomplete.length,
    excludedExternalRepos: excludedExternalRepos.sort(),
    tocBottleneck,
    tocBottleneckReason,
    totalShellScripts,
    totalOpenPrs,
    totalLocalWorktrees,
    orgSummaries,
    migrationQueue,
  };
}

// ============================================================================
// 7. Unified TOC + Dijkstra Engineering Step Planner: planNextEngineeringStep
// ============================================================================

export type EngineeringConstraintKind =
  | "worktree-cap-breach"
  | "failing-ci-remediation"
  | "ready-deploy-verification"
  | "mergeable-pr"
  | "osdk-migration"
  | "wait-only"
  | "idle";

export type PlannedEngineeringActionKind =
  | "reclaim-worktree"
  | "remediate-pr"
  | "execute-deploy-stage"
  | "merge-pr"
  | "undraft-and-merge-pr"
  | "migrate-osdk-repo"
  | "wait-non-blocking";

export interface PendingDeployInput {
  targetId: string;
  repoId: string;
  org: string;
  targetKind: DeployTargetKind;
  executorKind: string;
  entrypointPath: string;
  nextStage: DeployStage;
  precheckPassed: boolean;
  enabled?: boolean;
  expectedDelayMs?: number;
}

export interface PlanNextEngineeringStepInput {
  hostId?: string;
  worktreeCap?: number;
  worktrees?: readonly WorktreeSnapshotInput[];
  openPrs?: readonly PrGovernanceInput[];
  pendingDeploys?: readonly PendingDeployInput[];
  osdkAdoption?: readonly OrgOsdkAdoptionInput[];
  targetOrgs?: readonly string[];
}

export interface PlannedEngineeringAction {
  actionId: string;
  kind: PlannedEngineeringActionKind;
  constraint: EngineeringConstraintKind;
  tier: number;
  targetId: string;
  repoId: string;
  org: string;
  osdkActionApiName: string;
  summary: string;
  expectedDelayMs: number;
  rationale: string;
  parameters: Record<string, unknown>;
}

export interface PrunedEngineeringCandidate {
  id: string;
  category: "worktree" | "pr" | "deploy" | "osdk-adoption";
  reasonCode: string;
  reason: string;
}

export interface NextEngineeringStepPlan {
  activeConstraint: EngineeringConstraintKind;
  requiresHumanDecision: false;
  nextAction: PlannedEngineeringAction | null;
  runnerUpAction: PlannedEngineeringAction | null;
  rankedQueue: PlannedEngineeringAction[];
  prunedItems: PrunedEngineeringCandidate[];
  worktreeGc: WorktreeGcEvaluationResult;
  osdkPlan: OrgOsdkDijkstraPlanResult;
  metrics: {
    worktreeCount: number;
    worktreeCap: number;
    worktreeCapExceeded: boolean;
    failingCiPrCount: number;
    readyDeployCount: number;
    mergeablePrCount: number;
    osdkMigrationGapCount: number;
  };
}

const CONSTRAINT_TIER_ORDER: Record<EngineeringConstraintKind, number> = {
  "worktree-cap-breach": 1,
  "failing-ci-remediation": 2,
  "ready-deploy-verification": 3,
  "mergeable-pr": 4,
  "osdk-migration": 5,
  "wait-only": 6,
  idle: 7,
};

/**
 * Combines local worktree cap pressure, open PRs, pending zero-.sh deploys, and
 * cross-org OSDK adoption gaps using:
 *   1. TOC Single Active Constraint priority:
 *      worktree cap breach > failing CI / PR remediation > ready OSDK deploy > mergeable PR > OSDK migration > wait-only
 *   2. Dijkstra shortest-expected-delay ranking within each TOC tier
 *   3. Fail-closed pruning of external orgs, .sh deploy scripts, and dirty/active worktrees
 * Always returns requiresHumanDecision: false so Syachi UI and itonami-agent act deterministically.
 */
export function planNextEngineeringStep(
  input: PlanNextEngineeringStepInput,
): NextEngineeringStepPlan {
  const worktrees = input.worktrees ?? [];
  const openPrs = input.openPrs ?? [];
  const pendingDeploys = input.pendingDeploys ?? [];
  const osdkAdoption = input.osdkAdoption ?? [];
  const prunedItems: PrunedEngineeringCandidate[] = [];
  const candidates: PlannedEngineeringAction[] = [];

  // 1. Evaluate Worktree Cap & Clean Reclaim Candidates (Tier 1)
  const worktreeGc = evaluateWorktreeGcPlan(worktrees, {
    hostId: input.hostId,
    worktreeCap: input.worktreeCap ?? DEFAULT_WORKTREE_CAP,
  });

  if (worktreeGc.capExceeded) {
    for (const wt of worktrees) {
      if (wt.state === "reclaimed") continue;
      if (input.hostId && wt.hostId !== input.hostId) continue;
      const check = validateWorktreeReclaim(wt);
      if (!check.ok) {
        prunedItems.push({
          id: wt.worktreeId,
          category: "worktree",
          reasonCode: check.code,
          reason: check.reasons.join(" "),
        });
      }
    }
    for (const cand of worktreeGc.candidates) {
      candidates.push({
        actionId: `wt-reclaim:${cand.worktreeId}`,
        kind: "reclaim-worktree",
        constraint: "worktree-cap-breach",
        tier: CONSTRAINT_TIER_ORDER["worktree-cap-breach"],
        targetId: cand.worktreeId,
        repoId: cand.repoId,
        org: extractOrgFromRepo(cand.repoId),
        osdkActionApiName: "record-worktree-action",
        summary: `Reclaim clean worktree ${cand.worktreeId} (${cand.branchName}, ${cand.diskKiB} KiB) to relieve TOC worktree cap (${worktreeGc.totalWorktrees}/${worktreeGc.worktreeCap})`,
        expectedDelayMs: cand.expectedGcDelayMs,
        rationale: `TOC Tier 1 constraint: local worktrees (${worktreeGc.totalWorktrees}) exceed cap (${worktreeGc.worktreeCap}) by ${worktreeGc.overCapBy}.`,
        parameters: {
          worktreeId: cand.worktreeId,
          lastAction: "reclaim",
          state: "reclaimed",
          gcEligibility: "reclaimed",
        },
      });
    }
  }

  // 2. Evaluate Open PRs under autonomous-pr-policy-v1 (Tier 2 remediation, Tier 4 mergeable)
  let failingCiPrCount = 0;
  let mergeablePrCount = 0;

  for (const pr of openPrs) {
    const evalRes = evaluatePrAutonomyPolicy(pr);
    if (evalRes.disposition === "deny-external") {
      prunedItems.push({
        id: pr.prId,
        category: "pr",
        reasonCode: "SCOPE_EXCLUSION_EXTERNAL_ORG",
        reason: evalRes.rationale,
      });
      continue;
    }

    if (evalRes.disposition === "auto-remediate") {
      failingCiPrCount += 1;
      candidates.push({
        actionId: `pr-remediate:${pr.prId}`,
        kind: "remediate-pr",
        constraint: "failing-ci-remediation",
        tier: CONSTRAINT_TIER_ORDER["failing-ci-remediation"],
        targetId: pr.prId,
        repoId: pr.repoId,
        org: evalRes.org,
        osdkActionApiName: "evaluate-pr-autonomy",
        summary: `Autonomously remediate ${pr.prId} (${evalRes.matchedRule}: ${evalRes.disposition})`,
        expectedDelayMs: evalRes.expectedDelayMs,
        rationale: evalRes.rationale,
        parameters: {
          prId: pr.prId,
          repoId: pr.repoId,
          org: evalRes.org,
          matchedRule: evalRes.matchedRule,
          disposition: evalRes.disposition,
          requiresHumanDecision: false,
        },
      });
    } else if (
      evalRes.disposition === "auto-merge" ||
      evalRes.disposition === "auto-undraft-and-merge"
    ) {
      mergeablePrCount += 1;
      const isUndraft = evalRes.disposition === "auto-undraft-and-merge";
      candidates.push({
        actionId: `pr-merge:${pr.prId}`,
        kind: isUndraft ? "undraft-and-merge-pr" : "merge-pr",
        constraint: "mergeable-pr",
        tier: CONSTRAINT_TIER_ORDER["mergeable-pr"],
        targetId: pr.prId,
        repoId: pr.repoId,
        org: evalRes.org,
        osdkActionApiName: "evaluate-pr-autonomy",
        summary: `${isUndraft ? "Undraft and squash-merge" : "Squash-merge"} owned green PR ${pr.prId} (${evalRes.matchedRule})`,
        expectedDelayMs: evalRes.expectedDelayMs,
        rationale: evalRes.rationale,
        parameters: {
          prId: pr.prId,
          repoId: pr.repoId,
          org: evalRes.org,
          matchedRule: evalRes.matchedRule,
          disposition: evalRes.disposition,
          requiresHumanDecision: false,
        },
      });
    } else {
      prunedItems.push({
        id: pr.prId,
        category: "pr",
        reasonCode: evalRes.disposition.toUpperCase().replace(/-/g, "_"),
        reason: evalRes.rationale,
      });
    }
  }

  // 3. Evaluate Pending Deploys (Tier 3 — strictly zero-.sh osdk-typescript, owned orgs only)
  let readyDeployCount = 0;
  for (const dep of pendingDeploys) {
    if (dep.enabled === false) {
      prunedItems.push({
        id: dep.targetId,
        category: "deploy",
        reasonCode: "DEPLOY_TARGET_DISABLED",
        reason: `DeployPipelineTarget '${dep.targetId}' is disabled.`,
      });
      continue;
    }
    if (!isOwnedOrg(dep.org)) {
      prunedItems.push({
        id: dep.targetId,
        category: "deploy",
        reasonCode: "SCOPE_EXCLUSION_EXTERNAL_ORG",
        reason: `DeployPipelineTarget '${dep.targetId}' belongs to external org '${dep.org}'; denied fail-closed.`,
      });
      continue;
    }
    const execCheck = validateOsdkDeployExecutor(dep.executorKind, dep.entrypointPath);
    if (!execCheck.ok) {
      prunedItems.push({
        id: dep.targetId,
        category: "deploy",
        reasonCode: execCheck.code,
        reason: execCheck.reasons.join(" "),
      });
      continue;
    }
    if (dep.nextStage !== "precheck" && dep.nextStage !== "rolled-back" && !dep.precheckPassed) {
      prunedItems.push({
        id: dep.targetId,
        category: "deploy",
        reasonCode: "DEPLOY_PRECHECK_FAILED",
        reason: `DeployPipelineTarget '${dep.targetId}' cannot advance to '${dep.nextStage}' without passing precheck.`,
      });
      continue;
    }

    readyDeployCount += 1;
    const stageDefaultDelayMs: Record<DeployStage, number> = {
      precheck: 5_000,
      build: 20_000,
      verify: 10_000,
      deploy: 15_000,
      "live-readback": 6_000,
      completed: 2_000,
      "rolled-back": 8_000,
    };
    const expectedDelayMs = Math.max(
      MIN_EDGE_WEIGHT,
      dep.expectedDelayMs ?? stageDefaultDelayMs[dep.nextStage] ?? 12_000,
    );
    candidates.push({
      actionId: `deploy:${dep.targetId}:${dep.nextStage}`,
      kind: "execute-deploy-stage",
      constraint: "ready-deploy-verification",
      tier: CONSTRAINT_TIER_ORDER["ready-deploy-verification"],
      targetId: dep.targetId,
      repoId: dep.repoId,
      org: dep.org.toLowerCase(),
      osdkActionApiName: "execute-deploy-stage",
      summary: `Execute osdk-typescript deploy stage '${dep.nextStage}' for ${dep.targetId} (${dep.targetKind})`,
      expectedDelayMs,
      rationale: `TOC Tier 3 constraint: verified zero-.sh deploy target ready to advance stage '${dep.nextStage}'.`,
      parameters: {
        targetId: dep.targetId,
        stage: dep.nextStage,
        executorKind: DEPLOY_EXECUTOR_KIND,
        entrypointPath: dep.entrypointPath,
      },
    });
  }

  // 4. Evaluate Cross-Org OSDK Adoption Gaps (Tier 5)
  const osdkPlan = computeOrgOsdkMigrationPlan(osdkAdoption, {
    orgs: input.targetOrgs,
  });
  for (const extRepo of osdkPlan.excludedExternalRepos) {
    prunedItems.push({
      id: extRepo,
      category: "osdk-adoption",
      reasonCode: "SCOPE_EXCLUSION_EXTERNAL_ORG",
      reason: `Repository '${extRepo}' belongs to an excluded external org; omitted from OSDK migration plan.`,
    });
  }
  for (const mig of osdkPlan.migrationQueue) {
    candidates.push({
      actionId: `osdk-migrate:${mig.repoId}:${mig.nextStep}`,
      kind: "migrate-osdk-repo",
      constraint: "osdk-migration",
      tier: CONSTRAINT_TIER_ORDER["osdk-migration"],
      targetId: mig.repoId,
      repoId: mig.repoId,
      org: mig.org,
      osdkActionApiName: "upsert-org-osdk-adoption",
      summary: `Advance OSDK adoption on ${mig.repoId}: next step '${mig.nextStep}' (${mig.adoptionScorePct}% adopted)`,
      expectedDelayMs: mig.expectedMigrationDelayMs,
      rationale: `TOC Tier 5 OSDK migration (${osdkPlan.tocBottleneck}): shortest-expected-delay path [${mig.dijkstraPath.join(" -> ")}].`,
      parameters: {
        repoId: mig.repoId,
        org: mig.org,
        nextStep: mig.nextStep,
        missingSteps: mig.missingSteps,
      },
    });
  }

  // Deterministic TOC Tier -> Dijkstra Shortest-Expected-Delay ordering
  const rankedQueue: PlannedEngineeringAction[] = [...candidates].sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.expectedDelayMs !== b.expectedDelayMs) return a.expectedDelayMs - b.expectedDelayMs;
    return a.actionId.localeCompare(b.actionId);
  });

  const nextAction = rankedQueue[0] ?? null;
  const runnerUpAction = rankedQueue[1] ?? null;

  let activeConstraint: EngineeringConstraintKind = "idle";
  if (nextAction) {
    activeConstraint = nextAction.constraint;
  } else if (worktreeGc.capExceeded) {
    activeConstraint = "worktree-cap-breach";
  } else if (prunedItems.some((p) => p.category === "pr" && p.reasonCode.startsWith("AUTO_WAIT"))) {
    activeConstraint = "wait-only";
  }

  return {
    activeConstraint,
    requiresHumanDecision: false,
    nextAction,
    runnerUpAction,
    rankedQueue,
    prunedItems,
    worktreeGc,
    osdkPlan,
    metrics: {
      worktreeCount: worktreeGc.totalWorktrees,
      worktreeCap: worktreeGc.worktreeCap,
      worktreeCapExceeded: worktreeGc.capExceeded,
      failingCiPrCount,
      readyDeployCount,
      mergeablePrCount,
      osdkMigrationGapCount: osdkPlan.migrationQueue.length,
    },
  };
}
