import {
  defineCreateObjectAction,
  defineCreateOrModifyObjectAction,
  defineInterface,
  defineLink,
  defineModifyObjectAction,
  defineObject,
  defineSharedPropertyType,
} from "@osdk/maker";

const oneOf = (...values: string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((v) => ({ label: v, value: { type: "string" as const, string: v } })),
});

// ============================================================================
// 1. Shared Property Types (SPTs)
// ============================================================================

export const appIdSpt = defineSharedPropertyType({
  apiName: "appId",
  type: "string",
  displayName: "App ID",
  description: "Canonical identifier of an Itonami UI application.",
});

export const repoSlugSpt = defineSharedPropertyType({
  apiName: "repoSlug",
  type: "string",
  displayName: "Repository Slug",
  description: "Repository slug (for example cloud-itonami/itonami-lib).",
});

export const surfaceIdSpt = defineSharedPropertyType({
  apiName: "surfaceId",
  type: "string",
  displayName: "Surface ID",
  description: "Canonical identifier of a UI surface or route.",
});

export const surfaceKindSpt = defineSharedPropertyType({
  apiName: "surfaceKind",
  type: "string",
  displayName: "Surface Kind",
  description: "Kind of UI surface (web, tauri-desktop, tauri-android, template, guest).",
});

export const uiStackSpt = defineSharedPropertyType({
  apiName: "uiStack",
  type: "string",
  displayName: "UI Stack",
  description: "Frontend stack identifier (for example osdk-react, semantic-view).",
});

export const osdkReactVersionSpt = defineSharedPropertyType({
  apiName: "osdkReactVersion",
  type: "string",
  displayName: "OSDK React Version",
  description: "Declared @osdk/react package version or none.",
});

export const scoreSpt = defineSharedPropertyType({
  apiName: "score",
  type: "integer",
  displayName: "Score",
  description: "Normalized evaluation score from 0 to 100.",
});

export const verdictSpt = defineSharedPropertyType({
  apiName: "verdict",
  type: "string",
  displayName: "Verdict",
  description: "Overall evaluation verdict (pass, warn, fail, pending).",
});

export const responsivePassedSpt = defineSharedPropertyType({
  apiName: "responsivePassed",
  type: "boolean",
  displayName: "Responsive Passed",
  description: "Whether required compact and expanded responsive checks passed.",
});

export const evaluatedAtSpt = defineSharedPropertyType({
  apiName: "evaluatedAt",
  type: "timestamp",
  displayName: "Evaluated At",
  description: "ISO-8601 UTC timestamp of the latest evaluation.",
});

export const commitShaSpt = defineSharedPropertyType({
  apiName: "commitSha",
  type: "string",
  displayName: "Commit SHA",
  description: "Git commit SHA evaluated.",
});

// ============================================================================
// 2. Interfaces
// ============================================================================

export const evaluableUiApp = defineInterface({
  apiName: "EvaluableUiApp",
  displayName: "Evaluable UI App",
  description: "Polymorphic contract for any UI application evaluated for OSDK React, responsive layout, a11y, and security.",
  properties: {
    appId: appIdSpt,
    repoSlug: repoSlugSpt,
    uiStack: uiStackSpt,
    osdkReactVersion: osdkReactVersionSpt,
    score: scoreSpt,
    verdict: verdictSpt,
    responsivePassed: responsivePassedSpt,
    evaluatedAt: evaluatedAtSpt,
    commitSha: commitShaSpt,
  },
});

export const responsiveUiSurface = defineInterface({
  apiName: "ResponsiveUiSurface",
  displayName: "Responsive UI Surface",
  description: "Polymorphic contract for any responsive UI surface evaluated across viewport profiles.",
  properties: {
    surfaceId: surfaceIdSpt,
    appId: appIdSpt,
    surfaceKind: surfaceKindSpt,
    score: scoreSpt,
    responsivePassed: responsivePassedSpt,
    evaluatedAt: evaluatedAtSpt,
  },
});

// ============================================================================
// 3. Object Types
// ============================================================================

