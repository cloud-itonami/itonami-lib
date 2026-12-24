// The seven places that pin this lib must name one commit, and a difference is
// refused before a dependency is fetched or a file is built (AWAI-4201).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PIN_FILES, checkPins, comparePins, readPins } from "../scripts/pins.ts";

const A = "d4281d54df11915d18cf3e1de88f3b410f37f655";
const B = "fbe6e91c557030674e6359af52ceaa39761e2549";
const LIB = "cloud-itonami/itonami-lib";
const CLI = fileURLToPath(new URL("../bin/itonami-app.ts", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../scripts/pins.ts", import.meta.url));

const good = () => ({
  npm: JSON.stringify({ devDependencies: { "@itonami/series-app": `github:${LIB}#${A}` } }),
  cargo: `[build-dependencies]\nitonami-series-build = { git = "https://github.com/${LIB}", rev = "${A}" }\n[dependencies]\n# itonami-series-host = { rev = "${B}" }\nitonami-series-host = { git = "https://github.com/${LIB}", rev = "${A}" }\n`,
  pnpmLock: `importers:\n\n  .:\n    devDependencies:\n      '@itonami/series-app':\n        specifier: github:${LIB}#${A}\n        version: https://codeload.github.com/${LIB}/tar.gz/${A}\n\npackages:\n\n  '@itonami/series-app@https://codeload.github.com/${LIB}/tar.gz/${A}':\n    resolution: {tarball: https://codeload.github.com/${LIB}/tar.gz/${A}}\n`,
  cargoLock: ["itonami-series-build", "itonami-series-host"].map((n) => `[[package]]\nname = "${n}"\nversion = "0.1.3"\nsource = "git+https://github.com/${LIB}?rev=${A}#${A}"\n`).join("\n"),
  app: `jobs:\n  test:\n    uses: ${LIB}/.github/workflows/app.yml@${A}\n`,
  host: `jobs:\n  host:\n    uses: ${LIB}/.github/workflows/app-host.yml@${A}\n`,
});
type Files = ReturnType<typeof good>;
const swap = (key: keyof Files, from: string | RegExp, to: string) => (f: Files) => {
  const next = f[key].replace(from, to);
  assert.notEqual(next, f[key], `the case changes ${key}`);
  f[key] = next;
};
const drop = (key: keyof Files) => (f: Record<string, string | null>) => { f[key] = null; };
const build = /(series-build = .*rev = ")[0-9a-f]{40}/;
const host = /(\nitonami-series-host = .*rev = ")[0-9a-f]{40}/;

const refused: [string, (f: any) => void, RegExp][] = [
  ["npm branch", swap("npm", `#${A}`, "#main"), /package\.json.*"main" is a branch or a tag/],
  ["npm tag", swap("npm", `#${A}`, "#v0.1.3"), /package\.json.*"v0\.1\.3" is a branch or a tag/],
  ["npm short commit", swap("npm", A, A.slice(0, 8)), /package\.json.*short commit/],
  ["npm upper case", swap("npm", A, A.toUpperCase()), /package\.json.*upper-case/],
  ["npm missing", swap("npm", "@itonami/series-app", "@itonami/other"), /@itonami\/series-app is missing/],
  ["npm other repository", swap("npm", LIB, "someone/itonami-lib"), /not github:cloud-itonami\/itonami-lib#<commit>/],
  ["npm local path", swap("npm", `github:${LIB}#${A}`, "file:../lib"), /depends on "file:/],
  ["npm not JSON", swap("npm", "{", ""), /is not JSON/],
  ["Cargo branch", swap("cargo", `rev = "${A}"`, `branch = "main"`), /series-build is pinned by a branch/],
  ["Cargo tag", swap("cargo", `rev = "${A}"`, `tag = "v0.1.3"`), /series-build is pinned by a tag/],
  ["Cargo short commit", swap("cargo", build, `$1${A.slice(0, 7)}`), /series-build: "d4281d5" is a short commit/],
  ["Cargo no rev", swap("cargo", `, rev = "${A}"`, ""), /series-build has no rev/],
  ["Cargo other repository", swap("cargo", `github.com/${LIB}`, "github.com/someone/itonami-lib"), /does not come from/],
  ["Cargo build only", swap("cargo", build, `$1${B}`), new RegExp(`${B} +Cargo\\.toml itonami-series-build`)],
  ["Cargo host only", swap("cargo", host, `$1${B}`), new RegExp(`${B} +Cargo\\.toml itonami-series-host`)],
  ["Cargo both on another commit", (f) => { swap("cargo", build, `$1${B}`)(f); swap("cargo", host, `$1${B}`)(f); }, /name different commits/],
  ["Cargo host in a comment only", swap("cargo", "\nitonami-series-host", "\n# itonami-series-host"), /itonami-series-host is missing/],
  ["pnpm lock on another commit", (f) => { f.pnpmLock = f.pnpmLock.replaceAll(A, B); }, new RegExp(`${B} +pnpm-lock`)],
  ["pnpm lock resolves another commit", swap("pnpmLock", `tar.gz/${A}`, `tar.gz/${B}`), /pnpm-lock\.yaml.*names 2 different commits/],
  ["pnpm lock tarball only", swap("pnpmLock", `{tarball: https://codeload.github.com/${LIB}/tar.gz/${A}`, `{tarball: https://codeload.github.com/${LIB}/tar.gz/${B}`), /pnpm-lock\.yaml.*names 2 different commits/],
  ["Cargo.lock on another commit", (f) => { f.cargoLock = f.cargoLock.replaceAll(A, B); }, new RegExp(`${B} +Cargo\\.lock`)],
  ["Cargo.lock one crate", swap("cargoLock", `rev=${A}#${A}`, `rev=${B}#${B}`), /Cargo\.lock.*names 2 different commits/],
  ["Cargo.lock resolved part only", swap("cargoLock", `#${A}`, `#${B}`), /Cargo\.lock.*names 2 different commits/],
  ["Cargo.lock without a crate", swap("cargoLock", `name = "itonami-series-host"`, `name = "other"`), /Cargo\.lock.*itonami-series-host is missing/],
  ["Cargo.lock without a source", swap("cargoLock", /source = .*\n/, ""), /is not locked to a rev/],
  ["workflow app.yml", swap("app", A, B), new RegExp(`${B} +workflow app\\.yml`)],
  ["workflow app-host.yml", swap("host", A, B), new RegExp(`${B} +workflow app-host\\.yml`)],
  ["workflow branch", swap("app", A, "main"), /workflow app\.yml: "main" is a branch or a tag/],
  ["workflow in a comment only", swap("host", "    uses:", "    # uses:"), /workflow app-host\.yml: does not call/],
  ...(Object.keys(PIN_FILES) as (keyof Files)[]).map((k): [string, (f: any) => void, RegExp] => [`no ${PIN_FILES[k]}`, drop(k), / is missing/]),
];

function repoOf(files: Record<string, string | null>) {
  const repo = mkdtempSync(join(tmpdir(), "itonami-pins-"));
  for (const [key, path] of Object.entries(PIN_FILES)) {
    if (files[key] === null) continue;
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), files[key]!);
  }
  return repo;
}
const tree = (dir: string) => readdirSync(dir, { recursive: true }).map(String).sort();

test("seven places on one commit are accepted, and there are exactly seven", () => {
  assert.equal(readPins(good()).length, 7);
  assert.deepEqual(comparePins(good()).problems, []);
  assert.equal(comparePins(good()).rev, A);
});

test("every kind of difference is refused, and the message names the place", () => {
  for (const [name, change, message] of refused) {
    const files = good();
    change(files);
    const { rev, problems } = comparePins(files);
    assert.equal(rev, null, name);
    assert.match(problems.join("\n"), message, name);
  }
});

test("itonami-app test stops before a dependency is fetched or a file is built", () => {
  for (const name of ["npm branch", "Cargo build only", "Cargo host only", "Cargo both on another commit", "pnpm lock on another commit", "workflow app-host.yml"]) {
    const files = good();
    refused.find((r) => r[0] === name)![1](files);
    const repo = repoOf(files);
    try {
      const before = tree(repo);
      // No pnpm, cargo or git can be found: the check cannot start one.
      const r = spawnSync(process.execPath, [CLI, "test", join(repo, "app")], { encoding: "utf8", env: { PATH: "" } });
      assert.equal(r.status, 1, name);
      assert.match(r.stderr, /pins of cloud-itonami\/itonami-lib do not agree/, name);
      assert.doesNotMatch(r.stdout, /built/, name);
      assert.deepEqual(tree(repo), before, `${name}: nothing is written`);
    } finally {
      rmSync(repo, { recursive: true });
    }
  }
});

test("the script runs without an install and reports the commit", () => {
  const repo = repoOf(good());
  try {
    const r = spawnSync(process.execPath, [SCRIPT, repo], { encoding: "utf8", env: { PATH: "" } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(A));
    assert.equal(checkPins(repo), A);
  } finally {
    rmSync(repo, { recursive: true });
  }
});
