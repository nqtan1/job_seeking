"""Sealed secrets (ADR 0056): the value comes back only through ``open_``, is never stored or
logged in the clear, and a ciphertext moved to another org or name does not open."""

import logging
from base64 import b64decode, b64encode
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core import secrets

VALUE = "sk-live-0123456789-synthetic"


async def _org(db: AsyncSession) -> UUID:
    org = uuid4()
    await db.execute(
        text("INSERT INTO organizations (id, name, kind) VALUES (:i, 'o', 'company')"),
        {"i": org},
    )
    return org


@pytest.fixture(params=["local", "env", "kms"])
def backend(request, monkeypatch):
    settings = get_settings().model_copy(
        update={
            "secrets_backend": request.param,
            "secrets_kms_key": "projects/p/k",
            "secrets_key": b64encode(b"k" * 32).decode(),
        }
    )
    monkeypatch.setattr(secrets, "get_settings", lambda: settings)
    if request.param == "kms":  # a fake KMS: reversible, binds the associated data

        def fake(op: str, body: dict[str, str]) -> dict[str, str]:
            aad = body["additionalAuthenticatedData"]
            if op == "encrypt":
                return {
                    "ciphertext": b64encode(
                        f"{body['plaintext']}.{aad}".encode()
                    ).decode()
                }
            data, _, got = b64decode(body["ciphertext"]).decode().rpartition(".")
            if got != aad:  # KMS refuses a wrong associated data
                raise httpx.HTTPError("bad aad")
            return {"plaintext": data}

        monkeypatch.setattr(secrets, "_kms", fake)
    return request.param


async def test_round_trip_and_never_logged(
    db_session: AsyncSession, caplog, backend: str
):
    caplog.set_level(logging.DEBUG)
    a, b = await _org(db_session), await _org(db_session)
    await secrets.seal(db_session, a, "tool.key", VALUE)
    assert await secrets.open_(db_session, a, "tool.key") == VALUE
    assert await secrets.names(db_session, a) == ["tool.key"]

    stored = (
        await db_session.execute(text("SELECT ciphertext FROM secrets"))
    ).scalar_one()
    assert VALUE.encode() not in bytes(stored)

    await secrets.seal(db_session, a, "tool.key", "second")  # replaced, not duplicated
    assert await secrets.open_(db_session, a, "tool.key") == "second"
    assert (
        await db_session.execute(
            text("SELECT count(*) FROM secrets WHERE rotated_at IS NOT NULL")
        )
    ).scalar_one() == 1

    with pytest.raises(secrets.SecretNotSet):  # another org has none
        await secrets.open_(db_session, b, "tool.key")
    await db_session.execute(  # the same bytes under another org id do not open
        text(
            "INSERT INTO secrets (id, org_id, name, ciphertext, key_version) "
            "SELECT :i, :b, name, ciphertext, key_version FROM secrets"
        ),
        {"i": uuid4(), "b": b},
    )
    with pytest.raises(secrets.SecretsUnavailable):
        await secrets.open_(db_session, b, "tool.key")

    await secrets.forget(db_session, a, "tool.key")
    with pytest.raises(secrets.SecretNotSet):
        await secrets.open_(db_session, a, "tool.key")
    assert VALUE not in caplog.text and "second" not in caplog.text


def test_a_bad_key_file_or_kms_key_name_is_refused(tmp_path, monkeypatch):
    key = tmp_path / "secrets.key"
    settings = get_settings().model_copy(
        update={"env": "local", "secrets_key_file": str(key)}
    )
    monkeypatch.setattr(secrets, "get_settings", lambda: settings)
    assert len(secrets._local_key()) == 32  # made on first use, owner-only
    key.write_bytes(b"short")  # half-written or truncated
    with pytest.raises(secrets.SecretsUnavailable):
        secrets._local_key()
    key.write_bytes(b"k" * 32)
    key.chmod(0o644)  # readable by others
    with pytest.raises(secrets.SecretsUnavailable):
        secrets._local_key()
    bad = {
        **get_settings().model_dump(),
        "secrets_backend": "kms",
        "secrets_kms_key": "x?y",
    }
    with pytest.raises(ValueError, match="Cloud KMS key name"):
        Settings.model_validate(bad)


async def test_the_env_key_works_outside_local_and_another_key_opens_nothing(
    db_session: AsyncSession, monkeypatch, caplog
):
    keys = [b64encode(c * 32).decode() for c in (b"a", b"b")]
    base = {"env": "prod", "secrets_backend": "env"}
    used = get_settings().model_copy(update=base | {"secrets_key": keys[0]})
    monkeypatch.setattr(secrets, "get_settings", lambda: used)
    org = await _org(db_session)
    await secrets.seal(db_session, org, "tool.key", VALUE)
    assert await secrets.open_(db_session, org, "tool.key") == VALUE

    used = used.model_copy(update={"secrets_key": keys[1]})
    with pytest.raises(secrets.SecretsUnavailable):
        await secrets.open_(db_session, org, "tool.key")
    assert not any(key in caplog.text for key in keys)
