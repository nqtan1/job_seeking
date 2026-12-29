"""Evidence and claims (Daybook B7): quotes are checked by code against the stored source, failed
claims are kept and marked, a library quote stores the reader's cite point, and another org's
evidence never counts."""

import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import FakeLLMGateway, GroundedAnswer, Source
from recruitai.ai.prompts import research as prompts
from recruitai.ai.prompts.session import FEATURE
from recruitai.core.email import FakeEmailSender
from recruitai.core.errors import NotFound
from recruitai.modules.agents.blocks import tools
from recruitai.modules.agents.blocks.research import (
    QuotedClaim,
    ResearchQueries,
    ResearchText,
)
from recruitai.modules.work import evidence
from tests.integration.test_work_sessions import answer, pick, run, start

PAGE = "Solar power grew by 30%   in 2025,\nled by China. Wind was flat."


async def _step(db: AsyncSession, sid: UUID) -> evidence.Owner:
    org, step = (
        await db.execute(
            text(
                "SELECT org_id, id FROM session_steps WHERE session_id = :s AND n = 1"
            ),
            {"s": sid},
        )
    ).one()
    return evidence.Owner(org, step_id=step)


async def test_a_quote_found_in_its_page_verifies_the_claim_of_the_session_step(
    client, db_session, fake_llm: FakeLLMGateway, task_app, ada, monkeypatch
):
    async def fetch(url: str) -> str:
        return PAGE

    kit = tools.ToolKit(fetch=fetch, mail=FakeEmailSender())
    monkeypatch.setattr(tools, "default_kit", lambda: kit)
    org, sid = await start(client, ada, "How did solar do?")
    fake_llm.queue(FEATURE, pick("research_report", question="How did solar do?"))
    fake_llm.queue(prompts.PLAN_FEATURE, ResearchQueries(queries=["solar 2025"]))
    fake_llm.queue_ground(GroundedAnswer("x", [Source("IEA", "https://iea.test")], []))
    claims = [
        # line break and double space in the page: whitespace does not matter
        QuotedClaim(text="Solar grew 30%.", page=1, quote="grew by 30% in 2025, led by China"),
        QuotedClaim(text="Wind fell.", page=1, quote="Wind fell sharply."),
        QuotedClaim(text="Made up.", page=4, quote="Solar power grew"),
    ]  # fmt: skip
    fake_llm.queue(
        prompts.WRITE_FEATURE, ResearchText(report="It grew [1].", claims=claims)
    )
    fake_llm.queue(FEATURE, answer("Solar grew ([IEA](https://iea.test))."))

    assert await run(db_session, fake_llm, org, sid) == 2
    rows = (
        await db_session.execute(
            text(
                "SELECT c.text, c.verified, cardinality(c.evidence_ids), s.n FROM claims c"
                " JOIN session_steps s ON s.id = c.step_id WHERE s.session_id = :s"
                " ORDER BY c.created_at, c.text"
            ),
            {"s": sid},
        )
    ).all()
    # every claim is kept; the invented quote and the uncited page are marked, not dropped
    assert sorted(tuple(r) for r in rows) == [
        ("Made up.", False, 0, 1),
        ("Solar grew 30%.", True, 1, 1),
        ("Wind fell.", False, 1, 1),
    ]
    stored = await db_session.scalar(
        text(
            "SELECT result->>'notes' FROM session_steps WHERE session_id = :s AND n = 1"
        ),
        {"s": sid},
    )
    assert "Quotes not found in their page" in stored and ": 2." in stored


async def test_one_changed_word_or_another_orgs_evidence_leaves_the_claim_unverified(
    client, db_session, task_app, ada, bob
):
    _, mine = await start(client, ada)
    _, theirs = await start(client, bob)
    me, them = await _step(db_session, mine), await _step(db_session, theirs)
    page = evidence.WebPage("https://iea.test", "IEA", PAGE)

    exact = await evidence.add_evidence(
        db_session, me, page, "led by China. Wind was flat"
    )
    changed = await evidence.add_evidence(
        db_session, me, page, "led by India. Wind was flat"
    )
    foreign = await evidence.add_evidence(
        db_session, them, page, "led by China. Wind was flat"
    )

    check = evidence.check_claim
    assert (await check(db_session, me, "China led.", [exact])).verified
    assert not (await check(db_session, me, "India led.", [changed])).verified
    assert not (await check(db_session, me, "China led.", [exact, changed])).verified
    assert not (await check(db_session, me, "China led.", [foreign])).verified
    assert not (await check(db_session, me, "No source.", [])).verified


