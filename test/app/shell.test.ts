// The repository keeps only its identity and the thin shell, and pins this
// lib by one commit SHA everywhere. The package id follows from the
// repository name and blueprint.edn, and the stamped files agree with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIB, cspFor, profileOf } from "../../scripts/build.ts";
import { deriveIdentity, readBlueprint } from "../../scripts/identity.ts";
import { LEGACY_TEMPLATE_FILES, SHELL_FILES, pinnedRev } from "../../scripts/init.ts";
import { checkPins } from "../../scripts/pins.ts";
import { APP, REPO } from "./_app.ts";

const meta = JSON.parse(await readFile(join(APP, "package.json"), "utf8"));
const conf = JSON.parse(await readFile(join(APP, "src-tauri/tauri.conf.json"), "utf8"));
const rev = pinnedRev(meta);

test("the package id is the one the repository name and blueprint give", async () => {
  const identity = deriveIdentity(meta.itonami.source, readBlueprint(await readFile(join(REPO, "blueprint.edn"), "utf8")));
  assert.equal(meta.itonami.id, identity.id);
  assert.equal(conf.identifier, identity.id);
  assert.equal(identity.id, `network.itonami.${identity.slug}`);
  assert.equal(conf.app.security.csp, cspFor(profileOf(meta)), "tauri.conf.json carries this lib's policy; re-run itonami-app init after a bump");
});

test("the shell files are this lib's, byte for byte", async () => {
  for (const [from, to] of SHELL_FILES) {
    const want = await readFile(join(LIB, "templates/shell", from));
    const got = await readFile(join(APP, to));
    assert.ok(got.equals(want), `app/${to} is the lib's shell file; re-run itonami-app init`);
  }
});

test("the lib is pinned by one commit SHA in package.json, Cargo.toml, both lock files and both workflows", async (t) => {
  const dep = meta.devDependencies?.["@itonami/series-app"] ?? "";
  if (dep.startsWith("file:")) return t.skip("a lib fixture with a local path dependency");
  assert.equal(checkPins(REPO), rev);
});

test("no copied template file is left", () => {
  const left = LEGACY_TEMPLATE_FILES.filter((f) => existsSync(join(APP, f)));
  assert.deepEqual(left, [], "run itonami-app init --migrate");
});

test("the tauri CLI is the lib's pin", async () => {
  const { TAURI_CLI } = await import("../../scripts/init.ts");
  assert.equal(meta.devDependencies?.["@tauri-apps/cli"], TAURI_CLI);
});
