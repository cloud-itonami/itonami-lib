import type { Client } from "@osdk/client";
import {
  ItonamiUiApp,
  UiuxSurface,
  evaluateAppUiuxReadiness,
  recordResponsiveMeasurement,
  recordUiuxEvaluationRun,
  recordUiuxFinding,
  registerUiApp,
  registerUiSurface,
  summarizeResponsiveMatrix,
  updateUiAppSummary,
  updateUiSurfaceSummary,
} from "../../.generated/uiux-eval-sdk/index.js";
import type { InProcessFoundryHost } from "../osdk-host/in-process-foundry.ts";
import { STANDARD_VIEWPORT_PROFILES, type ViewportProfileSpec } from "./catalog.ts";
import { createUiuxEvalClient, seedCanonicalCatalog } from "./host.ts";
import type { AppReadinessResult, ResponsiveMatrixSummary } from "./queries.ts";
import {
  measureResponsiveMatrix,
  type RuntimeMatrixEvaluation,
  type RuntimePageAdapter,
} from "./runtime-evaluator.ts";
import { analyzeAppDirectory, computeCategoryScores, type StaticAnalysisResult } from "./static-analyzer.ts";

export interface RunUiuxEvaluationOptions {
  /** Target app directory for static analysis (optional when running runtime-only). */
  appDir?: string;
  appId: string;
  repoSlug: string;
  displayName?: string;
  surfaceId?: string;
  surfaceKind?: "web" | "tauri-desktop" | "tauri-android" | "template" | "guest";
  routePath?: string;
  commitSha?: string;
  evaluatedAt?: string;
  runId?: string;
  uiStack?: string;
  /** Optional runtime evaluation configuration (URL + pluggable RuntimePageAdapter). */
  runtime?: {
    url: string;
    adapter: RuntimePageAdapter;
    profiles?: readonly ViewportProfileSpec[];
    allowedOrigins?: readonly string[];
  };
  /** Reuse an existing host + client instead of creating a fresh in-process host. */
  host?: InProcessFoundryHost;
  client?: Client;
  seedCatalog?: boolean;
}

export interface UiuxEvaluationReport {
  host: InProcessFoundryHost;
  client: Client;
  appId: string;
  surfaceId: string;
  runId: string;
  mode: "static" | "runtime" | "full";
  staticAnalysis?: StaticAnalysisResult;
  runtimeEvaluation?: RuntimeMatrixEvaluation;
  readiness: AppReadinessResult;
  responsiveMatrix: ResponsiveMatrixSummary;
}

async function applyValidatedAction<P>(
  actionHandle: {
    applyAction: (params: P, options?: Record<string, unknown>) => Promise<any>;
  },
  params: P,
  label: string,
): Promise<any> {
  const validation = await actionHandle.applyAction(params, { $validateOnly: true });
  if (validation?.result !== "VALID") {
    throw new Error(`OSDK action ${label} failed VALIDATE_ONLY: ${JSON.stringify(validation)}`);
  }
  return await actionHandle.applyAction(params, { $returnEdits: true });
}

/**
 * Execute a full or partial (static / runtime) UIUX evaluation and persist all
 * results into the canonical OSDK ontology strictly via VALIDATE_ONLY -> VALIDATE_AND_EXECUTE
 * OSDK Actions, then compute readiness & matrix summaries via OSDK Functions ($Queries).
 */
