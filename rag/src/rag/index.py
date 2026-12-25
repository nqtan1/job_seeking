"""Building the index of one library: passages, their vectors, then the graph. Work is done in
slices the caller asks for one at a time (``advance``), so each has a known size and cost, and a
failure loses one slice at most."""

import asyncio
from collections.abc import Sequence
from uuid import UUID

from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel

from rag.db import Conn, org_tx
from rag.models import (
    Extracted,
    ModelError,
    Models,
    OwnModels,
    Target,
    Unreadable,
    Usage,
)
from rag.text import CHUNKER, chunk, contains, norm

EMBED_SLICE = 64
GRAPH_SLICE = 16
GRAPH_GROUP = 4  # passages one model call reads
MAX_PER_PASSAGE = 12  # entities, and relations (the prompt says so too)
MAX_NAME = 120
READ, UNREADABLE = 1, 2  # chunks.graph

Pool = AsyncConnectionPool[Conn]
Row = tuple[int, str]  # chunk id, text


class DocumentState(BaseModel):
    id: UUID
    version: str  # "" = cut by older rules: send it again
    ready: bool  # every passage has its vector: agents can search it
    done: bool  # and the graph has read it


class Progress(BaseModel):
    ready: bool
    done: bool
    usage: Usage


class UnknownDocument(Exception):
    pass


async def _alone(conn: Conn, org: UUID) -> None:
    """One writer per library at a time (until the transaction ends)."""
    await conn.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [str(org)]
    )


async def _drop_unmentioned(conn: Conn, org: UUID) -> None:
    await conn.execute(
        "DELETE FROM entities e WHERE org_id = %s"
        " AND NOT EXISTS (SELECT FROM mentions m WHERE m.entity_id = e.id)",
        [org],
    )


async def put(
    pool: Pool, org: UUID, doc: UUID, version: str, pages: Sequence[tuple[int, str]]
) -> int:
    """Keep the passages of a document (no model call); the number of them. The same version again
    changes nothing, so what was already paid for stays."""
    async with org_tx(pool, org) as conn:
        await _alone(conn, org)
        found = await conn.execute(
            "SELECT count(c.id) FROM documents d LEFT JOIN chunks c"
            " ON c.org_id = d.org_id AND c.document_id = d.id"
            " WHERE d.org_id = %s AND d.id = %s AND d.version = %s AND d.chunker = %s"
            " GROUP BY d.id",
            [org, doc, version, CHUNKER],
        )
        if same := await found.fetchone():
            return int(same[0])
        await _delete(conn, org, doc)
        await conn.execute(
            "INSERT INTO documents (org_id, id, version, chunker) VALUES (%s, %s, %s, %s)",
            [org, doc, version, CHUNKER],
        )
        pieces = chunk(pages)
        async with conn.cursor() as cur:
            await cur.executemany(
                "INSERT INTO chunks (org_id, document_id, n, page, text)"
                " VALUES (%s, %s, %s, %s, %s)",
                [(org, doc, n, page, text) for n, (page, text) in enumerate(pieces)],
            )
        return len(pieces)


async def _delete(conn: Conn, org: UUID, doc: UUID) -> None:
    await conn.execute(
        "DELETE FROM documents WHERE org_id = %s AND id = %s", [org, doc]
    )
    await _drop_unmentioned(conn, org)


async def delete(pool: Pool, org: UUID, doc: UUID) -> None:
    async with org_tx(pool, org) as conn:
        await _alone(conn, org)
        await _delete(conn, org, doc)


async def delete_org(pool: Pool, org: UUID) -> None:
    async with org_tx(pool, org) as conn:
        await _alone(conn, org)
        await conn.execute("DELETE FROM documents WHERE org_id = %s", [org])
        await conn.execute("DELETE FROM entities WHERE org_id = %s", [org])


async def states(
    pool: Pool,
    models: Models,
    org: UUID,
    own: OwnModels | None,
    doc: UUID | None = None,
) -> list[DocumentState]:
    space = _embedder(models, own).label
    async with org_tx(pool, org) as conn:
        rows = await conn.execute(
            "SELECT d.id, CASE WHEN d.chunker = %s THEN d.version ELSE '' END,"
            " count(c.id) FILTER (WHERE c.embed_model IS DISTINCT FROM %s),"
            " count(c.id) FILTER (WHERE c.graph = 0)"
            " FROM documents d LEFT JOIN chunks c ON c.org_id = d.org_id AND c.document_id = d.id"
            " WHERE d.org_id = %s AND (%s::uuid IS NULL OR d.id = %s)"
            " GROUP BY d.org_id, d.id ORDER BY d.created_at, d.id",
            [CHUNKER, space, org, doc, doc],
        )
        return [
            DocumentState(id=i, version=v, ready=not bare, done=not (bare or unread))
            for i, v, bare, unread in await rows.fetchall()
        ]


def _embedder(models: Models, own: OwnModels | None) -> Target:
    target = models.target("embed", own)
    assert target is not None  # Settings requires one
    return target


async def advance(
    pool: Pool, models: Models, org: UUID, doc: UUID, own: OwnModels | None
) -> Progress:
    """The next slice of a document: vectors first (it can then be searched), then the graph."""
    embedder = _embedder(models, own)
    bare = await _next(
        pool, org, doc, "embed_model IS DISTINCT FROM %s", embedder.label, EMBED_SLICE
    )
    if bare:
        vectors, usage = await models.embed(embedder, [t for _, t in bare], query=False)
        async with org_tx(pool, org) as conn, conn.cursor() as cur:
            await cur.executemany(
                "UPDATE chunks SET embedding = %s::vector, embed_model = %s"
                " WHERE org_id = %s AND id = %s",
                [
                    (str(v), embedder.label, org, i)
                    for (i, _), v in zip(bare, vectors, strict=True)
                ],
            )
    else:
        unread = await _next(pool, org, doc, "graph = %s", 0, GRAPH_SLICE)
        usage = await _read_graph(pool, models, org, unread, own) if unread else Usage()
    state = await states(pool, models, org, own, doc)
    if not state:
        raise UnknownDocument
    return Progress(ready=state[0].ready, done=state[0].done, usage=usage)


