#!/usr/bin/env python3
"""Per-ticket lock so two runs cannot create two branches/PRs for one ticket.

  ticket_lock.py acquire PROJ-123
  ticket_lock.py release PROJ-123
  ticket_lock.py status  PROJ-123

Exit 3 on acquire means another run holds the lock. A lock older than
HARNESS_LOCK_TTL_MINUTES (default 120) is treated as stale and taken over.
State lives outside the repo (HARNESS_STATE_DIR, default ~/.jira-harness/locks)
so it never shows up in the target repository's `git status`.
"""

import json
import os
import re
import shutil
import sys
import time
from pathlib import Path

KEY_RE = re.compile(r"^[A-Z][A-Z0-9_]*-[0-9]+$")


def state_dir():
    override = os.environ.get("HARNESS_STATE_DIR")
    if override:
        return Path(override)
    return Path.home() / ".jira-harness" / "locks"


def lock_path(key):
    return state_dir() / f"{key}.lock"


def read_meta(path):
    try:
        return json.loads((path / "meta.json").read_text(encoding="utf-8"))
    except Exception:
        return {}


def acquire(key, ttl_minutes=120):
    """Create the lock. Returns (acquired, holder_meta)."""
    path = lock_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        path.mkdir()
    except FileExistsError:
        meta = read_meta(path)
        started = float(meta.get("startedAt") or 0)
        age_minutes = (time.time() - started) / 60 if started else None
        if not started or (age_minutes is not None and age_minutes > ttl_minutes):
            shutil.rmtree(path, ignore_errors=True)
            try:
                path.mkdir()
            except FileExistsError:
                return False, meta
        else:
            return False, meta
    meta = {
        "pid": os.getpid(),
        "startedAt": time.time(),
        "host": os.environ.get("COMPUTERNAME") or os.environ.get("HOSTNAME", ""),
    }
    (path / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return True, meta


def release(key):
    shutil.rmtree(lock_path(key), ignore_errors=True)


def main(argv):
    if len(argv) != 2:
        sys.exit(__doc__)
    action, key = argv
    if not KEY_RE.match(key):
        sys.exit(f"invalid Jira key {key!r}")
    if action == "acquire":
        ttl = int(os.environ.get("HARNESS_LOCK_TTL_MINUTES", "120"))
        acquired, meta = acquire(key, ttl)
        if not acquired:
            holder = meta.get("pid", "?")
            print(f"ticket {key} is locked by pid {holder}", file=sys.stderr)
            return 3
        print("lock acquired")
        return 0
    if action == "release":
        release(key)
        print("lock released")
        return 0
    if action == "status":
        meta = read_meta(lock_path(key))
        print(json.dumps(meta) if meta else "unlocked")
        return 0
    sys.exit(__doc__)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
