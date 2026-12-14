"""Results library (ADR 0046): read-only aggregation of what other modules made for the user.

No table of its own and nothing copied, so nothing to export or delete here: privacy export and
deletion already cover every source (a run's rating and note are columns of the run). Sources are reached only through their ``service.py``; a
source whose feature flag is off is left out. No FastAPI imports."""

from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings
from recruitai.core.errors import NotFound
from recruitai.modules.agents.flows import feedback as run_feedback
from recruitai.modules.agents.flows import runs as flows
from recruitai.modules.cvreview import service as cvreview
from recruitai.modules.jobs import service as jobs
from recruitai.modules.letters import service as letters
from recruitai.modules.matching import service as matching
from recruitai.modules.notes import service as notes

Kind = Literal["flow_runs", "notes", "letters", "cv_reviews", "fit"]
KINDS: tuple[Kind, ...] = ("flow_runs", "notes", "letters", "cv_reviews", "fit")
MAX_PAGE = 50
ALL_PER_SOURCE = 10


class FlowFolder(BaseModel):
    flow_id: UUID
    name: str
    count: int


class Folder(BaseModel):
    kind: Kind
    count: int
    flows: list[FlowFolder] = []  # only for flow_runs: one subfolder per flow


class ResultItem(BaseModel):
    kind: Kind
    id: UUID
    title: str
    subtitle: str
    created_at: datetime
    link: str | None  # the web page that opens it; None for a note (shown in place)
    rating: run_feedback.Rating | None = None  # only for flow_runs (ADR 0052)
    feedback: str | None = None


class FeedbackIn(BaseModel):
    """Both fields are required, so an empty body never clears by accident."""

    rating: run_feedback.Rating | None
    note: str | None = Field(max_length=run_feedback.NOTE_MAX)


Load = Callable[
    [AsyncSession, UUID, UUID | None, datetime | None, int],
    Awaitable[list[ResultItem]],
]


def _kinds(settings: Settings) -> list[Kind]:
    off = {
        "flow_runs": not settings.helpers_enabled,
        "notes": not settings.notes_enabled,
        "cv_reviews": not settings.cv_review_enabled,
    }
    return [k for k in KINDS if not off.get(k, False)]


async def _runs(
    db: AsyncSession,
    org_id: UUID,
    flow_id: UUID | None,
    before: datetime | None,
    n: int,
) -> list[ResultItem]:
    rows = await flows.result_summaries(
        db, org_id=org_id, flow_id=flow_id, before=before, limit=n
    )
    rated = await run_feedback.for_runs(db, org_id=org_id, run_ids=[r[0] for r in rows])
    return [
        ResultItem(
            kind="flow_runs",
            id=i,
            title=t,
            subtitle=s or "",
            created_at=c,
            link=f"/automations/runs/{i}",
            rating=rated.get(i, (None, None))[0],
            feedback=rated.get(i, (None, None))[1],
        )
        for i, t, s, c in rows
    ]


async def _notes(
    db: AsyncSession, org_id: UUID, _: UUID | None, before: datetime | None, n: int
) -> list[ResultItem]:
    rows = await notes.summaries(db, org_id=org_id, before=before, limit=n)
    return [
        ResultItem(kind="notes", id=i, title=t, subtitle=s, created_at=c, link=None)
        for i, t, s, c in rows
    ]


async def _letters(
    db: AsyncSession, org_id: UUID, _: UUID | None, before: datetime | None, n: int
) -> list[ResultItem]:
    rows = await letters.summaries(db, org_id=org_id, before=before, limit=n)
    return [
        ResultItem(
            kind="letters",
            id=i,
            title=t,
            subtitle=s,
            created_at=c,
            link=f"/letters/{i}",
        )
        for i, t, s, c in rows
    ]


async def _reviews(
    db: AsyncSession, org_id: UUID, _: UUID | None, before: datetime | None, n: int
) -> list[ResultItem]:
    rows = await cvreview.summaries(db, org_id=org_id, before=before, limit=n)
    return [
        ResultItem(
            kind="cv_reviews",
            id=i,
            title=track,
            subtitle=f"{score}/100 · {level}",
            created_at=c,
            link=f"/cv-review/{i}",
        )
        for i, track, level, score, c in rows
    ]


