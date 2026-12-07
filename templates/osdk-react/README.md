# Itonami OSDK React template

Use this starter from `templates/osdk-react` for an offline review workflow. It
generates a typed action from the local ontology definition using Maker and
the OSDK generator, and exercises the action with the real OSDK React hook
and an in-memory transport. The mock handles the metadata request,
`VALIDATE_ONLY`, and `VALIDATE_AND_EXECUTE`. The preview snapshots the
validated parameters. Cancel discards them, and confirmation consumes the
snapshot once. The mock begins with empty state on each load.

## Build and preview

Use Node 22.18 or later and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
pnpm run build
pnpm run preview
```

The built `dist/` is the web and Tauri frontend. Open the URL from the preview
command in a browser supporting native modal dialogs. The preview host serves
local assets. Dependencies are needed for the initial package install. The
generated ontology, SDK and Vite output are reproducible build inputs or
outputs and are excluded from version control.

The build checks the package and source policy before generating the SDK.
Vite also checks the policy and requires a single classic script and a single
stylesheet. The emitted artifact contains the existing verified restricted
runtime and broker, an opaque-origin iframe with `allow-scripts`, and a guest
document pinned by digest and exact script and style hashes. The broker's
operation list is empty. Preserve these defaults when extending the template
until a host-owned operation has separate approval.

Use imports from specific OSDK component subpaths. This default uses the
theme provider with local CSS tokens. The bundle gate checks rendered modules
for viewers and enforces 800 KiB of raw JS, 48 KiB of raw CSS, and 225 KiB of
combined gzip. The build emits exact byte counts and digests in
`dist/template-build.json`.

## Stage the shared Tauri shell

From the template directory, build first and stage into a fresh directory.
The stage command verifies the artifact digests and installs the same
restricted CSP in the shared Tauri v3 shell.

```sh
pnpm run build
pnpm run tauri:stage "/absolute/path/to/new-fixture"
```

Run the template's `node_modules/.bin/tauri build --no-bundle` from the staged
fixture's `app/` directory. The fixture uses the shared host and its existing
versions. The existing Android manifest preparation and APK verification
tools live in the library's `scripts/` directory.

To run from a separate build directory, copy this template and set
`ITONAMI_LIB_ROOT` to the absolute path of the matching library checkout. The
build uses its vendor pins, shell and Git revision. If using a library archive,
also set `ITONAMI_SOURCE_COMMIT` and `ITONAMI_SOURCE_DIRTY` to the provenance
of that archive.

## Build an unsigned Android release APK for synthetic QA

This opt-in command builds unsigned, arm64-v8a release APKs for Itonami item
659 (`e14242`). It defaults to the shared ISCO 9999 review fixture. The same
entry accepts a separately pinned Pylori QA input. Run it on Apple Silicon
macOS with `sandbox-exec`, Xcode Command Line Tools (including
`/usr/bin/python3`), Node 24 and standalone pnpm
10.17.1. Install JDK 21, Android SDK Platform 36 and Build-Tools 36.0.0 for
the Tauri Android library, Android SDK Platform 37.0 revision 2 and
Build-Tools 36.1.0 for the app and APK verification, NDK 27.0.12077973,
SDK licenses, and Rust 1.95.0 with the
`aarch64-linux-android` target ahead of time. The entry checks the locked Tauri
CLI 3.0.0-alpha.6 and its generated AGP 9.3.1 and Gradle 9.6.1. It needs access
to public package registries and Gradle distributions for cold dependency
staging. Its resource gate must cover the full run, including dependency
downloads, web and native builds, and APK verification.

Put Node 24 and pnpm 10.17.1 on `PATH`. From a clean, committed common checkout,
set these paths to installed tools and a new output directory on directly
mounted APFS. The output directory's parent must exist. Use a fresh directory
for each run.

```sh
cd templates/osdk-react
pnpm run android:qa-unsigned-release \
  "$QA_RUN_DIR" "$ANDROID_SDK_DIR" "$JDK21_HOME" \
  "$RUSTUP_TOOLCHAINS_HOME" "$RUSTUP_BIN" "$PNPM_BIN"
