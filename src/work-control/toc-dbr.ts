// Pure zero-dep isomorphic Theory of Constraints (TOC) Drum-Buffer-Rope (DBR),
// Goldratt Thirds Buffer Management, Little's Law, Scope Ceiling Validator,
// Banker's Algorithm Atomic Multi-Resource Admission Checker, Acyclic WorkItem DAG
// Cycle Detector, and 3-Axis MIMO PID + 4-State Hysteresis Controller.
// Runs identically in Node, browsers, and Tauri WebViews.

export type BufferZone = "green" | "yellow" | "red";
export type AndonLevel = "green-ok" | "yellow-warn" | "red-stop";
export type DrumResourceType = "worker" | "rail" | "node" | "stage" | "approval";

export interface BufferEvaluation {
  bufferTargetMs: number;
  bufferRemainingMs: number;
  penetrationPct: number;
  zone: BufferZone;
  andonLevel: AndonLevel;
}

export interface TocDrumCandidate {
  drumId: string;
  resourceType: DrumResourceType;
  resourceId: string;
  wipCap: number;
  currentWip: number;
  bufferTargetMs: number;
  bufferRemainingMs: number;
  measuredThroughputPerHr: number;
  ropeReleaseOpen?: boolean;
}

export interface TocFiveFocusingSteps {
  step1Identify: string;
  step2Exploit: string;
  step3Subordinate: string;
  step4Elevate: string;
  step5PreventInertia: string;
}

export interface TocDrumSelection extends BufferEvaluation, TocFiveFocusingSteps {
  drumId: string;
  resourceType: DrumResourceType;
  resourceId: string;
  wipCap: number;
  currentWip: number;
  utilizationPct: number;
  ropeReleaseOpen: boolean;
  measuredThroughputPerHr: number;
}

export interface ScopeCeilingWorkItem {
  workItemId?: string;
  doneMeans: string;
  scopeScore: number;
  estimatedTouchMs: number;
  estimatedTokens: number;
}

export interface ScopeCeilingWorker {
  workerId: string;
  scopeCeilingScore: number;
  maxTouchMs: number;
  maxTokensPerRun: number;
  maxTurns: number;
}

export type ScopeCeilingValidationResult =
  | {
      ok: true;
      code: null;
      violations: [];
      recommendedChildCount: 1;
    }
  | {
      ok: false;
      code: "WORKER_SCOPE_TOO_LARGE";
      violations: string[];
      requiredSplitRange: { minChildren: 2; maxChildren: 10 };
      recommendedChildCount: number;
    };

export interface AtomicAdmissionInput {
  workItem: ScopeCeilingWorkItem & {
    workItemId: string;
    bufferColor: BufferZone;
  };
  drum: {
    drumId: string;
    wipCap: number;
    currentWip: number;
    andonLevel: AndonLevel;
    ropeReleaseOpen: boolean;
  } | null;
  worker:
    | (ScopeCeilingWorker & {
        wipLimit: number;
        activeWip: number;
        allowedRailsJson?: string;
        stopped: boolean;
        leaseExpiresAt?: string;
      })
    | null;
  node: {
    nodeId: string;
    trusted: boolean;
    activeRuns: number;
    maxRuns: number;
    pressureLevel: number;
  } | null;
  rail: {
    railId: string;
    nodeId?: string;
    isOptIn?: boolean;
    agentCapable: boolean;
    breakerOpenUntil?: string;
    concurrencyLimit: number;
    inFlightCount: number;
  } | null;
  leaseId: string;
  activeLeaseIds?: ReadonlySet<string>;
  nowIso?: string;
  requireWriteAllowed?: boolean;
  expediteRed?: boolean;
}

export interface AtomicAdmissionResult {
  admitted: boolean;
  failedChecks: string[];
  reasons: string[];
  resourceAvailability: {
    drum: boolean;
    worker: boolean;
    node: boolean;
    rail: boolean;
    lease: boolean;
  };
}

export interface WorkItemParentRef {
  workItemId: string;
  parentWorkItemId?: string;
}

export interface CycleDetectionResult {
  hasCycle: boolean;
  cyclePath: string[];
}

export type HysteresisState = "clear" | "armed" | "active" | "cooldown";
export type PidDirective =
  | "nominal"
  | "advisory-tune"
  | "compact-context"
  | "throttle-wip"
  | "jidoka-stop";