async def _fits(
    db: AsyncSession, org_id: UUID, _: UUID | None, before: datetime | None, n: int
) -> list[ResultItem]:
    rows = await matching.summaries(db, org_id=org_id, before=before, limit=n)
    titles = await jobs.titles_for(
        db, org_id=org_id, job_ids=list({job for _, job, *_ in rows})
    )
    items = []
    for i, job, verdict, score, c in rows:
        title, company = titles.get(job, ("", None))
        items.append(
            ResultItem(
                kind="fit",
                id=i,
                title=title,
                created_at=c,
                subtitle=" · ".join(filter(None, [f"{score}/100", verdict, company])),
                link=f"/jobs/{job}/fit",
            )
        )
    return items


_LOAD: dict[Kind, Load] = {
    "flow_runs": _runs,
    "notes": _notes,
    "letters": _letters,
    "cv_reviews": _reviews,
    "fit": _fits,
}
_COUNT = {
    "notes": notes.count,
    "letters": letters.count,
    "cv_reviews": cvreview.count,
    "fit": matching.count,
}


SEARCH_SCAN = 500  # newest items a search looks through per call


async def _search(
    load: Load,
    db: AsyncSession,
    org_id: UUID,
    flow_id: UUID | None,
    before: datetime | None,
    limit: int,
    q: str,
) -> list[ResultItem]:
    """Items whose title holds ``q`` (case-insensitive), newest first, paged like the folder.
    Filtered here, not in SQL: titles come from several modules (a fit's is the job's title)."""
    # ponytail: scans the newest SEARCH_SCAN items of the folder (per source); a per-source SQL
    # filter if libraries grow large (runs are swept after 30 days).
    if not q:
        return await load(db, org_id, flow_id, before, limit)
    needle, out = q.casefold(), list[ResultItem]()
    for _ in range(
        SEARCH_SCAN // MAX_PAGE
    ):  # bounded: a miss never reads the whole library
        if len(out) >= limit:
            break
        batch = await load(db, org_id, flow_id, before, MAX_PAGE)
        out += [r for r in batch if needle in r.title.casefold()]
        if len(batch) < MAX_PAGE:
            break
        before = batch[-1].created_at
    return out[:limit]


async def folders(
    db: AsyncSession, settings: Settings, *, org_id: UUID
) -> list[Folder]:
    out = []
    for kind in _kinds(settings):
        if kind == "flow_runs":
            subs = [
                FlowFolder(flow_id=f, name=name, count=n)
                for f, name, n in await flows.result_counts(db, org_id=org_id)
            ]
            out.append(Folder(kind=kind, count=sum(s.count for s in subs), flows=subs))
        else:
            out.append(Folder(kind=kind, count=await _COUNT[kind](db, org_id=org_id)))
    return out


async def items(
    db: AsyncSession,
    settings: Settings,
    *,
    org_id: UUID,
    folder: Kind | None,
    flow_id: UUID | None,
    before: datetime | None,
    limit: int,
    q: str = "",
) -> list[ResultItem]:
    """One folder paged by ``before`` (created_at of the last item seen), or, when ``folder`` is
    None, the newest few of every source merged by date (no paging). ``q`` keeps titles that
    contain it."""
    # ponytail: rows sharing one created_at (same transaction) can be skipped at a page edge; every
    # source writes one row per request, so add an id tie-break to the cursor only if that changes.
    kinds = _kinds(settings)
    if folder is not None:
        if folder not in kinds:
            return []
        return await _search(_LOAD[folder], db, org_id, flow_id, before, limit, q)
    merged = [
        item
        for kind in kinds
        for item in await _search(
            _LOAD[kind], db, org_id, None, None, ALL_PER_SOURCE, q
        )
    ]
    return sorted(merged, key=lambda r: r.created_at, reverse=True)


async def set_feedback(
    db: AsyncSession,
    settings: Settings,
    *,
    org_id: UUID,
    run_id: UUID,
    data: FeedbackIn,
) -> None:
    if "flow_runs" not in _kinds(settings) or not await run_feedback.set_feedback(
        db, org_id=org_id, run_id=run_id, rating=data.rating, note=data.note
    ):
        raise NotFound("Not found.")
