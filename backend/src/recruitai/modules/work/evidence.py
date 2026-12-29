"""Evidence and claims (ADR 0059, migration 0062): every claim an agent makes points at quotes, and
code (never the model) checks that each quote is in the stored source text, whitespace- and
unicode-tolerant (``ai.text.locate``, the one verbatim checker). A claim that fails the check is
kept and marked ``verified=False``, never dropped.

Evidence and claims belong to the flow run or the session step that made them and are deleted with
it. Callers outside this module use ``owner_of``, ``add_evidence`` and ``check_claim`` only."""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.text import fold, locate
from recruitai.core.db import bind_org
from recruitai.core.errors import NotFound, ValidationFailed
from recruitai.core.tools import Call
from recruitai.modules.documents import library
from recruitai.modules.work import repository as repo
from recruitai.modules.work.models import Claim, Evidence

__all__ = ["Owner", "WebPage", "add_evidence", "check_claim", "owner_of", "quote_boxes"]

MAX_QUOTE = 1_000
MAX_CLAIM = 1_000
MAX_SOURCE = 20_000  # a page as read_page returns it at most


@dataclass(frozen=True)
class Owner:
    """What evidence and claims are kept with: one flow run or one session step."""

    org_id: UUID
    run_id: UUID | None = None
    step_id: UUID | None = None


@dataclass(frozen=True)
class WebPage:
    """A page read now. Its text is stored with the quote: the page may change or vanish."""

    url: str
    title: str
    text: str


async def owner_of(call: Call) -> Owner | None:
    """The run (a flow step's call) or the running session step (a session's call) of a tool
    call; None for a caller that keeps no record (a helper's own call)."""
    run = getattr(call, "run", None)  # a flow step's Ctx carries its run
    if run is not None:
        return Owner(call.org_id, run_id=run.id)
    session_id = getattr(call, "session_id", None)  # a work session's call
    if session_id is None:
        return None
    if step_id := getattr(call, "step_id", None):  # several steps may run at once
        return Owner(call.org_id, step_id=step_id)
    await bind_org(call.db, call.org_id)
    step = await repo.acting_step(call.db, org_id=call.org_id, session_id=session_id)
    return Owner(call.org_id, step_id=step) if step else None


def quote_boxes(quote: str, boxes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The line boxes (B4 page geometry) the quote runs across, in page order; [] when the
    lines do not hold it (a rotated page has none). ponytail: a word split by a hyphen at a line
    end does not match; join hyphens here if papers need it."""
    joined, owner = "", []  # owner[i] = the box of joined[i]
    for i, box in enumerate(boxes):
        part = fold(str(box.get("text", "")))[0].strip()
        if not part:
            continue
        if joined:
            joined += " "
            owner.append(i)
        joined += part
        owner += [i] * len(part)
    wanted = fold(quote)[0].strip()
    at = joined.find(wanted) if wanted else -1
    if at < 0:
        return []
    return [boxes[i] for i in sorted(set(owner[at : at + len(wanted)]))]


async def add_evidence(
    db: AsyncSession,
    owner: Owner,
    source: WebPage | UUID,
    quote: str,
    location: int | None = None,
) -> UUID:
    """Keep one quote from a web page, or from page ``location`` (1-based) of the library item
    ``source``; for a library item the quote's line boxes are stored as the reader's cite point
    ``{page, boxes}``. Nothing is checked here: ``check_claim`` does it."""
    await bind_org(db, owner.org_id)
    quote = quote.strip()[:MAX_QUOTE]
    row = Evidence(org_id=owner.org_id, run_id=owner.run_id, step_id=owner.step_id)
    row.quote = quote
    if isinstance(source, WebPage):
        row.kind, row.url = "web", source.url[:2000]
        row.title, row.source_text = source.title[:300], source.text[:MAX_SOURCE]
    else:
        if location is None:
            raise ValidationFailed("A quote from a library item needs its page.")
        n = location
        page = await library.page_of(db, org_id=owner.org_id, doc_id=source, n=n)
        if page is None:
            raise NotFound("Library item not found.")
        row.kind, row.document_id = "library", source
        row.location = {"page": n, "boxes": quote_boxes(quote, page.boxes)}
    await repo.add_proof(db, row)
    return row.id


async def _source_text(db: AsyncSession, row: Evidence) -> str:
    if row.document_id is None or row.location is None:  # web: the "source" check holds
        return row.source_text or ""
    page = await library.page_of(
        db, org_id=row.org_id, doc_id=row.document_id, n=row.location["page"]
    )
    return page.text if page else ""


async def check_claim(
    db: AsyncSession, owner: Owner, text: str, evidence_ids: list[UUID]
) -> Claim:
    """Store the claim, ``verified`` only when it has evidence and every quote is found in its
    stored source. Evidence of another org counts as missing."""
    await bind_org(db, owner.org_id)
    ids = list(dict.fromkeys(evidence_ids))
    rows = await repo.evidence(db, org_id=owner.org_id, ids=ids) if ids else []
    verified = bool(ids) and len(rows) == len(ids)
    for row in rows if verified else ():
        if locate(row.quote, await _source_text(db, row)) is None:
            verified = False
            break
    claim = Claim(
        org_id=owner.org_id,
        run_id=owner.run_id,
        step_id=owner.step_id,
        text=text.strip()[:MAX_CLAIM],
        verified=verified,
        evidence_ids=ids,
    )
    await repo.add_proof(db, claim)
    return claim
