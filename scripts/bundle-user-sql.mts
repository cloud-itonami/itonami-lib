// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
// The same Yataverse evaluator for Node and WebViews. No HTTP server or remote query.
import { createRequire } from "node:module";
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
const dest = "dist/src/user-graph";
await mkdir(dest, { recursive: true });
const result = await build({
  metafile: true,
  external: [
    "node:http",
    "node:http2",
    "node:net",
    "node:events",
    "node:stream",
  ],
  entryPoints: ["scripts/user-sql.mts"],
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  outfile: dest + "/engine.js",
  inject: ["scripts/sql-buffer.mts"],
  alias: { "node:crypto": "./scripts/sql-hash.mts" },
});
await copyFile(
  "node_modules/@kotoba-lang/yataverse/LICENSE",
  dest + "/YATAVERSE-LICENSE",
);
await copyFile("node_modules/buffer/LICENSE", dest + "/BUFFER-LICENSE");

if (Object.values(result.metafile.outputs).some((o) => o.imports.length))
  throw Error("SQL engine includes external imports");

const fromBuffer = createRequire(
  createRequire(import.meta.url).resolve("buffer/"),
);
for (const name of ["base64-js", "ieee754"]) {
  await copyFile(
    fromBuffer.resolve(name + "/LICENSE"),
    dest + "/" + name + "-LICENSE",
  );
}
