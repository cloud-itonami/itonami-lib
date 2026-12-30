// The files under both licences need no file that is under AGPL only.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const BOTH = "// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0";
const SDK = ".generated/user-graph-sdk/";

test("the files under both licences stand on their own", () => {
  const files = ["src", "ontology", "scripts"].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.[mc]?[jt]s$/.test(f)).filter((f) => readFileSync(join(ROOT, f), "utf8").startsWith(BOTH));
  for (const entry of ["src/user-graph/index.ts", "ontology/user-graph.mts", "scripts/user-sql.mts"]) assert.ok(files.includes(entry), entry);
  for (const f of files) {
    for (const [, target] of readFileSync(join(ROOT, f), "utf8").matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) {
      const needed = relative(ROOT, resolve(ROOT, dirname(f), target));
      // The engine is built from scripts/user-sql.mts, the client from ontology/user-graph.mts.
      if (needed === "src/user-graph/engine.js" || needed.startsWith(SDK)) continue;
      assert.ok(files.includes(needed), `${f} needs ${needed}, which is under AGPL only`);
    }
  }
  assert.ok(existsSync(join(ROOT, "LICENSE-APACHE")));
});