export interface PidAxisState {
  integral: number;
  lastError: number;
  lastOutput: number;
}

export interface MimoPidState {
  tokenEfficiency: PidAxisState;
  taskCycleTime: PidAxisState;
  qualityYield: PidAxisState;
  hysteresisState: HysteresisState;
  armedTicks: number;
  cooldownTicks: number;
}

export interface MimoPidMeasurements {
  /** 0..100 percent; setpoint = 75. */
  tokenEfficiencyPct: number;
  /** Seconds; setpoint = 300s. */
  taskCycleTimeSec: number;
  /** 0..100 percent; setpoint = 90%. */
  qualityYieldPct: number;
  /** Time step in seconds (default 60). */
  dtSec?: number;
  /** Optional Andon override from drum buffer evaluation. */
  andonLevel?: AndonLevel;
}

export interface MimoPidStepResult {
  nextState: MimoPidState;
  hysteresisState: HysteresisState;
  directive: PidDirective;
  severity: number;
  axes: {
    tokenEfficiency: { setpoint: 75; measured: number; error: number; output: number };
    taskCycleTime: { setpoint: 300; measured: number; error: number; output: number };
    qualityYield: { setpoint: 90; measured: number; error: number; output: number };
  };
}

export const PID_SETPOINTS = Object.freeze({
  tokenEfficiencyPct: 75,
  taskCycleTimeSec: 300,
  qualityYieldPct: 90,
});

/**
 * Standardized Goldratt thirds buffer penetration:
 *   0-33%   -> green (green-ok)
 *   >= 33%  -> yellow (yellow-warn)
 *   >= 67%  -> red (yellow-warn)
 *   >= 100% -> red + red-stop Andon
 */
export function evaluateGoldrattBuffer(bufferTargetMs: number, bufferRemainingMs: number): BufferEvaluation {
  const target = Math.max(0, Number.isFinite(bufferTargetMs) ? bufferTargetMs : 0);
  const remaining = Number.isFinite(bufferRemainingMs) ? bufferRemainingMs : 0;

  let penetrationPct: number;
  if (target <= 0) {
    penetrationPct = remaining <= 0 ? 100 : 0;
  } else {
    penetrationPct = Math.max(0, ((target - remaining) / target) * 100);
  }

  let zone: BufferZone;
  let andonLevel: AndonLevel;
  if (penetrationPct >= 100) {
    zone = "red";
    andonLevel = "red-stop";
  } else if (penetrationPct >= 67) {
    zone = "red";
    andonLevel = "yellow-warn";
  } else if (penetrationPct >= 33) {
    zone = "yellow";
    andonLevel = "yellow-warn";
  } else {
    zone = "green";
    andonLevel = "green-ok";
  }

  return {
    bufferTargetMs: target,
    bufferRemainingMs: remaining,
    penetrationPct,
    zone,
    andonLevel,
  };
}

/** Generate the canonical TOC 5 Focusing Steps for the active constraint drum. */
export function generateTocFiveFocusingSteps(drum: {
  drumId: string;
  resourceType: DrumResourceType;
  resourceId: string;
  wipCap: number;
  currentWip: number;
  zone: BufferZone;
  andonLevel: AndonLevel;
  penetrationPct: number;
  measuredThroughputPerHr: number;
}): TocFiveFocusingSteps {
  const utilPct = drum.wipCap > 0 ? Math.round((drum.currentWip / drum.wipCap) * 100) : 100;
  return {
    step1Identify: `Constraint drum ${drum.drumId} (${drum.resourceType}:${drum.resourceId}) at ${drum.currentWip}/${drum.wipCap} WIP (${utilPct}% utilization, ${drum.penetrationPct.toFixed(1)}% buffer penetration).`,
    step2Exploit: `Keep ${drum.resourceType}:${drum.resourceId} fed with scope-gated, non-rework work only; protect ${drum.zone.toUpperCase()} buffer (throughput ${drum.measuredThroughputPerHr.toFixed(2)}/hr).`,
    step3Subordinate:
      drum.andonLevel === "red-stop" || drum.currentWip >= drum.wipCap
        ? `Hold DBR rope closed for ${drum.drumId}; admit only red-expedite or recovery items until WIP < ${drum.wipCap}.`
        : `Pace upstream admissions to ${drum.drumId} WIP cap (${drum.wipCap}) and route non-constraint hops via shortest expected delay.`,
    step4Elevate:
      drum.zone === "red"
        ? `Elevate ${drum.resourceType}:${drum.resourceId} capacity (add parallel healthy rail/node or decompose oversized items) with owner approval if L4.`
        : `Monitor buffer trend; defer capacity elevation while ${drum.drumId} stays in ${drum.zone} zone.`,
    step5PreventInertia: `Re-evaluate all candidate drums after every completion or telemetry update so a shifted bottleneck is promoted immediately.`,
  };
}

