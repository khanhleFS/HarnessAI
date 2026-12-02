#!/usr/bin/env python3
"""Minimal Jira client (REST v2, stdlib only).

  jira.py get PROJ-123
  jira.py comment PROJ-123 "text"          ("-" reads stdin)
  jira.py transition PROJ-123 "In Review"

Env: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN,
     JIRA_REQUIRED_LABEL (default "ai-ready"),
     JIRA_ALLOWED_TRANSITIONS (default "In Review"),
     JIRA_COMMENT_DEDUPE (default "1"; set 0 to post even if the same body exists),
     JIRA_ALLOW_HTTP (default unset; https is required unless this is "1").
Flag: --dry-run prints the request instead of sending it.
"""

import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

KEY_RE = re.compile(r"^[A-Z][A-Z0-9_]*-[0-9]+$")
PREFIX = "[jira-harness] "
DRY_RUN = False


def env(name, default=None, required=False):
    value = os.environ.get(name, default)
    if required and not value:
        raise SystemExit(f"Missing env var {name}")
    return value


def validate_key(key):
    """Reject anything that is not a plain Jira issue key (also blocks path tricks)."""
    if not KEY_RE.match(key or ""):
        raise ValueError(f"invalid Jira key {key!r} (expected e.g. PROJ-123)")
    return key