async def test_a_library_quote_points_at_its_page_and_line_boxes(
    client, db_session, task_app, ada, bob
):
    _, sid = await start(client, ada)
    owner = await _step(db_session, sid)
    doc, sha = uuid4(), "a" * 64
    lines = [
        {"x": 0.1, "y": 0.10, "w": 0.8, "h": 0.02, "text": "Results"},
        {
            "x": 0.1,
            "y": 0.20,
            "w": 0.8,
            "h": 0.02,
            "text": "The model reached 91% accuracy",
        },
        {"x": 0.1, "y": 0.23, "w": 0.6, "h": 0.02, "text": "on the held-out set."},
        {"x": 0.1, "y": 0.30, "w": 0.8, "h": 0.02, "text": "Limitations follow."},
    ]
    params = {
        "d": doc,
        "o": owner.org_id,
        "h": sha,
        "k": f"orgs/{owner.org_id}/paper/{doc}",
    }
    await db_session.execute(
        text(
            "INSERT INTO documents (id, org_id, kind, storage_key, mime, size, sha256)"
            " VALUES (:d, :o, 'paper', :k, 'application/pdf', 1, :h)"
        ),
        params,
    )
    for n, boxes in ((1, lines[:1]), (2, lines)):
        await db_session.execute(
            text(
                "INSERT INTO document_pages (id, org_id, sha256, n, width, height, text, boxes)"
                " VALUES (gen_random_uuid(), :o, :h, :n, 600, 800, :t, CAST(:b AS jsonb))"
            ),
            {
                **params,
                "n": n,
                "t": "\n".join(b["text"] for b in boxes),
                "b": json.dumps(boxes),
            },
        )

    quote = "reached 91% accuracy on the held-out set"
    eid = await evidence.add_evidence(db_session, owner, doc, quote, 2)
    location = await db_session.scalar(
        text("SELECT location FROM evidence WHERE id = :e"), {"e": eid}
    )
    # the reader's cite point: page 2, the two lines the quote runs across
    assert location == {"page": 2, "boxes": lines[1:3]}
    assert (await evidence.check_claim(db_session, owner, "91%.", [eid])).verified
    bad = await evidence.add_evidence(
        db_session, owner, doc, "a quote not on the page", 2
    )
    assert not (await evidence.check_claim(db_session, owner, "99%.", [bad])).verified
    # the work's sources: the library item and where the reader highlights it (B9)
    work = await db_session.scalar(
        text("SELECT work_id FROM sessions WHERE id = :s"), {"s": sid}
    )
    got = (await client.get(f"/api/v1/works/{work}/sources", headers=ada)).json()
    assert [(s["id"], s["document_id"]) for s in got["items"]] == [
        (str(eid), str(doc)),
        (str(bad), str(doc)),
    ]
    assert got["items"][0]["cite"] == {"page": 2, "boxes": lines[1:3]}
    # what it stated, each claim with its sources and the code's verdict (F5 marks "not checked")
    said = (await client.get(f"/api/v1/works/{work}/claims", headers=ada)).json()
    assert [(c["text"], c["verified"], c["evidence_ids"]) for c in said["items"]] == [
        ("91%.", True, [str(eid)]),
        ("99%.", False, [str(bad)]),
    ]
    stranger_view = await client.get(f"/api/v1/works/{work}/claims", headers=bob)
    assert stranger_view.status_code == 404
    # another org cannot quote this item
    _, other = await start(client, bob)
    stranger = await _step(db_session, other)
    with pytest.raises(NotFound):
        await evidence.add_evidence(db_session, stranger, doc, quote, 2)