/**
 * Single-Drum priority selector: picks the single highest-pressure bottleneck drum
 * by Andon severity, utilization, buffer penetration, then deterministic drumId.
 */
export function selectPrimaryTocDrum(candidates: readonly TocDrumCandidate[]): TocDrumSelection | null {
  if (candidates.length === 0) return null;

  const andonRank: Record<AndonLevel, number> = {
    "red-stop": 3,
    "yellow-warn": 2,
    "green-ok": 1,
  };

  const evaluated = candidates.map((c) => {
    const buf = evaluateGoldrattBuffer(c.bufferTargetMs, c.bufferRemainingMs);
    const utilizationPct = c.wipCap > 0 ? (c.currentWip / c.wipCap) * 100 : 100;
    const ropeReleaseOpen =
      buf.andonLevel === "red-stop"
        ? false
        : c.currentWip >= c.wipCap
          ? false
          : (c.ropeReleaseOpen ?? true);
    const steps = generateTocFiveFocusingSteps({
      drumId: c.drumId,
      resourceType: c.resourceType,
      resourceId: c.resourceId,
      wipCap: c.wipCap,
      currentWip: c.currentWip,
      zone: buf.zone,
      andonLevel: buf.andonLevel,
      penetrationPct: buf.penetrationPct,
      measuredThroughputPerHr: c.measuredThroughputPerHr,
    });
    return {
      drumId: c.drumId,
      resourceType: c.resourceType,
      resourceId: c.resourceId,
      wipCap: c.wipCap,
      currentWip: c.currentWip,
      utilizationPct,
      ropeReleaseOpen,
      measuredThroughputPerHr: c.measuredThroughputPerHr,
      ...buf,
      ...steps,
    };
  });

  evaluated.sort((a, b) => {
    const rDiff = andonRank[b.andonLevel] - andonRank[a.andonLevel];
    if (rDiff !== 0) return rDiff;
    if (b.utilizationPct !== a.utilizationPct) return b.utilizationPct - a.utilizationPct;
    if (b.penetrationPct !== a.penetrationPct) return b.penetrationPct - a.penetrationPct;
    return a.drumId.localeCompare(b.drumId);
  });

  return evaluated[0];
}

/**
 * Little's Law lead time in days:
 *   L = WIP / (throughput7d / 7)
 */
export function computeLittlesLawLeadTimeDays(wip: number, throughput7d: number): number {
  const safeWip = Math.max(0, Number.isFinite(wip) ? wip : 0);
  if (safeWip === 0) return 0;
  const safeThroughput = Number.isFinite(throughput7d) ? throughput7d : 0;
  if (safeThroughput <= 0) return Number.POSITIVE_INFINITY;
  const dailyRate = safeThroughput / 7;
  return safeWip / dailyRate;
}

/**
 * Scope Ceiling validator:
 * Ensures scopeScore <= scopeCeilingScore, estimatedTouchMs <= maxTouchMs,
 * estimatedTokens <= maxTokensPerRun, finite maxTurns > 0, and non-empty doneMeans.
 * Returns structured WORKER_SCOPE_TOO_LARGE requiring a 2..10 child split when exceeded.
 */
