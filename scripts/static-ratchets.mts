#!/usr/bin/env node
/**
 * 7-Ratchet static-analysis gate for cloud-itonami/itonami-lib (AWAI-5020 / AWAI-4729 §7.3).
 *
 *   node scripts/static-ratchets.mts --check
 *   node scripts/static-ratchets.mts --check --json
 *   node scripts/static-ratchets.mts --update-baseline
 *   node scripts/static-ratchets.mts --root <dir> --baseline <file> [--check|--update-baseline] [--json]
 *
 * Monotonic rule: counts may only decrease. Reaching 0 promotes a ratchet to "strict-zero".
 * Assessment/gate code only (dataEqualsAuthority: false, proposalOnly: true, grantsAuthority: false).
 * Zero .sh/.mjs, zero find/grep/egrep/fgrep/du, zero external dependencies.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const RATCHET_BASELINE_SCHEMA = "awai.ratchet-baseline.v1";
export const DEFAULT_REPO_NAME = "cloud-itonami/itonami-lib";
export const DEFAULT_LINE_LIMIT = 800;

export const ALL_RATCHET_IDS = [
  "ratchet-zero-sh-mjs",
  "ratchet-no-broad-find-grep-du",
  "ratchet-adr-0093-secrets-pii",
  "ratchet-sync-io-and-polling",
  "ratchet-max-file-lines",
  "ratchet-unapproved-runtime-dep",
  "ratchet-unmeasured-not-zero",
] as const;

export type RatchetId = (typeof ALL_RATCHET_IDS)[number];
export type RatchetMode = "freeze" | "strict-zero";

export const RATCHET_POLICIES: Readonly<Record<RatchetId, string>> = {
  "ratchet-zero-sh-mjs": "zero-sh-mjs",
  "ratchet-no-broad-find-grep-du": "AWAI-4545",
  "ratchet-adr-0093-secrets-pii": "ADR-0093",
  "ratchet-sync-io-and-polling": "JUN-1876",
  "ratchet-max-file-lines": "DevEx",
  "ratchet-unapproved-runtime-dep": "KOTOBA-262",
  "ratchet-unmeasured-not-zero": "AWAI-4687",
};

export interface RatchetBaselineEntry {
  policy: string;
  mode: RatchetMode;
  maxCount: number;
  pinnedFiles?: Record<string, number>;
}

export interface RatchetBaselineFile {
  schemaVersion: typeof RATCHET_BASELINE_SCHEMA;
  repo: string;
  generatedAt: string;
  lineLimit: number;
  approvedRuntimeDeps: string[];
  ratchets: Record<RatchetId, RatchetBaselineEntry>;
}

export interface RatchetViolation {
  file: string;
  line?: number;
  detail: string;
}

export interface RatchetMeasurement {
  id: RatchetId;
  policy: string;
  count: number;
  violations: RatchetViolation[];
  fileLineCounts?: Record<string, number>;
  hermesHits?: string[];
  runtimeDeps?: string[];
}

export interface RatchetEvaluation {
  id: RatchetId;
  policy: string;
  mode: RatchetMode;
  baselineMax: number;
  currentCount: number;
  passed: boolean;
  promotableToZero: boolean;
  regressions: string[];
  sampleViolations: RatchetViolation[];
}

export interface RatchetReport {
  schemaVersion: typeof RATCHET_BASELINE_SCHEMA;
  ok: boolean;
  dataEqualsAuthority: false;
  proposalOnly: true;
  grantsAuthority: false;
  rootDir: string;
  baselinePath: string;
  ratchets: RatchetEvaluation[];
}

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".generated",
  "target",
  ".agent-output",
  "vendor",
]);

const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|zip|gz|tar|car|bin|wasm|sqlite|db|lock|apk|aab|dmg|so|dylib|a|o)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|src\/test)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const SELF_FILE = "scripts/static-ratchets.mts";
const MAX_TEXT_SCAN_BYTES = 2 * 1024 * 1024;
const MAX_SAMPLE_VIOLATIONS = 10;

// AWAI-4545: standalone shell/spawn invocations of find/grep/egrep/fgrep/du
const DIRECT_SPAWN_FORBIDDEN_RE =
  /(?:spawn|spawnSync|execFile|execFileSync|exec|execSync)\s*\(\s*["'`](find|grep|egrep|fgrep|du)(?:\s|["'`])/;
const SHELL_CMD_FORBIDDEN_RE =
  /(?:^|[|;&`]\s*|\$\(\s*|["'`]\s*)(find|grep|egrep|fgrep|du)(?=\s+[-"'\w/.$~*])/;

// ADR-0093: high-confidence tokens and PEM private keys
const SECRET_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { label: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "sk-api-key", re: /\bsk-(?!ssh-|ecdsa-)(?:proj-|ant-|live-)?[A-Za-z0-9_-]{24,}\b/ },
  { label: "slack-token", re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { label: "linear-api-key", re: /\blin_api_[A-Za-z0-9]{20,}\b/ },
  { label: "private-key-pem", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/ },
  { label: "bearer-token", re: /Authorization["']?\s*[:=]\s*["']Bearer\s+(?!\$\{|<|example|dummy|redacted|placeholder|YOUR_)[A-Za-z0-9._~+/-]{24,}/i },
];

// JUN-1876: sync I/O and polling in runtime src/
const SYNC_IO_POLLING_RE =
  /\b(?:readFileSync|writeFileSync|appendFileSync|readdirSync|statSync|lstatSync|existsSync|mkdirSync|rmSync|unlinkSync|copyFileSync|renameSync|execSync|execFileSync|spawnSync|setInterval|Atomics\.wait)\s*\(/;

// AWAI-4687 / AWAI-18: coercing unmeasured or telemetry fields to 0 or "pass"
const UNMEASURED_FIELD_FALLBACK_RE =
  /\b(?:changeFailureRate|crashRate|cfr|mttr|leadTime|deployFreq|recoveryTime|failureRate|reworkRate|delaySteps|loopGain|measuredValue)\b[^\n;]{0,40}(?:\?\?|\|\|)\s*(?:0\b|["']pass["'])/;
const UNMEASURED_LITERAL_TERNARY_RE =
  /["']unmeasured["'][^\n;]{0,30}\?\s*(?:0\b|["']pass["'])/;
const UNMEASURED_FIELD_TERNARY_RE =
  /\b(?:changeFailureRate|crashRate|cfr|mttr|recoveryTime|failureRate|reworkRate|delaySteps|loopGain|measuredValue)\b[^\n;]{0,30}\?\s*[^\n:;]+\s*:\s*(?:0\b|["']pass["'])/;

const HERMES_DEP_RE = /hermes/i;

function normalizePosix(p: string): string {
  return p.split("\\").join("/");
}

function inSkippedDir(relPath: string): boolean {
  const parts = relPath.split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    if (SKIP_DIRS.has(parts[i]!)) return true;
  }
  return false;
}

function listTrackedFiles(rootDir: string): string[] {
  const gitMarker = join(rootDir, ".git");
  if (existsSync(gitMarker)) {
    try {
      const raw = execFileSync(
        "git",
        ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        { cwd: rootDir, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      );
      const files = raw
        .split("\0")
        .filter(Boolean)
        .map(normalizePosix)
        .filter((f) => !inSkippedDir(f) && existsSync(join(rootDir, f)));
      return [...new Set(files)].sort();
    } catch {
      // Fall through to bounded directory walk when git metadata is unavailable
    }
  }
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        out.push(normalizePosix(relative(rootDir, full)));
      }
    }
  };
  walk(rootDir);
  return out.sort();
}

function readTextIfSmall(absPath: string): string | null {
  try {
    const buf = readFileSync(absPath);
    if (buf.byteLength > MAX_TEXT_SCAN_BYTES) return null;
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function isCommentOnlyLine(line: string, file: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (file.endsWith(".yml") || file.endsWith(".yaml") || file.endsWith(".toml")) {
    return trimmed.startsWith("#");
  }
  return trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*");
}

function parseCargoDeps(content: string): { runtime: string[]; all: string[] } {
  const runtime: string[] = [];
  const all: string[] = [];
  let section = "";
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const headerMatch = /^\[([^\]]+)\]$/.exec(line);
    if (headerMatch) {
      section = headerMatch[1]!.trim();
      continue;
    }
    const isRuntimeSection =
      section === "dependencies" || /^target\.[^.]+\.dependencies$/.test(section);
    const isAnyDepSection =
      isRuntimeSection ||
      section === "dev-dependencies" ||
      section === "build-dependencies" ||
      section === "workspace.dependencies" ||
      /^target\.[^.]+\.(?:dev-dependencies|build-dependencies)$/.test(section);
    if (!isAnyDepSection) continue;
    const depMatch = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
    if (!depMatch) continue;
    const name = depMatch[1]!;
    all.push(name);
    if (isRuntimeSection) runtime.push(name);
  }
  return { runtime, all };
}

function measureZeroShMjs(files: readonly string[]): RatchetMeasurement {
  const violations: RatchetViolation[] = [];
  for (const file of files) {
    if (inSkippedDir(file)) continue;
    if (/\.(?:sh|mjs)$/i.test(file)) {
      violations.push({ file, detail: "forbidden .sh/.mjs script" });
    }
  }
  return {
    id: "ratchet-zero-sh-mjs",
    policy: RATCHET_POLICIES["ratchet-zero-sh-mjs"],
    count: violations.length,
    violations,
  };
}

function measureNoBroadFindGrepDu(rootDir: string, files: readonly string[]): RatchetMeasurement {
  const violations: RatchetViolation[] = [];
  for (const file of files) {
    if (file === SELF_FILE || TEST_FILE_RE.test(file)) continue;
    if (!/^(?:scripts|src|bin|\.github|ontology|templates)\//.test(file)) continue;
    if (!/\.(?:ts|tsx|mts|js|yml|yaml)$/.test(file)) continue;
    const content = readTextIfSmall(join(rootDir, file));
    if (content === null) continue;
    const isYaml = file.endsWith(".yml") || file.endsWith(".yaml");
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (isCommentOnlyLine(line, file)) continue;
      const direct = DIRECT_SPAWN_FORBIDDEN_RE.exec(line);
      if (direct) {
        violations.push({ file, line: i + 1, detail: `direct spawn/exec '${direct[1]}'` });
        continue;
      }
      if (isYaml && !/^\s*(?:run:|-|\s)/.test(line)) continue;
      const candidate = isYaml ? line.trim().replace(/^run:\s*\|?\s*/, "") : line;
      const shellMatch = SHELL_CMD_FORBIDDEN_RE.exec(candidate);
      if (shellMatch) {
        const before = candidate.slice(0, shellMatch.index);
        if (before.endsWith(".") || /\b(?:const|let|var|function|type|interface)\s+$/.test(before)) {
          continue;
        }
        violations.push({ file, line: i + 1, detail: `shell command '${shellMatch[1]}'` });
      }
    }
  }
  return {
    id: "ratchet-no-broad-find-grep-du",
    policy: RATCHET_POLICIES["ratchet-no-broad-find-grep-du"],
    count: violations.length,
    violations,
  };
}

