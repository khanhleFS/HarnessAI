#!/usr/bin/env bash
# Verifier entry point: run the project's checks with a fixed command set.
#
# The verifier agent calls this instead of improvising shell commands. It reads
# HARNESS_REPO_DIR (default: current directory), prints each command with its
# exit code, and exits non-zero if any check fails.
#
# Exit codes: 0 all checks passed, 1 a check failed, 2 no known build file.

set -uo pipefail

cd "${HARNESS_REPO_DIR:-.}" || exit 2

fail=0

run() {
  echo "CMD: $*"
  "$@"
  local code=$?
  echo "EXIT: $code  ($*)"
  if [ "$code" -ne 0 ]; then
    fail=1
  fi
  return 0
}

has_script() {
  node -e "const s=require('./package.json').scripts||{};process.exit(s['$1']?0:1)" 2>/dev/null
}

if [ -f pom.xml ]; then
  run mvn -B -q verify
elif [ -x ./gradlew ]; then
  run ./gradlew --quiet check
elif [ -f package.json ]; then
  if has_script test; then
    run npm test
  fi
  if has_script build; then
    run npm run build
  fi
elif [ -f pyproject.toml ] || [ -f setup.py ]; then
  run python -m pytest -q
else
  echo "No known build file (pom.xml, gradlew, package.json, pyproject.toml)." >&2
  exit 2
fi

if [ "$fail" -ne 0 ]; then
  echo "RESULT: FAIL"
  exit 1
fi
echo "RESULT: PASS"
exit 0
