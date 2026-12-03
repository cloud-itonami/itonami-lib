// Repository data becomes a pure tree of view nodes. The viewer binding and
// renderer use the document supplied by the caller.
//
// A node is { tag, attrs, children } for elements or { text } for text:
// tag is an HTML tag name, attrs a plain object of attribute names to
// strings, children an array of nodes. Text always travels as text nodes,
// never as markup.
export const TAB_OVERVIEW = "overview";
export const TAB_CONSOLE = "console";
export const TAB_PHYSICS = "physics";
export const TAB_ABOUT = "about";

/** The tabs for one built data object, in display order. */
export function tabsFor(data) {
  const tabs = [{ id: TAB_OVERVIEW, label: "概要" }];
  if (data && data.console) tabs.push({ id: TAB_CONSOLE, label: "操作卓の見本" });
  if (data && data.physics) tabs.push({ id: TAB_PHYSICS, label: "物理仕様" });
  tabs.push({ id: TAB_ABOUT, label: "この app について" });
  return tabs;
}

/** The panel tree for one tab id. Unknown ids fall back to the overview. */
export function panelTree(data, tabId) {
  if (tabId === TAB_CONSOLE && data.console) return consoleTree(data.console);
  if (tabId === TAB_PHYSICS && data.physics) return physicsTree(data);
  if (tabId === TAB_ABOUT) return aboutTree(data);
  return overviewTree(data);
}

const SERIES_TAB_SELECT = "series.tab.select";
const SERIES_DESCRIPTOR_GET = "series.descriptor.get";
const SERIES_SAMPLE_GET = "series.console.sample.get";
const SERIES_SAMPLE_PATH = "docs/samples/operator-console.html";
const SERIES_SAMPLE_NOTE = "この表示は docs/samples/operator-console.html の見本です。実データ（ライブ）ではありません。";
const SERIES_OBJECTS = Object.freeze({
  [SERIES_TAB_SELECT]: "SeriesAppRecord",
  [SERIES_DESCRIPTOR_GET]: "SeriesAppRecord",
  [SERIES_SAMPLE_GET]: "SeriesConsoleView",
});

/** Read-only Semantic UI state. The descriptor's external operations remain separate. */
export function seriesScreen(data, tabId, problems = []) {
  const consoleTab = tabId === TAB_CONSOLE;
  const record = problems.length ? null : consoleTab
    ? (data.console ? seriesSample(data) : null)
    : seriesRecord(data);
  const readOp = consoleTab ? SERIES_SAMPLE_GET : tabId === TAB_OVERVIEW ? SERIES_DESCRIPTOR_GET : null;
  const status = problems.length ? "error" : record || !consoleTab ? "ready" : "empty";
  const ops = status === "error" ? [] : [SERIES_TAB_SELECT];
  const disabledOps = status === "error"
    ? Object.keys(SERIES_OBJECTS).map((op) => ({ op, disabledReason: "INVALID_DESCRIPTOR" }))
    : [];
  if (readOp && status === "ready") ops.push(readOp);
  if (readOp && status === "empty") disabledOps.push({ op: readOp, disabledReason: "SAMPLE_UNAVAILABLE" });
  return {
    "screen/id": `series.${tabId}`,
    "screen/status": status,
    view: { tab: tabId, tabs: status === "error" ? [] : tabsFor(data) },
    data: status === "error" ? null : record,
    nextCursor: null,
    error: status === "error" ? { code: "INVALID_DESCRIPTOR", problems } : null,
    pending: [],
    ops,
    disabledOps,
    auditMeta: {
      route: "local",
      ontologyApiName: "itonami-series-app",
      primaryObjectApiName: consoleTab ? "SeriesConsoleView" : "SeriesAppRecord",
    },
  };
}

