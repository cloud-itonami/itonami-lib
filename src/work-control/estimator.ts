// Pure zero-dep isomorphic Reference-Class Estimator, Touch/Wait Flow Efficiency,
// CCPM Root-Sum-Square Project Buffer, and EWMA Telemetry Updater.
// Runs identically in Node, browsers, and Tauri WebViews.

export const WORK_CONTROL_STAGES = [
  "queued",
  "estimate",
  "plan",
  "implement",
  "test",
  "review",
  "ci",
  "merge",
  "done",
] as const;

export type WorkControlStage = (typeof WORK_CONTROL_STAGES)[number];
export type WorkItemStage = WorkControlStage | "canceled";

export const WAIT_CATEGORIES = [
  "queue",
  "setup",
  "llm",
  "tool",
  "human_approval",
  "review_queue",
  "ci_merge",
  "blocked",
] as const;

export type WaitCategory = (typeof WAIT_CATEGORIES)[number];

/** Categories that represent active value-adding Touch time rather than Wait time. */
export const TOUCH_CATEGORIES: ReadonlySet<WaitCategory> = new Set<WaitCategory>(["llm", "tool"]);

export const EWMA_ALPHA = 0.35;
export const MEASURED_SAMPLE_THRESHOLD = 5;
export const FAILURE_PENALTY_OK_DECAY = 0.65;
export const FAILURE_PENALTY_ZERO_THRESHOLD = 0.05;

export interface StageBaselineInput {
  taskClass: string;
  stage: WorkControlStage;
  railId?: string;
  modelId?: string;
  sampleCount: number;
  basis?: "prior" | "measured";
  p50TouchMs: number;
  p80TouchMs: number;
  p95TouchMs: number;
  p50WaitMs: number;
  p80WaitMs: number;
  p50Tokens: number;
  p80Tokens: number;
  reworkProbability: number;
  errorProbability: number;
}

export interface StageEstimate {
  stage: WorkControlStage;
  basis: "prior" | "measured";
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
}

export interface WorkItemStageEstimateSummary {
  taskClass: string;
  basis: "prior" | "measured";
  stages: StageEstimate[];
  totalP50TouchMs: number;
  totalP80TouchMs: number;
  totalP95TouchMs: number;
  totalP50WaitMs: number;
  totalP80WaitMs: number;
  ccpmProjectBufferMs: number;
  totalP50Tokens: number;
  totalP80Tokens: number;
  expectedFlowEfficiency: number;
}

export interface TouchWaitRecord {
  touchMs?: number;
  waitMs?: number;
  elapsedMs?: number;
  waitCategory?: WaitCategory;
}

export interface FlowEfficiencySummary {
  sumTouchMs: number;
  sumWaitMs: number;
  totalLeadTimeMs: number;
  flowEfficiency: number;
  dominantWaitCategory: string;
  waitBreakdown: Array<{
    category: string;
    waitMs: number;
    touchMs: number;
    sharePct: number;
  }>;
}

export interface EwmaTelemetryState {
  ewmaQueueWaitMs: number;
  ewmaTtftMs: number;
  ewmaTokPerSec: number;
  recentErrorRate: number;
  successCount: number;
  failurePenalty: number;
}

export interface EwmaObservation {
  outcome: "ok" | "failed" | "blocked";
  queueWaitMs?: number;
  ttftMs?: number;
  tokPerSec?: number;
  alpha?: number;
}

export interface EwmaUpdateResult extends EwmaTelemetryState {
  reliabilityBonus: number;
  recommendOpenBreaker: boolean;
}

/** Determine whether a waitCategory represents active Touch time or passive Wait time. */
export function isTouchCategory(category: WaitCategory): boolean {
  return TOUCH_CATEGORIES.has(category);
}

/**
 * Deterministic Touch vs Wait classifier for a stage transition or execution record.
 * Explicit non-negative touchMs/waitMs are honored; otherwise elapsedMs is classified
 * deterministically from waitCategory.
 */