export const itonamiUiApp = defineObject({
  apiName: "ItonamiUiApp",
  displayName: "Itonami UI App",
  pluralDisplayName: "Itonami UI Apps",
  primaryKeyPropertyApiName: "appId",
  titlePropertyApiName: "displayName",
  properties: {
    appId: { type: "string", displayName: "App ID", sharedPropertyType: appIdSpt },
    repoSlug: { type: "string", displayName: "Repository Slug", sharedPropertyType: repoSlugSpt },
    displayName: { type: "string", displayName: "Display Name" },
    uiStack: { type: "string", displayName: "UI Stack", sharedPropertyType: uiStackSpt },
    osdkReactVersion: { type: "string", displayName: "OSDK React Version", sharedPropertyType: osdkReactVersionSpt },
    score: { type: "integer", displayName: "Score", sharedPropertyType: scoreSpt },
    verdict: { type: "string", displayName: "Verdict", sharedPropertyType: verdictSpt },
    responsivePassed: { type: "boolean", displayName: "Responsive Passed", sharedPropertyType: responsivePassedSpt },
    evaluatedAt: { type: "timestamp", displayName: "Evaluated At", sharedPropertyType: evaluatedAtSpt },
    commitSha: { type: "string", displayName: "Commit SHA", sharedPropertyType: commitShaSpt },
    certified: { type: "boolean", displayName: "Certified" },
    certifiedAt: { type: "timestamp", displayName: "Certified At" },
    certifiedBy: { type: "string", displayName: "Certified By" },
  },
  implementsInterfaces: [
    {
      implements: evaluableUiApp,
      propertyMapping: [
        { interfaceProperty: "appId", mapsTo: "appId" },
        { interfaceProperty: "repoSlug", mapsTo: "repoSlug" },
        { interfaceProperty: "uiStack", mapsTo: "uiStack" },
        { interfaceProperty: "osdkReactVersion", mapsTo: "osdkReactVersion" },
        { interfaceProperty: "score", mapsTo: "score" },
        { interfaceProperty: "verdict", mapsTo: "verdict" },
        { interfaceProperty: "responsivePassed", mapsTo: "responsivePassed" },
        { interfaceProperty: "evaluatedAt", mapsTo: "evaluatedAt" },
        { interfaceProperty: "commitSha", mapsTo: "commitSha" },
      ],
    },
  ],
});

export const uiuxSurface = defineObject({
  apiName: "UiuxSurface",
  displayName: "UIUX Surface",
  pluralDisplayName: "UIUX Surfaces",
  primaryKeyPropertyApiName: "surfaceId",
  titlePropertyApiName: "routePath",
  properties: {
    surfaceId: { type: "string", displayName: "Surface ID", sharedPropertyType: surfaceIdSpt },
    appId: { type: "string", displayName: "App ID", sharedPropertyType: appIdSpt },
    surfaceKind: { type: "string", displayName: "Surface Kind", sharedPropertyType: surfaceKindSpt },
    routePath: { type: "string", displayName: "Route Path" },
    score: { type: "integer", displayName: "Score", sharedPropertyType: scoreSpt },
    responsivePassed: { type: "boolean", displayName: "Responsive Passed", sharedPropertyType: responsivePassedSpt },
    evaluatedAt: { type: "timestamp", displayName: "Evaluated At", sharedPropertyType: evaluatedAtSpt },
  },
  implementsInterfaces: [
    {
      implements: responsiveUiSurface,
      propertyMapping: [
        { interfaceProperty: "surfaceId", mapsTo: "surfaceId" },
        { interfaceProperty: "appId", mapsTo: "appId" },
        { interfaceProperty: "surfaceKind", mapsTo: "surfaceKind" },
        { interfaceProperty: "score", mapsTo: "score" },
        { interfaceProperty: "responsivePassed", mapsTo: "responsivePassed" },
        { interfaceProperty: "evaluatedAt", mapsTo: "evaluatedAt" },
      ],
    },
  ],
});

export const viewportProfile = defineObject({
  apiName: "ViewportProfile",
  displayName: "Viewport Profile",
  pluralDisplayName: "Viewport Profiles",
  primaryKeyPropertyApiName: "profileId",
  titlePropertyApiName: "displayName",
  properties: {
    profileId: { type: "string", displayName: "Profile ID" },
    displayName: { type: "string", displayName: "Display Name" },
    viewportClass: { type: "string", displayName: "Viewport Class" },
    widthPx: { type: "integer", displayName: "Width (px)" },
    heightPx: { type: "integer", displayName: "Height (px)" },
    colorScheme: { type: "string", displayName: "Color Scheme" },
    fontScalePct: { type: "integer", displayName: "Font Scale (%)" },
    pointerType: { type: "string", displayName: "Pointer Type" },
    reducedMotion: { type: "boolean", displayName: "Reduced Motion" },
  },
});

