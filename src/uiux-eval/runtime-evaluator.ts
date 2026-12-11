import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  STANDARD_VIEWPORT_PROFILES,
  UIUX_RULES_BY_ID,
  type RuleCategory,
  type RuleSeverity,
  type ViewportProfileSpec,
} from "./catalog.ts";

export interface DomResponsiveSnapshot {
  scrollWidthPx: number;
  viewportWidthPx: number;
  minTapTargetPx: number;
  textContrastRatio: number;
  actionContrastRatio: number;
  focusOutlinePx: number;
  layoutModeObserved: string;
}

/**
 * Pluggable browser page adapter so runtime responsive evaluation works with Playwright
 * (when installed) and with deterministic unit/browser-stub adapters without heavy deps.
 */
export interface RuntimePageAdapter {
  prepareProfile?(profile: ViewportProfileSpec): Promise<void>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  emulateMedia(options: { colorScheme: "light" | "dark"; reducedMotion: "reduce" | "no-preference" }): Promise<void>;
  goto(url: string): Promise<void>;
  setRootFontScale?(fontScalePct: number): Promise<void>;
  measureDom(profile: ViewportProfileSpec): Promise<DomResponsiveSnapshot>;
  getExternalRequestUrls(): Promise<string[]> | string[];
  getConsoleErrors(): Promise<string[]> | string[];
  resetTelemetry?(): Promise<void> | void;
  close?(): Promise<void>;
}

export interface RuntimeMeasurementRecord {
  profile: ViewportProfileSpec;
  scrollWidthPx: number;
  viewportWidthPx: number;
  hasHorizontalOverflow: boolean;
  minTapTargetPx: number;
  textContrastRatio: number;
  actionContrastRatio: number;
  focusOutlinePx: number;
  layoutModeObserved: string;
  externalRequestCount: number;
  consoleErrorCount: number;
  passed: boolean;
  failureReasons: string[];
}

export interface RuntimeFinding {
  ruleId: string;
  category: RuleCategory;
  severity: RuleSeverity;
  viewportProfileId: string;
  message: string;
  evidence: string;
  remediation: string;
}

export interface RuntimeMatrixEvaluation {
  url: string;
  measurements: RuntimeMeasurementRecord[];
  findings: RuntimeFinding[];
  compactPassed: boolean;
  expandedPassed: boolean;
  responsivePassed: boolean;
}

export interface MeasureResponsiveMatrixOptions {
  url: string;
  profiles?: readonly ViewportProfileSpec[];
  allowedOrigins?: readonly string[];
}

function makeRuntimeFinding(
  ruleId: string,
  viewportProfileId: string,
  message: string,
  evidence: string,
): RuntimeFinding {
  const rule = UIUX_RULES_BY_ID[ruleId];
  return {
    ruleId,
    category: rule?.category ?? "responsive",
    severity: rule?.severity ?? "error",
    viewportProfileId,
    message,
    evidence: evidence.slice(0, 180),
    remediation: rule?.remediation ?? "Fix the responsive measurement failure.",
  };
}

/**
 * Evaluate a URL across the viewport matrix using an injected RuntimePageAdapter.
 */
