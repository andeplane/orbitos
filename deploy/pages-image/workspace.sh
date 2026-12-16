#!/usr/bin/env bash
# Build-only hook for the pinned public demo. No mounts, guest boot or root needed.
set -euo pipefail
exec python3 -B "$(dirname "$0")/workspace.py" "$@"
