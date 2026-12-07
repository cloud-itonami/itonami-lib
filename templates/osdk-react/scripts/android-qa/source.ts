import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

export const commonRepository = "cloud-itonami/itonami-lib";
export const pyloriRepository = "cloud-itonami/app-itonami-pylori";
const pyloriInputs = ["package.json", "pnpm-lock.yaml", "app-descriptor.json", "index.html", "src", "src-tauri",
  "ontology", "scripts/generate-sdk.mts", "tsconfig.json", "vite.config.ts"];
const gitEnv = { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" };

function git(checkout: string, ...args: string[]) {
  return execFileSync("/usr/bin/git", ["-C", checkout, ...args], { env: gitEnv, maxBuffer: 64 << 20 });
}

export function rejectOperatorMode(env: NodeJS.ProcessEnv) {
  assert.ok(!Object.hasOwn(env, "VITE_PYLORI_OPERATOR_MODE"), "Unset VITE_PYLORI_OPERATOR_MODE before Pylori QA");
}

export function checkedRevision(checkout: string, expected: string | undefined, includeUntracked: boolean) {
  const dir = realpathSync(checkout);
  assert.equal(realpathSync(git(dir, "rev-parse", "--show-toplevel").toString().trim()), dir, "Supply the checkout root");
  const actual = git(dir, "rev-parse", "--verify", "HEAD^{commit}").toString().trim();
  assert.match(actual, /^[a-f0-9]{40}$/);
  if (expected !== undefined) assert.equal(actual, expected, "Checkout HEAD differs from the exact requested revision");
  const status = git(dir, "status", "--porcelain", `--untracked-files=${includeUntracked ? "all" : "no"}`);
  assert.equal(status.length, 0, "Commit or remove local changes before Android QA");
  return { sha: actual, tree: git(dir, "rev-parse", `${actual}^{tree}`).toString().trim() };
}

function authenticate(repository: string, revision: ReturnType<typeof checkedRevision>) {
  const json = JSON.parse(execFileSync("gh", ["api", `repos/${repository}/commits/${revision.sha}`], { encoding: "utf8" }));
  assert.equal(json.sha, revision.sha, `GitHub commit mismatch for ${repository}`);
  assert.equal(json.commit.tree.sha, revision.tree, `GitHub tree mismatch for ${repository}`);
}

function archive(checkout: string, sha: string, output: string, paths: string[] = []) {
  const entries = git(checkout, "ls-tree", "-rz", sha, "--", ...paths).toString().split("\0").filter(Boolean).map((entry) => {
    const match = /^(100(?:644|755)) blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
    assert.ok(match, "Android QA source may contain only regular tracked files");
    const [, mode, oid, file] = match;
    assert.ok(file.split("/").every((part) => part && part !== "." && part !== ".." && part !== ".git"));
    assert.doesNotMatch(file, /(?:^|\/)\.env[^/]*(?:\/|$)/i, "Android QA excludes committed environment files");
    assert.ok(!paths.length || !/^src-tauri\/(?:gen\/android\/|tauri\.(?!conf\.json$)|\.cargo\/)/.test(file),
      "Pylori QA requires a fresh generated Android project and the tracked Tauri config");
    return { mode, oid, file };
  });
  for (const path of paths) assert.ok(entries.some(({ file }) => file === path || file.startsWith(path + "/")),
    `Pylori commit is missing required build input ${path}`);
  // Read the committed blobs directly so local archive attributes, checkout
  // filters and generated files cannot replace the authenticated tree bytes.
  const contents = execFileSync("/usr/bin/git", ["-C", checkout, "cat-file", "--batch"], {
    env: gitEnv, input: entries.map(({ oid }) => oid).join("\n") + "\n", maxBuffer: 64 << 20,
  });
  mkdirSync(output);
  let cursor = 0;
  for (const { mode, oid, file } of entries) {
    const end = contents.indexOf(10, cursor);
    const header = contents.subarray(cursor, end).toString();
    assert.match(header, new RegExp(`^${oid} blob [0-9]+$`));
    const size = Number(header.split(" ")[2]);
    const blob = contents.subarray(end + 1, end + 1 + size);
    assert.equal(createHash("sha1").update(`blob ${size}\0`).update(blob).digest("hex"), oid, file);
    cursor = end + size + 2;
    const destination = join(output, file);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, blob, { flag: "wx", mode: Number.parseInt(mode.slice(-3), 8) });
  }
  assert.equal(cursor, contents.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [run, common, app, appPin, commonPin] = process.argv.slice(2);
  const commonRevision = checkedRevision(common, commonPin, false);
  let appRevision = commonRevision;
  if (app) {
    rejectOperatorMode(process.env);
    appRevision = checkedRevision(app, appPin, true);
    const head = execFileSync("gh", ["api", `repos/${pyloriRepository}/pulls/1`, "--jq", ".head.repo.full_name + \" \" + .head.sha"], { encoding: "utf8" }).trim();
    assert.equal(head, `${pyloriRepository} ${appRevision.sha}`, "Pylori checkout must match the authenticated PR #1 head");
    authenticate(pyloriRepository, appRevision);
    authenticate(commonRepository, commonRevision);
  }
  mkdirSync(run);
  archive(common, commonRevision.sha, join(run, "source"));
  if (app) archive(app, appRevision.sha, join(run, "pylori"), pyloriInputs);
  writeFileSync(join(run, "source-evidence.json"), JSON.stringify({
    mode: app ? "pylori" : "fixture", appSourceSha: appRevision.sha, commonSha: commonRevision.sha,
    appTree: appRevision.tree, commonTree: commonRevision.tree,
    appRepository: app ? pyloriRepository : commonRepository, commonRepository,
  }));
}