export async function measureResponsiveMatrix(
  adapter: RuntimePageAdapter,
  options: MeasureResponsiveMatrixOptions,
): Promise<RuntimeMatrixEvaluation> {
  const profiles = options.profiles ?? STANDARD_VIEWPORT_PROFILES;
  const pageOrigin = (() => {
    try {
      return new URL(options.url).origin;
    } catch {
      return "";
    }
  })();
  const allowedOrigins = new Set([pageOrigin, ...(options.allowedOrigins ?? [])].filter(Boolean));

  const measurements: RuntimeMeasurementRecord[] = [];
  const findings: RuntimeFinding[] = [];

  for (const profile of profiles) {
    await adapter.resetTelemetry?.();
    await adapter.prepareProfile?.(profile);
    await adapter.setViewportSize({ width: profile.widthPx, height: profile.heightPx });
    await adapter.emulateMedia({
      colorScheme: profile.colorScheme,
      reducedMotion: profile.reducedMotion ? "reduce" : "no-preference",
    });
    await adapter.goto(options.url);
    if (adapter.setRootFontScale) {
      await adapter.setRootFontScale(profile.fontScalePct);
    }

    const dom = await adapter.measureDom(profile);
    const allReqUrls = await adapter.getExternalRequestUrls();
    const externalUrls = allReqUrls.filter((raw) => {
      try {
        const u = new URL(raw);
        if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return false;
        return !allowedOrigins.has(u.origin);
      } catch {
        return false;
      }
    });
    const consoleErrors = await adapter.getConsoleErrors();

    const hasHorizontalOverflow = dom.scrollWidthPx > dom.viewportWidthPx;
    const minRequiredTarget = profile.pointerType === "coarse" ? 48 : 44;
    const failureReasons: string[] = [];

    if (hasHorizontalOverflow) {
      failureReasons.push(`horizontal overflow (${dom.scrollWidthPx}px > ${dom.viewportWidthPx}px)`);
      findings.push(
        makeRuntimeFinding(
          "responsive-zero-overflow",
          profile.profileId,
          `Horizontal overflow on ${profile.profileId}: scrollWidth ${dom.scrollWidthPx}px > viewport ${dom.viewportWidthPx}px`,
          `scrollWidth=${dom.scrollWidthPx}, viewportWidth=${dom.viewportWidthPx}`,
        ),
      );
    }
    if (dom.minTapTargetPx < minRequiredTarget) {
      failureReasons.push(`tap target ${dom.minTapTargetPx}px < ${minRequiredTarget}px`);
      findings.push(
        makeRuntimeFinding(
          "responsive-tap-targets",
          profile.profileId,
          `Minimum tap target ${dom.minTapTargetPx}px below ${minRequiredTarget}px on ${profile.profileId}`,
          `minTapTargetPx=${dom.minTapTargetPx}, required=${minRequiredTarget}`,
        ),
      );
    }
    if (dom.textContrastRatio < 4.5 || dom.actionContrastRatio < 3.0) {
      failureReasons.push(`contrast text=${dom.textContrastRatio}:1 action=${dom.actionContrastRatio}:1`);
      findings.push(
        makeRuntimeFinding(
          "a11y-wcag-contrast",
          profile.profileId,
          `WCAG AA contrast threshold missed on ${profile.profileId}`,
          `textContrastRatio=${dom.textContrastRatio}, actionContrastRatio=${dom.actionContrastRatio}`,
        ),
      );
    }
    if (dom.focusOutlinePx < 3.0) {
      failureReasons.push(`focus outline ${dom.focusOutlinePx}px < 3px`);
      findings.push(
        makeRuntimeFinding(
          "a11y-focus-visible",
          profile.profileId,
          `Focus outline ${dom.focusOutlinePx}px below 3px minimum on ${profile.profileId}`,
          `focusOutlinePx=${dom.focusOutlinePx}`,
        ),
      );
    }
    if (externalUrls.length > 0) {
      failureReasons.push(`${externalUrls.length} external request(s)`);
      findings.push(
        makeRuntimeFinding(
          "runtime-zero-external-requests",
          profile.profileId,
          `Detected ${externalUrls.length} external network request(s) on ${profile.profileId}`,
          externalUrls.slice(0, 3).join(", "),
        ),
      );
    }
    if (consoleErrors.length > 0) {
      failureReasons.push(`${consoleErrors.length} console/page error(s)`);
      findings.push(
        makeRuntimeFinding(
          "runtime-zero-console-errors",
          profile.profileId,
          `Detected ${consoleErrors.length} runtime console/page error(s) on ${profile.profileId}`,
          consoleErrors.slice(0, 3).join("; "),
        ),
      );
    }

    measurements.push({
      profile,
      scrollWidthPx: Math.round(dom.scrollWidthPx),
      viewportWidthPx: Math.round(dom.viewportWidthPx),
      hasHorizontalOverflow,
      minTapTargetPx: dom.minTapTargetPx,
      textContrastRatio: dom.textContrastRatio,
      actionContrastRatio: dom.actionContrastRatio,
      focusOutlinePx: dom.focusOutlinePx,
      layoutModeObserved: dom.layoutModeObserved,
      externalRequestCount: externalUrls.length,
      consoleErrorCount: consoleErrors.length,
      passed: failureReasons.length === 0,
      failureReasons,
    });
  }

  const compactList = measurements.filter((m) => m.profile.viewportClass === "compact");
  const expandedList = measurements.filter((m) => m.profile.viewportClass === "expanded");
  const compactPassed = compactList.length > 0 && compactList.every((m) => m.passed);
  const expandedPassed = expandedList.length > 0 && expandedList.every((m) => m.passed);

  if (!compactPassed || !expandedPassed) {
    findings.push(
      makeRuntimeFinding(
        "responsive-compact-expanded-adaptation",
        compactPassed ? "desktop-1280" : "mobile-360",
        "Compact and expanded responsive viewport matrix did not both pass",
        `compactPassed=${compactPassed}, expandedPassed=${expandedPassed}`,
      ),
    );
  }

  const responsivePassed = compactPassed && expandedPassed && measurements.every((m) => m.passed);

  return {
    url: options.url,
    measurements,
    findings,
    compactPassed,
    expandedPassed,
    responsivePassed,
  };
}

