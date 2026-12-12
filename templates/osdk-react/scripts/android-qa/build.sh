#!/bin/bash
set -euo pipefail
run=$1
template="$run/source/templates/osdk-react"
qa="$template/scripts/android-qa"

pnpm_version=$(pnpm --version)
[[ "$pnpm_version" == 10.17.1 ]]
"$JAVA_HOME/bin/java" -version 2> "$run/logs/java-version.log"
java_version=$(/usr/bin/grep -E 'version "21\.' "$run/logs/java-version.log")
cargo_version=$(cargo --version | /usr/bin/grep '^cargo 1\.95\.0 ')
rustc_version=$(rustc --version | /usr/bin/grep '^rustc 1\.95\.0 ')
rustup target list --installed | /usr/bin/grep -Fx aarch64-linux-android
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*27\.0\.12077973' "$NDK_HOME/source.properties"
# AGP defaults the Tauri library to 36.0.0; the generated app pins 36.1.0.
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*36\.0\.0' "$ANDROID_HOME/build-tools/36.0.0/source.properties"
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*36\.1\.0' "$ANDROID_HOME/build-tools/36.1.0/source.properties"
platform36="$ANDROID_HOME/platforms/android-36"
[[ -r "$platform36/android.jar" ]]
/usr/bin/grep -Ex 'AndroidVersion\.ApiLevel[[:space:]]*=[[:space:]]*36' "$platform36/source.properties"
platform36_revision=$(/usr/bin/sed -nE 's/^Pkg\.Revision[[:space:]]*=[[:space:]]*([0-9]+)[[:space:]]*$/\1/p' "$platform36/source.properties")
[[ "$platform36_revision" =~ ^[0-9]+$ ]]
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*2' "$ANDROID_HOME/platforms/android-37.0/source.properties"

cd "$template"
pnpm install --frozen-lockfile
tauri_version=$(pnpm exec tauri --version)
[[ "$tauri_version" == 'tauri-cli 3.0.0-alpha.6' ]]
node -e 'const [file, pnpm, java, cargo, rustc, tauri, platform36Revision] = process.argv.slice(1);
    require("node:fs").writeFileSync(file, JSON.stringify({node: process.version, pnpm, java, cargo, rustc, tauri,
      agp: "9.3.1", gradle: "9.6.1", androidBuildTools: "36.1.0", androidPlatform: "37.0 rev 2",
      androidLibraryBuildTools: "36.0.0", androidLibraryPlatform: "36 rev " + platform36Revision, ndk: "27.0.12077973"}));' \
    "$run/tool-versions.json" "$pnpm_version" "$java_version" "$cargo_version" "$rustc_version" "$tauri_version" "$platform36_revision"
if [[ -d "$run/pylori" ]]; then
    [[ -z ${VITE_PYLORI_OPERATOR_MODE+x} ]]
    node "$qa/contract.ts" "$run"
    cd "$run/pylori"
    pnpm install --frozen-lockfile
    pnpm run osdk:all
    for dotenv in .env*; do
        [[ ! -e "$dotenv" && ! -L "$dotenv" ]] || { echo 'Pylori QA excludes .env files' >&2; exit 1; }
    done
    [[ -z ${VITE_PYLORI_OPERATOR_MODE+x} ]]
    pnpm run build
    # Use the common pin without changing the Pylori dependency manifest.
    export QA_TAURI_BIN="$template/node_modules/.bin/tauri"
    [[ ! -e node_modules/.bin/tauri && ! -L node_modules/.bin/tauri ]]
    /usr/bin/printf '%s\n' '#!/bin/bash' 'exec "$QA_TAURI_BIN" "$@"' > node_modules/.bin/tauri
    /bin/chmod +x node_modules/.bin/tauri
else
    pnpm run build
    pnpm run tauri:stage "$run/fixture"
    cd "$run/fixture/app"
    /bin/ln -s "$template/node_modules" node_modules
fi

pnpm exec tauri android init --ci --skip-targets-install
node "$qa/prepare.ts" "$run"
# The Android build also resolves macOS host dependencies for build scripts and proc macros.
# Fetch the full lockfile before taking Cargo offline.
cargo fetch --manifest-path src-tauri/Cargo.toml --locked
export CARGO_NET_OFFLINE=true
pnpm exec tauri android build --apk --target aarch64 --ci -- --locked
