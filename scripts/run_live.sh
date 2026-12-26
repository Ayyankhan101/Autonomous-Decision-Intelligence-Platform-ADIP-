#!/usr/bin/env bash
# Run JevCity in live mode using free resources only. Local machine, 127.0.0.1 only.
#
#   scripts/run_live.sh            start OSRM (if needed) and the API on 127.0.0.1:8200
#   scripts/run_live.sh --build    also rebuild the dashboard first
#   scripts/run_live.sh --check    only report what is ready; start nothing
#   scripts/run_live.sh --demo     write to a separate demo audit DB (~/.jevcity/demo-audit.db),
#                                  then fill it with scripts/seed_demo.py
#
# What is live: key-free public feeds, a local OSRM router on OpenStreetMap data, the
# local Laya model. What is NOT live and is labelled simulated: unit GPS and availability,
# traffic (OSRM times are free-flow). See docs/jevcity/LIVE_MODE.md.
set -euo pipefail

cd "$(dirname "$0")/.."

OSRM_CONTAINER="${OSRM_CONTAINER:-jevcity-osrm}"
OSRM_DATA_DIR="${OSRM_DATA_DIR:-$HOME/osrm-data}"
OSRM_MAP="${OSRM_MAP:-pakistan-latest}"
OSRM_PORT="${OSRM_PORT:-5000}"
# The tested image, by digest: a tag can be moved.
OSRM_IMAGE="ghcr.io/project-osrm/osrm-backend@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b"
PORT="${PORT:-8200}"
MODE_BUILD=0
MODE_CHECK=0
MODE_DEMO=0
for arg in "$@"; do
  case "$arg" in
    --build) MODE_BUILD=1 ;;
    --check) MODE_CHECK=1 ;;
    --demo) MODE_DEMO=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }

osrm_ready() {
  curl -fsS --max-time 3 \
    "http://127.0.0.1:${OSRM_PORT}/route/v1/driving/71.5249,34.0151;71.4780,34.0000?overview=false" \
    >/dev/null 2>&1
}

# --- road routing (optional: without it the backend ranks by zone and shows no route) ---
ROUTING="off"
STARTED=0
DOCKER_OK=0
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then DOCKER_OK=1; fi

if osrm_ready; then
  ROUTING="on"
elif [ "$DOCKER_OK" = 0 ]; then
  warn "Docker is not running: road routing will be OFF (zone ranking, no route)."
elif [ "$MODE_CHECK" = 1 ]; then
  warn "OSRM is not answering on 127.0.0.1:${OSRM_PORT} (check mode: not starting it)."
elif docker container inspect "$OSRM_CONTAINER" >/dev/null 2>&1; then
  say "Starting existing OSRM container ${OSRM_CONTAINER}..."
  STARTED=1
  docker start "$OSRM_CONTAINER" >/dev/null || {
    STARTED=0
    warn "could not start ${OSRM_CONTAINER} (is port ${OSRM_PORT} taken, e.g. by AirPlay Receiver?): routing OFF."
  }
elif [ -f "${OSRM_DATA_DIR}/${OSRM_MAP}.osrm.mldgr" ]; then
  say "Creating OSRM container ${OSRM_CONTAINER} (bound to 127.0.0.1 only)..."
  STARTED=1
  docker run -d --name "$OSRM_CONTAINER" --restart unless-stopped \
    -p "127.0.0.1:${OSRM_PORT}:5000" -v "${OSRM_DATA_DIR}:/data" "$OSRM_IMAGE" \
    osrm-routed --algorithm mld "/data/${OSRM_MAP}.osrm" >/dev/null || {
    STARTED=0
    warn "could not create ${OSRM_CONTAINER} (is port ${OSRM_PORT} taken?): routing OFF."
  }
else
  warn "No OSRM map data in ${OSRM_DATA_DIR}: road routing will be OFF."
  warn "One-time free setup (about 160 MB download, about 6 GB RAM while preparing):"
  warn "  mkdir -p ${OSRM_DATA_DIR} && cd ${OSRM_DATA_DIR}"
  warn "  curl -L -o ${OSRM_MAP}.osm.pbf https://download.geofabrik.de/asia/pakistan-latest.osm.pbf"
  warn "  docker run --rm -v \"\$PWD:/data\" ${OSRM_IMAGE} osrm-extract -p /opt/car.lua /data/${OSRM_MAP}.osm.pbf"
  warn "  docker run --rm -v \"\$PWD:/data\" ${OSRM_IMAGE} osrm-partition /data/${OSRM_MAP}.osrm"
  warn "  docker run --rm -v \"\$PWD:/data\" ${OSRM_IMAGE} osrm-customize /data/${OSRM_MAP}.osrm"
fi

if [ "$ROUTING" = "off" ] && [ "$STARTED" = 1 ]; then
  for _ in $(seq 1 30); do
    if osrm_ready; then ROUTING="on"; break; fi
    sleep 1
  done
fi

# --- dashboard ---
if [ "$MODE_BUILD" = 1 ] || [ ! -f dashboard/dist/index.html ]; then
  if [ "$MODE_CHECK" = 1 ]; then
    warn "dashboard/dist is missing or a rebuild was requested (check mode: not building)."
  else
    say "Building the dashboard..."
    (cd dashboard && pnpm install --frozen-lockfile && pnpm build)
  fi
fi

if [ "$MODE_DEMO" = 1 ]; then
  # The audit log is append-only and permanent, so demo data gets its own database.
  export JEVCITY_AUDIT_PATH="${JEVCITY_AUDIT_PATH:-$HOME/.jevcity/demo-audit.db}"
  mkdir -p "$(dirname "$JEVCITY_AUDIT_PATH")"
fi

say ""
say "JevCity live mode (free resources only)"
say "  feeds    : live (Open-Meteo, USGS, GDACS, NASA EONET, GDELT; no API keys)"
say "  laya     : live (local model; the frozen confidence gates still hold incidents for a human)"
if [ "$ROUTING" = "on" ]; then
  ROUTING_NOTE="OSRM on OpenStreetMap data; free-flow times, no live traffic"
else
  ROUTING_NOTE="no router: units ranked by zone, no route shown"
fi
say "  routing  : ${ROUTING} (${ROUTING_NOTE})"
say "  units    : SIMULATED availability at static station coordinates (no free GPS source)"
say "  audit    : ${JEVCITY_AUDIT_PATH:-default database (jevcity/audit/audit.db)}"
say "  url      : http://127.0.0.1:${PORT}/"
say ""

if [ "$MODE_CHECK" = 1 ]; then
  exit 0
fi

export JEVCITY_FEED_MODE=live
export JEVCITY_LAYA_MODE=live
if [ "$ROUTING" = "on" ]; then
  export JEVCITY_OSRM_URL="http://127.0.0.1:${OSRM_PORT}"
fi

# --no-proxy-headers: uvicorn would otherwise take the client address from X-Forwarded-For when the
# connection comes from this machine, and a caller could pick it freely (request limit, sign-in throttle).
exec uv run uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port "$PORT"
