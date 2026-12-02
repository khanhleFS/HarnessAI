#!/usr/bin/env python3
"""PreToolUse guard for jira-harness. Exit code 2 = block (stderr is shown to Claude)."""
import json, os, re, shlex, subprocess, sys

PROTECTED = {"main", "master", "develop", "release", "production", "prod"}
BRANCH_PREFIX = os.environ.get("HARNESS_BRANCH_PREFIX", "ai/")


def block(msg):
    print(f"[jira-harness guard] BLOCKED: {msg}", file=sys.stderr)
    sys.exit(2)


def current_branch(cwd):
    try:
        r = subprocess.run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=cwd,
                           capture_output=True, text=True, timeout=5)
        return r.stdout.strip()
    except Exception:
        return ""


def tokens(seg):
    try:
        return shlex.split(seg)
    except ValueError:
        return seg.split()


def check_git_push(seg, cwd):
    t = tokens(seg)
    if "push" not in t:
        return
    args = t[t.index("push") + 1:]
    for a in args:
        if a in ("-f", "--force", "--force-with-lease", "-d", "--delete", "--mirror", "--all") \
                or a.startswith("--force-with-lease=") or a.startswith("+"):
            block(f"git push option '{a}' is not allowed (no force/delete/mirror).")
        ref = a.split(":")[-1].replace("refs/heads/", "")
        if ref in PROTECTED:
            block(f"pushing to protected branch '{ref}' is not allowed. Push {BRANCH_PREFIX}* only.")
    br = current_branch(cwd)
    if not br.startswith(BRANCH_PREFIX):
        block(f"current branch '{br}' does not start with '{BRANCH_PREFIX}'. Only {BRANCH_PREFIX}* branches may be pushed.")


def check_bash(cmd, cwd):
    for seg in re.split(r"&&|\|\||;|\n|\|", cmd):
        seg = seg.strip()
        if re.search(r"\bgit\b.*\bpush\b", seg):
            check_git_push(seg, cwd)
        if re.search(r"\bgh\s+pr\s+(merge|close)\b", seg):
            block("merging/closing PRs is reserved for humans.")
        if re.search(r"\bgh\s+(repo|release)\s+(delete|create)\b", seg):
            block("repo/release management is not allowed.")
        if re.search(r"\bgit\s+remote\s+(add|set-url)\b", seg):
            block("changing git remotes is not allowed.")
    if re.search(r"(curl|wget)[^|;&]*\|\s*(sudo\s+)?(ba|z)?sh\b", cmd):
        block("piping downloads into a shell is not allowed.")
    if re.search(r"\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\s+(/|~|\$HOME)(\s|$)", cmd):
        block("destructive rm on root/home is not allowed.")
    scrubbed = re.sub(r"\.env\.(example|sample|template)", "", cmd)
    if re.search(r"(\.env\b|\.ssh/|\.aws/|id_rsa|\.npmrc|\.git-credentials|\.netrc)", scrubbed):
        block("access to secret/credential files is not allowed.")
    if re.search(r"\$\{?(JIRA_API_TOKEN|GITHUB_TOKEN|GH_TOKEN|ANTHROPIC_API_KEY)", cmd) \
            or re.match(r"^\s*(printenv|env)\s*$", cmd):
        block("reading secret environment variables is not allowed.")


def check_file(path):
    if os.environ.get("HARNESS_ALLOW_CI_EDIT") == "1":
        return
    p = path.replace("\\", "/")
    risky = (r"(^|/)\.github/workflows/", r"(^|/)\.gitlab-ci\.yml$", r"(^|/)Jenkinsfile$",
             r"(^|/)\.env($|\.)", r"(^|/)\.git/", r"(^|/)\.claude/")
    if re.search(r"\.env\.(example|sample|template)$", p):
        return
    for rx in risky:
        if re.search(rx, p):
            block(f"editing '{path}' is not allowed (CI/secrets/git internals). Set HARNESS_ALLOW_CI_EDIT=1 to override on purpose.")


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        sys.exit(0)
    tool = data.get("tool_name", "")
    ti = data.get("tool_input") or {}
    cwd = data.get("cwd") or os.getcwd()
    if tool == "Bash":
        check_bash(ti.get("command", ""), cwd)
    elif tool in ("Edit", "Write", "MultiEdit"):
        check_file(ti.get("file_path", ""))
    sys.exit(0)


if __name__ == "__main__":
    main()
