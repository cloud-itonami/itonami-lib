import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkAppIdentity, readRun } from "../templates/osdk-react/scripts/android-qa/contract.ts";
import { checkedRevision, rejectOperatorMode } from "../templates/osdk-react/scripts/android-qa/source.ts";

const configuration = { identifier: "network.itonami.pylori", version: "0.1.0", build: { frontendDist: "../dist" },
  app: { withGlobalTauri: false, security: { csp: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    + "font-src 'self'; connect-src ipc: http://ipc.localhost; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'" } } };
const descriptor = { identifier: configuration.identifier, profile: "restricted-wasm-v1", phiPolicy: "device-only-no-egress" };

test("Pylori pins and stages independent committed app and common inputs", (t) => {
  const root = mkdtempSync(join(tmpdir(), "itonami-qa-input-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, ...args], {
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, stdio: "ignore",
  });
  const inputs = {
    ".gitignore": ".env.production\n",
    "package.json": JSON.stringify({ version: "0.1.0" }),
    "src-tauri/tauri.conf.json": JSON.stringify(configuration),
    "app-descriptor.json": JSON.stringify(descriptor),
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "index.html": "<div id=\"root\"></div>",
    "src/main.tsx": "// app guest input\n",
    "ontology/ontology.mts": "// schema input\n",
    "scripts/generate-sdk.mts": "// generation input\n",
    "tsconfig.json": "{}",
    "vite.config.ts": "// build input\n",
  };
  function commit(name: string, files: Record<string, string>) {
    const dir = join(root, name);
    mkdirSync(dir);
    for (const [file, contents] of Object.entries(files)) {
      const path = join(dir, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, contents);
    }
    git(dir, "init", "-q");
    git(dir, "add", ".");
    git(dir, "-c", "user.name=QA", "-c", "user.email=qa@example.org", "commit", "-qm", name);
    return { dir, ...checkedRevision(dir, undefined, true) };
  }
  const common = commit("common", { "common.txt": "common host input" });
  const app = commit("pylori", inputs);
  assert.notEqual(common.sha, app.sha);
  writeFileSync(join(app.dir, ".env.production"), "VITE_PYLORI_OPERATOR_MODE=true\n");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh
case "$2" in
  repos/cloud-itonami/app-itonami-pylori/pulls/1) echo 'cloud-itonami/app-itonami-pylori ${app.sha}' ;;
  repos/cloud-itonami/app-itonami-pylori/commits/${app.sha}) echo '${JSON.stringify({ sha: app.sha, commit: { tree: { sha: app.tree } } })}' ;;
  repos/cloud-itonami/itonami-lib/commits/${common.sha}) echo '${JSON.stringify({ sha: common.sha, commit: { tree: { sha: common.tree } } })}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  const script = join(import.meta.dirname, "../templates/osdk-react/scripts/android-qa/source.ts");
  const stage = (destination: string, appSha = app.sha, env = {}) => spawnSync(process.execPath, [script,
    destination, common.dir, app.dir, appSha, common.sha], { env: { PATH: `${bin}:/usr/bin:/bin`, ...env }, encoding: "utf8" });
  const output = join(root, "staged");
  const staged = stage(output);
  assert.equal(staged.status, 0, staged.stderr);
  const { source, identity } = readRun(output);
  assert.equal(source.appSourceSha, app.sha);
  assert.equal(source.commonSha, common.sha);
  assert.equal(identity.native, "libpylori_lib.so");
  assert.equal(readFileSync(join(output, "pylori/src/main.tsx"), "utf8"), inputs["src/main.tsx"]);
  assert.ok(!existsSync(join(output, "pylori/.env.production")));
  const fixtureOutput = join(root, "fixture-source");
  execFileSync(process.execPath, [script, fixtureOutput, common.dir]);
  const fixture = JSON.parse(readFileSync(join(fixtureOutput, "source-evidence.json"), "utf8"));
  assert.equal(fixture.appSourceSha, common.sha);
  assert.equal(fixture.commonSha, common.sha);
  const wrongCommit = stage(join(root, "wrong-commit"), common.sha);
  assert.notEqual(wrongCommit.status, 0);
  assert.match(wrongCommit.stderr, /differs from the exact requested revision/);
  const operator = stage(join(root, "operator"), app.sha, { VITE_PYLORI_OPERATOR_MODE: "" });
  assert.notEqual(operator.status, 0);
  assert.match(operator.stderr, /Unset VITE_PYLORI_OPERATOR_MODE/);
  writeFileSync(join(app.dir, "src/main.tsx"), "// dirty\n");
  const dirty = stage(join(root, "dirty"));
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.stderr, /Commit or remove local changes/);
});

test("Pylori rejects operator mode, other identities, and unsafe application settings", () => {
  assert.doesNotThrow(() => rejectOperatorMode({}));
  assert.throws(() => rejectOperatorMode({ VITE_PYLORI_OPERATOR_MODE: "false" }), /Unset VITE_PYLORI_OPERATOR_MODE/);
  assert.throws(() => checkAppIdentity("pylori", { ...configuration, identifier: "network.itonami.other" }, descriptor), /application ID/);
  assert.throws(() => checkAppIdentity("pylori", { ...configuration, version: "0.2.0" }, descriptor), /application version/);
  assert.throws(() => checkAppIdentity("pylori", configuration, { ...descriptor, profile: "trusted-page-v1" }), /runtime profile/);
});
