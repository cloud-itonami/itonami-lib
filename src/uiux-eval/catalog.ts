export type ViewportClass = "compact" | "medium" | "expanded";
export type ColorScheme = "light" | "dark";
export type PointerType = "coarse" | "fine";
export type RuleCategory = "osdkReact" | "responsive" | "a11y" | "security";
export type RuleSeverity = "error" | "warn";
export type RuleCheckMode = "static" | "runtime" | "both";

export interface ViewportProfileSpec {
  profileId: string;
  displayName: string;
  viewportClass: ViewportClass;
  widthPx: number;
  heightPx: number;
  colorScheme: ColorScheme;
  fontScalePct: number;
  pointerType: PointerType;
  reducedMotion: boolean;
}

export interface UiuxRuleSpec {
  ruleId: string;
  category: RuleCategory;
  severity: RuleSeverity;
  title: string;
  description: string;
  remediation: string;
  checkMode: RuleCheckMode;
}

/**
 * Standard compact, medium, and expanded viewport profiles covering mobile-320,
 * mobile-360, tablet-840, and desktop-1280 baselines plus dark/200%/reduced-motion variants.
 */
export const STANDARD_VIEWPORT_PROFILES: readonly ViewportProfileSpec[] = [
  {
    profileId: "mobile-320",
    displayName: "Mobile 320x568 (Compact Light)",
    viewportClass: "compact",
    widthPx: 320,
    heightPx: 568,
    colorScheme: "light",
    fontScalePct: 100,
    pointerType: "coarse",
    reducedMotion: false,
  },
  {
    profileId: "mobile-360",
    displayName: "Mobile 360x640 (Compact Light)",
    viewportClass: "compact",
    widthPx: 360,
    heightPx: 640,
    colorScheme: "light",
    fontScalePct: 100,
    pointerType: "coarse",
    reducedMotion: false,
  },
  {
    profileId: "tablet-840",
    displayName: "Tablet 840x900 (Medium Light)",
    viewportClass: "medium",
    widthPx: 840,
    heightPx: 900,
    colorScheme: "light",
    fontScalePct: 100,
    pointerType: "coarse",
    reducedMotion: false,
  },
  {
    profileId: "desktop-1280",
    displayName: "Desktop 1280x800 (Expanded Light)",
    viewportClass: "expanded",
    widthPx: 1280,
    heightPx: 800,
    colorScheme: "light",
    fontScalePct: 100,
    pointerType: "fine",
    reducedMotion: false,
  },
  {
    profileId: "mobile-360-dark-200",
    displayName: "Mobile 360x640 (Compact Dark 200% Text, Reduced Motion)",
    viewportClass: "compact",
    widthPx: 360,
    heightPx: 640,
    colorScheme: "dark",
    fontScalePct: 200,
    pointerType: "coarse",
    reducedMotion: true,
  },
  {
    profileId: "desktop-1280-dark-200",
    displayName: "Desktop 1280x800 (Expanded Dark 200% Text, Reduced Motion)",
    viewportClass: "expanded",
    widthPx: 1280,
    heightPx: 800,
    colorScheme: "dark",
    fontScalePct: 200,
    pointerType: "fine",
    reducedMotion: true,
  },
] as const;

export const CORE_VIEWPORT_PROFILES: readonly ViewportProfileSpec[] = STANDARD_VIEWPORT_PROFILES.slice(0, 4);

/**
 * Canonical cross-app UIUX & Responsive rule catalog covering @osdk/react contracts,
 * restricted-guest security invariants, accessibility, and responsive layout metrics.
 */
