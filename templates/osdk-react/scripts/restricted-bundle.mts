import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { checkTemplate, g2, templateRoot } from "./check-policy.mts";

export const libRoot = resolve(process.env.ITONAMI_LIB_ROOT ?? resolve(templateRoot, "../.."));
export const budget = { javascript: 800 * 1024, css: 48 * 1024, gzip: 225 * 1024 };
const forbiddenModule = /(?:@osdk\/react-components\/.+?(?:viewer|renderer)|pdfjs-dist|tiff-js|(?:^|[/@])xlsx(?:[/@]|$))/i;
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function checkBundle(script: string, style: string, moduleIds: string[]) {
  const forbidden = moduleIds.find((id) => forbiddenModule.test(id) || g2.test(id));
  if (forbidden) throw new Error("Unexpected viewer or design-system module: " + forbidden);
  if (moduleIds.some((id) => /jsx-dev-runtime/.test(id))) throw new Error("React development runtime in guest bundle");
  if (g2.test(script) || g2.test(style)) throw new Error("Disallowed design-system resource in bundle");
  if (/<\/script/i.test(script) || /<\/style|@import\b/i.test(style)) {
    throw new Error("Guest bundle cannot be embedded as a self-contained script and style");
  }
  for (const url of style.matchAll(/url\(\s*["']?([^)"']+)/gi)) {
    if (!/^(?:data:|#)/i.test(url[1])) throw new Error("Guest CSS contains a non-bundled URL");
  }

  const bytes = {
    javascript: Buffer.byteLength(script),
    css: Buffer.byteLength(style),
    gzip: gzipSync(script + style).length,
  };
  for (const metric of Object.keys(budget) as (keyof typeof budget)[]) {
    if (bytes[metric] > budget[metric]) throw new Error(metric + " bundle exceeds " + budget[metric] + " bytes");
  }
  return bytes;
}

export async function restrictedBundle(script: string, style: string, moduleIds: string[]) {
  checkTemplate();
  const bytes = checkBundle(script, style, moduleIds);
  const library = await import(join(libRoot, "scripts/build.mjs"));
  const state = library.sourceState(libRoot);
  const revision = state.source_commit;
  if (!/^[0-9a-f]{40}$/.test(revision ?? "")) throw new Error("Build requires a full source revision");
  const csp = library.restrictedGuestCsp(script, style, libRoot);
  const page = '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + "<title>Review workspace</title><style>" + style + "</style></head>"
    + '<body><div id="root"></div><script>' + script + "</script></body></html>";
  const descriptor = {
    schema: "kotoba.app.client-runtime.v1",
    target: "browser",
    profile: "restricted-wasm-v1",
    entry: "index.html",
    "local-state": { adapter: "memory", schema: "itonami.template.review.v1", version: 1 },
    workers: [],
    operations: [],
  };
  library.checkHostLocal(descriptor);
  const artifact = { revision, sha256: digest(page), "max-bytes": Buffer.byteLength(page) };

  const pins = JSON.parse(readFileSync(join(libRoot, "vendor/PINS.json"), "utf8"))["restricted-wasm-v1"];
  const read = (path: string) => readFileSync(join(libRoot, path), "utf8");
  const index = read("src/host.html").replace("lang=\"ja\"", "lang=\"en\"").replace("{{CSP}}", csp)
    .replace("{{TITLE}}", "Review workspace").replace("この app は JavaScript を使います。", "This app requires JavaScript.");
  const files: Record<string, string> = {
    "index.html": index,
    "host.css": read("src/host.css"),
    "host.js": read("src/host.js"),
    "view.js": read("src/view.js"),
    "host-data.js": "export default " + JSON.stringify({ descriptor, artifact, guest: page }) + ";\n",
  };
  for (const name of ["kotoba-client-runtime.js", "kotoba-client-consent.css"]) {
    const path = "restricted-wasm-v1/" + name;
    const contents = readFileSync(join(libRoot, "vendor", path));
    if (digest(contents) !== pins.files[path]) throw new Error("Canonical runtime pin drift: " + path);
    files["vendor/" + name] = contents.toString("utf8");
  }

  files["template-build.json"] = JSON.stringify({
    revision, dirty: state.dirty, profile: descriptor.profile, csp, guest: artifact, bytes,
    files: Object.fromEntries(Object.entries(files).map(([name, contents]) => [name, digest(contents)])),
  }, null, 2) + "\n";
  return files;
}
