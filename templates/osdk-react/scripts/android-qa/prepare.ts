import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepareManifest } from "../../../../scripts/android-manifest.ts";
import { mainActivityFor } from "../../../../scripts/verify-apk.ts";

export const fixtureId = "network.itonami.isco9999osdkreactfixture";
const app = process.argv[2];
const tauri = join(app, "src-tauri");
const project = join(tauri, "gen/android");
const read = (file: string) => readFileSync(file, "utf8");

function replaceOnce(text: string, before: string, after: string) {
  assert.equal(text.split(before).length, 2, "Unexpected generated Android input: " + before);
  return text.replace(before, after);
}

const config = JSON.parse(read(join(tauri, "tauri.conf.json")));
assert.equal(config.identifier, fixtureId);
assert.equal(config.version, "0.1.0");
assert.match(read(join(project, "build.gradle.kts")), /^\s*classpath\("com\.android\.tools\.build:gradle:9\.3\.1"\)\s*$/m);
assert.match(read(join(project, "gradle/wrapper/gradle-wrapper.properties")),
  /^distributionUrl=https\\:\/\/services\.gradle\.org\/distributions\/gradle-9\.6\.1-bin\.zip$/m);

const build = join(project, "app/build.gradle.kts");
let buildText = read(build);
assert.doesNotMatch(buildText, /signingConfig/);
buildText = replaceOnce(buildText, "compileSdk = 37", 'compileSdk = 37\n    buildToolsVersion = "36.1.0"');
for (const profile of ["debug", "release"]) {
  const block = `getByName("${profile}") {`;
  buildText = replaceOnce(buildText, block, block + "\n            signingConfig = null");
}
const release = 'getByName("release") {\n            signingConfig = null';
buildText = replaceOnce(buildText, release, release + "\n            isDebuggable = false\n            isJniDebuggable = false");

const properties = join(project, "gradle.properties");
const propertiesText = replaceOnce(read(properties), "org.gradle.configuration-cache=true", "org.gradle.configuration-cache=false");
const tasks = readdirSync(join(project, "buildSrc/src/main"), { recursive: true }).filter((name) => name.endsWith("/BuildTask.kt"));
assert.equal(tasks.length, 1);
const task = join(project, "buildSrc/src/main", tasks[0]);
const taskText = read(task);
assert.match(taskText, /"""pnpm"""/);
const taskPatched = replaceOnce(taskText, 'listOf("tauri", "android", "android-studio-script")',
  'listOf("exec", "tauri", "android", "android-studio-script")');

const main = join(project, "app/src/main");
const manifest = join(main, "AndroidManifest.xml");
const manifestPatched = prepareManifest(read(manifest));
assert.equal(manifestPatched.split("android.permission.INTERNET").length, 2);
assert.match(manifestPatched, /<uses-permission android:name="android.permission.INTERNET" tools:node="remove"\s*\/>/);
const activity = join(main, "java", ...fixtureId.split("."), "MainActivity.kt");
assert.match(read(activity), /class MainActivity/);

// tauri:stage seeds the common lock. Add only the synthetic shell package
// before Cargo checks it in locked mode. The common dependency pins stay fixed.
const lock = join(tauri, "Cargo.lock");
const lockText = read(lock);
assert.doesNotMatch(lockText, /^name = "itonami-series-app"$/m);
const shellLock = `[[package]]
name = "itonami-series-app"
version = "0.1.0"
dependencies = [
 "itonami-series-build",
 "itonami-series-host",
 "tauri",
 "tauri-runtime-wry",
]

`;
const next = '[[package]]\nname = "itonami-series-build"';
const lockPatched = replaceOnce(lockText, next, shellLock + next);

writeFileSync(build, buildText);
writeFileSync(properties, propertiesText + "\nandroid.builder.sdkDownload=false\norg.gradle.workers.max=2\nkotlin.compiler.execution.strategy=in-process\n");
writeFileSync(task, taskPatched);
writeFileSync(manifest, manifestPatched);
writeFileSync(activity, mainActivityFor(fixtureId));
writeFileSync(lock, lockPatched);
console.log("Prepared synthetic fixture with AGP 9.3.1 and Gradle 9.6.1", fixtureId);
