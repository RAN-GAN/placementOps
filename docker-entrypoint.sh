#!/bin/sh
set -eu

DATA_DIR="${PLACEMENT_DATA_DIR:-/data}"
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

mkdir -p \
  "$DATA_DIR" \
  "$DATA_DIR/data/uploads/resumes" \
  "$DATA_DIR/reports" \
  "$DATA_DIR/resumes" \
  "$DATA_DIR/.agents"

# Keep host-visible agent instructions & skills up to date in /data so host
# agy running inside ./placement-data always sees current PlacementOps rules.
if [ -d /app/defaults ]; then
  cp -f /app/defaults/AGENTS.md "$DATA_DIR/AGENTS.md"
  cp -f /app/defaults/GEMINI.md "$DATA_DIR/GEMINI.md"
  cp -f /app/defaults/profile.example.json "$DATA_DIR/profile.example.json"
  rm -rf "$DATA_DIR/.agents/skills"
  mkdir -p "$DATA_DIR/.agents"
  cp -R /app/defaults/.agents/* "$DATA_DIR/.agents/"

  if [ ! -f "$DATA_DIR/data/applications.md" ] && [ -f /app/defaults/data/applications.example.md ]; then
    cp /app/defaults/data/applications.example.md "$DATA_DIR/data/applications.md"
  fi
  if [ ! -f "$DATA_DIR/data/status-log.tsv" ] && [ -f /app/defaults/data/status-log.example.tsv ]; then
    cp /app/defaults/data/status-log.example.tsv "$DATA_DIR/data/status-log.tsv"
  fi
fi

if [ "$#" -eq 0 ]; then
  set -- placement web
fi

if [ "$(id -u)" -eq 0 ] && [ "$PUID" != "0" ]; then
  chown -R "${PUID}:${PGID}" "$DATA_DIR" 2>/dev/null || true
  exec su-exec "${PUID}:${PGID}" "$@"
fi

exec "$@"