/** Browser-side DOM measurement script injected when using Playwright. */
export const BROWSER_DOM_MEASURE_SCRIPT = `
(() => {
  const CONTROL_SELECTOR = "button, a[href], input, select, textarea, [role='button'], [role='tab']";

  const parseRgba = (str) => {
    if (!str) return null;
    const trimmed = String(str).trim().toLowerCase();
    if (trimmed === "transparent") return [0, 0, 0, 0];
    const m = /^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*(?:,\\s*|\\s+)(\\d+(?:\\.\\d+)?)\\s*(?:,\\s*|\\s+)(\\d+(?:\\.\\d+)?)(?:\\s*(?:,|\\/)\\s*(\\d*\\.?\\d+%?))?\\s*\\)$/.exec(trimmed);
    if (!m) return null;
    let a = 1;
    if (m[4] !== undefined) {
      a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (!Number.isFinite(a)) a = 1;
    }
    return [Number(m[1]), Number(m[2]), Number(m[3]), Math.max(0, Math.min(1, a))];
  };

  const blendOver = ([r, g, b, a], [br, bg, bb]) => [
    r * a + br * (1 - a),
    g * a + bg * (1 - a),
    b * a + bb * (1 - a),
  ];

  const relLum = ([r, g, b]) => {
    const ch = [r, g, b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };

  const contrast = (fg, bg) => {
    const l1 = relLum(fg);
    const l2 = relLum(bg);
    return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
  };

  const getStyle = (win, el) => {
    try {
      return win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(el) : getComputedStyle(el);
    } catch {
      return getComputedStyle(el);
    }
  };

  const isDarkCanvas = (doc, win) => {
    const prefersDark = Boolean(
      win && typeof win.matchMedia === "function" && win.matchMedia("(prefers-color-scheme: dark)").matches,
    );
    const docEl = doc.documentElement;
    const body = doc.body;
    const docScheme = String((docEl ? getStyle(win, docEl).colorScheme : "") || "").toLowerCase();
    const bodyScheme = String((body ? getStyle(win, body).colorScheme : "") || "").toLowerCase();
    const metaEl = doc.querySelector ? doc.querySelector('meta[name="color-scheme"]') : null;
    const metaScheme = String((metaEl && metaEl.getAttribute("content")) || "").toLowerCase();
    const combinedScheme = (docScheme + " " + bodyScheme + " " + metaScheme).trim();

    if (combinedScheme.includes("dark") && !combinedScheme.includes("light")) return true;
    if (combinedScheme.includes("dark") && prefersDark) return true;
    if (prefersDark && body) {
      const bodyFg = parseRgba(getStyle(win, body).color);
      if (bodyFg && bodyFg[3] > 0 && relLum([bodyFg[0], bodyFg[1], bodyFg[2]]) > 0.5) return true;
    }
    return false;
  };

  const resolveBackground = (startEl, doc, win, defaultBg) => {
    const layers = [];
    let cur = startEl;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const bg = parseRgba(getStyle(win, cur).backgroundColor);
      if (bg && bg[3] > 0) {
        layers.push(bg);
        if (bg[3] >= 0.999) break;
      }
      if (cur === doc.documentElement) break;
      cur = cur.parentElement || (cur !== doc.body && doc.body ? doc.body : doc.documentElement);
    }
    let resolved = defaultBg;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      resolved = blendOver(layers[i], resolved);
    }
    return resolved;
  };

  const resolveForeground = (el, bgRgb, win, defaultFg) => {
    const fg = parseRgba(getStyle(win, el).color);
    if (!fg || fg[3] <= 0) return defaultFg;
    return fg[3] >= 0.999 ? [fg[0], fg[1], fg[2]] : blendOver(fg, bgRgb);
  };

  const findTargetContext = (rootDoc, rootWin, depth) => {
    const ownControls = [...rootDoc.querySelectorAll(CONTROL_SELECTOR)];
    if (ownControls.length > 0 || depth >= 3) {
      return { doc: rootDoc, win: rootWin, controls: ownControls, enteredIframe: depth > 0 };
    }
    const iframes = [...rootDoc.querySelectorAll("iframe")];
    let fallbackGuest = null;
    for (const frame of iframes) {
      try {
        const childDoc = frame.contentDocument;
        const childWin = frame.contentWindow || rootWin;
        if (!childDoc || !childDoc.documentElement) continue;
        const nested = findTargetContext(childDoc, childWin, depth + 1);
        if (nested.controls.length > 0) return nested;
        if (!fallbackGuest && childDoc.body && childDoc.body.children && childDoc.body.children.length > 0) {
          fallbackGuest = { doc: childDoc, win: childWin, controls: nested.controls, enteredIframe: true };
        }
      } catch {
        // Cross-origin or opaque-origin sandboxed iframe; inaccessible from parent realm.
      }
    }
    if (fallbackGuest) return fallbackGuest;
    return { doc: rootDoc, win: rootWin, controls: ownControls, enteredIframe: depth > 0 };
  };

  const target = findTargetContext(document, window, 0);
  const targetDoc = target.doc;
  const targetWin = target.win;
  const targetDocEl = targetDoc.documentElement || document.documentElement;
  const targetBody = targetDoc.body || targetDocEl;

  const outerViewportWidthPx = window.innerWidth;
  const outerScrollWidthPx = document.documentElement ? document.documentElement.scrollWidth : 0;
  const innerViewportWidthPx =
    (targetWin && targetWin.innerWidth) || (targetDocEl && targetDocEl.clientWidth) || outerViewportWidthPx;
  const innerScrollWidthPx = targetDocEl ? targetDocEl.scrollWidth : 0;
  const viewportWidthPx = target.enteredIframe ? innerViewportWidthPx : outerViewportWidthPx;
  const scrollWidthPx = target.enteredIframe
    ? Math.max(innerScrollWidthPx, outerScrollWidthPx > outerViewportWidthPx ? outerScrollWidthPx : 0)
    : outerScrollWidthPx;

  const darkCanvas = isDarkCanvas(targetDoc, targetWin);
  const defaultBg = darkCanvas ? [18, 18, 18] : [255, 255, 255];
  const defaultFg = darkCanvas ? [255, 255, 255] : [0, 0, 0];

  const bodyBgRgb = resolveBackground(targetBody, targetDoc, targetWin, defaultBg);
  const bodyFgRgb = resolveForeground(targetBody, bodyBgRgb, targetWin, defaultFg);
  const textContrastRatio = contrast(bodyFgRgb, bodyBgRgb);

  const controls = target.controls;
  let minTapTargetPx = controls.length === 0 ? 48 : Infinity;
  let actionContrastRatio = textContrastRatio;
  let focusOutlinePx = 3;
  let firstVisibleFocusable = null;

  for (const el of controls) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (!firstVisibleFocusable && typeof el.focus === "function" && !el.disabled) {
      firstVisibleFocusable = el;
    }
    minTapTargetPx = Math.min(minTapTargetPx, Math.min(rect.width, rect.height));
    const elBgRgb = resolveBackground(el, targetDoc, targetWin, defaultBg);
    const elFgRgb = resolveForeground(el, elBgRgb, targetWin, bodyFgRgb);
    const c = contrast(elFgRgb, elBgRgb);
    if (c > 0) actionContrastRatio = Math.min(actionContrastRatio, c);
  }
  if (!Number.isFinite(minTapTargetPx)) minTapTargetPx = 48;

  const firstFocusable =
    firstVisibleFocusable || controls.find((el) => typeof el.focus === "function" && !el.disabled) || controls[0];
  if (firstFocusable && typeof firstFocusable.focus === "function") {
    firstFocusable.focus();
    const focusStyle = getStyle(targetWin, firstFocusable);
    const outlineWidth = parseFloat(focusStyle.outlineWidth || focusStyle.outline || "0");
    if (Number.isFinite(outlineWidth)) focusOutlinePx = outlineWidth;
  }

  const layoutModeObserved = viewportWidthPx <= 600 ? "compact" : viewportWidthPx < 1024 ? "medium" : "expanded";
  return {
    scrollWidthPx,
    viewportWidthPx,
    minTapTargetPx: Number(minTapTargetPx.toFixed(1)),
    textContrastRatio,
    actionContrastRatio,
    focusOutlinePx,
    layoutModeObserved,
  };
})()
`;

