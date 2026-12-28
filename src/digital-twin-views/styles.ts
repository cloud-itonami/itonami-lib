// Strictly scoped .itn-dt-* stylesheet supporting:
// 1. Auto mode (Orca tokens with browser light/dark fallbacks)
// 2. Sumi & Washi Academic Monograph (AWAI-4700 light paper palette)
// 3. Orca inline visual tokens (--background, --foreground, --card, --muted,
//    --border, --primary, --chart-1..5, --radius, --font-sans, --font-mono)
//
// Never redefines :root, never sets 100vh/100dvh, never loads external assets.

/** Scoped stylesheet for all digital-twin view renderers and shell containers. */
export const DIGITAL_TWIN_STYLES = `
.itn-dt-root {
  --itn-dt-bg: var(--background, #f7f5f0);
  --itn-dt-fg: var(--foreground, #161614);
  --itn-dt-card: var(--card, #ffffff);
  --itn-dt-card-fg: var(--card-foreground, var(--foreground, #161614));
  --itn-dt-muted: var(--muted, #ebe6da);
  --itn-dt-muted-fg: var(--muted-foreground, #57534e);
  --itn-dt-border: var(--border, #d9d4c7);
  --itn-dt-primary: var(--primary, #2c4c7c);
  --itn-dt-primary-fg: var(--primary-foreground, #faf8f5);
  --itn-dt-accent: var(--accent, #ebe6da);
  --itn-dt-accent-fg: var(--accent-foreground, #161614);
  --itn-dt-danger: var(--destructive, #b93815);
  --itn-dt-ok: #15803d;
  --itn-dt-warn: #b45309;
  --itn-dt-ok-soft: rgba(21, 128, 61, 0.12);
  --itn-dt-warn-soft: rgba(180, 83, 9, 0.12);
  --itn-dt-danger-soft: rgba(185, 56, 21, 0.12);
  --itn-dt-primary-soft: rgba(44, 76, 124, 0.11);
  --itn-dt-surface-alt: #f2efe7;
  --itn-dt-chart-1: var(--chart-1, #2c4c7c);
  --itn-dt-chart-2: var(--chart-2, #15803d);
  --itn-dt-chart-3: var(--chart-3, #b45309);
  --itn-dt-chart-4: var(--chart-4, #b93815);
  --itn-dt-chart-5: var(--chart-5, #6b7280);
  --itn-dt-radius: var(--radius, 6px);
  --itn-dt-font-sans: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --itn-dt-font-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
  --itn-dt-font-heading: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);

  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  color: var(--itn-dt-fg);
  background: var(--itn-dt-bg);
  font-family: var(--itn-dt-font-sans);
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

@media (prefers-color-scheme: dark) {
  .itn-dt-root:not(.itn-dt-sumi-washi) {
    --itn-dt-bg: var(--background, #111520);
    --itn-dt-fg: var(--foreground, #eceae4);
    --itn-dt-card: var(--card, #181d2b);
    --itn-dt-card-fg: var(--card-foreground, var(--foreground, #eceae4));
    --itn-dt-muted: var(--muted, #232a3d);
    --itn-dt-muted-fg: var(--muted-foreground, #a3a9b8);
    --itn-dt-border: var(--border, #2e374f);
    --itn-dt-primary: var(--primary, #6ea0e6);
    --itn-dt-primary-fg: var(--primary-foreground, #0b0d12);
    --itn-dt-accent: var(--accent, #232a3d);
    --itn-dt-accent-fg: var(--accent-foreground, #eceae4);
    --itn-dt-danger: var(--destructive, #f07152);
    --itn-dt-ok: #4ade80;
    --itn-dt-warn: #fbbf24;
    --itn-dt-ok-soft: rgba(74, 222, 128, 0.14);
    --itn-dt-warn-soft: rgba(251, 191, 36, 0.14);
    --itn-dt-danger-soft: rgba(240, 113, 82, 0.16);
    --itn-dt-primary-soft: rgba(110, 160, 230, 0.15);
    --itn-dt-surface-alt: #141926;
    --itn-dt-chart-1: var(--chart-1, #6ea0e6);
    --itn-dt-chart-2: var(--chart-2, #4ade80);
    --itn-dt-chart-3: var(--chart-3, #fbbf24);
    --itn-dt-chart-4: var(--chart-4, #f07152);
    --itn-dt-chart-5: var(--chart-5, #94a3b8);
  }
}

.itn-dt-root.itn-dt-sumi-washi {
  --itn-dt-bg: #f7f5f0;
  --itn-dt-fg: #161614;
  --itn-dt-card: #ffffff;
  --itn-dt-card-fg: #161614;
  --itn-dt-muted: #ebe6da;
  --itn-dt-muted-fg: #57534e;
  --itn-dt-border: #d9d4c7;
  --itn-dt-primary: #2c4c7c;
  --itn-dt-primary-fg: #faf8f5;
  --itn-dt-accent: #ebe6da;
  --itn-dt-accent-fg: #161614;
  --itn-dt-danger: #b93815;
  --itn-dt-ok: #15803d;
  --itn-dt-warn: #b45309;
  --itn-dt-ok-soft: rgba(21, 128, 61, 0.11);
  --itn-dt-warn-soft: rgba(180, 83, 9, 0.11);
  --itn-dt-danger-soft: rgba(185, 56, 21, 0.11);
  --itn-dt-primary-soft: rgba(44, 76, 124, 0.10);
  --itn-dt-surface-alt: #f2efe7;
  --itn-dt-chart-1: #2c4c7c;
  --itn-dt-chart-2: #15803d;
  --itn-dt-chart-3: #b45309;
  --itn-dt-chart-4: #b93815;
  --itn-dt-chart-5: #57534e;
  --itn-dt-radius: 4px;
  --itn-dt-font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --itn-dt-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --itn-dt-font-heading: Georgia, "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK JP", serif;
  color-scheme: light;
}

.itn-dt-root.itn-dt-orca {
  --itn-dt-bg: var(--background, #f7f5f0);
  --itn-dt-fg: var(--foreground, #161614);
  --itn-dt-card: var(--card, #ffffff);
  --itn-dt-card-fg: var(--card-foreground, var(--foreground, #161614));
  --itn-dt-muted: var(--muted, #ebe6da);
  --itn-dt-muted-fg: var(--muted-foreground, #57534e);
  --itn-dt-border: var(--border, #d9d4c7);
  --itn-dt-primary: var(--primary, #2c4c7c);
  --itn-dt-primary-fg: var(--primary-foreground, #faf8f5);
  --itn-dt-accent: var(--accent, #ebe6da);
  --itn-dt-accent-fg: var(--accent-foreground, #161614);
  --itn-dt-danger: var(--destructive, #b93815);
  --itn-dt-chart-1: var(--chart-1, #2c4c7c);
  --itn-dt-chart-2: var(--chart-2, #15803d);
  --itn-dt-chart-3: var(--chart-3, #b45309);
  --itn-dt-chart-4: var(--chart-4, #b93815);
  --itn-dt-chart-5: var(--chart-5, #6b7280);
  --itn-dt-radius: var(--radius, 6px);
  --itn-dt-font-sans: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --itn-dt-font-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
}

.itn-dt-root *,
.itn-dt-root *::before,
.itn-dt-root *::after {
  box-sizing: border-box;
}

.itn-dt-shell {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px;
  max-width: 100%;
}

.itn-dt-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 16px;
  border-bottom: 1px solid var(--itn-dt-border);
  padding-bottom: 12px;
}

.itn-dt-header-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.itn-dt-title {
  margin: 0;
  font-family: var(--itn-dt-font-heading);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--itn-dt-fg);
}

.itn-dt-subtitle {
  margin: 0;
  font-size: 13px;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-version {
  font-family: var(--itn-dt-font-mono);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: var(--itn-dt-radius);
  border: 1px solid var(--itn-dt-border);
  background: var(--itn-dt-muted);
  color: var(--itn-dt-muted-fg);
  white-space: nowrap;
}

.itn-dt-kpi-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.itn-dt-kpi {
  background: var(--itn-dt-card);
  color: var(--itn-dt-card-fg);
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.itn-dt-kpi[data-tone="ok"] { border-left: 3px solid var(--itn-dt-ok); }
.itn-dt-kpi[data-tone="warn"] { border-left: 3px solid var(--itn-dt-warn); }
.itn-dt-kpi[data-tone="danger"] { border-left: 3px solid var(--itn-dt-danger); }

.itn-dt-kpi-label {
  font-size: 11px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-kpi-value {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.itn-dt-kpi-sub {
  font-size: 12px;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-notices {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.itn-dt-notice {
  border: 1px solid var(--itn-dt-border);
  border-left: 3px solid var(--itn-dt-primary);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-surface-alt);
  padding: 8px 12px;
  font-size: 12.5px;
  color: var(--itn-dt-fg);
}

.itn-dt-notice[data-tone="ok"] { border-left-color: var(--itn-dt-ok); background: var(--itn-dt-ok-soft); }
.itn-dt-notice[data-tone="warn"] { border-left-color: var(--itn-dt-warn); background: var(--itn-dt-warn-soft); }
.itn-dt-notice[data-tone="danger"] { border-left-color: var(--itn-dt-danger); background: var(--itn-dt-danger-soft); }

.itn-dt-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  border-bottom: 1px solid var(--itn-dt-border);
  padding-bottom: 8px;
}

.itn-dt-tab {
  appearance: none;
  border: 1px solid var(--itn-dt-border);
  background: var(--itn-dt-card);
  color: var(--itn-dt-fg);
  border-radius: var(--itn-dt-radius);
  padding: 6px 12px;
  min-height: 36px;
  font-family: var(--itn-dt-font-sans);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  max-width: 100%;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}

.itn-dt-tab:hover {
  background: var(--itn-dt-accent);
  color: var(--itn-dt-accent-fg);
}

.itn-dt-tab[aria-selected="true"] {
  background: var(--itn-dt-primary);
  color: var(--itn-dt-primary-fg);
  border-color: var(--itn-dt-primary);
}

.itn-dt-root :is(button, input, select, a, [tabindex]):focus-visible {
  outline: 2px solid var(--itn-dt-primary);
  outline-offset: 2px;
}

.itn-dt-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.itn-dt-panel[hidden] {
  display: none;
}

.itn-dt-section {
  background: var(--itn-dt-card);
  color: var(--itn-dt-card-fg);
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.itn-dt-section-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.itn-dt-section-title {
  margin: 0;
  font-family: var(--itn-dt-font-heading);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.3;
}

.itn-dt-section-desc {
  margin: 0;
  font-size: 12.5px;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-mono {
  font-family: var(--itn-dt-font-mono);
}

.itn-dt-badge {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
  border: 1px solid var(--itn-dt-border);
  background: var(--itn-dt-muted);
  color: var(--itn-dt-fg);
}

.itn-dt-badge[data-tone="ok"] {
  background: var(--itn-dt-ok-soft);
  border-color: var(--itn-dt-ok);
  color: var(--itn-dt-ok);
}

.itn-dt-badge[data-tone="warn"] {
  background: var(--itn-dt-warn-soft);
  border-color: var(--itn-dt-warn);
  color: var(--itn-dt-warn);
}

.itn-dt-badge[data-tone="danger"] {
  background: var(--itn-dt-danger-soft);
  border-color: var(--itn-dt-danger);
  color: var(--itn-dt-danger);
}

.itn-dt-link {
  color: var(--itn-dt-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.itn-dt-muted-text {
  color: var(--itn-dt-muted-fg);
  font-size: 12.5px;
}

.itn-dt-empty {
  padding: 16px;
  border: 1px dashed var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  color: var(--itn-dt-muted-fg);
  font-size: 13px;
  text-align: center;
}

/* Pattern 1: Object Explorer + Object View */
.itn-dt-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
}

.itn-dt-field-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 140px;
  flex: 1 1 160px;
}

.itn-dt-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-input,
.itn-dt-select {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-bg);
  color: var(--itn-dt-fg);
  font-family: var(--itn-dt-font-sans);
  font-size: 13px;
}

.itn-dt-count {
  font-family: var(--itn-dt-font-mono);
  font-size: 12px;
  color: var(--itn-dt-muted-fg);
  padding: 6px 0;
  font-variant-numeric: tabular-nums;
}

.itn-dt-split {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.itn-dt-record-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.itn-dt-record {
  appearance: none;
  width: 100%;
  text-align: left;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-bg);
  color: var(--itn-dt-fg);
  padding: 10px 12px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-family: var(--itn-dt-font-sans);
}

.itn-dt-record:hover {
  background: var(--itn-dt-accent);
  color: var(--itn-dt-accent-fg);
}

.itn-dt-record[data-selected="true"] {
  border-color: var(--itn-dt-primary);
  background: var(--itn-dt-primary-soft);
}

.itn-dt-record[hidden] {
  display: none;
}

.itn-dt-record-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.itn-dt-record-title {
  font-weight: 600;
  font-size: 13.5px;
}

.itn-dt-record-sub {
  font-size: 12px;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-record-summary {
  font-size: 12.5px;
  color: var(--itn-dt-fg);
}

.itn-dt-preview-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: 11.5px;
  color: var(--itn-dt-muted-fg);
}

.itn-dt-detail {
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-surface-alt);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.itn-dt-detail-heading {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.itn-dt-dl {
  margin: 0;
  display: grid;
  grid-template-columns: minmax(100px, 34%) minmax(0, 1fr);
  gap: 6px 12px;
  font-size: 12.5px;
}

.itn-dt-dl dt {
  color: var(--itn-dt-muted-fg);
  font-weight: 600;
}

.itn-dt-dl dd {
  margin: 0;
  overflow-wrap: anywhere;
}

/* Pattern 2: Vertex Graph */
.itn-dt-toggle-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.itn-dt-toggle-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-bg);
  cursor: pointer;
  font-size: 12.5px;
}

.itn-dt-toggle-chip input {
  margin: 0;
  accent-color: var(--itn-dt-primary);
}

.itn-dt-svg-wrap {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-surface-alt);
  padding: 8px;
}

.itn-dt-svg {
  display: block;
  width: 100%;
  height: auto;
  font-family: var(--itn-dt-font-sans);
}

.itn-dt-edge path {
  fill: none;
  stroke: var(--itn-dt-primary);
  stroke-width: 1.75;
  transition: opacity 140ms ease, stroke-width 140ms ease;
}

.itn-dt-edge[data-strength="hard-veto"] path {
  stroke: var(--itn-dt-danger);
  stroke-width: 2.5;
}

.itn-dt-edge[data-strength="binding"] path {
  stroke: var(--itn-dt-primary);
  stroke-width: 2.25;
}

.itn-dt-edge[data-strength="procedural"] path {
  stroke: var(--itn-dt-warn);
  stroke-width: 1.75;
  stroke-dasharray: 5 3;
}

.itn-dt-edge[data-strength="soft"] path {
  stroke: var(--itn-dt-muted-fg);
  stroke-width: 1.25;
  stroke-dasharray: 2 3;
}

.itn-dt-edge[data-active="false"] {
  opacity: 0.22;
}

.itn-dt-edge[data-active="true"] {
  opacity: 1;
}

.itn-dt-edge-label {
  font-size: 10.5px;
  fill: var(--itn-dt-muted-fg);
}

.itn-dt-node rect {
  fill: var(--itn-dt-card);
  stroke: var(--itn-dt-border);
  stroke-width: 1.5;
}

.itn-dt-node[data-tone="ok"] rect { stroke: var(--itn-dt-ok); }
.itn-dt-node[data-tone="warn"] rect { stroke: var(--itn-dt-warn); }
.itn-dt-node[data-tone="danger"] rect { stroke: var(--itn-dt-danger); }

.itn-dt-node-title {
  font-size: 12px;
  font-weight: 600;
  fill: var(--itn-dt-fg);
}

.itn-dt-node-sub {
  font-size: 10.5px;
  fill: var(--itn-dt-muted-fg);
}

.itn-dt-explanation {
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-surface-alt);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.itn-dt-rule-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
}

/* Pattern 3: Spatial Map */
.itn-dt-schematic-note {
  border: 1px solid var(--itn-dt-warn);
  background: var(--itn-dt-warn-soft);
  color: var(--itn-dt-fg);
  border-radius: var(--itn-dt-radius);
  padding: 8px 12px;
  font-size: 12px;
}

.itn-dt-basemap-strip {
  border: 1px solid var(--itn-dt-border);
  background: var(--itn-dt-surface-alt);
  color: var(--itn-dt-fg);
  border-radius: var(--itn-dt-radius);
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.itn-dt-basemap-strip[data-valid="false"] {
  border-color: var(--itn-dt-danger);
  background: var(--itn-dt-danger-soft);
}

.itn-dt-basemap-pins {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.itn-dt-basemap-pin {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-card);
  color: var(--itn-dt-fg);
  font-size: 11px;
  overflow-wrap: anywhere;
}

.itn-dt-cosmic-strip {
  border: 1px solid var(--itn-dt-border);
  border-left: 3px solid var(--itn-dt-primary);
  background: var(--itn-dt-surface-alt);
  color: var(--itn-dt-fg);
  border-radius: var(--itn-dt-radius);
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.itn-dt-cosmic-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.itn-dt-cosmic-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--itn-dt-muted-fg);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}

.itn-dt-zone {
  cursor: pointer;
}

.itn-dt-zone circle {
  fill: var(--itn-dt-card);
  stroke: var(--itn-dt-primary);
  stroke-width: 2;
}

.itn-dt-zone[data-tone="ok"] circle { stroke: var(--itn-dt-ok); fill: var(--itn-dt-ok-soft); }
.itn-dt-zone[data-tone="warn"] circle { stroke: var(--itn-dt-warn); fill: var(--itn-dt-warn-soft); }
.itn-dt-zone[data-tone="danger"] circle { stroke: var(--itn-dt-danger); fill: var(--itn-dt-danger-soft); }
.itn-dt-zone[data-selected="true"] circle { stroke-width: 3.5; }

.itn-dt-zone-label {
  font-size: 11.5px;
  font-weight: 600;
  fill: var(--itn-dt-fg);
}

.itn-dt-zone-sub {
  font-size: 10px;
  fill: var(--itn-dt-muted-fg);
}

.itn-dt-region-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: 8px;
}

.itn-dt-region-pill {
  appearance: none;
  text-align: left;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-bg);
  color: var(--itn-dt-fg);
  padding: 8px 10px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--itn-dt-font-sans);
  font-size: 12px;
}

.itn-dt-region-pill[data-status="covered"] { border-left: 3px solid var(--itn-dt-ok); }
.itn-dt-region-pill[data-status="partial"] { border-left: 3px solid var(--itn-dt-warn); }
.itn-dt-region-pill[data-status="pending"] { border-left: 3px solid var(--itn-dt-primary); }
.itn-dt-region-pill[data-status="unknown"] { border-left: 3px solid var(--itn-dt-muted-fg); }

.itn-dt-region-pill[data-selected="true"] {
  border-color: var(--itn-dt-primary);
  background: var(--itn-dt-primary-soft);
}

/* Pattern 4: Quiver Metrics */
.itn-dt-series-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 14px;
}

.itn-dt-chart-card {
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-bg);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.itn-dt-chart-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}

.itn-dt-bars {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.itn-dt-bar-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.itn-dt-bar-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.itn-dt-bar-val {
  font-family: var(--itn-dt-font-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.itn-dt-bar-track {
  position: relative;
  height: 14px;
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-muted);
  overflow: visible;
}

.itn-dt-bar-fill {
  height: 100%;
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-chart-1);
}

.itn-dt-bar-fill[data-tone="ok"] { background: var(--itn-dt-chart-2); }
.itn-dt-bar-fill[data-tone="warn"] { background: var(--itn-dt-chart-3); }
.itn-dt-bar-fill[data-tone="danger"] { background: var(--itn-dt-chart-4); }

.itn-dt-ref-line {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 2px;
  background: var(--itn-dt-danger);
  pointer-events: none;
}

.itn-dt-ref-line[data-tone="ok"] { background: var(--itn-dt-ok); }
.itn-dt-ref-line[data-tone="warn"] { background: var(--itn-dt-warn); }
.itn-dt-ref-line[data-tone="default"] { background: var(--itn-dt-primary); }

.itn-dt-ref-caption {
  font-size: 11px;
  color: var(--itn-dt-muted-fg);
  font-family: var(--itn-dt-font-mono);
}

.itn-dt-stacked-track {
  display: flex;
  height: 16px;
  width: 100%;
  border-radius: var(--itn-dt-radius);
  overflow: hidden;
  background: var(--itn-dt-muted);
}

.itn-dt-stacked-seg {
  height: 100%;
  background: var(--itn-dt-chart-1);
}

.itn-dt-stacked-seg[data-tone="ok"] { background: var(--itn-dt-chart-2); }
.itn-dt-stacked-seg[data-tone="warn"] { background: var(--itn-dt-chart-3); }
.itn-dt-stacked-seg[data-tone="danger"] { background: var(--itn-dt-chart-4); }

.itn-dt-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 11.5px;
  color: var(--itn-dt-muted-fg);
}

/* Pattern 5: Workshop Gate Checklist + SQL Notebook */
.itn-dt-controls-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 10px;
}

.itn-dt-verdict {
  border: 1px solid var(--itn-dt-border);
  border-left: 4px solid var(--itn-dt-primary);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-surface-alt);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.itn-dt-verdict[data-tone="ok"] { border-left-color: var(--itn-dt-ok); background: var(--itn-dt-ok-soft); }
.itn-dt-verdict[data-tone="warn"] { border-left-color: var(--itn-dt-warn); background: var(--itn-dt-warn-soft); }
.itn-dt-verdict[data-tone="danger"] { border-left-color: var(--itn-dt-danger); background: var(--itn-dt-danger-soft); }

.itn-dt-verdict-outcome {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.itn-dt-sql-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.itn-dt-sql-tab {
  appearance: none;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-bg);
  color: var(--itn-dt-fg);
  padding: 5px 10px;
  font-family: var(--itn-dt-font-mono);
  font-size: 12px;
  cursor: pointer;
}

.itn-dt-sql-tab[aria-selected="true"] {
  background: var(--itn-dt-primary);
  color: var(--itn-dt-primary-fg);
  border-color: var(--itn-dt-primary);
}

.itn-dt-sql-cell {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.itn-dt-sql-cell[hidden] {
  display: none;
}

.itn-dt-sql-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.itn-dt-btn {
  appearance: none;
  border: 1px solid var(--itn-dt-primary);
  background: var(--itn-dt-primary);
  color: var(--itn-dt-primary-fg);
  border-radius: var(--itn-dt-radius);
  padding: 6px 12px;
  min-height: 34px;
  font-family: var(--itn-dt-font-sans);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.itn-dt-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.itn-dt-sql-pre {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
  background: var(--itn-dt-surface-alt);
  font-family: var(--itn-dt-font-mono);
  font-size: 12px;
  line-height: 1.45;
  overflow-x: auto;
  white-space: pre;
}

.itn-dt-table-scroll {
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  border: 1px solid var(--itn-dt-border);
  border-radius: var(--itn-dt-radius);
}

.itn-dt-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.itn-dt-table th,
.itn-dt-table td {
  padding: 7px 10px;
  text-align: left;
  border-bottom: 1px solid var(--itn-dt-border);
  vertical-align: top;
}

.itn-dt-table thead th {
  background: var(--itn-dt-muted);
  font-weight: 600;
  color: var(--itn-dt-fg);
}

.itn-dt-table tbody tr:last-child td {
  border-bottom: none;
}

.itn-dt-sql-status {
  font-family: var(--itn-dt-font-mono);
  font-size: 11.5px;
  color: var(--itn-dt-muted-fg);
}

@media (max-width: 720px) {
  .itn-dt-shell {
    padding: 12px;
  }
  .itn-dt-split {
    grid-template-columns: minmax(0, 1fr);
  }
  .itn-dt-dl {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px 0;
  }
  .itn-dt-dl dd {
    margin-bottom: 6px;
  }
}
`;

/** Minimal standalone document host stylesheet (no 100vh, no :root override). */
export const DIGITAL_TWIN_STANDALONE_HOST_STYLES = `
html, body {
  margin: 0;
  padding: 0;
  background: var(--background, #f7f5f0);
  color: var(--foreground, #161614);
}
`;