```

All six paths are absolute. `RUSTUP_TOOLCHAINS_HOME` is the rustup home with
`toolchains/1.95.0-aarch64-apple-darwin` and `RUSTUP_BIN` names the `rustup`
executable. `PNPM_BIN` names the standalone `pnpm` executable. The command
exports the common commit, builds and stages the existing restricted template
in the run directory, initializes a fresh Android project, and uses
`pnpm exec tauri android build --apk --target aarch64 --ci -- --locked`.
Cargo, rustup settings, Gradle, Android user, Java, pnpm and temporary paths
belong to this run. The installed Rust toolchain is mounted read-only in the
isolated rustup home. Both SDK platforms and Build-Tools revisions are exposed
read-only in the isolated SDK, and the report records their revisions.
Cargo first fetches the full locked dependency set into the run's cache,
including macOS host dependencies used during Android cross-compilation.
Cargo then runs offline for the locked Tauri build.
The build sandbox excludes user data and signing tools and exposes a refusing
`adb` stub. The Gradle guard from App Build item 717 (`e11596`) requires null
signing configs and checks the task graph before tasks run. Its exceptions
match only the reviewed release metadata task paths and AGP classes. The Node
allowlist names only the executable used by the run.

### Pylori inputs for Kanji 652 and App Build 661

Use a clean Pylori checkout at the exact approved head of Pylori PR #1 and a
clean common checkout at the separately selected commit. Set `PYLORI_SHA`
and `COMMON_SHA` to their full commit IDs. Use an authenticated `gh` session
to check both commits and tree IDs against GitHub and confirm the Pylori PR
head. Authentication happens before the build environment is cleared. The
run reads the committed blobs directly and stages only the app build inputs.

```sh
# Run from templates/osdk-react in the selected common checkout.
unset VITE_PYLORI_OPERATOR_MODE
pnpm run android:qa-unsigned-release \
  "$QA_RUN_DIR" "$ANDROID_SDK_DIR" "$JDK21_HOME" \
  "$RUSTUP_TOOLCHAINS_HOME" "$RUSTUP_BIN" "$PNPM_BIN" \
  --pylori "$PYLORI_CHECKOUT" "$PYLORI_SHA" "$COMMON_SHA"
```

`PYLORI_CHECKOUT` is the absolute checkout root. The entry rejects a set
operator variable, including an empty value, and excludes `.env` inputs. It
uses Pylori's frozen pnpm dependencies, `osdk:all`, Vite build, native host,
Cargo lock, and Tauri configuration with the common Tauri CLI and Android
preparation. Pylori PR #1 candidate
`b50077632a9e8ef038773e731810b8049ca19654` supplies package
`network.itonami.pylori`, version `0.1.0` (`1000`), and `libpylori_lib.so`.
The expected verified output is
`$QA_RUN_DIR/product/itonami-pylori-arm64-v8a-release-unsigned.apk` with
`$QA_RUN_DIR/product/evidence.json`. Kanji records the selected common pin and
approved Pylori revision, App Build owns the separately admitted APK run, and
App QA 660 owns signed-host and product acceptance.

`product/evidence.json` accompanies the verified APK. It records package
`network.itonami.isco9999osdkreactfixture`, version `0.1.0` (`1000`), the
synthetic app source SHA and common SHA (the same commit for this template),
and the guest SHA-256 read back from Tauri's embedded host data in the packaged
ELF. Pylori instead records the independently resolved app and common
commits and trees. Its guest digest covers the sorted JSON map of packaged
Vite asset paths and SHA-256 hashes, including the packaged HTML entry after
Tauri's CSP transformation. The verifier compares the entry's asset URLs
with the staged Vite entry and verifies the remaining asset bytes against the
Vite output. The report also contains the tool versions, invocation, APK
SHA-256 and byte count, arm64-v8a ABI, ELF LOAD and
ZIP 16 KiB checks, and the non-debuggable, non-test, offline manifest. Logs
include the Gradle guard, manifest, ELF, `zipalign` and signing readbacks.
The verifier checks ZIP structure and CRC, rejects APK Signing Blocks and JAR
signing entries, then invokes build-tools `apksigner verify --verbose` with an
isolated environment. Only exit 1 with `DOES NOT VERIFY` and the expected
missing `META-INF/MANIFEST.MF` diagnostic qualifies as unsigned. Signed APKs,
malformed artifacts and verifier failures stop before a verified product is
published. A successful run produces both the APK and `evidence.json`.

This command is scoped to unsigned synthetic QA. The standard
`:android` debug workflow, release signing, Store publication and product
acceptance retain their own entry points. App Build item 539 (`e11847`)
records the earlier unsigned QA recipe on PR #9's then-current head. Each new
head requires its own build and verification evidence.

Run the synthetic source and container checks without an Android build from
`templates/osdk-react` with `node --test ../../test/android-qa-source.test.ts`
and `python3 -B scripts/android-qa/test_apk_contents.py`.
