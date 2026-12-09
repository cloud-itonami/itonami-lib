import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { createContext, runInContext } from "node:vm";
import {
  ActionPathError,
  canonicalJson,
  createActionAuditLog,
  createActionPipeline,
  createBrokerActionPath,
  hashActionArgs,
  sha256Hex,
} from "@itonami/series-app/action";
import { InProcessFoundryHost, createFoundryActionPath, loadOntologyModel } from "../src/osdk-host/index.ts";
import { build, guestScript, LIB } from "../scripts/build.ts";
import { init } from "../scripts/init.ts";

const nodeSha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

test("pure-JS sha256Hex and hashActionArgs agree with node:crypto and canonicalize keys", () => {
  const inputs: Array<string | Uint8Array> = [
    "",
    "a",
    "hello world",
    "日本語テスト",
    "emoji 🚀 surrogate pair",
    "x".repeat(55),
    "x".repeat(56),
    "x".repeat(63),
    "x".repeat(64),
    "x".repeat(65),
    "x".repeat(1000),
    randomBytes(129),
  ];
  for (const input of inputs) {
    assert.equal(sha256Hex(input), nodeSha256(input));
  }

  const a = hashActionArgs({ b: 2, a: 1, nested: { z: true, a: [1, undefined, "x"] }, drop: undefined });
  const b = hashActionArgs({ a: 1, b: 2, nested: { a: [1, null, "x"], z: true } });
  assert.equal(a, b, "object key order and undefined properties normalize identically");
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, nodeSha256(canonicalJson({ a: 1, b: 2, nested: { a: [1, null, "x"], z: true } })));
  assert.notEqual(a, hashActionArgs({ a: 1, b: 3 }));
});

