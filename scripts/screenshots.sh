#!/usr/bin/env bash
# Regenerate the four BotArena screenshots with headless Chrome/Chromium.
# Usage: CHROME=/path/to/chrome bash scripts/screenshots.sh
set -euo pipefail
cd "$(dirname "$0")/.."

CHROME="${CHROME:-}"
if [ -z "$CHROME" ]; then
  for candidate in google-chrome google-chrome-stable chromium chromium-browser /opt/meta-chromium/chrome; do
    if command -v "$candidate" >/dev/null 2>&1; then CHROME="$candidate"; break; fi
    if [ -x "$candidate" ]; then CHROME="$candidate"; break; fi
  done
fi
if [ -z "$CHROME" ]; then
  echo "No Chrome/Chromium found. Set CHROME=/path/to/chrome and re-run." >&2
  exit 1
fi

mkdir -p screenshots
BASE="file://$PWD/game/index.html"
shot() {
  local out="$1" query="$2"
  "$CHROME" --headless --disable-gpu --no-sandbox --hide-scrollbars \
    --window-size=1440,1100 --virtual-time-budget=4000 \
    --screenshot="screenshots/$out" "$BASE?$query" >/dev/null 2>&1
  echo "wrote screenshots/$out"
}

# Seed + duel-log hash are shown in the header badges of shots 1 and 2.
shot 01-live-duel.png        "screen=arena&seed=42&a=marge&b=taktik-v2&step=14"
shot 02-replay.png           "screen=replay&seed=42&a=marge&b=taktik-v2&step=14"
shot 03-leaderboard.png      "screen=leaderboard&seed=42"
shot 04-version-comparison.png "screen=version&seed=42"