export async function runUiuxEvaluation(options: RunUiuxEvaluationOptions): Promise<UiuxEvaluationReport> {
  if (!options.appDir && !options.runtime) {
    throw new Error("runUiuxEvaluation requires at least one of appDir (static) or runtime (Playwright/adapter).");
  }

  let host = options.host;
  let client = options.client;
  if (!host || !client) {
    const created = await createUiuxEvalClient();
    host = created.host;
    client = created.client;
  }

  if (options.seedCatalog !== false) {
    await seedCanonicalCatalog(client);
  }

  const evaluatedAt = options.evaluatedAt ?? new Date().toISOString();
  const commitSha = options.commitSha ?? "0000000";
  const surfaceId = options.surfaceId ?? `${options.appId}:root`;
  const surfaceKind = options.surfaceKind ?? "web";
  const routePath = options.routePath ?? "/";
  const mode: "static" | "runtime" | "full" =
    options.appDir && options.runtime ? "full" : options.appDir ? "static" : "runtime";
  const runId = options.runId ?? `${options.appId}-${mode}-${evaluatedAt.replace(/[^0-9A-Za-z]/g, "")}`;

  const staticAnalysis = options.appDir ? analyzeAppDirectory(options.appDir, { uiStack: options.uiStack }) : undefined;
  const runtimeEvaluation = options.runtime
    ? await measureResponsiveMatrix(options.runtime.adapter, {
      url: options.runtime.url,
      profiles: options.runtime.profiles ?? STANDARD_VIEWPORT_PROFILES,
      allowedOrigins: options.runtime.allowedOrigins,
    })
    : undefined;

  const allFindings = [
    ...(staticAnalysis?.findings.map((f, idx) => ({
      findingId: `${runId}-static-${idx + 1}`,
      ruleId: f.ruleId,
      category: f.category,
      severity: f.severity,
      viewportProfileId: "",
      filePath: f.filePath,
      lineNumber: f.lineNumber,
      message: f.message,
      evidence: f.evidence,
      remediation: f.remediation,
    })) ?? []),
    ...(runtimeEvaluation?.findings.map((f, idx) => ({
      findingId: `${runId}-runtime-${idx + 1}`,
      ruleId: f.ruleId,
      category: f.category,
      severity: f.severity,
      viewportProfileId: f.viewportProfileId,
      filePath: "",
      lineNumber: 0,
      message: f.message,
      evidence: f.evidence,
      remediation: f.remediation,
    })) ?? []),
  ];

  const scores = computeCategoryScores(allFindings);
  const errorCount = allFindings.filter((f) => f.severity === "error").length;
  const warnCount = allFindings.filter((f) => f.severity === "warn").length;
  const responsivePassed = runtimeEvaluation ? runtimeEvaluation.responsivePassed : false;
  const verdict: "pass" | "warn" | "fail" =
    errorCount > 0 || (runtimeEvaluation !== undefined && !runtimeEvaluation.responsivePassed)
      ? "fail"
      : warnCount > 0 || !responsivePassed
        ? "warn"
        : "pass";

  const uiStack = options.uiStack ?? staticAnalysis?.uiStack ?? "osdk-react";
  const osdkReactVersion = staticAnalysis?.osdkReactVersion ?? "none";

  // 1. Register or update ItonamiUiApp via OSDK Action
  const existingApp = await client(ItonamiUiApp)
    .fetchOne(options.appId)
    .catch(() => undefined);
  if (!existingApp) {
    await applyValidatedAction(
      client(registerUiApp),
      {
        appId: options.appId,
        repoSlug: options.repoSlug,
        displayName: options.displayName ?? options.appId,
        uiStack,
        osdkReactVersion,
        score: scores.overall,
        verdict,
        responsivePassed,
        evaluatedAt,
        commitSha,
      },
      "registerUiApp",
    );
  } else {
    await applyValidatedAction(
      client(updateUiAppSummary),
      {
        objectToModifyParameter: options.appId,
        uiStack,
        osdkReactVersion,
        score: scores.overall,
        verdict,
        responsivePassed,
        evaluatedAt,
        commitSha,
      },
      "updateUiAppSummary",
    );
  }

  // 2. Register or update UiuxSurface via OSDK Action
  const existingSurface = await client(UiuxSurface)
    .fetchOne(surfaceId)
    .catch(() => undefined);
  if (!existingSurface) {
    await applyValidatedAction(
      client(registerUiSurface),
      {
        surfaceId,
        appId: options.appId,
        surfaceKind,
        routePath,
        score: scores.overall,
        responsivePassed,
        evaluatedAt,
      },
      "registerUiSurface",
    );
  } else {
    await applyValidatedAction(
      client(updateUiSurfaceSummary),
      {
        objectToModifyParameter: surfaceId,
        score: scores.overall,
        responsivePassed,
        evaluatedAt,
      },
      "updateUiSurfaceSummary",
    );
  }

  // 3. Record UiuxEvaluationRun via OSDK Action
  await applyValidatedAction(
    client(recordUiuxEvaluationRun),
    {
      runId,
      appId: options.appId,
      surfaceId,
      mode,
      score: scores.overall,
      osdkReactScore: scores.osdkReact,
      responsiveScore: scores.responsive,
      a11yScore: scores.a11y,
      securityScore: scores.security,
      verdict,
      responsivePassed,
      errorCount,
      warnCount,
      reactHookCount: staticAnalysis?.reactHookCount ?? 0,
      componentCount: staticAnalysis?.componentCount ?? 0,
      commitSha,
      evaluatedAt,
    },
    "recordUiuxEvaluationRun",
  );

  // 4. Record ResponsiveMeasurement rows via OSDK Action
  if (runtimeEvaluation) {
    for (const m of runtimeEvaluation.measurements) {
      await applyValidatedAction(
        client(recordResponsiveMeasurement),
        {
          measurementId: `${runId}:${m.profile.profileId}`,
          runId,
          profileId: m.profile.profileId,
          scrollWidthPx: m.scrollWidthPx,
          viewportWidthPx: m.viewportWidthPx,
          hasHorizontalOverflow: m.hasHorizontalOverflow,
          minTapTargetPx: m.minTapTargetPx,
          textContrastRatio: m.textContrastRatio,
          actionContrastRatio: m.actionContrastRatio,
          focusOutlinePx: m.focusOutlinePx,
          layoutModeObserved: m.layoutModeObserved,
          externalRequestCount: m.externalRequestCount,
          consoleErrorCount: m.consoleErrorCount,
          passed: m.passed,
        },
        `recordResponsiveMeasurement(${m.profile.profileId})`,
      );
    }
  }

  // 5. Record UiuxFinding rows via OSDK Action
  for (const f of allFindings) {
    await applyValidatedAction(
      client(recordUiuxFinding),
      {
        findingId: f.findingId,
        runId,
        ruleId: f.ruleId,
        category: f.category,
        severity: f.severity,
        viewportProfileId: f.viewportProfileId,
        filePath: f.filePath,
        lineNumber: f.lineNumber,
        message: f.message,
        evidence: f.evidence,
        remediation: f.remediation,
        status: "open",
      },
      `recordUiuxFinding(${f.findingId})`,
    );
  }

  // 6. Execute OSDK Functions ($Queries) for canonical readiness and matrix summaries
  const readiness = (await client(evaluateAppUiuxReadiness).executeFunction({
    appId: options.appId,
  })) as AppReadinessResult;
  const responsiveMatrix = (await client(summarizeResponsiveMatrix).executeFunction({
    runId,
  })) as ResponsiveMatrixSummary;

  return {
    host,
    client,
    appId: options.appId,
    surfaceId,
    runId,
    mode,
    staticAnalysis,
    runtimeEvaluation,
    readiness,
    responsiveMatrix,
  };
}