export function validateWorkerScopeCeiling(
  workItem: ScopeCeilingWorkItem,
  worker: ScopeCeilingWorker,
): ScopeCeilingValidationResult {
  const violations: string[] = [];
  let maxRatio = 1;

  if (typeof workItem.doneMeans !== "string" || workItem.doneMeans.trim().length === 0) {
    violations.push("doneMeans must be non-empty before admission.");
  }
  if (!Number.isFinite(worker.maxTurns) || worker.maxTurns <= 0) {
    violations.push(`worker ${worker.workerId} maxTurns must be finite and > 0 (got ${worker.maxTurns}).`);
  }
  if (!Number.isFinite(workItem.scopeScore) || workItem.scopeScore > worker.scopeCeilingScore) {
    violations.push(
      `scopeScore ${workItem.scopeScore} exceeds worker ${worker.workerId} scopeCeilingScore ${worker.scopeCeilingScore}.`,
    );
    if (worker.scopeCeilingScore > 0 && Number.isFinite(workItem.scopeScore)) {
      maxRatio = Math.max(maxRatio, workItem.scopeScore / worker.scopeCeilingScore);
    } else {
      maxRatio = Math.max(maxRatio, 2);
    }
  }
  if (!Number.isFinite(workItem.estimatedTouchMs) || workItem.estimatedTouchMs > worker.maxTouchMs) {
    violations.push(
      `estimatedTouchMs ${workItem.estimatedTouchMs} exceeds worker ${worker.workerId} maxTouchMs ${worker.maxTouchMs}.`,
    );
    if (worker.maxTouchMs > 0 && Number.isFinite(workItem.estimatedTouchMs)) {
      maxRatio = Math.max(maxRatio, workItem.estimatedTouchMs / worker.maxTouchMs);
    } else {
      maxRatio = Math.max(maxRatio, 2);
    }
  }
  if (!Number.isFinite(workItem.estimatedTokens) || workItem.estimatedTokens > worker.maxTokensPerRun) {
    violations.push(
      `estimatedTokens ${workItem.estimatedTokens} exceeds worker ${worker.workerId} maxTokensPerRun ${worker.maxTokensPerRun}.`,
    );
    if (worker.maxTokensPerRun > 0 && Number.isFinite(workItem.estimatedTokens)) {
      maxRatio = Math.max(maxRatio, workItem.estimatedTokens / worker.maxTokensPerRun);
    } else {
      maxRatio = Math.max(maxRatio, 2);
    }
  }

  if (violations.length > 0) {
    const recommendedChildCount = Math.min(10, Math.max(2, Math.ceil(maxRatio)));
    return {
      ok: false,
      code: "WORKER_SCOPE_TOO_LARGE",
      violations,
      requiredSplitRange: { minChildren: 2, maxChildren: 10 },
      recommendedChildCount,
    };
  }

  return {
    ok: true,
    code: null,
    violations: [],
    recommendedChildCount: 1,
  };
}

/** Parse allowedRailsJson safely; empty list / empty string means unrestricted. */
export function parseAllowedRailsJson(allowedRailsJson?: string): string[] {
  if (!allowedRailsJson || allowedRailsJson.trim().length === 0) return [];
  try {
    const parsed = JSON.parse(allowedRailsJson);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === "string" && x.length > 0);
    }
  } catch {
    // Malformed JSON fails closed by returning a sentinel that matches no real rail.
    return ["__INVALID_ALLOWED_RAILS_JSON__"];
  }
  return [];
}

/**
 * Banker's Algorithm-style atomic multi-resource admission checker.
 * Verifies drum + worker + node + rail + lease are ALL simultaneously available
 * before admitting a run.
 */
