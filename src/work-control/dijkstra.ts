// Pure zero-dep isomorphic Shortest-Expected-Delay Dijkstra Router,
// BinaryMinHeap, dynamic edge weight model, fail-closed constraint pruning,
// and bounded Yen's k=2 runner-up failover path planner.
// Runs identically in Node, browsers, and Tauri WebViews.

import { computeReliabilityBonus } from "./estimator.ts";
import { parseAllowedRailsJson, validateWorkerScopeCeiling, type BufferZone } from "./toc-dbr.ts";

export const MIN_EDGE_WEIGHT = 0.01;

export interface WeightedEdge {
  from: string;
  to: string;
  weight: number;
  label?: string;
}

export interface ShortestPathResult {
  reachable: boolean;
  nodes: string[];
  edges: WeightedEdge[];
  totalWeight: number;
}

/** Binary min-heap keyed by numeric priority. */
export class BinaryMinHeap<T> {
  private readonly items: Array<{ key: number; value: T }> = [];

  get size(): number {
    return this.items.length;
  }

  isEmpty(): boolean {
    return this.items.length === 0;
  }

  peek(): { key: number; value: T } | undefined {
    return this.items[0];
  }

  push(key: number, value: T): void {
    this.items.push({ key, value });
    this.siftUp(this.items.length - 1);
  }

  pop(): { key: number; value: T } | undefined {
    if (this.items.length === 0) return undefined;
    const min = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return min;
  }

  private siftUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].key <= this.items[i].key) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[i];
      this.items[i] = tmp;
      i = parent;
    }
  }

  private siftDown(idx: number): void {
    let i = idx;
    const n = this.items.length;
    while (true) {
      const left = 2 * i + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && this.items[left].key < this.items[smallest].key) smallest = left;
      if (right < n && this.items[right].key < this.items[smallest].key) smallest = right;
      if (smallest === i) break;
      const tmp = this.items[i];
      this.items[i] = this.items[smallest];
      this.items[smallest] = tmp;
      i = smallest;
    }
  }
}

/**
 * Shortest-path Dijkstra over a directed non-negative graph using BinaryMinHeap.
 * Throws on negative edge weights (fail-closed non-negativity invariant).
 * Edges with weight === +Infinity or !Number.isFinite(weight) are pruned.
 */
export function runDijkstra(
  edges: readonly WeightedEdge[],
  source: string,
  target: string,
  options: {
    bannedNodes?: ReadonlySet<string>;
    bannedEdges?: ReadonlySet<string>;
  } = {},
): ShortestPathResult {
  const adjacency = new Map<string, WeightedEdge[]>();
  for (const edge of edges) {
    if (edge.weight < 0 || Number.isNaN(edge.weight)) {
      throw new RangeError(
        `Dijkstra requires non-negative edge weights; got ${edge.weight} on ${edge.from} -> ${edge.to}`,
      );
    }
    if (!Number.isFinite(edge.weight)) continue; // +Infinity pruned
    if (options.bannedNodes?.has(edge.from) || options.bannedNodes?.has(edge.to)) continue;
    if (options.bannedEdges?.has(`${edge.from}->${edge.to}`)) continue;
    const list = adjacency.get(edge.from);
    if (list) list.push(edge);
    else adjacency.set(edge.from, [edge]);
  }

  if (options.bannedNodes?.has(source) || options.bannedNodes?.has(target)) {
    return { reachable: false, nodes: [], edges: [], totalWeight: Number.POSITIVE_INFINITY };
  }

  if (source === target) {
    return { reachable: true, nodes: [source], edges: [], totalWeight: 0 };
  }

  const dist = new Map<string, number>([[source, 0]]);
  const prevNode = new Map<string, string>();
  const prevEdge = new Map<string, WeightedEdge>();
  const settled = new Set<string>();
  const heap = new BinaryMinHeap<string>();
  heap.push(0, source);

  while (!heap.isEmpty()) {
    const next = heap.pop()!;
    const u = next.value;
    if (settled.has(u)) continue;
    settled.add(u);
    if (u === target) break;

    const outgoing = adjacency.get(u) ?? [];
    for (const edge of outgoing) {
      if (settled.has(edge.to)) continue;
      const effectiveWeight = Math.max(MIN_EDGE_WEIGHT, edge.weight);
      const alt = next.key + effectiveWeight;
      const cur = dist.get(edge.to) ?? Number.POSITIVE_INFINITY;
      if (alt < cur) {
        dist.set(edge.to, alt);
        prevNode.set(edge.to, u);
        prevEdge.set(edge.to, { ...edge, weight: effectiveWeight });
        heap.push(alt, edge.to);
      }
    }
  }

  const totalWeight = dist.get(target);
  if (totalWeight === undefined || !Number.isFinite(totalWeight)) {
    return { reachable: false, nodes: [], edges: [], totalWeight: Number.POSITIVE_INFINITY };
  }

  const nodes: string[] = [];
  const pathEdges: WeightedEdge[] = [];
  let cur: string | undefined = target;
  while (cur !== undefined) {
    nodes.push(cur);
    const e = prevEdge.get(cur);
    if (e) pathEdges.push(e);
    cur = prevNode.get(cur);
  }
  nodes.reverse();
  pathEdges.reverse();

  return {
    reachable: true,
    nodes,
    edges: pathEdges,
    totalWeight,
  };
}

