#!/usr/bin/env python3
"""Minimal Jira Cloud client (REST v2, stdlib only).

  jira.py get PROJ-123            -> ticket as markdown spec (refuses if required label missing)
  jira.py comment PROJ-123 "text" -> add comment ("-" reads stdin)
  jira.py transition PROJ-123 "In Review"  -> only allowlisted transitions
Env: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_REQUIRED_LABEL (default ai-ready),
     JIRA_ALLOWED_TRANSITIONS (default "In Review,Code Review")
"""
import base64, json, os, sys, urllib.error, urllib.request

PREFIX = "[jira-harness] "


def env(name, default=None, required=False):
    v = os.environ.get(name, default)
    if required and not v:
        sys.exit(f"Missing env var {name}")
    return v


def call(method, path, body=None):
    base = env("JIRA_BASE_URL", required=True).rstrip("/")
    cred = f"{env('JIRA_EMAIL', required=True)}:{env('JIRA_API_TOKEN', required=True)}"
    auth = base64.b64encode(cred.encode()).decode()
    req = urllib.request.Request(
        base + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Basic {auth}", "Content-Type": "application/json",
                 "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        sys.exit(f"Jira HTTP {e.code}: {e.read().decode()[:500]}")


def clip(s, n=2000):
    s = s or ""
    return s if len(s) <= n else s[:n] + " …[truncated]"


def cmd_get(key):
    fields = "summary,description,status,labels,issuetype,priority,issuelinks,comment"
    d = call("GET", f"/rest/api/2/issue/{key}?fields={fields}")
    f = d["fields"]
    need = env("JIRA_REQUIRED_LABEL", "ai-ready")
    if need and need not in (f.get("labels") or []):
        sys.exit(f"Ticket {key} does not have required label '{need}'. Refusing to proceed.")
    out = [f"# {key}: {f['summary']}",
           f"- Type: {f['issuetype']['name']}",
           f"- Status: {f['status']['name']}",
           f"- Priority: {(f.get('priority') or {}).get('name', '-')}",
           f"- Labels: {', '.join(f.get('labels') or [])}",
           "", "## Description", clip(f.get("description"), 8000) or "(empty)"]
    links = f.get("issuelinks") or []
    if links:
        out += ["", "## Linked issues"]
        for l in links:
            other = l.get("outwardIssue") or l.get("inwardIssue") or {}
            out.append(f"- {l['type']['name']}: {other.get('key')} - "
                       f"{(other.get('fields') or {}).get('summary', '')}")
    comments = (f.get("comment") or {}).get("comments", [])[-10:]
    if comments:
        out += ["", "## Recent comments"]
        for c in comments:
            out.append(f"- **{c['author']['displayName']}**: {clip(c['body'])}")
    print("\n".join(out))


def cmd_comment(key, text):
    if text == "-":
        text = sys.stdin.read()
    call("POST", f"/rest/api/2/issue/{key}/comment", {"body": PREFIX + text})
    print("comment added")


def cmd_transition(key, name):
    allowed = {x.strip().lower() for x in env("JIRA_ALLOWED_TRANSITIONS", "In Review,Code Review").split(",")}
    if name.lower() not in allowed:
        sys.exit(f"Transition '{name}' not allowed. Allowed: {sorted(allowed)}")
    ts = call("GET", f"/rest/api/2/issue/{key}/transitions")["transitions"]
    for t in ts:
        if t["name"].lower() == name.lower():
            call("POST", f"/rest/api/2/issue/{key}/transitions", {"transition": {"id": t["id"]}})
            print(f"transitioned to {t['name']}")
            return
    sys.exit(f"No available transition named '{name}'. Available: {[t['name'] for t in ts]}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) >= 2 and a[0] == "get":
        cmd_get(a[1])
    elif len(a) >= 3 and a[0] == "comment":
        cmd_comment(a[1], a[2])
    elif len(a) >= 3 and a[0] == "transition":
        cmd_transition(a[1], a[2])
    else:
        sys.exit(__doc__)
