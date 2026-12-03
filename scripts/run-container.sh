#!/usr/bin/env bash
# Run dsh-jira-harness inside an isolated non-root Docker container (Tier 3 OS Sandbox).
# Usage:
#   scripts/run-container.sh <PROJ-123> [target-repo-dir] [--mode headless|preflight|verify] [--env-file <path>] [--image <name>] [--build]
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage:
  scripts/run-container.sh <PROJ-123> [target-repo-dir] [--mode headless|preflight|verify] [--env-file <path>] [--image <name>] [--build]

Examples:
  scripts/run-container.sh PROJ-123 /path/to/repo --build
  scripts/run-container.sh PROJ-123 /path/to/repo --mode preflight --env-file ./bot.env
EOF
  exit 2
}

if [[ $# -lt 1 ]]; then
  usage
fi

KEY=""
REPO_DIR="."
MODE="headless"
ENV_FILE=""
IMAGE="${HARNESS_CONTAINER_IMAGE:-dsh-jira-harness:latest}"
BUILD_IMAGE="0"

# First positional argument: ticket key (or 'verify' shortcut when --mode verify)
if [[ "${1:-}" != --* ]]; then
  KEY="$1"
  shift
fi

# Optional second positional argument: target repo directory
if [[ $# -gt 0 && "${1:-}" != --* ]]; then
  REPO_DIR="$1"
  shift
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="${2:-}"
      shift 2
      ;;
    --env-file)
      ENV_FILE="${2:-}"
      shift 2
      ;;
    --image)
      IMAGE="${2:-}"
      shift 2
      ;;
    --build)
      BUILD_IMAGE="1"
      shift
      ;;
    -h|--help)
      usage
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage
      ;;
  esac
done

case "$MODE" in
  headless|preflight|verify) ;;
  *)
    echo "Invalid --mode '$MODE' (expected headless, preflight, or verify)" >&2
    exit 2
    ;;
esac

if [[ "$MODE" != "verify" ]] && ! [[ "$KEY" =~ ^[A-Z][A-Z0-9_]*-[0-9]+$ ]]; then
  echo "Invalid or missing Jira key '$KEY' (expected e.g. PROJ-123)" >&2
  exit 2
fi

if [[ ! -d "$REPO_DIR" ]]; then
  echo "Target repository directory not found: $REPO_DIR" >&2
  exit 1
fi

REPO_ABS="$(cd "$REPO_DIR" && pwd)"
PLUGIN_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "$BUILD_IMAGE" == "1" ]] || ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "[run-container] Building container image $IMAGE..." >&2
  docker build -t "$IMAGE" "$PLUGIN_DIR"
fi

DOCKER_ARGS=(
  run --rm --init
  --cap-drop=ALL
  --security-opt=no-new-privileges:true
  --pids-limit=256
  --memory="${HARNESS_CONTAINER_MEMORY:-4g}"
  --cpus="${HARNESS_CONTAINER_CPUS:-2}"
  --tmpfs /tmp:rw,nosuid,nodev,size=512m
  -v "$REPO_ABS:/workspace"
)

# Mask host .env inside the mounted workspace so real credentials never leak to child tools
if [[ -f "$REPO_ABS/.env" ]]; then
  DOCKER_ARGS+=(-v "/dev/null:/workspace/.env:ro")
fi

# Never mount ~/.ssh, ~/.aws, ~/.npmrc, or ~/.gitconfig
if [[ -n "$ENV_FILE" ]]; then
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Env file not found: $ENV_FILE" >&2
    exit 1
  fi
  DOCKER_ARGS+=(--env-file "$ENV_FILE")
else
  ALLOWLIST_VARS=(
    DEEPSEEK_API_KEY
    JIRA_BASE_URL
    JIRA_EMAIL
    JIRA_API_TOKEN
    JIRA_REQUIRED_LABEL
    JIRA_ALLOWED_TRANSITIONS
    GH_TOKEN
    GITHUB_TOKEN
    HARNESS_MAX_FIX_ROUNDS
    HARNESS_BRANCH_PREFIX
    HARNESS_LOCK_TTL_MINUTES
    GIT_AUTHOR_NAME
    GIT_AUTHOR_EMAIL
    GIT_COMMITTER_NAME
    GIT_COMMITTER_EMAIL
  )
  for var in "${ALLOWLIST_VARS[@]}"; do
    if [[ -n "${!var:-}" ]]; then
      DOCKER_ARGS+=(-e "$var=${!var}")
    fi
  done
fi

CMD_ARGS=()
case "$MODE" in
  headless)
    CMD_ARGS=(headless "$KEY" --json)
    ;;
  preflight)
    CMD_ARGS=(preflight "$KEY")
    ;;
  verify)
    CMD_ARGS=(verify /workspace)
    ;;
esac

exec docker "${DOCKER_ARGS[@]}" "$IMAGE" "${CMD_ARGS[@]}"
