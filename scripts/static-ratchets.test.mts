import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALL_RATCHET_IDS,
  buildNextBaseline,
  evaluateAgainstBaseline,
  type RatchetBaselineFile,
} from "./static-ratchets.mts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "static-ratchets.mts");
const j = (...parts: string[]) => parts.join("");

function makeFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "itonami-lib-ratchets-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  return dir;
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

function cleanBaseFiles(): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "fixture", dependencies: { react: "18.3.1" }, devDependencies: {} }),
    "crates/core/Cargo.toml": '[package]\nname = "core"\n\n[dependencies]\nserde = "1.0"\n',
    "src/index.ts": "export const ok = true;\n",
    "scripts/helper.mts": "export const run = () => true;\n",
    "docs/note.md": "# clean doc\n",
  };
}

function initBaseline(dir: string, lineLimit = 20): RatchetBaselineFile {
  const res = buildNextBaseline(dir, "cloud-itonami/fixture", null, lineLimit);
  assert.equal(res.ok, true, "initial baseline creation must succeed");
  return res.baseline;
}

test("clean fixture passes all 7 ratchets with strict-zero mode", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    const report = evaluateAgainstBaseline(dir, join(dir, "baseline.json"), baseline);
    assert.equal(report.ok, true);
    assert.equal(report.dataEqualsAuthority, false);
    assert.equal(report.proposalOnly, true);
    assert.equal(report.grantsAuthority, false);
    assert.equal(report.ratchets.length, ALL_RATCHET_IDS.length);
    for (const r of report.ratchets) {
      assert.equal(r.currentCount, 0, `${r.id} should be 0`);
      assert.equal(r.mode, "strict-zero", `${r.id} should be strict-zero`);
      assert.equal(r.passed, true);
    }
  } finally {
    cleanup(dir);
  }
});

test("ratchet-zero-sh-mjs detects .sh and .mjs scripts", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    writeFileSync(join(dir, "scripts/legacy.sh"), "#!/bin/sh\necho hi\n", "utf8");
    writeFileSync(join(dir, "scripts/helper.mjs"), "export default 1;\n", "utf8");
    const report = evaluateAgainstBaseline(dir, "b.json", baseline);
    const r = report.ratchets.find((x) => x.id === "ratchet-zero-sh-mjs")!;
    assert.equal(report.ok, false);
    assert.equal(r.passed, false);
    assert.equal(r.currentCount, 2);
  } finally {
    cleanup(dir);
  }
});

test("ratchet-no-broad-find-grep-du catches direct spawn and shell calls without flagging .find()", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    writeFileSync(
      join(dir, "scripts/helper.mts"),
      [
        "export const hit = [1, 2].find((x) => x === 1);",
        j("const a = execFileSync(", '"gr', 'ep", ["-rn", "foo", "."]);'),
        j('const b = "ls -la | gr', 'ep foo";'),
        "// comment with find . should be ignored",
      ].join("\n"),
      "utf8",
    );
    const report = evaluateAgainstBaseline(dir, "b.json", baseline);
    const r = report.ratchets.find((x) => x.id === "ratchet-no-broad-find-grep-du")!;
    assert.equal(r.passed, false);
    assert.equal(r.currentCount, 2);
  } finally {
    cleanup(dir);
  }
});

test("ratchet-adr-0093-secrets-pii catches token and PEM keys while ignoring OpenSSH names and Rust mod tests", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    const fakeGh = j("ghp", "_", "A".repeat(24));
    const fakePem = j("-----BEGIN ", "RSA PRIVATE KEY-----");
    writeFileSync(join(dir, "docs/leak.md"), `token=${fakeGh}\n${fakePem}\n`, "utf8");
    const sshLine = [
      "hostkeyalgorithms ",
      j("sk-", "ssh-ed25519-cert-v01@openssh.com"),
      ",",
      j("sk-", "ecdsa-sha2-nistp256-cert-v01@openssh.com"),
      "\n",
    ].join("");
    writeFileSync(join(dir, "docs/ssh.txt"), sshLine, "utf8");
    mkdirSync(join(dir, "crates/core/src"), { recursive: true });
    writeFileSync(
      join(dir, "crates/core/src/lib.rs"),
      `pub fn ok() {}\n#[cfg(test)]\nmod tests {\n  const K: &str = "${fakeGh}";\n}\n`,
      "utf8",
    );
    const report = evaluateAgainstBaseline(dir, "b.json", baseline);
    const r = report.ratchets.find((x) => x.id === "ratchet-adr-0093-secrets-pii")!;
    assert.equal(r.passed, false);
    assert.equal(r.currentCount, 2);
  } finally {
    cleanup(dir);
  }
});

test("ratchet-sync-io-and-polling flags runtime sync I/O and setInterval in src/", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    writeFileSync(
      join(dir, "src/index.ts"),
      [
        'import { readFileSync } from "node:fs";',
        'export const data = readFileSync("a", "utf8");',
        "export const timer = setInterval(() => {}, 1000);",
      ].join("\n"),
      "utf8",
    );
    const report = evaluateAgainstBaseline(dir, "b.json", baseline);
    const r = report.ratchets.find((x) => x.id === "ratchet-sync-io-and-polling")!;
    assert.equal(r.passed, false);
    assert.equal(r.currentCount, 2);
  } finally {
    cleanup(dir);
  }
});

