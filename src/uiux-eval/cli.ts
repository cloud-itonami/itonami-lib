import { basename, resolve } from "node:path";
import { createPlaywrightAdapter, type RuntimePageAdapter } from "./runtime-evaluator.ts";
import { runUiuxEvaluation } from "./runner.ts";

export interface ParsedUiuxEvalCliArgs {
  appDir: string;
  appId: string;
  repoSlug: string;
  surfaceKind: "web" | "tauri-desktop" | "tauri-android" | "template" | "guest";
  commitSha: string;
  url?: string;
  chromePath?: string;
  json: boolean;
  strict: boolean;
}

export function parseUiuxEvalArgs(argv: readonly string[]): ParsedUiuxEvalCliArgs {
  let appDir = ".";
  let appId: string | undefined;
  let repoSlug: string | undefined;
  let surfaceKind: ParsedUiuxEvalCliArgs["surfaceKind"] = "web";
  let commitSha = "HEAD";
  let url: string | undefined;
  let chromePath: string | undefined;
  let json = false;
  let strict = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--app-id") {
      appId = argv[++i];
    } else if (arg === "--repo") {
      repoSlug = argv[++i];
    } else if (arg === "--surface-kind") {
      const val = argv[++i];
      if (val === "web" || val === "tauri-desktop" || val === "tauri-android" || val === "template" || val === "guest") {
        surfaceKind = val;
      } else {
        throw new Error(`Invalid --surface-kind: ${val}`);
      }
    } else if (arg === "--commit") {
      commitSha = argv[++i] ?? "HEAD";
    } else if (arg === "--url") {
      url = argv[++i];
    } else if (arg === "--chrome-path") {
      const val = argv[++i];
      if (!val || val.startsWith("-")) {
        throw new Error("Missing value for --chrome-path");
      }
      chromePath = val;
    } else if (arg.startsWith("--chrome-path=")) {
      const val = arg.slice("--chrome-path=".length);
      if (!val) {
        throw new Error("Missing value for --chrome-path");
      }
      chromePath = val;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--strict") {
      strict = true;
    } else if (!arg.startsWith("-")) {
      appDir = arg;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const resolvedDir = resolve(appDir);
  const inferredName = basename(resolvedDir) || "itonami-app";
  return {
    appDir: resolvedDir,
    appId: appId ?? inferredName,
    repoSlug: repoSlug ?? `cloud-itonami/${inferredName}`,
    surfaceKind,
    commitSha,
    url,
    chromePath,
    json,
    strict,
  };
}

export async function runUiuxEvalCli(
  argv: readonly string[],
  io: {
    stdout?: (line: string) => void;
    adapter?: RuntimePageAdapter;
    playwrightModule?: { chromium: { launch: (opts?: Record<string, unknown>) => Promise<any> } };
  } = {},
): Promise<number> {
  const out = io.stdout ?? ((line: string) => console.log(line));
  const parsed = parseUiuxEvalArgs(argv);

  let runtimeAdapter: RuntimePageAdapter | undefined = io.adapter;
  let ownsAdapter = false;
  if (parsed.url && !runtimeAdapter) {
    runtimeAdapter = await createPlaywrightAdapter({
      ...(parsed.chromePath ? { executablePath: parsed.chromePath } : {}),
      ...(io.playwrightModule ? { playwrightModule: io.playwrightModule } : {}),
      searchDirs: [parsed.appDir],
    });
    ownsAdapter = true;
  }

  try {
    const report = await runUiuxEvaluation({
      appDir: parsed.appDir,
      appId: parsed.appId,
      repoSlug: parsed.repoSlug,
      surfaceKind: parsed.surfaceKind,
      commitSha: parsed.commitSha,
      ...(parsed.url && runtimeAdapter
        ? { runtime: { url: parsed.url, adapter: runtimeAdapter } }
        : {}),
    });

    const summary = {
      appId: report.appId,
      surfaceId: report.surfaceId,
      runId: report.runId,
      mode: report.mode,
      verdict: report.readiness.verdict,
      readyForCertification: report.readiness.readyForCertification,
      overallScore: report.readiness.overallScore,
      scores: report.readiness.scores,
      openBlockingFindingsCount: report.readiness.openBlockingFindingsCount,
      openWarningFindingsCount: report.readiness.openWarningFindingsCount,
      compactPassed: report.readiness.compactPassed,
      expandedPassed: report.readiness.expandedPassed,
      responsiveMatrix: report.responsiveMatrix,
      findings: [
        ...(report.staticAnalysis?.findings ?? []),
        ...(report.runtimeEvaluation?.findings ?? []),
      ],
    };

    if (parsed.json) {
      out(JSON.stringify(summary, null, 2));
    } else {
      out(
        `uiux-eval ${summary.appId} (${summary.mode}): verdict=${summary.verdict} score=${summary.overallScore} errors=${summary.openBlockingFindingsCount} warnings=${summary.openWarningFindingsCount}`,
      );
      for (const f of summary.findings) {
        const loc = "filePath" in f ? `${f.filePath}:${f.lineNumber}` : f.viewportProfileId;
        out(`  [${f.severity}] ${f.ruleId} (${loc}): ${f.message}`);
      }
    }

    if (summary.openBlockingFindingsCount > 0) return 1;
    if (parsed.strict && !summary.readyForCertification) return 1;
    return 0;
  } finally {
    if (ownsAdapter && runtimeAdapter?.close) {
      await runtimeAdapter.close();
    }
  }
}
