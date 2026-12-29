"""Data export: the ZIP holds exactly the caller's data, from every module."""

import io
import json
import zipfile
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from recruitai.ai.gateway import FakeLLMGateway
from recruitai.core.db import Base
from recruitai.core.storage import LocalStorage
from recruitai.modules.agents.flows.models import Flow, FlowRun, FlowVersion
from recruitai.modules.candidates import service as candidates
from recruitai.modules.documents.models import Document
from recruitai.modules.privacy import service
from recruitai.modules.privacy import (
    tasks as privacy_tasks,  # noqa: F401  (registers the task)
)
from tests.fixtures.org_data import seed_org


async def _export_zip(
    db: AsyncSession, storage: LocalStorage, data, *, org_id: UUID | None = None
) -> zipfile.ZipFile:
    document_id = await service.build_export(
        db, storage, org_id=org_id or data.org_id, user_id=data.user.id
    )
    await db.commit()
    document = await db.get(Document, document_id)
    assert document is not None and (document.kind, document.mime) == (
        "export",
        "application/zip",
    )
    return zipfile.ZipFile(io.BytesIO(await storage.get(document.storage_key)))


def _all_text(archive: zipfile.ZipFile) -> str:
    return "\n".join(
        archive.read(n).decode("utf-8", errors="ignore") for n in archive.namelist()
    )


async def test_the_zip_has_every_module_and_the_original_files(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, fake_storage: LocalStorage
):
    a = await seed_org(db_session, "alpha", llm=fake_llm, storage=fake_storage)
    await candidates.add_fact(db_session, org_id=a.org_id, text="memory-alpha")
    flow = Flow(org_id=a.org_id, name="F", current_version=1)
    db_session.add(flow)
    await db_session.flush()
    version = FlowVersion(
        org_id=a.org_id, flow_id=flow.id, version=1, graph={}, schema_version=1
    )
    db_session.add(version)
    await db_session.flush()
    run = FlowRun(org_id=a.org_id, flow_id=flow.id, flow_version_id=version.id)
    run.inputs, run.rating, run.feedback = {}, -1, "feedback-alpha"
    db_session.add(run)
    await db_session.flush()

    archive = await _export_zip(db_session, fake_storage, a)

    names = set(archive.namelist())
    assert {
        "account.json", "profile.json", "jobs.json", "fit_analyses.json", "letters.json",
        "letter_versions.json", "applications.json", "application_events.json",
        "coach_conversations.json", "coach_messages.json", "documents.json", "ai_usage.json",
        "radar_searches.json", "radar_results.json", "radar_runs.json", "agents.json", "agent_versions.json", "flows.json", "flow_runs.json", "flow_schedules.json", "email_recipients.json", "connections.json", "cv_reviews.json", "notes.json", "permissions.json", "authority_events.json", "tool_settings.json", "secrets.json", "run_events.json", "document_pages.json", "collections.json", "collection_items.json", "doc_links.json", "tidy_suggestions.json", "works.json", "work_messages.json", "sessions.json", "session_steps.json", "chunks.json", "knowledge_sources.json", "mcp_servers.json", "tool_checks.json", "evidence.json", "claims.json", "skills.json", "skill_versions.json", "lessons.json", "calendar_blocks.json", "todos.json", "diary_pages.json", "diary_settings.json", "manifest.json",
    } <= names  # fmt: skip
    read = lambda n: json.loads(archive.read(n))
    assert read("account.json")["user"]["email"] == "alpha@example.test"
    assert read("profile.json")[0]["name"] == "Lucas Martel"
    assert read("fit_analyses.json")[0]["data"]["summary"] == "fit-alpha"
    assert (
        read("cv_reviews.json")[0]["data"]["summary"]["strengths"][0]["text"]
        == "cv-alpha"
    )
    assert read("notes.json")[0]["title"] == "note-alpha"
    assert read("memory.json")[0]["facts"][0]["text"] == "memory-alpha"
    rated = read("flow_runs.json")[0]
    assert (rated["rating"], rated["feedback"]) == (-1, "feedback-alpha")
    assert len(read("letter_versions.json")) == 2  # generated + the edit
    assert read("letters.json")[0]["content"]["opening"] == "edited-alpha"
    assert read("applications.json")[0]["notes"] == "notes-alpha"
    assert len(read("application_events.json")) == 1
    messages = read("coach_messages.json")
    assert [(m["role"], m["content"]) for m in messages] == [
        ("user", "coach-question-alpha"), ("assistant", "coach-answer-alpha"),
    ]  # fmt: skip
    assert read("ai_usage.json")[0]["output_tokens"] == 7

    files = {n: archive.read(n) for n in names if n.startswith("files/")}
    assert sorted(files.values()) == [b"%PDF-1.4 cv-alpha", b"jd text alpha"]
    assert any(n.startswith("files/cv/") and n.endswith(".pdf") for n in files)
    manifest = read("manifest.json")
    assert manifest["counts"]["coach_messages"] == 2 and manifest["missing_files"] == []


async def test_one_orgs_export_never_contains_another_orgs_data(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, fake_storage: LocalStorage
):
    a = await seed_org(db_session, "alpha", llm=fake_llm, storage=fake_storage)
    b = await seed_org(db_session, "bravo", llm=fake_llm, storage=fake_storage)

    text_a = _all_text(await _export_zip(db_session, fake_storage, a))
    text_b = _all_text(await _export_zip(db_session, fake_storage, b))

    for marker in ("alpha", "bravo"):
        assert (marker in text_a) == (marker == "alpha")
        assert (marker in text_b) == (marker == "bravo")
    assert str(b.org_id) not in text_a and str(a.org_id) not in text_b


