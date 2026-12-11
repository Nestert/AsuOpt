#!/usr/bin/env bash
# Start the already-built local Go service in the foreground. Ctrl+C drains it.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app="${ASUOPT_BIN:-$root/backend-go/asuopt-go}"
work="${1:-${ASUOPT_WORKSPACE:-$root/workspace}}"
if [[ ! -f "$work/pilot.json" ]]; then
  echo 'Pass an initialized Go workspace as the first argument. See docs/windows-pilot.md.' >&2
  exit 2
fi
if [[ ! -f "$root/client/build/index.html" ]]; then
  echo 'Build the React client first. See README.md.' >&2
  exit 2
fi
exec "$app" --restored "$work" --edit --web-root "$root/client/build" \
  --pdf-worker "$root/server/src/workers/render_pdf_page.py" --port "${PORT:-3001}"
