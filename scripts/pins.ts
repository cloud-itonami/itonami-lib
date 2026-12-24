#!/usr/bin/env node
// The seven places where a series repository names the commit of this lib, read
// as text and compared before any dependency is fetched (AWAI-4201, SG-7 §9).
//
//   node scripts/pins.ts [repo-root]     exit 0 when all seven agree, 1 otherwise
//
// It imports only Node's own modules, runs nothing, and writes nothing, so a
// workflow can run it from a checkout of this one file before `pnpm install`.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LIB = "cloud-itonami/itonami-lib";
const GIT = `https://github.com/${LIB}`;
const SHA = /^[0-9a-f]{40}$/;
const CRATES = ["itonami-series-build", "itonami-series-host"];

export const PIN_FILES = {
  npm: "app/package.json",
  cargo: "app/src-tauri/Cargo.toml",
  pnpmLock: "app/pnpm-lock.yaml",
  cargoLock: "app/src-tauri/Cargo.lock",
  app: ".github/workflows/app.yml",
  host: ".github/workflows/app-host.yml",
};

/** Text without `#` comment lines: a pin in a comment is not in effect. */
const effective = (text) => text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
const only = (list) => [...new Set(list)];

/** Why a ref is not a commit of the lib, or null. */
function refProblem(ref) {
  if (SHA.test(ref)) return null;
  if (/^[0-9a-f]{40}$/i.test(ref)) return "has upper-case letters";
  if (/^[0-9a-f]{7,39}$/i.test(ref)) return "is a short commit";
  return "is a branch or a tag, not a commit";
}

