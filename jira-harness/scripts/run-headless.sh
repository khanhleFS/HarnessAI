#!/usr/bin/env bash
# Chạy 1 ticket headless (orchestrator gọi bằng ProcessBuilder, nên chạy trong container).
# Usage: run-headless.sh PROJ-123   (cwd = repo đã clone)
set -euo pipefail

KEY="${1:-}"
if ! [[ "$KEY" =~ ^[A-Z][A-Z0-9_]*-[0-9]+$ ]]; then
  echo "usage: run-headless.sh PROJ-123" >&2
  exit 2
fi

PLUGIN_DIR="$(cd "$(dirname "$0")/.." && pwd)"
COMMAND_FILE="$PLUGIN_DIR/commands/ticket.md"

# Bỏ frontmatter đầu file và thay $ARGUMENTS bằng key (không dùng sed để tránh & và /).
PROMPT="$(python3 - "$COMMAND_FILE" "$KEY" <<'PY'
import sys
from pathlib import Path

text = Path(sys.argv[1]).read_text(encoding="utf-8")
parts = text.split("---", 2)
body = parts[2] if len(parts) == 3 and not parts[0].strip() else text
sys.stdout.write(body.replace("$ARGUMENTS", sys.argv[2]))
PY
)"

if [ -z "${PROMPT//[[:space:]]/}" ]; then
  echo "empty prompt extracted from $COMMAND_FILE" >&2
  exit 2
fi

TIMEOUT_CMD=()
if command -v timeout >/dev/null 2>&1; then
  TIMEOUT_CMD=(timeout "${HARNESS_TIMEOUT:-1800}")
fi
MODEL_ARGS=()
if [ -n "${HARNESS_MODEL:-}" ]; then
  MODEL_ARGS=(--model "$HARNESS_MODEL")
fi

exec ${TIMEOUT_CMD[@]+"${TIMEOUT_CMD[@]}"} claude -p "$PROMPT" \
  --plugin-dir "$PLUGIN_DIR" \
  --max-turns "${HARNESS_MAX_TURNS:-60}" \
  --output-format json \
  ${MODEL_ARGS[@]+"${MODEL_ARGS[@]}"} \
  --allowedTools "Bash,Read,Edit,Write,Grep,Glob,Task"
