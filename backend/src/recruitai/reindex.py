"""After a move to another embedding model (ADR 0097): ``python -m recruitai.reindex``, once, with the
app's environment and the worker running. An index is read with the model that made it, so with the old
vendor's key gone the library finds nothing until its papers are embedded again. Safe to run twice; each
paper is paid by its owner's daily AI quota."""

import asyncio

from sqlalchemy import select

from recruitai.config import get_settings
from recruitai.core.db import close_db, init_db, new_session
from recruitai.modules.documents import knowledge
from recruitai.modules.identity.models import Organization


async def main() -> int:
    init_db(get_settings())
    try:
        async with new_session() as db:
            orgs = list(await db.scalars(select(Organization.id)))
        queued = 0
        for org_id in orgs:
            async with new_session() as db:
                queued += await knowledge.queue_rebuild(db, org_id=org_id)
        return queued
    finally:
        await close_db()


if __name__ == "__main__":
    print(f"libraries queued: {asyncio.run(main())}")
