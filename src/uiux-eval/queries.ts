import { UIUX_EVAL_QUERY_TYPES } from "../../ontology/uiux-eval-queries.ts";
import type { InProcessFoundryHost, Json, QueryHandler } from "../osdk-host/in-process-foundry.ts";

export interface AppReadinessResult {
  appId: string;
  latestRunId: string;
  verdict: string;
  readyForCertification: boolean;
  overallScore: number;
  scores: {
    osdkReact: number;
    responsive: number;
    a11y: number;
    security: number;
  };
  openBlockingFindingsCount: number;
  openWarningFindingsCount: number;
  compactPassed: boolean;
  expandedPassed: boolean;
  compactAndExpandedCovered: boolean;
  blockers: string[];
}

export interface ResponsiveViewportSummary {
  profileId: string;
  viewportClass: string;
  widthPx: number;
  heightPx: number;
  passed: boolean;
  hasHorizontalOverflow: boolean;
  minTapTargetPx: number;
  textContrastRatio: number;
  actionContrastRatio: number;
  focusOutlinePx: number;
  externalRequestCount: number;
  consoleErrorCount: number;
  failureReasons: string[];
}

export interface ResponsiveMatrixSummary {
  runId: string;
  totalViewports: number;
  passedViewports: number;
  failedViewports: number;
  compactCovered: boolean;
  expandedCovered: boolean;
  allPassed: boolean;
  viewports: ResponsiveViewportSummary[];
}

export interface RegressionComparisonResult {
  baselineRunId: string;
  candidateRunId: string;
  scoreDelta: number;
  regressed: boolean;
  newlyIntroducedFindings: string[];
  resolvedFindings: string[];
  regressedViewports: string[];
  improvedViewports: string[];
}

export interface FailingResponsiveAppsResult {
  totalApps: number;
  failingCount: number;
  failingApps: Array<{
    appId: string;
    repoSlug: string;
    score: number;
    verdict: string;
    responsivePassed: boolean;
    openBlockingFindingsCount: number;
    topBlockers: string[];
  }>;
}

function classifyViewport(profile: Json | undefined, viewportWidthPx: number): "compact" | "medium" | "expanded" {
  const cls = profile?.viewportClass;
  if (cls === "compact" || cls === "medium" || cls === "expanded") return cls;
  if (viewportWidthPx <= 600) return "compact";
  if (viewportWidthPx < 1024) return "medium";
  return "expanded";
}

function measurementFailureReasons(m: Json, profile: Json | undefined): string[] {
  const reasons: string[] = [];
  if (m.hasHorizontalOverflow || Number(m.scrollWidthPx) > Number(m.viewportWidthPx)) {
    reasons.push(`horizontal overflow (${m.scrollWidthPx}px > ${m.viewportWidthPx}px)`);
  }
  const minTarget = profile?.pointerType === "coarse" ? 48 : 44;
  if (Number(m.minTapTargetPx) < minTarget) {
    reasons.push(`tap target ${m.minTapTargetPx}px < ${minTarget}px`);
  }
  if (Number(m.textContrastRatio) < 4.5) {
    reasons.push(`text contrast ${m.textContrastRatio} < 4.5`);
  }
  if (Number(m.actionContrastRatio) < 3.0) {
    reasons.push(`action contrast ${m.actionContrastRatio} < 3.0`);
  }
  if (Number(m.focusOutlinePx) < 3.0) {
    reasons.push(`focus outline ${m.focusOutlinePx}px < 3px`);
  }
  if (Number(m.externalRequestCount) > 0) {
    reasons.push(`${m.externalRequestCount} external request(s)`);
  }
  if (Number(m.consoleErrorCount) > 0) {
    reasons.push(`${m.consoleErrorCount} console error(s)`);
  }
  if (m.passed === false && reasons.length === 0) {
    reasons.push("measurement marked failed");
  }
  return reasons;
}