async def test_a_new_export_replaces_the_previous_one_and_missing_files_are_recorded(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, fake_storage: LocalStorage
):
    a = await seed_org(db_session, "alpha", llm=fake_llm, storage=fake_storage)
    await fake_storage.delete(a.document_keys[0])  # an object lost from storage

    await _export_zip(db_session, fake_storage, a)
    second = await _export_zip(db_session, fake_storage, a)

    from sqlalchemy import select

    exports = (
        (
            await db_session.execute(
                select(Document).where(
                    Document.kind == "export", Document.org_id == a.org_id
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(exports) == 1  # replaced, not accumulated
    manifest = json.loads(second.read("manifest.json"))
    assert len(manifest["missing_files"]) == 1  # recorded, the export did not fail
    assert not any(
        n.startswith("files/export") for n in second.namelist()
    )  # no zip inside the zip


async def test_export_over_http_and_the_worker_is_org_scoped(
    real_client: httpx.AsyncClient,
    db_engine: AsyncEngine,
    task_app,
    users,
    fake_llm: FakeLLMGateway,
    fake_storage: LocalStorage,
    monkeypatch,
):
    from tests.integration.test_matching_router import _add_profile

    ada, bob = users["ada"], users["bob"]
    monkeypatch.setattr("recruitai.worker.storage", fake_storage)
    await _add_profile(real_client, fake_llm, ada)
    await _add_profile(real_client, fake_llm, bob)

    first = await real_client.post("/api/v1/me/export", headers=ada)
    again = await real_client.post("/api/v1/me/export", headers=ada)
    other = await real_client.post("/api/v1/me/export", headers=bob)
    assert first.status_code == 202 and first.json()["status_url"].endswith(
        first.json()["task_id"]
    )
    assert (
        again.json()["task_id"] == first.json()["task_id"]
    )  # still queued: no pile-up
    assert other.json()["task_id"] != first.json()["task_id"]
    assert (
        await real_client.get(first.json()["status_url"], headers=bob)
    ).status_code == 404

    await task_app.run_worker_async(wait=False, install_signal_handlers=False)

    results = {}
    for who, headers, resp in (("ada", ada, first), ("bob", bob, other)):
        done = (
            await real_client.get(resp.json()["status_url"], headers=headers)
        ).json()
        assert done["status"] == "done" and done["download_url"]
        assert done["filename"].endswith(".zip")
        zipped = zipfile.ZipFile(
            io.BytesIO(
                (await real_client.get(done["download_url"], headers=headers)).content
            )
        )
        results[who] = _all_text(zipped)
    assert "ada-" in results["ada"] and "bob-" not in results["ada"]
    assert "bob-" in results["bob"] and "ada-" not in results["bob"]


# Tables with an org_id that the export leaves out on purpose, each with its reason.
_NOT_EXPORTED = {
    "ai_calls": "metadata only (no text), the export has the per-day ai_usage summary",
    "task_runs": "queue bookkeeping, no personal content",
    "memberships": "in account.json",
    "flow_effects": "daily-cap ledger of already-run effects, no content",
}
# ADR 0055 has not reached these yet: personal data without a database-level org guard (owner decision).
_NO_RLS = {
    "agent_versions",
    "agents",
    "ai_calls",
    "application_documents",
    "application_events",
    "applications",
    "candidate_profiles",
    "coach_actions",
    "answer_ratings",
    "connections",
    "consents",
    "conversations",
    "cv_reviews",
    "documents",
    "email_recipients",
    "fit_analyses",
    "flow_effects",
    "flow_run_handoffs",
    "flow_run_steps",
    "flow_runs",
    "flow_schedules",
    "flow_versions",
    "flows",
    "job_postings",
    "letter_versions",
    "letters",
    "memberships",
    "messages",
    "notes",
    "radar_results",
    "radar_runs",
    "radar_searches",
    "task_runs",
    "user_memory",
}
# Table -> export file, when the file is not named after the table.
_RENAMED = {
    "candidate_profiles": "profile", "user_memory": "memory", "conversations": "coach_conversations",
    "messages": "coach_messages", "job_postings": "jobs",
}  # fmt: skip


async def test_every_table_with_an_org_id_is_exported_or_exempt(
    db_session: AsyncSession, fake_llm: FakeLLMGateway, fake_storage: LocalStorage
):
    a = await seed_org(db_session, "alpha", llm=fake_llm, storage=fake_storage)
    exported = {
        n[: -len(".json")]
        for n in (await _export_zip(db_session, fake_storage, a)).namelist()
    }
    tables = {t.name for t in Base.metadata.tables.values() if "org_id" in t.c}
    left_out = {
        t
        for t in tables
        if t not in _NOT_EXPORTED and _RENAMED.get(t, t) not in exported
    }
    assert not left_out, f"personal data not in the export: {sorted(left_out)}"


async def test_every_table_with_an_org_id_has_row_level_security(
    db_session: AsyncSession,
):
    from sqlalchemy import text

    protected = set(
        (await db_session.execute(text(
            "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'public' AND c.relrowsecurity AND c.relforcerowsecurity"
        ))).scalars()
    )  # fmt: skip
    tables = {t.name for t in Base.metadata.tables.values() if "org_id" in t.c}
    assert not tables - protected - _NO_RLS, (
        f"no RLS: {sorted(tables - protected - _NO_RLS)}"
    )
