# itonami-lib

The shared app of the Itonami classification-series repositories
(`cloud-itonami/app-itonami-cloud-itonami-<scheme>-<code>`). Each series
repository keeps only its identity and a thin shell, and pins this repository
by **commit SHA**. Everything else (the build, the view, the restricted host
and guest, the Android steps and the checks) lives here, once.

| Part | What it is |
| --- | --- |
| `@itonami/series-app` (repository root) | JS package with the `itonami-app` CLI, `scripts/`, the view in `src/`, the canonical runtimes in `vendor/` (pinned in `vendor/PINS.json`), the Android `android/MainActivity.kt`, the shell templates in `templates/shell/`, the per-repository checks in `test/app/` |
| `crates/itonami-series-host` | `run(ctx)` and the one read-only command `awai_host_info` |
| `crates/itonami-series-build` | the whole `build.rs`: app id from `tauri.conf.json`, the 16 KB page link arg on Android, Tauri's build step |
| `.github/workflows/app.yml` | reusable workflow (`pnpm install --frozen-lockfile && pnpm test` in `app/`) that series repositories call |
| `.github/workflows/app-host.yml` | reusable workflow: `cargo check --locked` of the Tauri host in `app/src-tauri` |
| [`templates/osdk-react/`](templates/osdk-react/) | offline React and OSDK starter for the restricted runtime and shared Tauri shell |
| `scripts/bump-series.ts` | opens one PR per series repository to move it to a new lib commit |

## How a series repository uses it

What stays in the repository:

- identity: `blueprint.edn`, `physics.edn`, `docs/samples/`, `app/package.json`
  (`itonami.id`, `itonami.title`, `itonami.source`, `itonami.runtime`, the lib
  pin), `app/src-tauri/tauri.conf.json`, `app/src-tauri/icons/`, `app/icon/app.svg`;
- the shell, the same in every repository: `app/src-tauri/Cargo.toml`,
  `build.rs` (1 line), `src/lib.rs` (3 lines), `src/main.rs`,
  `capabilities/main.json`, `app/.gitignore`, `app/README.md`, and
  `.github/workflows/app.yml` and `app-host.yml` (a few lines each that call
  this lib's workflows; `app-host.yml` runs on changes to `app/src-tauri/**`
  and the pins). Many series repositories have Actions disabled, so these do
  not run everywhere; that gap is covered by the Tatara move (Dev item 58);
- the lock files `app/pnpm-lock.yaml` and `app/src-tauri/Cargo.lock`,
  committed.

The pins, always a 40-hex commit (a tag can be moved, so it is only a name
for people):

```json
"devDependencies": { "@itonami/series-app": "github:cloud-itonami/itonami-lib#<sha>" }
```

```toml
itonami-series-build = { git = "https://github.com/cloud-itonami/itonami-lib", rev = "<sha>" }
itonami-series-host = { git = "https://github.com/cloud-itonami/itonami-lib", rev = "<sha>" }
```

```yaml
jobs:
  test:
    uses: cloud-itonami/itonami-lib/.github/workflows/app.yml@<sha>
```

No token is needed: the repository is public, and pnpm and cargo fetch it over
https. `tauri` stays pinned in the shell's `Cargo.toml` as `=3.0.0-alpha.6`,
the same as in `itonami-series-host`, because `generate_context!()` expands in
the repository's own crate. A bump changes both at once.


## On-device Foundry host (`@itonami/series-app/osdk-host`)

For the OSDK apps (`app-itonami-kaikei`, `-kokyaku`, `-kaisha`, `-mottai`, `-kumade`,
`-cloud-itonami-app`): the Foundry v2 API runs on the device, and yataverse.com stores only
ciphertext (decision 2026-12-06). Apps pin this repository by commit SHA, like the series apps.

```ts
import { InProcessFoundryHost, VIRTUAL_ORIGIN, createSnapshotPinner, loadOntologyModel, ontologyRidOf } from "@itonami/series-app/osdk-host";
const model = await loadOntologyModel(new URL("./ontology.json", import.meta.url), { id: "itonami-kumade" }); // WebView: parseOntologyIr(text, { id })
const host = new InProcessFoundryHost({ model, keyBytes, storeId });
const client = createClient(VIRTUAL_ORIGIN, ontologyRidOf(model.id), getToken, {}, host.fetchFn);
const { packId } = await createSnapshotPinner(host, keyBytes, { broker }).pin();
```

