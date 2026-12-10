// Canonical Foundry v2 QueryTypeV2 metadata for the UIUX Evaluation ontology.
// Shared between scripts/generate-sdk.ts (to generate typed $Queries in the OSDK)
// and src/uiux-eval/host.ts (to serve /queryTypes/{apiName} and /queries/{apiName}/execute).

export interface WireQueryDataType {
  type: string;
  subType?: WireQueryDataType;
  fields?: Array<{ name: string; fieldType: WireQueryDataType }>;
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
const arr = (subType: WireQueryDataType): WireQueryDataType => ({ type: "array", subType });
const struct = (fields: Array<{ name: string; fieldType: WireQueryDataType }>): WireQueryDataType => ({
  type: "struct",
  fields,
});

export const UIUX_EVAL_QUERY_TYPES: Record<string, WireQueryType> = {
  evaluateAppUiuxReadiness: {
    apiName: "evaluateAppUiuxReadiness",
    displayName: "Evaluate App UIUX Readiness",
    description:
      "Compute structured readiness verdict, category score breakdown (osdkReact, responsive, a11y, security), open blocking findings count, and compact + expanded responsive coverage for an app.",
    rid: "ri.function-registry.yataverse.function.itonami-uiux-eval.evaluateAppUiuxReadiness",
    version: "1.0.0",
    parameters: {
      appId: {
        description: "Primary key of the ItonamiUiApp to evaluate.",
        dataType: str(),
        required: true,
      },
    },
    output: struct([
      { name: "appId", fieldType: str() },
      { name: "latestRunId", fieldType: str() },
      { name: "verdict", fieldType: str() },
      { name: "readyForCertification", fieldType: bool() },
      { name: "overallScore", fieldType: int() },
      {
        name: "scores",
        fieldType: struct([
          { name: "osdkReact", fieldType: int() },
          { name: "responsive", fieldType: int() },
          { name: "a11y", fieldType: int() },
          { name: "security", fieldType: int() },
        ]),
      },
      { name: "openBlockingFindingsCount", fieldType: int() },
      { name: "openWarningFindingsCount", fieldType: int() },
      { name: "compactPassed", fieldType: bool() },
      { name: "expandedPassed", fieldType: bool() },
      { name: "compactAndExpandedCovered", fieldType: bool() },
      { name: "blockers", fieldType: arr(str()) },
    ]),
    typeReferences: {},
  },

  summarizeResponsiveMatrix: {
    apiName: "summarizeResponsiveMatrix",
    displayName: "Summarize Responsive Matrix",
    description:
      "Summarize per-viewport pass/fail responsive metrics (horizontal overflow, tap targets, contrast ratios, focus outlines, external requests, console errors) for a UiuxEvaluationRun.",
    rid: "ri.function-registry.yataverse.function.itonami-uiux-eval.summarizeResponsiveMatrix",
    version: "1.0.0",
    parameters: {
      runId: {
        description: "Primary key of the UiuxEvaluationRun.",
        dataType: str(),
        required: true,
      },
    },
    output: struct([
      { name: "runId", fieldType: str() },
      { name: "totalViewports", fieldType: int() },
      { name: "passedViewports", fieldType: int() },
      { name: "failedViewports", fieldType: int() },
      { name: "compactCovered", fieldType: bool() },
      { name: "expandedCovered", fieldType: bool() },
      { name: "allPassed", fieldType: bool() },
      {
        name: "viewports",
        fieldType: arr(
          struct([
            { name: "profileId", fieldType: str() },
            { name: "viewportClass", fieldType: str() },
            { name: "widthPx", fieldType: int() },
            { name: "heightPx", fieldType: int() },
            { name: "passed", fieldType: bool() },
            { name: "hasHorizontalOverflow", fieldType: bool() },
            { name: "minTapTargetPx", fieldType: dbl() },
            { name: "textContrastRatio", fieldType: dbl() },
            { name: "actionContrastRatio", fieldType: dbl() },
            { name: "focusOutlinePx", fieldType: dbl() },
            { name: "externalRequestCount", fieldType: int() },
            { name: "consoleErrorCount", fieldType: int() },
            { name: "failureReasons", fieldType: arr(str()) },
          ]),
        ),
      },
    ]),
    typeReferences: {},
  },

  compareUiuxRegression: {
    apiName: "compareUiuxRegression",
    displayName: "Compare UIUX Regression",
    description:
      "Compare baseline and candidate evaluation runs to report score delta, newly introduced findings, resolved findings, and regressed viewports.",
    rid: "ri.function-registry.yataverse.function.itonami-uiux-eval.compareUiuxRegression",
    version: "1.0.0",
    parameters: {
      baselineRunId: {
        description: "Primary key of the baseline UiuxEvaluationRun.",
        dataType: str(),
        required: true,
      },
      candidateRunId: {
        description: "Primary key of the candidate UiuxEvaluationRun.",
        dataType: str(),
        required: true,
      },
    },
    output: struct([
      { name: "baselineRunId", fieldType: str() },
      { name: "candidateRunId", fieldType: str() },
      { name: "scoreDelta", fieldType: int() },
      { name: "regressed", fieldType: bool() },
      { name: "newlyIntroducedFindings", fieldType: arr(str()) },
      { name: "resolvedFindings", fieldType: arr(str()) },
      { name: "regressedViewports", fieldType: arr(str()) },
      { name: "improvedViewports", fieldType: arr(str()) },
    ]),
    typeReferences: {},
  },

  listFailingResponsiveApps: {
    apiName: "listFailingResponsiveApps",
    displayName: "List Failing Responsive Apps",
    description:
      "List all registered ItonamiUiApp objects failing responsive or UIUX readiness checks along with their top blockers.",
    rid: "ri.function-registry.yataverse.function.itonami-uiux-eval.listFailingResponsiveApps",
    version: "1.0.0",
    parameters: {},
    output: struct([
      { name: "totalApps", fieldType: int() },
      { name: "failingCount", fieldType: int() },
      {
        name: "failingApps",
        fieldType: arr(
          struct([
            { name: "appId", fieldType: str() },
            { name: "repoSlug", fieldType: str() },
            { name: "score", fieldType: int() },
            { name: "verdict", fieldType: str() },
            { name: "responsivePassed", fieldType: bool() },
            { name: "openBlockingFindingsCount", fieldType: int() },
            { name: "topBlockers", fieldType: arr(str()) },
          ]),
        ),
      },
    ]),
    typeReferences: {},
  },
};