/** Each place's ref, or the reason it has none. `files` maps PIN_FILES keys to text (null: no file). */
export function readPins(files) {
  const pins = [];
  const add = (place, refs, missing) => {
    const found = only(refs);
    if (found.length === 0) pins.push({ place, ref: null, problem: missing });
    else if (found.length > 1) pins.push({ place, ref: null, problem: `names ${found.length} different commits: ${found.join(", ")}` });
    else pins.push({ place, ref: found[0], problem: refProblem(found[0]) });
  };
  const text = (key) => (files[key] === null || files[key] === undefined ? null : key === "npm" ? files[key] : effective(files[key]));
  const noFile = (key) => `${PIN_FILES[key]} is missing`;

  let pkg = {};
  let bad = files.npm === null || files.npm === undefined ? noFile("npm") : null;
  if (!bad) try { pkg = JSON.parse(files.npm) ?? {}; } catch { bad = `${PIN_FILES.npm} is not JSON`; }
  const specs = ["dependencies", "devDependencies", "optionalDependencies"].map((k) => pkg[k]?.["@itonami/series-app"]).filter((v) => v !== undefined);
  const prefix = `github:${LIB}#`;
  const foreign = specs.find((s) => typeof s !== "string" || !s.startsWith(prefix));
  if (bad === null && foreign !== undefined) bad = `depends on ${JSON.stringify(foreign)}, not ${prefix}<commit>`;
  add("package.json @itonami/series-app", bad ? [] : specs.map((s) => s.slice(prefix.length)), bad ?? "@itonami/series-app is missing");

  const cargo = text("cargo");
  for (const crate of CRATES) {
    const lines = (cargo ?? "").split("\n").filter((l) => new RegExp(`^\\s*"?${crate}"?\\s*[=.]`).test(l));
    const refs = [];
    let why = cargo === null ? noFile("cargo") : `${crate} is missing`;
    for (const line of lines) {
      const git = /\bgit\s*=\s*"([^"]*)"/.exec(line)?.[1];
      const rev = /\brev\s*=\s*"([^"]*)"/.exec(line)?.[1];
      const moving = /\b(branch|tag)\s*=/.exec(line)?.[1];
      if (moving) why = `${crate} is pinned by a ${moving}`;
      else if (git !== GIT) why = `${crate} does not come from ${GIT}`;
      else if (rev === undefined) why = `${crate} has no rev`;
      else { refs.push(rev); continue; }
      refs.length = 0;
      break;
    }
    add(`Cargo.toml ${crate}`, refs, why);
  }

  const lock = text("pnpmLock");
  const tarballs = lock === null ? [] : [...lock.matchAll(/https:\/\/codeload\.github\.com\/([^/\s]+\/[^/\s]+)\/tar\.gz\/([^\s'"(){},]+)/g)].filter((m) => m[1].toLowerCase() === LIB).map((m) => m[2]);
  const importer = lock === null ? null : /^ {6}'@itonami\/series-app':\n {8}specifier: (\S+)\n {8}version: (\S+)/m.exec(lock);
  const resolved = importer?.[2].replace(/\(.*$/, "");
  const at = `https://codeload.github.com/${LIB}/tar.gz/`;
  const lockRefs = importer && importer[1].startsWith(prefix) && resolved.startsWith(at) ? [importer[1].slice(prefix.length), resolved.slice(at.length), ...tarballs] : [];
  add("pnpm-lock.yaml @itonami/series-app", lockRefs, lock === null ? noFile("pnpmLock") : `@itonami/series-app does not resolve to ${at}<commit>`);

  const cargoLock = text("cargoLock");
  const packages = (cargoLock ?? "").split(/^\[\[package\]\]$/m).slice(1);
  const lockRevs = [];
  let lockWhy = cargoLock === null ? noFile("cargoLock") : null;
  for (const crate of CRATES) {
    const own = packages.filter((p) => new RegExp(`^name = "${crate}"$`, "m").test(p));
    if (own.length === 0) lockWhy ??= `${crate} is missing`;
    for (const p of own) {
      const source = /^source = "([^"]*)"$/m.exec(p)?.[1] ?? "";
      const m = source.startsWith(`git+${GIT}?rev=`) ? /\?rev=([^#]+)#(.+)$/.exec(source) : null;
      if (m) lockRevs.push(m[1], m[2]);
      else lockWhy ??= `${crate} is not locked to a rev of ${GIT}`;
    }
  }
  add("Cargo.lock series crates", lockWhy ? [] : lockRevs, lockWhy);

  for (const [key, name] of [["app", "app.yml"], ["host", "app-host.yml"]]) {
    const yml = text(key);
    const uses = yml === null ? [] : [...yml.matchAll(/^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)/gm)].map((m) => m[1]).filter((u) => u.toLowerCase().startsWith(`${LIB}/`));
    const call = `${LIB}/.github/workflows/${name}@`;
    const own = uses.some((u) => u.startsWith(call));
    add(`workflow ${name}`, own ? uses.map((u) => u.split("@")[1] ?? "") : [], yml === null ? noFile(key) : `does not call ${call}<commit>`);
  }
  return pins;
}

/** `{ rev, pins, problems }`: rev is the one commit, or null when any place is wrong. */
export function comparePins(files) {
  const pins = readPins(files);
  const problems = pins.filter((p) => p.problem).map((p) => `${p.place}: ${p.ref === null ? "" : `${JSON.stringify(p.ref)} `}${p.problem}`);
  const good = pins.filter((p) => !p.problem);
  if (only(good.map((p) => p.ref)).length > 1) problems.push(`the places name different commits:\n${good.map((p) => `    ${p.ref}  ${p.place}`).join("\n")}`);
  return { rev: problems.length ? null : good[0].ref, pins, problems };
}

export function readPinFiles(repoRoot) {
  return Object.fromEntries(Object.entries(PIN_FILES).map(([key, path]) => {
    const file = join(repoRoot, path);
    return [key, existsSync(file) ? readFileSync(file, "utf8") : null];
  }));
}

/** The one commit a series repository pins, or an error that names every wrong place. */
export function checkPins(repoRoot) {
  const { rev, problems } = comparePins(readPinFiles(repoRoot));
  if (problems.length) throw new Error(`the pins of ${LIB} do not agree:\n  ${problems.join("\n  ")}\nre-run itonami-app init --lib-rev <commit> and both lock files`);
  return rev;
}

/** This lib's own fixtures depend on a local checkout (`file:`) and have no commit to compare. */
export function isLocalFixture(repoRoot) {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, PIN_FILES.npm), "utf8"));
    return String(pkg.devDependencies?.["@itonami/series-app"] ?? "").startsWith("file:");
  } catch {
    return false;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(`all seven places pin ${LIB} at ${checkPins(resolve(process.argv[2] ?? "."))}`);
  } catch (error) {
    console.error(`pins: ${error.message}`);
    process.exitCode = 1;
  }
}
