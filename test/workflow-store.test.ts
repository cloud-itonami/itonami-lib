// The reusable workflows install this lib from git, and its prepare script is
// TypeScript. Node refuses to strip types below node_modules, which is where
// pnpm/action-setup puts the store, so both must move the store first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

for (const name of ["app.yml", "app-host.yml"]) {
  test(`${name} moves the pnpm store out of node_modules before it installs`, async () => {
    const text = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
    const store = text.indexOf('echo "npm_config_store_dir=$RUNNER_TEMP/pnpm-store" >> "$GITHUB_ENV"');
    assert.ok(store > text.indexOf("pnpm/action-setup@"), "the store is set after pnpm is set up");
    assert.ok(store < text.indexOf("- run: pnpm install"), "and before the install");
  });
}
