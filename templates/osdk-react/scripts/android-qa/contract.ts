import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const apps = {
  fixture: { identifier: "network.itonami.isco9999osdkreactfixture", native: "libitonami_series_app_lib.so" },
  pylori: { identifier: "network.itonami.pylori", native: "libpylori_lib.so" },
};

export const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

export function checkAppIdentity(mode: keyof typeof apps, config: Record<string, any>, metadata: Record<string, any>) {
  const expected = apps[mode];
  assert.equal(config.identifier, expected.identifier, "Unexpected Android application ID");
  assert.equal(config.version, "0.1.0", "Unexpected Android application version");
  assert.equal(config.build?.frontendDist, "../dist", "Unexpected Tauri frontend input");
  if (mode === "pylori") {
    assert.equal(metadata.identifier, expected.identifier, "Pylori descriptor identifier mismatch");
    assert.equal(metadata.profile, "restricted-wasm-v1", "Pylori runtime profile mismatch");
    assert.equal(metadata.phiPolicy, "device-only-no-egress", "Pylori local data policy mismatch");
    assert.equal(config.app?.withGlobalTauri, false);
    assert.equal(config.app?.security?.csp, "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
      + "font-src 'self'; connect-src ipc: http://ipc.localhost; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
    assert.equal(config.app?.security?.dangerousDisableAssetCspModification, undefined);
    for (const hook of ["beforeBuildCommand", "beforeBundleCommand"]) assert.equal(config.build[hook], undefined);
  }
  return { ...expected, version: config.version as string, versionCode: "1000" };
}

export function readRun(run: string) {
  const source = readJson(join(run, "source-evidence.json"));
  const mode = source.mode as keyof typeof apps;
  assert.ok(Object.hasOwn(apps, mode), "Unknown Android QA input mode");
  for (const field of ["appSourceSha", "commonSha", "appTree", "commonTree"]) assert.match(source[field], /^[a-f0-9]{40}$/);
  if (mode === "fixture") assert.equal(source.appSourceSha, source.commonSha);
  const app = join(run, mode === "pylori" ? "pylori" : "fixture/app");
  const config = readJson(join(app, "src-tauri/tauri.conf.json"));
  const metadata = mode === "pylori" ? readJson(join(app, "app-descriptor.json")) : {};
  const identity = checkAppIdentity(mode, config, metadata);
  if (mode === "pylori") assert.equal(readJson(join(app, "package.json")).version, identity.version);
  return { source, mode, app, identity };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) readRun(process.argv[2]);