function measureSecretsPii(rootDir: string, files: readonly string[]): RatchetMeasurement {
  const violations: RatchetViolation[] = [];
  for (const file of files) {
    if (file === SELF_FILE || TEST_FILE_RE.test(file) || inSkippedDir(file)) continue;
    if (file === "pnpm-lock.yaml" || file.endsWith("Cargo.lock") || BINARY_EXT_RE.test(file)) continue;
    const isRootMd = !file.includes("/") && file.endsWith(".md");
    if (!isRootMd && !/^(?:src|scripts|bin|ontology|docs|contracts|\.github|crates|templates|android)\//.test(file)) {
      continue;
    }
    const content = readTextIfSmall(join(rootDir, file));
    if (content === null) continue;
    const isRust = file.endsWith(".rs");
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (isRust && /^\s*#\[cfg\(test\)\]\s*$/.test(line) && i + 1 < lines.length && /^\s*mod\s+tests\b/.test(lines[i + 1]!)) {
        break;
      }
      for (const pat of SECRET_PATTERNS) {
        if (pat.re.test(line)) {
          violations.push({ file, line: i + 1, detail: `matched secret pattern '${pat.label}'` });
          break;
        }
      }
    }
  }
  return {
    id: "ratchet-adr-0093-secrets-pii",
    policy: RATCHET_POLICIES["ratchet-adr-0093-secrets-pii"],
    count: violations.length,
    violations,
  };
}