export interface PlaywrightContextOptions {
  viewport: { width: number; height: number };
  colorScheme: "light" | "dark";
  reducedMotion: "reduce" | "no-preference";
  hasTouch: boolean;
  isMobile: boolean;
}

/**
 * Build Playwright browser context options for a viewport profile.
 * Sets `hasTouch: true, isMobile: true` when `profile.pointerType === "coarse"`
 * so CSS `@media (pointer: coarse)` rules activate accurately.
 */
export function buildPlaywrightContextOptions(profile: ViewportProfileSpec): PlaywrightContextOptions {
  const isCoarse = profile.pointerType === "coarse";
  return {
    viewport: { width: profile.widthPx, height: profile.heightPx },
    colorScheme: profile.colorScheme,
    reducedMotion: profile.reducedMotion ? "reduce" : "no-preference",
    hasTouch: isCoarse,
    isMobile: isCoarse,
  };
}

export interface ResolvePlaywrightOptions {
  searchDirs?: readonly string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  execPath?: string;
  includeDefaults?: boolean;
}

const PLAYWRIGHT_PACKAGES = ["playwright-core", "playwright"] as const;

function collectNodeModuleSearchRoots(options: ResolvePlaywrightOptions = {}): string[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const includeDefaults = options.includeDefaults ?? true;
  const rawDirs: string[] = [];

  if (options.searchDirs) {
    for (const dir of options.searchDirs) {
      if (dir) rawDirs.push(resolve(dir));
    }
  }
  if (includeDefaults) {
    rawDirs.push(process.cwd());

    if (env.NODE_PATH) {
      for (const entry of env.NODE_PATH.split(delimiter)) {
        if (entry.trim()) rawDirs.push(resolve(entry.trim()));
      }
    }

    // Global node_modules candidates relative to Node runtime, npm/pnpm prefixes, and OS defaults.
    if (execPath) {
      rawDirs.push(resolve(dirname(execPath), "..", "lib", "node_modules"));
    }
    if (env.npm_config_prefix) {
      rawDirs.push(resolve(env.npm_config_prefix, "lib", "node_modules"));
    }
    if (env.PNPM_HOME) {
      rawDirs.push(resolve(env.PNPM_HOME, "global", "5", "node_modules"));
      rawDirs.push(resolve(env.PNPM_HOME, "node_modules"));
    }
    if (platform === "darwin") {
      rawDirs.push("/opt/homebrew/lib/node_modules", "/usr/local/lib/node_modules");
    } else if (platform === "linux") {
      rawDirs.push("/usr/local/lib/node_modules", "/usr/lib/node_modules", "/usr/share/nodejs");
    }
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const dir of rawDirs) {
    const normalized = resolve(dir);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(normalized);
    }
  }
  return unique;
}

