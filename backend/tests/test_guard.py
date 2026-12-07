"""Day-1 mandatory verification tests for .agents/hooks/guard.py.

Feeds realistic camelCase PreToolUse JSON payloads over stdin to guard.py
and verifies exact `deny`, `ask`, and `allow` responses.
"""

from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
GUARD_SCRIPT = REPO_ROOT / ".agents" / "hooks" / "guard.py"


def run_guard(tool_name: str, args: dict, cwd: str | None = None) -> dict:
    payload = {
        "hookEventName": "PreToolUse",
        "cwd": cwd or str(REPO_ROOT),
        "toolCall": {
            "id": "tool_test_01",
            "name": tool_name,
            "args": args,
        },
    }
    proc = subprocess.run(
        [sys.executable, str(GUARD_SCRIPT)],
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        check=True,
        timeout=10,
    )
    return json.loads(proc.stdout.strip())


class TestGuardHook(unittest.TestCase):
    def test_denies_env_read_and_write(self) -> None:
        res_read = run_guard("read_file", {"Path": str(REPO_ROOT / "backend" / ".env")})
        self.assertEqual(res_read.get("decision"), "deny")

        res_local = run_guard("edit_file", {"Path": str(REPO_ROOT / "frontend" / ".env.local")})
        self.assertEqual(res_local.get("decision"), "deny")

    def test_allows_env_example(self) -> None:
        res = run_guard("read_file", {"Path": str(REPO_ROOT / ".env.example")})
        self.assertEqual(res, {"decision": "allow"})

    def test_denies_secret_key_files(self) -> None:
        for name in ["gee-service-account.json", "firebase-adminsdk-abc.json", "server.pem"]:
            res = run_guard("read_file", {"Path": str(REPO_ROOT / name)})
            self.assertEqual(res.get("decision"), "deny", f"Expected deny for {name}")

    def test_force_asks_on_protected_spec_edits_and_denies_hook_edits(self) -> None:
        for rel in [
            "AGENTS.md",
            "docs/FRD.md",
            "docs/product-decisions.md",
        ]:
            res = run_guard("edit_file", {"Path": str(REPO_ROOT / rel)})
            self.assertEqual(res.get("decision"), "force_ask", f"Expected force_ask editing {rel}")

        for rel in [
            ".agents/hooks/guard.py",
            ".githooks/commit-msg",
        ]:
            res = run_guard("edit_file", {"Path": str(REPO_ROOT / rel)})
            self.assertEqual(res.get("decision"), "deny", f"Expected deny editing {rel}")

    def test_allows_reading_protected_specs_and_editing_normal_code(self) -> None:
        self.assertEqual(run_guard("read_file", {"Path": str(REPO_ROOT / "docs/FRD.md")}), {"decision": "allow"})
        self.assertEqual(run_guard("read_file", {"Path": str(REPO_ROOT / "AGENTS.md")}), {"decision": "allow"})
        self.assertEqual(
            run_guard("edit_file", {"Path": str(REPO_ROOT / "backend/app/main.py")}),
            {"decision": "allow"},
        )
        self.assertEqual(
            run_guard("write_file", {"Path": str(REPO_ROOT / "docs/handover/2026-12-07-01-init.md")}),
            {"decision": "allow"},
        )

    def test_denies_destructive_git_and_main_push(self) -> None:
        blocked = [
            "git push origin main",
            "git push -u origin feat/1-init --force",
            "git reset --hard HEAD~1",
            "git branch -D feat/1-init",
            "git clean -fd",
            "git rebase develop",
            "git commit --amend -m 'fix'",
            "rm -rf backend",
            "Remove-Item frontend -Recurse -Force",
        ]
        for cmd in blocked:
            res = run_guard("run_command", {"CommandLine": cmd})
            self.assertEqual(res.get("decision"), "deny", f"Expected deny for: {cmd}")

    def test_denies_human_only_deploy_and_visibility(self) -> None:
        blocked = [
            "firebase deploy --only hosting",
            "gcloud run deploy canopied-api --region asia-south1",
            "gh repo edit --visibility public",
            "gh pr merge 12 --base main",
            "pnpm audit --fix",
        ]
        for cmd in blocked:
            res = run_guard("run_command", {"CommandLine": cmd})
            self.assertEqual(res.get("decision"), "deny", f"Expected deny for: {cmd}")

    def test_denies_env_dumps(self) -> None:
        blocked = [
            "printenv",
            "Get-ChildItem Env:",
            "Write-Output $env:GEMINI_API_KEY",
            "Get-Content backend/.env",
        ]
        for cmd in blocked:
            res = run_guard("run_command", {"CommandLine": cmd})
            self.assertEqual(res.get("decision"), "deny", f"Expected deny for: {cmd}")

    def test_denies_forbidden_commit_and_pr_wording(self) -> None:
        blocked = [
            'git commit -m "feat: add DevFest demo banner"',
            'git commit -m "feat: built with Antigravity"',
            'git commit -m "feat: add Claude review script"',
            'git commit -m "feat: integrate Gemini vision (#3)"',
            'git commit -m "feat: x\n\nCo-Authored-By: Bot <bot@example.com>"',
            'gh pr create --title "feat: Generated with assistant"',
        ]
        for cmd in blocked:
            res = run_guard("run_command", {"CommandLine": cmd})
            self.assertEqual(res.get("decision"), "deny", f"Expected deny for: {cmd}")

    def test_allows_normal_dev_and_feature_branch_commands(self) -> None:
        allowed = [
            "git status",
            "git checkout -b feat/1-vertical-slice",
            'git commit -m "feat(gis): add deterministic WDPA overlap check (#3)"',
            "git push -u origin feat/3-gis-engine",
            "gh pr merge 3 --squash",
            "pytest backend/tests",
            "ruff check backend",
            "pnpm lint",
            "pnpm build",
        ]
        for cmd in allowed:
            res = run_guard("run_command", {"CommandLine": cmd})
            self.assertEqual(res, {"decision": "allow"}, f"Expected allow for: {cmd}")

    def test_asks_on_safe_bypass_sandbox_commands(self) -> None:
        res = run_guard(
            "run_command",
            {"CommandLine": "pnpm install", "BypassSandbox": True},
        )
        self.assertEqual(res, {"decision": "ask"})


if __name__ == "__main__":
    unittest.main()
