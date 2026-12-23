"""The library's tool (ADR 0058, 0078): ``knowledge_search``, registered in core.tools."""

from itertools import chain, zip_longest
from uuid import UUID

from recruitai.ai.text import compact_json, fence
from recruitai.config import get_settings
from recruitai.core.tools import Call, Field, Tool, ToolFailed, one_line, register
from recruitai.modules.documents import knowledge, library, rag

MAX_QUERY = 500
CLIP = 1200  # characters of a chunk handed on: enough to quote, bounded for a prompt
DEFAULT_K = 5


async def _knowledge_search(c: Call) -> dict[str, str]:
    query = one_line(c.get("query"))[:MAX_QUERY]
    if not query:
        raise ToolFailed(code="query_missing")
    k = int(c.get("k")) if c.get("k").strip().isdigit() else DEFAULT_K
    k = max(1, min(k, knowledge.MAX_K))
    scope = [
        UUID(i) for i in c.scope
    ] or None  # the work's papers, if it has chosen some
    found = None
    if get_settings().rag_search and c.user_id:
        found = await rag.search(
            c.db, org_id=c.org_id, user_id=c.user_id, query=query, k=k, document_ids=scope
        )  # fmt: skip
    if found is None:  # off, or it did not answer
        hits = await knowledge.search(
            c.db, c.llm, org_id=c.org_id, query=query, k=k, document_ids=scope
        )
    else:
        hits = await _merged(c, found, query, k)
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
    hidden, off = await knowledge.count_unsearchable(
        c.db, org_id=c.org_id, document_ids=scope
    )
    note = (
        f"{hidden} paper(s) of the library cannot be searched yet (still being read, a failed "
        "attempt, or no readable text), so they are not in these results. The library is not empty: tell the "
        "user to open the Library, where each of them shows what to do."
        if hidden
        else ""
    )
    if off:
        note = (
            f"{note} {off} paper(s) are switched off by the user, so you cannot read them; if the "
            "question seems to be about one, say that it can be switched on in the Library."
        ).strip()
    out = {"results": compact_json(results), "not_searchable": note}
    if found is not None and found.facts:
        out["connections"] = compact_json(
            [
                {
                    "fact": fence(f"{f['source']} · {f['relation']} · {f['target']}"),
                    "document_id": f["document_id"],
                    "page": f["page"],
                }
                for f in found.facts
            ]
        )
    return out


async def _merged(c: Call, found: rag.Found, query: str, k: int) -> list[knowledge.Hit]:
    """The service's passages; papers it does not hold yet are searched in the old index, and the
    two take turns (their scores do not compare)."""
    old = (
        await knowledge.search(
            c.db, c.llm, org_id=c.org_id, query=query, k=k, document_ids=found.missing
        )
        if found.missing
        else []
    )
    ids = list({p.document_id for p in found.passages})
    titles = await library.titles(c.db, org_id=c.org_id, ids=ids)
    new = [
        knowledge.Hit(p.document_id, titles.get(p.document_id), p.page, p.text)
        for p in found.passages
    ]
    return [h for h in chain(*zip_longest(new, old)) if h is not None][:k]


def _settings() -> tuple[Field, ...]:
    """The person's own model, offered where agents read the service and the operator allows some
    servers. A name left empty keeps ours for that job."""
    s = get_settings()
    if not (s.rag_search and s.rag_model_servers):
        return ()
    servers = tuple(s.rag_model_servers)
    return (
        Field("model_server", "choice", "tools.rag.model_server", choices=servers),
        Field("model_key", "secret", "tools.rag.model_key"),
        *(Field(n, "text", f"tools.rag.{n}") for n in rag.OWN_MODELS),
    )


register(
    Tool(
        "knowledge_search",
        "web",
        (("query", True), ("k", False)),
        ("results", "not_searchable")
        + (("connections",) if get_settings().rag_search else ()),
        ai_uses=1,  # embeds the query
        chat=True,
        untrusted=True,
        mcp=True,
        settings=_settings(),
        description=(
            "Search the papers in the user's library; returns the closest passages "
            "with their item id and page, to cite. If not_searchable is set, say what it says."
        )
        + (
            " connections lists facts linking people, things and ideas across papers, each with its page."
            if get_settings().rag_search
            else ""
        ),
    ),
    _knowledge_search,
)