- Isomorphic: WebCrypto and `Uint8Array` only, so it runs in Node and in a Tauri/browser WebView
  (checked in Chromium). The IPLD codecs are its own and are tested byte for byte against
  yataverse's reference implementation in `vendor/yataverse/`.
- Rows are sealed with AES-256-GCM (unique nonces, AAD bound to app scope, store, ontology RID and
  definition digest); reads and actions never leave the virtual origin.
- `pin()` seals the whole snapshot again (object types and keys included) under an HKDF pack key,
  stores it as one DAG-CBOR block (CIDv1, the pack root) in a CARv1 and uploads it to
  `https://yataverse.com/awai-drive/v1/packs/<sha256>` through the canonical broker;
  `packOperations()` gives the descriptor entries. `restore(packId, anchor)` checks digest, CID,
  AEAD, store binding and the rollback anchor.

## Digital Twin Views (`@itonami/series-app/digital-twin-views`)

Zero-external-runtime-dependency visualization primitives packaging five Foundry/OSDK patterns
for any Itonami app (`app-itonami-yataverse`, `cloud-itonami/itonami`, Manimani Bots, Orca inline
visuals, Tauri WebView, and SSR): `ObjectExplorer` + `ObjectView`, `VertexGraph` (What-if toggles
and edge strengths), `SpatialMap` (schematic SVG with explicit disclaimer, region coverage grid,
and optional `realGeoPoints` contract for Deck.gl consumers), `QuiverMetrics` (bars, reference
lines, timeline, stacked progress), and `WorkshopSql` (zero-PII gate checklist + SQL notebook cells).
All HTML/SVG strings are strictly XSS-escaped, hrefs are allowlisted (`https://`, `/`, `#`), and
styles are scoped under `.itn-dt-*` supporting `auto`, `sumi-washi` (`AWAI-4700`), and `orca` tokens
without redefining `:root`. It also exports Palantir-compatible Earth Map / Object View / Vertex
Scenario contracts and self-hosted Yataverse basemap helpers (`YATAVERSE_PINNED_NATURAL_EARTH_MANIFEST`,
`validateYataverseBasemapManifest`, `resolveYataverseLayerUrl`, `haversineDistanceMeters`,
`isPointInBoundingBox`, `filterGeoPoints`, `filterGeoArcs`, `fromOsdkGeoObjects`,
`buildObjectViewFromOsdkRecord`, and `evaluateVertexScenarioImpact`) with zero external map APIs.
It also exports Cosmic Reference Frames (L0–L4), bitemporal window (`t_phys` × `t_ledger`),
geotemporal tracks, and scale-gated lazy LOD helpers (`COSMIC_SCALE_ORDER`,
`COSMIC_REFERENCE_FRAMES`, `quantizeEpochForScale`, `evaluateWithScaleLod`,
`isValidAtPhysicalTime`, `filterObjectsByPhysicalTime`, and `interpolateGeotemporalTrack`) so
inactive cosmic scales perform zero unnecessary computation or basemap preloading.
Phase 2 adds the same-origin `/ipfs/<cid>` cosmic catalog manifest contract
(`YataverseCosmicCatalogManifestContract`, `validateCosmicCatalogManifest`), scale-gated selector
(`selectCatalogsForActiveScale`), and bitemporal layer summarizer (`summarizeTemporalLayerAtTime`)
keeping observed outcomes and forecast hypotheses strictly separated with zero external catalog hosts.
Phase 3 adds hysteresis-guarded continuous zoom scale transitions
(`DEFAULT_CONTINUOUS_SCALE_THRESHOLDS`, `resolveScaleFromZoomSpan`), fail-closed public realtime
telemetry allowlist and freshness evaluators (`validateRealtimeFeedAllowlist`,
`evaluateRealtimeFreshness`, `RealtimeOntologyObject`), and the deterministic proposal-only
cosmic/realtime Vertex What-if evaluator (`evaluateCosmicVertexWhatIf`, always returning
`proposalOnly: true` and `grantsAuthority: false`).

```ts
import {
  fromOsdkRows,
  mountDigitalTwin,
  renderDigitalTwinStandaloneDocument,
  type DigitalTwinShellSpec,
} from "@itonami/series-app/digital-twin-views";

const spec: DigitalTwinShellSpec = {
  title: "Domain Twin",
  themePreset: "sumi-washi",
  tabs: [{ id: "objects", label: "Explorer", kind: "object-explorer", model: fromOsdkRows(rows) }],
};
const html = renderDigitalTwinStandaloneDocument(spec); // self-contained Orca / static export
const handle = mountDigitalTwin(container, spec); // interactive DOM hydration (React/vanilla)
```

