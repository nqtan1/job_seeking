"""Answering a question (ADR 0078): closest passages by meaning and by rare words, then one hop
through the graph to passages that share no words with the question, then the reranker."""

import logging
from collections.abc import Iterable, Sequence
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from rag.db import Conn, org_tx
from rag.index import Pool, states
from rag.models import ModelError, Models, OwnModels, Usage
from rag.text import norm, terms

logger = logging.getLogger(__name__)
NEAREST = 30
SEEDS = 10  # passages the walk starts from
FUSED, WALKED = 20, 20  # candidates given to the reranker
FACTS = 15
RRF = 60  # rank fusion: a list's first place counts little more than its second


class Hit(BaseModel):
    document_id: UUID
    page: int
    text: str
    via: Literal["match", "graph"]


class Fact(BaseModel):
    source: str
    relation: str
    target: str
    document_id: UUID
    page: int


class Answer(BaseModel):
    hits: list[Hit]
    facts: list[Fact]
    missing: list[UUID]  # asked for, but not (fully) indexed under the current models
    reranked: bool
    usage: Usage


def fuse(lists: Iterable[Sequence[int]]) -> dict[int, float]:
    """Reciprocal rank fusion, best first: ranks compare across lists, raw scores do not."""
    scores: dict[int, float] = {}
    for ranked in lists:
        for rank, i in enumerate(ranked, 1):
            scores[i] = scores.get(i, 0) + 1 / (RRF + rank)
    return dict(sorted(scores.items(), key=lambda s: (-s[1], s[0])))


async def search(
    pool: Pool, models: Models, org: UUID, query: str, k: int, docs: list[UUID],
    own: OwnModels | None,
) -> Answer:  # fmt: skip
    """Only passages of ``docs`` are read, returned or walked through."""
    ready = {s.id for s in await states(pool, models, org, own) if s.ready}
    vector, usage = await _question(models, query, own)
    async with org_tx(pool, org) as conn:
        near = await _nearest(conn, org, docs, *vector) if vector else []
        seeds = fuse([near, await _by_words(conn, org, docs, query)])
        named = await _named(conn, org, query)
        walked = await _walk(conn, org, docs, dict(list(seeds.items())[:SEEDS]), named)
        first = list(seeds)[:FUSED]
        ids = first + [i for i in walked if i not in first][:WALKED]
        rows = await conn.execute(
            "SELECT id, document_id, page, text FROM chunks WHERE org_id = %s AND id = ANY(%s)",
            [org, ids],
        )
        found = {r[0]: r for r in await rows.fetchall()}
    ids = [i for i in ids if i in found]
    order, reranked = await _rerank(models, own, query, [found[i][3] for i in ids])
    best = [ids[i] for i in order] if reranked else [
        i for i in fuse([list(seeds), walked]) if i in found
    ]  # fmt: skip
    best = best[:k]
    async with org_tx(pool, org) as conn:
        facts = await _facts(conn, org, docs, best, named)
    return Answer(
        hits=[
            Hit(
                document_id=found[i][1], page=found[i][2], text=found[i][3],
                via="match" if i in seeds else "graph",
            )
            for i in best
        ],
        facts=facts,
        missing=[d for d in docs if d not in ready],
        reranked=reranked,
        usage=usage,
    )  # fmt: skip


async def _question(
    models: Models, query: str, own: OwnModels | None
) -> tuple[tuple[str, str] | None, Usage]:
    """The question's vector and its space. None when the model is down: words and graph remain."""
    target = models.target("embed", own)
    assert target is not None  # Settings requires one
    try:
        [vector], usage = await models.embed(target, [query], query=True)
    except ModelError as exc:
        logger.warning("search without vectors: %s", exc.code)
        return None, Usage(model=target.model, own=target.own)
    return (str(vector), target.label), usage


async def _rerank(
    models: Models, own: OwnModels | None, query: str, texts: list[str]
) -> tuple[list[int], bool]:
    try:
        target = models.target("rerank", own)
        if target is None or not texts:
            return [], False
        return [i for i, _ in await models.rerank(target, query, texts)], True
    except ModelError as exc:
        logger.warning("search not reranked: %s", exc.code)
        return [], False


async def _nearest(
    conn: Conn, org: UUID, docs: list[UUID], vector: str, space: str
) -> list[int]:
    # ponytail: exact scan of one library; HNSW per vector length once one holds ~100k passages
    rows = await conn.execute(
        "SELECT id FROM chunks WHERE org_id = %s AND document_id = ANY(%s) AND embed_model = %s"
        " ORDER BY embedding <=> %s::vector, id LIMIT %s",
        [org, docs, space, vector, NEAREST],
    )
    return [i for (i,) in await rows.fetchall()]


