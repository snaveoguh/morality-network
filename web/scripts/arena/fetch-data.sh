#!/usr/bin/env bash
# Download Binance USDT-M perp history (15m + 1m klines, funding) for the agent
# arena backtest into web/.arena-data/. Public data, no key needed.
# Usage: bash scripts/arena/fetch-data.sh [start YYYY-MM] [end YYYY-MM]
set -uo pipefail

here="$(cd "$(dirname "$0")/../.." && pwd)"
out="$here/.arena-data"
start="${1:-2020-10}"
end="${2:-2026-09}"
symbols=(BTCUSDT ETHUSDT SOLUSDT)
base="https://data.binance.vision/data/futures/um/monthly"

mkdir -p "$out/raw"

months=()
y="${start%-*}"; m="${start#*-}"; m=$((10#$m))
while :; do
  ym="$(printf '%04d-%02d' "$y" "$m")"
  months+=("$ym")
  [[ "$ym" == "$end" ]] && break
  m=$((m + 1)); if (( m > 12 )); then m=1; y=$((y + 1)); fi
done

fetch() {
  local url="$1" dest="$2"
  [[ -s "$dest" ]] && return 0
  local tmp
  tmp="$(mktemp)"
  if curl -sfL --retry 3 -m 120 "$url" -o "$tmp"; then
    unzip -p "$tmp" > "$dest" 2>/dev/null || rm -f "$dest"
  else
    echo "missing: $url" >&2
  fi
  rm -f "$tmp"
}

for sym in "${symbols[@]}"; do
  mkdir -p "$out/raw/$sym"
  for ym in "${months[@]}"; do
    fetch "$base/klines/$sym/15m/$sym-15m-$ym.zip" "$out/raw/$sym/klines-$ym.csv" &
    fetch "$base/fundingRate/$sym/$sym-fundingRate-$ym.zip" "$out/raw/$sym/funding-$ym.csv" &
    # 1m bars resolve stops and targets inside each 15m/1h/4h bar
    fetch "$base/klines/$sym/1m/$sym-1m-$ym.zip" "$out/raw/$sym/1m-$ym.csv" &
    while (( $(jobs -rp | wc -l) >= 12 )); do sleep 0.2; done
  done
done
wait

for sym in "${symbols[@]}"; do
  k=$(ls "$out/raw/$sym"/klines-*.csv 2>/dev/null | wc -l | tr -d ' ')
  f=$(ls "$out/raw/$sym"/funding-*.csv 2>/dev/null | wc -l | tr -d ' ')
  m=$(ls "$out/raw/$sym"/1m-*.csv 2>/dev/null | wc -l | tr -d ' ')
  echo "$sym: $k 15m months, $m 1m months, $f funding months"
done
