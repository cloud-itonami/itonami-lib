import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { UIUX_RULES_BY_ID, type RuleCategory, type RuleSeverity } from "./catalog.ts";

export interface StaticFinding {
  ruleId: string;
  category: RuleCategory;
  severity: RuleSeverity;
  filePath: string;
  lineNumber: number;
  message: string;
  evidence: string;
  remediation: string;
}

export interface StaticAnalysisResult {
  appDir: string;
  uiStack: string;
  osdkReactVersion: string;
  hasOsdkProvider: boolean;
  hasOsdkThemeProvider: boolean;
  hasSemanticMain: boolean;
  hasLiveRegion: boolean;
  hasFocusVisibleRule: boolean;
  reactHookCount: number;
  reactHooksDetected: string[];
  componentCount: number;
  scannedFiles: number;
  findings: StaticFinding[];
  scores: {
    overall: number;
    osdkReact: number;
    responsive: number;
    a11y: number;
    security: number;
  };
}

export interface AnalyzeAppOptions {
  /** Override UI stack detection (for example "osdk-react" or "semantic-view"). */
  uiStack?: string;
}

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".git",
  ".generated",
  ".agent-output",
  "coverage",
  "target",
  "vendor",
]);

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|css|scss|html)$/i;
const CODE_EXT = /\.(?:[cm]?[jt]sx?)$/i;
const UI_COMPONENT_EXT = /\.[jt]sx$/i;
const CSS_EXT = /\.s?css$/i;

const ACTIVE_OSDK_REACT_HOOKS = [
  "useOsdkObjects",
  "useOsdkObject",
  "useLinks",
  "useObjectSet",
  "useOsdkAggregation",
  "useOsdkAction",
  "useOsdkFunction",
  "useOsdkFunctions",
] as const;