/** Shared by human and agent callers. Tab selection returns view state and persists nothing. */
export function executeSeriesOp(data, tabId, request, problems = []) {
  const { op, params, actor, targetObjectApiName } = request ?? {};
  const actorKind = actor?.kind;
  const expectedTargetObjectApiName = typeof op === "string" && Object.hasOwn(SERIES_OBJECTS, op)
    ? SERIES_OBJECTS[op] : null;
  const context = {
    op: typeof op === "string" ? op : null,
    actorKind: typeof actorKind === "string" ? actorKind : null,
    targetObjectApiName: typeof targetObjectApiName === "string" ? targetObjectApiName : null,
    expectedTargetObjectApiName,
    appId: data.identity.id,
    screenId: `series.${tabId}`,
    effect: expectedTargetObjectApiName ? "read" : null,
    route: "local",
    timestamp: new Date().toISOString(),
  };
  function reject(reason, field) {
    throw new SeriesOperationError(Object.freeze({ ...context, outcome: "rejected", reason, field }));
  }
  if (actorKind !== "human" && actorKind !== "agent") reject("INVALID_ACTOR_KIND", "actor.kind");
  if (!expectedTargetObjectApiName) reject("UNKNOWN_OPERATION", "op");
  if (targetObjectApiName !== expectedTargetObjectApiName) reject("TARGET_OBJECT_MISMATCH", "targetObjectApiName");
  const screen = seriesScreen(data, tabId, problems);
  if (!screen.ops.includes(op)) reject("OPERATION_UNAVAILABLE", "op");
  let result;
  if (op === SERIES_TAB_SELECT) {
    const tabId = params?.tab;
    if (!screen.view.tabs.some((tab) => tab.id === tabId)) reject("INVALID_TAB", "params.tab");
    result = seriesScreen(data, tabId);
  } else {
    const appId = params?.appId;
    if (typeof appId !== "string" || appId !== data.identity.id) reject("INVALID_APP_ID", "params.appId");
    result = screen.data;
  }
  return {
    result,
    audit: Object.freeze({ ...context, outcome: "applied", reason: null, field: null }),
  };
}

export class SeriesOperationError extends Error {
  constructor(audit) {
    super(audit.reason);
    this.name = "SeriesOperationError";
    this.code = audit.reason;
    this.audit = audit;
  }
}

