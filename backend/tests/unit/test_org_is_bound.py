"""Every function that queries a table with row-level security (ADR 0055) binds the org first. Forgotten,
the query is not refused: it finds nothing, and "no letters" looks like an answer. A test session often
has the org bound by an earlier call, so running the code does not always show it; reading it does."""

import ast
from pathlib import Path

from recruitai import models  # noqa: F401  (registers every table)
from recruitai.core.db import Base

SRC = Path(__file__).parents[2] / "src" / "recruitai"
# With row-level security, or about to get it (``fixtures/migrations.py``).
TABLES = {
    "candidate_profiles",
    "documents",
    "letter_versions",
    "letters",
    "messages",
}
CLASSES = {
    m.class_.__name__
    for m in Base.registry.mappers
    if m.local_table.name in TABLES  # type: ignore[attr-defined]
}
# Reads every org on purpose; ``privacy.service`` lifts the policy before it calls them.
CROSS_ORG = {"modules/documents/repository.py:older_of_kind"}
ASKS = {"execute", "scalar", "scalars", "get", "flush"}


def _names(node: ast.AST) -> set[str]:
    return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}


def _unbound(path: Path) -> list[str]:
    out = []
    for f in ast.parse(path.read_text()).body:
        if not isinstance(f, ast.AsyncFunctionDef):
            continue
        body = ast.Module(body=f.body, type_ignores=[])
        calls = {
            n.func.attr
            for n in ast.walk(body)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
        }
        if _names(body) & CLASSES and calls & ASKS and "bind_org" not in _names(body):
            out.append(f"{path.relative_to(SRC).as_posix()}:{f.name}")
    return out


def test_every_query_of_a_protected_table_binds_its_org():
    assert len(CLASSES) == len(TABLES)
    assert {name for p in SRC.rglob("*.py") for name in _unbound(p)} == CROSS_ORG