export const uiuxRule = defineObject({
  apiName: "UiuxRule",
  displayName: "UIUX Rule",
  pluralDisplayName: "UIUX Rules",
  primaryKeyPropertyApiName: "ruleId",
  titlePropertyApiName: "title",
  properties: {
    ruleId: { type: "string", displayName: "Rule ID" },
    category: { type: "string", displayName: "Category" },
    severity: { type: "string", displayName: "Severity" },
    title: { type: "string", displayName: "Title" },
    description: { type: "string", displayName: "Description" },
    remediation: { type: "string", displayName: "Remediation" },
    checkMode: { type: "string", displayName: "Check Mode" },
  },
});

export const uiuxEvaluationRun = defineObject({
  apiName: "UiuxEvaluationRun",
  displayName: "UIUX Evaluation Run",
  pluralDisplayName: "UIUX Evaluation Runs",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "runId",
  properties: {
    runId: { type: "string", displayName: "Run ID" },
    appId: { type: "string", displayName: "App ID", sharedPropertyType: appIdSpt },
    surfaceId: { type: "string", displayName: "Surface ID", sharedPropertyType: surfaceIdSpt },
    mode: { type: "string", displayName: "Evaluation Mode" },
    score: { type: "integer", displayName: "Score", sharedPropertyType: scoreSpt },
    osdkReactScore: { type: "integer", displayName: "OSDK React Score" },
    responsiveScore: { type: "integer", displayName: "Responsive Score" },
    a11yScore: { type: "integer", displayName: "Accessibility Score" },
    securityScore: { type: "integer", displayName: "Security Score" },
    verdict: { type: "string", displayName: "Verdict", sharedPropertyType: verdictSpt },
    responsivePassed: { type: "boolean", displayName: "Responsive Passed", sharedPropertyType: responsivePassedSpt },
    errorCount: { type: "integer", displayName: "Error Count" },
    warnCount: { type: "integer", displayName: "Warning Count" },
    reactHookCount: { type: "integer", displayName: "React Hook Count" },
    componentCount: { type: "integer", displayName: "Component Count" },
    commitSha: { type: "string", displayName: "Commit SHA", sharedPropertyType: commitShaSpt },
    evaluatedAt: { type: "timestamp", displayName: "Evaluated At", sharedPropertyType: evaluatedAtSpt },
  },
});

export const responsiveMeasurement = defineObject({
  apiName: "ResponsiveMeasurement",
  displayName: "Responsive Measurement",
  pluralDisplayName: "Responsive Measurements",
  primaryKeyPropertyApiName: "measurementId",
  titlePropertyApiName: "measurementId",
  properties: {
    measurementId: { type: "string", displayName: "Measurement ID" },
    runId: { type: "string", displayName: "Run ID" },
    profileId: { type: "string", displayName: "Profile ID" },
    scrollWidthPx: { type: "integer", displayName: "Scroll Width (px)" },
    viewportWidthPx: { type: "integer", displayName: "Viewport Width (px)" },
    hasHorizontalOverflow: { type: "boolean", displayName: "Has Horizontal Overflow" },
    minTapTargetPx: { type: "double", displayName: "Minimum Tap Target (px)" },
    textContrastRatio: { type: "double", displayName: "Text Contrast Ratio" },
    actionContrastRatio: { type: "double", displayName: "Action Contrast Ratio" },
    focusOutlinePx: { type: "double", displayName: "Focus Outline (px)" },
    layoutModeObserved: { type: "string", displayName: "Observed Layout Mode" },
    externalRequestCount: { type: "integer", displayName: "External Request Count" },
    consoleErrorCount: { type: "integer", displayName: "Console Error Count" },
    passed: { type: "boolean", displayName: "Passed" },
  },
});

