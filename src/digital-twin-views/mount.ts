// Lightweight zero-dependency client-side hydration helper for
// @itonami/series-app/digital-twin-views.
// Zero innerHTML usage; safe DOM creation with strict safeHref validation.

import { safeHref } from "./escape.ts";
import {
  createDigitalTwinClientScript,
  evaluateVertexGraphState,
  filterObjectExplorerRecords,
  isVertexEdgeActive,
  renderDigitalTwinShellHtml,
} from "./renderers.ts";
import { DIGITAL_TWIN_STYLES } from "./styles.ts";
import type {
  DigitalTwinShellSpec,
  ObjectExplorerModel,
  ObjectViewField,
  SpatialMapModel,
  SpatialRegionItem,
  SpatialZoneNode,
  TwinBadgeTone,
  TwinRenderOptions,
  VertexGraphModel,
  WorkshopGateState,
  WorkshopSqlCell,
  WorkshopSqlModel,
} from "./types.ts";

export { createDigitalTwinClientScript };

/** Options for mounting a DigitalTwinShellSpec into a DOM container. */
export interface MountDigitalTwinOptions extends TwinRenderOptions {
  /** Hydrate already-rendered SSR markup inside container instead of replacing it. */
  readonly hydrateExisting?: boolean;
  /** Optional callback fired whenever the active tab changes. */
  readonly onTabChange?: (tabId: string) => void;
}

/** Handle returned by mountDigitalTwin for programmatic control and teardown. */
export interface MountedDigitalTwinHandle {
  /** Remove all registered event listeners attached during mount. */
  destroy(): void;
  /** Programmatically activate a tab by ID. */
  selectTab(tabId: string): void;
  /** Return the currently selected tab ID. */
  getActiveTabId(): string;
}

function ensureStyles(doc: Document, nonce?: string): void {
  if (doc.querySelector('style[data-itn-dt-styles="true"]')) return;
  const style = doc.createElement("style");
  style.setAttribute("data-itn-dt-styles", "true");
  if (nonce) style.setAttribute("nonce", nonce);
  style.textContent = DIGITAL_TWIN_STYLES;
  (doc.head ?? doc.documentElement)?.appendChild(style);
}

function parseShellFragment(doc: Document, html: string): Node[] {
  const Parser = doc.defaultView?.DOMParser ?? globalThis.DOMParser;
  const parsed = new Parser().parseFromString(html, "text/html");
  return Array.from(parsed.body.childNodes).map((node) => doc.importNode(node, true));
}

