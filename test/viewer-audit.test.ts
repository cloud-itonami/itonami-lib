import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { build, LIB } from "../scripts/build.ts";
import { init } from "../scripts/init.ts";

class Element extends EventTarget {
  attrs = new Map<string, string>();
  children: (Element | string)[] = [];
  id = "";
  type = "";
  textContent = "";
  tabIndex = 0;
  focused = false;
  replacements = 0;

  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  appendChild(child: Element | string) { this.children.push(child); }
  replaceChildren(...children: (Element | string)[]) {
    this.children = children;
    this.replacements++;
  }
  focus() { this.focused = true; }
}

function documentFixture() {
  const elements = new Map(["classification", "title", "tabs", "panel", "data"].map((id) => [id, new Element()]));
  return {
    getElementById: (id: string) => elements.get(id),
    createElement: () => new Element(),
    createTextNode: (text: string) => text,
  };
}

async function launch(t, trusted: boolean) {
  const repo = await mkdtemp(join(tmpdir(), "itonami-audit-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const code = trusted ? "2423" : "9999";
  const source = `cloud-itonami-isco-${code}`;
  await writeFile(join(repo, "blueprint.edn"), `[{:itonami.blueprint/id "${source}" :itonami.blueprint/name "Audit Fixture" :itonami.blueprint/isco-08 "${code}"}]`);
  await mkdir(join(repo, "docs/samples"), { recursive: true });
  await writeFile(join(repo, "docs/samples/operator-console.html"), "<html><body><h1>Sample only</h1><h2>Queue</h2><p>Fixture</p></body></html>");
  if (trusted) {
    await mkdir(join(repo, "app"));
    await writeFile(join(repo, "app/package.json"), '{"version":"0.1.0"}');
  }
  const { app } = await init(repo, { icons: false, repo: source, libPath: LIB });
  await build(app, { ITONAMI_SOURCE_COMMIT: "1234".repeat(10) }, { now: new Date("2026-12-03T00:00:00Z") });

  const document = documentFixture();
  const writes: string[][] = [];
  if (trusted) {
    const { default: data } = await import(join(app, "dist/data.js"));
    const storage = {
      getItem(key: string) { assert.equal(key, data.identity.stateSchema); return "console"; },
      setItem(key: string, value: string) { writes.push([key, value]); },
    };
    const original = Object.getOwnPropertyDescriptors(globalThis);
    for (const [name, value] of Object.entries({ document, localStorage: storage })) {
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    try {
      const viewer = await import(join(app, "dist/app.js"));
      return { viewer, document, data, writes };
    } finally {
      for (const name of ["document", "localStorage"]) {
        if (original[name]) Object.defineProperty(globalThis, name, original[name]);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  }

  const { default: { guest } } = await import(join(app, "dist/host-data.js"));
  const scripts = [...guest.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  document.getElementById("data").textContent = scripts[0][1];
  const scope = createContext({ document });
  Object.defineProperty(scope, "localStorage", { get() { assert.fail("the guest accessed localStorage"); } });
  runInContext(scripts[1][1], scope, { filename: "guest.html" });
  const viewer = runInContext("({ dispatchSeriesOperation, readSeriesAudit })", scope);
  const data = runInContext("data", scope);
  return { viewer, document, data, writes };
}

for (const trusted of [true, false]) {
  test(`${trusted ? "trusted viewer" : "packaged sandbox guest"} retains applied and rejected operation audits`, async (t) => {
    const { viewer, document, data, writes } = await launch(t, trusted);
    const { dispatchSeriesOperation, readSeriesAudit } = viewer;
    const panel = document.getElementById("panel");
    const buttons = document.getElementById("tabs").children as Element[];
    const initialTab = trusted ? "console" : "overview";
    assert.equal(panel.attrs.get("aria-labelledby"), `tab-${initialTab}`);
    assert.equal(readSeriesAudit().length, 1);
    assert.equal(readSeriesAudit()[0].outcome, "applied");
    assert.deepEqual(writes, [], "initial selection leaves preference untouched");

    const about = buttons.find((item) => item.id === "tab-about");
    about.dispatchEvent(new Event("click"));
    assert.equal(panel.attrs.get("aria-labelledby"), "tab-about");
    const home = Object.assign(new Event("keydown", { cancelable: true }), { key: "Home" });
    about.dispatchEvent(home);
    assert.equal(home.defaultPrevented, true);
    assert.equal(panel.attrs.get("aria-labelledby"), "tab-overview");
    assert.equal(buttons[0].focused, true);
    assert.deepEqual(writes, trusted ? [[data.identity.stateSchema, "about"], [data.identity.stateSchema, "overview"]] : []);

    const before = JSON.stringify(data);
    const selection = buttons.map((button) => [button.attrs.get("aria-selected"), button.tabIndex, button.focused]);
    const panelBefore = panel.children;
    const panelReplacements = panel.replacements;
    const writesBefore = writes.slice();
    const read = { op: "series.descriptor.get", targetObjectApiName: "SeriesAppRecord", actor: { kind: "agent" }, params: { appId: data.identity.id } };
    const select = { ...read, op: "series.tab.select", params: { tab: "console" } };
    const rejections = [
      [{ ...select, actor: { kind: "system" } }, "INVALID_ACTOR_KIND", "actor.kind"],
      [{ ...select, targetObjectApiName: "SeriesConsoleView" }, "TARGET_OBJECT_MISMATCH", "targetObjectApiName"],
      [{ ...select, op: "series.update" }, "UNKNOWN_OPERATION", "op"],
      [{ ...select, params: { tab: "unknown" } }, "INVALID_TAB", "params.tab"],
      [{ ...read, params: { appId: "different" } }, "INVALID_APP_ID", "params.appId"],
      [{ ...read, op: "series.console.sample.get", targetObjectApiName: "SeriesConsoleView" }, "OPERATION_UNAVAILABLE", "op"],
    ] as const;
    for (const [request, reason, field] of rejections) {
      const nextIndex = readSeriesAudit().length;
      assert.throws(() => dispatchSeriesOperation(request), (error: any) => {
        assert.equal(error.code, reason);
        assert.equal(error.audit, readSeriesAudit()[nextIndex]);
        assert.equal(error.audit.outcome, "rejected");
        assert.equal(error.audit.reason, reason);
        assert.equal(error.audit.field, field);
        assert.equal(error.audit.op, request.op);
        assert.equal(error.audit.actorKind, request.actor.kind);
        assert.equal(error.audit.targetObjectApiName, request.targetObjectApiName);
        assert.equal(error.audit.expectedTargetObjectApiName, reason === "UNKNOWN_OPERATION" ? null : request.op === "series.console.sample.get" ? "SeriesConsoleView" : "SeriesAppRecord");
        assert.equal(error.audit.appId, data.identity.id);
        assert.equal(error.audit.screenId, "series.overview");
        assert.equal(error.audit.route, "local");
        assert.ok(Number.isFinite(Date.parse(error.audit.timestamp)));
        return true;
      });
      assert.equal(readSeriesAudit().length, nextIndex + 1);
      assert.equal(panel.children, panelBefore);
      assert.equal(panel.replacements, panelReplacements);
      assert.equal(panel.attrs.get("aria-labelledby"), "tab-overview");
      assert.deepEqual(buttons.map((button) => [button.attrs.get("aria-selected"), button.tabIndex, button.focused]), selection);
      assert.deepEqual(writes, writesBefore);
      assert.equal(JSON.stringify(data), before);
    }
    const { audit, result } = dispatchSeriesOperation(read);
    assert.equal(audit, readSeriesAudit().at(-1));
    assert.equal(audit.outcome, "applied");
    assert.equal(audit.actorKind, "agent");
    assert.equal(result.descriptorJson, JSON.stringify(data.descriptor));
    assert.equal(panel.children, panelBefore);
    assert.deepEqual(writes, writesBefore);
    assert.equal(JSON.stringify(data), before);
    const snapshot = readSeriesAudit();
    assert.equal(snapshot.filter((entry) => entry.outcome === "applied").length, 4);
    assert.equal(snapshot.filter((entry) => entry.outcome === "rejected").length, rejections.length);
    assert.ok(Object.isFrozen(snapshot[0]));
    snapshot.pop();
    assert.equal(readSeriesAudit().length, 4 + rejections.length);
  });
}