export const uiuxFinding = defineObject({
  apiName: "UiuxFinding",
  displayName: "UIUX Finding",
  pluralDisplayName: "UIUX Findings",
  primaryKeyPropertyApiName: "findingId",
  titlePropertyApiName: "message",
  properties: {
    findingId: { type: "string", displayName: "Finding ID" },
    runId: { type: "string", displayName: "Run ID" },
    ruleId: { type: "string", displayName: "Rule ID" },
    category: { type: "string", displayName: "Category" },
    severity: { type: "string", displayName: "Severity" },
    viewportProfileId: { type: "string", displayName: "Viewport Profile ID" },
    filePath: { type: "string", displayName: "File Path" },
    lineNumber: { type: "integer", displayName: "Line Number" },
    message: { type: "string", displayName: "Message" },
    evidence: { type: "string", displayName: "Evidence" },
    remediation: { type: "string", displayName: "Remediation" },
    status: { type: "string", displayName: "Status" },
    waiverReason: { type: "string", displayName: "Waiver Reason" },
    waivedBy: { type: "string", displayName: "Waived By" },
    actorKind: { type: "string", displayName: "Actor Kind" },
  },
});

// ============================================================================
// 4. Link Types
// ============================================================================

export const appSurfacesLink = defineLink({
  apiName: "app-surfaces",
  one: {
    object: itonamiUiApp,
    metadata: { apiName: "surfaces", displayName: "Surface", pluralDisplayName: "Surfaces" },
  },
  toMany: {
    object: uiuxSurface,
    metadata: { apiName: "app", displayName: "App", pluralDisplayName: "Apps" },
  },
  manyForeignKeyProperty: "appId",
});

export const appEvaluationRunsLink = defineLink({
  apiName: "app-evaluation-runs",
  one: {
    object: itonamiUiApp,
    metadata: { apiName: "evaluationRuns", displayName: "Evaluation Run", pluralDisplayName: "Evaluation Runs" },
  },
  toMany: {
    object: uiuxEvaluationRun,
    metadata: { apiName: "app", displayName: "App", pluralDisplayName: "Apps" },
  },
  manyForeignKeyProperty: "appId",
});

export const surfaceEvaluationRunsLink = defineLink({
  apiName: "surface-evaluation-runs",
  one: {
    object: uiuxSurface,
    metadata: { apiName: "evaluationRuns", displayName: "Evaluation Run", pluralDisplayName: "Evaluation Runs" },
  },
  toMany: {
    object: uiuxEvaluationRun,
    metadata: { apiName: "surface", displayName: "Surface", pluralDisplayName: "Surfaces" },
  },
  manyForeignKeyProperty: "surfaceId",
});

export const runMeasurementsLink = defineLink({
  apiName: "run-measurements",
  one: {
    object: uiuxEvaluationRun,
    metadata: { apiName: "measurements", displayName: "Measurement", pluralDisplayName: "Measurements" },
  },
  toMany: {
    object: responsiveMeasurement,
    metadata: { apiName: "run", displayName: "Evaluation Run", pluralDisplayName: "Evaluation Runs" },
  },
  manyForeignKeyProperty: "runId",
});

export const profileMeasurementsLink = defineLink({
  apiName: "profile-measurements",
  one: {
    object: viewportProfile,
    metadata: { apiName: "measurements", displayName: "Measurement", pluralDisplayName: "Measurements" },
  },
  toMany: {
    object: responsiveMeasurement,
    metadata: { apiName: "profile", displayName: "Viewport Profile", pluralDisplayName: "Viewport Profiles" },
  },
  manyForeignKeyProperty: "profileId",
});

export const runFindingsLink = defineLink({
  apiName: "run-findings",
  one: {
    object: uiuxEvaluationRun,
    metadata: { apiName: "findings", displayName: "Finding", pluralDisplayName: "Findings" },
  },
  toMany: {
    object: uiuxFinding,
    metadata: { apiName: "run", displayName: "Evaluation Run", pluralDisplayName: "Evaluation Runs" },
  },
  manyForeignKeyProperty: "runId",
});

export const ruleFindingsLink = defineLink({
  apiName: "rule-findings",
  one: {
    object: uiuxRule,
    metadata: { apiName: "findings", displayName: "Finding", pluralDisplayName: "Findings" },
  },
  toMany: {
    object: uiuxFinding,
    metadata: { apiName: "rule", displayName: "Rule", pluralDisplayName: "Rules" },
  },
  manyForeignKeyProperty: "ruleId",
});

// ============================================================================
// 5. Action Types
// ============================================================================

