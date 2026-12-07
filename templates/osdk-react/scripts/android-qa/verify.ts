import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { mainActivityFor, misalignedLoads } from "../../../../scripts/verify-apk.ts";
import { readJson, readRun } from "./contract.ts";

const run = process.argv[2];
const { source, mode, app, identity } = readRun(run);
const project = join(app, "src-tauri/gen/android");
const qa = import.meta.dirname;
const logs = join(run, "logs");
const tools = join(run, "sdk/build-tools/36.1.0");
const readelf = join(process.env.NDK_HOME!, "toolchains/llvm/prebuilt/darwin-x86_64/bin/llvm-readelf");
const { identifier: appId, version, versionCode, native: nativeName } = identity;
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const read = (path: string) => readFileSync(path, "utf8");
const command = (tool: string, args: string[]) => execFileSync(tool, args, { encoding: "utf8", maxBuffer: 64 << 20 });

const apkRoot = join(project, "app/build/outputs/apk");
const apkRelative = "universal/release/app-universal-release-unsigned.apk";
assert.deepEqual(readdirSync(apkRoot, { recursive: true }).filter((path) => /\.(apk|idsig)$/i.test(path)), [apkRelative]);
const apk = join(apkRoot, apkRelative);
const extracted = mkdtempSync(join(run, "tmp/apk-"));
const { native, dex }: { native: string[]; dex: string[] } = JSON.parse(command("/usr/bin/python3", ["-B", join(qa, "apk_contents.py"), apk, extracted, nativeName]));

const aapt = (args: string[]) => command(join(tools, "aapt2"), args);
const badging = aapt(["dump", "badging", apk]);
const manifest = aapt(["dump", "xmltree", "--file", "AndroidManifest.xml", apk]);
const permissions = aapt(["dump", "permissions", apk]);
writeFileSync(join(logs, "badging.log"), badging);
writeFileSync(join(logs, "binary-manifest.log"), manifest);
const packageLine = /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m.exec(badging);
assert.deepEqual(packageLine?.slice(1), [appId, versionCode, version]);
assert.match(badging, /^native-code: 'arm64-v8a'\s*$/m);
assert.match(badging, /^minSdkVersion:'24'\s*$/m);
assert.match(badging, /^targetSdkVersion:'37'\s*$/m);
assert.doesNotMatch(badging, /^application-debuggable\b/m);
assert.doesNotMatch(permissions, /android\.permission\.INTERNET/);
assert.match(manifest, /android:usesCleartextTraffic\([^)]*\)=false\s*$/m);
for (const flag of ["debuggable", "testOnly"]) {
  // An absent flag defaults to false. Reject any unexpected typed value.
  for (const line of manifest.split("\n").filter((text) => text.includes(`android:${flag}(`))) {
    assert.match(line, /=false\s*$/);
  }
}
assert.ok(manifest.includes(`="${appId}.MainActivity"`));

for (const name of native) {
  const elf = command(readelf, ["-h", "-lW", join(extracted, name)]);
  writeFileSync(join(logs, name + ".elf.log"), elf);
  assert.match(elf, /Class:\s+ELF64/);
  assert.match(elf, /Data:.*little endian/);
  assert.match(elf, /Machine:\s+AArch64/);
  assert.match(elf, /^\s*LOAD\s/m);
  assert.deepEqual(misalignedLoads(elf), [], name);
}
writeFileSync(join(logs, "zipalign.log"), command(join(tools, "zipalign"), ["-c", "-P", "16", "-v", "4", apk]));

