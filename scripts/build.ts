// Static build: dist/ is the whole app (HTML, CSS, JS) for the Tauri v3 shell
// and for a plain static host. No bundler and no dependency. Everything the
// app shows is read here from the repository's own files (blueprint.edn,
// physics.edn, docs/samples/operator-console.html) and pinned by digest in
// release.json; the app carries no second, hand-written copy.
//
// Two directories take part. LIB is this package (@itonami/series-app: the
// view in src/, the runtimes in vendor/, the allow-list in scripts/), the
// same commit in every repository that pins it. The app directory is the
// repository's own app/ (package.json, src-tauri/tauri.conf.json); dist/ is
// written there and blueprint.edn is read from its parent.
import { mkdir, lstat, readFile, writeFile, rm } from "node:fs/promises";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readAll } from "./edn.ts";
import { readBlueprint, deriveIdentity } from "./identity.ts";
import { checkLicense } from "./license.ts";
import { extractConsole } from "./console.ts";

export const TAURI = "3.0.0-alpha.6";
const TAURI_CONNECT = "connect-src ipc: http://ipc.localhost";
const policy = (script, style) => `default-src 'none'; script-src ${script}; style-src ${style}; img-src 'self' data:; ${TAURI_CONNECT}; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
/** The existing trusted-page-v1 Tauri shell policy. */
export const CSP = policy("'self'", "'self'");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** The root of this package (src/, vendor/, scripts/). */
const packageRoot = new URL("../", import.meta.url);
export const LIB = fileURLToPath(existsSync(new URL("package.json", packageRoot)) ? packageRoot : new URL("../", packageRoot));
const RESTRICTED_RUNTIME = "vendor/restricted-wasm-v1/kotoba-client-runtime.js";

/**
 * Client runtime profiles (kotoba.app.client-runtime.v1, KOTOBA-159, owner
 * decision 2026-11-22). package.json `itonami.runtime` names one; a
 * package.json without it predates the field and is read as trusted-page-v1.
 * New repositories get restricted-wasm-v1 from `itonami-app init`.
 * trusted-page-v1 builds only for an existing series app listed in
 * scripts/trusted-page-v1-existing.txt, and only through TRUSTED_PAGE_V1_LAST_DAY.
 */
export const PROFILES = ["trusted-page-v1", "restricted-wasm-v1"];
export const TRUSTED_PAGE_V1_LAST_DAY = "2027-03-31";
export const TRUSTED_PAGE_V1_LIST = "scripts/trusted-page-v1-existing.txt";

export function profileOf(meta) {
  const profile = meta?.itonami?.runtime ?? "trusted-page-v1";
  if (!PROFILES.includes(profile)) throw new Error(`package.json itonami.runtime is ${JSON.stringify(profile)}; use one of ${PROFILES.join(", ")}`);
  return profile;
}

/**
 * host-local storage (kotoba.host-local.v1, runtime PR 1 / KOTOBA-968) stays
 * unused by this lib until the Tauri Android host evidence (KOTOBA-972) is
 * recorded. Until then the build refuses a descriptor that declares
 * `host-local`, or an operation whose body reads or writes host-local storage.
 * Turning this on is a lib change with its own evidence, not an app setting.
 */
export const HOST_LOCAL_ALLOWED = false;

export function checkHostLocal(descriptor) {
  if (HOST_LOCAL_ALLOWED) return;
  if (descriptor && Object.hasOwn(descriptor, "host-local")) throw new Error("the descriptor declares host-local storage, which this lib does not use until KOTOBA-972 (Tauri Android host evidence) is recorded");
  for (const op of descriptor?.operations ?? []) {
    if (op?.["request-body"] === "host-local" || op?.["response-body"] === "host-local") throw new Error("an operation body uses host-local storage, which this lib does not use until KOTOBA-972 is recorded");
  }
}

/** Validate a JSON descriptor and derive the exact browser connect-src directive. */
export async function validateClientRuntime(descriptor, requestedCapabilities = [], additionalSources = [], appOrigins, lib = LIB) {
  const runtime = structuredClone(descriptor);
  const pins = JSON.parse(await readFile(resolve(lib, "vendor/PINS.json"), "utf8"));
  const bytes = await readFile(resolve(lib, RESTRICTED_RUNTIME));
  if (sha(bytes) !== pins["restricted-wasm-v1"]?.files?.[RESTRICTED_RUNTIME.slice("vendor/".length)]) {
    throw new Error(`canonical runtime pin drift: ${RESTRICTED_RUNTIME}`);
  }
  // Import the exact bytes that passed the digest check.
  const { clientRuntimeProblems, clientRuntimeConnectSrc } = await import(`data:text/javascript;base64,${bytes.toString("base64")}`);
  const problems = clientRuntimeProblems(runtime, requestedCapabilities, appOrigins);
  if (problems.length) throw new TypeError(`invalid client runtime descriptor: ${JSON.stringify(problems)}`);
  checkHostLocal(runtime);
  const connect = clientRuntimeConnectSrc(runtime, requestedCapabilities, additionalSources, appOrigins);
  if (connect.includes("*")) throw new Error("wildcard connect-src entries are forbidden");
  return connect;
}

export function seriesDescriptor(identity, profile) {
  return {
    schema: "kotoba.app.client-runtime.v1", target: "browser", profile, entry: "index.html",
    "local-state": { adapter: profile === "restricted-wasm-v1" ? "memory" : "localstorage", schema: identity.stateSchema, version: 1 },
    workers: [], operations: [],
  };
}

async function runtimeJson(app, name, sources) {
  const file = join(app, name);
  const entry = await lstat(file).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (entry === null) return undefined;
  if (!entry.isFile()) throw new Error(`${name} must be a regular source file`);
  const bytes = await readFile(file);
  if (sources) sources[`app/${name}`] = sha(bytes);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`invalid ${name}`, { cause: error });
  }
}

function httpsUrl(value) {
  if (typeof value !== "string" || value.length > 512 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && url.href === value;
}

function disclosureApp(disclosures, title, required) {
  if (disclosures === undefined) {
    if (required) throw new Error("disclosures.json is required when operations are declared");
    return null;
  }
  const keys = ["schema", "provider", "country", "privacyPolicyUrl", "foreignInfoUrl"];
  const words = (value, max) => typeof value === "string" && value.length <= max && value.trim() === value
    && value.length > 0 && !/\b(?:TODO|TBD|PENDING)\b|[\p{Cc}\p{Cf}\u2028\u2029]/iu.test(value);
  if (!disclosures || typeof disclosures !== "object" || Array.isArray(disclosures)
      || Object.keys(disclosures).some((key) => !keys.includes(key))
      || disclosures.schema !== "awai.app.privacy-disclosure.v1"
      || !words(disclosures.provider, 120) || !words(title, 80)
      || !/^[A-Z]{2}$/.test(disclosures.country) || typeof disclosures.country !== "string"
      || (disclosures.provider.toLowerCase() === "awai network llc" && disclosures.country !== "US")
      || !httpsUrl(disclosures.privacyPolicyUrl)
      || ((disclosures.country !== "JP" || Object.hasOwn(disclosures, "foreignInfoUrl")) && !httpsUrl(disclosures.foreignInfoUrl))
      || /\b(?:TODO|TBD|PENDING)\b/i.test(JSON.stringify(disclosures))) {
    throw new Error("invalid disclosures.json");
  }
  return { name: title, provider: disclosures.provider, "privacy-policy": disclosures.privacyPolicyUrl };
}

/** Resolve the series build inputs before emitting artifacts or stamping CSP. */
export async function readRuntimeConfig(app, identity, profile, settings, sources, lib = LIB) {
  const fallback = seriesDescriptor(identity, profile);
  const input = await runtimeJson(app, "app-descriptor.json", sources);
  const descriptor = input === undefined ? fallback : input;
  const { requestedCapabilities = [], appOrigins = [] } = settings;
  if (!Array.isArray(requestedCapabilities) || !requestedCapabilities.every((value) => typeof value === "string")
      || !Array.isArray(appOrigins) || !appOrigins.every((value) => typeof value === "string"
        && URL.canParse(value) && new URL(value).origin === value)) {
    throw new Error("invalid package.json itonami.requestedCapabilities or itonami.appOrigins");
  }
  const connect = await validateClientRuntime(descriptor, requestedCapabilities, [], ["tauri://localhost", "https://tauri.localhost", "http://tauri.localhost", ...appOrigins], lib);
  for (const key of ["profile", "entry", "local-state", "workers"]) {
    if (!isDeepStrictEqual(descriptor[key] ?? (key === "workers" ? [] : undefined), fallback[key])) {
      throw new Error(`app-descriptor.json ${key} does not match the series app`);
    }
  }
  const hasOperations = descriptor.operations.length > 0;
  if (hasOperations && (profile !== "restricted-wasm-v1" || appOrigins.length === 0)) {
    throw new Error("operation declarations require restricted-wasm-v1 and package.json itonami.appOrigins");
  }
  const disclosures = await runtimeJson(app, "disclosures.json", sources);
  const appMetadata = disclosureApp(disclosures, identity.title, hasOperations);
  return { descriptor, disclosures, appMetadata, requestedCapabilities, connect };
}

// Keep the existing native IPC sources in the shell configuration. The HTML
// document uses the canonical browser directive without native exceptions.
export function tauriCspFor(profile, lib, connect) {
  const csp = cspFor(profile, lib);
  if (connect === "connect-src 'none'") return csp;
  return csp.replace(TAURI_CONNECT, connect + TAURI_CONNECT.slice("connect-src".length));
}

/** The itonami.source of every existing series app (the 2026-11-22 list). */
export function existingApps(lib = LIB) {
  return readFileSync(resolve(lib, TRUSTED_PAGE_V1_LIST), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

/** True when `source` is an existing series app: this list is the one test of "existing". */
export function isExisting(source, lib = LIB) {
  return existingApps(lib).includes(source);
}

/** Throws unless `source` may build with `profile` on the UTC day of `now`. */
export function checkProfile(profile, source, now = new Date(), lib = LIB) {
  if (profile !== "trusted-page-v1") return;
  const day = now.toISOString().slice(0, 10);
  if (day > TRUSTED_PAGE_V1_LAST_DAY) {
    throw new Error(`trusted-page-v1 was accepted through ${TRUSTED_PAGE_V1_LAST_DAY} (UTC); set package.json itonami.runtime to "restricted-wasm-v1"`);
  }
  if (!isExisting(source, lib)) {
    throw new Error(`${source} is not an existing series app in ${TRUSTED_PAGE_V1_LIST}, so it cannot use trusted-page-v1; set package.json itonami.runtime to "restricted-wasm-v1"`);
  }
}

const ACTION_IMPORT = /^import \{[^}]*\} from "\.\/action\.js";\n/m;
const VIEW_IMPORT = /^import \{[^}]*\} from "\.\/view\.js";\n/m;

/**
 * The guest's one inline script: action.js, view.js (without its action.js
 * import) and form.js without their `export` keywords, then guest.js without
 * its view.js import. All are lib files, so the text (and its CSP hash) is
 * the same for every app of one lib commit.
 */
export function guestScript(lib = LIB) {
  const action = readFileSync(resolve(lib, "src/action.js"), "utf8");
  const view = readFileSync(resolve(lib, "src/view.js"), "utf8");
  const form = readFileSync(resolve(lib, "src/form.js"), "utf8");
  const guest = readFileSync(resolve(lib, "src/guest.js"), "utf8");
  if (/^\s*import\b/m.test(action)) throw new Error("src/action.js must not import: it is inlined into the restricted guest");
  if (!ACTION_IMPORT.test(view)) throw new Error("src/view.js must import from ./action.js on one line");
  const viewInlined = view.replace(ACTION_IMPORT, "");
  if (/^\s*import\b/m.test(viewInlined)) throw new Error("src/view.js must only import from ./action.js: it is inlined into the restricted guest");
  if (/^\s*import\b/m.test(form)) throw new Error("src/form.js must not import: it is inlined into the restricted guest");
  if (!VIEW_IMPORT.test(guest)) throw new Error("src/guest.js must import from ./view.js on one line");
  const script = action.replace(/^export /gm, "") + "\n" + viewInlined.replace(/^export /gm, "") + "\n" + form.replace(/^export /gm, "") + "\n" + guest.replace(VIEW_IMPORT, "");
  if (/^\s*(import|export)\b/m.test(script)) throw new Error("the restricted guest script still has an import or export");
  if (/<\/script/i.test(script)) throw new Error("the restricted guest script contains </script");
  checkNoSubmit(script, "the restricted guest script");
  return script;
}

/**
 * The restricted sandbox has no allow-forms: a submit event never fires.
 * Throws when guest code relies on one (a submit listener, onsubmit,
 * requestSubmit or form.submit()) or markup has a type=submit control. Use
 * bindForm (src/form.js) and <button type="button" data-submit> instead.
 */
export function checkNoSubmit(text, what) {
  const rules = [
    [/addEventListener\(\s*["'`]submit["'`]/, "a submit listener"],
    [/\bonsubmit\s*=/, "an onsubmit handler"],
    [/\.requestSubmit\s*\(/, "requestSubmit()"],
    [/\.submit\s*\(\s*\)/, "form.submit()"],
    [/<(button|input)\b[^>]*\btype\s*=\s*["']?submit\b/i, "a type=submit control"],
  ];
  for (const [re, name] of rules) {
    if (re.test(text)) throw new Error(`${what} relies on ${name}, which never fires in the restricted-wasm-v1 sandbox; use bindForm and <button type="button" data-submit>`);
  }
}

export function guestStyle(lib = LIB) {
  const style = readFileSync(resolve(lib, "src/style.css"), "utf8");
  if (/<\/style/i.test(style)) throw new Error("src/style.css contains </style");
  return style;
}

/** The inline script mountRestrictedClientApp puts before the guest (R6). */
export function guestPreamble(lib = LIB) {
  const m = /^const GUEST_PREAMBLE = '<script>([^'\\]*)<\/script>';$/m.exec(readFileSync(resolve(lib, RESTRICTED_RUNTIME), "utf8"));
  if (!m) throw new Error(`${RESTRICTED_RUNTIME} has no GUEST_PREAMBLE this build can hash`);
  return m[1];
}