function measureSyncIoAndPolling(rootDir: string, files: readonly string[]): RatchetMeasurement {
  const violations: RatchetViolation[] = [];
  for (const file of files) {
    if (!file.startsWith("src/") || TEST_FILE_RE.test(file)) continue;
    if (!/\.(?:ts|tsx|mts|js)$/.test(file)) continue;
    const content = readTextIfSmall(join(rootDir, file));
    if (content === null) continue;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (isCommentOnlyLine(line, file)) continue;
      const m = SYNC_IO_POLLING_RE.exec(line);
      if (m) {
        violations.push({ file, line: i + 1, detail: `runtime sync I/O or polling: ${m[0].trim()}` });
      }
    }
  }
  return {
    id: "ratchet-sync-io-and-polling",
    policy: RATCHET_POLICIES["ratchet-sync-io-and-polling"],
    count: violations.length,
    violations,
  };
}

function measureMaxFileLines(
  rootDir: string,
  files: readonly string[],
  lineLimit: number,
): RatchetMeasurement {
  const violations: RatchetViolation[] = [];
  const fileLineCounts: Record<string, number> = {};
  for (const file of files) {
    if (TEST_FILE_RE.test(file) || inSkippedDir(file) || file.endsWith(".d.ts")) continue;
    if (!/^(?:src|scripts|bin|crates|ontology|templates)\//.test(file)) continue;
    if (!/\.(?:ts|tsx|mts|js|rs)$/.test(file)) continue;
    const content = readTextIfSmall(join(rootDir, file));
    if (content === null) continue;
    const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;
    if (lineCount > lineLimit) {
      fileLineCounts[file] = lineCount;
      violations.push({ file, detail: `${lineCount} lines > ${lineLimit}` });
    }
  }
  return {
    id: "ratchet-max-file-lines",
    policy: RATCHET_POLICIES["ratchet-max-file-lines"],
    count: violations.length,
    violations,
    fileLineCounts,
  };
}

function measureUnapprovedRuntimeDeps(
  rootDir: string,
  files: readonly string[],
  approvedRuntimeDeps: readonly string[] | null,
): RatchetMeasurement {
  const runtimeDeps: string[] = [];
  const hermesHits: string[] = [];
  const violations: RatchetViolation[] = [];

  for (const file of files) {
    if (inSkippedDir(file)) continue;
    if (file === "package.json" || file.endsWith("/package.json")) {
      const text = readTextIfSmall(join(rootDir, file));
      if (!text) continue;
      try {
        const pkg = JSON.parse(text) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const prefix = file === "package.json" ? "npm" : `npm:${dirname(file)}`;
        for (const dep of Object.keys(pkg.dependencies ?? {}).sort()) {
          const canonical = `${prefix}:${dep}`;
          runtimeDeps.push(canonical);
          if (HERMES_DEP_RE.test(dep)) {
            hermesHits.push(canonical);
            violations.push({ file, detail: `forbidden Hermes runtime dependency: ${dep}` });
          }
        }
        for (const dep of Object.keys(pkg.devDependencies ?? {}).sort()) {
          if (HERMES_DEP_RE.test(dep)) {
            const canonical = `${prefix}:dev:${dep}`;
            hermesHits.push(canonical);
            violations.push({ file, detail: `forbidden Hermes devDependency: ${dep}` });
          }
        }
      } catch {
        violations.push({ file, detail: "invalid package.json" });
      }
    } else if (file === "Cargo.toml" || file.endsWith("/Cargo.toml")) {
      const text = readTextIfSmall(join(rootDir, file));
      if (!text) continue;
      const parsed = parseCargoDeps(text);
      for (const dep of parsed.runtime) {
        runtimeDeps.push(`cargo:${file}:${dep}`);
      }
      for (const dep of parsed.all) {
        if (HERMES_DEP_RE.test(dep)) {
          const canonical = `cargo:${file}:${dep}`;
          hermesHits.push(canonical);
          violations.push({ file, detail: `forbidden Hermes Cargo dependency: ${dep}` });
        }
      }
    } else if (file === "deps.edn" || file === "MODULE.bazel") {
      const text = readTextIfSmall(join(rootDir, file));
      if (text && HERMES_DEP_RE.test(text)) {
        hermesHits.push(`${file}:hermes`);
        violations.push({ file, detail: "forbidden Hermes reference in manifest" });
      }
    }
  }

  const uniqueRuntime = [...new Set(runtimeDeps)].sort();
  if (approvedRuntimeDeps !== null) {
    const approvedSet = new Set(approvedRuntimeDeps);
    for (const dep of uniqueRuntime) {
      if (!approvedSet.has(dep) && !hermesHits.includes(dep)) {
        violations.push({ file: dep, detail: `unapproved runtime dependency: ${dep}` });
      }
    }
  }

  return {
    id: "ratchet-unapproved-runtime-dep",
    policy: RATCHET_POLICIES["ratchet-unapproved-runtime-dep"],
    count: violations.length,
    violations,
    hermesHits: [...new Set(hermesHits)].sort(),
    runtimeDeps: uniqueRuntime,
  };
}

function measureUnmeasuredNotZero(rootDir: string, files: readonly string[]): RatchetMeasurement {
  const violations: RatchetViolation[] = [];
  for (const file of files) {
    if (file === SELF_FILE || TEST_FILE_RE.test(file)) continue;
    if (!/^(?:ontology|src|scripts|bin)\//.test(file)) continue;
    if (!/\.(?:ts|tsx|mts|js)$/.test(file)) continue;
    const content = readTextIfSmall(join(rootDir, file));
    if (content === null) continue;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (isCommentOnlyLine(line, file)) continue;
      if (
        UNMEASURED_FIELD_FALLBACK_RE.test(line) ||
        UNMEASURED_LITERAL_TERNARY_RE.test(line) ||
        UNMEASURED_FIELD_TERNARY_RE.test(line)
      ) {
        violations.push({ file, line: i + 1, detail: "coerced unmeasured/metric field to 0 or 'pass'" });
      }
    }
  }
  return {
    id: "ratchet-unmeasured-not-zero",
    policy: RATCHET_POLICIES["ratchet-unmeasured-not-zero"],
    count: violations.length,
    violations,
  };
}

export function measureAllRatchets(
  rootDir: string,
  lineLimit: number,
  approvedRuntimeDeps: readonly string[] | null,
): Record<RatchetId, RatchetMeasurement> {
  const files = listTrackedFiles(rootDir);
  return {
    "ratchet-zero-sh-mjs": measureZeroShMjs(files),
    "ratchet-no-broad-find-grep-du": measureNoBroadFindGrepDu(rootDir, files),
    "ratchet-adr-0093-secrets-pii": measureSecretsPii(rootDir, files),
    "ratchet-sync-io-and-polling": measureSyncIoAndPolling(rootDir, files),
    "ratchet-max-file-lines": measureMaxFileLines(rootDir, files, lineLimit),
    "ratchet-unapproved-runtime-dep": measureUnapprovedRuntimeDeps(rootDir, files, approvedRuntimeDeps),
    "ratchet-unmeasured-not-zero": measureUnmeasuredNotZero(rootDir, files),
  };
}

export function evaluateAgainstBaseline(
  rootDir: string,
  baselinePath: string,
  baseline: RatchetBaselineFile,
): RatchetReport {
  const measured = measureAllRatchets(rootDir, baseline.lineLimit, baseline.approvedRuntimeDeps);
  const evaluations: RatchetEvaluation[] = [];
  let allOk = true;

  for (const id of ALL_RATCHET_IDS) {
    const entry = baseline.ratchets[id];
    const m = measured[id];
    const regressions: string[] = [];
    if (!entry) {
      regressions.push(`missing baseline entry for ${id}`);
    } else {
      if (m.count > entry.maxCount) {
        regressions.push(`count ${m.count} > baseline maxCount ${entry.maxCount}`);
      }
      if (entry.mode === "strict-zero" && m.count > 0) {
        regressions.push(`strict-zero ratchet violated (${m.count} findings)`);
      }
      if (id === "ratchet-unapproved-runtime-dep" && (m.hermesHits?.length ?? 0) > 0) {
        regressions.push(`Hermes dependency forbidden: ${m.hermesHits!.join(", ")}`);
      }
      if (id === "ratchet-max-file-lines" && m.fileLineCounts) {
        const pinned = entry.pinnedFiles ?? {};
        for (const [file, lines] of Object.entries(m.fileLineCounts).sort()) {
          const pin = pinned[file];
          if (pin === undefined) {
            regressions.push(`unpinned file exceeds ${baseline.lineLimit} lines: ${file} (${lines})`);
          } else if (lines > pin) {
            regressions.push(`pinned file grew: ${file} (${lines} > ${pin})`);
          }
        }
      }
    }
    const passed = regressions.length === 0;
    if (!passed) allOk = false;
    evaluations.push({
      id,
      policy: m.policy,
      mode: entry?.mode ?? "strict-zero",
      baselineMax: entry?.maxCount ?? 0,
      currentCount: m.count,
      passed,
      promotableToZero: Boolean(entry && entry.mode === "freeze" && m.count === 0),
      regressions,
      sampleViolations: m.violations.slice(0, MAX_SAMPLE_VIOLATIONS),
    });
  }

  return {
    schemaVersion: RATCHET_BASELINE_SCHEMA,
    ok: allOk,
    dataEqualsAuthority: false,
    proposalOnly: true,
    grantsAuthority: false,
    rootDir,
    baselinePath,
    ratchets: evaluations,
  };
}

export function buildNextBaseline(
  rootDir: string,
  repoName: string,
  existing: RatchetBaselineFile | null,
  lineLimit = DEFAULT_LINE_LIMIT,
): { ok: true; baseline: RatchetBaselineFile } | { ok: false; report: RatchetReport; reasons: string[] } {
  const effectiveLimit = existing?.lineLimit ?? lineLimit;
  const effectiveApproved = existing ? existing.approvedRuntimeDeps : null;
  const measured = measureAllRatchets(rootDir, effectiveLimit, effectiveApproved);

  if (existing) {
    const checkReport = evaluateAgainstBaseline(rootDir, "", existing);
    if (!checkReport.ok) {
      const reasons = checkReport.ratchets.flatMap((r) => r.regressions.map((msg) => `${r.id}: ${msg}`));
      return { ok: false, report: checkReport, reasons };
    }
  } else if ((measured["ratchet-unapproved-runtime-dep"].hermesHits?.length ?? 0) > 0) {
    const hermes = measured["ratchet-unapproved-runtime-dep"].hermesHits!;
    return {
      ok: false,
      reasons: [`ratchet-unapproved-runtime-dep: Hermes dependency forbidden (${hermes.join(", ")})`],
      report: {
        schemaVersion: RATCHET_BASELINE_SCHEMA,
        ok: false,
        dataEqualsAuthority: false,
        proposalOnly: true,
        grantsAuthority: false,
        rootDir,
        baselinePath: "",
        ratchets: [],
      },
    };
  }

  const currentDeps = measured["ratchet-unapproved-runtime-dep"].runtimeDeps ?? [];
  const approvedRuntimeDeps = existing
    ? existing.approvedRuntimeDeps.filter((d) => currentDeps.includes(d)).sort()
    : [...currentDeps].sort();

  const ratchets = {} as Record<RatchetId, RatchetBaselineEntry>;
  for (const id of ALL_RATCHET_IDS) {
    const m = measured[id];
    const prev = existing?.ratchets[id];
    const nextMax = prev ? Math.min(prev.maxCount, m.count) : m.count;
    const mode: RatchetMode = nextMax === 0 ? "strict-zero" : "freeze";
    const entry: RatchetBaselineEntry = { policy: m.policy, mode, maxCount: nextMax };
    if (id === "ratchet-max-file-lines" && m.fileLineCounts) {
      const sortedPins: Record<string, number> = {};
      for (const file of Object.keys(m.fileLineCounts).sort()) {
        const cur = m.fileLineCounts[file]!;
        const prevPin = prev?.pinnedFiles?.[file];
        sortedPins[file] = prevPin !== undefined ? Math.min(prevPin, cur) : cur;
      }
      entry.pinnedFiles = sortedPins;
    }
    ratchets[id] = entry;
  }

  return {
    ok: true,
    baseline: {
      schemaVersion: RATCHET_BASELINE_SCHEMA,
      repo: existing?.repo ?? repoName,
      generatedAt: new Date().toISOString(),
      lineLimit: effectiveLimit,
      approvedRuntimeDeps,
      ratchets,
    },
  };
}

function parseArgs(argv: readonly string[]) {
  let mode: "check" | "update-baseline" = "check";
  let json = false;
  let rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  let baselineRel = "contracts/ratchet-baseline.json";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--check") mode = "check";
    else if (arg === "--update-baseline") mode = "update-baseline";
    else if (arg === "--json") json = true;
    else if (arg === "--root" && argv[i + 1]) rootDir = resolve(argv[++i]!);
    else if (arg === "--baseline" && argv[i + 1]) baselineRel = argv[++i]!;
    else if (arg === "--") continue;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { mode, json, rootDir, baselinePath: resolve(rootDir, baselineRel) };
}

function printHumanReport(report: RatchetReport): void {
  console.log(`Static Ratchets (${report.schemaVersion}) — ${report.ok ? "PASS" : "FAIL"}`);
  for (const r of report.ratchets) {
    const mark = r.passed ? "OK" : "FAIL";
    const promo = r.promotableToZero ? " [promotable->strict-zero]" : "";
    console.log(`  [${mark}] ${r.id} (${r.policy}, ${r.mode}): ${r.currentCount} / max ${r.baselineMax}${promo}`);
    for (const reg of r.regressions) console.log(`         REGRESSION: ${reg}`);
    if (!r.passed) {
      for (const v of r.sampleViolations.slice(0, 5)) {
        const loc = v.line !== undefined ? `${v.file}:${v.line}` : v.file;
        console.log(`         - ${loc}: ${v.detail}`);
      }
    }
  }
}

export function runCli(argv: readonly string[]): number {
  const { mode, json, rootDir, baselinePath } = parseArgs(argv);
  const existing = existsSync(baselinePath)
    ? (JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaselineFile)
    : null;

  if (mode === "update-baseline") {
    const res = buildNextBaseline(rootDir, DEFAULT_REPO_NAME, existing);
    if (!res.ok) {
      if (json) {
        console.log(JSON.stringify({ ok: false, dataEqualsAuthority: false, proposalOnly: true, grantsAuthority: false, reasons: res.reasons, ratchets: res.report.ratchets }, null, 2));
      } else {
        console.error("Baseline update rejected (monotonic ratchet violation):");
        for (const reason of res.reasons) console.error(`  - ${reason}`);
      }
      return 1;
    }
    mkdirSync(dirname(baselinePath), { recursive: true });
    writeFileSync(baselinePath, `${JSON.stringify(res.baseline, null, 2)}\n`, "utf8");
    if (json) {
      console.log(JSON.stringify({ ok: true, dataEqualsAuthority: false, proposalOnly: true, grantsAuthority: false, baselinePath, ratchets: res.baseline.ratchets }, null, 2));
    } else {
      console.log(`Updated baseline: ${baselinePath}`);
      for (const id of ALL_RATCHET_IDS) {
        const entry = res.baseline.ratchets[id];
        console.log(`  - ${id}: ${entry.maxCount} (${entry.mode})`);
      }
    }
    return 0;
  }

  if (!existing) {
    console.error(`Baseline not found: ${baselinePath}. Run with --update-baseline first.`);
    return 1;
  }
  const report = evaluateAgainstBaseline(rootDir, baselinePath, existing);
  if (json) console.log(JSON.stringify(report, null, 2));
  else printHumanReport(report);
  return report.ok ? 0 : 1;
}

const isEntrypoint =
  typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  process.exitCode = runCli(process.argv.slice(2));
}
