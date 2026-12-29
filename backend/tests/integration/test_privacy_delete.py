"""Account deletion: rows, queued jobs, files and the Firebase identity are all gone;
nobody else's data is touched; a revoked token is refused; a fresh sign-in starts empty."""

import asyncio
import importlib
from collections.abc import AsyncIterator
from uuid import UUID, uuid4

import firebase_admin
import httpx
import pytest
from firebase_admin import auth as firebase_auth
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.ai.prompts import coach as coach_prompt
from recruitai.ai.prompts import fit as fit_prompt
from recruitai.ai.prompts import letters as letters_prompt
from recruitai.core.storage import LocalStorage, ObjectNotFound
from recruitai.modules.letters import service as letters
from recruitai.modules.matching.schemas import FitCheck
from tests.fixtures.auth import mint_emulator_token
from tests.fixtures.db import as_owner
from tests.fixtures.fit import FIT, FIT_VERSION
from tests.integration.test_letters_service import DRAFT
from tests.integration.test_matching_router import _add_job, _add_profile
from tests.unit.test_schemas import VALID

ORG_TABLES = (
    "memberships", "documents", "ai_calls", "task_runs", "candidate_profiles",
    "job_postings", "fit_analyses", "letters", "letter_versions", "applications",
    "application_events", "conversations", "messages", "radar_searches", "radar_results",
    "radar_runs", "consents", "agents", "agent_versions", "flows", "flow_versions", "flow_runs",
    "flow_run_steps", "flow_run_handoffs", "flow_schedules", "flow_effects", "email_recipients", "connections",
    "cv_reviews", "notes", "user_memory", "coach_actions", "application_documents",
    "permissions", "authority_events", "secrets", "tool_settings", "run_events",
    "document_pages", "collections", "collection_items", "doc_links", "tidy_suggestions",
    "works", "work_messages", "sessions", "session_steps",
    "knowledge_sources", "chunks",
    "mcp_servers", "tool_checks",
    "evidence", "claims",
    "skills", "skill_versions", "lessons",
    "calendar_blocks", "chat_files", "todos", "diary_pages", "diary_settings", "answer_ratings", "flow_plans", "telegram_updates",
)  # fmt: skip


def test_every_table_holding_an_org_s_rows_is_checked_on_delete():
    """A new table with ``org_id`` must join ORG_TABLES, so account deletion is proven to empty it."""
    from recruitai.core.db import Base

    importlib.import_module(
        "recruitai.models"
    )  # registers every table on Base.metadata

    with_org = {t.name for t in Base.metadata.sorted_tables if "org_id" in t.c}
    assert with_org == set(ORG_TABLES)


@pytest.fixture
async def accounts(db_engine: AsyncEngine) -> AsyncIterator[dict[str, dict[str, str]]]:
    tag = uuid4().hex[:8]
    people = {
        name: {"uid": f"uid-{name}-{tag}", "email": f"{name}-{tag}@example.com"}
        for name in ("ada", "bob", "carol")
    }
    for person in people.values():
        person["token"] = mint_emulator_token(person["uid"], person["email"])
        person["Authorization"] = f"Bearer {person['token']}"
    yield people
    async with db_engine.begin() as conn:  # whatever the test left behind
        await as_owner(conn)
        for person in people.values():
            await conn.execute(
                text(
                    "DELETE FROM organizations WHERE id IN (SELECT m.org_id FROM memberships m"
                    " JOIN users u ON u.id = m.user_id WHERE u.firebase_uid = :u)"
                ),
                {"u": person["uid"]},
            )
            await conn.execute(
                text("DELETE FROM users WHERE firebase_uid = :u"), {"u": person["uid"]}
            )
    app = firebase_admin.get_app()
    for person in people.values():
        try:
            firebase_auth.delete_user(person["uid"], app=app)
        except firebase_auth.UserNotFoundError:
            pass


async def _purge_uid(db_engine: AsyncEngine, uid: str) -> None:
    """Remove an identity's rows (org first: it cascades) and its Firebase user."""
    async with db_engine.begin() as conn:
        await as_owner(conn)
        await conn.execute(
            text(
                "DELETE FROM organizations WHERE id IN (SELECT m.org_id FROM memberships m"
                " JOIN users u ON u.id = m.user_id WHERE u.firebase_uid = :u)"
            ),
            {"u": uid},
        )
        await conn.execute(
            text("DELETE FROM users WHERE firebase_uid = :u"), {"u": uid}
        )
    try:
        firebase_auth.delete_user(uid, app=firebase_admin.get_app())
    except firebase_auth.UserNotFoundError:
        pass