export const registerViewportProfile = defineCreateOrModifyObjectAction({
  objectType: viewportProfile,
  apiName: "register-viewport-profile",
  displayName: "Register Viewport Profile",
  description: "Create or update a canonical responsive viewport profile.",
  parameterConfiguration: {
    viewportClass: { required: true, allowedValues: oneOf("compact", "medium", "expanded") },
    colorScheme: { required: true, allowedValues: oneOf("light", "dark") },
    pointerType: { required: true, allowedValues: oneOf("coarse", "fine") },
  },
});

export const registerUiuxRule = defineCreateOrModifyObjectAction({
  objectType: uiuxRule,
  apiName: "register-uiux-rule",
  displayName: "Register UIUX Rule",
  description: "Create or update a canonical UIUX evaluation rule.",
  parameterConfiguration: {
    category: { required: true, allowedValues: oneOf("osdkReact", "responsive", "a11y", "security") },
    severity: { required: true, allowedValues: oneOf("error", "warn") },
    checkMode: { required: true, allowedValues: oneOf("static", "runtime", "both") },
  },
});

export const registerUiApp = defineCreateObjectAction({
  objectType: itonamiUiApp,
  apiName: "register-ui-app",
  displayName: "Register UI App",
  description: "Register an Itonami UI application for cross-app UIUX and responsive evaluation.",
  primaryKeyOption: "userInput",
  excludedProperties: ["certified", "certifiedAt", "certifiedBy"],
  nonParameterMappings: {
    certified: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    appId: { required: true },
    repoSlug: { required: true },
    displayName: { required: true },
    uiStack: { required: true },
    osdkReactVersion: { required: false },
    score: { required: false },
    verdict: { required: false, allowedValues: oneOf("pass", "warn", "fail", "pending") },
    responsivePassed: { required: false },
    evaluatedAt: { required: false },
    commitSha: { required: false },
  },
});

export const updateUiAppSummary = defineModifyObjectAction({
  objectType: itonamiUiApp,
  apiName: "update-ui-app-summary",
  displayName: "Update UI App Summary",
  description: "Update the latest evaluation summary fields on an Itonami UI app.",
  excludedProperties: ["repoSlug", "displayName", "certified", "certifiedAt", "certifiedBy"],
  parameterConfiguration: {
    uiStack: { required: false },
    osdkReactVersion: { required: false },
    score: { required: true },
    verdict: { required: true, allowedValues: oneOf("pass", "warn", "fail", "pending") },
    responsivePassed: { required: true },
    evaluatedAt: { required: true },
    commitSha: { required: true },
  },
});

export const registerUiSurface = defineCreateObjectAction({
  objectType: uiuxSurface,
  apiName: "register-ui-surface",
  displayName: "Register UI Surface",
  description: "Register a responsive UI surface belonging to an Itonami UI app.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    surfaceId: { required: true },
    appId: { required: true },
    surfaceKind: {
      required: true,
      allowedValues: oneOf("web", "tauri-desktop", "tauri-android", "template", "guest"),
    },
    routePath: { required: true },
    score: { required: false },
    responsivePassed: { required: false },
    evaluatedAt: { required: false },
  },
});

export const updateUiSurfaceSummary = defineModifyObjectAction({
  objectType: uiuxSurface,
  apiName: "update-ui-surface-summary",
  displayName: "Update UI Surface Summary",
  description: "Update the latest evaluation score and responsive status on a UI surface.",
  excludedProperties: ["appId", "surfaceKind", "routePath"],
  parameterConfiguration: {
    score: { required: true },
    responsivePassed: { required: true },
    evaluatedAt: { required: true },
  },
});

export const recordUiuxEvaluationRun = defineCreateObjectAction({
  objectType: uiuxEvaluationRun,
  apiName: "record-uiux-evaluation-run",
  displayName: "Record UIUX Evaluation Run",
  description: "Record a static, runtime, or full UIUX evaluation run.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    runId: { required: true },
    appId: { required: true },
    surfaceId: { required: true },
    mode: { required: true, allowedValues: oneOf("static", "runtime", "full") },
    score: { required: true },
    osdkReactScore: { required: true },
    responsiveScore: { required: true },
    a11yScore: { required: true },
    securityScore: { required: true },
    verdict: { required: true, allowedValues: oneOf("pass", "warn", "fail") },
    responsivePassed: { required: true },
    errorCount: { required: true },
    warnCount: { required: true },
    reactHookCount: { required: true },
    componentCount: { required: true },
    commitSha: { required: true },
    evaluatedAt: { required: true },
  },
});

