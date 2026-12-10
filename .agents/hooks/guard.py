#!/usr/bin/env python3
"""PreToolUse safety guardrail hook for autonomous development.

Contract (PreToolUse requires explicit `decision` on stdout):
- Reads camelCase JSON payload from stdin.
- Outputs {"decision": "deny", "reason": "..."} for blocked operations (secrets,
  destructive git, prod deploys, banned commit wording, hook edits).
- Outputs {"decision": "force_ask", "reason": "..."} for editing Planner-owned
  spec files (AGENTS.md, docs/FRD.md, docs/product-decisions.md) so the Planner
  chat can update them with 1-click human approval while Builder shifts cannot
  silently mutate specs.
- Outputs {"decision": "ask"} for safe unsandboxed (`BypassSandbox: true`) commands
  so native approval prompts and Always-Allow cache still apply.
- Outputs {"decision": "allow"} for safe file operations and sandboxed commands.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

PROTECTED_SPEC_FILES = {
    "agents.md",
    "docs/frd.md",
    "docs/product-decisions.md",
}

PROTECTED_PREFIXES = (
    ".agents/hooks/",
    ".githooks/",
)

FORBIDDEN_COMMIT_PATTERNS = [
    (r"\bdevfest\b", "forbidden event name"),
    (r"\bkasthiram\b", "forbidden event name"),
    (r"\bclaude\b", "AI tool name"),
    (r"\bantigravity\b", "AI tool name"),
    (r"\bgemini\b", "AI model/tool name"),
    (r"co-authored-by\s*:", "AI/co-author trailer"),
    (r"generated\s+(with|by)\b", "AI attribution footer"),
]

SECRET_FILE_PATTERNS = [
    r"(^|/)\.env($|\.(?!example$))",
    r"\.(pem|key|p12|pfx)$",
    r"(^|/)[^/]*(service[-_]?account|firebase[-_]?adminsdk|credentials)[^/]*\.json$",
    r"(^|/)\.ssh(/|$)",
    r"(^|/)secrets(/|$)",
]

DESTRUCTIVE_CMD_PATTERNS = [
    (r"\bgit\s+push\b[^\n]*\b(main|master)\b", "pushing directly to main/master is human-only"),
    (r"\bgit\s+push\b[^\n]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s--mirror\b|\s--delete\b)", "force/mirror/delete git push is blocked"),
    (r"\bgit\s+reset\s+--hard\b", "git reset --hard is blocked"),
    (r"\bgit\s+branch\s+-D\b", "git branch -D is blocked"),
    (r"\bgit\s+clean\s+-[a-zA-Z]*f", "git clean -f is blocked"),
    (r"\bgit\s+rebase\b", "git rebase is blocked"),
    (r"\bgit\s+commit\b[^\n]*--amend\b", "git commit --amend is blocked"),
    (r"\bgit\s+checkout\s+--\s+\.", "git checkout -- . is blocked"),
    (r"\bgit\s+restore\b", "git restore is blocked"),
    (r"\bgit\s+stash\s+(drop|clear)\b", "git stash drop/clear is blocked"),
    (r"\bgit\s+switch\b[^\n]*(\s-f\b|\s--force\b|\s--discard-changes\b)", "destructive git switch is blocked"),
    (r"\bgit\s+pull\b[^\n]*--rebase\b", "git pull --rebase is blocked"),
    (r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r", "rm -rf is blocked"),
    (r"\bremove-item\b[^\n]*(-recurse\b|\s-r\b)", "Remove-Item -Recurse is blocked"),
]

HUMAN_ONLY_CMD_PATTERNS = [
    (r"\bfirebase\s+deploy\b", "firebase deploy is human-only"),
    (r"\bgcloud\s+run\s+deploy\b", "gcloud run deploy is human-only"),
    (r"\bgcloud\s+billing\b", "gcloud billing commands are human-only"),
    (r"\bgh\s+repo\s+edit\b[^\n]*--visibility\b", "changing repo visibility is human-only"),
    (r"\bgh\s+pr\s+merge\b[^\n]*(--base\s+main|\bmain\b)", "merging into main is human-only"),
    (r"\b(npm|pnpm)\s+audit\b[^\n]*--?fix\b", "automatic audit --fix is blocked; review dependency changes explicitly"),
]

ENV_DUMP_CMD_PATTERNS = [
    (r"(^|[;&|]\s*)(printenv|env)\s*($|[;&|])", "dumping environment variables is blocked"),
    (r"\b(get-childitem|gci|dir|ls)\s+env:", "listing environment variables is blocked"),
    (r"\$env:[a-zA-Z0-9_]*(key|secret|token|pass|cred|private)", "printing secret env vars is blocked"),
    (r"\becho\b[^\n]*\$[a-zA-Z0-9_]*(key|secret|token|pass|cred|private)", "printing secret env vars is blocked"),
    (r"\b(cat|type|get-content|gc|more|less|head|tail|notepad)\b[^\n]*\.env(\.[a-zA-Z0-9_-]+)?(?<!\.env\.example)\b", "reading .env files is blocked"),
    (r"\b(cat|type|get-content|gc)\b[^\n]*\.(pem|key)\b", "reading private key files is blocked"),
    (r"\b(cat|type|get-content|gc)\b[^\n]*(service[-_]?account|firebase[-_]?adminsdk|credentials)[^\n]*\.json", "reading credential JSON files is blocked"),
]


def allow() -> dict[str, str]:
    return {"decision": "allow"}


def ask() -> dict[str, str]:
    return {"decision": "ask"}


def force_ask(reason: str) -> dict[str, str]:
    return {"decision": "force_ask", "reason": reason}


def deny(reason: str) -> dict[str, str]:
    return {"decision": "deny", "reason": reason}


def normalize_rel_path(raw_path: str, cwd: str | None = None) -> str:
    norm = raw_path.replace("\\", "/").strip()
    if cwd:
        cwd_norm = cwd.replace("\\", "/").rstrip("/")
        if norm.lower().startswith(cwd_norm.lower() + "/"):
            norm = norm[len(cwd_norm) + 1 :]
    norm = re.sub(r"^\./", "", norm)
    return norm.lower()


def is_secret_path(rel_path: str) -> bool:
    for pattern in SECRET_FILE_PATTERNS:
        if re.search(pattern, rel_path, flags=re.IGNORECASE):
            return True
    return False


def is_protected_hook_path(rel_path: str) -> bool:
    for prefix in PROTECTED_PREFIXES:
        if rel_path.startswith(prefix) or f"/{prefix}" in rel_path:
            return True
    return False


def is_protected_spec_path(rel_path: str) -> bool:
    if rel_path in PROTECTED_SPEC_FILES:
        return True
    for spec in PROTECTED_SPEC_FILES:
        if rel_path.endswith("/" + spec):
            return True
    return False


def check_forbidden_commit_text(text: str) -> str | None:
    for pattern, label in FORBIDDEN_COMMIT_PATTERNS:
        if re.search(pattern, text, flags=re.IGNORECASE):
            return f"Blocked git commit/PR wording: contains {label} matching /{pattern}/."
    return None


def evaluate(payload: dict) -> dict:
    tool_call = payload.get("toolCall") or {}
    tool_name = (tool_call.get("name") or "").strip().lower()
    args = tool_call.get("args") or {}
    cwd = payload.get("cwd") or ""

    # 1. File tools: read_file, edit_file, write_file
    if tool_name in {"read_file", "edit_file", "write_file"}:
        raw_path = str(args.get("Path") or args.get("path") or "")
        if not raw_path:
            return allow()
        rel_path = normalize_rel_path(raw_path, cwd)
        if is_secret_path(rel_path):
            return deny(f"Blocked access to secret/credential path: {raw_path}")
        if tool_name in {"edit_file", "write_file"} and is_protected_hook_path(rel_path):
            return deny(
                f"Protected guardrail hook file ({raw_path}). Hook files may only be "
                "edited manually outside autonomous runs."
            )
        if tool_name in {"edit_file", "write_file"} and is_protected_spec_path(rel_path):
            return force_ask(
                f"Protected spec file ({raw_path}) - approve only in Planner/Sync sessions."
            )
        return allow()

    # 2. Shell tool: run_command
    if tool_name == "run_command":
        cmd = str(args.get("CommandLine") or args.get("command") or "")
        if not cmd:
            return allow()

        for pattern, reason in DESTRUCTIVE_CMD_PATTERNS:
            if re.search(pattern, cmd, flags=re.IGNORECASE):
                return deny(f"Blocked destructive command: {reason}.")

        for pattern, reason in HUMAN_ONLY_CMD_PATTERNS:
            if re.search(pattern, cmd, flags=re.IGNORECASE):
                return deny(f"Blocked human-only operation: {reason}.")

        for pattern, reason in ENV_DUMP_CMD_PATTERNS:
            if re.search(pattern, cmd, flags=re.IGNORECASE):
                return deny(f"Blocked secret exposure: {reason}.")

        # Block shell writes to protected spec/guardrail files
        protected_targets = [
            r"(?:>|>>|set-content|out-file|add-content|tee|mv|move-item|cp|copy-item|rm|remove-item)\b[^\n]*(agents\.md|docs[/\\]frd\.md|docs[/\\]product-decisions\.md|\.agents[/\\]hooks|\.githooks)",
        ]
        for pattern in protected_targets:
            if re.search(pattern, cmd, flags=re.IGNORECASE):
                return deny(
                    "Blocked shell modification of protected spec/guardrail file. "
                    "Log proposed updates in docs/handover/ instead."
                )

        # Check git commit / gh pr wording (inline flags and -F message files)
        if re.search(r"\b(git\s+commit|gh\s+pr\s+(create|edit|comment))\b", cmd, flags=re.IGNORECASE):
            err = check_forbidden_commit_text(cmd)
            if err:
                return deny(err)

            file_match = re.search(r"(?:\s-F|\s--file|\s--body-file)\s+[\"']?([^\s\"';]+)[\"']?", cmd)
            if file_match and cwd:
                msg_path = Path(file_match.group(1))
                if not msg_path.is_absolute():
                    msg_path = Path(cwd) / msg_path
                if msg_path.is_file():
                    try:
                        file_text = msg_path.read_text(encoding="utf-8", errors="ignore")
                        err = check_forbidden_commit_text(file_text)
                        if err:
                            return deny(err)
                    except OSError:
                        pass

        if args.get("BypassSandbox") is True:
            return ask()

        return allow()

    return allow()


def main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps(allow()))
        return 0
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        print(json.dumps(allow()))
        return 0

    result = evaluate(payload)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
