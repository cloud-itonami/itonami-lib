#!/bin/bash
set -euo pipefail
case "$*" in
    'target add aarch64-linux-android') "$QA_RUSTUP" target list --installed | /usr/bin/grep -Fx aarch64-linux-android ;;
    'target list'|'target list --installed'|'show active-toolchain'|'toolchain list'|'--version'|'which cargo'|'which rustc')
        exec "$QA_RUSTUP" "$@" ;;
    *) echo 'Rustup mutation is outside synthetic QA' >&2; exit 125 ;;
esac