function el(
  doc: Document,
  tag: string,
  className?: string,
  text?: string,
): HTMLElement {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function normTone(tone: TwinBadgeTone | undefined): TwinBadgeTone {
  return tone === "ok" || tone === "warn" || tone === "danger" ? tone : "default";
}

function buildFieldValueNode(doc: Document, field: ObjectViewField): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const validUrl = field.url ? safeHref(field.url) : null;
  let content: Node;
  if (field.badge) {
    const tone = field.badge === true ? "default" : normTone(field.badge);
    const badge = el(
      doc,
      "span",
      field.mono ? "itn-dt-badge itn-dt-mono" : "itn-dt-badge",
      field.value,
    );
    badge.setAttribute("data-tone", tone);
    content = badge;
  } else if (field.mono && !validUrl) {
    content = el(doc, "span", "itn-dt-mono", field.value);
  } else {
    content = doc.createTextNode(field.value);
  }
  if (validUrl) {
    const link = el(doc, "a", field.mono ? "itn-dt-link itn-dt-mono" : "itn-dt-link");
    link.setAttribute("href", validUrl);
    if (/^https:\/\//i.test(validUrl)) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    }
    link.appendChild(content);
    frag.appendChild(link);
  } else {
    frag.appendChild(content);
  }
  return frag;
}

function buildDefinitionList(
  doc: Document,
  entries: ReadonlyArray<{ readonly label: string; readonly value?: string; readonly mono?: boolean; readonly node?: Node }>,
): HTMLElement {
  const dl = el(doc, "dl", "itn-dt-dl");
  for (const entry of entries) {
    dl.appendChild(el(doc, "dt", undefined, entry.label));
    const dd = el(doc, "dd", entry.mono ? "itn-dt-mono" : undefined);
    if (entry.node) {
      dd.appendChild(entry.node);
    } else {
      dd.textContent = entry.value ?? "";
    }
    dl.appendChild(dd);
  }
  return dl;
}

function buildSqlTableNode(
  doc: Document,
  columns: readonly string[],
  rows: readonly (readonly (string | number | boolean | null)[])[],
): HTMLElement {
  const wrap = el(doc, "div", "itn-dt-table-scroll");
  const table = el(doc, "table", "itn-dt-table");
  const thead = el(doc, "thead");
  const headRow = el(doc, "tr");
  for (const col of columns) {
    headRow.appendChild(el(doc, "th", undefined, col));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el(doc, "tbody");
  if (rows.length === 0) {
    const emptyTr = el(doc, "tr");
    const emptyTd = el(doc, "td", "itn-dt-muted-text", "No rows returned.");
    emptyTd.setAttribute("colspan", String(Math.max(1, columns.length)));
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
  } else {
    for (const row of rows) {
      const tr = el(doc, "tr");
      for (let i = 0; i < columns.length; i += 1) {
        const val = row[i];
        tr.appendChild(el(doc, "td", undefined, val === null || val === undefined ? "" : String(val)));
      }
      tbody.appendChild(tr);
    }
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function bindListener(
  cleanups: Array<() => void>,
  target: EventTarget,
  type: string,
  listener: EventListener,
): void {
  target.addEventListener(type, listener);
  cleanups.push(() => target.removeEventListener(type, listener));
}

function wireObjectExplorer(
  doc: Document,
  section: Element,
  model: ObjectExplorerModel,
  cleanups: Array<() => void>,
): void {
  const searchInput = section.querySelector<HTMLInputElement>("[data-dt-search]");
  const facetSelects = Array.from(section.querySelectorAll<HTMLSelectElement>("[data-dt-facet]"));
  const recordBtns = Array.from(section.querySelectorAll<HTMLButtonElement>("[data-dt-record-id]"));
  const countEl = section.querySelector("[data-dt-count]");
  const emptyEl = section.querySelector("[data-dt-empty]");
  const detailEl = section.querySelector("[data-dt-detail]");
  const detailHeading = model.detailHeading ?? "Object View";
  const emptyMessage = model.emptyMessage ?? "No matching records.";
  const recordMap = new Map(model.records.map((r) => [r.id, r]));

  const renderDetail = (id: string | null) => {
    for (const btn of recordBtns) {
      const selected = id !== null && btn.getAttribute("data-dt-record-id") === id;
      btn.setAttribute("data-selected", selected ? "true" : "false");
      btn.setAttribute("aria-pressed", selected ? "true" : "false");
    }
    if (!detailEl) return;
    const rec = id ? recordMap.get(id) : undefined;
    if (!rec) {
      detailEl.replaceChildren(el(doc, "p", "itn-dt-empty", emptyMessage));
      return;
    }
    const kids: Node[] = [];
    const top = el(doc, "div", "itn-dt-record-top");
    top.appendChild(el(doc, "h4", "itn-dt-detail-heading", rec.title));
    if (rec.badge) {
      const badge = el(doc, "span", "itn-dt-badge", rec.badge.label);
      badge.setAttribute("data-tone", normTone(rec.badge.tone));
      top.appendChild(badge);
    }
    kids.push(top);
    const idLine = el(doc, "span", "itn-dt-muted-text", `${detailHeading}: `);
    idLine.appendChild(el(doc, "span", "itn-dt-mono", rec.id));
    kids.push(idLine);
    if (rec.subtitle) kids.push(el(doc, "p", "itn-dt-record-sub", rec.subtitle));
    if (rec.summary) kids.push(el(doc, "p", "itn-dt-record-summary", rec.summary));
    kids.push(
      buildDefinitionList(
        doc,
        rec.fields.map((field) => ({
          label: field.label,
          node: buildFieldValueNode(doc, field),
        })),
      ),
    );
    detailEl.replaceChildren(...kids);
  };

  const applyFilter = () => {
    const query = searchInput?.value ?? "";
    const activeFacets: Record<string, string> = {};
    for (const sel of facetSelects) {
      const key = sel.getAttribute("data-dt-facet");
      if (key && sel.value && sel.value !== "__all__") {
        activeFacets[key] = sel.value;
      }
    }
    const matches = filterObjectExplorerRecords(model, query, activeFacets);
    const matchIds = new Set(matches.map((r) => r.id));
    for (const btn of recordBtns) {
      const id = btn.getAttribute("data-dt-record-id") ?? "";
      if (matchIds.has(id)) btn.removeAttribute("hidden");
      else btn.setAttribute("hidden", "");
    }
    if (countEl) countEl.textContent = `${matches.length} / ${model.records.length}`;
    if (emptyEl) {
      if (matches.length === 0) emptyEl.removeAttribute("hidden");
      else emptyEl.setAttribute("hidden", "");
    }
    const currentSelected = section
      .querySelector('[data-dt-record-id][data-selected="true"]')
      ?.getAttribute("data-dt-record-id");
    if (matches.length === 0) {
      renderDetail(null);
    } else if (!currentSelected || !matchIds.has(currentSelected)) {
      renderDetail(matches[0].id);
    }
  };

  if (searchInput) {
    bindListener(cleanups, searchInput, "input", applyFilter);
  }
  for (const sel of facetSelects) {
    bindListener(cleanups, sel, "change", applyFilter);
  }
  for (const btn of recordBtns) {
    const id = btn.getAttribute("data-dt-record-id");
    if (!id) continue;
    bindListener(cleanups, btn, "click", () => renderDetail(id));
  }
}

function wireVertexGraph(
  doc: Document,
  section: Element,
  model: VertexGraphModel,
  cleanups: Array<() => void>,
): void {
  const toggles = Array.from(section.querySelectorAll<HTMLInputElement>("[data-dt-vertex-toggle]"));
  const edgeEls = Array.from(section.querySelectorAll("[data-dt-edge-id]"));
  const explanationEl = section.querySelector("[data-dt-explanation]");
  const edgeMap = new Map(model.edges.map((edge, idx) => [edge.id ?? `edge-${idx}`, edge]));

  const update = () => {
    const activeIds: string[] = [];
    for (const toggle of toggles) {
      const tid = toggle.getAttribute("data-dt-vertex-toggle");
      if (toggle.checked && tid) activeIds.push(tid);
    }
    const activeSet = new Set(activeIds);
    for (const edgeEl of edgeEls) {
      const id = edgeEl.getAttribute("data-dt-edge-id") ?? "";
      const edge = edgeMap.get(id);
      const isOn = edge ? isVertexEdgeActive(edge, activeSet) : true;
      edgeEl.setAttribute("data-active", isOn ? "true" : "false");
    }
    if (!explanationEl) return;
    const { explanation } = evaluateVertexGraphState(model, activeIds);
    const kids: Node[] = [el(doc, "h4", "itn-dt-detail-heading", "Active Path Explanation")];
    if (explanation.summary) {
      kids.push(el(doc, "p", "itn-dt-record-summary", explanation.summary));
    }
    if (explanation.rules.length > 0) {
      const ul = el(doc, "ul", "itn-dt-rule-list");
      for (const rule of explanation.rules) {
        const li = el(doc, "li");
        if (typeof rule === "string") {
          li.textContent = rule;
        } else {
          if (rule.tone) {
            const badge = el(doc, "span", "itn-dt-badge", rule.label);
            badge.setAttribute("data-tone", normTone(rule.tone));
            li.appendChild(badge);
          } else {
            li.appendChild(el(doc, "strong", undefined, rule.label));
          }
          if (rule.detail) {
            li.appendChild(doc.createTextNode(` — ${rule.detail}`));
          }
        }
        ul.appendChild(li);
      }
      kids.push(ul);
    } else {
      kids.push(el(doc, "p", "itn-dt-muted-text", "No active rules for this toggle combination."));
    }
    explanationEl.replaceChildren(...kids);
  };

  for (const toggle of toggles) {
    bindListener(cleanups, toggle, "change", update);
  }
}

function wireSpatialMap(
  doc: Document,
  section: Element,
  model: SpatialMapModel,
  cleanups: Array<() => void>,
): void {
  const zoneEls = Array.from(section.querySelectorAll("[data-dt-zone-id]"));
  const regionEls = Array.from(section.querySelectorAll("[data-dt-region-id]"));
  const detailEl = section.querySelector("[data-dt-spatial-detail]");
  const zoneMap = new Map<string, SpatialZoneNode>(model.zones.map((z) => [z.id, z]));
  const regionMap = new Map<string, SpatialRegionItem>((model.regions ?? []).map((r) => [r.id, r]));

  const clearSelection = () => {
    for (const z of zoneEls) {
      z.setAttribute("data-selected", "false");
      z.setAttribute("aria-pressed", "false");
    }
    for (const r of regionEls) {
      r.setAttribute("data-selected", "false");
      r.setAttribute("aria-pressed", "false");
    }
  };

  const selectZone = (id: string) => {
    const zone = zoneMap.get(id);
    if (!zone || !detailEl) return;
    clearSelection();
    for (const z of zoneEls) {
      if (z.getAttribute("data-dt-zone-id") === id) {
        z.setAttribute("data-selected", "true");
        z.setAttribute("aria-pressed", "true");
      }
    }
    const kids: Node[] = [];
    const top = el(doc, "div", "itn-dt-record-top");
    top.appendChild(el(doc, "h4", "itn-dt-detail-heading", zone.label));
    const badge = el(doc, "span", "itn-dt-badge", "zone");
    badge.setAttribute("data-tone", normTone(zone.tone));
    top.appendChild(badge);
    kids.push(top);
    if (zone.sublabel) kids.push(el(doc, "span", "itn-dt-record-sub", zone.sublabel));
    kids.push(el(doc, "p", "itn-dt-record-summary", zone.detail));
    if (zone.metrics && zone.metrics.length > 0) {
      kids.push(
        buildDefinitionList(
          doc,
          zone.metrics.map((m) => ({ label: m.label, value: m.value, mono: true })),
        ),
      );
    }
    detailEl.replaceChildren(...kids);
  };

  const selectRegion = (id: string) => {
    const region = regionMap.get(id);
    if (!region || !detailEl) return;
    clearSelection();
    for (const r of regionEls) {
      if (r.getAttribute("data-dt-region-id") === id) {
        r.setAttribute("data-selected", "true");
        r.setAttribute("aria-pressed", "true");
      }
    }
    const status = region.status;
    const tone: TwinBadgeTone =
      status === "covered" ? "ok" : status === "partial" ? "warn" : status === "pending" ? "default" : "danger";
    const kids: Node[] = [];
    const top = el(doc, "div", "itn-dt-record-top");
    top.appendChild(el(doc, "h4", "itn-dt-detail-heading", region.label));
    const badge = el(doc, "span", "itn-dt-badge", status);
    badge.setAttribute("data-tone", tone);
    top.appendChild(badge);
    kids.push(top);
    kids.push(el(doc, "p", "itn-dt-record-summary", region.detail));
    const entries: Array<{ label: string; value: string; mono?: boolean }> = [
      { label: "Status", value: status },
    ];
    if (region.code) entries.push({ label: "Code", value: region.code, mono: true });
    if (region.inBaseline !== undefined) {
      entries.push({ label: "In baseline", value: region.inBaseline ? "yes" : "no" });
    }
    if (region.count !== undefined) {
      entries.push({ label: "Count", value: String(region.count), mono: true });
    }
    kids.push(buildDefinitionList(doc, entries));
    detailEl.replaceChildren(...kids);
  };

  for (const z of zoneEls) {
    const id = z.getAttribute("data-dt-zone-id");
    if (!id) continue;
    bindListener(cleanups, z, "click", () => selectZone(id));
    bindListener(cleanups, z, "keydown", (ev) => {
      const ke = ev as KeyboardEvent;
      if (ke.key === "Enter" || ke.key === " ") {
        ke.preventDefault();
        selectZone(id);
      }
    });
  }
  for (const r of regionEls) {
    const id = r.getAttribute("data-dt-region-id");
    if (!id) continue;
    bindListener(cleanups, r, "click", () => selectRegion(id));
  }
}

function wireWorkshopSql(
  doc: Document,
  section: Element,
  model: WorkshopSqlModel,
  cleanups: Array<() => void>,
): void {
  const gateSelects = Array.from(section.querySelectorAll<HTMLSelectElement>("[data-dt-gate-select]"));
  const gateToggles = Array.from(section.querySelectorAll<HTMLInputElement>("[data-dt-gate-toggle]"));
  const verdictEl = section.querySelector("[data-dt-verdict]");

  const updateVerdict = () => {
    if (!verdictEl) return;
    const selects: Record<string, string> = {};
    for (const sel of gateSelects) {
      const id = sel.getAttribute("data-dt-gate-select");
      if (id) selects[id] = sel.value;
    }
    const toggles: Record<string, boolean> = {};
    for (const tog of gateToggles) {
      const id = tog.getAttribute("data-dt-gate-toggle");
      if (id) toggles[id] = tog.checked;
    }
    const state: WorkshopGateState = { selects, toggles };
    const evaluation = model.evaluate(state);
    const tone = normTone(evaluation.tone);
    verdictEl.setAttribute("data-tone", tone);
    const kids: Node[] = [];
    const top = el(doc, "div", "itn-dt-record-top");
    top.appendChild(el(doc, "p", "itn-dt-verdict-outcome", evaluation.outcome));
    const badge = el(doc, "span", "itn-dt-badge", tone);
    badge.setAttribute("data-tone", tone);
    top.appendChild(badge);
    kids.push(top);

    for (const [label, items] of [
      ["Blockers", evaluation.blockers],
      ["Warnings", evaluation.warnings],
      ["Passed", evaluation.passed],
    ] as const) {
      if (items.length === 0) continue;
      const box = el(doc, "div");
      box.appendChild(el(doc, "strong", undefined, label));
      const ul = el(doc, "ul", "itn-dt-rule-list");
      for (const item of items) {
        ul.appendChild(el(doc, "li", undefined, item));
      }
      box.appendChild(ul);
      kids.push(box);
    }

    if (evaluation.metadata) {
      const entries = Object.entries(evaluation.metadata).map(([k, v]) => ({
        label: k,
        value: String(v),
        mono: true,
      }));
      if (entries.length > 0) {
        kids.push(buildDefinitionList(doc, entries));
      }
    }
    verdictEl.replaceChildren(...kids);
  };

  for (const sel of gateSelects) bindListener(cleanups, sel, "change", updateVerdict);
  for (const tog of gateToggles) bindListener(cleanups, tog, "change", updateVerdict);

  const sqlTabBtns = Array.from(section.querySelectorAll<HTMLButtonElement>("[data-dt-sql-tab]"));
  const sqlCellEls = Array.from(section.querySelectorAll("[data-dt-sql-cell]"));
  const sqlRunBtns = Array.from(section.querySelectorAll<HTMLButtonElement>("[data-dt-sql-run]"));
  const cellMap = new Map<string, WorkshopSqlCell>(model.sqlCells.map((c) => [c.id, c]));
  const runSeqMap = new Map<string, number>();

  const selectCell = (id: string) => {
    for (const btn of sqlTabBtns) {
      btn.setAttribute("aria-selected", btn.getAttribute("data-dt-sql-tab") === id ? "true" : "false");
    }
    for (const cellEl of sqlCellEls) {
      if (cellEl.getAttribute("data-dt-sql-cell") === id) cellEl.removeAttribute("hidden");
      else cellEl.setAttribute("hidden", "");
    }
  };

  for (const btn of sqlTabBtns) {
    const id = btn.getAttribute("data-dt-sql-tab");
    if (!id) continue;
    bindListener(cleanups, btn, "click", () => selectCell(id));
  }

  for (const btn of sqlRunBtns) {
    const id = btn.getAttribute("data-dt-sql-run");
    if (!id) continue;
    bindListener(cleanups, btn, "click", () => {
      const cell = cellMap.get(id);
      if (!cell) return;
      const statusEl = Array.from(section.querySelectorAll("[data-dt-sql-status]")).find(
        (n) => n.getAttribute("data-dt-sql-status") === id,
      );
      const outputEl = Array.from(section.querySelectorAll("[data-dt-sql-output]")).find(
        (n) => n.getAttribute("data-dt-sql-output") === id,
      );
      if (!outputEl) return;

      if (!cell.execute) {
        outputEl.replaceChildren(buildSqlTableNode(doc, cell.columns, cell.rows));
        if (statusEl) {
          statusEl.textContent = `Snapshot replayed: ${cell.rows.length} row(s)`;
        }
        return;
      }

      const seq = (runSeqMap.get(id) ?? 0) + 1;
      runSeqMap.set(id, seq);
      btn.disabled = true;
      if (statusEl) statusEl.textContent = "Running query...";

      void cell.execute(cell.sql).then(
        (res) => {
          if (runSeqMap.get(id) !== seq) return;
          btn.disabled = false;
          outputEl.replaceChildren(buildSqlTableNode(doc, res.columns, res.rows));
          if (statusEl) {
            const parts = [`Executed: ${res.rows.length} row(s)`];
            if (res.durationMs !== undefined && Number.isFinite(res.durationMs)) {
              parts.push(`${Math.round(res.durationMs)} ms`);
            }
            if (res.note) parts.push(res.note);
            statusEl.textContent = parts.join(" · ");
          }
        },
        (err: unknown) => {
          if (runSeqMap.get(id) !== seq) return;
          btn.disabled = false;
          const message = err instanceof Error ? err.message : String(err);
          outputEl.replaceChildren(el(doc, "p", "itn-dt-empty", `Query failed: ${message}`));
          if (statusEl) statusEl.textContent = "Query failed";
        },
      );
    });
  }
}

/**
 * Mount or hydrate a DigitalTwinShellSpec inside `container` with full interactive
 * wiring for all five view patterns. Works from React `useEffect`, vanilla JS, or SSR hydration.
 */
export function mountDigitalTwin(
  container: HTMLElement,
  spec: DigitalTwinShellSpec,
  options?: MountDigitalTwinOptions,
): MountedDigitalTwinHandle {
  const doc = container.ownerDocument;
  ensureStyles(doc, options?.nonce);

  const shouldHydrate =
    Boolean(options?.hydrateExisting) && Boolean(container.querySelector('[data-dt-shell="true"]'));

  if (!shouldHydrate) {
    const html = renderDigitalTwinShellHtml(spec, {
      ...options,
      includeStyles: false,
    });
    container.replaceChildren(...parseShellFragment(doc, html));
  }

  const root = container.querySelector('[data-dt-shell="true"]') ?? container;
  const cleanups: Array<() => void> = [];

  const tabBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-dt-tab-trigger]"));
  const tabPanels = Array.from(root.querySelectorAll("[data-dt-tab-panel]"));
  let activeTabId =
    spec.tabs.find((t) => t.id === spec.defaultTabId)?.id ?? spec.tabs[0]?.id ?? "";

  const selectTab = (tabId: string) => {
    if (!spec.tabs.some((t) => t.id === tabId)) return;
    activeTabId = tabId;
    for (const btn of tabBtns) {
      btn.setAttribute(
        "aria-selected",
        btn.getAttribute("data-dt-tab-trigger") === tabId ? "true" : "false",
      );
    }
    for (const panel of tabPanels) {
      if (panel.getAttribute("data-dt-tab-panel") === tabId) panel.removeAttribute("hidden");
      else panel.setAttribute("hidden", "");
    }
    options?.onTabChange?.(tabId);
  };

  tabBtns.forEach((btn, idx) => {
    const id = btn.getAttribute("data-dt-tab-trigger");
    if (!id) return;
    bindListener(cleanups, btn, "click", () => selectTab(id));
    bindListener(cleanups, btn, "keydown", (ev) => {
      const ke = ev as KeyboardEvent;
      let next = -1;
      if (ke.key === "ArrowRight") next = (idx + 1) % tabBtns.length;
      else if (ke.key === "ArrowLeft") next = (idx - 1 + tabBtns.length) % tabBtns.length;
      else if (ke.key === "Home") next = 0;
      else if (ke.key === "End") next = tabBtns.length - 1;
      if (next >= 0) {
        ke.preventDefault();
        const nextBtn = tabBtns[next];
        const nextId = nextBtn.getAttribute("data-dt-tab-trigger");
        nextBtn.focus();
        if (nextId) selectTab(nextId);
      }
    });
  });

  const sectionsByTabId = new Map<string, Element>();
  for (const section of Array.from(root.querySelectorAll("[data-dt-tab-id]"))) {
    const tid = section.getAttribute("data-dt-tab-id");
    if (tid) sectionsByTabId.set(tid, section);
  }

  for (const tab of spec.tabs) {
    const section = sectionsByTabId.get(tab.id);
    if (!section) continue;
    switch (tab.kind) {
      case "object-explorer":
        wireObjectExplorer(doc, section, tab.model, cleanups);
        break;
      case "vertex-graph":
        wireVertexGraph(doc, section, tab.model, cleanups);
        break;
      case "spatial-map":
        wireSpatialMap(doc, section, tab.model, cleanups);
        break;
      case "quiver-metrics":
        break;
      case "workshop-sql":
        wireWorkshopSql(doc, section, tab.model, cleanups);
        break;
    }
  }

  return {
    destroy() {
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
    },
    selectTab,
    getActiveTabId() {
      return activeTabId;
    },
  };
}
