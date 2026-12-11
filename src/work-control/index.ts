// @itonami/series-app/work-control: Canonical Syachi/Itonami TOC + Dijkstra Agent Work-Control OSDK package.
// Exposes all 5 Palantir osdk-ts primitives ($Objects, $Interfaces, $Actions, $Queries, plus links
// on generated objects), pure zero-dep isomorphic TOC DBR / CCPM / EWMA / MIMO PID / Dijkstra + Yen k=2
// engines, an in-process Foundry v2 host with sealed-only PII and L4-owner fail-closed invariants,
// AWAI-4380 action-path runners, and CLI helpers.

export {
  $Actions,
  $Interfaces,
  $Objects,
  $Queries,
  $osdkMetadata,
  AwaiVmExecutionPlaneRecord,
  AwaiVmExecutionPolicy,
  ComputeNode,
  ConstrainedResource,
  DeliveryStageRun,
  DeployExecutionReceipt,
  DeployPipelineTarget,
  ExecutionRun,
  InferenceRail,
  OrgOsdkAdoptionRecord,
  PrGovernancePolicyRun,
  RoutingDecision,
  StageEstimateBaseline,
  StageTransition,
  TocConstraintDrum,
  VmDappDebugRun,
  WorkControlledEntity,
  WorkItem,
  WorkerProfile,
  WorktreeControlRecord,
  admitAndRouteWorkRun,
  completeExecutionRun,
  computeDijkstraWorkRoute,
  computeFlowEfficiencyReport,
  computeNextEngineeringPlan,
  computeOrgOsdkDijkstraPlan,
  decomposeWorkItem,
  estimateAndGateWorkItem,
  estimateWorkItemStages,
  evaluateExecutionPlaneCompliance,
  evaluatePrAutonomy,
  evaluateTocDrumAndBuffers,
  evaluateVmDappDebugHealth,
  evaluateWorktreeGc,
  executeDeployStage,
  rebalanceTocDrum,
  recordDeliveryStageRun,
  recordRoutingDecision,
  recordStageTransition,
  recordVmDappDebugRun,
  recordWorktreeAction,
  registerAwaiVmExecutionPlane,
  registerComputeNode,
  registerDeployTarget,
  registerWorkerProfile,
  updateRailAndNodeTelemetry,
  upsertAwaiVmExecutionPolicy,
  upsertOrgOsdkAdoption,
  upsertStageEstimateBaseline,
} from "../../.generated/work-control-sdk/index.js";

export { WORK_CONTROL_ONTOLOGY_IR_JSON } from "../../.generated/work-control-sdk/ontology-ir.js";
export { WORK_CONTROL_QUERY_TYPES } from "../../ontology/work-control-queries.ts";

export * from "./awai-vm-policy.ts";
export * from "./vm-dapp-debug.ts";
export * from "./estimator.ts";
export * from "./toc-dbr.ts";
export * from "./dijkstra.ts";
export * from "./delivery-control.ts";
export * from "./host.ts";
export * from "./runner.ts";
export * from "./cli.ts";