export function classifyTouchAndWait(record: TouchWaitRecord): { touchMs: number; waitMs: number; category: WaitCategory } {
  const category: WaitCategory = record.waitCategory ?? "queue";
  const hasExplicitTouch = typeof record.touchMs === "number" && Number.isFinite(record.touchMs);
  const hasExplicitWait = typeof record.waitMs === "number" && Number.isFinite(record.waitMs);

  if (hasExplicitTouch || hasExplicitWait) {
    const touchMs = Math.max(0, hasExplicitTouch ? record.touchMs! : 0);
    const waitMs = Math.max(0, hasExplicitWait ? record.waitMs! : 0);
    return { touchMs, waitMs, category };
  }

  const elapsed = Math.max(0, typeof record.elapsedMs === "number" && Number.isFinite(record.elapsedMs) ? record.elapsedMs : 0);
  if (isTouchCategory(category)) {
    return { touchMs: elapsed, waitMs: 0, category };
  }
  return { touchMs: 0, waitMs: elapsed, category };
}

/** Flow Efficiency: eta = sumTouchMs / (sumTouchMs + sumWaitMs). Returns 0 if total is 0. */
export function computeFlowEfficiency(sumTouchMs: number, sumWaitMs: number): number {
  const touch = Math.max(0, Number.isFinite(sumTouchMs) ? sumTouchMs : 0);
  const wait = Math.max(0, Number.isFinite(sumWaitMs) ? sumWaitMs : 0);
  const total = touch + wait;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(1, touch / total));
}

/** Aggregate Touch vs Wait and Flow Efficiency across stage transitions. */
export function aggregateFlowEfficiency(records: readonly TouchWaitRecord[]): FlowEfficiencySummary {
  let sumTouchMs = 0;
  let sumWaitMs = 0;
  const byCategory = new Map<string, { waitMs: number; touchMs: number }>();

  for (const rec of records) {
    const { touchMs, waitMs, category } = classifyTouchAndWait(rec);
    sumTouchMs += touchMs;
    sumWaitMs += waitMs;
    const prev = byCategory.get(category) ?? { waitMs: 0, touchMs: 0 };
    prev.waitMs += waitMs;
    prev.touchMs += touchMs;
    byCategory.set(category, prev);
  }

  const totalLeadTimeMs = sumTouchMs + sumWaitMs;
  const flowEfficiency = computeFlowEfficiency(sumTouchMs, sumWaitMs);

  let dominantWaitCategory = "none";
  let dominantWaitMs = -1;
  const waitBreakdown = [...byCategory.entries()]
    .map(([category, agg]) => {
      if (agg.waitMs > dominantWaitMs && agg.waitMs > 0) {
        dominantWaitMs = agg.waitMs;
        dominantWaitCategory = category;
      }
      return {
        category,
        waitMs: agg.waitMs,
        touchMs: agg.touchMs,
        sharePct: sumWaitMs > 0 ? (agg.waitMs / sumWaitMs) * 100 : 0,
      };
    })
    .sort((a, b) => b.waitMs - a.waitMs || a.category.localeCompare(b.category));

  return {
    sumTouchMs,
    sumWaitMs,
    totalLeadTimeMs,
    flowEfficiency,
    dominantWaitCategory,
    waitBreakdown,
  };
}