/** Bind both entry points to the same session-local dispatcher and audit history. */
export function mountSeriesViewer(doc, data, { storage = null, problems = [] } = {}) {
  const { classification, title, stateSchema } = data.identity;
  doc.getElementById("classification").textContent = classification;
  doc.getElementById("title").textContent = title;
  const nav = doc.getElementById("tabs");
  const panel = doc.getElementById("panel");
  const tabs = tabsFor(data);
  const buttons = new Map();
  const audits = [];
  let current = problems.length ? TAB_OVERVIEW : readSelectedTab(storage, stateSchema, tabs) ?? TAB_OVERVIEW;

  function dispatchSeriesOperation(request, { saveTab = true } = {}) {
    let outcome;
    try {
      outcome = executeSeriesOp(data, current, request, problems);
    } catch (error) {
      if (error instanceof SeriesOperationError) audits.push(error.audit);
      throw error;
    }
    if (outcome.audit.op === SERIES_TAB_SELECT) {
      render(outcome.result);
      current = outcome.result.view.tab;
      if (saveTab) writeSelectedTab(storage, stateSchema, current);
    }
    audits.push(outcome.audit);
    return outcome;
  }

  function select(tab, saveTab) {
    return dispatchSeriesOperation({
      op: SERIES_TAB_SELECT, params: { tab }, actor: { kind: "human" }, targetObjectApiName: SERIES_OBJECTS[SERIES_TAB_SELECT],
    }, { saveTab });
  }

  function render(screen) {
    const selected = screen.view.tab;
    for (const [id, button] of buttons) {
      const active = id === selected;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", buttons.has(selected) ? `tab-${selected}` : "");
    panel.replaceChildren(toElement(doc, seriesPanelTree(data, screen)));
  }

  if (problems.length) {
    nav.replaceChildren();
    render(seriesScreen(data, current, problems));
  } else {
    for (const tab of tabs) {
      const button = doc.createElement("button");
      button.type = "button";
      button.id = `tab-${tab.id}`;
      button.setAttribute("role", "tab");
      button.textContent = tab.label;
      button.addEventListener("click", () => select(tab.id));
      button.addEventListener("keydown", (event) => {
        const next = nextTab(tabs, current, event.key);
        if (next !== current) {
          select(next);
          event.preventDefault();
          buttons.get(next).focus();
        }
      });
      nav.appendChild(button);
      buttons.set(tab.id, button);
    }
    select(current, false);
  }

  return { dispatchSeriesOperation, readSeriesAudit: () => audits.slice() };
}

/** Same pure node shape as panelTree, for both the guest and trusted viewer. */
export function seriesPanelTree(data, screen) {
  const status = screen["screen/status"];
  const panel = status === "error"
    ? errorTree(screen.error.problems)
    : status === "empty"
      ? node("p", { role: "status" }, [text("操作卓の見本はありません。")])
      : panelTree(data, screen.view.tab);
  return node("div", { "data-screen-id": screen["screen/id"], "data-screen-status": status }, [panel]);
}

function seriesRecord(data) {
  const { id, title, classification, source } = data.identity;
  return {
    appId: id, title, classification, source, version: data.version,
    descriptorJson: JSON.stringify(data.descriptor),
    sourcesJson: JSON.stringify(data.sources),
  };
}

function seriesSample(data) {
  return {
    appId: data.identity.id,
    dataMode: "sample",
    sourcePath: SERIES_SAMPLE_PATH,
    sampleJson: JSON.stringify(data.console),
  };
}

/** A panel tree shown instead of every tab when the descriptor is broken. */
export function errorTree(problems) {
  return node("div", {}, [
    node("h2", {}, [text("表示できません")]),
    node("p", { class: "problem" }, [text("記述子 (descriptor) に問題があるため、この app は内容を表示しません。")]),
    node("ul", {}, problems.map((p) => node("li", {}, [text(`${p.field}: ${p.error}`)]))),
  ]);
}

function overviewTree(data) {
  const identity = data.identity;
  const entries = Object.entries(data.blueprint).map(([key, value]) =>
    [keyNode(key), node("dd", {}, [valueNode(value)])],
  ).flat();
  return node("div", {}, [
    node("h2", {}, [text("概要")]),
    node("p", {}, [text(identity.classification)]),
    node("p", { class: "muted" }, [text(identity.source)]),
    node("dl", {}, entries),
  ]);
}

function consoleTree(console) {
  const parts = [
    node("h2", {}, [text("操作卓の見本")]),
    node("p", { class: "sample-note" }, [text(SERIES_SAMPLE_NOTE)]),
  ];
  if (console.title) parts.push(node("h3", {}, [text(console.title)]));
  if (console.badge) parts.push(node("p", { class: "badge" }, [text(console.badge)]));
  for (const section of console.sections) {
    const blocks = [node("h3", {}, [text(section.heading)])];
    for (const note of section.notes) blocks.push(node("p", {}, [text(note)]));
    for (const table of section.tables) blocks.push(tableNode(table));
    parts.push(node("section", {}, blocks));
  }
  return node("div", {}, parts);
}

function tableNode(table) {
  const head = table.columns.length
    ? [node("thead", {}, [node("tr", {}, table.columns.map((c) => node("th", { scope: "col" }, [text(c)])))])]
    : [];
  const body = table.rows.map((row) =>
    node("tr", {}, row.map((cell) =>
      cell.tone
        ? node("td", {}, [node("span", { class: `tone-${cell.tone}` }, [text(cell.text)])])
        : node("td", {}, [text(cell.text)]),
    )),
  );
  return node("div", { class: "table-scroll" }, [
    node("table", {}, [...head, node("tbody", {}, body)]),
  ]);
}

function physicsTree(data) {
  const physics = data.physics;
  const parts = [node("h2", {}, [text("物理仕様")])];
  const schema = physics["physics/schema"];
  if (typeof schema === "string" && schema) parts.push(node("p", { class: "muted" }, [text(schema)]));
  for (const kase of physics.cases) {
    const rows = Object.entries(kase).map(([key, value]) =>
      [keyNode(key), node("dd", {}, [valueNode(value)])],
    ).flat();
    parts.push(node("section", {}, [
      node("h3", {}, [text(String(kase.id))]),
      node("dl", {}, rows),
    ]));
  }
  return node("div", {}, parts);
}

/**
 * The attribution lines for the classification the app references. The
 * wording lives in one place, scripts/attribution.ts, keyed by the
 * blueprint's classification key; build.ts puts the lines for this app in
 * identity.attribution ({ ja, en } or null). This file only shows them and
 * never holds a literal. Never add a logo or imagery of the source
 * organisation (ILO, UNDP).
 */
export function attributionFor(identity) {
  const lines = identity?.attribution;
  if (!lines || typeof lines.ja !== "string" || typeof lines.en !== "string") return null;
  return { ja: lines.ja, en: lines.en };
}

function attributionNodes(identity) {
  const lines = attributionFor(identity);
  if (!lines) return [];
  return [node("section", { class: "attribution" }, [
    node("h3", {}, [text("出典 / Attribution")]),
    node("p", { lang: "ja" }, [text(lines.ja)]),
    node("p", { lang: "en" }, [text(lines.en)]),
  ])];
}

function aboutTree(data) {
  const identity = data.identity;
  const digests = Object.entries(data.sources).map(([path, digest]) =>
    node("li", {}, [text(`${path}: ${digest}`)]),
  );
  return node("div", {}, [
    node("h2", {}, [text("この app について")]),
    node("dl", {}, [
      node("dt", {}, [text("id")]), node("dd", {}, [text(identity.id)]),
      node("dt", {}, [text("バージョン")]), node("dd", {}, [text(data.version)]),
      node("dt", {}, [text("分類")]), node("dd", {}, [text(identity.classification)]),
      node("dt", {}, [text("ローカル保存")]), node("dd", {}, [text(identity.stateSchema)]),
      node("dt", {}, [text("外部通信")]),
      node("dd", {}, [text("なし。この app は外部へ通信しません。操作の宣言 (operations) はありません。")]),
    ]),
    ...attributionNodes(identity),
    node("h3", {}, [text("ソースダイジェスト")]),
    node("ul", {}, digests),
  ]);
}

/** Any EDN-decoded value becomes display nodes, shown as it is in the source. */
export function valueNode(value) {
  if (value === null || value === undefined) return node("span", { class: "muted" }, [text("—")]);
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return node("span", {}, [text(String(value))]);
  }
  if (Array.isArray(value)) {
    return node("ul", {}, value.map((item) => node("li", {}, [valueNode(item)])));
  }
  if (typeof value === "object") {
    if (typeof value.symbol === "string" && Object.keys(value).length === 1) {
      return node("span", {}, [text(value.symbol)]);
    }
    if (Array.isArray(value.list)) {
      return node("ul", {}, value.list.map((item) => node("li", {}, [valueNode(item)])));
    }
    const rows = Object.entries(value).map(([key, child]) =>
      [keyNode(key), node("dd", {}, [valueNode(child)])],
    ).flat();
    return node("dl", {}, rows);
  }
  return node("span", {}, [text(String(value))]);
}