const cspHash = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/**
 * The page policy for a profile. restricted-wasm-v1: the sandboxed srcdoc
 * guest inherits this policy, so it admits exactly the runtime's preamble and
 * the guest's own inline script and style by hash, and nothing else inline.
 */
export function cspFor(profile, lib = LIB) {
  if (profile === "trusted-page-v1") return CSP;
  if (profile !== "restricted-wasm-v1") throw new Error(`unknown profile ${JSON.stringify(profile)}`);
  return restrictedGuestCsp(guestScript(lib), guestStyle(lib), lib);
}

/** Same restricted host policy for a self-contained, classic-script guest. */
export function restrictedGuestCsp(script, style, lib = LIB) {
  return policy(`'self' ${cspHash(guestPreamble(lib))} ${cspHash(script)}`, `'self' ${cspHash(style)}`);
}

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Fill {{NAME}} placeholders in one pass; a placeholder without a value stops the build. */
function fill(template, what, values) {
  const remaining = new Set(Object.keys(values));
  const result = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error(`${what} has an unfilled placeholder {{${key}}}`);
    remaining.delete(key);
    return values[key];
  });
  if (remaining.size) throw new Error(`${what} is missing required placeholders: ${[...remaining].join(", ")}`);
  checkPlaceholders(result, what);
  return result;
}