/**
 * Resolve the entry file path for `playwright-core` or `playwright` using `createRequire`
 * across workspace directories, `NODE_PATH`, and global `node_modules` roots.
 */
export function resolvePlaywrightPackagePath(options: ResolvePlaywrightOptions = {}): string | undefined {
  const roots = collectNodeModuleSearchRoots(options);
  for (const pkgName of PLAYWRIGHT_PACKAGES) {
    for (const root of roots) {
      // When root itself is a `node_modules` directory, anchor createRequire in its parent
      // so Node resolves `<root>/<pkgName>` directly.
      const anchorDir = basename(root) === "node_modules" ? dirname(root) : root;
      try {
        const req = createRequire(join(anchorDir, "__itonami_playwright_resolve__.cjs"));
        const resolved = req.resolve(pkgName);
        if (resolved) return resolved;
      } catch {
        // Try next candidate directory
      }
    }
  }
  return undefined;
}

function unwrapPlaywrightModule(mod: any): any {
  if (mod?.chromium?.launch) return mod;
  if (mod?.default?.chromium?.launch) return mod.default;
  return undefined;
}

/**
 * Load `playwright-core` (or `playwright`) with standard ESM import first, falling back
 * to `createRequire` resolution across workspace and global `node_modules`.
 */
export async function loadPlaywrightModule(options: ResolvePlaywrightOptions = {}): Promise<any> {
  // When caller passes explicit searchDirs (e.g. target appDir or isolated test dir),
  // prefer createRequire resolution from those directories before falling back to ambient import.
  if (options.searchDirs && options.searchDirs.length > 0) {
    const fromExplicit = resolvePlaywrightPackagePath({
      searchDirs: options.searchDirs,
      includeDefaults: false,
    });
    if (fromExplicit) {
      const loaded = await importResolvedPlaywright(fromExplicit);
      if (loaded) return loaded;
    }
  }

  for (const pkgName of PLAYWRIGHT_PACKAGES) {
    try {
      const mod = unwrapPlaywrightModule(await import(pkgName));
      if (mod) return mod;
    } catch {
      // Try next package or createRequire fallback
    }
  }

  const resolvedPath = resolvePlaywrightPackagePath(options);
  if (resolvedPath) {
    const loaded = await importResolvedPlaywright(resolvedPath);
    if (loaded) return loaded;
  }

  return undefined;
}

