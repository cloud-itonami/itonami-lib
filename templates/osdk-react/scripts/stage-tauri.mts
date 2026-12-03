import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkTemplate, templateRoot } from "./check-policy.mts";
import { libRoot } from "./restricted-bundle.mts";

const destination = process.argv[2];
if (!destination || process.argv.length !== 3) throw new Error("Provide one new directory for the Tauri fixture");
checkTemplate();

const dist = join(templateRoot, "dist");
const report = JSON.parse(readFileSync(join(dist, "template-build.json"), "utf8"));
const { profile, csp, files } = report;
const names = ["index.html", "host.css", "host-data.js", "host.js", "view.js",
  "vendor/kotoba-client-runtime.js", "vendor/kotoba-client-consent.css"];

if (profile !== "restricted-wasm-v1" || typeof csp !== "string"
  || JSON.stringify(Object.keys(files).sort()) !== JSON.stringify([...names].sort())) {
  throw new Error("Invalid restricted build metadata");
}
const entries = readdirSync(dist, { recursive: true, withFileTypes: true });
if (entries.some((entry) => !entry.isFile() && !entry.isDirectory())) {
  throw new Error("Unexpected link or special file in frontend dist");
}
const contents = new Map(names.map((name) => {
  const bytes = readFileSync(join(dist, name));
  if (createHash("sha256").update(bytes).digest("hex") !== files[name]) {
    throw new Error("Frontend artifact digest mismatch: " + name);
  }
  return [name, bytes];
}));
if (!contents.get("index.html")!.includes(Buffer.from('content="' + csp + '"'))) {
  throw new Error("Frontend CSP does not match build metadata");
}

const root = resolve(destination);
mkdirSync(root);
const source = "cloud-itonami-isco-9999-osdkreactfixture";
writeFileSync(join(root, "blueprint.edn"), '[{:itonami.blueprint/id "' + source
  + '" :itonami.blueprint/name "Itonami Review Fixture" :itonami.blueprint/isco-08 "9999"'
  + ' :itonami.blueprint/license "AGPL-3.0-or-later"}]\n');
const { init } = await import(join(libRoot, "scripts/init.mjs"));
const { app } = await init(root, { repo: source, libPath: libRoot, icons: false });

const tauri = join(app, "src-tauri");
const configPath = join(tauri, "tauri.conf.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
config.app.security.csp = csp;
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
const packagePath = join(app, "package.json");
const fixturePackage = JSON.parse(readFileSync(packagePath, "utf8"));
fixturePackage.packageManager = JSON.parse(readFileSync(join(templateRoot, "package.json"), "utf8")).packageManager;
// The regular series build scripts would regenerate dist from the fixture blueprint.
delete fixturePackage.scripts;
writeFileSync(packagePath, JSON.stringify(fixturePackage, null, 2) + "\n");

mkdirSync(join(app, "dist/vendor"), { recursive: true });
for (const [name, bytes] of contents) writeFileSync(join(app, "dist", name), bytes);
copyFileSync(join(dist, "template-build.json"), join(app, "dist/template-build.json"));
// Seed resolution from the same dependency graph as the existing shared host.
copyFileSync(join(libRoot, "Cargo.lock"), join(tauri, "Cargo.lock"));
execFileSync(join(templateRoot, "node_modules/.bin/tauri"), [
  "icon", join(app, "icon/app.svg"), "--output", join(tauri, "icons"),
], { cwd: app, stdio: "inherit" });
console.log("Fixture app: " + app);