export const recordResponsiveMeasurement = defineCreateObjectAction({
  objectType: responsiveMeasurement,
  apiName: "record-responsive-measurement",
  displayName: "Record Responsive Measurement",
  description: "Record per-viewport responsive, contrast, focus, and network measurements for a run.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    measurementId: { required: true },
    runId: { required: true },
    profileId: { required: true },
    scrollWidthPx: { required: true },
    viewportWidthPx: { required: true },
    hasHorizontalOverflow: { required: true },
    minTapTargetPx: { required: true },
    textContrastRatio: { required: true },
    actionContrastRatio: { required: true },
    focusOutlinePx: { required: true },
    layoutModeObserved: { required: true },
    externalRequestCount: { required: true },
    consoleErrorCount: { required: true },
    passed: { required: true },
  },
});

export const recordUiuxFinding = defineCreateObjectAction({
  objectType: uiuxFinding,
  apiName: "record-uiux-finding",
  displayName: "Record UIUX Finding",
  description: "Record a static or runtime UIUX rule violation finding.",
  primaryKeyOption: "userInput",
  excludedProperties: ["waiverReason", "waivedBy", "actorKind"],
  parameterConfiguration: {
    findingId: { required: true },
    runId: { required: true },
    ruleId: { required: true },
    category: { required: true, allowedValues: oneOf("osdkReact", "responsive", "a11y", "security") },
    severity: { required: true, allowedValues: oneOf("error", "warn") },
    viewportProfileId: { required: false },
    filePath: { required: false },
    lineNumber: { required: false },
    message: { required: true },
    evidence: { required: false },
    remediation: { required: true },
    status: { required: true, allowedValues: oneOf("open", "waived", "resolved") },
  },
});

export const waiveUiuxFinding = defineModifyObjectAction({
  objectType: uiuxFinding,
  apiName: "waive-uiux-finding",
  displayName: "Waive UIUX Finding",
  description: "Waive an open UIUX finding with an explicit non-empty waiver reason and actor kind.",
  excludedProperties: [
    "runId",
    "ruleId",
    "category",
    "severity",
    "viewportProfileId",
    "filePath",
    "lineNumber",
    "message",
    "evidence",
    "remediation",
    "status",
  ],
  nonParameterMappings: {
    status: { type: "staticValue", staticValue: { type: "string", string: "waived" } },
  },
  parameterConfiguration: {
    waiverReason: { required: true },
    waivedBy: { required: false },
    actorKind: { required: true, allowedValues: oneOf("human", "agent") },
  },
});

export const resolveUiuxFinding = defineModifyObjectAction({
  objectType: uiuxFinding,
  apiName: "resolve-uiux-finding",
  displayName: "Resolve UIUX Finding",
  description: "Mark an open UIUX finding as resolved.",
  excludedProperties: [
    "runId",
    "ruleId",
    "category",
    "severity",
    "viewportProfileId",
    "filePath",
    "lineNumber",
    "message",
    "evidence",
    "remediation",
    "status",
    "waiverReason",
    "waivedBy",
  ],
  nonParameterMappings: {
    status: { type: "staticValue", staticValue: { type: "string", string: "resolved" } },
  },
  parameterConfiguration: {
    actorKind: { required: false, allowedValues: oneOf("human", "agent") },
  },
});

export const certifyAppUiux = defineModifyObjectAction({
  objectType: itonamiUiApp,
  apiName: "certify-app-uiux",
  displayName: "Certify App UIUX",
  description: "Certify an Itonami UI app once zero open error findings remain and compact + expanded responsive checks pass.",
  excludedProperties: [
    "repoSlug",
    "displayName",
    "uiStack",
    "osdkReactVersion",
    "score",
    "verdict",
    "responsivePassed",
    "evaluatedAt",
    "commitSha",
    "certified",
  ],
  nonParameterMappings: {
    certified: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    verdict: { type: "staticValue", staticValue: { type: "string", string: "pass" } },
  },
  parameterConfiguration: {
    certifiedAt: { required: true },
    certifiedBy: { required: true },
  },
});
