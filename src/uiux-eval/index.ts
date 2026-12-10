// @itonami/series-app/uiux-eval: Canonical Cross-App Responsive & UIUX Evaluation OSDK package.
// Exposes all 5 Palantir osdk-ts primitives ($Objects, $Interfaces, $Actions, $Queries, plus links
// on generated objects), an in-process Foundry v2 host with sealed-only PII invariants,
// static + pluggable Playwright runtime evaluators, and CLI helpers.

export {
  $Actions,
  $Interfaces,
  $Objects,
  $Queries,
  $osdkMetadata,
  EvaluableUiApp,
  ItonamiUiApp,
  ResponsiveMeasurement,
  ResponsiveUiSurface,
  UiuxEvaluationRun,
  UiuxFinding,
  UiuxRule,
  UiuxSurface,
  ViewportProfile,
  certifyAppUiux,
  compareUiuxRegression,
  evaluateAppUiuxReadiness,
  listFailingResponsiveApps,
  recordResponsiveMeasurement,
  recordUiuxEvaluationRun,
  recordUiuxFinding,
  registerUiApp,
  registerUiSurface,
  registerUiuxRule,
  registerViewportProfile,
  resolveUiuxFinding,
  summarizeResponsiveMatrix,
  updateUiAppSummary,
  updateUiSurfaceSummary,
  waiveUiuxFinding,
} from "../../.generated/uiux-eval-sdk/index.js";

export { UIUX_EVAL_ONTOLOGY_IR_JSON } from "../../.generated/uiux-eval-sdk/ontology-ir.js";
export { UIUX_EVAL_QUERY_TYPES } from "../../ontology/uiux-eval-queries.ts";

export * from "./catalog.ts";
export * from "./queries.ts";
export * from "./host.ts";
export * from "./static-analyzer.ts";
export * from "./runtime-evaluator.ts";
export * from "./runner.ts";
export * from "./cli.ts";
