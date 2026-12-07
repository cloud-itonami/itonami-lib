#!/bin/bash
set -euo pipefail
run=$1
template="$run/source/templates/osdk-react"
qa="$template/scripts/android-qa"

[[ $(pnpm --version) == 10.17.1 ]]
node --version
"$JAVA_HOME/bin/java" -version 2> "$run/logs/java-version.log"
/usr/bin/grep -E 'version "21\.' "$run/logs/java-version.log"
cargo --version | /usr/bin/grep '^cargo 1\.95\.0 '
rustc --version | /usr/bin/grep '^rustc 1\.95\.0 '
rustup target list --installed | /usr/bin/grep -Fx aarch64-linux-android
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*27\.0\.12077973' "$NDK_HOME/source.properties"
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*36\.1\.0' "$ANDROID_HOME/build-tools/36.1.0/source.properties"
/usr/bin/grep -Ex 'Pkg\.Revision[[:space:]]*=[[:space:]]*2' "$ANDROID_HOME/platforms/android-37.0/source.properties"

cd "$template"
pnpm install --frozen-lockfile
[[ $(pnpm exec tauri --version) == 'tauri-cli 3.0.0-alpha.6' ]]
pnpm run build
pnpm run tauri:stage "$run/fixture"

cd "$run/fixture/app"
/bin/ln -s "$template/node_modules" node_modules
pnpm exec tauri android init --ci --skip-targets-install
node "$qa/prepare.ts" "$PWD"
cargo fetch --manifest-path src-tauri/Cargo.toml --locked --target aarch64-linux-android
export CARGO_NET_OFFLINE=true
pnpm exec tauri android build --apk --target aarch64 --ci -- --locked