const activity = appId + ".MainActivity";
assert.equal(read(join(project, "app/src/main/java", ...appId.split("."), "MainActivity.kt")), mainActivityFor(appId));
const mapping = read(join(project, "app/build/outputs/mapping/universalRelease/mapping.txt"));
const activityHeader = `${activity} -> ${activity}:\n`;
const afterHeader = mapping.split(`\n${activityHeader}`);
assert.equal(afterHeader.length, 2, "Expected one MainActivity class in R8 mapping");
const activityMapping = afterHeader[1].split(/^\S.* -> .*:$/m, 1)[0];
const names = new Set(Array.from(activityMapping.matchAll(/\bvoid applySystemBarAppearance\(android\.content\.res\.Configuration\)(?::\d+(?::\d+)?)? -> (\S+)$/gm), (match) => match[1]));
assert.equal(names.size, 1, "Expected one packaged system-bar method in R8 mapping");
const [method] = names;
const descriptor = `L${appId.replaceAll(".", "/")}/MainActivity;`;
assert.ok(dex.some((name) => {
  const dump = command(join(tools, "dexdump"), [join(extracted, name)]);
  const klass = dump.split(/^Class #\d+/m).find((body) => body.match(/Class descriptor\s*:\s*'([^']+)'/)?.[1] === descriptor);
  if (!klass) return false;
  const members = Array.from(klass.matchAll(/\bname\s*:\s*'([^']+)'/g), (match) => match[1]);
  return members.includes(method) && members.includes("onConfigurationChanged");
}), "Mapped MainActivity missing from APK DEX");

const signing = spawnSync(join(tools, "apksigner"), ["verify", "--verbose", apk], { encoding: "utf8" });
const signerLog = `${signing.stdout ?? ""}${signing.stderr ?? ""}`;
writeFileSync(join(logs, "apksigner-verify.log"), signerLog);
if (signing.error || signing.signal) throw new Error("apksigner verification could not run", { cause: signing.error });
if (signing.status === 0) throw new Error("Signed artifact rejected by unsigned QA");
assert.ok(signing.status === 1 && /^DOES NOT VERIFY\r?$/m.test(signerLog)
  && /^ERROR: Missing META-INF\/MANIFEST\.MF\r?$/m.test(signerLog)
  && signerLog.match(/^ERROR:/gm)?.length === 1,
"APK signature verification failed without the expected unsigned determination. See logs/apksigner-verify.log");

const front = join(app, "dist");
const nativeBytes = readFileSync(join(extracted, nativeName));
const codegen = join(run, "target/aarch64-linux-android/release/build");
const codegenFiles = readdirSync(codegen, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.parentPath.endsWith("/tauri-codegen-assets"))
  .map((entry) => join(entry.parentPath, entry.name));

function packagedAsset(name: string, matches: (data: Buffer) => boolean): Buffer {
  const extension = name.includes(".") ? "." + name.split(".").pop() : "";
  for (const candidate of codegenFiles) {
    if (!candidate.endsWith(extension)) continue;
    const encoded = readFileSync(candidate);
    if (!encoded.length || !nativeBytes.includes(encoded)) continue;
    if (matches(encoded)) return encoded;
    let decoded: Buffer;
    try { decoded = brotliDecompressSync(encoded); } catch { continue; }
    if (matches(decoded)) return decoded;
  }
  throw new Error(`Expected ${name} bytes were not found in the APK ELF`);
}

function fixtureGuest() {
  const report = readJson(join(front, "template-build.json"));
  assert.equal(report.revision, source.appSourceSha);
  assert.equal(report.dirty, false);
  assert.equal(report.profile, "restricted-wasm-v1");
  const host = readFileSync(join(front, "host-data.js"));
  assert.equal(sha(host), report.files["host-data.js"]);
  const bytes = packagedAsset("host-data.js", (data) => host.equals(data));
  const packaged = JSON.parse(bytes.toString("utf8").trim().replace(/^export default /, "").replace(/;$/, ""));
  assert.equal(packaged.artifact.revision, report.revision);
  assert.equal(Buffer.byteLength(packaged.guest), report.guest["max-bytes"]);
  const digest = sha(packaged.guest);
  assert.equal(digest, report.guest.sha256);
  assert.equal(digest, packaged.artifact.sha256);
  return { packagedGuestSha256: digest, packagedHostDataSha256: sha(bytes) };
}

function pyloriGuest() {
  const assets = readdirSync(front, { recursive: true, withFileTypes: true });
  assert.ok(assets.every((entry) => entry.isDirectory() || entry.isFile()), "Pylori guest inputs must be regular files");
  const files = assets.filter((entry) => entry.isFile())
    .map((entry) => relative(front, join(entry.parentPath, entry.name))).sort();
  assert.ok(files.includes("index.html") && files.some((name) => /^assets\/[^/]+\.js$/.test(name)));
  // Tauri rewrites HTML when installing CSP nonce placeholders. It preserves
  // the Vite asset URLs and embeds the JS/CSS and other inputs byte for byte.
  const index = read(join(front, "index.html"));
  const assetUrls = (html: string) => [...html.matchAll(/\b(?:src|href)="(\/assets\/[^"\s]+)"/g)].map((match) => match[1]).sort();
  const urls = assetUrls(index);
  assert.ok(urls.some((url) => url.endsWith(".js")) && urls.every((url) => files.includes(url.slice(1))));
  const embeddedIndex = packagedAsset("index.html", (data) => {
    const html = data.toString("utf8");
    return html.includes('<div id="root">') && JSON.stringify(assetUrls(html)) === JSON.stringify(urls);
  });
  const packagedGuestFiles = Object.fromEntries(files.map((name) => {
    if (name === "index.html") return [name, sha(embeddedIndex)];
    const expected = readFileSync(join(front, name));
    return [name, sha(packagedAsset(name, (data) => expected.equals(data)))];
  }));
  return { packagedGuestSha256: sha(JSON.stringify(packagedGuestFiles)), packagedGuestFiles, stagedEntrySha256: sha(index) };
}

const guest = mode === "fixture" ? fixtureGuest() : pyloriGuest();
const configPath = join(app, "src-tauri/tauri.conf.json");
const lockPath = join(app, "src-tauri/Cargo.lock");

const guardLog = read(join(logs, "build.log"));
assert.ok(guardLog.includes("QA unsigned guard: all signing configurations null; only reviewed release metadata tasks allowed"));
const bytes = readFileSync(apk);
const product = join(run, "product");
mkdirSync(product);
const name = `itonami-${mode === "pylori" ? "pylori" : "osdk-react"}-arm64-v8a-release-unsigned.apk`;
copyFileSync(apk, join(product, name));
assert.ok(readFileSync(join(product, name)).equals(bytes));
const evidence = {
  applicationId: appId, versionName: version, versionCode: Number(versionCode),
  ...source, ...guest,
  host: {
    nativeLibrary: nativeName, nativeLibrarySha256: sha(nativeBytes),
    tauriConfigSha256: sha(readFileSync(configPath)), cargoLockSha256: sha(readFileSync(lockPath)),
  },
  toolVersions: readJson(join(run, "tool-versions.json")),
  invocation: {
    entry: ["pnpm", "run", "android:qa-unsigned-release", "<NEW_DIR>", "<SDK>", "<JDK>", "<RUSTUP_HOME>", "<RUSTUP_BIN>", "<PNPM_BIN>",
      ...(mode === "pylori" ? ["--pylori", "<APP_CHECKOUT>", source.appSourceSha, source.commonSha] : [])],
    android: ["pnpm", "exec", "tauri", "android", "build", "--apk", "--target", "aarch64", "--ci", "--", "--locked"],
  },
  ...(mode === "pylori" ? { operatorMode: "unset" } : {}),
  apk: name, apkSha256: sha(bytes), apkBytes: bytes.length, abi: "arm64-v8a", nativeLibraries: native,
  elfLoadAlignmentBytes: 16384, zipAlignment: "zipalign -c -P 16 -v 4 passed",
  manifest: { debuggable: false, testOnly: false, cleartext: false, internetPermission: false },
  signature: { status: "unsigned", apksignerExit: signing.status, reason: "Missing META-INF/MANIFEST.MF" },
};
const json = JSON.stringify(evidence, null, 2) + "\n";
writeFileSync(join(product, "evidence.json"), json);
process.stdout.write(json);
