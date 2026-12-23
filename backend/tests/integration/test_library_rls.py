"""The library tables obey row-level security (ADR 0055) as a role that is not their owner: every
repository function binds the org, so one org sees and writes only its own rows."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.documents import knowledge_repository
from recruitai.modules.documents import library_repository as repo
from recruitai.modules.documents import library_sorting_repository as sorting

TABLES = (
    "document_pages",
    "collections",
    "collection_items",
    "doc_links",
    "tidy_suggestions",
)


async def _seed(db: AsyncSession, org: UUID) -> UUID:
    """One org's rows in every library table, written as the superuser (policies skipped)."""
    docs = [uuid4(), uuid4()]
    for d in docs:
        await db.execute(
            text(
                "INSERT INTO documents (id, org_id, kind, storage_key, mime, size, sha256, title) "
                "VALUES (:i, :o, 'web', :k, 'text/html', 1, :h, 'same')"
            ),
            {"i": d, "o": org, "k": f"k-{d}", "h": "0" * 64},
        )
    coll = uuid4()
    first, second = sorted(docs)
    for sql, args in (
        (("INSERT INTO document_pages (id, org_id, sha256, n, width, height, text, boxes) "
          "VALUES (:i, :o, :h, 1, 1, 1, 't', '[]')"), {"h": "0" * 64}),
        ("INSERT INTO collections (id, org_id, name) VALUES (:c, :o, 'c')", {"c": coll}),
        ("INSERT INTO collection_items (collection_id, document_id, org_id) VALUES (:c, :d, :o)",
         {"c": coll, "d": first}),
        ("INSERT INTO doc_links (id, org_id, document_id, url) VALUES (:i, :o, :d, 'https://x.test')",
         {"d": first}),
        (("INSERT INTO tidy_suggestions (id, org_id, doc_id, other_doc_id, reason) "
          "VALUES (:i, :o, :d, :e, 'same_title')"), {"d": first, "e": second}),
    ):  # fmt: skip
        await db.execute(text(sql), {"i": uuid4(), "o": org, **args})
    return first


async def test_library_tables_as_the_app_role(db_session: AsyncSession):
    org_a, org_b = uuid4(), uuid4()
    for org in (org_a, org_b):
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"
            ),
            {"i": org},
        )
    await _seed(db_session, org_a)
    await _seed(db_session, org_b)
    await db_session.execute(text("CREATE ROLE rls_library_test NOSUPERUSER"))
    await db_session.execute(text("GRANT USAGE ON SCHEMA public TO rls_library_test"))
    await db_session.execute(
        text("GRANT ALL ON ALL TABLES IN SCHEMA public TO rls_library_test")
    )
    await db_session.execute(text("SET LOCAL ROLE rls_library_test"))

    for table in TABLES:  # nothing bound: nothing visible
        assert (
            await db_session.execute(text(f"SELECT count(*) FROM {table}"))
        ).scalar_one() == 0
    await bind_org(db_session, org_a)
    for table in TABLES:  # no WHERE: still only the bound org
        other = text(f"SELECT count(*) FROM {table} WHERE org_id <> :o")
        assert (await db_session.execute(other, {"o": org_a})).scalar_one() == 0
        mine = text(f"SELECT count(*) FROM {table}")
        assert (await db_session.execute(mine)).scalar_one() >= 1

    # the repository functions bind the org themselves, on a session that has none
    db_session.info.clear()
    await db_session.execute(text("UPDATE documents SET kind = 'paper'"))
    [(mine_only, *counts)] = await sorting.list_collections(db_session, org_id=org_a)
    assert counts == [1, 1, 1]  # items, papers, papers agents may read
    db_session.info.clear()
    for collection_id, changed in ((mine_only.id, 1), (uuid4(), 0)):
        switched = await knowledge_repository.set_for_agents(
            db_session, org_id=org_a, on=False, ids=None, collection_id=collection_id
        )
        assert len(switched) == changed
    assert len(await sorting.open_suggestions(db_session, org_id=org_b)) == 1
    assert len(await repo.pages_of(db_session, org_id=org_a, sha256="0" * 64)) == 1
    with pytest.raises(
        Exception, match="row-level security"
    ):  # writing into B while bound to A
        await bind_org(db_session, org_a)
        await db_session.execute(
            text("INSERT INTO collections (id, org_id, name) VALUES (:i, :o, 'x')"),
            {"i": uuid4(), "o": org_b},
        )
