"""Parallel read-only blind review gate executed via `run_workflow`.

Expects `args` dict:
  - issue_num (int/str): GitHub issue number
  - slice_title (str): Short title of the slice
  - frd_sections (str): Relevant FRD §4.4 acceptance criteria & constraints
  - diff_summary (str): Git diff or file paths to inspect
  - check_outputs (str): Verbatim outputs from Done Gate commands
  - screenshot_paths (list[str], optional): Browser screenshot paths for UI slices

Spawns two strictly read-only (`type_name="research"`) reviewers in parallel:
  1. Code & FRD Alignment Reviewer
  2. Security, Privacy & Hard-Rules Reviewer

Returns structured JSON verdict (`PASS` only when both reviewers pass with zero
`must_fix` findings).
"""

import json

REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "must_fix": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "location": {"type": "string"},
                    "issue": {"type": "string"},
                    "fix": {"type": "string"},
                },
                "required": ["location", "issue", "fix"],
            },
        },
        "should_fix": {"type": "array", "items": {"type": "string"}},
        "note": {"type": "array", "items": {"type": "string"}},
        "verdict": {"type": "string", "enum": ["PASS", "FAIL"]},
    },
    "required": ["must_fix", "should_fix", "note", "verdict"],
}

issue_num = args.get("issue_num", "unknown")
slice_title = args.get("slice_title", "Slice review")
frd_sections = args.get("frd_sections", "")
diff_summary = args.get("diff_summary", "")
check_outputs = args.get("check_outputs", "")
screenshots = args.get("screenshot_paths") or []

phase(f"Blind Review Gate - Issue #{issue_num}")
log(f"Starting parallel read-only review for Issue #{issue_num}: {slice_title}")

shared_context = f"""
You are a strictly READ-ONLY blind reviewer. You have NOT seen the builder's reasoning.
Read AGENTS.md, docs/product-decisions.md, and .agents/skills/blind-review/SKILL.md first.
Inspect the actual files referenced in the diff below for full context.

Slice: Issue #{issue_num} - {slice_title}

Relevant FRD Acceptance Criteria:
{frd_sections}

Diff / Changed Files:
{diff_summary}

Done Gate Command Outputs (missing output is automatically a must_fix finding):
{check_outputs}

Screenshots (if any):
{json.dumps(screenshots)}

Rules:
- Cite exact file paths and line numbers for every finding.
- Missing Done Gate test/lint output is ALWAYS a must_fix finding.
- Return verdict="FAIL" if must_fix is non-empty, else "PASS".
"""

code_prompt = shared_context + """
Your focus: CODE QUALITY, FRD ALIGNMENT, DETERMINISM & PERFORMANCE.
Check:
1. All FRD §4.4 acceptance criteria & edge cases actually implemented (no stubs, dead code, or TODOs).
2. Python deterministically owns all geometry math, A-R-P math, RRISL yield math, and the 8-case Verdict Decision Table (LLM only explains, never decides or softens).
3. Zero hardcoded "Canopied" or "Atlas" outside brand.ts/config.py; zero long dashes (en/em-dash) or emoji in frontend/src or frontend/messages.
4. Modular boundaries respected (frontend/src/lib, backend/app/domain, single ai_gateway & satellite_gateway), bounded concurrency/timeouts, pagination, no N+1 queries.
5. No scope creep and no unapproved edits to AGENTS.md, docs/FRD.md, or docs/product-decisions.md.
"""

security_prompt = shared_context + """
Your focus: SECURITY, PRIVACY, MULTI-TENANT ISOLATION & REPO HYGIENE.
Check:
1. Every /api/v1/workspace/* endpoint verifies Firebase JWT and enforces tenant_uid server-side; cross-tenant isolation tests cover any new or modified schema/route.
2. Signed APPROVED batches are immutable; reset clears only draft/demo data.
3. All deed/permit/field photos stay strictly RAM-only (io.BytesIO, discarded in finally:) and 9-digit/12-digit NICs + phone numbers are masked before responses or logs.
4. Atlas tools enforce all 3 hard-blocked boundaries server-side (no GPS invention, no verdict softening, no sign-off/export).
5. backend/data/ is NOT tracked in git; no secrets in code/logs; no AI attribution or forbidden event names anywhere.
"""

results = await parallel(
    [
        ("Code & FRD Reviewer", code_prompt),
        ("Security & Privacy Reviewer", security_prompt),
    ],
    lambda item: agent(
        prompt=item[1],
        schema=REVIEW_SCHEMA,
        role=item[0],
        type_name="research",
        model="flash",
    ),
)

code_review, security_review = results
combined_must_fix = code_review["must_fix"] + security_review["must_fix"]
overall_verdict = (
    "PASS"
    if (
        code_review["verdict"] == "PASS"
        and security_review["verdict"] == "PASS"
        and len(combined_must_fix) == 0
    )
    else "FAIL"
)

summary = {
    "issue_num": issue_num,
    "overall_verdict": overall_verdict,
    "code_review": code_review,
    "security_review": security_review,
}
log(f"Blind Review Verdict for Issue #{issue_num}: {overall_verdict} ({len(combined_must_fix)} must_fix)")
print(json.dumps(summary, indent=2))