export function checkAtomicResourceAdmission(input: AtomicAdmissionInput): AtomicAdmissionResult {
  const nowMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();
  const failedChecks: string[] = [];
  const reasons: string[] = [];

  // 1. Drum + DBR Rope check
  let drumOk = true;
  if (!input.drum) {
    drumOk = false;
    failedChecks.push("drum");
    reasons.push("No TocConstraintDrum registered for admission.");
  } else {
    if (input.drum.andonLevel === "red-stop") {
      drumOk = false;
      reasons.push(`Drum ${input.drum.drumId} is in red-stop Andon state.`);
    }
    if (input.drum.currentWip >= input.drum.wipCap) {
      drumOk = false;
      reasons.push(`Drum ${input.drum.drumId} WIP cap saturated (${input.drum.currentWip}/${input.drum.wipCap}).`);
    }
    const expediteAllowed = Boolean(input.expediteRed && input.workItem.bufferColor === "red");
    if (!input.drum.ropeReleaseOpen && !expediteAllowed) {
      drumOk = false;
      reasons.push(`Drum ${input.drum.drumId} DBR rope is closed (non-expedite).`);
    }
    if (!drumOk) failedChecks.push("drum");
  }

  // 2. Worker capacity, stopped flag, scope ceiling, and lease expiry check
  let workerOk = true;
  if (!input.worker) {
    workerOk = false;
    failedChecks.push("worker");
    reasons.push("Target WorkerProfile does not exist.");
  } else {
    if (input.worker.stopped) {
      workerOk = false;
      reasons.push(`Worker ${input.worker.workerId} is stopped.`);
    }
    if (input.worker.activeWip >= input.worker.wipLimit) {
      workerOk = false;
      reasons.push(`Worker ${input.worker.workerId} WIP limit saturated (${input.worker.activeWip}/${input.worker.wipLimit}).`);
    }
    const scopeCheck = validateWorkerScopeCeiling(input.workItem, input.worker);
    if (!scopeCheck.ok) {
      workerOk = false;
      reasons.push(`${scopeCheck.code}: ${scopeCheck.violations.join(" ")}`);
    }
    if (input.worker.leaseExpiresAt) {
      const exp = Date.parse(input.worker.leaseExpiresAt);
      if (Number.isFinite(exp) && exp <= nowMs) {
        workerOk = false;
        reasons.push(`Worker ${input.worker.workerId} lease expired at ${input.worker.leaseExpiresAt}.`);
      }
    }
    if (!workerOk) failedChecks.push("worker");
  }

  // 3. ComputeNode capacity, pressure, and trust check
  let nodeOk = true;
  if (!input.node) {
    nodeOk = false;
    failedChecks.push("node");
    reasons.push("Target ComputeNode does not exist.");
  } else {
    if (input.node.activeRuns >= input.node.maxRuns) {
      nodeOk = false;
      reasons.push(`Node ${input.node.nodeId} activeRuns saturated (${input.node.activeRuns}/${input.node.maxRuns}).`);
    }
    if (input.node.pressureLevel >= 4) {
      nodeOk = false;
      reasons.push(`Node ${input.node.nodeId} pressureLevel ${input.node.pressureLevel} >= 4.`);
    }
    if (input.requireWriteAllowed && !input.node.trusted) {
      nodeOk = false;
      reasons.push(`Node ${input.node.nodeId} is untrusted for write-allowed execution.`);
    }
    if (!nodeOk) failedChecks.push("node");
  }

  // 4. InferenceRail capacity, circuit breaker, node affinity, capability, and worker allowlist check
  let railOk = true;
  if (!input.rail) {
    railOk = false;
    failedChecks.push("rail");
    reasons.push("Target InferenceRail does not exist.");
  } else {
    if (input.rail.inFlightCount >= input.rail.concurrencyLimit) {
      railOk = false;
      reasons.push(`Rail ${input.rail.railId} concurrency saturated (${input.rail.inFlightCount}/${input.rail.concurrencyLimit}).`);
    }
    if (input.rail.breakerOpenUntil) {
      const openUntil = Date.parse(input.rail.breakerOpenUntil);
      if (Number.isFinite(openUntil) && openUntil > nowMs) {
        railOk = false;
        reasons.push(`Rail ${input.rail.railId} circuit breaker open until ${input.rail.breakerOpenUntil}.`);
      }
    }
    if (input.node && input.rail.nodeId && input.rail.nodeId !== input.node.nodeId) {
      railOk = false;
      reasons.push(`Rail ${input.rail.railId} belongs to node ${input.rail.nodeId}, not ${input.node.nodeId}.`);
    }
    if (input.requireWriteAllowed && !input.rail.agentCapable) {
      railOk = false;
      reasons.push(`Rail ${input.rail.railId} is not agentCapable for write-allowed execution.`);
    }
    if (input.worker) {
      const allowed = parseAllowedRailsJson(input.worker.allowedRailsJson);
      if (allowed.length > 0 && !allowed.includes(input.rail.railId)) {
        railOk = false;
        reasons.push(`Rail ${input.rail.railId} is not permitted by worker ${input.worker.workerId} allowedRailsJson.`);
      }
    }
    if (!railOk) failedChecks.push("rail");
  }

  // 5. Lease uniqueness / validity check
  let leaseOk = true;
  if (typeof input.leaseId !== "string" || input.leaseId.trim().length === 0) {
    leaseOk = false;
    reasons.push("A non-empty leaseId is required for atomic run admission.");
  } else if (input.activeLeaseIds?.has(input.leaseId)) {
    leaseOk = false;
    reasons.push(`Lease ${input.leaseId} is already active on another ExecutionRun.`);
  }
  if (!leaseOk) failedChecks.push("lease");

  return {
    admitted: drumOk && workerOk && nodeOk && railOk && leaseOk,
    failedChecks,
    reasons,
    resourceAvailability: {
      drum: drumOk,
      worker: workerOk,
      node: nodeOk,
      rail: railOk,
      lease: leaseOk,
    },
  };
}