const TEST_FILE_PATTERN = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[^./]+$/i;
const DISALLOWED_DDS_PATTERN = /\b(jp[-_]go[-_]dds|jpGoDigitalDesignSystem|dds\.css|dds\.lock|dads-[a-z0-9_-]+|dds-ext-[a-z0-9_-]+)\b/i;
const FIGMA_FIRST_BLOCKER_PATTERN = /\b(figma[-_]first[-_]blocker|figma[-_]blocker|figmaFirstBlocker|BLOCKER_FIGMA)\b/i;
const EXPLICIT_GLOBAL_DIALOG_PATTERN = /(?:^|[^\w$.])(?:window|globalThis|self)\s*\??\.\s*(alert|confirm|prompt)\s*\(/;
const DIALOG_CALL_CANDIDATE_PATTERN = /\b(alert|confirm|prompt)\s*\(/g;
const DECLARATION_MODIFIER_LINE_PATTERN = /^(?:(?:export|default|async|public|private|protected|readonly|static|override|abstract|declare|get|set)\s+)*\*?$/;
const FOUNDRY_V2_ROUTE_PATTERN = /\/api\/v2\/ontologies\b/;
const FOUNDRY_V2_ENGINE_RESPONSE_PATTERN =
  /\bResponse\s*\.\s*json\s*\(|\bnew\s+Response\s*\(|\bcreateServer\s*\(|\b(?:res|reply)\s*\.\s*(?:end|send|writeHead)\s*\(|\b(?:res|reply|c)\s*\.\s*json\s*\(\s*[^)\s]/;
const RAW_BYPASS_PATTERN = /\bengine\s*\.\s*getRows\s*\(|\bclient\s*\([^)]*\)\s*(?:\.[a-zA-Z0-9_]+\([^)]*\))*\s*\.\s*(?:fetchPage|fetchPageWithErrors|fetchOne|applyAction|batchApplyAction)\s*\(/;
const ROOT_COMPONENTS_IMPORT_PATTERN = /(?:from\s+|import\s*\(\s*)["']@osdk\/react-components["']/;
const DANGEROUS_HTML_PATTERN = /\bdangerouslySetInnerHTML\b|\.\s*innerHTML\s*=/;

function maskQuotedStringsPreserveLines(code: string): string {
  let out = "";
  let i = 0;
  let quote: "'" | '"' | null = null;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (quote) {
      if (ch === "\\" && next !== undefined) {
        out += next === "\n" ? " \n" : "  ";
        i += 2;
        continue;
      }
      if (ch === quote) {
        out += ch;
        quote = null;
        i += 1;
        continue;
      }
      out += ch === "\n" ? "\n" : " ";
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function addParamDialogNames(paramList: string, out: Set<string>): void {
  const destructuredRe = /:\s*(alert|confirm|prompt)\b/g;
  for (const m of paramList.matchAll(destructuredRe)) {
    out.add(m[1]);
  }
  const bindingRe = /(?:^|[,{])\s*(?:\.\.\.)?\s*(alert|confirm|prompt)\s*(?=[,}=?:]|$)/g;
  for (const m of paramList.matchAll(bindingRe)) {
    out.add(m[1]);
  }
}

function collectShadowedDialogNames(maskedCode: string): Set<string> {
  const shadowed = new Set<string>();

  for (const m of maskedCode.matchAll(/\bfunction\s*\*?\s*(alert|confirm|prompt)\s*(?:<[^>]*>)?\s*\(/g)) {
    shadowed.add(m[1]);
  }
  for (const m of maskedCode.matchAll(/\b(?:const|let|var)\s+(alert|confirm|prompt)\b/g)) {
    shadowed.add(m[1]);
  }
  for (const m of maskedCode.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    addParamDialogNames(m[1], shadowed);
  }
  for (const m of maskedCode.matchAll(/\bimport\s+(alert|confirm|prompt)\b/g)) {
    shadowed.add(m[1]);
  }
  for (const m of maskedCode.matchAll(/\bimport\s*(?:type\s+)?(?:\*\s+as\s+(alert|confirm|prompt)\b|\{([^}]*)\})/g)) {
    if (m[1]) shadowed.add(m[1]);
    if (m[2]) {
      for (const spec of m[2].matchAll(/(?:^|,)\s*(?:[A-Za-z0-9_$]+\s+as\s+)?(alert|confirm|prompt)(?=\s*(?:,|$))/g)) {
        shadowed.add(spec[1]);
      }
    }
  }
  for (const m of maskedCode.matchAll(/\bfunction(?:\s+[A-Za-z0-9_$]*)?\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g)) {
    addParamDialogNames(m[1], shadowed);
  }
  for (const m of maskedCode.matchAll(/(?:^|[^\w$.])(?:async\s+)?\(([^)]*)\)\s*(?::[^=]+)?=>/g)) {
    addParamDialogNames(m[1], shadowed);
  }
  for (const m of maskedCode.matchAll(/(?:^|[^\w$.])(?:async\s+)?(alert|confirm|prompt)\s*=>/g)) {
    shadowed.add(m[1]);
  }

  return shadowed;
}

function findMatchingParenIndex(line: string, openParenIdx: number): number {
  let depth = 0;
  for (let i = openParenIdx; i < line.length; i += 1) {
    if (line[i] === "(") depth += 1;
    else if (line[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function hasNativeDialogCallOnLine(maskedLine: string, shadowedNames: ReadonlySet<string>): boolean {
  if (EXPLICIT_GLOBAL_DIALOG_PATTERN.test(maskedLine)) {
    return true;
  }

  DIALOG_CALL_CANDIDATE_PATTERN.lastIndex = 0;
  for (const match of maskedLine.matchAll(DIALOG_CALL_CANDIDATE_PATTERN)) {
    const dialogName = match[1];
    const matchIndex = match.index ?? 0;
    const before = maskedLine.slice(0, matchIndex);

    // Skip method calls on local objects (e.g. `dialog.confirm(...)`, `this.confirm(...)`, `ui?.alert(...)`).
    if (/(?:\?\.|\.)\s*$/.test(before)) continue;
    // Skip function declarations (e.g. `function confirm(...)`).
    if (/\bfunction\s*\*?\s*$/.test(before)) continue;

    // Skip class/object/interface method declarations and signatures.
    const trimmedBefore = before.trim();
    const openParenIdx = maskedLine.indexOf("(", matchIndex + dialogName.length);
    const closeParenIdx = openParenIdx >= 0 ? findMatchingParenIndex(maskedLine, openParenIdx) : -1;
    const afterParen = closeParenIdx >= 0 ? maskedLine.slice(closeParenIdx + 1) : "";

    if (
      /\b(?:async|public|private|protected|readonly|static|override|abstract|declare|get|set)\s+\*?$/.test(before) ||
      (trimmedBefore.length > 0 && DECLARATION_MODIFIER_LINE_PATTERN.test(trimmedBefore))
    ) {
      continue;
    }
    if (trimmedBefore === "" || /[{,]$/.test(trimmedBefore)) {
      if (/^\s*(?::\s*[^;?]+)?\{/.test(afterParen) || /^\s*:\s*[^?]+;/.test(afterParen)) {
        continue;
      }
    }

    // Skip calls to locally declared / imported / parameter-shadowed helpers.
    if (shadowedNames.has(dialogName)) continue;

    return true;
  }

  return false;
}

/**
 * Determine whether a source file implements a local Foundry v2 HTTP/mock engine
 * rather than a `@osdk/client` consumer adapter (such as `osdk/client.mts`).
 */
export function isLocalFoundryV2EngineFile(cleanedCode: string, relFilePath: string): boolean {
  if (TEST_FILE_PATTERN.test(relFilePath)) return false;
  if (/\bInProcessFoundryHost\b/.test(cleanedCode)) return false;
  if (!FOUNDRY_V2_ROUTE_PATTERN.test(cleanedCode)) return false;
  return FOUNDRY_V2_ENGINE_RESPONSE_PATTERN.test(cleanedCode);
}

function stripCommentsPreserveLines(code: string): string {
  // Replace block and line comments with spaces while keeping newlines intact for accurate line numbers.
  let out = "";
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (inSingle) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (inTemplate) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "`") inTemplate = false;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < code.length && code[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < code.length && !(code[i] === "*" && code[i + 1] === "/")) {
        out += code[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < code.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    out += ch;
    i += 1;
  }
  return out;
}

function makeFinding(
  ruleId: string,
  filePath: string,
  lineNumber: number,
  message: string,
  evidence: string,
): StaticFinding {
  const rule = UIUX_RULES_BY_ID[ruleId];
  return {
    ruleId,
    category: rule?.category ?? "osdkReact",
    severity: rule?.severity ?? "error",
    filePath,
    lineNumber,
    message,
    evidence: evidence.trim().slice(0, 180),
    remediation: rule?.remediation ?? "Resolve the reported UIUX rule violation.",
  };
}

function collectFiles(root: string): string[] {
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      const rel = relative(root, full).replace(/\\/g, "/");
      if (rel === "ontology/sdk" || rel.startsWith("ontology/sdk/") || /^\.sdk-(?:new|previous)-/.test(entry.name)) {
        continue;
      }
      if (entry.isDirectory()) {
        if (rel === "test" || rel.startsWith("test/") || rel === "tests" || rel.startsWith("tests/") || rel === "scripts" || rel.startsWith("scripts/")) {
          continue;
        }
        walk(full);
      } else if (entry.isFile() && SOURCE_EXT.test(entry.name)) {
        files.push(full);
      }
    }
  }
  walk(root);
  return files.sort();
}

export function computeCategoryScores(findings: ReadonlyArray<{ category: RuleCategory; severity: RuleSeverity }>): {
  overall: number;
  osdkReact: number;
  responsive: number;
  a11y: number;
  security: number;
} {
  const scores: Record<RuleCategory, number> = {
    osdkReact: 100,
    responsive: 100,
    a11y: 100,
    security: 100,
  };
  for (const f of findings) {
    const penalty = f.severity === "error" ? 25 : 8;
    scores[f.category] = Math.max(0, scores[f.category] - penalty);
  }
  const overall = Math.round((scores.osdkReact + scores.responsive + scores.a11y + scores.security) / 4);
  return { overall, ...scores };
}

/**
 * Statically analyze a target Itonami application directory for @osdk/react wiring,
 * restricted-guest security invariants, accessibility markup, and Foundry v2 contracts.
 */
export function analyzeAppDirectory(appDir: string, options: AnalyzeAppOptions = {}): StaticAnalysisResult {
  const root = resolve(appDir);
  const pkgPath = join(root, "package.json");
  let osdkReactVersion = "none";
  let detectedStack = options.uiStack ?? "semantic-view";

  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      const allDeps = { ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies };
      if (allDeps["@osdk/react"]) {
        osdkReactVersion = String(allDeps["@osdk/react"]);
        if (!options.uiStack) detectedStack = "osdk-react";
      } else if (allDeps.react && !options.uiStack) {
        detectedStack = "react";
      }
    } catch {
      // Malformed package.json leaves defaults.
    }
  }

  const files = collectFiles(root);
  const findings: StaticFinding[] = [];
  const hooksDetected = new Set<string>();
  let reactHookCount = 0;
  let componentCount = 0;
  let hasOsdkProvider = false;
  let hasOsdkThemeProvider = false;
  let hasSemanticMain = false;
  let hasLiveRegion = false;
  let hasFocusVisibleRule = false;
  let anyTsxFile = false;

  for (const file of files) {
    const rel = relative(root, file).replace(/\\/g, "/");
    const ext = extname(file).toLowerCase();
    const raw = readFileSync(file, "utf8");
    const isCode = CODE_EXT.test(ext);
    const isComponent = UI_COMPONENT_EXT.test(ext);
    const isCss = CSS_EXT.test(ext);
    if (isComponent) anyTsxFile = true;

    const isTestFile = TEST_FILE_PATTERN.test(rel);
    const cleaned = isCode || isCss ? stripCommentsPreserveLines(raw) : raw;
    const maskedCode = isCode ? maskQuotedStringsPreserveLines(cleaned) : cleaned;
    const shadowedDialogNames = isCode ? collectShadowedDialogNames(maskedCode) : new Set<string>();
    const lines = cleaned.split("\n");
    const maskedLines = maskedCode.split("\n");

    if (!isTestFile && DISALLOWED_DDS_PATTERN.test(basename(file))) {
      findings.push(makeFinding("no-jp-go-dds", rel, 1, `Disallowed design-system filename: ${rel}`, rel));
    }

    if (isComponent) {
      // Count exported or top-level React function components (PascalCase function/const returning JSX).
      const componentMatches = cleaned.match(/\b(?:export\s+)?(?:default\s+)?function\s+[A-Z][A-Za-z0-9_]*\s*\(|\b(?:export\s+)?const\s+[A-Z][A-Za-z0-9_]*\s*(?::[^=]+)?=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>/g);
      componentCount += componentMatches ? componentMatches.length : 0;
    }

    if (isCode) {
      if (/\bOsdkProvider\b/.test(cleaned) && /["']@osdk\/react["']/.test(cleaned) && /<OsdkProvider\b/.test(cleaned)) {
        hasOsdkProvider = true;
      }
      if (/\bOsdkThemeProvider\b/.test(cleaned) && /<OsdkThemeProvider\b/.test(cleaned)) {
        hasOsdkThemeProvider = true;
      }
      for (const hook of ACTIVE_OSDK_REACT_HOOKS) {
        const re = new RegExp(`\\b${hook}\\s*\\(`, "g");
        const matches = cleaned.match(re);
        if (matches && matches.length > 0) {
          hooksDetected.add(hook);
          reactHookCount += matches.length;
        }
      }

      // Local Foundry v2 mock/host engine contract check (excludes @osdk/client consumer adapters and tests)
      const servesFoundryV2 = isLocalFoundryV2EngineFile(cleaned, rel);
      if (servesFoundryV2) {
        const hasFullMetadata = /\bfullMetadata\b/.test(cleaned);
        const hasEdits = /\bedits\b/.test(cleaned);
        if (!hasFullMetadata || !hasEdits) {
          const missing = [!hasFullMetadata ? "fullMetadata" : "", !hasEdits ? "action edits" : ""].filter(Boolean).join(" and ");
          findings.push(
            makeFinding(
              "osdk-foundry-v2-contract",
              rel,
              1,
              `Local Foundry v2 handler in ${rel} is missing ${missing}`,
              `Found /api/v2/ontologies handler without ${missing}`,
            ),
          );
        }
      }
    }

    if (isComponent || ext === ".html") {
      if (/<main\b/i.test(cleaned)) hasSemanticMain = true;
      if (/\brole\s*=\s*["'](?:alert|status)["']/i.test(cleaned)) hasLiveRegion = true;
    }

    if (isCss && /:focus-visible\b/.test(cleaned)) {
      hasFocusVisibleRule = true;
    }

    lines.forEach((line, idx) => {
      const lineNumber = idx + 1;
      const maskedLine = maskedLines[idx] ?? line;
      if (!isTestFile && DISALLOWED_DDS_PATTERN.test(line)) {
        findings.push(
          makeFinding("no-jp-go-dds", rel, lineNumber, `Disallowed jp-go-dds / DADS reference in ${rel}`, line),
        );
      }
      if (FIGMA_FIRST_BLOCKER_PATTERN.test(line)) {
        findings.push(
          makeFinding("no-figma-first-blocker", rel, lineNumber, `Legacy figma-first blocker reference in ${rel}`, line),
        );
      }
      if (isCode) {
        if (DANGEROUS_HTML_PATTERN.test(line)) {
          findings.push(
            makeFinding("no-dangerously-set-inner-html", rel, lineNumber, `Unsafe HTML injection sink in ${rel}`, line),
          );
        }
        if (hasNativeDialogCallOnLine(maskedLine, shadowedDialogNames)) {
          findings.push(
            makeFinding("no-native-dialog", rel, lineNumber, `Native dialog API call in ${rel}`, line),
          );
        }
        if (ROOT_COMPONENTS_IMPORT_PATTERN.test(line)) {
          findings.push(
            makeFinding(
              "osdk-component-subpaths",
              rel,
              lineNumber,
              `Root '@osdk/react-components' barrel import in ${rel}`,
              line,
            ),
          );
        }
        if (isComponent && RAW_BYPASS_PATTERN.test(line)) {
          findings.push(
            makeFinding(
              "osdk-no-raw-bypass",
              rel,
              lineNumber,
              `UI component bypasses @osdk/react hooks with imperative client/engine call in ${rel}`,
              line,
            ),
          );
        }
      }
    });
  }

  const isOsdkReactApp = detectedStack === "osdk-react" || osdkReactVersion !== "none" || anyTsxFile;
  if (isOsdkReactApp) {
    if (!hasOsdkProvider) {
      findings.push(
        makeFinding(
          "osdk-react-provider",
          "src/",
          1,
          "No <OsdkProvider> from '@osdk/react' found in application entrypoint",
          "missing OsdkProvider",
        ),
      );
    }
    if (reactHookCount === 0) {
      findings.push(
        makeFinding(
          "osdk-react-hooks",
          "src/",
          1,
          "No active @osdk/react data or action hooks found in application sources",
          "reactHookCount=0",
        ),
      );
    }
    if (!hasOsdkThemeProvider) {
      findings.push(
        makeFinding(
          "osdk-theme-provider",
          "src/",
          1,
          "No <OsdkThemeProvider> found in application root",
          "missing OsdkThemeProvider",
        ),
      );
    }
  }

  if (files.length > 0 && (!hasSemanticMain || !hasLiveRegion)) {
    const missing = [!hasSemanticMain ? "<main> landmark" : "", !hasLiveRegion ? 'role="alert"|"status" live region' : ""]
      .filter(Boolean)
      .join(" and ");
    findings.push(
      makeFinding("a11y-semantic-landmarks", "src/", 1, `Missing ${missing}`, missing),
    );
  }

  const scores = computeCategoryScores(findings);

  return {
    appDir: root,
    uiStack: detectedStack,
    osdkReactVersion,
    hasOsdkProvider,
    hasOsdkThemeProvider,
    hasSemanticMain,
    hasLiveRegion,
    hasFocusVisibleRule,
    reactHookCount,
    reactHooksDetected: [...hooksDetected].sort(),
    componentCount,
    scannedFiles: files.length,
    findings,
    scores,
  };
}