test("shared action path: dry run leaves state unchanged, approval gates execution, and audit is append-only", async () => {
  const state = { count: 0, items: [] as string[] };
  let approveCalls = 0;
  let applyCalls = 0;
  let clock = 0;
  const timestamps = () => `2026-12-09T00:00:0${clock++}.000Z`;
  const auditLog = createActionAuditLog({ now: timestamps });

  const pipeline = createActionPipeline<
    { actor: { kind: string; id?: string }; op: string; args: { item?: string } },
    { count: number },
    { nextCount: number }
  >({
    auditLog,
    now: timestamps,
    validate(request) {
      if (request.actor?.kind !== "human" && request.actor?.kind !== "agent") {
        return { valid: false, reason: "INVALID_ACTOR_KIND", field: "actor.kind" };
      }
      if (request.op !== "items.add") {
        return { valid: false, reason: "UNKNOWN_OP", field: "op" };
      }
      if (typeof request.args?.item !== "string" || request.args.item.length === 0) {
        return { valid: false, reason: "EMPTY_ITEM", field: "args.item" };
      }
      return { valid: true, preview: { nextCount: state.count + 1 } };
    },
    apply(request) {
      applyCalls++;
      state.count += 1;
      state.items.push(request.args.item!);
      return { count: state.count };
    },
  });

  const req = { actor: { kind: "agent", id: "worker-1" }, op: "items.add", args: { item: "alpha" } };
  const expectedHash = hashActionArgs(req.args);

  // 1. Standalone dryRun validates only, never calls approve or apply, leaves state untouched.
  const dry = await pipeline.dryRun(req);
  assert.equal(dry.ok, true);
  assert.equal(dry.status, "dry-run");
  assert.equal(dry.dryRun, true);
  assert.equal(dry.sent, false);
  assert.deepEqual(dry.preview, { nextCount: 1 });
  assert.equal(dry.argsSha256, expectedHash);
  assert.equal(approveCalls, 0);
  assert.equal(applyCalls, 0);
  assert.deepEqual(state, { count: 0, items: [] });
  assert.equal(dry.audit.seq, 1);
  assert.equal(dry.audit.decision, "dry-run");
  assert.equal(dry.audit.outcome, "dry-run");
  assert.deepEqual(dry.audit.actor, { kind: "agent", id: "worker-1" });
  assert.equal(dry.audit.op, "items.add");
  assert.equal(dry.audit.argsSha256, expectedHash);
  assert.equal(dry.audit.result.sent, false);

  // 2. execute(..., { dryRun: true }) also leaves state untouched.
  const dryViaExecute = await pipeline.execute(req, {
    dryRun: true,
    approve: () => {
      approveCalls++;
      return { approved: true };
    },
  });
  assert.equal(dryViaExecute.status, "dry-run");
  assert.equal(approveCalls, 0);
  assert.equal(applyCalls, 0);
  assert.deepEqual(state, { count: 0, items: [] });

  // 3. Omitting approval fails closed: never applies, appends denied audit record.
  const missingApproval = await pipeline.execute(req);
  assert.equal(missingApproval.ok, false);
  assert.equal(missingApproval.status, "denied");
  assert.equal(missingApproval.approved, false);
  assert.equal(missingApproval.sent, false);
  assert.equal(missingApproval.reason, "APPROVAL_REQUIRED");
  assert.equal(applyCalls, 0);
  assert.deepEqual(state, { count: 0, items: [] });
  assert.equal(missingApproval.audit.decision, "denied");
  assert.equal(missingApproval.audit.approved, false);
  assert.equal(missingApproval.audit.argsSha256, expectedHash);
  assert.equal(missingApproval.audit.result.ok, false);
  assert.equal(missingApproval.audit.result.sent, false);

  // 4. Explicit denial never applies and appends denied audit record.
  const denied = await pipeline.execute(req, {
    approve(ctx) {
      approveCalls++;
      assert.equal(ctx.argsSha256, expectedHash);
      assert.deepEqual(ctx.preview, { nextCount: 1 });
      return { approved: false, approver: "reviewer-1", reason: "USER_DECLINED" };
    },
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, "denied");
  assert.equal(denied.approved, false);
  assert.equal(denied.sent, false);
  assert.equal(denied.reason, "USER_DECLINED");
  assert.equal(approveCalls, 1);
  assert.equal(applyCalls, 0);
  assert.deepEqual(state, { count: 0, items: [] });
  assert.equal(denied.audit.decision, "denied");
  assert.equal(denied.audit.approval?.approver, "reviewer-1");
  assert.equal(denied.audit.approval?.reason, "USER_DECLINED");
  assert.equal(denied.audit.result.status, "denied");

  // 5. Invalid request fails at dry-run validation BEFORE approval is called.
  const invalidReq = { actor: { kind: "agent" }, op: "items.add", args: { item: "" } };
  const invalid = await pipeline.execute(invalidReq, {
    approve() {
      approveCalls++;
      return { approved: true };
    },
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, "rejected");
  assert.equal(invalid.reason, "EMPTY_ITEM");
  assert.equal(invalid.field, "args.item");
  assert.equal(approveCalls, 1, "approval is never called when dry-run validation fails");
  assert.equal(applyCalls, 0);

  // 6. Explicit approval executes apply once and appends approved/applied audit record.
  const approved = await pipeline.execute(req, {
    approve(ctx) {
      approveCalls++;
      assert.equal(ctx.op, "items.add");
      assert.equal(ctx.argsSha256, expectedHash);
      return { approved: true, approver: "operator-1" };
    },
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.status, "applied");
  assert.equal(approved.approved, true);
  assert.equal(approved.sent, true);
  assert.deepEqual(approved.result, { count: 1 });
  assert.equal(approveCalls, 2);
  assert.equal(applyCalls, 1);
  assert.deepEqual(state, { count: 1, items: ["alpha"] });
  assert.equal(approved.audit.decision, "approved");
  assert.equal(approved.audit.approved, true);
  assert.equal(approved.audit.approval?.approver, "operator-1");
  assert.equal(approved.audit.argsSha256, expectedHash);
  assert.equal(approved.audit.result.ok, true);
  assert.equal(approved.audit.result.sent, true);

  // 7. Strict throwOnError throws ActionPathError carrying the appended audit entry.
  await assert.rejects(
    pipeline.execute(req, { approve: () => false, throwOnError: true }),
    (error: unknown) => {
      assert.ok(error instanceof ActionPathError);
      assert.equal(error.code, "ACTION_DENIED");
      assert.equal(error.audit.decision, "denied");
      assert.equal(error.audit, pipeline.readAudit().at(-1));
      return true;
    },
  );
  assert.equal(applyCalls, 1, "throwing denial still applies nothing");

  // 8. Append-only audit log invariants: monotonically numbered, frozen, immutable via snapshots.
  const entries = pipeline.readAudit();
  assert.equal(entries.length, 7);
  assert.deepEqual(
    entries.map((entry) => [entry.seq, entry.decision, entry.outcome]),
    [
      [1, "dry-run", "dry-run"],
      [2, "dry-run", "dry-run"],
      [3, "denied", "denied"],
      [4, "denied", "denied"],
      [5, "rejected", "rejected"],
      [6, "approved", "applied"],
      [7, "denied", "denied"],
    ],
  );
  for (const entry of entries) {
    assert.ok(Object.isFrozen(entry));
    assert.ok(Object.isFrozen(entry.actor));
    assert.ok(Object.isFrozen(entry.result));
    if (entry.approval) assert.ok(Object.isFrozen(entry.approval));
    assert.match(entry.argsSha256, /^[0-9a-f]{64}$/);
  }
  entries.pop();
  assert.equal(pipeline.readAudit().length, 7);
  assert.equal(auditLog.size(), 7);
  assert.equal((auditLog as Record<string, unknown>).clear, undefined);
  assert.equal((auditLog as Record<string, unknown>).delete, undefined);
});

test("createBrokerActionPath gates broker.invoke so dry run and denied approvals send nothing", async () => {
  const selector = { capability: "net/http-get", service: "fixture", operation: "read" };
  const descriptor = {
    operations: [
      {
        ...selector,
        consent: "each-operation",
        endpoint: { origin: "https://svc.example", method: "GET", path: "/items" },
      },
    ],
  };
  const invoked: Array<{ selector: unknown; payload: unknown }> = [];
  const broker = {
    async invoke(sel: unknown, payload: unknown) {
      invoked.push({ selector: sel, payload });
      return { status: 200, body: "ok" };
    },
  };

  const path = createBrokerActionPath({ descriptor, broker });
  const request = {
    actor: { kind: "human", id: "u-1" },
    selector,
    payload: { input: "https://svc.example/items", init: { method: "GET" } },
  };
  const expectedArgsHash = hashActionArgs({ selector: request.selector, payload: request.payload });

  // Dry run validates without invoking broker.
  const dry = await path.dryRun(request);
  assert.equal(dry.ok, true);
  assert.equal(dry.status, "dry-run");
  assert.equal(invoked.length, 0);
  assert.equal(dry.audit.op, "net/http-get:fixture/read");
  assert.equal(dry.audit.argsSha256, expectedArgsHash);

  // Denied approval (both explicit and default fail-closed) sends nothing.
  const failClosed = await path.execute(request);
  assert.equal(failClosed.ok, false);
  assert.equal(failClosed.status, "denied");
  assert.equal(invoked.length, 0);

  const explicitDeny = await path.execute(request, {
    approve: () => ({ approved: false, approver: "u-1", reason: "DENIED_BY_OPERATOR" }),
  });
  assert.equal(explicitDeny.ok, false);
  assert.equal(explicitDeny.status, "denied");
  assert.equal(explicitDeny.reason, "DENIED_BY_OPERATOR");
  assert.equal(invoked.length, 0);

  // Method mismatch fails at dry-run before approval and sends nothing.
  let approvalRan = false;
  const mismatch = await path.execute(
    { ...request, payload: { input: "https://svc.example/items", init: { method: "POST" } } },
    {
      approve: () => {
        approvalRan = true;
        return true;
      },
    },
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.status, "rejected");
  assert.equal(mismatch.reason, "METHOD_MISMATCH");
  assert.equal(approvalRan, false);
  assert.equal(invoked.length, 0);

  // Approved action invokes broker once and records result in append-only audit.
  const approved = await path.execute(request, {
    approve: () => ({ approved: true, approver: "u-1" }),
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.status, "applied");
  assert.equal(invoked.length, 1);
  assert.equal(approved.audit.decision, "approved");
  assert.equal(approved.audit.result.httpStatus, 200);

  const audit = path.readAudit();
  assert.equal(audit.length, 5);
  assert.deepEqual(
    audit.map((entry) => entry.outcome),
    ["dry-run", "denied", "denied", "rejected", "applied"],
  );
});

class StubElement extends EventTarget {
  tagName: string;
  attrs = new Map<string, string>();
  children: Array<StubElement | string> = [];
  id = "";
  type = "";
  textContent = "";
  tabIndex = 0;
  focused = false;
  replacements = 0;
  open = false;
  isConnected = true;
  parentNode: StubElement | null = null;
  srcdoc = "";
  sandbox = "";
  ownerDocument: unknown = null;
  constructor(tagName = "div") {
    super();
    this.tagName = tagName;
  }
  getRootNode() {
    return this.ownerDocument;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  appendChild(child: StubElement | string) {
    this.children.push(child);
  }
  append(...children: StubElement[]) {
    for (const child of children) child.parentNode = this;
    this.children.push(...children);
  }
  replaceChildren(...children: Array<StubElement | string>) {
    this.children = children;
    this.replacements++;
  }
  focus() {
    this.focused = true;
  }
  remove() {}
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
}

function viewerDocumentFixture() {
  const elements = new Map(["classification", "title", "tabs", "panel", "data"].map((id) => [id, new StubElement()]));
  return {
    getElementById: (id: string) => elements.get(id),
    createElement: (tag = "div") => new StubElement(tag),
    createTextNode: (text: string) => text,
  };
}

async function buildSeriesFixture(t: TestContext, trusted: boolean) {
  const repo = await mkdtemp(join(tmpdir(), "itonami-action-audit-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const code = trusted ? "2423" : "9999";
  const source = `cloud-itonami-isco-${code}`;
  await writeFile(
    join(repo, "blueprint.edn"),
    `[{:itonami.blueprint/id "${source}" :itonami.blueprint/name "Action Audit Fixture" :itonami.blueprint/isco-08 "${code}"}]`,
  );
  await mkdir(join(repo, "docs/samples"), { recursive: true });
  await writeFile(join(repo, "docs/samples/operator-console.html"), "<html><body><h1>Sample</h1><h2>Queue</h2><p>Row</p></body></html>");
  if (trusted) {
    await mkdir(join(repo, "app"));
    await writeFile(join(repo, "app/package.json"), '{"version":"0.1.0"}');
  }
  const { app } = await init(repo, { icons: false, repo: source, libPath: LIB });
  await build(app, { ITONAMI_SOURCE_COMMIT: "abcd".repeat(10) }, { now: new Date("2026-12-09T00:00:00Z") });
  return { app, repo };
}

for (const trusted of [true, false]) {
  test(`${trusted ? "trusted app.js" : "sandboxed guest.js"} wires dry run, approval, and append-only audit through view.js`, async (t) => {
    const { app } = await buildSeriesFixture(t, trusted);
    const document = viewerDocumentFixture();
    const writes: Array<[string, string]> = [];
    let viewer: {
      dryRunSeriesOperation: (request: unknown) => any;
      dispatchSeriesOperation: (request: unknown, options?: Record<string, unknown>) => any;
      readSeriesAudit: () => any[];
    };
    let data: any;

    if (trusted) {
      ({ default: data } = await import(pathToFileURL(join(app, "dist/data.js")).href));
      const storage = {
        getItem: () => null,
        setItem: (key: string, value: string) => writes.push([key, value]),
      };
      const original = Object.getOwnPropertyDescriptors(globalThis);
      Object.defineProperty(globalThis, "document", { configurable: true, value: document });
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
      try {
        viewer = await import(pathToFileURL(join(app, "dist/app.js")).href);
      } finally {
        for (const name of ["document", "localStorage"]) {
          if (original[name]) Object.defineProperty(globalThis, name, original[name]);
          else Reflect.deleteProperty(globalThis, name);
        }
      }
    } else {
      const { default: hostData } = await import(pathToFileURL(join(app, "dist/host-data.js")).href);
      const scripts = [...hostData.guest.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
      document.getElementById("data")!.textContent = scripts[0][1];
      const scope = createContext({ document });
      Object.defineProperty(scope, "localStorage", { get() { assert.fail("guest must never read localStorage"); } });
      runInContext(scripts[1][1], scope, { filename: "guest.html" });
      viewer = runInContext("({ dryRunSeriesOperation, dispatchSeriesOperation, readSeriesAudit })", scope);
      data = runInContext("data", scope);
    }

    const panel = document.getElementById("panel")!;
    assert.equal(panel.attrs.get("aria-labelledby"), "tab-overview");
    assert.equal(viewer.readSeriesAudit().length, 1);

    const selectAbout = {
      op: "series.tab.select",
      targetObjectApiName: "SeriesAppRecord",
      actor: { kind: "agent", id: "assistant-1" },
      params: { tab: "about" },
    };
    const expectedHash = hashActionArgs(selectAbout.params);
    const panelChildrenBefore = panel.children;
    const replacementsBefore = panel.replacements;

    // 1. Dry run validates without changing DOM, active tab, or storage.
    const dry = viewer.dryRunSeriesOperation(selectAbout);
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.status, "dry-run");
    assert.equal(dry.preview.view.tab, "about");
    assert.equal(dry.argsSha256, expectedHash);
    assert.equal(panel.attrs.get("aria-labelledby"), "tab-overview");
    assert.equal(panel.children, panelChildrenBefore);
    assert.equal(panel.replacements, replacementsBefore);
    assert.deepEqual(writes, []);
    assert.equal(viewer.readSeriesAudit().length, 2);
    assert.equal(viewer.readSeriesAudit().at(-1).outcome, "dry-run");
    assert.equal(viewer.readSeriesAudit().at(-1).argsSha256, expectedHash);

    // 2. Denied approval leaves DOM, active tab, and storage unchanged, and appends denied audit entry.
    assert.throws(
      () =>
        viewer.dispatchSeriesOperation(selectAbout, {
          approve: () => ({ approved: false, approver: "human-operator", reason: "TAB_SWITCH_DENIED" }),
        }),
      (error: any) => {
        assert.equal(error.code, "TAB_SWITCH_DENIED");
        assert.equal(error.audit.outcome, "denied");
        assert.equal(error.audit.decision, "denied");
        assert.equal(error.audit.approved, false);
        assert.equal(error.audit.argsSha256, expectedHash);
        assert.equal(error.audit.result.ok, false);
        assert.equal(error.audit, viewer.readSeriesAudit().at(-1));
        return true;
      },
    );
    assert.equal(panel.attrs.get("aria-labelledby"), "tab-overview");
    assert.equal(panel.children, panelChildrenBefore);
    assert.equal(panel.replacements, replacementsBefore);
    assert.deepEqual(writes, []);
    assert.equal(viewer.readSeriesAudit().length, 3);

    // 3. Approved operation applies the tab switch and appends approved/applied audit entry.
    const applied = viewer.dispatchSeriesOperation(selectAbout, {
      approve: () => ({ approved: true, approver: "human-operator" }),
    });
    assert.equal(applied.result.view.tab, "about");
    assert.equal(panel.attrs.get("aria-labelledby"), "tab-about");
    assert.deepEqual(writes, trusted ? [[data.identity.stateSchema, "about"]] : []);
    assert.equal(applied.audit.outcome, "applied");
    assert.equal(applied.audit.decision, "approved");
    assert.equal(applied.audit.approved, true);
    assert.equal(applied.audit.argsSha256, expectedHash);
    assert.equal(applied.audit.result.ok, true);
    assert.equal(viewer.readSeriesAudit().length, 4);
    assert.deepEqual(
      Array.from(viewer.readSeriesAudit(), (entry) => entry.outcome),
      ["applied", "dry-run", "denied", "applied"],
    );
  });
}

test("built restricted host.js wires dryRunHostAction, fail-closed approval, and append-only readHostAudit without touching consent", async (t) => {
  const repo = await mkdtemp(join(tmpdir(), "itonami-host-audit-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const source = "cloud-itonami-isco-9999";
  await writeFile(
    join(repo, "blueprint.edn"),
    `[{:itonami.blueprint/id "${source}" :itonami.blueprint/name "Host Audit Fixture" :itonami.blueprint/isco-08 "9999" :itonami.blueprint/license "AGPL-3.0-or-later"}]`,
  );
  const { app } = await init(repo, { icons: false, repo: source, libPath: LIB });
  const selector = { capability: "net/http-get", service: "fixture", operation: "read" };
  const operation = {
    ...selector,
    consent: "each-operation",
    "data-categories": ["fixture"],
    endpoint: { origin: "https://svc.example", method: "GET", path: "/x" },
    disclosure: {
      recipient: "Fixture recipient",
      country: "JP",
      data: ["Fixture data"],
      "special-care": false,
      purpose: "Fixture test",
      frequency: "one-time",
      withdrawal: "Fixture settings",
    },
  };
  const pkgPath = join(app, "package.json");
  const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
  pkg.itonami.requestedCapabilities = [selector.capability];
  pkg.itonami.appOrigins = ["https://app.example"];
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  const descPath = join(app, "app-descriptor.json");
  const desc = JSON.parse(await readFile(descPath, "utf8"));
  await writeFile(descPath, JSON.stringify({ ...desc, operations: [operation] }, null, 2) + "\n");
  await writeFile(
    join(app, "disclosures.json"),
    JSON.stringify({
      schema: "awai.app.privacy-disclosure.v1",
      provider: "Fixture provider",
      country: "JP",
      privacyPolicyUrl: "https://policy.example/privacy",
    }, null, 2) + "\n",
  );
  await init(repo, { icons: false, repo: source, libPath: LIB });
  await build(app, { ITONAMI_SOURCE_COMMIT: "ef01".repeat(10) }, { now: new Date("2026-12-09T00:00:00Z") });

  // Verify the built host.js and guest script obey restricted-wasm-v1 static invariants.
  const builtHostJs = await readFile(join(app, "dist/host.js"), "utf8");
  const builtActionJs = await readFile(join(app, "dist/action.js"), "utf8");
  for (const script of [guestScript(), builtHostJs, builtActionJs]) {
    assert.doesNotMatch(script, /\b(?:fetch\s*\(|XMLHttpRequest\b|WebSocket\b|confirmOperation\b|serviceAdapters\b)/);
  }

  // Mount the built dist/host.js with stubbed DOM and spied fetch/showModal.
  const container = new StubElement("div");
  const body = new StubElement("body");
  const document = {
    body,
    defaultView: { performance },
    getElementById: (id: string) => (id === "app" ? container : null),
    createElement: (tag: string) => {
      const el = new StubElement(tag);
      el.ownerDocument = document;
      return el;
    },
    createTextNode: (text: string) => text,
  };
  container.ownerDocument = document;
  body.ownerDocument = document;

  const setGlobal = (key: string, value: unknown) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  setGlobal("document", document);
  setGlobal("HTMLElement", StubElement);
  setGlobal(
    "MutationObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const consentSpy = t.mock.method(StubElement.prototype, "showModal");
  const fetchSpy = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("host test must not perform network fetch");
  });

  const hostModule = await import(pathToFileURL(join(app, "dist/host.js")).href);
  t.after(() => hostModule.closeHost());
  assert.equal(container.children.length, 1, "restricted guest iframe mounted");

  const req = {
    actor: { kind: "human", id: "host-user" },
    selector,
    payload: { input: "https://svc.example/x", init: { method: "GET" } },
  };
  const expectedHash = hashActionArgs({ selector: req.selector, payload: req.payload });

  const dry = await hostModule.dryRunHostAction(req);
  assert.equal(dry.ok, true);
  assert.equal(dry.status, "dry-run");
  assert.equal(dry.argsSha256, expectedHash);
  assert.equal(consentSpy.mock.callCount(), 0);
  assert.equal(fetchSpy.mock.callCount(), 0);

  // Denied approval sends nothing and never opens Kotoba operation consent.
  const denied = await hostModule.executeHostAction(req, {
    approve: () => ({ approved: false, approver: "host-user", reason: "HOST_DENIED" }),
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, "denied");
  assert.equal(denied.sent, false);
  assert.equal(consentSpy.mock.callCount(), 0);
  assert.equal(fetchSpy.mock.callCount(), 0);

  // Default (omitted approval) also fails closed and sends nothing.
  const defaultDenied = await hostModule.executeHostAction(req);
  assert.equal(defaultDenied.ok, false);
  assert.equal(defaultDenied.status, "denied");
  assert.equal(defaultDenied.reason, "APPROVAL_REQUIRED");
  assert.equal(consentSpy.mock.callCount(), 0);
  assert.equal(fetchSpy.mock.callCount(), 0);

  const hostAudit = hostModule.readHostAudit();
  assert.equal(hostAudit.length, 3);
  assert.deepEqual(
    hostAudit.map((entry: any) => [entry.seq, entry.decision, entry.outcome, entry.argsSha256]),
    [
      [1, "dry-run", "dry-run", expectedHash],
      [2, "denied", "denied", expectedHash],
      [3, "denied", "denied", expectedHash],
    ],
  );
});

test("OSDK InProcessFoundryHost action path validates via VALIDATE_ONLY, gates with approval, and audits every decision", async () => {
  const model = await loadOntologyModel(
    join(import.meta.dirname, "fixtures", "osdk-host", "kumade.ontology.json"),
    { id: "itonami-kumade" },
  );
  const host = new InProcessFoundryHost({ model, keyBytes: randomBytes(32), storeId: "audit-store" });
  const foundryPath = createFoundryActionPath({ host });

  const args = {
    runId: "run-audit-1",
    seedUrl: "https://example.invalid/",
    origin: "https://example.invalid",
    status: "page-cap",
    maxDepth: 1,
    maxPages: 10,
    maxBytes: 2097152,
    bytesUsed: 512,
    pageCount: 2,
    skippedCount: 0,
    startedAt: "2026-12-09T00:00:00.000Z",
    finishedAt: "2026-12-09T00:01:00.000Z",
  };
  const expectedHash = hashActionArgs(args);

  // 1. Dry run uses VALIDATE_ONLY and leaves commitSeq & rows completely unchanged.
  const dry = await foundryPath.dryRun({ actor: { kind: "agent", id: "osdk-bot" }, op: "record-crawl-run", args });
  assert.equal(dry.ok, true);
  assert.equal(dry.status, "dry-run");
  assert.equal(dry.argsSha256, expectedHash);
  assert.equal(host.getCommitState().commitSeq, 0);
  assert.equal(host.readRow("CrawlRun", "run-audit-1"), undefined);

  // 2. Denied approval leaves commitSeq & rows completely unchanged.
  const denied = await foundryPath.execute(
    { actor: { kind: "agent", id: "osdk-bot" }, op: "record-crawl-run", args },
    { approve: () => ({ approved: false, approver: "reviewer-2", reason: "WAIT_FOR_CONFIRM" }) },
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.status, "denied");
  assert.equal(denied.sent, false);
  assert.equal(host.getCommitState().commitSeq, 0);
  assert.equal(host.readRow("CrawlRun", "run-audit-1"), undefined);

  // 3. Invalid parameter rejects at dry-run before approval and changes nothing.
  let approvalCalled = false;
  const invalid = await foundryPath.execute(
    { actor: { kind: "agent" }, op: "record-crawl-run", args: { ...args, status: "not-a-valid-oneof" } },
    {
      approve: () => {
        approvalCalled = true;
        return true;
      },
    },
  );
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, "rejected");
  assert.equal(invalid.reason, "INVALID_PARAMETERS");
  assert.equal(approvalCalled, false);
  assert.equal(host.getCommitState().commitSeq, 0);

  // 4. Approved action commits once and appends applied audit entry.
  const applied = await foundryPath.execute(
    { actor: { kind: "agent", id: "osdk-bot" }, op: "record-crawl-run", args },
    { approve: () => ({ approved: true, approver: "reviewer-2" }) },
  );
  assert.equal(applied.ok, true);
  assert.equal(applied.status, "applied");
  assert.equal(host.getCommitState().commitSeq, 1);
  assert.equal(host.readRow("CrawlRun", "run-audit-1")?.status, "page-cap");
  assert.equal(applied.audit.decision, "approved");
  assert.equal(applied.audit.argsSha256, expectedHash);
  assert.equal(applied.audit.result.addedObjectCount, 1);
  assert.equal(host.getNetworkAttemptCount(), 0);

  const audit = foundryPath.readAudit();
  assert.equal(audit.length, 4);
  assert.deepEqual(
    audit.map((entry) => entry.outcome),
    ["dry-run", "denied", "rejected", "applied"],
  );
});
