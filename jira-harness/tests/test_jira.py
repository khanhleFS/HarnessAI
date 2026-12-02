#!/usr/bin/env python3
"""Unit tests for scripts/jira.py pure helpers.

Run with: python tests/test_jira.py
"""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import jira  # noqa: E402


class KeyValidationTest(unittest.TestCase):
    def test_accepts_plain_keys(self):
        for key in ("PROJ-123", "ABC-1", "ABC_1-9", "A1-42"):
            with self.subTest(key=key):
                self.assertEqual(jira.validate_key(key), key)

    def test_rejects_anything_else(self):
        for key in ("proj-1", "PROJ", "PROJ-", "PROJ-1/../2", "../../etc/passwd", "", None):
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    jira.validate_key(key)


class TextTest(unittest.TestCase):
    def test_plain_strings_pass_through(self):
        self.assertEqual(jira.to_text("hello"), "hello")
        self.assertEqual(jira.to_text(None), "")
        self.assertEqual(jira.to_text(42), "42")

    def test_adf_document_flattens(self):
        document = {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": "Hello"},
                        {"type": "text", "text": " world"},
                    ],
                }
            ],
        }
        self.assertEqual(jira.to_text(document), "Hello world")

    def test_hard_break_becomes_newline(self):
        document = {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": "a"},
                        {"type": "hardBreak"},
                        {"type": "text", "text": "b"},
                    ],
                }
            ],
        }
        self.assertEqual(jira.to_text(document), "a\nb")

    def test_clip_truncates(self):
        self.assertEqual(jira.clip("abcdef", 3), "abc …[truncated]")
        self.assertEqual(jira.clip("abcdef", 10), "abcdef")


class DedupeTest(unittest.TestCase):
    def test_detects_identical_comment(self):
        comments = [{"body": "first"}, {"body": "[jira-harness] done"}]
        self.assertTrue(jira.body_already_posted(comments, "[jira-harness] done"))

    def test_detects_adf_comment(self):
        comments = [{"body": {"type": "doc", "content": [{"type": "text", "text": "done"}]}}]
        self.assertTrue(jira.body_already_posted(comments, "done"))

    def test_ignores_different_or_empty(self):
        self.assertFalse(jira.body_already_posted([{"body": "first"}], "second"))
        self.assertFalse(jira.body_already_posted([], "anything"))
        self.assertFalse(jira.body_already_posted([{"body": "x"}], "  "))


class TransitionTest(unittest.TestCase):
    def test_matches_case_insensitively(self):
        self.assertTrue(jira.is_current_status("In Review", "in review"))

    def test_rejects_empty_or_different(self):
        self.assertFalse(jira.is_current_status("", "In Review"))
        self.assertFalse(jira.is_current_status("Done", "In Review"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