/** Deterministic linear-interpolated percentile helper over numeric samples. */
export function computePercentile(samples: readonly number[], p: number): number {
  const valid = samples.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (valid.length === 0) return 0;
  if (valid.length === 1) return valid[0];
  const clampedP = Math.max(0, Math.min(1, p));
  const idx = clampedP * (valid.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return valid[lo];
  const frac = idx - lo;
  return valid[lo] + (valid[hi] - valid[lo]) * frac;
}

/** Reference-class basis rule: "prior" when sampleCount < 5, "measured" when sampleCount >= 5. */
export function classifyEstimateBasis(sampleCount: number): "prior" | "measured" {
  return sampleCount >= MEASURED_SAMPLE_THRESHOLD ? "measured" : "prior";
}

/**
 * CCPM Root-Sum-Square Project Buffer:
 *   B = sqrt(sum_i (max(0, p80_i - p50_i))^2)
 */
export function computeCcpmProjectBufferMs(stages: ReadonlyArray<{ p50TouchMs: number; p80TouchMs: number }>): number {
  let sumSq = 0;
  for (const s of stages) {
    const spread = Math.max(0, (Number.isFinite(s.p80TouchMs) ? s.p80TouchMs : 0) - (Number.isFinite(s.p50TouchMs) ? s.p50TouchMs : 0));
    sumSq += spread * spread;
  }
  return Math.sqrt(sumSq);
}

const DEFAULT_STAGE_PRIORS: Record<WorkControlStage, Omit<StageEstimate, "stage" | "basis" | "sampleCount">> = {
  queued: {
    p50TouchMs: 0,
    p80TouchMs: 0,
    p95TouchMs: 0,
    p50WaitMs: 15_000,
    p80WaitMs: 45_000,
    p50Tokens: 0,
    p80Tokens: 0,
    reworkProbability: 0,
    errorProbability: 0,
  },
  estimate: {
    p50TouchMs: 10_000,
    p80TouchMs: 20_000,
    p95TouchMs: 35_000,
    p50WaitMs: 5_000,
    p80WaitMs: 15_000,
    p50Tokens: 2_500,
    p80Tokens: 4_500,
    reworkProbability: 0.02,
    errorProbability: 0.01,
  },
  plan: {
    p50TouchMs: 25_000,
    p80TouchMs: 45_000,
    p95TouchMs: 75_000,
    p50WaitMs: 10_000,
    p80WaitMs: 25_000,
    p50Tokens: 8_000,
    p80Tokens: 14_000,
    reworkProbability: 0.05,
    errorProbability: 0.02,
  },
  implement: {
    p50TouchMs: 90_000,
    p80TouchMs: 180_000,
    p95TouchMs: 300_000,
    p50WaitMs: 15_000,
    p80WaitMs: 45_000,
    p50Tokens: 32_000,
    p80Tokens: 56_000,
    reworkProbability: 0.15,
    errorProbability: 0.05,
  },
  test: {
    p50TouchMs: 35_000,
    p80TouchMs: 70_000,
    p95TouchMs: 120_000,
    p50WaitMs: 10_000,
    p80WaitMs: 30_000,
    p50Tokens: 10_000,
    p80Tokens: 18_000,
    reworkProbability: 0.12,
    errorProbability: 0.04,
  },
  review: {
    p50TouchMs: 20_000,
    p80TouchMs: 40_000,
    p95TouchMs: 65_000,
    p50WaitMs: 30_000,
    p80WaitMs: 90_000,
    p50Tokens: 12_000,
    p80Tokens: 20_000,
    reworkProbability: 0.10,
    errorProbability: 0.02,
  },
  ci: {
    p50TouchMs: 45_000,
    p80TouchMs: 90_000,
    p95TouchMs: 150_000,
    p50WaitMs: 25_000,
    p80WaitMs: 75_000,
    p50Tokens: 2_000,
    p80Tokens: 4_000,
    reworkProbability: 0.08,
    errorProbability: 0.03,
  },
  merge: {
    p50TouchMs: 5_000,
    p80TouchMs: 12_000,
    p95TouchMs: 20_000,
    p50WaitMs: 15_000,
    p80WaitMs: 45_000,
    p50Tokens: 1_000,
    p80Tokens: 2_000,
    reworkProbability: 0.02,
    errorProbability: 0.01,
  },
  done: {
    p50TouchMs: 0,
    p80TouchMs: 0,
    p95TouchMs: 0,
    p50WaitMs: 0,
    p80WaitMs: 0,
    p50Tokens: 0,
    p80Tokens: 0,
    reworkProbability: 0,
    errorProbability: 0,
  },
};

const TASK_CLASS_MULTIPLIER: Record<string, number> = {
  trivial: 0.4,
  bugfix: 0.85,
  docs: 0.5,
  ops: 0.75,
  review: 0.6,
  feature: 1.0,
  refactor: 1.25,
  architecture: 1.6,
};

export function defaultStagePrior(taskClass: string, stage: WorkControlStage): StageEstimate {
  const base = DEFAULT_STAGE_PRIORS[stage] ?? DEFAULT_STAGE_PRIORS.implement;
  const mult = TASK_CLASS_MULTIPLIER[taskClass.toLowerCase()] ?? 1.0;
  return {
    stage,
    basis: "prior",
    sampleCount: 0,
    p50TouchMs: Math.round(base.p50TouchMs * mult),
    p80TouchMs: Math.round(base.p80TouchMs * mult),
    p95TouchMs: Math.round(base.p95TouchMs * mult),
    p50WaitMs: Math.round(base.p50WaitMs * mult),
    p80WaitMs: Math.round(base.p80WaitMs * mult),
    p50Tokens: Math.round(base.p50Tokens * mult),
    p80Tokens: Math.round(base.p80Tokens * mult),
    reworkProbability: base.reworkProbability,
    errorProbability: base.errorProbability,
  };
}

/**
 * Estimate all stages from `currentStage` through `done` using matching
 * StageEstimateBaseline rows (falling back to reference-class priors when absent
 * or when sampleCount < 5).
 */
export function estimateWorkItemLifecycle(options: {
  taskClass: string;
  currentStage?: WorkItemStage;
  baselines?: readonly StageBaselineInput[];
  scopeMultiplier?: number;
}): WorkItemStageEstimateSummary {
  const { taskClass, baselines = [] } = options;
  const startIdx =
    options.currentStage && options.currentStage !== "canceled"
      ? Math.max(0, WORK_CONTROL_STAGES.indexOf(options.currentStage))
      : 0;
  const remainingStages =
    options.currentStage === "canceled" ? ([] as WorkControlStage[]) : WORK_CONTROL_STAGES.slice(startIdx);
  const scopeScale =
    typeof options.scopeMultiplier === "number" && Number.isFinite(options.scopeMultiplier) && options.scopeMultiplier > 0
      ? options.scopeMultiplier
      : 1.0;

  const byStage = new Map<WorkControlStage, StageBaselineInput>();
  for (const b of baselines) {
    if (b.taskClass !== taskClass) continue;
    const prev = byStage.get(b.stage);
    if (!prev || b.sampleCount > prev.sampleCount) {
      byStage.set(b.stage, b);
    }
  }

  const stages: StageEstimate[] = remainingStages.map((stage) => {
    const matched = byStage.get(stage);
    if (matched) {
      const basis = classifyEstimateBasis(matched.sampleCount);
      return {
        stage,
        basis,
        sampleCount: matched.sampleCount,
        p50TouchMs: matched.p50TouchMs * scopeScale,
        p80TouchMs: matched.p80TouchMs * scopeScale,
        p95TouchMs: matched.p95TouchMs * scopeScale,
        p50WaitMs: matched.p50WaitMs,
        p80WaitMs: matched.p80WaitMs,
        p50Tokens: matched.p50Tokens * scopeScale,
        p80Tokens: matched.p80Tokens * scopeScale,
        reworkProbability: matched.reworkProbability,
        errorProbability: matched.errorProbability,
      };
    }
    const prior = defaultStagePrior(taskClass, stage);
    return {
      ...prior,
      p50TouchMs: prior.p50TouchMs * scopeScale,
      p80TouchMs: prior.p80TouchMs * scopeScale,
      p95TouchMs: prior.p95TouchMs * scopeScale,
      p50Tokens: prior.p50Tokens * scopeScale,
      p80Tokens: prior.p80Tokens * scopeScale,
    };
  });

  let totalP50TouchMs = 0;
  let totalP80TouchMs = 0;
  let totalP95TouchMs = 0;
  let totalP50WaitMs = 0;
  let totalP80WaitMs = 0;
  let totalP50Tokens = 0;
  let totalP80Tokens = 0;

  for (const s of stages) {
    totalP50TouchMs += s.p50TouchMs;
    totalP80TouchMs += s.p80TouchMs;
    totalP95TouchMs += s.p95TouchMs;
    totalP50WaitMs += s.p50WaitMs;
    totalP80WaitMs += s.p80WaitMs;
    totalP50Tokens += s.p50Tokens;
    totalP80Tokens += s.p80Tokens;
  }

  const ccpmProjectBufferMs = computeCcpmProjectBufferMs(stages);
  const expectedFlowEfficiency = computeFlowEfficiency(totalP50TouchMs, totalP50WaitMs);
  const activeStages = stages.filter((s) => s.stage !== "queued" && s.stage !== "done");
  const basis: "prior" | "measured" =
    activeStages.length > 0 && activeStages.every((s) => s.basis === "measured") ? "measured" : "prior";

  return {
    taskClass,
    basis,
    stages,
    totalP50TouchMs,
    totalP80TouchMs,
    totalP95TouchMs,
    totalP50WaitMs,
    totalP80WaitMs,
    ccpmProjectBufferMs,
    totalP50Tokens,
    totalP80Tokens,
    expectedFlowEfficiency,
  };
}

/** Pure EWMA step with alpha = 0.35 default. */
export function ewmaStep(previous: number, observed: number, alpha = EWMA_ALPHA): number {
  const a = Math.max(0, Math.min(1, alpha));
  if (!Number.isFinite(previous) || previous <= 0) return Math.max(0, observed);
  if (!Number.isFinite(observed)) return Math.max(0, previous);
  return a * observed + (1 - a) * previous;
}

/**
 * Reliability bonus: min(0.35 * base, 0.12 * ln(1 + successes)).
 */
export function computeReliabilityBonus(base: number, successes: number): number {
  const safeBase = Math.max(0, Number.isFinite(base) ? base : 0);
  const safeSuccesses = Math.max(0, Number.isFinite(successes) ? successes : 0);
  return Math.min(0.35 * safeBase, 0.12 * Math.log(1 + safeSuccesses));
}

/**
 * Empirical EWMA rail telemetry update:
 * - alpha = 0.35
 * - reliability bonus = min(0.35 * base, 0.12 * ln(1 + successes))
 * - failure penalty decays by 0.65 on `ok` and zeros below 0.05
 * - escalates on `failed` and escalates sharply on `blocked`
 */
export function updateEwmaTelemetry(
  previous: EwmaTelemetryState,
  observation: EwmaObservation,
  reliabilityBase = 1,
): EwmaUpdateResult {
  const alpha = observation.alpha ?? EWMA_ALPHA;
  const ewmaQueueWaitMs =
    observation.queueWaitMs !== undefined
      ? ewmaStep(previous.ewmaQueueWaitMs, Math.max(0, observation.queueWaitMs), alpha)
      : previous.ewmaQueueWaitMs;
  const ewmaTtftMs =
    observation.ttftMs !== undefined
      ? ewmaStep(previous.ewmaTtftMs, Math.max(0, observation.ttftMs), alpha)
      : previous.ewmaTtftMs;
  const ewmaTokPerSec =
    observation.tokPerSec !== undefined
      ? ewmaStep(previous.ewmaTokPerSec, Math.max(0, observation.tokPerSec), alpha)
      : previous.ewmaTokPerSec;

  const prevErrorRate = Math.max(0, Math.min(1, Number.isFinite(previous.recentErrorRate) ? previous.recentErrorRate : 0));
  const prevPenalty = Math.max(0, Number.isFinite(previous.failurePenalty) ? previous.failurePenalty : 0);
  const prevSuccesses = Math.max(0, Math.floor(previous.successCount || 0));

  let successCount = prevSuccesses;
  let failurePenalty = prevPenalty;
  let recentErrorRate = prevErrorRate;
  let recommendOpenBreaker = false;

  if (observation.outcome === "ok") {
    successCount = prevSuccesses + 1;
    const decayed = prevPenalty * FAILURE_PENALTY_OK_DECAY;
    failurePenalty = decayed < FAILURE_PENALTY_ZERO_THRESHOLD ? 0 : decayed;
    recentErrorRate = (1 - alpha) * prevErrorRate;
  } else if (observation.outcome === "failed") {
    failurePenalty = Math.max(1.0, prevPenalty * 1.5 + 1.0);
    recentErrorRate = alpha * 1 + (1 - alpha) * prevErrorRate;
    recommendOpenBreaker = recentErrorRate >= 0.5 || failurePenalty >= 4.0;
  } else {
    // blocked: sharper escalation and immediate breaker recommendation
    failurePenalty = Math.max(2.0, prevPenalty * 1.75 + 2.0);
    recentErrorRate = alpha * 1 + (1 - alpha) * prevErrorRate;
    recommendOpenBreaker = true;
  }

  const reliabilityBonus = computeReliabilityBonus(reliabilityBase, successCount);

  return {
    ewmaQueueWaitMs,
    ewmaTtftMs,
    ewmaTokPerSec,
    recentErrorRate: Math.max(0, Math.min(1, recentErrorRate)),
    successCount,
    failurePenalty,
    reliabilityBonus,
    recommendOpenBreaker,
  };
}