test("ratchet-max-file-lines pins existing large files and rejects growth or unpinned oversized files", () => {
  const dir = makeFixture({
    ...cleanBaseFiles(),
    "src/big.ts": Array.from({ length: 25 }, (_, i) => `export const v${i} = ${i};`).join("\n"),
  });
  try {
    const baseline = initBaseline(dir, 20);
    assert.equal(baseline.ratchets["ratchet-max-file-lines"].pinnedFiles?.["src/big.ts"], 25);

    writeFileSync(
      join(dir, "src/big.ts"),
      Array.from({ length: 26 }, (_, i) => `export const v${i} = ${i};`).join("\n"),
      "utf8",
    );
    const grew = evaluateAgainstBaseline(dir, "b.json", baseline);
    assert.equal(grew.ok, false);
    assert.equal(grew.ratchets.find((x) => x.id === "ratchet-max-file-lines")!.passed, false);

    writeFileSync(
      join(dir, "src/unpinned-big.ts"),
      Array.from({ length: 22 }, (_, i) => `export const u${i} = ${i};`).join("\n"),
      "utf8",
    );
    writeFileSync(join(dir, "src/big.ts"), "export const small = true;\n", "utf8");
    const unpinned = evaluateAgainstBaseline(dir, "b.json", baseline);
    assert.equal(unpinned.ok, false);
    assert.ok(
      unpinned.ratchets
        .find((x) => x.id === "ratchet-max-file-lines")!
        .regressions.some((m) => m.includes("unpinned-big.ts")),
    );

    rmSync(join(dir, "src/unpinned-big.ts"));
    const lowered = buildNextBaseline(dir, "cloud-itonami/fixture", baseline, 20);
    assert.equal(lowered.ok, true);
    assert.equal(lowered.baseline.ratchets["ratchet-max-file-lines"].maxCount, 0);
    assert.equal(lowered.baseline.ratchets["ratchet-max-file-lines"].mode, "strict-zero");
  } finally {
    cleanup(dir);
  }
});

test("ratchet-unapproved-runtime-dep blocks Hermes and unapproved npm/Cargo runtime deps", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "fixture",
        dependencies: { react: "18.3.1", lodash: "4.17.21" },
        devDependencies: { "hermes-engine": "0.1.0" },
      }),
      "utf8",
    );
    writeFileSync(
      join(dir, "crates/core/Cargo.toml"),
      '[package]\nname = "core"\n\n[dependencies]\nserde = "1.0"\nanyhow = "1.0"\n',
      "utf8",
    );
    const report = evaluateAgainstBaseline(dir, "b.json", baseline);
    const r = report.ratchets.find((x) => x.id === "ratchet-unapproved-runtime-dep")!;
    assert.equal(r.passed, false);
    assert.equal(r.currentCount, 3);
    assert.ok(r.regressions.some((msg) => msg.includes("Hermes")));
  } finally {
    cleanup(dir);
  }
});

test("ratchet-unmeasured-not-zero flags coercion to 0 or pass", () => {
  const dir = makeFixture(cleanBaseFiles());
  try {
    const baseline = initBaseline(dir);
    writeFileSync(
      join(dir, "src/metrics.ts"),
      [
        "export const a = changeFailureRate ?? 0;",
        'export const b = status === "unmeasured" ? "pass" : status;',
        "export const c = loopGain || 0;",
      ].join("\n"),
      "utf8",
    );
    const report = evaluateAgainstBaseline(dir, "b.json", baseline);
    const r = report.ratchets.find((x) => x.id === "ratchet-unmeasured-not-zero")!;
    assert.equal(r.passed, false);
    assert.equal(r.currentCount, 3);
  } finally {
    cleanup(dir);
  }
});

test("monotonic --update-baseline rejects increases and promotes 0 to strict-zero", () => {
  const dir = makeFixture({
    ...cleanBaseFiles(),
    "src/poll.ts": "setInterval(() => {}, 5000);\n",
  });
  try {
    const initial = initBaseline(dir);
    assert.equal(initial.ratchets["ratchet-sync-io-and-polling"].maxCount, 1);
    assert.equal(initial.ratchets["ratchet-sync-io-and-polling"].mode, "freeze");

    writeFileSync(join(dir, "src/poll.ts"), "setInterval(() => {}, 1);\nsetInterval(() => {}, 2);\n", "utf8");
    const rejected = buildNextBaseline(dir, "cloud-itonami/fixture", initial, 20);
    assert.equal(rejected.ok, false);

    writeFileSync(join(dir, "src/poll.ts"), "export const clean = true;\n", "utf8");
    const promoted = buildNextBaseline(dir, "cloud-itonami/fixture", initial, 20);
    assert.equal(promoted.ok, true);
    assert.equal(promoted.baseline.ratchets["ratchet-sync-io-and-polling"].maxCount, 0);
    assert.equal(promoted.baseline.ratchets["ratchet-sync-io-and-polling"].mode, "strict-zero");
  } finally {
    cleanup(dir);
  }
});

test("CLI --check --json passes on live repository contracts/ratchet-baseline.json", () => {
  const baselinePath = join(REPO_ROOT, "contracts", "ratchet-baseline.json");
  if (!existsSync(baselinePath)) return;
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaselineFile;
  const report = evaluateAgainstBaseline(REPO_ROOT, baselinePath, baseline);
  assert.equal(report.ok, true, JSON.stringify(report.ratchets.filter((r) => !r.passed), null, 2));

  const raw = execFileSync(process.execPath, [SCRIPT_PATH, "--check", "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const parsed = JSON.parse(raw) as { ok: boolean; dataEqualsAuthority: boolean; proposalOnly: boolean; grantsAuthority: boolean; ratchets: unknown[] };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.dataEqualsAuthority, false);
  assert.equal(parsed.proposalOnly, true);
  assert.equal(parsed.grantsAuthority, false);
  assert.equal(parsed.ratchets.length, 7);
});
