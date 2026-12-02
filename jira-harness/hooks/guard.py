#!/usr/bin/env python3
"""PreToolUse guard for jira-harness.

Reads the Claude Code hook payload from stdin. Exit 2 blocks the call and shows
the reason to the agent; exit 0 allows it.

This is a heuristic layer, not a sandbox. It closes the obvious ways an agent
could force-push, push a protected branch, edit CI/secrets, merge a PR or
execute a downloaded script from a Bash command. A determined caller can still
find gaps: keep the container, the least-privilege token and branch protection
as the real boundary.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
from functools import lru_cache

PROTECTED_BRANCHES = {"main", "master", "develop", "release", "production", "prod"}
BRANCH_PREFIX = os.environ.get("HARNESS_BRANCH_PREFIX", "ai/")
ALLOW_CI_EDIT = os.environ.get("HARNESS_ALLOW_CI_EDIT") == "1"

# Written from Bash or the file tools only under HARNESS_ALLOW_CI_EDIT=1.
GUARDED_WRITE = (
    r"\.github/workflows/",
    r"\.gitlab-ci\.yml$",
    r"Jenkinsfile$",
    r"\.git/",
    r"\.claude/",
    r"hooks/guard\.py$",
    r"hooks/hooks\.json$",
)

# Secrets: never read, never written.
SECRET_PATHS = (
    r"\.env\b",
    r"\.ssh/",
    r"\.aws/",
    r"\.npmrc$",
    r"\.netrc$",
    r"\.git-credentials$",
    r"id_(rsa|ed25519|ecdsa)(\.pub)?$",
    r"gh/hosts\.ya?ml$",
)

ENV_SECRETS = re.compile(
    r"\$\{?(JIRA_API_TOKEN|JIRA_EMAIL|GITHUB_TOKEN|GH_TOKEN|ANTHROPIC_API_KEY"
    r"|AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY)\b"
)

WRITE_VERB = re.compile(
    r"(^|[;&|]\s*)(sudo\s+)?("
    r"sed\s+(-[a-zA-Z]*i|--in-place)|tee\b|cp\b|mv\b|rm\b|install\b|truncate\b|dd\b|"
    r"chmod\b|chown\b|ln\b|touch\b|mkdir\b|python[0-9.]*\s+-c|perl\s+-[a-z]*i"
    r")"
)

PREFIXES = {"sudo", "command", "exec", "nohup", "time", "env"}
GIT_VALUE_FLAGS = {"-C", "-c", "--git-dir", "--work-tree", "--namespace"}
GIT_BOOL_FLAGS = {"--no-pager", "-p", "--paginate", "--literal-pathspecs"}


def _plain(path: str) -> str:
    return path.replace("\\", "/").strip()


def _basename(path: str) -> str:
    return _plain(path).rstrip("/").rsplit("/", 1)[-1]


def _clean(token: str) -> str:
    """Strip shell decoration so `$(git`, `origin` and `main)` compare cleanly."""
    return token.strip().lstrip("$(\"'`").rstrip(")\"'`;")


def _tokens(segment: str) -> list[str]:
    try:
        return shlex.split(segment)
    except ValueError:
        return segment.split()


def _segments(command: str, depth: int = 0):
    """Yield each simple command, descending into quoted sh -c / eval payloads."""
    for raw in re.split(r"&&|\|\||;|\n|\|", command):
        raw = raw.strip()
        if raw:
            yield raw
    if depth >= 3:
        return
    for token in _tokens(command):
        if " " in token and re.search(r"\b(git|gh|sh|bash|eval)\b", token):
            yield from _segments(token, depth + 1)


def matches_path(patterns, text: str, command: bool = False) -> bool:
    """Match a path fragment at a path boundary (or after shell punctuation)."""
    prefix = r"(^|[\s/'\"=(])" if command else r"(^|/)"
    return any(re.search(prefix + pattern, text, re.IGNORECASE) for pattern in patterns)


def _is_example_env(path: str) -> bool:
    name = _basename(path)
    return name.startswith(".env.") and name.endswith((".example", ".sample", ".template"))


@lru_cache(maxsize=32)
def current_branch(cwd: str) -> str:
    for args in (
        ["git", "symbolic-ref", "--short", "HEAD"],
        ["git", "rev-parse", "--abbrev-ref", "HEAD"],
    ):
        try:
            result = subprocess.run(
                args, cwd=cwd or None, capture_output=True, text=True, timeout=5
            )
        except Exception:
            return ""
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    return ""


def _git_subcommand(tokens: list[str], name: str) -> int:
    """Index of `git <name>`, skipping global flags and their values."""
    for index, token in enumerate(tokens):
        if _basename(_clean(token)) != "git":
            continue
        cursor = index + 1
        while cursor < len(tokens):
            candidate = _clean(tokens[cursor])
            if candidate in GIT_VALUE_FLAGS:
                cursor += 2
                continue
            if candidate in GIT_BOOL_FLAGS or candidate.startswith("-"):
                cursor += 1
                continue
            break
        if cursor < len(tokens) and _clean(tokens[cursor]) == name:
            return cursor
    return -1


def _push_reason(tokens: list[str], cwd: str) -> str | None:
    index = _git_subcommand(tokens, "push")
    if index < 0:
        return None
    for arg in (_clean(token) for token in tokens[index + 1:]):
        if arg in {
            "-f", "--force", "-d", "--delete", "--mirror", "--all", "--tags",
            "--prune", "--no-verify", "--force-with-lease", "--force-if-includes",
        } or arg.startswith("--force") or arg.startswith("+"):
            return f"git push option '{arg}' is not allowed (no force/delete/tags/mirror)."
        ref = arg.split(":")[-1].replace("refs/heads/", "")
        if ref in PROTECTED_BRANCHES:
            return f"pushing to protected branch '{ref}' is not allowed. Push {BRANCH_PREFIX}* only."
    branch = current_branch(cwd)
    if not branch.startswith(BRANCH_PREFIX):
        return (
            f"current branch '{branch}' does not start with '{BRANCH_PREFIX}'. "
            f"Only {BRANCH_PREFIX}* branches may be pushed."
        )
    return None


def _commit_reason(tokens: list[str], cwd: str) -> str | None:
    if _git_subcommand(tokens, "commit") < 0:
        return None
    branch = current_branch(cwd)
    if branch in PROTECTED_BRANCHES:
        return f"committing on protected branch '{branch}' is not allowed; create a {BRANCH_PREFIX}* branch first."
    return None


def _git_admin_reason(tokens: list[str]) -> str | None:
    if _git_subcommand(tokens, "config") >= 0 and any(
        _clean(token) in ("--global", "--system") or _clean(token).startswith("alias.")
        for token in tokens
    ):
        return "changing global git config or aliases is not allowed."
    remote = _git_subcommand(tokens, "remote")
    if remote >= 0 and any(
        _clean(token) in ("add", "set-url", "remove", "rename") for token in tokens[remote + 1:]
    ):
        return "changing git remotes is not allowed."
    return None


def _gh_reason(tokens: list[str]) -> str | None:
    names = [_basename(_clean(token)) for token in tokens]
    if "gh" not in names:
        return None
    start = names.index("gh")
    rest = [_clean(token) for token in tokens[start + 1:]]
    if rest[:2] in (["pr", "merge"], ["pr", "close"], ["pr", "reopen"]):
        return "merging/closing PRs is reserved for humans."
    if rest[:2] == ["auth", "token"]:
        return "printing the GitHub token is not allowed."
    if rest and rest[0] == "api":
        method = "GET"
        for position, arg in enumerate(rest[1:]):
            if arg in ("-X", "--method") and position + 2 < len(rest):
                method = rest[position + 2].upper()
            elif arg.startswith("--method="):
                method = arg.split("=", 1)[1].upper()
        writes = method not in ("GET", "HEAD") or any(
            arg in ("-f", "--field", "-F", "--raw-field", "--input")
            or arg.startswith(("--field=", "--raw-field=", "--input="))
            for arg in rest[1:]
        )
        if writes:
            return "gh api writes are not allowed; only GET/HEAD requests may pass."
    return None


def _rm_reason(tokens: list[str]) -> str | None:
    if not tokens or _basename(_clean(tokens[0])) != "rm":
        return None
    if "--no-preserve-root" in tokens:
        return "rm --no-preserve-root is not allowed."
    for token in tokens[1:]:
        if token.startswith("-"):
            continue
        value = token.strip("'\"")
        if value in {"/", "/*", "~", "~/", "$HOME", "$HOME/", "..", "../", "*"}:
            return f"destructive rm on '{value}' is not allowed."
    return None


def _download_exec_reason(command: str) -> str | None:
    if re.search(r"(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b", command):
        return "piping a download into a shell is not allowed."
    if re.search(r"\b(curl|wget)\b", command) and re.search(
        r"\b(ba|z|da|k)?sh\s+[^\s|;&]+", command
    ):
        return "downloading and executing a script in one command is not allowed."
    return None


def _secret_reason(command: str) -> str | None:
    if ENV_SECRETS.search(command):
        return "reading secret environment variables is not allowed."
    if re.search(r"\bprintenv\b", command):
        return "printenv is not allowed."
    if re.match(r"^\s*env\s*$", command) or re.match(r"^\s*env\s*\|", command):
        return "listing the environment is not allowed."
    stripped = re.sub(r"\.env\.(example|sample|template)\b", "", command)
    if matches_path(SECRET_PATHS, _plain(stripped), command=True):
        return "access to secret/credential files is not allowed."
    return None


def _bash_write_reason(command: str) -> str | None:
    if ALLOW_CI_EDIT:
        return None
    if not WRITE_VERB.search(command) and not re.search(r">>?", command):
        return None
    if matches_path(GUARDED_WRITE, _plain(command), command=True):
        return (
            "editing CI config, git internals or guard files is not allowed "
            "(set HARNESS_ALLOW_CI_EDIT=1 to override on purpose)."
        )
    return None


def check_command(command: str, cwd: str) -> str | None:
    """Return a block reason for one Bash command, or None to allow it."""
    for segment in _segments(command):
        tokens = _tokens(segment)
        while tokens and _clean(tokens[0]) in PREFIXES:
            tokens = tokens[1:]
        if not tokens:
            continue
        for reason in (
            _push_reason(tokens, cwd),
            _commit_reason(tokens, cwd),
            _git_admin_reason(tokens),
            _gh_reason(tokens),
            _rm_reason(tokens),
        ):
            if reason:
                return reason
    for reason in (
        _secret_reason(command),
        _download_exec_reason(command),
        _bash_write_reason(command),
    ):
        if reason:
            return reason
    return None


def check_path(path: str) -> str | None:
    """Return a block reason for one Edit/Write target, or None to allow it."""
    normalized = _plain(path)
    if not normalized or _is_example_env(normalized):
        return None
    if matches_path(SECRET_PATHS, normalized):
        return f"access to '{path}' is not allowed (secret/credential file)."
    if ALLOW_CI_EDIT:
        return None
    if matches_path(GUARDED_WRITE, normalized):
        return (
            f"editing '{path}' is not allowed (CI config, git internals or guard files). "
            "Set HARNESS_ALLOW_CI_EDIT=1 to override on purpose."
        )
    return None


def evaluate(payload: dict) -> str | None:
    """Return a block reason for one hook payload, or None to allow the call."""
    tool = payload.get("tool_name", "")
    tool_input = payload.get("tool_input") or {}
    cwd = payload.get("cwd") or os.getcwd()
    if tool == "Bash":
        return check_command(tool_input.get("command") or "", cwd)
    if tool in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        return check_path(tool_input.get("file_path") or tool_input.get("notebook_path") or "")
    return None


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return 0
    try:
        reason = evaluate(payload)
    except Exception as exc:  # fail open, but leave a trace instead of dying silently
        print(f"[jira-harness guard] internal error: {exc}", file=sys.stderr)
        return 0
    if reason:
        print(f"[jira-harness guard] BLOCKED: {reason}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