async function importResolvedPlaywright(resolvedPath: string): Promise<any> {
  try {
    const mod = unwrapPlaywrightModule(await import(pathToFileURL(resolvedPath).href));
    if (mod) return mod;
  } catch {
    // Fall back to CJS require when ESM loader cannot import resolved entry directly
  }
  try {
    const req = createRequire(resolvedPath);
    const mod = unwrapPlaywrightModule(req(resolvedPath));
    if (mod) return mod;
  } catch {
    // Unable to load resolved path
  }
  return undefined;
}

export interface ResolveChromiumOptions {
  executablePath?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  fileExists?: (path: string) => boolean;
}

const LINUX_CHROMIUM_PATHS = [
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/snap/bin/chromium",
] as const;

const DARWIN_CHROMIUM_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
] as const;

const WIN32_CHROMIUM_PATHS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
] as const;

/**
 * Return existing system Chrome/Chromium executable paths for the current platform
 * (including Linux Chromium paths inside Awai VM such as `/usr/bin/chromium`,
 * `/usr/bin/chromium-browser`, and `/usr/bin/google-chrome`).
 */
export function resolveSystemChromiumPaths(options: ResolveChromiumOptions = {}): string[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const checkExists = options.fileExists ?? existsSync;

  const candidates: string[] = [];
  if (options.executablePath) {
    candidates.push(options.executablePath);
  }
  for (const key of ["ITONAMI_CHROME_PATH", "CHROME_PATH", "CHROMIUM_PATH", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"]) {
    const val = env[key]?.trim();
    if (val) candidates.push(val);
  }

  const platformDefaults =
    platform === "linux"
      ? LINUX_CHROMIUM_PATHS
      : platform === "darwin"
        ? DARWIN_CHROMIUM_PATHS
        : platform === "win32"
          ? WIN32_CHROMIUM_PATHS
          : [];
  candidates.push(...platformDefaults);

  const seen = new Set<string>();
  const existing: string[] = [];
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    if (candidate === options.executablePath || checkExists(candidate)) {
      existing.push(candidate);
    }
  }
  return existing;
}

export interface PlaywrightLaunchCandidate {
  label: string;
  options: Record<string, unknown>;
}

/**
 * Build ordered Chromium launch attempts:
 * 1. Explicit `--chrome-path` / `executablePath` when specified by the caller.
 * 2. Otherwise: env-configured path (if any), Playwright default bundled Chromium,
 *    `channel: "chrome"`, and detected system Chrome/Chromium executables.
 */
