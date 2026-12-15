"""POST/GET /api/v1/documents, through real HTTP."""

from uuid import uuid4

import httpx

PDF_BYTES = b"%PDF-1.4\n%fake-pdf-for-tests"


async def test_upload_pdf_and_read_it_back(client: httpx.AsyncClient, emulator_token):
    token = emulator_token("uid-doc-1", "doc1@example.test")
    headers = {"Authorization": f"Bearer {token}"}

    upload_resp = await client.post(
        "/api/v1/documents",
        headers=headers,
        data={"kind": "cv"},
        files={"file": ("cv.pdf", PDF_BYTES, "application/pdf")},
    )
    assert upload_resp.status_code == 200
    document_id = upload_resp.json()["document_id"]

    read_resp = await client.get(f"/api/v1/documents/{document_id}", headers=headers)
    assert read_resp.status_code == 200
    body = read_resp.json()
    assert body["kind"] == "cv"
    assert body["mime"] == "application/pdf"
    assert body["size"] == len(PDF_BYTES)

    download = await client.get(body["download_url"])
    assert download.status_code == 200
    assert download.content == PDF_BYTES


async def test_oversized_upload_is_422(client: httpx.AsyncClient, emulator_token):
    token = emulator_token("uid-doc-2", "doc2@example.test")
    oversized = PDF_BYTES + b"0" * (10 * 1024 * 1024)

    resp = await client.post(
        "/api/v1/documents",
        headers={"Authorization": f"Bearer {token}"},
        data={"kind": "cv"},
        files={"file": ("cv.pdf", oversized, "application/pdf")},
    )

    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_failed"
    # a huge Word file is refused on size before any zip is opened
    huge_zip = await client.post(
        "/api/v1/documents",
        headers={"Authorization": f"Bearer {token}"},
        data={"kind": "cv"},
        files={"file": ("cv.docx", b"PK\x03\x04" + oversized, "application/zip")},
    )
    assert huge_zip.json()["detail"] == "File exceeds the size limit."


async def test_an_org_uploads_a_bounded_number_of_files_a_day(
    client: httpx.AsyncClient, emulator_token, monkeypatch
):
    from recruitai.config import get_settings

    monkeypatch.setattr(get_settings(), "documents_max_per_day", 1)
    tag = uuid4().hex[:6]
    token = emulator_token(f"uid-doc-cap-{tag}", f"cap-{tag}@example.test")

    async def upload() -> httpx.Response:
        return await client.post(
            "/api/v1/documents",
            headers={"Authorization": f"Bearer {token}"},
            data={"kind": "attachment"},
            files={"file": ("a.pdf", PDF_BYTES, "application/pdf")},
        )

    assert (await upload()).status_code == 200
    full = await upload()
    assert (full.status_code, full.json()["code"]) == (422, "documents_limit")


async def test_a_word_cv_is_stored_as_text_and_a_fake_zip_is_rejected(
    client: httpx.AsyncClient, emulator_token
):
    from tests.unit.test_docx import make_docx

    headers = {
        "Authorization": f"Bearer {emulator_token('uid-doc-3', 'doc3@example.test')}"
    }

    ok = await client.post(
        "/api/v1/documents",
        headers=headers,
        data={"kind": "cv"},
        files={
            "file": (
                "cv.docx",
                make_docx("Jane Doe\nData analyst"),
                "application/octet-stream",
            )
        },
    )
    fake = await client.post(
        "/api/v1/documents",
        headers=headers,
        data={"kind": "cv"},
        files={
            "file": (
                "cv.docx",
                b"PK\x03\x04" + b"\x00" * 16,
                "application/octet-stream",
            )
        },
    )

    assert ok.status_code == 200, ok.text
    stored = await client.get(
        f"/api/v1/documents/{ok.json()['document_id']}", headers=headers
    )
    assert stored.json()["mime"] == "text/plain"  # the original Word file is not kept
    assert fake.status_code == 422


async def test_cross_tenant_cannot_read_by_id_or_get_a_signed_url(
    client: httpx.AsyncClient, two_tenant_tokens
):
    """The signed URL itself has no per-tenant check (same as GCS: whoever holds the link
    can use it). What must be, and is, org-scoped is the endpoint that *hands one out* —
    org B's GET never returns org A's document, so org B never obtains a usable URL."""
    token_a, token_b = two_tenant_tokens

    upload_resp = await client.post(
        "/api/v1/documents",
        headers={"Authorization": f"Bearer {token_a}"},
        data={"kind": "cv"},
        files={"file": ("cv.pdf", PDF_BYTES, "application/pdf")},
    )
    document_id = upload_resp.json()["document_id"]

    resp = await client.get(
        f"/api/v1/documents/{document_id}",
        headers={"Authorization": f"Bearer {token_b}"},
    )

    assert resp.status_code == 404
