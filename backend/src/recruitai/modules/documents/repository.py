"""All SQL for the documents module. Every query filters by org_id."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.core.db import bind_org
from recruitai.modules.documents.models import Document
from recruitai.modules.identity.models import User


async def create(
    session: AsyncSession,
    *,
    org_id: UUID,
    kind: str,
    storage_key: str,
    mime: str,
    size: int,
    sha256: str,
    uploaded_by: UUID | None,
) -> Document:
    await bind_org(session, org_id)
    document = Document(
        org_id=org_id,
        kind=kind,
        storage_key=storage_key,
        mime=mime,
        size=size,
        sha256=sha256,
        uploaded_by=uploaded_by,
    )
    session.add(document)
    await session.flush()
    return document


async def count_uploaded_since(
    session: AsyncSession, *, org_id: UUID, kinds: frozenset[str], since: datetime
) -> int:
    """After a per-org lock (released at commit): two uploads cannot both take the last slot."""
    await bind_org(session, org_id)
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(f"docs:{org_id}", 0)))
    )
    return (
        await session.execute(
            select(func.count())
            .select_from(Document)
            .where(
                Document.org_id == org_id,
                Document.kind.in_(kinds),
                Document.created_at >= since,
            )
        )
    ).scalar_one()


async def get_by_id(
    session: AsyncSession, *, org_id: UUID, document_id: UUID
) -> Document | None:
    await bind_org(session, org_id)
    return (
        await session.execute(
            select(Document).where(
                Document.id == document_id, Document.org_id == org_id
            )
        )
    ).scalar_one_or_none()


async def all_for_org(session: AsyncSession, *, org_id: UUID) -> list[Document]:
    await bind_org(session, org_id)
    rows = await session.execute(
        select(Document).where(Document.org_id == org_id).order_by(Document.created_at)
    )
    return list(rows.scalars())


async def list_by_kinds(
    session: AsyncSession, *, org_id: UUID, kinds: list[str]
) -> list[Document]:
    await bind_org(session, org_id)
    rows = await session.execute(
        select(Document)
        .where(Document.org_id == org_id, Document.kind.in_(kinds))
        .order_by(Document.created_at.desc())
    )
    return list(rows.scalars())


async def get_of_kind(
    session: AsyncSession, *, org_id: UUID, kind: str
) -> Document | None:
    """The org's newest document of ``kind`` (for kinds kept to one per org)."""
    await bind_org(session, org_id)
    return (
        await session.execute(
            select(Document)
            .where(Document.org_id == org_id, Document.kind == kind)
            .order_by(Document.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def delete_of_kind(
    session: AsyncSession, *, org_id: UUID, kind: str, keep: UUID | None
) -> list[str]:
    """Delete the org's documents of one kind except ``keep``; returns their storage keys (to
    delete the objects)."""
    await bind_org(session, org_id)
    stmt = select(Document).where(Document.org_id == org_id, Document.kind == kind)
    if keep is not None:
        stmt = stmt.where(Document.id != keep)
    rows = await session.execute(stmt)
    keys = []
    for document in rows.scalars():
        keys.append(document.storage_key)
        await session.delete(document)
    await session.flush()
    return keys


async def older_of_kind(
    session: AsyncSession, *, kind: str, cutoff: datetime
) -> list[Document]:
    rows = await session.execute(
        select(Document).where(Document.kind == kind, Document.created_at < cutoff)
    )
    return list(rows.scalars())


async def indexes_new_papers(db: AsyncSession, *, user_id: UUID | None) -> bool:
    """The uploader's setting (ADR 0080); on when nobody uploaded it."""
    chosen = await db.scalar(select(User.index_new_papers).where(User.id == user_id))
    return chosen is not False