/**
 * Acyclic parentWorkItemId DAG cycle detector.
 * Returns hasCycle = true if linking candidateId -> candidateParentId creates a cycle.
 */
export function detectWorkItemCycle(
  existingItems: readonly WorkItemParentRef[],
  candidateId: string,
  candidateParentId?: string,
): CycleDetectionResult {
  if (!candidateParentId || candidateParentId.trim().length === 0) {
    return { hasCycle: false, cyclePath: [] };
  }
  if (candidateId === candidateParentId) {
    return { hasCycle: true, cyclePath: [candidateId, candidateParentId] };
  }

  const parentOf = new Map<string, string>();
  for (const item of existingItems) {
    if (item.parentWorkItemId && item.parentWorkItemId.trim().length > 0) {
      parentOf.set(item.workItemId, item.parentWorkItemId);
    }
  }
  parentOf.set(candidateId, candidateParentId);

  const visited = new Set<string>([candidateId]);
  const path = [candidateId];
  let curr: string | undefined = candidateParentId;

  while (curr) {
    path.push(curr);
    if (visited.has(curr)) {
      return { hasCycle: true, cyclePath: path };
    }
    visited.add(curr);
    curr = parentOf.get(curr);
  }

  return { hasCycle: false, cyclePath: [] };
}

/** Initial 3-axis MIMO PID state. */
export function createInitialMimoPidState(): MimoPidState {
  return {
    tokenEfficiency: { integral: 0, lastError: 0, lastOutput: 0 },
    taskCycleTime: { integral: 0, lastError: 0, lastOutput: 0 },
    qualityYield: { integral: 0, lastError: 0, lastOutput: 0 },
    hysteresisState: "clear",
    armedTicks: 0,
    cooldownTicks: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function stepPidAxis(
  prev: PidAxisState,
  error: number,
  dtSec: number,
  gains: { kp: number; ki: number; kd: number; integralClamp: number; outputClamp: number },
): PidAxisState {
  const safeDt = Math.max(1, Number.isFinite(dtSec) ? dtSec : 60);
  const rawIntegral = prev.integral + error * (safeDt / 60);
  const integral = clamp(rawIntegral, -gains.integralClamp, gains.integralClamp);
  const derivative = (error - prev.lastError) / (safeDt / 60);
  const rawOutput = gains.kp * error + gains.ki * integral + gains.kd * derivative;
  const lastOutput = clamp(rawOutput, -gains.outputClamp, gains.outputClamp);
  return {
    integral,
    lastError: error,
    lastOutput,
  };
}

/**
 * 3-axis MIMO PID controller with anti-windup clamping and 4-state hysteresis
 * (`clear | armed | active | cooldown`) emitting a control directive
 * (`nominal | advisory-tune | compact-context | throttle-wip | jidoka-stop`).
 */
export function stepMimoPidController(
  prevState: MimoPidState,
  measurements: MimoPidMeasurements,
): MimoPidStepResult {
  const dtSec = measurements.dtSec ?? 60;

  // Positive error means degraded performance relative to setpoint on every axis
  const tokError = PID_SETPOINTS.tokenEfficiencyPct - measurements.tokenEfficiencyPct;
  const cycleError =
    ((measurements.taskCycleTimeSec - PID_SETPOINTS.taskCycleTimeSec) / PID_SETPOINTS.taskCycleTimeSec) * 100;
  const qualityError = PID_SETPOINTS.qualityYieldPct - measurements.qualityYieldPct;

  const tokenEfficiency = stepPidAxis(prevState.tokenEfficiency, tokError, dtSec, {
    kp: 0.8,
    ki: 0.2,
    kd: 0.1,
    integralClamp: 50,
    outputClamp: 100,
  });
  const taskCycleTime = stepPidAxis(prevState.taskCycleTime, cycleError, dtSec, {
    kp: 0.7,
    ki: 0.18,
    kd: 0.12,
    integralClamp: 60,
    outputClamp: 100,
  });
  const qualityYield = stepPidAxis(prevState.qualityYield, qualityError, dtSec, {
    kp: 1.2,
    ki: 0.25,
    kd: 0.15,
    integralClamp: 40,
    outputClamp: 100,
  });

  const severity = Math.max(
    0,
    tokenEfficiency.lastOutput,
    taskCycleTime.lastOutput,
    qualityYield.lastOutput,
    measurements.andonLevel === "red-stop" ? 100 : 0,
  );

  // 4-state hysteresis thresholds
  const ARM_THRESHOLD = 12;
  const ACTIVE_THRESHOLD = 28;
  const RELEASE_THRESHOLD = 8;

  let hysteresisState: HysteresisState = prevState.hysteresisState;
  let armedTicks = prevState.armedTicks;
  let cooldownTicks = prevState.cooldownTicks;

  if (measurements.andonLevel === "red-stop" || severity >= 60) {
    hysteresisState = "active";
    armedTicks = 0;
    cooldownTicks = 0;
  } else {
    switch (prevState.hysteresisState) {
      case "clear": {
        if (severity >= ACTIVE_THRESHOLD) {
          hysteresisState = "armed";
          armedTicks = 1;
        } else if (severity >= ARM_THRESHOLD) {
          hysteresisState = "armed";
          armedTicks = 1;
        }
        break;
      }
      case "armed": {
        if (severity < RELEASE_THRESHOLD) {
          hysteresisState = "clear";
          armedTicks = 0;
        } else if (severity >= ACTIVE_THRESHOLD || armedTicks >= 2) {
          hysteresisState = "active";
          armedTicks = 0;
        } else {
          armedTicks += 1;
        }
        break;
      }
      case "active": {
        if (severity < RELEASE_THRESHOLD) {
          hysteresisState = "cooldown";
          cooldownTicks = 1;
        }
        break;
      }
      case "cooldown": {
        if (severity >= ACTIVE_THRESHOLD) {
          hysteresisState = "active";
          cooldownTicks = 0;
        } else if (severity < RELEASE_THRESHOLD) {
          if (cooldownTicks >= 2) {
            hysteresisState = "clear";
            cooldownTicks = 0;
          } else {
            cooldownTicks += 1;
          }
        }
        break;
      }
    }
  }

  let directive: PidDirective = "nominal";
  if (hysteresisState === "clear") {
    directive = "nominal";
  } else if (hysteresisState === "armed" || hysteresisState === "cooldown") {
    directive = "advisory-tune";
  } else {
    // hysteresisState === "active"
    if (
      measurements.andonLevel === "red-stop" ||
      qualityYield.lastOutput >= 35 ||
      measurements.qualityYieldPct < 60
    ) {
      directive = "jidoka-stop";
    } else if (taskCycleTime.lastOutput >= tokenEfficiency.lastOutput && taskCycleTime.lastOutput >= 20) {
      directive = "throttle-wip";
    } else if (tokenEfficiency.lastOutput >= 15) {
      directive = "compact-context";
    } else {
      directive = "advisory-tune";
    }
  }

  return {
    nextState: {
      tokenEfficiency,
      taskCycleTime,
      qualityYield,
      hysteresisState,
      armedTicks,
      cooldownTicks,
    },
    hysteresisState,
    directive,
    severity,
    axes: {
      tokenEfficiency: {
        setpoint: 75,
        measured: measurements.tokenEfficiencyPct,
        error: tokError,
        output: tokenEfficiency.lastOutput,
      },
      taskCycleTime: {
        setpoint: 300,
        measured: measurements.taskCycleTimeSec,
        error: cycleError,
        output: taskCycleTime.lastOutput,
      },
      qualityYield: {
        setpoint: 90,
        measured: measurements.qualityYieldPct,
        error: qualityError,
        output: qualityYield.lastOutput,
      },
    },
  };
}
