"""AGENTS.md stays the only instruction file, whole, with live references."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from check_agent_docs import END_MARKER, GUIDANCE_DOCS, MAX_BYTES, check

GOOD = f"# Rules\n\nRun `pnpm lint`. See [r](README.md).\n\n{END_MARKER}\n"


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    for doc in GUIDANCE_DOCS:
        (tmp_path / doc).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / doc).write_text("ok\n")
    (tmp_path / "AGENTS.md").write_text(GOOD)
    (tmp_path / "package.json").write_text('{"scripts": {"lint": "eslint ."}}')
    (tmp_path / "packages/kit").mkdir(parents=True)
    (tmp_path / "packages/kit/package.json").write_text(
        '{"name": "@maxim/kit", "scripts": {"gen": "x"}}'
    )
    return tmp_path


def problems(root: Path) -> list[str]:
    return check(
        root, [str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()]
    )


def test_a_good_repo_passes(repo: Path) -> None:
    assert problems(repo) == []


@pytest.mark.parametrize(
    "path",
    [
        "CLAUDE.md",
        ".claude/CLAUDE.md",
        "GEMINI.md",
        "AGENTS.override.md",
        "apps/AGENTS.md",
        ".agents/rules/x.md",
        ".agents/rules.json",
        ".agent/rules/x.md",
        "apps/console/.claude/rules/x.md",
        ".github/copilot-instructions.md",
    ],
)
def test_a_second_instruction_file_fails(repo: Path, path: str) -> None:
    (repo / path).parent.mkdir(parents=True, exist_ok=True)
    (repo / path).write_text("rules\n")
    assert any(p.startswith(f"{path}: AGENTS.md at the root") for p in problems(repo))


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("x" * MAX_BYTES + f"\n{END_MARKER}\n", "must stay under"),
        (
            "é" * (MAX_BYTES // 2) + f"\n{END_MARKER}\n",
            "must stay under",
        ),  # bytes, not characters
        ("# Rules\n", "must end with"),
        (f"{END_MARKER}\n\n{GOOD}", "say it only there"),
        (f"@docs/verification.md\n{GOOD}", "no @imports"),
        (f"[x](docs/gone.md)\n{GOOD}", "dead link docs/gone.md"),
        (f"`scripts/gone.sh`\n{GOOD}", "names scripts/gone.sh"),
        (f"```bash\npnpm nope\n```\n{GOOD}", "names `pnpm nope`"),
        (f"`pnpm run nope`\n{GOOD}", "names `pnpm nope`"),
        (
            f"`pnpm --filter @maxim/kit gne`\n{GOOD}",
            "names `pnpm --filter @maxim/kit gne`",
        ),
        (
            f"`pnpm --filter @maxim/gone gen`\n{GOOD}",
            "names `pnpm --filter @maxim/gone gen`",
        ),
        (f"see CLAUDE.md\n{GOOD}", "points at CLAUDE.md"),
    ],
)
def test_a_broken_agents_md_fails(repo: Path, text: str, expected: str) -> None:
    (repo / "AGENTS.md").write_text(text)
    assert any(expected in p for p in problems(repo))


def test_a_stale_pointer_fails_outside_the_dated_plans(repo: Path) -> None:
    (repo / "docs/plans").mkdir()
    (repo / "docs/plans/old.md").write_text("pymaxim's CLAUDE.md\n")
    assert problems(repo) == []
    (repo / "tool.py").write_text("# see CLAUDE.md\n")
    assert problems(repo) == ["tool.py: points at CLAUDE.md; use AGENTS.md"]


@pytest.mark.parametrize(
    "line",
    [
        "`pnpm run lint`",
        "`pnpm exec prettier`",
        "`pnpm install`",
        "`pnpm --filter @maxim/kit gen`",
        "Write `@[label](path)` nowhere.",
        "The `@maxim/kit` entry.",
    ],
)
def test_valid_guidance_passes(repo: Path, line: str) -> None:
    (repo / "AGENTS.md").write_text(f"{line}\n{GOOD}")
    assert problems(repo) == []


def test_the_runbooks_commands_are_checked_too(repo: Path) -> None:
    (repo / "docs/verification.md").write_text("`pnpm nope`\n")
    assert any(
        p.startswith("docs/verification.md: names `pnpm nope`") for p in problems(repo)
    )


def test_gemini_must_be_pointed_at_agents_md(repo: Path) -> None:
    (repo / ".gemini").mkdir()
    settings = repo / ".gemini/settings.json"
    settings.write_text('{"context": {"fileName": ["AGENTS.md"]}}')
    assert problems(repo) == []
    settings.write_text('{"context": {"fileName": ["GONE.md"]}}')
    assert problems(repo) == [
        ".gemini/settings.json: context.fileName must be AGENTS.md"
    ]