def to_text(value):
    """Flatten a string or an Atlassian Document Format value to plain text."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return "".join(to_text(item) for item in value)
    if isinstance(value, dict):
        if value.get("type") == "text":
            return value.get("text", "")
        text = to_text(value.get("text")) + to_text(value.get("content"))
        if value.get("type") == "hardBreak":
            text += "\n"
        return text
    return str(value)


def clip(value, limit=2000):
    text = to_text(value)
    return text if len(text) <= limit else text[:limit] + " …[truncated]"


def base_url():
    url = env("JIRA_BASE_URL", required=True).rstrip("/")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise SystemExit(f"JIRA_BASE_URL is not a valid URL: {url!r}")
    if parsed.scheme != "https" and env("JIRA_ALLOW_HTTP") != "1":
        raise SystemExit(
            "JIRA_BASE_URL must use https (set JIRA_ALLOW_HTTP=1 for a local test server)"
        )
    return url


def _auth_header():
    credential = f"{env('JIRA_EMAIL', required=True)}:{env('JIRA_API_TOKEN', required=True)}"
    return "Basic " + base64.b64encode(credential.encode()).decode()


def _retry_delay(error, attempt):
    header = error.headers.get("Retry-After") if error.headers else None
    if header:
        try:
            return min(float(header), 5.0)
        except ValueError:
            pass
    return 1.0 + attempt


def call(method, path, body=None):
    if DRY_RUN:
        suffix = f" {json.dumps(body, ensure_ascii=False)}" if body is not None else ""
        print(f"DRY-RUN {method} {path}{suffix}")
        return {}
    url = base_url() + path
    data = json.dumps(body).encode() if body is not None else None
    headers = {
        "Authorization": _auth_header(),
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "jira-harness/0.2",
    }
    for attempt in range(3):
        request = urllib.request.Request(url, method=method, data=data, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as error:
            if error.code in (429, 500, 502, 503, 504) and attempt < 2:
                time.sleep(_retry_delay(error, attempt))
                continue
            detail = error.read().decode("utf-8", "replace")[:500]
            raise SystemExit(f"Jira HTTP {error.code}: {detail}")
        except urllib.error.URLError as error:
            if attempt < 2:
                time.sleep(1.0 + attempt)
                continue
            raise SystemExit(f"Jira connection error: {error.reason}")
    raise SystemExit("Jira request failed after retries")


def body_already_posted(comments, body):
    """True when an identical comment body is already on the ticket."""
    target = (body or "").strip()
    if not target:
        return False
    return any(to_text((item or {}).get("body")).strip() == target for item in comments or [])


def comment_exists(key, body):
    data = call("GET", f"/rest/api/2/issue/{key}/comment?maxResults=50")
    return body_already_posted(data.get("comments"), body)


def is_current_status(current, target):
    return bool(current) and current.strip().lower() == (target or "").strip().lower()


def cmd_get(key):
    key = validate_key(key)
    fields = "summary,description,status,labels,issuetype,priority,issuelinks,comment"
    data = call("GET", f"/rest/api/2/issue/{key}?fields={fields}")
    issue = data.get("fields") or {}
    required_label = env("JIRA_REQUIRED_LABEL", "ai-ready")
    labels = issue.get("labels") or []
    if required_label and required_label not in labels:
        raise SystemExit(
            f"Ticket {key} does not have required label {required_label!r}. Refusing to proceed."
        )
    out = [
        f"# {key}: {issue.get('summary', '')}",
        f"- Type: {(issue.get('issuetype') or {}).get('name', '-')}",
        f"- Status: {(issue.get('status') or {}).get('name', '-')}",
        f"- Priority: {(issue.get('priority') or {}).get('name', '-')}",
        f"- Labels: {', '.join(labels)}",
        "",
        "## Description",
        clip(issue.get("description"), 8000) or "(empty)",
    ]
    links = issue.get("issuelinks") or []
    if links:
        out += ["", "## Linked issues"]
        for link in links:
            other = link.get("outwardIssue") or link.get("inwardIssue") or {}
            summary = (other.get("fields") or {}).get("summary", "")
            out.append(
                f"- {(link.get('type') or {}).get('name', '-')}: {other.get('key', '?')} - {summary}"
            )
    comments = (issue.get("comment") or {}).get("comments") or []
    if comments:
        out += ["", "## Recent comments"]
        for comment in comments[-10:]:
            author = (comment.get("author") or {}).get("displayName", "unknown")
            out.append(f"- **{author}**: {clip(comment.get('body'), 2000)}")
    print("\n".join(out))


def cmd_comment(key, text):
    key = validate_key(key)
    text = sys.stdin.read() if text == "-" else text
    if not text.strip():
        raise SystemExit("Refusing to post an empty comment")
    body = PREFIX + text
    if env("JIRA_COMMENT_DEDUPE", "1") != "0" and comment_exists(key, body):
        print("comment already present; skipped")
        return
    call("POST", f"/rest/api/2/issue/{key}/comment", {"body": body})
    print("comment added")


def cmd_transition(key, name):
    key = validate_key(key)
    allowed = {
        item.strip().lower()
        for item in env("JIRA_ALLOWED_TRANSITIONS", "In Review").split(",")
        if item.strip()
    }
    if name.lower() not in allowed:
        raise SystemExit(f"Transition {name!r} not allowed. Allowed: {sorted(allowed)}")
    if DRY_RUN:
        call("POST", f"/rest/api/2/issue/{key}/transitions", {"transition": {"name": name}})
        return
    issue = call("GET", f"/rest/api/2/issue/{key}?fields=status")
    current = ((issue.get("fields") or {}).get("status") or {}).get("name", "")
    if is_current_status(current, name):
        print(f"already in {current!r}; nothing to do")
        return
    transitions = call("GET", f"/rest/api/2/issue/{key}/transitions").get("transitions") or []
    for transition in transitions:
        if transition.get("name", "").lower() == name.lower():
            call(
                "POST",
                f"/rest/api/2/issue/{key}/transitions",
                {"transition": {"id": transition["id"]}},
            )
            print(f"transitioned to {transition['name']}")
            return
    available = [transition.get("name") for transition in transitions]
    raise SystemExit(
        f"No transition named {name!r}. Available: {available}. Current status: {current!r}"
    )


def main(argv):
    global DRY_RUN
    args = [arg for arg in argv if arg != "--dry-run"]
    DRY_RUN = len(args) != len(argv)
    try:
        if len(args) == 2 and args[0] == "get":
            cmd_get(args[1])
        elif len(args) == 3 and args[0] == "comment":
            cmd_comment(args[1], args[2])
        elif len(args) == 3 and args[0] == "transition":
            cmd_transition(args[1], args[2])
        else:
            raise SystemExit(__doc__)
    except ValueError as error:
        raise SystemExit(str(error))


if __name__ == "__main__":
    main(sys.argv[1:])
