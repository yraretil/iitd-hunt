#!/usr/bin/env bash
# DEN battery measurement (SPEC §9).
#
# Resets Android battery stats, waits N minutes while the game runs (put the
# screen to sleep yourself before or during the run), then prints a small
# per-uid summary for app.den.game: CPU, GNSS/GPS, wakelocks and estimated
# power, with the raw dumps kept for inspection.
#
# Usage:
#   apps/mobile/scripts/battery.sh [minutes] [output-dir]
#
# Env:
#   ANDROID_SERIAL  device serial (default: adb's only device)
#   PKG             package id (default app.den.game)
set -euo pipefail

PKG="${PKG:-app.den.game}"
MINUTES="${1:-10}"
OUT_DIR="${2:-$(cd "$(dirname "$0")/../../.." && pwd)/.dev/battery}"

if ! [[ "$MINUTES" =~ ^[0-9]+$ ]] || [[ "$MINUTES" -le 0 ]]; then
  echo "usage: $0 [minutes>0] [output-dir]" >&2
  exit 2
fi

ADB=(adb)
if [[ -n "${ANDROID_SERIAL:-}" ]]; then
  ADB+=(-s "$ANDROID_SERIAL")
fi

adb_shell() {
  "${ADB[@]}" shell "$@"
}

if ! adb_shell true >/dev/null 2>&1; then
  echo "no adb device (set ANDROID_SERIAL)" >&2
  exit 1
fi

APP_UID="$(adb_shell dumpsys package "$PKG" | sed -n 's/.*userId=\([0-9][0-9]*\).*/\1/p' | head -n1)"
if [[ -z "$APP_UID" ]]; then
  echo "$PKG is not installed on the device" >&2
  exit 1
fi
# Android's batterystats uid tag is u<user>a<appid>, e.g. uid 10034 on user 0
# is "u0a34" (not "u0a10034").
USER_ID=$((APP_UID / 100000))
APP_ID=$((APP_UID % 100000 - 10000))
if [[ "$APP_ID" -lt 0 ]]; then APP_ID=$((APP_UID % 100000)); fi
UID_TAG="u${USER_ID}a${APP_ID}"

if ! adb_shell pidof "$PKG" >/dev/null 2>&1; then
  echo "warning: $PKG is not running; numbers will only cover whatever runs" >&2
fi

mkdir -p "$OUT_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
RAW="$OUT_DIR/batterystats-$STAMP.txt"
SUMMARY="$OUT_DIR/summary-$STAMP.txt"

level() {
  adb_shell dumpsys battery | sed -n 's/^ *level: //p' | head -n1
}

START_LEVEL="$(level)"
START_EPOCH="$(date +%s)"

echo "DEN battery run: $PKG (uid $APP_UID, $UID_TAG), ${MINUTES} min"
echo "resetting batterystats…"
adb_shell dumpsys batterystats --reset >/dev/null 2>&1 || true
adb_shell dumpsys batterystats --reset >/dev/null 2>&1 || true

# Give Android a moment to settle after the reset before the window starts.
sleep 5

echo "measuring for ${MINUTES} min; screen can be off…"
sleep "$((MINUTES * 60))"

END_EPOCH="$(date +%s)"
END_LEVEL="$(level)"
ELAPSED_S=$((END_EPOCH - START_EPOCH))

echo "collecting…"
adb_shell dumpsys batterystats --charged >"$RAW"
adb_shell dumpsys cpuinfo >"$OUT_DIR/cpuinfo-$STAMP.txt" 2>/dev/null || true
adb_shell dumpsys power >"$OUT_DIR/power-$STAMP.txt" 2>/dev/null || true

{
  echo "DEN battery summary"
  echo "package:    $PKG"
  echo "uid:        $APP_UID ($UID_TAG)"
  echo "window:     ${MINUTES} min (${ELAPSED_S}s wall clock)"
  echo "battery:    ${START_LEVEL}% -> ${END_LEVEL}%"
  echo "raw:        $RAW"
  echo

  echo "== estimated per-uid power (batterystats, mAh) =="
  grep -E "^ *UID ${UID_TAG}:" "$RAW" || echo "(uid not attributed in this window)"
  echo

  echo "== per-uid detail: CPU, GNSS, sensors, wakelocks =="
  awk -v tag="  ${UID_TAG}:" '
    $0 == tag { found = 1 }
    found && /^  u0a/ && $0 != tag { exit }
    found { print }
  ' "$RAW" | head -40
  echo

  echo "== process CPU (dumpsys cpuinfo) =="
  grep -E "$PKG" "$OUT_DIR/cpuinfo-$STAMP.txt" || echo "(process not sampled)"
  echo

  echo "== GNSS / GPS (all uid power lines mentioning ${UID_TAG}) =="
  grep -E "^ *UID ${UID_TAG}:.*(gnss|gps)=" "$RAW" || echo "(no gnss attribution)"
  echo

  echo "== wakelocks blamed on the app =="
  grep -E "$UID_TAG .*($PKG|TaskJobService)|($PKG).*(wake|partial)" "$RAW" | head -20 ||
    echo "(none)"
  echo

  echo "== battery history window =="
  grep -E "^ *\\+[0-9]" "$RAW" | tail -5 || true
} | tee "$SUMMARY"

echo
echo "summary: $SUMMARY"