/** Keyboard navigation for the tablist: the id that should become active. */
export function nextTab(tabs, currentId, key) {
  const ids = tabs.map((t) => t.id);
  const at = ids.indexOf(currentId);
  const from = at < 0 ? 0 : at;
  if (key === "ArrowRight" || key === "ArrowDown") return ids[(from + 1) % ids.length];
  if (key === "ArrowLeft" || key === "ArrowUp") return ids[(from - 1 + ids.length) % ids.length];
  if (key === "Home") return ids[0];
  if (key === "End") return ids[ids.length - 1];
  return ids[from];
}

/** The stored tab id when it names a current tab, else null. Never throws. */
export function readSelectedTab(storage, key, tabs) {
  try {
    const saved = storage ? storage.getItem(key) : null;
    return tabs.some((t) => t.id === saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Remember the tab id. Never throws: the app still renders without it. */
export function writeSelectedTab(storage, key, id) {
  try {
    if (storage) storage.setItem(key, id);
  } catch {
    // Local storage may be unavailable or read-only; the tab still switches.
  }
}

/**
 * Build a DOM element from a tree. Uses createElement, setAttribute,
 * textContent and appendChild only: no innerHTML, no inline script or style.
 */
export function toElement(doc, tree) {
  if (tree.tag === undefined) return doc.createTextNode(tree.text ?? "");
  const el = doc.createElement(tree.tag);
  for (const [name, value] of Object.entries(tree.attrs || {})) {
    el.setAttribute(name, value);
  }
  for (const child of tree.children || []) el.appendChild(toElement(doc, child));
  return el;
}

// A key cell: the key text split after '.', '/' and '-', with a <wbr>
// between the pieces, so a long key (for example
// 'itonami.blueprint/domain') wraps only at those boundaries and never in
// the middle of a word. Keys without any of those characters never wrap.
// Paired with dt { overflow-wrap: normal } in style.css, the browser takes
// only these <wbr> break opportunities.
function keyNode(key) {
  const parts = String(key).split(/(?<=[./-])/).filter((part) => part !== "");
  const children = [];
  for (const [index, part] of parts.entries()) {
    if (index > 0) children.push(node("wbr", {}, []));
    children.push(text(part));
  }
  return node("dt", {}, children);
}

function node(tag, attrs, children) {
  return { tag, attrs, children };
}

function text(value) {
  return { text: value };
}
