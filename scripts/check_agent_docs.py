#!/usr/bin/env python3
"""Keep AGENTS.md the only instruction file, whole and true, for every coding agent.

    python3 scripts/check_agent_docs.py

Fails when:
  1. another tool's instruction file exists (a second one drifts, and Claude Code
     stops reading AGENTS.md as soon as a CLAUDE.md is present);
  2. AGENTS.md reaches MAX_BYTES (Antigravity cuts a rules file at 24,000 bytes and
     Codex stops at 32 KiB in total; the ceiling here leaves room for a
     contributor's own global rules);
  3. its last line is not the end marker, or the marker appears anywhere else;
  4. it uses an import, which some tools expand and others show as plain text;
  5. a relative link in a guidance doc, or a repo path or pnpm script named in
     AGENTS.md, does not exist;
  6. a file outside docs/plans/ still points at CLAUDE.md.

Stdlib only; needs git.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

MAX_BYTES = 16_384
END_MARKER = "End of AGENTS.md"

FORBIDDEN_NAMES = {
    "CLAUDE.md",
    "CLAUDE.local.md",
    "GEMINI.md",
    "AGENTS.override.md",
    "copilot-instructions.md",
    ".cursorrules",
}
FORBIDDEN_DIRS = (
    ".agents/rules/",
    ".claude/rules/",
    ".cursor/rules/",
    ".github/instructions/",
)

GUIDANCE_DOCS = (
    "AGENTS.md",
    "README.md",
    "docs/verification.md",
    "docs/release-checklist.md",
    "scripts/robot/README.md",
)

# docs/plans/ holds dated records, and some of them mean pymaxim's CLAUDE.md.
MAY_NAME_CLAUDE_MD = ("docs/plans/", "scripts/check_agent_docs.py", "scripts/tests/")

LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
IMPORT = re.compile(r"^\s*@\S|@\[", re.MULTILINE)
CODE_SPAN = re.compile(r"`([^`\n]+)`")
FENCE = re.compile(r"^```.*?^```", re.MULTILINE | re.DOTALL)
REPO_PATH = re.compile(r"(?<![\w./~@-])(?:apps|docs|e2e|packages|scripts)/[\w./-]+")
PNPM_SCRIPT = re.compile(r"\bpnpm (?!install\b)([a-z][\w:-]*)")


def repo_files(root: Path) -> list[str]:
    """Tracked and new files, never ignored ones, that exist on disk."""
    out = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return sorted(p for p in set(out.split("\0")) if p and (root / p).is_file())


def check(root: Path, files: list[str]) -> list[str]:
    problems: list[str] = []

    for path in files:
        nested = path.endswith("/AGENTS.md")
        if (
            nested
            or Path(path).name in FORBIDDEN_NAMES
            or path.startswith(FORBIDDEN_DIRS)
        ):
            problems.append(
                f"{path}: AGENTS.md at the root is the only instruction file"
            )

    agents = root / "AGENTS.md"
    if not agents.is_file():
        return [*problems, "AGENTS.md: missing"]
    text = agents.read_text(encoding="utf-8")

    size = len(text.encode("utf-8"))
    if size >= MAX_BYTES:
        problems.append(
            f"AGENTS.md: {size} bytes, must stay under {MAX_BYTES}; move detail to docs/"
        )
    lines = text.rstrip().splitlines()
    if not lines or lines[-1] != END_MARKER or text.count(END_MARKER) != 1:
        problems.append(
            f"AGENTS.md: must end with {END_MARKER!r}, and say it only there"
        )
    if IMPORT.search(FENCE.sub("", text)):
        problems.append("AGENTS.md: no @imports; some tools show them as plain text")

    for doc in GUIDANCE_DOCS:
        path = root / doc
        if not path.is_file():
            problems.append(f"{doc}: missing")
            continue
        for target in LINK.findall(FENCE.sub("", path.read_text(encoding="utf-8"))):
            if re.match(r"[a-z]+:|#", target):
                continue
            if not (path.parent / target.split("#")[0]).exists():
                problems.append(f"{doc}: dead link {target}")

    code = "\n".join([*FENCE.findall(text), *CODE_SPAN.findall(FENCE.sub("", text))])
    # "docs/embodiment/" is pymaxim's, and AGENTS.md says so where it names it.
    for path_named in sorted(set(REPO_PATH.findall(code))):
        if path_named.startswith("docs/embodiment/"):
            continue
        if not (root / path_named).exists():
            problems.append(f"AGENTS.md: names {path_named}, which does not exist")
    scripts = json.loads((root / "package.json").read_text(encoding="utf-8"))["scripts"]
    for name in sorted(set(PNPM_SCRIPT.findall(code))):
        if name not in scripts:
            problems.append(
                f"AGENTS.md: names `pnpm {name}`, which package.json does not define"
            )

    for path in files:
        if path == "AGENTS.md" or path.startswith(MAY_NAME_CLAUDE_MD):
            continue
        if b"CLAUDE.md" in (root / path).read_bytes():
            problems.append(f"{path}: points at CLAUDE.md; use AGENTS.md")

    return problems


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    problems = check(root, repo_files(root))
    for problem in problems:
        print(f"check_agent_docs: {problem}", file=sys.stderr)
    if problems:
        return 1
    size = (root / "AGENTS.md").stat().st_size
    print(f"check_agent_docs: OK, AGENTS.md is {size} of {MAX_BYTES} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