def _auth(person: dict[str, str]) -> dict[str, str]:
    return {"Authorization": person["Authorization"]}


async def _fill_account(
    client: httpx.AsyncClient,
    llm: FakeLLMGateway,
    db_engine: AsyncEngine,
    person,
    storage: LocalStorage,
) -> tuple[str, str]:
    """Data in every module, a stored file, a queued export job and an ai_calls row.
    Returns (org_id, user_id)."""
    headers = _auth(person)
    await _add_profile(client, llm, headers)  # profile + its CV document
    job_id = await _add_job(client, llm, headers)
    llm.queue(fit_prompt.PROMPT_VERSION, FitCheck.model_validate(VALID))
    await client.post("/api/v1/fit-analyses", headers=headers, json={"job_id": job_id})
    llm.queue(letters_prompt.PROMPT_VERSION, DRAFT)
    llm.queue(FIT_VERSION, FIT)
    org_id = (await client.get("/api/v1/me", headers=headers)).json()["active_org_id"]
    async with AsyncSession(
        db_engine
    ) as session:  # what the letters.generate task does
        await letters.generate(session, llm, org_id=UUID(org_id), job_id=UUID(job_id))
    await client.post("/api/v1/applications", headers=headers, json={"job_id": job_id})
    conversation = (
        await client.post("/api/v1/coach/conversations", headers=headers, json={})
    ).json()
    kept = await client.post(
        f"/api/v1/coach/conversations/{conversation['id']}/files",
        headers=headers,
        files={"file": ("note.md", b"for this chat")},
    )
    assert kept.status_code == 201, kept.text
    llm.queue_stream(coach_prompt.PROMPT_VERSION, ["Bonjour"])
    await client.post(
        f"/api/v1/coach/conversations/{conversation['id']}/messages",
        headers=headers,
        json={"content": "Salut"},
    )
    assert (
        await client.post("/api/v1/me/export", headers=headers)
    ).status_code == 202  # queued job
    assert (
        await client.put(
            "/api/v1/radar/consent",
            headers=headers,
            json={"policy_version": "2026-10-v1"},
        )
    ).status_code == 200
    me = (await client.get("/api/v1/me", headers=headers)).json()
    async with db_engine.begin() as conn:
        await as_owner(conn)
        await conn.execute(
            text(
                "INSERT INTO ai_calls (id, org_id, user_id, feature, model, prompt_version,"
                " latency_ms, status) VALUES (:i, :o, :u, 'f', 'm', 'f@1', 1, 'ok')"
            ),
            {"i": uuid4(), "o": me["active_org_id"], "u": me["user"]["id"]},
        )
        search_id = uuid4()
        org = {"o": me["active_org_id"], "s": search_id}
        await conn.execute(
            text("INSERT INTO radar_searches (id, org_id, name) VALUES (:s, :o, 'Py')"),
            org,
        )
        await conn.execute(
            text(
                "INSERT INTO radar_results (id, org_id, search_id, source, external_id)"
                " VALUES (gen_random_uuid(), :o, :s, 'ft', 'X')"
            ),
            org,
        )
        await conn.execute(
            text(
                "INSERT INTO radar_runs (id, org_id, search_id) VALUES (gen_random_uuid(), :o, :s)"
            ),
            org,
        )
        await conn.execute(
            text(
                "INSERT INTO cv_reviews (id, org_id, track, level, score, data, schema_version,"
                " model, prompt_version) VALUES (gen_random_uuid(), :o, 'backend', 'mid', 50,"
                " '{}', 1, 'm', 'v@1')"
            ),
            {"o": me["active_org_id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO notes (id, org_id, title, body) VALUES (gen_random_uuid(), :o, 't', 'b')"
            ),
            {"o": me["active_org_id"]},
        )
        # the Assistant's memory, a pending proposal card, a document attached to an application
        await conn.execute(
            text("INSERT INTO user_memory (org_id) VALUES (:o)"),
            {"o": me["active_org_id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO coach_actions (id, org_id, conversation_id, tool, args, summary, untrusted)"
                " SELECT gen_random_uuid(), :o, id, 'save_note', '{}', 's', false"
                " FROM conversations WHERE org_id = :o LIMIT 1"
            ),
            {"o": me["active_org_id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO answer_ratings (id, org_id, user_id, conversation_id, rating, prompt_version, model)"
                " SELECT gen_random_uuid(), :o, :u, id, 1, 'coach@1', 'm'"
                " FROM conversations WHERE org_id = :o LIMIT 1"
            ),
            {"o": me["active_org_id"], "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO application_documents (application_id, document_id, org_id)"
                " SELECT a.id, d.id, :o FROM applications a, documents d"
                " WHERE a.org_id = :o AND d.org_id = :o LIMIT 1"
            ),
            {"o": me["active_org_id"]},
        )
        agent_id = uuid4()
        await conn.execute(
            text(
                "INSERT INTO agents (id, org_id, name, avatar, current_version)"
                " VALUES (:a, :o, 'Mira', '{}', 1)"
            ),
            {"a": agent_id, "o": me["active_org_id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO agent_versions (id, org_id, agent_id, version, instructions,"
                " model_tier, inputs, context_sources, output_spec)"
                " VALUES (gen_random_uuid(), :o, :a, 1, 'x', 'fast', '[]', '[]', '{}')"
            ),
            {"a": agent_id, "o": me["active_org_id"]},
        )
        flow_id, version_id, run_id = uuid4(), uuid4(), uuid4()
        org2 = {"o": me["active_org_id"], "f": flow_id, "v": version_id, "r": run_id}
        await conn.execute(
            text(
                "INSERT INTO flows (id, org_id, name, current_version) VALUES (:f, :o, 'F', 1)"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO flow_versions (id, org_id, flow_id, version, graph, schema_version)"
                " VALUES (:v, :o, :f, 1, '{}', 1)"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO flow_runs"
                " (id, org_id, flow_id, flow_version_id, inputs, rating, feedback)"
                " VALUES (:r, :o, :f, :v, '{}', 1, 'feedback to delete')"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO flow_run_steps (id, org_id, run_id, node_id, position)"
                " VALUES (gen_random_uuid(), :o, :r, gen_random_uuid(), 0)"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO flow_run_handoffs (id, org_id, run_id, edge_id, from_node, to_node, payload)"
                " VALUES (gen_random_uuid(), :o, :r, gen_random_uuid(), gen_random_uuid(),"
                " gen_random_uuid(), '{}')"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO email_recipients (id, org_id, user_id, email, unsubscribe_token)"
                " VALUES (gen_random_uuid(), :o, :u, 'friend@example.com', gen_random_uuid()::text)"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO connections (id, org_id, user_id, provider, status, chat_id)"
                " VALUES (gen_random_uuid(), :o, :u, 'telegram', 'active', floor(random() * 1e12))"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO telegram_updates (id, org_id, user_id, update_id, kind)"
                " VALUES (gen_random_uuid(), :o, :u, floor(random() * 1e12), 'message')"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO flow_plans (id, org_id, user_id, flow_id, goal, ai_per_day)"
                " VALUES (gen_random_uuid(), :o, :u, :f, 'g', 1)"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO flow_effects (id, org_id, user_id, run_id, node_id, kind)"
                " VALUES (gen_random_uuid(), :o, :u, :r, gen_random_uuid(), 'add_to_tracker')"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO flow_schedules (id, org_id, user_id, flow_id, cadence, timezone,"
                " inputs, next_run_at) VALUES (gen_random_uuid(), :o, :u, :f,"
                " 'hourly', 'UTC', '{}', now())"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO permissions (id, org_id, user_id, tool_id, daily_cap)"
                " VALUES (gen_random_uuid(), :o, :u, 'send_email', 1)"
            ),
            {**org2, "u": me["user"]["id"]},
        )
        await conn.execute(
            text(
                "INSERT INTO authority_events (id, org_id, actor_via, tool_id, outcome, reason)"
                " VALUES (gen_random_uuid(), :o, 'agent', 'send_email', 'review', 'needs_review')"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO run_events (org_id, kind, run_id, type, step)"
                " VALUES (:o, 'flow', gen_random_uuid(), 'done', '{}')"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO secrets (id, org_id, name, ciphertext, key_version)"
                " VALUES (gen_random_uuid(), :o, 't.k', 'x', 1)"
            ),
            org2,
        )
        await conn.execute(
            text(
                "INSERT INTO tool_settings (org_id, tool_id, values) VALUES (:o, 't', '{}')"
            ),
            org2,
        )
        for sql in (
            (
                "INSERT INTO mcp_servers (id, org_id, name, url, tools)"
                " VALUES (gen_random_uuid(), :o, 'm', 'https://mcp.test/mcp', '[]')"
            ),
            (
                "INSERT INTO tool_checks (id, org_id, tool_id, ok, reason, latency_ms)"
                " VALUES (gen_random_uuid(), :o, 'google', true, 'ok', 1)"
            ),
        ):
            await conn.execute(text(sql), org2)
        first, second = sorted(
            (uuid4(), uuid4())
        )  # the library: two items, one of each row
        library = {**org2, "d1": first, "d2": second, "c": uuid4()}
        for doc in ("d1", "d2"):
            key = f"orgs/{org2['o']}/web/{library[doc]}"
            await storage.put(key, b"<p>x</p>")
            await conn.execute(
                text(
                    "INSERT INTO documents (id, org_id, kind, storage_key, mime, size, sha256)"
                    " VALUES (:d, :o, 'web', :k, 'text/html', 1, repeat('0', 64))"
                ),
                {**library, "d": library[doc], "k": key},
            )
        for sql in (
            (
                "INSERT INTO document_pages (id, org_id, sha256, n, width, height, text, boxes)"
                " VALUES (gen_random_uuid(), :o, repeat('0', 64), 1, 1, 1, 't', '[]')"
            ),
            "INSERT INTO collections (id, org_id, name) VALUES (:c, :o, 'c')",
            "INSERT INTO collection_items (collection_id, document_id, org_id) VALUES (:c, :d1, :o)",
            (
                "INSERT INTO doc_links (id, org_id, document_id, url)"
                " VALUES (gen_random_uuid(), :o, :d1, 'https://x.test')"
            ),
            (
                "INSERT INTO tidy_suggestions (id, org_id, doc_id, other_doc_id, reason)"
                " VALUES (gen_random_uuid(), :o, :d1, :d2, 'same_title')"
            ),
            (
                "INSERT INTO knowledge_sources (id, org_id, document_id, embed_model, chunker_version)"
                " VALUES (gen_random_uuid(), :o, :d1, 'm', 1)"
            ),
            (
                "INSERT INTO chunks (id, org_id, document_id, embed_model, chunker_version, n, page,"
                " chunk_hash, text, embedding) VALUES (gen_random_uuid(), :o, :d1, 'm', 1, 0, 1,"
                " repeat('0', 64), 't', array_fill(0.1, ARRAY[768])::vector)"
            ),
        ):
            await conn.execute(text(sql), library)
        work = {
            **org2, "u": me["user"]["id"], "w": uuid4(), "s": uuid4(), "t": uuid4(), "k": uuid4()
        }  # fmt: skip
        for sql in (
            "INSERT INTO works (id, org_id, user_id, title) VALUES (:w, :o, :u, 'W')",
            "INSERT INTO sessions (id, org_id, work_id, user_id) VALUES (:s, :o, :w, :u)",
            (
                "INSERT INTO work_messages (id, org_id, work_id, session_id, role, text)"
                " VALUES (gen_random_uuid(), :o, :w, :s, 'person', 'private words')"
            ),
            "INSERT INTO session_steps (id, org_id, session_id, n) VALUES (:t, :o, :s, 1)",
            (
                "INSERT INTO evidence (id, org_id, step_id, kind, url, source_text, quote)"
                " VALUES (gen_random_uuid(), :o, :t, 'web', 'https://x.test', 'page', 'page')"
            ),
            (
                "INSERT INTO claims (id, org_id, step_id, text, verified)"
                " VALUES (gen_random_uuid(), :o, :t, 'claim', false)"
            ),
            "INSERT INTO skills (id, org_id, name, current_version) VALUES (:k, :o, 'S', 1)",
            (
                "INSERT INTO skill_versions (id, org_id, skill_id, version, instructions)"
                " VALUES (gen_random_uuid(), :o, :k, 1, 'how')"
            ),
            "INSERT INTO lessons (id, org_id, work_id, text) VALUES (gen_random_uuid(), :o, :w, 'L')",
            (
                "INSERT INTO calendar_blocks (id, org_id, user_id, title, starts_at, ends_at, status)"
                " VALUES (gen_random_uuid(), :o, :u, 'Focus', now(), now() + interval '1 hour',"
                " 'proposed')"
            ),
            "INSERT INTO todos (id, org_id, user_id, title) VALUES (gen_random_uuid(), :o, :u, 'Call')",
            (
                "INSERT INTO diary_pages (id, org_id, user_id, period, starts_on, ends_on,"
                " timezone, status) VALUES (gen_random_uuid(), :o, :u, 'day', now(), now(),"
                " 'UTC', 'quiet')"
            ),
            "INSERT INTO diary_settings (org_id, user_id, timezone) VALUES (:o, :u, 'UTC')",
        ):
            await conn.execute(text(sql), work)
    return me["active_org_id"], me["user"]["id"]


async def _rows(db_engine: AsyncEngine, org_id: str, user_id: str) -> dict[str, int]:
    counts = {}
    async with db_engine.connect() as conn:
        await as_owner(conn)
        for table in ORG_TABLES:
            counts[table] = (
                await conn.execute(
                    text(f"SELECT count(*) FROM {table} WHERE org_id = :o"),
                    {"o": org_id},
                )
            ).scalar_one()
        # org_id-less tables: child rows of a letter / application / conversation carry org_id too
        counts["organizations"] = (
            await conn.execute(
                text("SELECT count(*) FROM organizations WHERE id = :o"), {"o": org_id}
            )
        ).scalar_one()
        counts["users"] = (
            await conn.execute(
                text("SELECT count(*) FROM users WHERE id = :u"), {"u": user_id}
            )
        ).scalar_one()
        counts["procrastinate_jobs"] = (
            await conn.execute(
                text(
                    "SELECT count(*) FROM procrastinate_jobs WHERE args->>'org_id' = :o"
                ),
                {"o": org_id},
            )
        ).scalar_one()
    return counts


async def _storage_keys(db_engine: AsyncEngine, org_id: str) -> list[str]:
    async with db_engine.connect() as conn:
        await as_owner(conn)
        rows = await conn.execute(
            text("SELECT storage_key FROM documents WHERE org_id = :o"), {"o": org_id}
        )
        return [r[0] for r in rows]


async def test_delete_removes_everything_of_the_caller_and_nothing_of_anyone_else(
    real_client: httpx.AsyncClient,
    db_engine: AsyncEngine,
    task_app,  # applies the Procrastinate schema (queued-job cleanup is part of the deal)
    accounts,
    fake_llm: FakeLLMGateway,
    fake_storage: LocalStorage,
):
    ada, bob = accounts["ada"], accounts["bob"]
    ada_org, ada_user = await _fill_account(
        real_client, fake_llm, db_engine, ada, fake_storage
    )
    bob_org, bob_user = await _fill_account(
        real_client, fake_llm, db_engine, bob, fake_storage
    )
    ada_files = await _storage_keys(db_engine, ada_org)
    bob_files = await _storage_keys(db_engine, bob_org)
    before_ada = await _rows(db_engine, ada_org, ada_user)
    before_bob = await _rows(db_engine, bob_org, bob_user)
    assert ada_files and bob_files and before_ada["procrastinate_jobs"] == 1
    assert all(n > 0 for n in before_ada.values()), before_ada  # data in every table

    resp = await real_client.delete("/api/v1/me", headers=_auth(ada))
    assert resp.status_code == 204

    after_ada = await _rows(db_engine, ada_org, ada_user)
    assert all(n == 0 for n in after_ada.values()), (
        after_ada
    )  # DB, task_runs, ai_calls, queue
    for key in ada_files:
        with pytest.raises(ObjectNotFound):
            await fake_storage.get(key)
    with pytest.raises(
        firebase_auth.UserNotFoundError
    ):  # the sign-in identity is gone too
        firebase_auth.get_user(ada["uid"], app=firebase_admin.get_app())

    assert await _rows(db_engine, bob_org, bob_user) == before_bob  # org B is untouched
    for key in bob_files:
        assert await fake_storage.get(key)
    assert (
        firebase_auth.get_user(bob["uid"], app=firebase_admin.get_app()).email
        == bob["email"]
    )
    assert (
        await real_client.get("/api/v1/profile", headers=_auth(bob))
    ).status_code == 200


async def test_the_old_token_cannot_delete_again_and_a_fresh_sign_in_starts_empty(
    real_client: httpx.AsyncClient,
    db_engine: AsyncEngine,
    task_app,
    accounts,
    fake_llm: FakeLLMGateway,
    fake_storage: LocalStorage,
):
    ada = accounts["ada"]
    old_org, old_user = await _fill_account(
        real_client, fake_llm, db_engine, ada, fake_storage
    )
    assert (
        await real_client.delete("/api/v1/me", headers=_auth(ada))
    ).status_code == 204

    # the deleted account's token is refused where it matters (revocation is checked here)
    assert (
        await real_client.delete("/api/v1/me", headers=_auth(ada))
    ).status_code == 401

    try:
        # the same person signing up again: new identity, same email, nothing carried over
        again = {
            "Authorization": f"Bearer {mint_emulator_token(ada['uid'] + '-again', ada['email'])}"
        }
        me = (await real_client.get("/api/v1/me", headers=again)).json()
        assert me["active_org_id"] != old_org and me["user"]["id"] != old_user
        assert (
            await real_client.get("/api/v1/profile", headers=again)
        ).status_code == 404
        assert (await real_client.get("/api/v1/jobs", headers=again)).json() == []
        assert (await real_client.get("/api/v1/letters", headers=again)).json() == []
        assert (
            await real_client.get("/api/v1/applications", headers=again)
        ).json() == []
    finally:
        await _purge_uid(db_engine, ada["uid"] + "-again")


async def test_a_revoked_token_is_refused_and_nothing_is_deleted(
    real_client: httpx.AsyncClient, db_engine: AsyncEngine, accounts
):
    carol = accounts["carol"]
    me = (
        await real_client.get("/api/v1/me", headers=_auth(carol))
    ).json()  # provisions her
    await asyncio.sleep(
        1.1
    )  # revocation has one-second granularity: the token must be older
    firebase_auth.revoke_refresh_tokens(carol["uid"], app=firebase_admin.get_app())

    # ordinary endpoints do not check revocation (an ID token lives up to an hour)...
    assert (
        await real_client.get("/api/v1/me", headers=_auth(carol))
    ).status_code == 200
    # ...but the destructive one does
    assert (
        await real_client.delete("/api/v1/me", headers=_auth(carol))
    ).status_code == 401
    assert (
        await real_client.post("/api/v1/me/export", headers=_auth(carol))
    ).status_code == 401  # the export too
    assert (await _rows(db_engine, me["active_org_id"], me["user"]["id"]))["users"] == 1
    assert firebase_auth.get_user(
        carol["uid"], app=firebase_admin.get_app()
    )  # identity intact
    assert (
        await real_client.delete("/api/v1/me")
    ).status_code == 401  # no token at all


async def test_sign_out_everywhere_refuses_older_tokens_on_every_route(
    real_client: httpx.AsyncClient, db_engine: AsyncEngine, accounts
):
    """ADR 0049: a token minted before the revoke is refused at once, not after up to 1 h.
    ``iat`` has 1 s granularity, so the boundary is set in the DB around the token's own iat."""
    ada, app = accounts["ada"], firebase_admin.get_app()
    assert (await real_client.get("/api/v1/me", headers=_auth(ada))).status_code == 200
    assert (
        await real_client.post("/api/v1/me/sessions/revoke", headers=_auth(ada))
    ).status_code == 204

    async def revoked_at(epoch: int) -> bool:
        """Move the revoke time; returns whether the route had set it (not in the future)."""
        async with db_engine.begin() as conn:
            await as_owner(conn)
            return (
                await conn.execute(
                    text(
                        "UPDATE users u SET sessions_revoked_at = to_timestamp(:t)"
                        " FROM users old WHERE old.id = u.id AND u.firebase_uid = :u"
                        " RETURNING old.sessions_revoked_at <= now()"
                    ),
                    {"t": epoch, "u": ada["uid"]},
                )
            ).scalar_one()

    iat = firebase_auth.verify_id_token(ada["token"], app=app)["iat"]
    assert await revoked_at(
        iat + 1
    )  # minted before the revoke: refused on a normal route
    resp = await real_client.get("/api/v1/me", headers=_auth(ada))
    assert (resp.status_code, resp.json()["code"]) == (401, "reauth_required")

    fresh = mint_emulator_token(ada["uid"], ada["email"])  # signing in again
    await revoked_at(firebase_auth.verify_id_token(fresh, app=app)["iat"])
    resp = await real_client.get(
        "/api/v1/me", headers={"Authorization": f"Bearer {fresh}"}
    )
    assert resp.status_code == 200  # minted in the revoke's second or later: accepted
