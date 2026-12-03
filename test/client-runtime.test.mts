import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { build, LIB, validateClientRuntime } from "@itonami/series-app/build";
import { init } from "../scripts/init.mjs";
import {
  clientRuntimeConnectSrc, createClientConsentHost, createClientOperationBroker, mountRestrictedClientApp, verifyClientArtifact,
} from "../vendor/restricted-wasm-v1/kotoba-client-runtime.js";

const source = "cloud-itonami-isco-9999";
const ENV = { ...process.env, ITONAMI_SOURCE_COMMIT: "0123456789abcdef0123456789abcdef01234567" };
const appOrigins = ["https://app.example"];
const selector = { capability: "net/http-get", service: "fixture", operation: "read" };
const requestedCapabilities = [selector.capability];
const operation = {
  ...selector, consent: "each-operation", "data-categories": ["fixture"],
  endpoint: { origin: "https://svc.example", method: "GET", path: "/x" },
  disclosure: {
    recipient: "Fixture recipient", country: "JP", data: ["Fixture data"], "special-care": false,
    purpose: "Fixture test", frequency: "one-time", withdrawal: "Fixture settings",
  },
};
const disclosures = {
  schema: "awai.app.privacy-disclosure.v1", provider: "Fixture provider", country: "US",
  privacyPolicyUrl: "https://policy.example/privacy", foreignInfoUrl: "https://policy.example/foreign",
};
const request = { input: "https://svc.example/x", init: { method: "GET" } };
const json = async (file: string) => JSON.parse(await readFile(file, "utf8"));
const writeJson = (file: string, value: unknown) => writeFile(file, JSON.stringify(value, null, 2) + "\n");
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function fixture(t: TestContext) {
  const repo = await mkdtemp(join(tmpdir(), "itonami-runtime-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const blueprint = join(repo, "blueprint.edn");
  await writeFile(blueprint, `[{:itonami.blueprint/id "${source}" :itonami.blueprint/name "Fixture App"
    :itonami.blueprint/isco-08 "9999" :itonami.blueprint/license "AGPL-3.0-or-later"}]\n`);
  const stamp = () => init(repo, { icons: false, repo: source, libPath: LIB });
  const { app } = await stamp();
  const descriptorFile = join(app, "app-descriptor.json");
  const descriptor = await json(descriptorFile);
  const disclosureFile = join(app, "disclosures.json");
  const cli = () => spawnSync(process.execPath, [join(LIB, "bin/itonami-app.mjs"), "build", app], { env: ENV, encoding: "utf8" });
  async function declareOperation() {
    const packageFile = join(app, "package.json");
    const pkg = await json(packageFile);
    Object.assign(pkg.itonami, { requestedCapabilities, appOrigins });
    await writeJson(packageFile, pkg);
    await writeJson(descriptorFile, { ...descriptor, operations: [operation] });
  }
  return { app, repo, blueprint, descriptor, descriptorFile, disclosureFile, cli, stamp, declareOperation };
}

class Element {
  tagName: string;
  open = false;
  isConnected = true;
  parentNode: Element | null = null;
  srcdoc = "";
  sandbox = "";
  textContent = "";
  children: Element[] = [];
  listeners = new Map<string, (event: object) => void>();
  constructor(tagName: string) { this.tagName = tagName; }
  append(...children: Element[]) {
    for (const child of children) child.parentNode = this;
    this.children.push(...children);
  }
  replaceChildren(...children: Element[]) { this.children = children; }
  setAttribute() {}
  focus() {}
  remove() {}
  addEventListener(type: string, fn: (event: object) => void) { this.listeners.set(type, fn); }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function trustedDocument(t: TestContext) {
  const elements: Element[] = [];
  const document = {
    body: new Element("body"),
    defaultView: { performance },
    createElement(name: string) {
      const element = new Element(name);
      elements.push(element);
      return element;
    },
  };
  const setGlobal = (key: string, value: unknown) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  setGlobal("document", document);
  const consent = t.mock.method(Element.prototype, "showModal");
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("fixture attempted a network request"); });
  return { document, elements, consent, fetch, setGlobal };
}

function brokerFixture(t: TestContext, descriptor: object) {
  const dom = trustedDocument(t);
  const consentHost = createClientConsentHost({ locale: "en" });
  const options = {
    runtime: { ...descriptor, operations: [operation] }, requestedCapabilities, consentHost,
    approvedOperations: [operation], hostSupportedOperations: [[selector.capability, selector.service, selector.operation]],
  };
  return { ...dom, options, consentHost };
}

test("1. normal build and canonical broker reject invalid descriptors and caller authority", async (t) => {
  const app = await fixture(t);
  const { options, fetch, consent } = brokerFixture(t, app.descriptor);
  const invalid = { ...options.runtime, operations: [{ ...operation, consent: "always" }] };
  await writeJson(app.descriptorFile, invalid);
  const built = app.cli();
  assert.notEqual(built.status, 0);
  assert.match(built.stderr, /invalid client runtime descriptor.*invalid-operation/);
  assert.throws(() => createClientOperationBroker({ ...options, runtime: invalid }), /invalid client runtime descriptor/);
  for (const key of ["confirmOperation", "serviceAdapters"]) {
    assert.throws(() => createClientOperationBroker({ ...options, [key]: undefined }), /caller-supplied confirmation and HTTP adapters are not authority/);
  }
  assert.throws(() => createClientOperationBroker({ ...options, consentHost: {} }), /canonical trusted consent host/);
  await writeJson(app.descriptorFile, { ...app.descriptor, provider: "Fixture provider" });
  assert.match(app.cli().stderr, /invalid-keys/);
  await writeJson(app.descriptorFile, { ...app.descriptor, entry: "another.html" });
  assert.match(app.cli().stderr, /app-descriptor.json entry does not match/);
  assert.equal(consent.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("2. undeclared operation never requests consent or sends a request", async (t) => {
  const { descriptor } = await fixture(t);
  const { options, fetch, consent } = brokerFixture(t, descriptor);
  const broker = createClientOperationBroker(options);
  await assert.rejects(broker.invoke({ ...selector, operation: "undeclared" }, request), /client operation is not eligible and supported/);
  assert.equal(consent.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("3. method, path, query and credentials mismatches stop before consent and fetch", { timeout: 15000 }, async (t) => {
  const { descriptor } = await fixture(t);
  const { options, fetch, consent } = brokerFixture(t, descriptor);
  const broker = createClientOperationBroker(options);
  for (const [kind, payload] of [
    ["method", { ...request, init: { method: "POST" } }],
    ["path", { input: "https://svc.example/other" }],
    ["query", { input: "https://svc.example/x?extra=1" }],
    ["credentials", { input: "https://fixture@svc.example/x" }],
  ] as const) {
    await assert.rejects(broker.invoke(selector, payload), /request does not match declared service method\/path\/query/, kind);
  }
  assert.equal(consent.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("4. denial and cancellation send nothing and preserve state", { timeout: 15000 }, async (t) => {
  const { descriptor } = await fixture(t);
  const { options, elements, fetch, consent, setGlobal } = brokerFixture(t, descriptor);
  const state = new Map([["selected-tab", "overview"]]);
  setGlobal("localStorage", {
    getItem: (key: string) => state.get(key),
    setItem: (key: string, value: string) => state.set(key, value),
    removeItem: (key: string) => state.delete(key),
    clear: () => state.clear(),
  });
  const broker = createClientOperationBroker(options);
  const dialog = elements.find(({ tagName }) => tagName === "dialog")!;
  const untilConsent = async () => {
    for (let i = 0; i < 10 && !dialog.open; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(dialog.open, true);
  };
  const denied = assert.rejects(broker.invoke(selector, request), /client operation was not approved/);
  await untilConsent();
  dialog.listeners.get("cancel")!({ preventDefault() {} });
  await denied;
  const controller = new AbortController();
  const cancelled = assert.rejects(broker.invoke(selector, request, { signal: controller.signal }), /client operation cancelled/);
  await untilConsent();
  controller.abort();
  await cancelled;
  assert.equal(dialog.open, false);
  await assert.rejects(broker.invoke(selector, request, { signal: controller.signal }), /client operation cancelled/);
  assert.equal(consent.mock.callCount(), 2);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual([...state], [["selected-tab", "overview"]]);
});

test("5. source-backed CSP, disclosures, placeholders and canonical guest isolation", { timeout: 15000 }, async (t) => {
  const app = await fixture(t);
  await app.declareOperation();
  assert.match(app.cli().stderr, /disclosures.json is required/);
  for (const invalid of [{ ...disclosures, foreignInfoUrl: undefined }, { ...disclosures, provider: "TODO" }, null]) {
    await writeJson(app.disclosureFile, invalid);
    assert.match(app.cli().stderr, /invalid disclosures.json/);
  }
  await writeJson(app.disclosureFile, disclosures);
  await app.stamp();
  const result = app.cli();
  assert.equal(result.status, 0, result.stderr);
  const dist = join(app.app, "dist");
  const releasePath = join(dist, "release.json");
  const release = await json(releasePath);
  const previous = await readFile(releasePath);
  const shipped = await json(join(dist, "descriptor.json"));
  assert.deepEqual(shipped, await json(app.descriptorFile));
  assert.equal(release.sources["app/app-descriptor.json"], hash(await readFile(app.descriptorFile)));
  assert.equal(release.sources["app/disclosures.json"], hash(await readFile(app.disclosureFile)));
  assert.deepEqual(await json(join(dist, "disclosures.json")), disclosures);
  assert.equal(release.files["disclosures.json"], hash(await readFile(join(dist, "disclosures.json"))));
  const connect = clientRuntimeConnectSrc(shipped, requestedCapabilities, [], appOrigins);
  assert.equal(await validateClientRuntime(shipped, requestedCapabilities, [], appOrigins), connect);
  const html = await readFile(join(dist, "index.html"), "utf8");
  assert.equal(html.match(/connect-src [^;]+/)?.[0], connect);
  assert.doesNotMatch(html, /\{\{[A-Z0-9_]+\}\}|@[A-Z0-9_]+@/);
  for (const extra of ["https://undeclared.example", "*"]) {
    await assert.rejects(validateClientRuntime(shipped, requestedCapabilities, [extra], appOrigins), /must be declared/);
  }
  await assert.rejects(validateClientRuntime(shipped, requestedCapabilities, [], [operation.endpoint.origin]), /service-origin-is-app-origin/);
  await assert.rejects(validateClientRuntime({
    ...shipped, operations: [{ ...operation, "redirect-origins": ["https://*.svc.example"] }],
  }, requestedCapabilities, [], appOrigins), /wildcard connect-src entries are forbidden/);
  const { default: host } = await import(pathToFileURL(join(dist, "host-data.js")).href);
  assert.deepEqual(host.app, { name: "Fixture App", provider: disclosures.provider, "privacy-policy": disclosures.privacyPolicyUrl });
  const dom = trustedDocument(t);
  const consentHost = createClientConsentHost();
  const broker = createClientOperationBroker({ runtime: host.descriptor, requestedCapabilities: host.requestedCapabilities, consentHost, app: host.app });
  await assert.rejects(broker.invoke(selector, request), /not eligible and supported/);
  assert.equal(dom.consent.mock.callCount(), 0);
  assert.equal(dom.fetch.mock.callCount(), 0);
  const fixtureBroker = createClientOperationBroker({
    runtime: host.descriptor, requestedCapabilities: host.requestedCapabilities, consentHost, app: host.app,
    approvedOperations: [operation], hostSupportedOperations: [[selector.capability, selector.service, selector.operation]],
  });
  const denied = assert.rejects(fixtureBroker.invoke(selector, request), /was not approved/);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const dialog = dom.elements.find(({ tagName }) => tagName === "dialog")!;
  assert.equal(dialog.open, true);
  assert.ok(dom.elements.some(({ textContent }) => textContent.includes(host.app.name)));
  dialog.listeners.get("cancel")!({ preventDefault() {} });
  await denied;
  assert.equal(dom.fetch.mock.callCount(), 0);
  const artifact = await verifyClientArtifact(new TextEncoder().encode(host.guest), host.artifact);
  class Container extends Element {
    ownerDocument = dom.document;
    getRootNode() { return dom.document; }
  }
  dom.setGlobal("HTMLElement", Container);
  dom.setGlobal("MutationObserver", class {
    observe() {}
    disconnect() {}
  });
  const container = new Container("main");
  const mounted = await mountRestrictedClientApp({ artifact, container, broker });
  mounted.close();
  const [frame] = container.children;
  assert.equal(frame.sandbox, "allow-scripts");
  assert.match(frame.srcdoc, /connect-src 'none'/);
  for (const script of [host.guest, await readFile(join(dist, "host.js"), "utf8")]) {
    assert.doesNotMatch(script, /\b(?:fetch\s*\(|XMLHttpRequest\b|WebSocket\b|confirmOperation\b|serviceAdapters\b)/);
  }
  await writeJson(app.disclosureFile, { ...disclosures, privacyPolicyUrl: "https://policy.example/@POLICY@" });
  assert.match(app.cli().stderr, /unfilled placeholder @POLICY@/);
  await writeJson(app.disclosureFile, disclosures);
  const blueprint = await readFile(app.blueprint, "utf8");
  await writeFile(app.blueprint, blueprint.replace(":itonami.blueprint/license", ':fixture/label "{{TITLE}}" :itonami.blueprint/license'));
  assert.match(app.cli().stderr, /guest.html has an unfilled placeholder \{\{TITLE\}\}/);
  await writeFile(app.blueprint, blueprint);
  const lib = join(app.repo, "lib");
  for (const dir of ["scripts", "src", "vendor"]) await cp(join(LIB, dir), join(lib, dir), { recursive: true });
  const template = join(lib, "src/host.html");
  await writeFile(template, (await readFile(template, "utf8")).replace("{{CSP}}", ""));
  await assert.rejects(build(app.app, ENV, { lib }), /host.html is missing required placeholders: CSP/);
  assert.deepEqual(await readFile(releasePath), previous);
});

test("6. legacy operations: [] and source-locked runtime integrity", async (t) => {
  const app = await fixture(t);
  await rm(app.descriptorFile);
  const built = app.cli();
  assert.equal(built.status, 0, built.stderr);
  assert.deepEqual(await json(join(app.app, "dist/descriptor.json")), app.descriptor);
  assert.equal(await validateClientRuntime(app.descriptor), "connect-src 'none'");
  const pin = "76bc0d8358ebcc62c3bf530c5958e9b9040184dd3b9c358b5cf38a0f4b17182c";
  const runtime = "kotoba-client-runtime.js";
  assert.equal(hash(await readFile(join(app.app, "dist/vendor", runtime))), pin);
  const lib = join(app.repo, "lib");
  await cp(join(LIB, "vendor"), join(lib, "vendor"), { recursive: true });
  await writeFile(join(lib, "vendor/restricted-wasm-v1", runtime), "// drift\n");
  await assert.rejects(build(app.app, ENV, { lib }), /canonical runtime pin drift/);
  await assert.rejects(validateClientRuntime(app.descriptor, [], [], appOrigins, lib), /canonical runtime pin drift/);
});
