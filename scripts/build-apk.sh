#!/usr/bin/env bash
# Build a shareable release APK that connects to wss://$DEN_PUBLIC_DOMAIN.
#
#   pnpm apk            -> dist/den.apk
#
# Needs JDK 17 (JAVA_HOME, or a JDK 17 under ~/.local/share/jdk) and the
# Android SDK (ANDROID_HOME, default ~/Android/Sdk).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
die() { echo "apk: $*" >&2; exit 1; }

[[ -f "$ROOT/.env" ]] || die "missing .env (copy .env.example)"
set -a
# shellcheck disable=SC1091
source "$ROOT/.env"
set +a
[[ -n "${DEN_PUBLIC_DOMAIN:-}" ]] || die "set DEN_PUBLIC_DOMAIN in .env"

if [[ -z "${JAVA_HOME:-}" ]]; then
  JAVA_HOME="$(ls -d "$HOME"/.local/share/jdk/jdk-17* 2>/dev/null | head -1 || true)"
fi
[[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/java" ]] || die "set JAVA_HOME to a JDK 17"
export JAVA_HOME PATH="$JAVA_HOME/bin:$PATH"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export NODE_ENV=production DEN_SERVER_URL="wss://$DEN_PUBLIC_DOMAIN"

cd "$ROOT/apps/mobile"
npx expo prebuild -p android --clean --no-install
(cd android && ./gradlew app:assembleRelease)

mkdir -p "$ROOT/dist"
cp android/app/build/outputs/apk/release/app-release.apk "$ROOT/dist/den.apk"
echo "apk: dist/den.apk ($(du -h "$ROOT/dist/den.apk" | cut -f1)) -> $DEN_SERVER_URL"
