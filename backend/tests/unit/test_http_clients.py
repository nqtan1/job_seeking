"""Outbound HTTP lives in a few modules, each with a reason; a new one is a review decision.
Anything that fetches a user-supplied URL goes through ``core.http_fetch`` (SSRF guard)."""

import ast
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src" / "recruitai"
ALLOWED = {
    "ai/claude.py",  # the model APIs: only to catch what their SDKs let through
    "ai/gemini.py",
    "ai/openai.py",
    "core/email.py",  # e-mail providers
    "core/email_brevo.py",
    "core/http_fetch.py",  # the guarded fetch of a user's URL
    "core/secrets.py",  # KMS
    "core/telegram.py",
    "core/tool_calls.py",  # the tools service over MCP
    "modules/agents/blocks/tools.py",  # read_page's kit
    "modules/agents/connections/google.py",
    "modules/agents/connections/mcp.py",  # outside MCP servers, behind the guard
    "modules/agents/connections/signin.py",  # the catalogue's fixed sign-in addresses (ADR 0087)
    "modules/documents/rag.py",  # our GraphRAG service, at the operator's address (ADR 0078)
    "modules/jobs/providers/factory.py",  # France Travail
    "modules/jobs/providers/france_travail.py",
    "modules/shopping/sources.py",  # shop searches, fixed addresses (ADR 0085)
    "modules/shopping/tools.py",  # only to catch its errors
}


def test_only_the_listed_modules_import_an_http_client() -> None:
    found = {
        str(path.relative_to(SRC))
        for path in SRC.rglob("*.py")
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
        if (
            isinstance(node, ast.Import)
            and any(a.name.split(".")[0] in ("httpx", "httpx2") for a in node.names)
        )
        or (
            isinstance(node, ast.ImportFrom)
            and (node.module or "").split(".")[0] in ("httpx", "httpx2")
        )
    }
    assert found == ALLOWED