export function computeResponsiveMatrixSummary(host: InProcessFoundryHost, runId: string): ResponsiveMatrixSummary {
  const profilesById = new Map<string, Json>();
  for (const p of host.readAllRows("ViewportProfile")) {
    profilesById.set(String(p.profileId), p);
  }
  const measurements = host
    .readAllRows("ResponsiveMeasurement")
    .filter((m) => String(m.runId) === runId)
    .sort((a, b) => String(a.profileId).localeCompare(String(b.profileId)));

  let passedViewports = 0;
  let failedViewports = 0;
  let compactHasPassing = false;
  let expandedHasPassing = false;
  let compactHasAny = false;
  let expandedHasAny = false;

  const viewports: ResponsiveViewportSummary[] = measurements.map((m) => {
    const profileId = String(m.profileId);
    const profile = profilesById.get(profileId);
    const viewportWidthPx = Number(m.viewportWidthPx ?? profile?.widthPx ?? 0);
    const viewportClass = classifyViewport(profile, viewportWidthPx);
    const failureReasons = measurementFailureReasons(m, profile);
    const passed = m.passed === true && failureReasons.length === 0;
    if (passed) passedViewports += 1;
    else failedViewports += 1;
    if (viewportClass === "compact") {
      compactHasAny = true;
      if (passed) compactHasPassing = true;
    }
    if (viewportClass === "expanded") {
      expandedHasAny = true;
      if (passed) expandedHasPassing = true;
    }
    return {
      profileId,
      viewportClass,
      widthPx: Number(profile?.widthPx ?? viewportWidthPx),
      heightPx: Number(profile?.heightPx ?? 0),
      passed,
      hasHorizontalOverflow: Boolean(m.hasHorizontalOverflow),
      minTapTargetPx: Number(m.minTapTargetPx ?? 0),
      textContrastRatio: Number(m.textContrastRatio ?? 0),
      actionContrastRatio: Number(m.actionContrastRatio ?? 0),
      focusOutlinePx: Number(m.focusOutlinePx ?? 0),
      externalRequestCount: Number(m.externalRequestCount ?? 0),
      consoleErrorCount: Number(m.consoleErrorCount ?? 0),
      failureReasons,
    };
  });

  const compactCovered = compactHasAny && compactHasPassing;
  const expandedCovered = expandedHasAny && expandedHasPassing;

  return {
    runId,
    totalViewports: viewports.length,
    passedViewports,
    failedViewports,
    compactCovered,
    expandedCovered,
    allPassed: viewports.length > 0 && failedViewports === 0 && compactCovered && expandedCovered,
    viewports,
  };
}

function getLatestRunForApp(host: InProcessFoundryHost, appId: string): Json | undefined {
  const runs = host
    .readAllRows("UiuxEvaluationRun")
    .filter((r) => String(r.appId) === appId)
    .sort((a, b) => {
      const ta = String(a.evaluatedAt ?? "");
      const tb = String(b.evaluatedAt ?? "");
      if (ta !== tb) return tb.localeCompare(ta);
      return String(b.runId).localeCompare(String(a.runId));
    });
  return runs[0];
}

export function computeAppUiuxReadiness(host: InProcessFoundryHost, appId: string): AppReadinessResult {
  const app = host.readRow("ItonamiUiApp", appId);
  const latestRun = getLatestRunForApp(host, appId);
  if (!latestRun) {
    return {
      appId,
      latestRunId: "",
      verdict: app ? String(app.verdict ?? "pending") : "fail",
      readyForCertification: false,
      overallScore: app ? Number(app.score ?? 0) : 0,
      scores: { osdkReact: 0, responsive: 0, a11y: 0, security: 0 },
      openBlockingFindingsCount: 0,
      openWarningFindingsCount: 0,
      compactPassed: false,
      expandedPassed: false,
      compactAndExpandedCovered: false,
      blockers: [app ? "no evaluation run recorded for app" : `unknown app ${appId}`],
    };
  }

  const runId = String(latestRun.runId);
  const findings = host.readAllRows("UiuxFinding").filter((f) => String(f.runId) === runId);
  const openErrors = findings.filter((f) => f.status === "open" && f.severity === "error");
  const openWarnings = findings.filter((f) => f.status === "open" && f.severity === "warn");

  const matrix = computeResponsiveMatrixSummary(host, runId);
  const compactPassed = matrix.compactCovered && matrix.viewports.filter((v) => v.viewportClass === "compact").every((v) => v.passed);
  const expandedPassed = matrix.expandedCovered && matrix.viewports.filter((v) => v.viewportClass === "expanded").every((v) => v.passed);
  const compactAndExpandedCovered = compactPassed && expandedPassed && matrix.failedViewports === 0;

  const blockers: string[] = [];
  for (const f of openErrors) {
    blockers.push(`${String(f.ruleId)}: ${String(f.message)}`);
  }
  if (!compactPassed) {
    blockers.push("compact viewport responsive check not passed");
  }
  if (!expandedPassed) {
    blockers.push("expanded viewport responsive check not passed");
  }
  for (const vp of matrix.viewports) {
    if (!vp.passed) {
      blockers.push(`viewport ${vp.profileId}: ${vp.failureReasons.join(", ")}`);
    }
  }

  const readyForCertification = openErrors.length === 0 && compactAndExpandedCovered;
  const verdict = openErrors.length > 0 || (matrix.totalViewports > 0 && matrix.failedViewports > 0)
    ? "fail"
    : openWarnings.length > 0 || !compactAndExpandedCovered
      ? "warn"
      : "pass";

  return {
    appId,
    latestRunId: runId,
    verdict,
    readyForCertification,
    overallScore: Number(latestRun.score ?? 0),
    scores: {
      osdkReact: Number(latestRun.osdkReactScore ?? 0),
      responsive: Number(latestRun.responsiveScore ?? 0),
      a11y: Number(latestRun.a11yScore ?? 0),
      security: Number(latestRun.securityScore ?? 0),
    },
    openBlockingFindingsCount: openErrors.length,
    openWarningFindingsCount: openWarnings.length,
    compactPassed,
    expandedPassed,
    compactAndExpandedCovered,
    blockers,
  };
}