async def _next(
    pool: Pool, org: UUID, doc: UUID, todo: str, value: object, limit: int
) -> list[Row]:
    """``todo`` is one of the two fixed conditions above, never input."""
    async with org_tx(pool, org) as conn:
        rows = await conn.execute(
            f"SELECT id, text FROM chunks WHERE org_id = %s AND document_id = %s AND {todo}"
            " ORDER BY n LIMIT %s",
            [org, doc, value, limit],
        )
        return [(i, t) for i, t in await rows.fetchall()]


async def _read_graph(
    pool: Pool, models: Models, org: UUID, rows: list[Row], own: OwnModels | None
) -> Usage:
    """Groups run side by side; one that fails is left for the next slice. All failed: raise."""
    target = models.target("extract", own)
    assert target is not None  # Settings requires one
    groups = [rows[i : i + GRAPH_GROUP] for i in range(0, len(rows), GRAPH_GROUP)]
    results = await asyncio.gather(
        *(_read_group(models, target, g) for g in groups), return_exceptions=True
    )
    total, failed = Usage(model=target.model, own=target.own), []
    for result in results:
        if isinstance(result, ModelError):
            failed.append(result)
        elif isinstance(result, BaseException):
            raise result
        else:
            read, usage = result
            total = total.plus(usage)
            async with org_tx(pool, org) as conn:
                await _alone(conn, org)
                for group, found in read:
                    await _store(conn, org, group, found)
    if len(failed) == len(groups):
        raise failed[0]
    return total


async def _read_group(
    models: Models, target: Target, group: list[Row]
) -> tuple[list[tuple[list[Row], Extracted | None]], Usage]:
    """None: the model could not answer in the asked shape, even for that passage alone (a long
    answer cut short is the usual cause), so it is not paid for again and again."""
    try:
        found, usage = await models.extract(target, [t for _, t in group])
        return [(group, found)], usage
    except Unreadable as exc:
        if len(group) == 1:
            return [(group, None)], exc.usage
        out, total = [], exc.usage
        for row in group:
            read, usage = await _read_group(models, target, [row])
            out += read
            total = total.plus(usage)
        return out, total


async def _store(
    conn: Conn, org: UUID, group: list[Row], found: Extracted | None
) -> None:
    for p, (chunk_id, text) in enumerate(group, 1):
        claimed = await conn.execute(
            "UPDATE chunks SET graph = %s WHERE org_id = %s AND id = %s AND graph = 0",
            [READ if found else UNREADABLE, org, chunk_id],
        )
        if not claimed.rowcount or not found:  # replaced or read meanwhile, or nothing
            continue
        passage = norm(text)
        ids: dict[str, int] = {}
        for e in [e for e in found.entities if e.p == p][:MAX_PER_PASSAGE]:
            key = norm(e.name)
            # a name the passage does not contain was made up
            if not 2 <= len(key) <= MAX_NAME or not contains(passage, key):
                continue
            row = await conn.execute(
                "INSERT INTO entities (org_id, norm, name, kind) VALUES (%s, %s, %s, %s)"
                " ON CONFLICT (org_id, norm) DO UPDATE SET norm = EXCLUDED.norm RETURNING id",
                [org, key, _clean(e.name), _clean(e.type).lower()[:40] or "other"],
            )
            ids[key] = (await row.fetchone() or (0,))[0]
            await conn.execute(
                "INSERT INTO mentions (org_id, chunk_id, entity_id) VALUES (%s, %s, %s)"
                " ON CONFLICT DO NOTHING",
                [org, chunk_id, ids[key]],
            )
        for r in [r for r in found.relations if r.p == p][:MAX_PER_PASSAGE]:
            source, target = ids.get(norm(r.source)), ids.get(norm(r.target))
            label = _clean(r.relation)
            if source and target and source != target and label:
                await conn.execute(
                    "INSERT INTO relations (org_id, chunk_id, source, target, label)"
                    " VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
                    [org, chunk_id, source, target, label],
                )


def _clean(text: str) -> str:
    return " ".join(text.replace("\x00", "").split())[:MAX_NAME]


async def graph(pool: Pool, org: UUID) -> list[dict[str, object]]:
    """Everything the graph says, for the person's data export."""
    async with org_tx(pool, org) as conn:
        rows = await conn.execute(
            "SELECT c.document_id, c.page, e.name, e.kind, NULL, NULL"
            " FROM mentions m JOIN chunks c ON c.id = m.chunk_id JOIN entities e ON e.id = m.entity_id"
            " WHERE m.org_id = %s UNION ALL"
            " SELECT c.document_id, c.page, s.name, s.kind, r.label, t.name FROM relations r"
            " JOIN chunks c ON c.id = r.chunk_id JOIN entities s ON s.id = r.source"
            " JOIN entities t ON t.id = r.target WHERE r.org_id = %s ORDER BY 1, 2, 3",
            [org, org],
        )
        keys = ("document_id", "page", "name", "kind", "relation", "target")
        return [dict(zip(keys, r, strict=True)) for r in await rows.fetchall()]