function checkPlaceholders(text, what) {
  const token = text.match(/\{\{\s*[A-Z][A-Z0-9_]*\s*\}\}|@[A-Z0-9_]+@/);
  if (token) throw new Error(`${what} has an unfilled placeholder ${token[0]}`);
}

function manifestJson(value, name) {
  const json = JSON.stringify(value, null, 2) + "\n";
  checkPlaceholders(json, name);
  return json;
}

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The commit the build is made from, for release.json: `source_commit` is the
 * 40-hex `git rev-parse HEAD` of the repository root, and `dirty` is true when
 * `git status --porcelain` lists a tracked change or an untracked file that is
 * not ignored. The repository root must be the top of its own git checkout; a
 * tarball unpacked inside some other checkout does not take that one's commit.
 * Without git, ITONAMI_SOURCE_COMMIT (40 hex) and ITONAMI_SOURCE_DIRTY
 * ("true" or "false") give the values when they are set; otherwise both are
 * null. Nothing is guessed: a malformed variable stops the build.
 */
export function sourceState(repo, env = process.env) {
  const git = (args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let top = null;
  try {
    top = git(["rev-parse", "--show-toplevel"]).trim();
  } catch {
    // Not a git checkout, or no git on this machine.
  }
  if (top !== null && realpathSync(top) === realpathSync(repo)) {
    const commit = git(["rev-parse", "HEAD"]).trim();
    if (!COMMIT.test(commit)) throw new Error(`git rev-parse HEAD gave ${JSON.stringify(commit)}, not a 40-hex commit`);
    return { source_commit: commit, dirty: git(["status", "--porcelain"]).trim() !== "" };
  }
  let source_commit = null;
  let dirty = null;
  if (env.ITONAMI_SOURCE_COMMIT !== undefined) {
    if (!COMMIT.test(env.ITONAMI_SOURCE_COMMIT)) throw new Error("ITONAMI_SOURCE_COMMIT is not a 40-hex commit");
    source_commit = env.ITONAMI_SOURCE_COMMIT;
  }
  if (env.ITONAMI_SOURCE_DIRTY !== undefined) {
    if (env.ITONAMI_SOURCE_DIRTY !== "true" && env.ITONAMI_SOURCE_DIRTY !== "false") throw new Error('ITONAMI_SOURCE_DIRTY is not "true" or "false"');
    dirty = env.ITONAMI_SOURCE_DIRTY === "true";
  }
  return { source_commit, dirty };
}

export async function build(appRoot = process.cwd(), env = process.env, { now = new Date(), lib = LIB } = {}) {
  const repo = resolve(appRoot, "..");
  // Read before dist/ is written, so the build's own output never counts.
  const state = sourceState(repo, env);
  const out = resolve(appRoot, "dist");
  const meta = JSON.parse(await readFile(resolve(appRoot, "package.json"), "utf8"));

  const pins = JSON.parse(await readFile(resolve(lib, "vendor/PINS.json"), "utf8"));
  for (const set of [pins.files, pins["restricted-wasm-v1"]?.files ?? {}]) {
    for (const [name, digest] of Object.entries(set)) {
      if (sha(await readFile(resolve(lib, "vendor", name))) !== digest) throw new Error(`canonical runtime pin drift: ${name}`);
    }
  }

  const sources = {};
  const source = async (path) => {
    const file = resolve(repo, path);
    if (!existsSync(file)) return null;
    const bytes = await readFile(file);
    sources[path] = sha(bytes);
    return bytes.toString("utf8");
  };

  const blueprintText = await source("blueprint.edn");
  if (blueprintText === null) throw new Error("blueprint.edn not found next to app/");
  const blueprint = readBlueprint(blueprintText);
  if (typeof meta.itonami?.source !== "string" || !meta.itonami.source) {
    throw new Error("package.json has no itonami.source; re-run itonami-app init");
  }
  const identity = deriveIdentity(meta.itonami.source, blueprint);
  const profile = profileOf(meta);
  checkProfile(profile, identity.source, now, lib);
  checkLicense(blueprint, { existing: isExisting(identity.source, lib) });
  const { descriptor, disclosures, appMetadata, requestedCapabilities, connect } =
    await readRuntimeConfig(appRoot, identity, profile, meta.itonami, sources, lib);

  // The stamped files must agree with the blueprint they were stamped from.
  const conf = JSON.parse(await readFile(resolve(appRoot, "src-tauri/tauri.conf.json"), "utf8"));
  const expect = (what, got, want) => { if (got !== want) throw new Error(`${what} is ${JSON.stringify(got)}, blueprint.edn gives ${JSON.stringify(want)}; re-run itonami-app init`); };
  expect("package.json itonami.id", meta.itonami?.id, identity.id);
  expect("package.json itonami.source", meta.itonami?.source, identity.source);
  expect("tauri.conf.json identifier", conf.identifier, identity.id);
  expect("tauri.conf.json productName", conf.productName, identity.productName);
  expect("tauri.conf.json window title", conf.app?.windows?.[0]?.title, identity.title);
  expect("tauri.conf.json version", conf.version, meta.version);
  expect("tauri.conf.json csp", conf.app?.security?.csp, tauriCspFor(profile, lib, connect));
  const csp = cspFor(profile, lib).replace(TAURI_CONNECT, connect);

  const physicsText = await source("physics.edn");
  let physics = null;
  if (physicsText !== null) {
    const forms = readAll(physicsText);
    if (forms.length !== 1 || !Array.isArray(forms[0]?.cases)) throw new Error("physics.edn must hold one map with :cases");
    physics = forms[0];
  }
  const consoleText = await source("docs/samples/operator-console.html");
  const operatorConsole = consoleText === null ? null : extractConsole(consoleText);
  if (consoleText !== null && operatorConsole === null) delete sources["docs/samples/operator-console.html"];

  const restricted = profile === "restricted-wasm-v1";
  const data = { identity, version: meta.version, blueprint, physics, console: operatorConsole, sources, descriptor };
  const title = escapeHtml(identity.title);
  const generated = {
    "descriptor.json": manifestJson(descriptor, "descriptor.json"),
  };
  if (disclosures !== undefined) generated["disclosures.json"] = manifestJson(disclosures, "disclosures.json");
  const assets = {};
  let guest = null;
  if (!restricted) {
    generated["index.html"] = fill(await readFile(resolve(lib, "src/index.html"), "utf8"), "index.html", { CSP: csp, TITLE: title });
    generated["data.js"] = `export default ${JSON.stringify(data, null, 1)};\n`;
    for (const name of ["style.css", "action.js", "app.js", "view.js"]) assets[name] = `src/${name}`;
    assets["vendor/kotoba-client-runtime.js"] = "vendor/kotoba-client-runtime.js";
  } else {
    // The guest artifact is pinned to the commit it is built from.
    if (state.source_commit === null) throw new Error("restricted-wasm-v1 pins the guest to its source commit: build from a git checkout or set ITONAMI_SOURCE_COMMIT");
    // `<` never appears raw in the JSON block, so no text in the data can close it.
    const json = JSON.stringify(data).replace(/</g, "\\u003c");
    const html = fill(await readFile(resolve(lib, "src/guest.html"), "utf8"), "guest.html", { TITLE: title, STYLE: guestStyle(lib), DATA: json, SCRIPT: guestScript(lib) });
    checkNoSubmit(html.replace(/<script type="application\/json" id="data">[\s\S]*?<\/script>/, ""), "the restricted guest");
    const bytes = Buffer.from(html, "utf8");
    if (html.length > 8388608) throw new Error("the restricted guest exceeds the 8 MiB mount budget");
    guest = { revision: state.source_commit, sha256: sha(bytes), "max-bytes": bytes.length };
    generated["index.html"] = fill(await readFile(resolve(lib, "src/host.html"), "utf8"), "host.html", { CSP: csp, TITLE: title });
    generated["host-data.js"] = `export default ${JSON.stringify({ descriptor, requestedCapabilities, app: appMetadata, artifact: guest, guest: html }, null, 1)};\n`;
    for (const name of ["host.css", "action.js", "host.js", "view.js"]) assets[name] = `src/${name}`;
    for (const name of ["kotoba-client-runtime.js", "kotoba-client-consent.css"]) {
      assets[`vendor/${name}`] = `vendor/restricted-wasm-v1/${name}`;
    }
  }

  const files = {};
  for (const [name, contents] of Object.entries(generated)) {
    checkPlaceholders(contents, name);
    files[name] = sha(contents);
  }
  const assetBytes = {};
  for (const [name, path] of Object.entries(assets)) {
    assetBytes[name] = await readFile(resolve(lib, path));
    const digest = sha(assetBytes[name]);
    if (path.startsWith("vendor/") && (pins.files[path.slice(7)] ?? pins["restricted-wasm-v1"]?.files[path.slice(7)]) !== digest) {
      throw new Error(`canonical runtime pin drift: ${path}`);
    }
    files[name] = digest;
  }
  const release = { schema: "awai.app.artifact.v1", id: identity.id, source: identity.source, version: meta.version, tauri: TAURI, profile, runtimePins: restricted ? pins["restricted-wasm-v1"] : { source: pins.source, revision: pins.revision, files: pins.files }, sources, files, ...(guest ? { guest } : {}), source_commit: state.source_commit, dirty: state.dirty };
  generated["release.json"] = manifestJson(release, "release.json");
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, "vendor"), { recursive: true });
  for (const [name, contents] of Object.entries({ ...assetBytes, ...generated })) {
    await writeFile(join(out, name), contents);
  }
  return { identity, release, data };
}

