#!/bin/bash
set -euo pipefail

if [[ $(/usr/bin/uname -sm) != 'Darwin arm64' ]] || [[ $# != 6 && $# != 10 ]]; then
    echo 'Usage: android:qa-unsigned-release NEW_DIR SDK JDK RUSTUP_HOME RUSTUP_BIN PNPM_BIN [--pylori APP_CHECKOUT APP_SHA COMMON_SHA]' >&2
    exit 64
fi

directory() { (cd "$1" && pwd -P); }
for arg in "${@:1:6}"; do
    [[ "$arg" == /* && "$arg" != *'"'* && "$arg" != *$'\n'* ]] || exit 64
done
if [[ $(node -p 'process.versions.node.split(".")[0]') != 24 ]]; then
    echo 'Put Node 24 on PATH before running synthetic Android QA' >&2
    exit 64
fi

repo=$(directory "$(/usr/bin/dirname "$0")/../../../..")
run=$(directory "$(/usr/bin/dirname "$1")")/$(/usr/bin/basename "$1")
sdk=$(directory "$2")
java=$(directory "$3")
rustup_home=$(directory "$4")
rustup=$5
pnpm=$(node -p 'require("node:fs").realpathSync(process.argv[1])' "$6")
node_bin=$(node -p 'require("node:fs").realpathSync(process.execPath)')
toolchain=$(directory "$rustup_home/toolchains/1.95.0-aarch64-apple-darwin")
build_tools_36_0=$(directory "$sdk/build-tools/36.0.0") || {
    echo 'Install Android SDK Build-Tools 36.0.0 for the Tauri Android library' >&2
    exit 1
}
build_tools_36_1=$(directory "$sdk/build-tools/36.1.0")
platform36=$(directory "$sdk/platforms/android-36") || {
    echo 'Install Android SDK Platform 36 for the Tauri Android library' >&2
    exit 1
}
platform37=$(directory "$sdk/platforms/android-37.0")
ndk=$(directory "$sdk/ndk/27.0.12077973")
licenses=$(directory "$sdk/licenses")
[[ -x "$pnpm" && -x "$rustup" && -x "$java/bin/java" ]]
if [[ $# == 10 ]]; then
    [[ "$7" == --pylori && "$8" == /* && "$9" =~ ^[0-9a-f]{40}$ && "${10}" =~ ^[0-9a-f]{40}$ ]]
    "$node_bin" "$repo/templates/osdk-react/scripts/android-qa/source.ts" "$run" "$repo" "$8" "$9" "${10}"
else
    "$node_bin" "$repo/templates/osdk-react/scripts/android-qa/source.ts" "$run" "$repo"
fi
revision=$("$node_bin" -p 'require(process.argv[1]).commonSha' "$run/source-evidence.json")
/bin/mkdir -p "$run"/{source,bin,tmp,home,xdg,cargo,rustup/toolchains,target,gradle/init.d,java,android-user,logs,sdk/platform-tools,sdk/build-tools,sdk/platforms,sdk/ndk}
qa="$run/source/templates/osdk-react/scripts/android-qa"
/bin/cp "$qa/unsigned-only.gradle" "$run/gradle/init.d/"
/bin/ln -s "$build_tools_36_0" "$run/sdk/build-tools/36.0.0"
/bin/ln -s "$build_tools_36_1" "$run/sdk/build-tools/36.1.0"
/bin/ln -s "$platform36" "$run/sdk/platforms/android-36"
/bin/ln -s "$platform37" "$run/sdk/platforms/android-37.0"
/bin/ln -s "$ndk" "$run/sdk/ndk/27.0.12077973"
/bin/ln -s "$licenses" "$run/sdk/licenses"
/bin/ln -s "$toolchain" "$run/rustup/toolchains/1.95.0-aarch64-apple-darwin"
/usr/bin/printf '%s\n' '#!/bin/bash' 'echo "Device access is outside synthetic QA" >&2' 'exit 125' > "$run/bin/adb"
/usr/bin/printf '%s\n' '#!/bin/bash' 'echo "Use pnpm for synthetic QA" >&2' 'exit 125' > "$run/bin/npm"
/bin/cp "$run/bin/adb" "$run/sdk/platform-tools/adb"
/bin/cp "$qa/rustup.sh" "$run/bin/rustup"
/bin/chmod +x "$run/bin/"* "$run/sdk/platform-tools/adb"
/bin/ln -s "$pnpm" "$run/bin/pnpm"
/bin/ln -s "$node_bin" "$run/bin/node"

isolated=(/usr/bin/env -i "HOME=$run/home" "PATH=$run/bin:$toolchain/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    "TMPDIR=$run/tmp/" "TMP=$run/tmp" "TEMP=$run/tmp"
    "XDG_CACHE_HOME=$run/xdg" "XDG_DATA_HOME=$run/xdg" "XDG_CONFIG_HOME=$run/xdg"
    "CARGO_HOME=$run/cargo" "CARGO_TARGET_DIR=$run/target" CARGO_BUILD_JOBS=3
    "JAVA_HOME=$java" "JAVA_TOOL_OPTIONS=-Duser.home=\"$run/java\" -Djava.io.tmpdir=\"$run/tmp\" -XX:ActiveProcessorCount=3"
    "GRADLE_USER_HOME=$run/gradle" 'GRADLE_OPTS=-Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2 -Dorg.gradle.jvmargs=-Xmx2g'
    "ANDROID_USER_HOME=$run/android-user" "ANDROID_HOME=$run/sdk" "ANDROID_SDK_ROOT=$run/sdk"
    "NDK_HOME=$ndk" "ANDROID_NDK_HOME=$ndk" "ANDROID_NDK_ROOT=$ndk"
    "RUSTUP_HOME=$run/rustup" RUSTUP_TOOLCHAIN=1.95.0-aarch64-apple-darwin "QA_RUSTUP=$rustup"
    "ITONAMI_LIB_ROOT=$run/source" "ITONAMI_SOURCE_COMMIT=$revision" ITONAMI_SOURCE_DIRTY=false
    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 npm_config_manage_package_manager_versions=false
    LC_ALL=C TZ=UTC CI=1 COPYFILE_DISABLE=1)

# Keep signing executables out of the build sandbox. Verification below runs
# apksigner only in verify mode and receives no inherited user environment.
cd "$run"
"${isolated[@]}" /usr/bin/sandbox-exec -f "$qa/build.sb" \
    -D "RUN=$run" -D "JDK=$java" \
    -D "SDK_BUILD_TOOLS_36_0=$build_tools_36_0" -D "SDK_BUILD_TOOLS_36_1=$build_tools_36_1" \
    -D "SDK_PLATFORM_36=$platform36" -D "SDK_PLATFORM_37=$platform37" \
    -D "SDK_NDK=$ndk" -D "SDK_LICENSES=$licenses" -D "RUST_TOOLCHAIN=$toolchain" -D "PNPM=$pnpm" \
    -D "RUSTUP_BIN=$(node -p 'require("node:fs").realpathSync(process.argv[1])' "$rustup")" \
    -D "NODE_BIN=$node_bin" \
    /bin/bash "$qa/build.sh" "$run" 2>&1 | /usr/bin/tee "$run/logs/build.log"
"${isolated[@]}" "$node_bin" "$qa/verify.ts" "$run" 2>&1 | /usr/bin/tee "$run/logs/verify.log"
