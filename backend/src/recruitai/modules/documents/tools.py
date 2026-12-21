"""The library's tool (ADR 0058): ``knowledge_search``, registered in core.tools."""

from uuid import UUID

from recruitai.ai.text import compact_json, fence
from recruitai.core.tools import Call, Tool, ToolFailed, one_line, register
from recruitai.modules.documents import knowledge

MAX_QUERY = 500
CLIP = 1200  # characters of a chunk handed on: enough to quote, bounded for a prompt
DEFAULT_K = 5


async def _knowledge_search(c: Call) -> dict[str, str]:
    query = one_line(c.get("query"))[:MAX_QUERY]
    if not query:
        raise ToolFailed(code="query_missing")
    k = int(c.get("k")) if c.get("k").strip().isdigit() else DEFAULT_K
    scope = [
        UUID(i) for i in c.scope
    ] or None  # the work's papers, if it has chosen some
    hits = await knowledge.search(
        c.db, c.llm, org_id=c.org_id, query=query, k=k, document_ids=scope
    )
    # written by the papers' authors: fenced, so a passage cannot pose as our instructions
    results = [
        {
            "document_id": str(h.document_id),
            "title": fence(one_line(h.title)),
            "page": h.page,
            "text": fence(h.text[:CLIP]),
        }
        for h in hits
    ]
    return {"results": compact_json(results)}


register(
    Tool(
        "knowledge_search",
        "web",
        (("query", True), ("k", False)),
        ("results",),
        ai_uses=1,  # embeds the query
        chat=True,
        untrusted=True,
        mcp=True,
        description=(
            "Search the papers in the user's library; returns the closest passages "
            "with their item id and page, to cite."
        ),
    ),
    _knowledge_search,
)