export function buildPlaywrightLaunchCandidates(
  options: ResolveChromiumOptions & { channel?: string } = {},
): PlaywrightLaunchCandidate[] {
  if (options.executablePath) {
    return [
      {
        label: `executablePath(${options.executablePath})`,
        options: { headless: true, executablePath: options.executablePath },
      },
    ];
  }

  const env = options.env ?? process.env;
  const checkExists = options.fileExists ?? existsSync;
  const candidates: PlaywrightLaunchCandidate[] = [];
  const seenExecPaths = new Set<string>();

  for (const key of ["ITONAMI_CHROME_PATH", "CHROME_PATH", "CHROMIUM_PATH", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"]) {
    const val = env[key]?.trim();
    if (val && !seenExecPaths.has(val) && checkExists(val)) {
      seenExecPaths.add(val);
      candidates.push({
        label: `env:${key}(${val})`,
        options: { headless: true, executablePath: val },
      });
    }
  }

  if (options.channel) {
    candidates.push({
      label: `channel(${options.channel})`,
      options: { headless: true, channel: options.channel },
    });
  } else {
    candidates.push({
      label: "bundled-chromium",
      options: { headless: true },
    });
    candidates.push({
      label: "channel(chrome)",
      options: { headless: true, channel: "chrome" },
    });
  }

  for (const execPath of resolveSystemChromiumPaths({ ...options, executablePath: undefined })) {
    if (seenExecPaths.has(execPath)) continue;
    seenExecPaths.add(execPath);
    candidates.push({
      label: `system(${execPath})`,
      options: { headless: true, executablePath: execPath },
    });
  }

  return candidates;
}

export interface PlaywrightAdapterOptions {
  /** Optional pre-loaded playwright-core/playwright module (avoids dynamic import if caller supplies it). */
  playwrightModule?: { chromium: { launch: (opts?: Record<string, unknown>) => Promise<any> } };
  executablePath?: string;
  channel?: string;
  searchDirs?: readonly string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  fileExists?: (path: string) => boolean;
}

/**
 * Create a RuntimePageAdapter backed by Playwright when `playwright-core` (or `playwright`)
 * is installed in the environment. Fails with a clear message if neither package is available.
 */
export async function createPlaywrightAdapter(options: PlaywrightAdapterOptions = {}): Promise<RuntimePageAdapter> {
  const pw =
    options.playwrightModule ??
    (await loadPlaywrightModule({
      searchDirs: options.searchDirs,
      env: options.env,
      platform: options.platform,
    }));

  if (!pw?.chromium?.launch) {
    throw new Error(
      "Playwright runtime adapter requires 'playwright-core' or 'playwright' to be installed, or pass a custom RuntimePageAdapter.",
    );
  }

  const launchCandidates = buildPlaywrightLaunchCandidates({
    executablePath: options.executablePath,
    channel: options.channel,
    env: options.env,
    platform: options.platform,
    fileExists: options.fileExists,
  });

  let browser: any;
  const launchErrors: string[] = [];
  for (const candidate of launchCandidates) {
    try {
      browser = await pw.chromium.launch(candidate.options);
      break;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      launchErrors.push(`${candidate.label}: ${msg}`);
    }
  }
  if (!browser) {
    throw new Error(
      `Failed to launch Chromium via Playwright (tried ${launchCandidates.map((c) => c.label).join(", ")}). Pass --chrome-path <path> to specify a browser executable. Errors: ${launchErrors.join(" | ")}`,
    );
  }

  let context: any;
  let page: any;
  let requestUrls: string[] = [];
  let consoleErrors: string[] = [];

  const attachListeners = (targetPage: any) => {
    targetPage.on("request", (req: { url: () => string }) => {
      requestUrls.push(req.url());
    });
    targetPage.on("console", (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    targetPage.on("pageerror", (err: Error) => {
      consoleErrors.push(err.message);
    });
  };

  const openContext = async (contextOptions?: PlaywrightContextOptions) => {
    if (context) {
      await context.close();
      context = undefined;
      page = undefined;
    }
    context = contextOptions ? await browser.newContext(contextOptions) : await browser.newContext();
    page = await context.newPage();
    attachListeners(page);
    return page;
  };

  const ensurePage = async () => {
    if (!page) {
      await openContext();
    }
    return page;
  };

  return {
    resetTelemetry() {
      requestUrls = [];
      consoleErrors = [];
    },
    async prepareProfile(profile) {
      await openContext(buildPlaywrightContextOptions(profile));
    },
    async setViewportSize(size) {
      const activePage = await ensurePage();
      await activePage.setViewportSize(size);
    },
    async emulateMedia(opts) {
      const activePage = await ensurePage();
      await activePage.emulateMedia(opts);
    },
    async goto(url) {
      const activePage = await ensurePage();
      await activePage.goto(url, { waitUntil: "networkidle" });
    },
    async setRootFontScale(fontScalePct) {
      const activePage = await ensurePage();
      const applyScale = (pct: number) => {
        document.documentElement.style.fontSize = `${pct}%`;
      };
      await activePage.evaluate(applyScale, fontScalePct);
      if (typeof activePage.frames === "function") {
        const mainFrame = typeof activePage.mainFrame === "function" ? activePage.mainFrame() : undefined;
        for (const frame of activePage.frames()) {
          if (frame === mainFrame || frame.isDetached?.()) continue;
          try {
            await frame.evaluate(applyScale, fontScalePct);
          } catch {
            // Detached or non-scriptable frame
          }
        }
      }
    },
    async measureDom() {
      const activePage = await ensurePage();
      const outerSnap = (await activePage.evaluate(BROWSER_DOM_MEASURE_SCRIPT)) as DomResponsiveSnapshot;

      // Support restricted-wasm-v1 opaque-origin sandboxed guest iframes where parent JS cannot
      // read `iframe.contentDocument`, but Playwright `page.frames()` can evaluate inside the child frame.
      if (typeof activePage.frames === "function") {
        const mainFrame = typeof activePage.mainFrame === "function" ? activePage.mainFrame() : undefined;
        const childFrames = activePage.frames().filter((f: any) => f !== mainFrame && !f.isDetached?.());
        if (childFrames.length > 0) {
          let outerHasAccessibleControls = false;
          try {
            outerHasAccessibleControls = Boolean(
              await activePage.evaluate(() => {
                const sel = "button, a[href], input, select, textarea, [role='button'], [role='tab']";
                if (document.querySelectorAll(sel).length > 0) return true;
                for (const frame of [...document.querySelectorAll("iframe")]) {
                  try {
                    if (frame.contentDocument && frame.contentDocument.querySelectorAll(sel).length > 0) return true;
                  } catch {
                    // Opaque sandboxed iframe
                  }
                }
                return false;
              }),
            );
          } catch {
            outerHasAccessibleControls = false;
          }

          if (!outerHasAccessibleControls) {
            const outerHasOverflow = outerSnap.scrollWidthPx > outerSnap.viewportWidthPx;
            let fallbackChildSnap: DomResponsiveSnapshot | undefined;
            for (const frame of childFrames) {
              try {
                const hasControls = Boolean(
                  await frame.evaluate(() =>
                    document.querySelectorAll("button, a[href], input, select, textarea, [role='button'], [role='tab']").length > 0,
                  ),
                );
                const childSnap = (await frame.evaluate(BROWSER_DOM_MEASURE_SCRIPT)) as DomResponsiveSnapshot;
                const merged: DomResponsiveSnapshot = {
                  ...childSnap,
                  scrollWidthPx: outerHasOverflow
                    ? Math.max(childSnap.scrollWidthPx, outerSnap.scrollWidthPx)
                    : childSnap.scrollWidthPx,
                };
                if (hasControls) return merged;
                if (!fallbackChildSnap) fallbackChildSnap = merged;
              } catch {
                // Skip inaccessible or detached child frame
              }
            }
            if (fallbackChildSnap) return fallbackChildSnap;
          }
        }
      }

      return outerSnap;
    },
    getExternalRequestUrls() {
      return [...requestUrls];
    },
    getConsoleErrors() {
      return [...consoleErrors];
    },
    async close() {
      if (context) {
        await context.close();
        context = undefined;
        page = undefined;
      }
      await browser.close();
    },
  };
}