export const CANONICAL_UIUX_RULES: readonly UiuxRuleSpec[] = [
  {
    ruleId: "osdk-react-provider",
    category: "osdkReact",
    severity: "error",
    title: "Root renders OsdkProvider from @osdk/react",
    description: "An OSDK React application must wrap its component tree in <OsdkProvider client={...}> from @osdk/react.",
    remediation: "Import OsdkProvider from '@osdk/react' in the app entrypoint and wrap the root view with it.",
    checkMode: "static",
  },
  {
    ruleId: "osdk-react-hooks",
    category: "osdkReact",
    severity: "error",
    title: "UI uses active @osdk/react hooks",
    description: "UI components should read and mutate Ontology data through @osdk/react hooks (useOsdkObjects, useOsdkObject, useLinks, useObjectSet, useOsdkAggregation, useOsdkAction, useOsdkFunction).",
    remediation: "Use @osdk/react hooks inside React components instead of imperative fetching or static bypasses.",
    checkMode: "static",
  },
  {
    ruleId: "osdk-no-raw-bypass",
    category: "osdkReact",
    severity: "error",
    title: "No raw OSDK client or engine bypass in UI components",
    description: "UI components must not call engine.getRows(), client(...).fetchPage(), or client(...).applyAction() directly, bypassing the @osdk/react cache.",
    remediation: "Replace imperative engine/client calls in UI components with useOsdkObjects, useOsdkObject, useLinks, useOsdkFunction, or useOsdkAction.",
    checkMode: "static",
  },
  {
    ruleId: "osdk-foundry-v2-contract",
    category: "osdkReact",
    severity: "warn",
    title: "Local Foundry v2 host/mock supports fullMetadata and action edits",
    description: "Local/in-process Foundry v2 handlers backing @osdk/react should implement object/interface fullMetadata and return action edits for cache reactivity.",
    remediation: "Use @itonami/series-app/osdk-host InProcessFoundryHost or return fullMetadata and edits on /actions/{apiName}/apply.",
    checkMode: "static",
  },
  {
    ruleId: "osdk-component-subpaths",
    category: "osdkReact",
    severity: "error",
    title: "Import @osdk/react-components via subpath exports",
    description: "Importing from the root '@osdk/react-components' barrel pulls in unused code and breaks restricted bundle size/policy rules.",
    remediation: "Replace root '@osdk/react-components' imports with explicit subpath imports such as '@osdk/react-components/experimental/theme'.",
    checkMode: "static",
  },
  {
    ruleId: "osdk-theme-provider",
    category: "a11y",
    severity: "warn",
    title: "App wires OsdkThemeProvider for color scheme tokens",
    description: "Applications should wrap their root UI with OsdkThemeProvider so light and dark themes share consistent high-contrast tokens.",
    remediation: "Wrap the root component with <OsdkThemeProvider defaultTheme=\"system\"> from '@osdk/react-components/experimental/theme'.",
    checkMode: "static",
  },
  {
    ruleId: "no-jp-go-dds",
    category: "security",
    severity: "error",
    title: "No disallowed jp-go-dds / DADS design-system dependencies",
    description: "Itonami apps must not import or bundle jp-go-dds, dds.css, dads-*, or dds-ext-* resources.",
    remediation: "Remove all jp-go-dds / DADS stylesheets, tokens, and references; use @osdk/react-components theme tokens instead.",
    checkMode: "static",
  },
  {
    ruleId: "no-dangerously-set-inner-html",
    category: "security",
    severity: "error",
    title: "No dangerouslySetInnerHTML or innerHTML injection sinks",
    description: "UI components must not use dangerouslySetInnerHTML or raw innerHTML assignment.",
    remediation: "Render structured React elements or DOM text nodes instead of HTML strings.",
    checkMode: "static",
  },
  {
    ruleId: "no-native-dialog",
    category: "security",
    severity: "error",
    title: "No native window alert/confirm/prompt dialogs",
    description: "Restricted WebView guests must not invoke native alert(), confirm(), or prompt() dialogs.",
    remediation: "Use an accessible HTML <dialog> or inline status/alert feedback instead of alert/confirm/prompt.",
    checkMode: "static",
  },
  {
    ruleId: "no-figma-first-blocker",
    category: "security",
    severity: "error",
    title: "No legacy figma-first blocker artifacts or gates",
    description: "Apps must not depend on deprecated figma-first blocking gates or legacy figma-blocker scripts.",
    remediation: "Remove legacy figma-first blocker references and rely on the canonical OSDK UIUX evaluator.",
    checkMode: "static",
  },
  {
    ruleId: "a11y-semantic-landmarks",
    category: "a11y",
    severity: "warn",
    title: "Semantic landmarks and ARIA live regions present",
    description: "Views should expose a <main> landmark and accessible feedback regions (role=\"alert\" or role=\"status\").",
    remediation: "Add a <main> landmark and role=\"alert\" / role=\"status\" feedback elements for validation and action outcomes.",
    checkMode: "static",
  },
  {
    ruleId: "responsive-zero-overflow",
    category: "responsive",
    severity: "error",
    title: "Zero horizontal overflow across viewport matrix",
    description: "documentElement.scrollWidth must not exceed viewport width on compact, medium, or expanded viewports (including at 200% text scale).",
    remediation: "Eliminate fixed widths wider than the viewport, wrap flex rows, and place wide tables inside an overflow-x container.",
    checkMode: "runtime",
  },
  {
    ruleId: "responsive-compact-expanded-adaptation",
    category: "responsive",
    severity: "error",
    title: "Both compact and expanded responsive viewports pass",
    description: "Certification requires passing responsive measurements on at least one compact (<= 600px) and one expanded (>= 1024px) viewport profile.",
    remediation: "Evaluate and pass both compact (mobile-320 / mobile-360) and expanded (desktop-1280) viewport profiles.",
    checkMode: "runtime",
  },
  {
    ruleId: "responsive-tap-targets",
    category: "responsive",
    severity: "error",
    title: "Interactive tap targets meet minimum size (>= 44px fine / >= 48px coarse)",
    description: "Every interactive control must measure at least 44px (fine pointer) or 48px (coarse pointer) along its touch target dimension.",
    remediation: "Set min-block-size and min-inline-size to at least 44px (and 48px under @media (pointer: coarse)).",
    checkMode: "runtime",
  },
  {
    ruleId: "a11y-wcag-contrast",
    category: "a11y",
    severity: "error",
    title: "WCAG AA contrast ratios met for text (>= 4.5:1) and actions (>= 3.0:1)",
    description: "Rendered text must achieve >= 4.5:1 contrast and interactive controls/borders >= 3.0:1 in both light and dark color schemes.",
    remediation: "Adjust foreground/background color tokens so body text is >= 4.5:1 and interactive controls are >= 3.0:1.",
    checkMode: "runtime",
  },
  {
    ruleId: "a11y-focus-visible",
    category: "a11y",
    severity: "error",
    title: "Focus-visible outline width >= 3px",
    description: "Keyboard focus indicators (:focus-visible) must have a visible outline width of at least 3px.",
    remediation: "Define :focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; } for interactive controls.",
    checkMode: "both",
  },
  {
    ruleId: "runtime-zero-external-requests",
    category: "security",
    severity: "error",
    title: "Zero external network requests during runtime evaluation",
    description: "Offline/restricted Itonami apps must make zero external network requests while rendering and running workflows.",
    remediation: "Bundle all local assets/fonts/scripts and route OSDK calls exclusively through the in-process Foundry v2 host.",
    checkMode: "runtime",
  },
  {
    ruleId: "runtime-zero-console-errors",
    category: "responsive",
    severity: "error",
    title: "Zero runtime console or page errors",
    description: "Rendering and interacting across the viewport matrix must produce zero console errors or uncaught page exceptions.",
    remediation: "Fix the reported runtime console or page errors before certifying the app.",
    checkMode: "runtime",
  },
] as const;

export const UIUX_RULES_BY_ID: Readonly<Record<string, UiuxRuleSpec>> = Object.fromEntries(
  CANONICAL_UIUX_RULES.map((rule) => [rule.ruleId, rule]),
);

export const VIEWPORT_PROFILES_BY_ID: Readonly<Record<string, ViewportProfileSpec>> = Object.fromEntries(
  STANDARD_VIEWPORT_PROFILES.map((profile) => [profile.profileId, profile]),
);
