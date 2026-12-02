#!/usr/bin/env python3
"""Tests for scripts/ticket_lock.py.

Run with: python tests/test_ticket_lock.py
"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import ticket_lock  # noqa: E402


class LockTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="lock-")
        self.previous = os.environ.get("HARNESS_STATE_DIR")
        os.environ["HARNESS_STATE_DIR"] = self.dir

    def tearDown(self):
        if self.previous is None:
            os.environ.pop("HARNESS_STATE_DIR", None)
        else:
            os.environ["HARNESS_STATE_DIR"] = self.previous
        import shutil

        shutil.rmtree(self.dir, ignore_errors=True)

    def test_acquire_release_cycle(self):
        acquired, _ = ticket_lock.acquire("PROJ-1")
        self.assertTrue(acquired)
        meta = json.loads((ticket_lock.lock_path("PROJ-1") / "meta.json").read_text())
        self.assertEqual(meta["pid"], os.getpid())

        again, holder = ticket_lock.acquire("PROJ-1")
        self.assertFalse(again)
        self.assertEqual(holder["pid"], os.getpid())

        ticket_lock.release("PROJ-1")
        self.assertTrue(ticket_lock.acquire("PROJ-1")[0])

    def test_second_ticket_is_independent(self):
        ticket_lock.acquire("PROJ-1")
        self.assertTrue(ticket_lock.acquire("PROJ-2")[0])

    def test_stale_lock_is_taken_over(self):
        ticket_lock.acquire("PROJ-1")
        meta_path = ticket_lock.lock_path("PROJ-1") / "meta.json"
        meta = json.loads(meta_path.read_text())
        meta["startedAt"] = 0
        meta_path.write_text(json.dumps(meta))

        acquired, _ = ticket_lock.acquire("PROJ-1", ttl_minutes=1)
        self.assertTrue(acquired)

    def test_does_not_write_inside_repo(self):
        self.assertFalse(str(ticket_lock.lock_path("PROJ-1")).startswith(str(ROOT)))


if __name__ == "__main__":
    unittest.main(verbosity=2)