## The CLI

Run in the repository's `app/` directory (`pnpm run …` maps to these):

- `itonami-app init [repo-root] [--repo <name>] [--lib-rev <sha>] [--no-icons] [--migrate]`:
  write the identity files and the shell. The name comes from `--repo`, else
  the git remote origin (never the directory name). `blueprint.edn` must exist
  (a repository with only `kotoba.app.edn` is not read). A re-run keeps the
  version, the runtime profile and the lib pin unless `--lib-rev` is given.
  `--migrate` removes the files the old copied template put under `app/`.
  `--lib-path <dir>` points at a local checkout (this lib's own tests only).
- `itonami-app build`: write `dist/` and `dist/release.json`.
- `itonami-app test`: build, then run this lib's checks of the repository
  (`test/app/`): build pins, `release.json` shape and commit, attribution,
  operator-console sample, `Cargo.lock` order, the shell files, the SHA pins and
  that the package id follows from the repository name.
- `itonami-app android`: build the debug APK (aarch64) and verify it. Needs
  the Android SDK (build-tools, NDK 27), JDK 21 and a Rust toolchain with
  `aarch64-linux-android`. Each run starts from a fresh `tauri android init`
  (`src-tauri/gen/android/` is not in git), requires `uiMode` in the
  manifest's `configChanges`, removes `android.permission.INTERNET`
  (`tools:node="remove"`; `tauri android dev` keeps it), writes this lib's
  `android/MainActivity.kt` with the package from `tauri.conf.json`, removes the
  old APK outputs, and builds with `nice -n 10` and `CARGO_BUILD_JOBS`
  (default 4).
- `itonami-app verify-apk <apk>`: the APK checks. Every `.so` LOAD segment is
  `Align 0x4000` (`llvm-readelf -lW`), `zipalign -c -P 16 -v 4` passes, no
  INTERNET permission, the package is the app id, and MainActivity is this
  lib's template (source digest, and its class and method in the dex). Any
  failure fails the build.

## Identity and the blueprint schema

The repository name is the source of identity. The package id is
`network.itonami.<slug>` from the name alone (`isco-2423` → `isco2423`,
`cofog-03.2` → `cofog032`); neither the edition nor the level of the
classification is part of it, so correcting a blueprint never changes the id
the Store catalog matches on. The lib's tests pin this.

`blueprint.edn` holds exactly one classification key; the key carries the
edition and the code's shape gives the level:

| Key | Edition | Levels by shape |
| --- | --- | --- |
| `:itonami.blueprint/isic-rev4`, `:itonami.blueprint/isic-rev5` | ISIC Rev.4 / Rev.5 | section (A–U), division (2), group (3), class (4) |
| `:itonami.blueprint/isco-08` | ISCO-08 | major (1), sub-major (2), minor (3), unit group (4) |
| `:itonami.blueprint/jsic-code` | JSIC | division (A–T), major group (2), group (3), industry (4) |
| `:itonami.blueprint/cofog` | COFOG | division (`03`), group (`03.2`), class (`03.2.1`) |
| `:itonami.blueprint/unspsc-segment` | UNSPSC | segment (2) |

The value is the code as a string and must equal the code in the repository
name. A new app (one that is not in `scripts/trusted-page-v1-existing.txt`)
may not name a deprecated SPDX id in `:itonami.blueprint/license` (for
example `AGPL-3.0`; use `AGPL-3.0-only` or `AGPL-3.0-or-later`).

## Attribution

`scripts/attribution.ts` is the one place the source lines live, chosen by
the classification key: ISCO-08 (Legal's final ILO wording) and UNSPSC (source
and trademark). The app shows them in "この app について" with the repository's
own code. No ILO logo, no UNDP emblem, and for UNSPSC one code and its name per
app: the lib holds no named list of codes. ISIC, JSIC and COFOG lines are added
here after Legal has given them.

## Runtime profiles (KOTOBA-159)

- `restricted-wasm-v1` for every new app (`itonami-app init` writes it). The
  page is a trusted host with the canonical runtime from
  `vendor/restricted-wasm-v1/` (see `vendor/PINS.json`); the guest is verified against
  the digest and source commit pinned at build time and mounted in an
  opaque-origin sandbox. The build needs the source commit (a git checkout, or
  `ITONAMI_SOURCE_COMMIT`).
- `trusted-page-v1` only for the existing apps listed in
  `scripts/trusted-page-v1-existing.txt`, and only through 2027-03-31 (UTC).
  That list is also the one test of "existing".

### Client runtime declarations

`itonami-app init` writes `app/app-descriptor.json` when the app has none: for a
new app, on a re-run and with `--migrate`. It never rewrites one that is there.
Keep it under source control. The build checks its profile, entry, state and
workers against the series app and includes its hash in `release.json`.
`itonami-app build` still accepts an app without the file (`operations: []`);
`itonami-app test` does not.

An existing app gets the file when it moves to a lib commit that has this rule.
`scripts/bump-series.ts` runs `init` for each repository it is given, so no
separate change per app is needed: the descriptor arrives with the next move
(see "Moving the series to a new lib commit").

Restricted descriptors with operations require `itonami.requestedCapabilities`
and the app's served origins in `itonami.appOrigins` in `app/package.json`.
They also require `app/disclosures.json` with schema
`awai.app.privacy-disclosure.v1`, `provider`, `country` and
`privacyPolicyUrl`. Supply `foreignInfoUrl` for providers outside Japan.
The host passes the app name, provider and privacy policy to the canonical
consent broker. The series viewer has no host-approved operations.

Downstream builders can import `validateClientRuntime` from
`@itonami/series-app/build`. It rejects invalid descriptors or undeclared
or wildcard connect sources and returns the canonical `connect-src` directive.

## Forms in a restricted-wasm-v1 guest

The guest sandbox is `allow-scripts` only (no `allow-forms`), so a form's
`submit` event never fires. Use `bindForm` from `src/form.js`
(`import { bindForm } from "@itonami/series-app/form"`; the restricted build
inlines it into the guest script):

```js
bindForm(form, onSubmit) // → unbind()
// onSubmit(values, form): values is a plain object of the form's named, enabled fields
```

- Submit controls in the form (a button of type submit or with no type, an
  input of type submit) become `type="button"` with `data-submit`; a click on
  any `[data-submit]` control runs `onSubmit`. Write new forms with
  `<button type="button" data-submit>`.
- Enter in a single-line `<input>` runs the same handler (keydown). Never in a
  `<textarea>`, and never during IME composition (`isComposing` or keyCode 229).
- Both call `preventDefault`, so nothing navigates.
- Native validation stays: `form.reportValidity()` (else `checkValidity()`)
  must pass first.
- Values: the shape follows from the form's structure, never from what is
  checked. A name held by more than one enabled, non-button control is always
  an array (`[]`, `["x"]`, `["x", "y"]`): checkboxes give their checked
  values, other fields their values. A lone checkbox is a boolean; a radio
  group is the checked value or `null`; a multiple select is always an array;
  any other lone field is its string. Buttons, file inputs and disabled fields
  are left out.
- Sending the values anywhere goes through the broker operation; that is the
  caller's job.

The restricted build refuses a guest that relies on a submit event (a submit
listener, `onsubmit=`, `requestSubmit()`, `form.submit()`, or a type=submit
control). `test/form-browser.test.ts` checks click, Enter, IME Enter and
validation in headless Chrome inside a `sandbox="allow-scripts"` iframe.

## release.json

`dist/release.json` (`awai.app.artifact.v1`) pins every source and output
file by SHA-256 and records `source_commit` (the 40-hex `git rev-parse HEAD`
of the repository) and `dirty` (`git status --porcelain` not empty). Without
git, `ITONAMI_SOURCE_COMMIT` / `ITONAMI_SOURCE_DIRTY` give them, else both are
`null`. The Store catalog reads this file, so its shape is tested and every
change to it is announced in `CHANGELOG.md` first.

A worker's scratch directory inside the checkout makes the build `dirty`. Keep
it outside the repository, or add it to `.git/info/exclude` before building.

## Feature parity rule

Every KOTOBA-159 migration PR and every itonami-lib move PR carries a feature
parity table in its body (Decision, 2026-11-22): what the app could do before,
and what it can do after. Fill it in from the code and a hands-on run of both
builds, not from memory. If even one feature is lost or degraded, do not
merge. Mark features that exist only on Android or only on the web. The
template is `templates/parity-table.md`; `scripts/bump-series.ts` puts it in
every PR it opens and opens the PR as a draft until the table is filled. A deliberate loss
needs a documented exception line (what was reduced, why, who decided, the date)
in the PR body and the app's README.

## Moving repositories to a new lib commit

`scripts/bump-series.ts --lib <sha> --repos <file> --results <tsv>` opens one
PR per repository. It writes the new SHA into the three pins, regenerates both
lock files, re-runs `itonami-app init`, refuses when `itonami.id` or the
`tauri.conf.json` identifier changes, runs `pnpm install --frozen-lockfile && pnpm test`, and records
each result in the TSV. Only repositories whose tests pass get a PR, opened
as a draft with the feature parity table to fill in. A
repository left on an older commit keeps working: its own lock files fix it.

## Developing the lib

`pnpm install --frozen-lockfile && pnpm test` runs the lib's tests, end-to-end checks on fixture apps
made by `itonami-app init --lib-path`, and `scripts/check-public.ts`, which
fails on any secret, internal host or machine path in a tracked file.
`cargo test --workspace` tests the crates.

### Series ontology and offline views

`pnpm generate:sdk` compiles `ontology/series.ts` and generates the typed
`SeriesAppRecord` and `SeriesConsoleView` SDK. `pnpm typecheck` checks the
ontology, generator and client adapter. `pnpm build` emits the installable
JavaScript CLI and SDK.

`@itonami/series-app/view` exposes `seriesScreen`, `seriesPanelTree` and
`executeSeriesOp` for the local Semantic UI. The three read-only operations
select a view tab, read the descriptor and source metadata, or read the
bundled operator-console sample. Requests include `actor.kind` and the
target object API name. The screen reports its readiness in `screen/status`.
The console records carry `dataMode: "sample"` for agent consumers and the
panel identifies the source sample for people. The app descriptor keeps its
external communication operations empty.

Both viewers retain applied and rejected operation audits for the current
session. Rejections carry a reason, the rejected field, and the actor,
operation, requested target, expected target, and screen context. The trusted
viewer saves the selected tab after a successful selection and keeps the
audit history in memory.

`@itonami/series-app/osdk` exposes a read-only host adapter for an explicitly
configured ontology and authentication provider. The browser viewer and
restricted guest run entirely on bundled data.


Phase 4 (AWAI-4799) adds Sub-Earth L-1..L-4 reference frames, unified cosmic-to-sub-earth zoom hysteresis,
strict frustum LOD tile selection, Street View PII gate, object ontology BFS, and compliance what-if to
@itonami/series-app/digital-twin-views. See src/digital-twin-views/sub-earth.ts.

Phase 5 (AWAI-5043) adds 14-band seamless continuous scale curves (L4..L-4 with 6 bridge bands), 
dynamic urban/mobility ontology SDK with fail-closed privacy validators and compound what-if analysis to
@itonami/series-app/digital-twin-views. See src/digital-twin-views/seamless-mobility.ts.

Phase 6 (AWAI-5106) adds public-photo BIM element validation, 9-domain building lifecycle contracts,
official 13-digit NTA corporate-number check-digit and natural-person PII validators, 3-tier E2EE
contract visibility boundaries, single-building lazy BIM LOD planning, and proposal-only compound
building what-if analysis to `@itonami/series-app/digital-twin-views`. See
`src/digital-twin-views/building-bim-lifecycle.ts`.

Phase 7 adds the global spatial router and multi-jurisdiction building BIM SDK across 6 flagship
world cities (Tokyo, New York City, London, Paris, Singapore, Sydney) plus a 195-country fallback,
ISO 17442 GLEIF LEI MOD-97-10 and national corporate registry check-digit validators (JP NTA,
US SEC CIK, UK Companies House, FR INSEE SIREN Luhn, SG ACRA UEN, AU ABN MOD-89), a 7-jurisdiction
statutory crosswalk (`ISO-19650 / IFC-4.3 / Brick / UNSPSC-v26`), strict zero-waste lazy LOD route
planning, and proposal-only global building what-if analysis to `@itonami/series-app/digital-twin-views`.
See `src/digital-twin-views/global-building-twin.ts`.


## Licence

AGPL-3.0-or-later, the licence of the series apps. See `LICENSE`.

The encrypted records of a person (`./user-graph`, `./user-graph/sdk`) and the files they need are
also under Apache-2.0: take whichever of the two you want. Each of these files says so in its first
line. What is built from them is under both too: `dist/src/user-graph/engine.js` and the client in
`dist/.generated/user-graph-sdk`. See `LICENSE-APACHE`.
Everything else is only under AGPL-3.0-or-later.