async def _by_words(conn: Conn, org: UUID, docs: list[UUID], query: str) -> list[int]:
    """A word weighs by its rarity in these documents, so "the" or "les" weighs next to nothing in
    any language, without a list of such words."""
    rows = await conn.execute(
        "WITH hit AS (SELECT c.id, t.word FROM unnest(%(terms)s::text[]) t(word)"
        "  JOIN chunks c ON c.words @@ plainto_tsquery('simple', t.word)"
        "  WHERE c.org_id = %(org)s AND c.document_id = ANY(%(docs)s)),"
        " total AS (SELECT count(*) n FROM chunks WHERE org_id = %(org)s AND document_id = ANY(%(docs)s)),"
        " weight AS (SELECT word, ln((SELECT n FROM total)::float / count(*)) w FROM hit GROUP BY word)"
        " SELECT id FROM hit JOIN weight USING (word)"
        " GROUP BY id ORDER BY sum(w) DESC, id LIMIT %(limit)s",
        {"terms": terms(query), "org": org, "docs": docs, "limit": NEAREST},
    )
    return [i for (i,) in await rows.fetchall()]


async def _named(conn: Conn, org: UUID, query: str) -> list[int]:
    """Entities the question names."""
    rows = await conn.execute(
        "SELECT id FROM entities WHERE org_id = %s"
        " AND position(' ' || norm || ' ' IN %s) > 0 ORDER BY length(norm) DESC, id LIMIT 10",
        [org, f" {norm(query)} "],
    )
    return [i for (i,) in await rows.fetchall()]


async def _walk(
    conn: Conn, org: UUID, docs: list[UUID], seeds: dict[int, float], named: list[int]
) -> list[int]:
    """Passages reached from the seeds' entities and the named ones, then one relation further (at
    half weight). An entity found everywhere says little, so it is worth less."""
    rows = await conn.execute(
        "WITH seed AS (SELECT * FROM unnest(%(ids)s::bigint[], %(scores)s::float[]) s(id, w)),"
        " start AS (SELECT entity_id, sum(w) w FROM ("
        "   SELECT m.entity_id, s.w FROM seed s JOIN mentions m ON m.chunk_id = s.id"
        "    WHERE m.org_id = %(org)s"
        "   UNION ALL SELECT unnest(%(named)s::bigint[]), %(top)s) x GROUP BY entity_id),"
        " rel AS (SELECT r.source, r.target FROM relations r JOIN chunks c ON c.id = r.chunk_id"
        "   WHERE r.org_id = %(org)s AND c.document_id = ANY(%(docs)s)),"
        " reached AS (SELECT entity_id, w FROM start"
        "   UNION ALL SELECT rel.target, s.w / 2 FROM start s JOIN rel ON rel.source = s.entity_id"
        "   UNION ALL SELECT rel.source, s.w / 2 FROM start s JOIN rel ON rel.target = s.entity_id),"
        " worth AS (SELECT entity_id, max(w) w FROM reached GROUP BY entity_id),"
        " spread AS (SELECT m.entity_id, m.chunk_id, count(*) OVER (PARTITION BY m.entity_id) n"
        "   FROM mentions m JOIN chunks c ON c.id = m.chunk_id JOIN worth USING (entity_id)"
        "   WHERE m.org_id = %(org)s AND c.document_id = ANY(%(docs)s))"
        " SELECT chunk_id FROM spread JOIN worth USING (entity_id)"
        " GROUP BY chunk_id ORDER BY sum(w / (1 + ln(n))) DESC, chunk_id LIMIT %(limit)s",
        {
            "ids": list(seeds), "scores": list(seeds.values()), "named": named, "org": org,
            "top": max(seeds.values(), default=1.0), "docs": docs, "limit": FUSED + WALKED,
        },
    )  # fmt: skip
    return [i for (i,) in await rows.fetchall()]


async def _facts(
    conn: Conn, org: UUID, docs: list[UUID], chunks: list[int], named: list[int]
) -> list[Fact]:
    """What the graph states about the named entities and inside the passages returned."""
    rows = await conn.execute(
        "SELECT s.name, r.label, t.name, c.document_id, c.page FROM relations r"
        " JOIN chunks c ON c.id = r.chunk_id"
        " JOIN entities s ON s.id = r.source JOIN entities t ON t.id = r.target"
        " WHERE r.org_id = %(org)s AND c.document_id = ANY(%(docs)s) AND (r.chunk_id = ANY(%(chunks)s)"
        "  OR r.source = ANY(%(named)s) OR r.target = ANY(%(named)s))"
        " ORDER BY (r.source = ANY(%(named)s) OR r.target = ANY(%(named)s)) DESC,"
        "  array_position(%(chunks)s::bigint[], r.chunk_id) NULLS LAST, r.id LIMIT %(limit)s",
        {"org": org, "docs": docs, "chunks": chunks, "named": named, "limit": FACTS},
    )
    keys = ("source", "relation", "target", "document_id", "page")
    return [
        Fact.model_validate(dict(zip(keys, r, strict=True)))
        for r in await rows.fetchall()
    ]