/**
 * Bounded Yen's k=2 runner-up shortest loopless path planner for instant failover.
 */
export function computeRunnerUpPath(
  edges: readonly WeightedEdge[],
  source: string,
  target: string,
  primaryPath?: ShortestPathResult,
): ShortestPathResult | null {
  const best = primaryPath ?? runDijkstra(edges, source, target);
  if (!best.reachable || best.nodes.length < 2) return null;

  const candidates: ShortestPathResult[] = [];
  const seenSignatures = new Set<string>([best.nodes.join("->")]);

  for (let i = 0; i < best.nodes.length - 1; i += 1) {
    const spurNode = best.nodes[i];
    const rootNodes = best.nodes.slice(0, i + 1);
    const rootEdges = best.edges.slice(0, i);
    const rootWeight = rootEdges.reduce((acc, e) => acc + e.weight, 0);

    const bannedNodes = new Set<string>(rootNodes.slice(0, -1));
    const bannedEdges = new Set<string>([`${best.nodes[i]}->${best.nodes[i + 1]}`]);

    const spur = runDijkstra(edges, spurNode, target, { bannedNodes, bannedEdges });
    if (!spur.reachable) continue;

    const totalNodes = [...rootNodes.slice(0, -1), ...spur.nodes];
    const sig = totalNodes.join("->");
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);

    candidates.push({
      reachable: true,
      nodes: totalNodes,
      edges: [...rootEdges, ...spur.edges],
      totalWeight: rootWeight + spur.totalWeight,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.totalWeight - b.totalWeight || a.nodes.join("->").localeCompare(b.nodes.join("->")));
  return candidates[0];
}

export interface RouteWorkItemInput {
  workItemId: string;
  doneMeans: string;
  scopeScore: number;
  estimatedTouchMs: number;
  estimatedWaitMs: number;
  estimatedTokens: number;
  bufferColor: BufferZone;
  reworkProbability?: number;
  errorProbability?: number;
}

export interface RouteWorkerInput {
  workerId: string;
  scopeCeilingScore: number;
  maxTouchMs: number;
  maxTokensPerRun: number;
  maxTurns: number;
  wipLimit: number;
  activeWip: number;
  allowedRailsJson?: string;
  stopped: boolean;
  leaseExpiresAt?: string;
}

export interface RouteNodeInput {
  nodeId: string;
  trusted: boolean;
  activeRuns: number;
  maxRuns: number;
  pressureLevel: number;
  memFreePct?: number;
  loadAvg1m?: number;
}

export interface RouteRailInput {
  railId: string;
  nodeId: string;
  isOptIn: boolean;
  agentCapable: boolean;
  breakerOpenUntil?: string;
  concurrencyLimit: number;
  inFlightCount: number;
  ewmaQueueWaitMs: number;
  ewmaTtftMs: number;
  ewmaTokPerSec: number;
  recentErrorRate: number;
  costPer1kTokensUsd: number;
  maxOutputCap?: number;
  successCount: number;
  failurePenalty: number;
}

export interface RouteDrumInput {
  drumId: string;
  zone: BufferZone;
  andonLevel: "green-ok" | "yellow-warn" | "red-stop";
  ropeReleaseOpen: boolean;
  wipCap: number;
  currentWip: number;
}

export interface DynamicEdgeWeightBreakdown {
  workerId: string;
  nodeId: string;
  railId: string;
  wQueueMs: number;
  tTouchMs: number;
  pErrRework: number;
  expectedReworkPenaltyMs: number;
  costPenaltyMs: number;
  reliabilityBonusMs: number;
  capacityPenaltyMs: number;
  totalDelayMs: number;
}

export interface WorkRouteCandidate {
  workerId: string;
  nodeId: string;
  railId: string;
  expectedWaitMs: number;
  expectedTouchMs: number;
  expectedReworkPenaltyMs: number;
  expectedTotalDelayMs: number;
  breakdown: DynamicEdgeWeightBreakdown;
}

export interface ComputeWorkRouteInput {
  workItem: RouteWorkItemInput;
  stage: string;
  workers: readonly RouteWorkerInput[];
  nodes: readonly RouteNodeInput[];
  rails: readonly RouteRailInput[];
  drum?: RouteDrumInput | null;
  nowIso?: string;
  requireWriteAllowed?: boolean;
  expediteRed?: boolean;
  /** Weight converting USD token cost into equivalent milliseconds (default 10000 ms/USD). */
  lambdaCostMsPerUsd?: number;
  /** Base retry backoff ms on error/rework (default 5000 ms). */
  retryBackoffMs?: number;
}

export interface ComputeWorkRouteResult {
  feasible: boolean;
  selected: WorkRouteCandidate | null;
  runnerUp: WorkRouteCandidate | null;
  drumBufferColor: BufferZone;
  edgeWeights: DynamicEdgeWeightBreakdown[];
  prunedReasons: string[];
}

/**
 * Compute dynamic Shortest-Expected-Delay edge weight:
 *   W_queue + T_touch + P_err_rework * (B_retry + T_rework) + lambda_cost * C_tok - R_ewma + Phi_cap
 * Always clamped at >= MIN_EDGE_WEIGHT (0.01) for non-negativity.
 */
export function computeDynamicRouteWeight(params: {
  workItem: RouteWorkItemInput;
  worker: RouteWorkerInput;
  node: RouteNodeInput;
  rail: RouteRailInput;
  lambdaCostMsPerUsd?: number;
  retryBackoffMs?: number;
}): DynamicEdgeWeightBreakdown {
  const { workItem, worker, node, rail } = params;
  const lambdaCost = params.lambdaCostMsPerUsd ?? 10_000;
  const retryBackoff = params.retryBackoffMs ?? 5_000;

  const workerQueueFactor = worker.wipLimit > 0 ? (worker.activeWip / worker.wipLimit) * 1_500 : 0;
  const nodeQueueFactor = node.maxRuns > 0 ? (node.activeRuns / node.maxRuns) * 1_500 : 0;
  const railQueueFactor = rail.concurrencyLimit > 0 ? (rail.inFlightCount / rail.concurrencyLimit) * 2_000 : 0;
  const wQueueMs = Math.max(0, rail.ewmaQueueWaitMs) + workerQueueFactor + nodeQueueFactor + railQueueFactor;

  const tokPerSec = rail.ewmaTokPerSec > 0 ? rail.ewmaTokPerSec : 40;
  const tokenGenMs = (Math.max(0, workItem.estimatedTokens) / tokPerSec) * 1_000;
  const baseTouch = Math.max(0, workItem.estimatedTouchMs);
  const tTouchMs = Math.max(0, rail.ewmaTtftMs) + (baseTouch > 0 ? 0.5 * baseTouch + 0.5 * tokenGenMs : tokenGenMs);

  const pErrRework = Math.max(
    0,
    Math.min(
      1,
      Math.max(0, rail.recentErrorRate) +
        Math.max(0, workItem.reworkProbability ?? 0.08) +
        Math.max(0, workItem.errorProbability ?? 0.02),
    ),
  );
  const expectedReworkPenaltyMs = pErrRework * (retryBackoff + tTouchMs);

  const cTokUsd = (Math.max(0, workItem.estimatedTokens) / 1_000) * Math.max(0, rail.costPer1kTokensUsd);
  const costPenaltyMs = lambdaCost * cTokUsd;

  const baseForBonus = wQueueMs + tTouchMs;
  // Scale reliability bonus proportionally to base delay while honoring min(0.35 * base, 0.12 * ln(1 + successes) * base)
  // and keeping raw unit bonus bounded by computeReliabilityBonus(baseForBonus, rail.successCount).
  const unitBonus = computeReliabilityBonus(1, rail.successCount);
  const reliabilityBonusMs = Math.min(0.35 * baseForBonus, unitBonus * baseForBonus);

  const pressurePenaltyMs = Math.max(0, node.pressureLevel) * 2_500;
  const failurePenaltyMs = Math.max(0, rail.failurePenalty) * 5_000;
  const capacityPenaltyMs = pressurePenaltyMs + failurePenaltyMs;

  const rawWeight =
    wQueueMs + tTouchMs + expectedReworkPenaltyMs + costPenaltyMs - reliabilityBonusMs + capacityPenaltyMs;
  const totalDelayMs = Math.max(MIN_EDGE_WEIGHT, rawWeight);

  return {
    workerId: worker.workerId,
    nodeId: node.nodeId,
    railId: rail.railId,
    wQueueMs,
    tTouchMs,
    pErrRework,
    expectedReworkPenaltyMs,
    costPenaltyMs,
    reliabilityBonusMs,
    capacityPenaltyMs,
    totalDelayMs,
  };
}

/**
 * Shortest-Expected-Delay Dijkstra + Yen's k=2 failover route planner with
 * fail-closed +Infinity pruning for stopped workers, scope ceiling violations,
 * open circuit breakers, node pressure >= 4, closed DBR rope (unless Red expedite),
 * requireWriteAllowed trust/agentCapable checks, and unauthorized edges.
 */
export function computeShortestWorkRoute(input: ComputeWorkRouteInput): ComputeWorkRouteResult {
  const nowMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();
  const prunedReasons: string[] = [];
  const drumBufferColor: BufferZone = input.drum?.zone ?? input.workItem.bufferColor ?? "green";

  // Global DBR rope / red-stop Andon gate
  if (input.drum) {
    if (input.drum.andonLevel === "red-stop") {
      prunedReasons.push(`drum:${input.drum.drumId}:red-stop`);
      return {
        feasible: false,
        selected: null,
        runnerUp: null,
        drumBufferColor,
        edgeWeights: [],
        prunedReasons,
      };
    }
    const expediteAllowed = Boolean(input.expediteRed && input.workItem.bufferColor === "red");
    if (!input.drum.ropeReleaseOpen && !expediteAllowed) {
      prunedReasons.push(`drum:${input.drum.drumId}:rope-closed`);
      return {
        feasible: false,
        selected: null,
        runnerUp: null,
        drumBufferColor,
        edgeWeights: [],
        prunedReasons,
      };
    }
    if (input.drum.currentWip >= input.drum.wipCap && !expediteAllowed) {
      prunedReasons.push(`drum:${input.drum.drumId}:wip-cap-saturated`);
      return {
        feasible: false,
        selected: null,
        runnerUp: null,
        drumBufferColor,
        edgeWeights: [],
        prunedReasons,
      };
    }
  }

  const START = "__START__";
  const TARGET = "__TARGET__";
  const edges: WeightedEdge[] = [];
  const candidateByRouteNode = new Map<string, WorkRouteCandidate>();
  const edgeWeights: DynamicEdgeWeightBreakdown[] = [];

  for (const worker of input.workers) {
    if (worker.stopped) {
      prunedReasons.push(`worker:${worker.workerId}:stopped`);
      continue;
    }
    if (worker.activeWip >= worker.wipLimit) {
      prunedReasons.push(`worker:${worker.workerId}:wip-limit`);
      continue;
    }
    if (worker.leaseExpiresAt) {
      const exp = Date.parse(worker.leaseExpiresAt);
      if (Number.isFinite(exp) && exp <= nowMs) {
        prunedReasons.push(`worker:${worker.workerId}:lease-expired`);
        continue;
      }
    }
    const scopeCheck = validateWorkerScopeCeiling(input.workItem, worker);
    if (!scopeCheck.ok) {
      prunedReasons.push(`worker:${worker.workerId}:${scopeCheck.code}`);
      continue;
    }

    const allowedRails = parseAllowedRailsJson(worker.allowedRailsJson);
    const workerNodeId = `w:${worker.workerId}`;
    edges.push({ from: START, to: workerNodeId, weight: MIN_EDGE_WEIGHT, label: worker.workerId });

    for (const node of input.nodes) {
      if (node.pressureLevel >= 4) {
        prunedReasons.push(`node:${node.nodeId}:pressure-${node.pressureLevel}`);
        continue;
      }
      if (node.activeRuns >= node.maxRuns) {
        prunedReasons.push(`node:${node.nodeId}:max-runs`);
        continue;
      }
      if (input.requireWriteAllowed && !node.trusted) {
        prunedReasons.push(`node:${node.nodeId}:untrusted-write`);
        continue;
      }

      const matchingRails = input.rails.filter((r) => !r.nodeId || r.nodeId === node.nodeId);
      for (const rail of matchingRails) {
        if (rail.inFlightCount >= rail.concurrencyLimit) {
          prunedReasons.push(`rail:${rail.railId}:concurrency-limit`);
          continue;
        }
        if (rail.breakerOpenUntil) {
          const openUntil = Date.parse(rail.breakerOpenUntil);
          if (Number.isFinite(openUntil) && openUntil > nowMs) {
            prunedReasons.push(`rail:${rail.railId}:breaker-open`);
            continue;
          }
        }
        if (input.requireWriteAllowed && !rail.agentCapable) {
          prunedReasons.push(`rail:${rail.railId}:not-agent-capable`);
          continue;
        }
        if (allowedRails.length > 0 && !allowedRails.includes(rail.railId)) {
          prunedReasons.push(`edge:${worker.workerId}->${rail.railId}:unauthorized-rail`);
          continue;
        }
        if (!rail.isOptIn) {
          prunedReasons.push(`rail:${rail.railId}:not-opt-in`);
          continue;
        }

        const breakdown = computeDynamicRouteWeight({
          workItem: input.workItem,
          worker,
          node,
          rail,
          lambdaCostMsPerUsd: input.lambdaCostMsPerUsd,
          retryBackoffMs: input.retryBackoffMs,
        });
        edgeWeights.push(breakdown);

        const routeNodeId = `r:${worker.workerId}|${node.nodeId}|${rail.railId}`;
        edges.push({
          from: workerNodeId,
          to: routeNodeId,
          weight: breakdown.totalDelayMs,
          label: `${node.nodeId}/${rail.railId}`,
        });
        edges.push({
          from: routeNodeId,
          to: TARGET,
          weight: MIN_EDGE_WEIGHT,
          label: "complete",
        });

        candidateByRouteNode.set(routeNodeId, {
          workerId: worker.workerId,
          nodeId: node.nodeId,
          railId: rail.railId,
          expectedWaitMs: breakdown.wQueueMs,
          expectedTouchMs: breakdown.tTouchMs,
          expectedReworkPenaltyMs: breakdown.expectedReworkPenaltyMs,
          expectedTotalDelayMs: breakdown.totalDelayMs,
          breakdown,
        });
      }
    }
  }

  const primary = runDijkstra(edges, START, TARGET);
  if (!primary.reachable) {
    return {
      feasible: false,
      selected: null,
      runnerUp: null,
      drumBufferColor,
      edgeWeights,
      prunedReasons: [...new Set(prunedReasons)].sort(),
    };
  }

  const extractCandidate = (path: ShortestPathResult | null): WorkRouteCandidate | null => {
    if (!path || !path.reachable) return null;
    for (const node of path.nodes) {
      const found = candidateByRouteNode.get(node);
      if (found) return found;
    }
    return null;
  };

  const selected = extractCandidate(primary);
  const runnerUpPath = computeRunnerUpPath(edges, START, TARGET, primary);
  const runnerUp = extractCandidate(runnerUpPath);

  return {
    feasible: selected !== null,
    selected,
    runnerUp,
    drumBufferColor,
    edgeWeights,
    prunedReasons: [...new Set(prunedReasons)].sort(),
  };
}
