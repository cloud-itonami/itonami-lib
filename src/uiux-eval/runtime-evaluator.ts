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
  const docEl = document.documentElement;
  const viewportWidthPx = window.innerWidth;
  const scrollWidthPx = docEl.scrollWidth;

  const parseRgb = (str) => {
    const m = /rgba?\\((\\d+(?:\\.\\d+)?),\\s*(\\d+(?:\\.\\d+)?),\\s*(\\d+(?:\\.\\d+)?)/.exec(str || "");
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  };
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

  const bodyStyle = getComputedStyle(document.body);
  const bgRgb = parseRgb(bodyStyle.backgroundColor);
  const fgRgb = parseRgb(bodyStyle.color);
  const textContrastRatio = contrast(fgRgb, bgRgb);

  const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, [role='button'], [role='tab']")];
  let minTapTargetPx = controls.length === 0 ? 48 : Infinity;
  let actionContrastRatio = textContrastRatio;
  let focusOutlinePx = 3;

  for (const el of controls) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    minTapTargetPx = Math.min(minTapTargetPx, Math.min(rect.width, rect.height));
    const st = getComputedStyle(el);
    const c = contrast(parseRgb(st.color), parseRgb(st.backgroundColor || bodyStyle.backgroundColor));
    if (c > 0) actionContrastRatio = Math.min(actionContrastRatio, c);
  }
  if (!Number.isFinite(minTapTargetPx)) minTapTargetPx = 48;

  const firstFocusable = controls[0];
  if (firstFocusable && typeof firstFocusable.focus === "function") {
    firstFocusable.focus();
    const outlineWidth = parseFloat(getComputedStyle(firstFocusable).outlineWidth || "0");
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

export interface PlaywrightAdapterOptions {
  /** Optional pre-loaded playwright-core/playwright module (avoids dynamic import if caller supplies it). */
  playwrightModule?: { chromium: { launch: (opts?: Record<string, unknown>) => Promise<any> } };
  executablePath?: string;
}

/**
 * Create a RuntimePageAdapter backed by Playwright when `playwright-core` (or `playwright`)
 * is installed in the environment. Fails with a clear message if neither package is available.
 */
export async function createPlaywrightAdapter(options: PlaywrightAdapterOptions = {}): Promise<RuntimePageAdapter> {
  let pw: any = options.playwrightModule;
  if (!pw) {
    for (const pkgName of ["playwright-core", "playwright"]) {
      try {
        pw = await import(pkgName);
        break;
      } catch {
        // Try next candidate
      }
    }
  }
  if (!pw?.chromium?.launch) {
    throw new Error(
      "Playwright runtime adapter requires 'playwright-core' or 'playwright' to be installed, or pass a custom RuntimePageAdapter.",
    );
  }

  const browser = await pw.chromium.launch({
    headless: true,
    ...(options.executablePath ? { executablePath: options.executablePath } : {}),
  });
  const context = await browser.newContext();
  const page = await context.newPage();

  let requestUrls: string[] = [];
  let consoleErrors: string[] = [];

  page.on("request", (req: { url: () => string }) => {
    requestUrls.push(req.url());
  });
  page.on("console", (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err: Error) => {
    consoleErrors.push(err.message);
  });

  return {
    resetTelemetry() {
      requestUrls = [];
      consoleErrors = [];
    },
    async setViewportSize(size) {
      await page.setViewportSize(size);
    },
    async emulateMedia(opts) {
      await page.emulateMedia(opts);
    },
    async goto(url) {
      await page.goto(url, { waitUntil: "networkidle" });
    },
    async setRootFontScale(fontScalePct) {
      await page.evaluate((pct: number) => {
        document.documentElement.style.fontSize = `${pct}%`;
      }, fontScalePct);
    },
    async measureDom() {
      return (await page.evaluate(BROWSER_DOM_MEASURE_SCRIPT)) as DomResponsiveSnapshot;
    },
    getExternalRequestUrls() {
      return [...requestUrls];
    },
    getConsoleErrors() {
      return [...consoleErrors];
    },
    async close() {
      await context.close();
      await browser.close();
    },
  };
}
