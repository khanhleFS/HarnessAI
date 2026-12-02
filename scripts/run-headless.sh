#!/usr/bin/env bash
# Run a single Jira ticket headlessly in DeepSeek Harness (recommended inside a container).
# Usage: scripts/run-headless.sh PROJ-123   (cwd = cloned target repository)
set -euo pipefail

KEY="${1:-}"
if ! [[ "$KEY" =~ ^[A-Z][A-Z0-9_]*-[0-9]+$ ]]; then
  echo "usage: run-headless.sh PROJ-123" >&2
  exit 2
fi

PLUGIN_DIR="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$PLUGIN_DIR/lib/cli.js" headless "$KEY" --json
