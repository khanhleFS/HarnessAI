#!/usr/bin/env bash
# Chạy 1 ticket headless (orchestrator Java gọi bằng ProcessBuilder, nên chạy trong container).
# Usage: run-headless.sh PROJ-123   (cwd = repo đã clone)
set -euo pipefail
KEY="${1:?usage: run-headless.sh PROJ-123}"
PLUGIN_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# Lấy nội dung command, bỏ frontmatter, thay $ARGUMENTS -> KEY
PROMPT="$(awk 'BEGIN{n=0} /^---$/{n++; next} n>=2{print}' "$PLUGIN_DIR/commands/ticket.md" | sed "s/\$ARGUMENTS/${KEY}/g")"
exec timeout "${HARNESS_TIMEOUT:-1800}" claude -p "$PROMPT" \
  --plugin-dir "$PLUGIN_DIR" \
  --max-turns "${HARNESS_MAX_TURNS:-60}" \
  --output-format json \
  --allowedTools "Bash,Read,Edit,Write,Grep,Glob,Task"