function findingSignature(f: Json): string {
  const parts = [String(f.ruleId ?? "")];
  if (f.filePath) parts.push(String(f.filePath));
  if (f.viewportProfileId) parts.push(String(f.viewportProfileId));
  return parts.join("@");
}

export function computeUiuxRegression(
  host: InProcessFoundryHost,
  baselineRunId: string,
  candidateRunId: string,
): RegressionComparisonResult {
  const baselineRun = host.readRow("UiuxEvaluationRun", baselineRunId);
  const candidateRun = host.readRow("UiuxEvaluationRun", candidateRunId);
  const baselineScore = Number(baselineRun?.score ?? 0);
  const candidateScore = Number(candidateRun?.score ?? 0);
  const scoreDelta = candidateScore - baselineScore;

  const allFindings = host.readAllRows("UiuxFinding");
  const baseOpen = new Set(
    allFindings
      .filter((f) => String(f.runId) === baselineRunId && f.status === "open")
      .map(findingSignature),
  );
  const candOpen = new Set(
    allFindings
      .filter((f) => String(f.runId) === candidateRunId && f.status === "open")
      .map(findingSignature),
  );

  const newlyIntroducedFindings = [...candOpen].filter((sig) => !baseOpen.has(sig)).sort();
  const resolvedFindings = [...baseOpen].filter((sig) => !candOpen.has(sig)).sort();

  const baseMatrix = computeResponsiveMatrixSummary(host, baselineRunId);
  const candMatrix = computeResponsiveMatrixSummary(host, candidateRunId);
  const baseVpMap = new Map(baseMatrix.viewports.map((v) => [v.profileId, v.passed]));
  const candVpMap = new Map(candMatrix.viewports.map((v) => [v.profileId, v.passed]));

  const regressedViewports: string[] = [];
  const improvedViewports: string[] = [];
  for (const [profileId, candPassed] of candVpMap) {
    const basePassed = baseVpMap.get(profileId);
    if (basePassed === true && !candPassed) regressedViewports.push(profileId);
    if (basePassed === false && candPassed) improvedViewports.push(profileId);
  }
  regressedViewports.sort();
  improvedViewports.sort();

  const regressed = scoreDelta < 0 || newlyIntroducedFindings.length > 0 || regressedViewports.length > 0;

  return {
    baselineRunId,
    candidateRunId,
    scoreDelta,
    regressed,
    newlyIntroducedFindings,
    resolvedFindings,
    regressedViewports,
    improvedViewports,
  };
}

export function computeFailingResponsiveApps(host: InProcessFoundryHost): FailingResponsiveAppsResult {
  const apps = host
    .readAllRows("ItonamiUiApp")
    .sort((a, b) => String(a.appId).localeCompare(String(b.appId)));

  const failingApps: FailingResponsiveAppsResult["failingApps"] = [];
  for (const app of apps) {
    const appId = String(app.appId);
    const readiness = computeAppUiuxReadiness(host, appId);
    const isFailing =
      !readiness.readyForCertification ||
      app.responsivePassed === false ||
      app.verdict === "fail";
    if (isFailing) {
      failingApps.push({
        appId,
        repoSlug: String(app.repoSlug ?? ""),
        score: readiness.latestRunId ? readiness.overallScore : Number(app.score ?? 0),
        verdict: readiness.verdict,
        responsivePassed: readiness.compactAndExpandedCovered,
        openBlockingFindingsCount: readiness.openBlockingFindingsCount,
        topBlockers: readiness.blockers.slice(0, 5),
      });
    }
  }

  return {
    totalApps: apps.length,
    failingCount: failingApps.length,
    failingApps,
  };
}

export function createUiuxEvalQueryHandlers(): Record<string, QueryHandler> {
  return {
    evaluateAppUiuxReadiness: {
      metadata: UIUX_EVAL_QUERY_TYPES.evaluateAppUiuxReadiness,
      execute(params, host) {
        return computeAppUiuxReadiness(host, String(params.appId));
      },
    },
    summarizeResponsiveMatrix: {
      metadata: UIUX_EVAL_QUERY_TYPES.summarizeResponsiveMatrix,
      execute(params, host) {
        return computeResponsiveMatrixSummary(host, String(params.runId));
      },
    },
    compareUiuxRegression: {
      metadata: UIUX_EVAL_QUERY_TYPES.compareUiuxRegression,
      execute(params, host) {
        return computeUiuxRegression(host, String(params.baselineRunId), String(params.candidateRunId));
      },
    },
    listFailingResponsiveApps: {
      metadata: UIUX_EVAL_QUERY_TYPES.listFailingResponsiveApps,
      execute(_params, host) {
        return computeFailingResponsiveApps(host);
      },
    },
  };
}
