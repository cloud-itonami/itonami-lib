import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { mainActivityFor, misalignedLoads } from "../../../../scripts/verify-apk.ts";

const run = process.argv[2];
const app = join(run, "fixture/app");
const project = join(app, "src-tauri/gen/android");
const qa = import.meta.dirname;
const logs = join(run, "logs");
const tools = join(run, "sdk/build-tools/36.1.0");
const readelf = join(process.env.NDK_HOME!, "toolchains/llvm/prebuilt/darwin-x86_64/bin/llvm-readelf");
const appId = "network.itonami.isco9999osdkreactfixture";
const version = "0.1.0";
const versionCode = "1000";
const nativeName = "libitonami_series_app_lib.so";
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const read = (path: string) => readFileSync(path, "utf8");
const command = (tool: string, args: string[]) => execFileSync(tool, args, { encoding: "utf8", maxBuffer: 64 << 20 });

const apkRoot = join(project, "app/build/outputs/apk");
const apkRelative = "universal/release/app-universal-release-unsigned.apk";
assert.deepEqual(readdirSync(apkRoot, { recursive: true }).filter((path) => /\.(apk|idsig)$/i.test(path)), [apkRelative]);
const apk = join(apkRoot, apkRelative);
const extracted = mkdtempSync(join(run, "tmp/apk-"));
const { native, dex }: { native: string[]; dex: string[] } = JSON.parse(command("/usr/bin/python3", ["-B", join(qa, "apk_contents.py"), apk, extracted]));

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
const report = JSON.parse(read(join(front, "template-build.json")));
assert.match(report.revision, /^[0-9a-f]{40}$/);
assert.equal(report.revision, process.env.ITONAMI_SOURCE_COMMIT);
assert.equal(report.dirty, false);
assert.equal(report.profile, "restricted-wasm-v1");
const host = readFileSync(join(front, "host-data.js"));
assert.equal(sha(host), report.files["host-data.js"]);
const nativeBytes = readFileSync(join(extracted, nativeName));
const codegen = join(run, "target/aarch64-linux-android/release/build");
const asset = readdirSync(codegen, { recursive: true }).filter((name) => name.includes("/tauri-codegen-assets/") && name.endsWith(".js")).find((name) => {
  const encoded = readFileSync(join(codegen, name));
  if (!nativeBytes.includes(encoded)) return false;
  if (host.equals(encoded)) return true;
  try { return host.equals(brotliDecompressSync(encoded)); } catch { return false; }
});
assert.ok(asset, "Expected host-data.js codegen asset was not found in the APK ELF");
const packaged = JSON.parse(host.toString("utf8").trim().replace(/^export default /, "").replace(/;$/, ""));
assert.equal(packaged.artifact.revision, report.revision);
assert.equal(Buffer.byteLength(packaged.guest), report.guest["max-bytes"]);
const guestSha256 = sha(packaged.guest);
assert.equal(guestSha256, report.guest.sha256);
assert.equal(guestSha256, packaged.artifact.sha256);

const guardLog = read(join(logs, "build.log"));
assert.ok(guardLog.includes("QA unsigned guard: all signing configurations null; only reviewed release metadata tasks allowed"));
const bytes = readFileSync(apk);
const product = join(run, "product");
mkdirSync(product);
const name = "itonami-osdk-react-arm64-v8a-release-unsigned.apk";
copyFileSync(apk, join(product, name));
assert.ok(readFileSync(join(product, name)).equals(bytes));
const evidence = {
  applicationId: appId, versionName: version, versionCode: Number(versionCode),
  appSourceSha: report.revision, commonSha: process.env.ITONAMI_SOURCE_COMMIT,
  packagedGuestSha256: guestSha256, packagedHostDataSha256: sha(host),
  apk: name, apkSha256: sha(bytes), apkBytes: bytes.length, abi: "arm64-v8a", nativeLibraries: native,
  elfLoadAlignmentBytes: 16384, zipAlignment: "zipalign -c -P 16 -v 4 passed",
  manifest: { debuggable: false, testOnly: false, cleartext: false, internetPermission: false },
  signature: { status: "unsigned", apksignerExit: signing.status, reason: "Missing META-INF/MANIFEST.MF" },
};
const json = JSON.stringify(evidence, null, 2) + "\n";
writeFileSync(join(product, "evidence.json"), json);
process.stdout.write(json);
