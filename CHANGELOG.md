# Changelog

Every entry names any change to the shape of `dist/release.json` (the Store
catalog, awai-os `series-catalog.py`, reads it; tell Itonami before such a
change lands).

## Unreleased

- `itonami-app pins` (and `scripts/pins.ts`, which needs no install) compares the seven places that pin
  this lib: package.json, both crates in Cargo.toml, both lock files, both workflows. A branch, a tag, a
  short or upper-case commit, a missing pin or one place on another commit is refused. `itonami-app test`
  runs it before the build, and the reusable workflows run it before `pnpm install` (AWAI-4201).
- `itonami-app init` writes `app/app-descriptor.json` for an existing app too (a re-run or
  `--migrate`), when the app has none. `itonami-app test` now fails for an app without the file, so
  every app that moves to this lib commit has it under source control (AWAI-4160).
- `itonami-app test` works again in an installed app: two of its checks looked for files below `dist/` that
  the package does not have there, so it failed in every app since the package ships compiled files.
- `@itonami/series-app/osdk-host`: the on-device Foundry v2 host and its encrypted pins on
  yataverse.com, shared by the OSDK apps (kaikei, kokyaku, kaisha, mottai, kumade,
  cloud-itonami-app). `InProcessFoundryHost` takes any compiled `@osdk/maker` ontology
  (`loadOntologyModel` in Node, `parseOntologyIr` anywhere), runs in Node and in a WebView
  (WebCrypto, no Buffer), enforces closed `oneOf` lists and integer/long/double types, and takes an
  optional `guard` (for example `assertNoPlaintextPiiEgress`). `createSnapshotPinner` seals the
  whole store into one encrypted DAG-CBOR block in a CARv1 and pins it with the Drive pack
  protocol (`awai.fs` upload/download, each-operation consent). `vendor/yataverse/` holds
  yataverse's codecs and pack client at c171fd92 (`PROVENANCE.json`) as the test reference.
  Actions may use add, modify and add-or-modify rules (`addOrModifyObjectRuleV2`: an unknown key
  creates the object under that key), and list parameters (`stringList`, arrays) are type-checked.

release.json shape: unchanged.

## v0.1.3 (2026-11-22)

- restricted-wasm-v1 runtime: kotoba-lang/kotoba PR #1372 (KOTOBA-968,
  KOTOBA-159 runtime PR 1), main 715b8e5f5caadbc9aee9c04c1b2471006ffcf666;
  `kotoba-client-runtime.js` sha256 3e2bc61e8ce544d4cc12fbf7f893be4f7f0367be00e2e3d4ebdee5c3bb410367,
  `kotoba-client-consent.css` sha256 c76ed61a1a59cc1d84f9ec19afd9f49562df6c28a4c6078ccfb7dec8f34240bb
  (replaces #1367). It carries Legal's one-time wording. trusted-page-v1 apps keep 4463ae79.
- host-local storage stays unused until KOTOBA-972 (Tauri Android host
  evidence) is recorded: `HOST_LOCAL_ALLOWED = false`; the build refuses a
  descriptor with `host-local` or a host-local body, and a test keeps the
  host from opening a host-local channel.

release.json shape: unchanged (`runtimePins` of a restricted app names the new revision and digests).

## v0.1.2 (2026-11-22)

- `formValues` (and so `bindForm`'s values): the shape follows from the form's
  structure. A name held by more than one enabled, non-button control is
  always an array, so two same-name checkboxes with one checked give `["x"]`,
  not `"x"` (found by Itonami in 7ac52696); repeated text names follow the
  same rule. A lone checkbox stays a boolean, a radio group a value or `null`,
  a multiple select an array. The restricted guest CSP hash changes.

release.json shape: unchanged.

## v0.1.1 (2026-11-22)

- Reusable workflow `.github/workflows/app-host.yml`: `cargo check --locked` of
  the host in `app/src-tauri` (a review on isco-2423#17: the old per-repository
  `app-host.yml` was the only host compile). `itonami-app init` writes the
  caller `app-host.yml` (on changes to `app/src-tauri/**` and the pins) next to
  `app.yml`, and no longer deletes it on `--migrate`.
- `bindForm(form, onSubmit)` in `src/form.js` (export `@itonami/series-app/form`)
  for forms in the restricted-wasm-v1 guest, where a submit event never fires;
  inlined into the guest script (the restricted CSP hash changes). The
  restricted build refuses guest code that relies on a submit event.

release.json shape: unchanged.

## v0.1.0 (2026-11-22)

First release, made from the series template of
`cloud-itonami/app-itonami-cloud-itonami-isco-2423` at `134c9e7b`.

- JS package `@itonami/series-app` with the `itonami-app` CLI (`init`,
  `build`, `test`, `android`, `verify-apk`); `init` replaces `scripts/scaffold.mjs`
  and `android` replaces `scripts/android-apk.sh`.
- Rust crates `itonami-series-host` (`run(ctx)`, `awai_host_info`) and
  `itonami-series-build` (app id, 16 KB page link arg, Tauri build).
- The host's `awai_host_info` takes the app id from the generated context's
  config (the same `tauri.conf.json` identifier as before).
- Attribution lines in one place (`scripts/attribution.mjs`), keyed by the
  classification key: ISCO-08 (unchanged wording) and, new, UNSPSC.
- New-app checks: no deprecated SPDX id.
- `init` names `@tauri-apps/cli` in the app's devDependencies at the lib's pin.
- `verify-apk`: 16 KB LOAD alignment, zipalign, no INTERNET, package, MainActivity.
- `data.js` / guest data: `identity` gains `classificationKey` and `attribution`.

release.json shape: unchanged (`schema`, `id`, `source`, `version`, `tauri`,
`profile`, `runtimePins`, `sources`, `files`, `guest` for restricted-wasm-v1,
`source_commit`, `dirty`).
