"""People's secrets, sealed (ADR 0056). Write-only for the API: only a tool handler opens one,
through its ``Call`` (``open_(call.db, call.org_id, name)``). Never log, return or put one in a prompt.

AES-256-GCM with the org and name as associated data, so a ciphertext copied to another row will
not open. ``local``: a key file (dev, tests; refused outside ENV=local, a container disk is not a
key store). ``env``: the same sealing with the key from ``SECRETS_KEY`` (any host, ADR 0097).
``kms``: Cloud KMS encrypt/decrypt over REST with the platform's own credentials."""

import asyncio
import base64
import os
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    LargeBinary,
    SmallInteger,
    String,
    func,
    select,
)
from sqlalchemy import delete as sql_delete
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from recruitai.config import get_settings
from recruitai.core.db import Base, bind_org
from recruitai.core.errors import AppError, UpstreamUnavailable
from recruitai.core.ids import new_id

KEY_VERSION = 1
_TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token"
_KMS_URL = "https://cloudkms.googleapis.com/v1/{key}:{op}"


class SecretNotSet(AppError):
    status_code = 422
    code = "secret_not_set"
    default_detail = "A secret this tool needs is not set."


class SecretsUnavailable(UpstreamUnavailable):
    code = "secrets_unavailable"
    default_detail = "Secrets cannot be read right now."


class Secret(Base):
    """``ciphertext`` is nonce + sealed bytes (local, env) or the KMS answer. Row-level security (0056)."""

    __tablename__ = "secrets"
    __table_args__ = (
        Index("ix_secrets_org_id", "org_id"),
        Index("uq_secrets_org_id_name", "org_id", "name", unique=True),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    org_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    key_version: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


def _aad(org_id: uuid.UUID, name: str) -> bytes:
    return f"{org_id}:{name}".encode()


def _local_key() -> bytes:
    settings = get_settings()
    if settings.env != "local":
        raise SecretsUnavailable()  # ponytail: no key file outside local; kms is the backend there
    path = Path(settings.secrets_key_file)
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass  # another process made it a moment ago
        else:
            with os.fdopen(fd, "wb") as f:
                f.write(AESGCM.generate_key(256))
    key = path.read_bytes()
    if len(key) != 32 or path.stat().st_mode & 0o077:
        raise SecretsUnavailable()  # a half-written, short or group/world-readable key file
    return key


def _key() -> bytes:
    """The AES key of the ``local`` and ``env`` backends."""
    settings = get_settings()
    if settings.secrets_backend == "env":  # Settings checked it is 32 bytes
        return base64.b64decode(settings.secrets_key or "", validate=True)
    return _local_key()


def _kms(op: str, body: dict[str, str]) -> dict[str, Any]:
    """One KMS call (blocking: run in a thread)."""
    # ponytail: the Cloud Run service account via the metadata server; no local ADC path
    token = httpx.get(_TOKEN_URL, headers={"Metadata-Flavor": "Google"}, timeout=5)
    token.raise_for_status()
    url = _KMS_URL.format(key=get_settings().secrets_kms_key, op=op)
    answer = httpx.post(
        url,
        json=body,
        headers={"Authorization": f"Bearer {token.json()['access_token']}"},
        timeout=10,
    )
    answer.raise_for_status()
    return dict(answer.json())


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


async def _encrypt(org_id: uuid.UUID, name: str, value: str) -> bytes:
    aad = _aad(org_id, name)
    if get_settings().secrets_backend == "kms":
        out = await asyncio.to_thread(
            _kms,
            "encrypt",
            {
                "plaintext": _b64(value.encode()),
                "additionalAuthenticatedData": _b64(aad),
            },
        )
        return base64.b64decode(out["ciphertext"])
    nonce = os.urandom(12)
    return nonce + AESGCM(_key()).encrypt(nonce, value.encode(), aad)


async def _decrypt(org_id: uuid.UUID, name: str, blob: bytes) -> str:
    aad = _aad(org_id, name)
    if get_settings().secrets_backend == "kms":
        out = await asyncio.to_thread(
            _kms,
            "decrypt",
            {"ciphertext": _b64(blob), "additionalAuthenticatedData": _b64(aad)},
        )
        return base64.b64decode(out["plaintext"]).decode()
    return AESGCM(_key()).decrypt(blob[:12], blob[12:], aad).decode()


async def seal(db: AsyncSession, org_id: uuid.UUID, name: str, value: str) -> None:
    """Store (or replace) a secret. The caller commits."""
    try:
        blob = await _encrypt(org_id, name, value)
    except SecretsUnavailable:
        raise
    except (
        OSError,
        ValueError,
        KeyError,
        httpx.HTTPError,
    ) as exc:  # never leak the cause
        raise SecretsUnavailable() from exc
    await bind_org(db, org_id)  # row-level security
    stmt = insert(Secret).values(
        org_id=org_id, name=name, ciphertext=blob, key_version=KEY_VERSION
    )
    await db.execute(
        stmt.on_conflict_do_update(
            index_elements=["org_id", "name"],
            set_={
                "ciphertext": blob,
                "key_version": KEY_VERSION,
                "rotated_at": func.now(),
            },
        )
    )


async def open_(db: AsyncSession, org_id: uuid.UUID, name: str) -> str:
    """The secret's value, for a tool handler only. ``SecretNotSet`` when there is none."""
    await bind_org(db, org_id)
    blob = (
        await db.execute(
            select(Secret.ciphertext).where(
                Secret.org_id == org_id, Secret.name == name
            )
        )
    ).scalar_one_or_none()
    if blob is None:
        raise SecretNotSet()
    try:
        return await _decrypt(org_id, name, blob)
    except (
        OSError,
        ValueError,
        KeyError,
        InvalidTag,
        httpx.HTTPError,
    ) as exc:  # never leak the cause
        raise SecretsUnavailable() from exc


async def forget(db: AsyncSession, org_id: uuid.UUID, name: str) -> None:
    await bind_org(db, org_id)
    await db.execute(
        sql_delete(Secret).where(Secret.org_id == org_id, Secret.name == name)
    )


async def names(db: AsyncSession, org_id: uuid.UUID, prefix: str = "") -> list[str]:
    """Names only (the settings page and the privacy export): never a value."""
    await bind_org(db, org_id)
    rows = await db.execute(
        select(Secret.name)
        .where(Secret.org_id == org_id, Secret.name.startswith(prefix, autoescape=True))
        .order_by(Secret.name)
    )
    return list(rows.scalars())


# ---- keys the person types in the app, instead of the server's settings -------------------------


def own_name(setting: str) -> str:
    return f"setting.{setting}"


async def own(
    db: AsyncSession, org_id: uuid.UUID, setting: str, server: str | None
) -> str:
    """A server setting (a key a tool needs): the person's own sealed value when they saved one in
    the app, else the server's (``""`` when neither)."""
    try:
        return await open_(db, org_id, own_name(setting))
    except SecretNotSet:
        return server or ""


async def have_all(
    db: AsyncSession, org_id: uuid.UUID, settings: tuple[str, ...], server: Any
) -> bool:
    """Is every setting there, from the person or from the server (``server`` = the Settings)?"""
    mine = set(await names(db, org_id, "setting."))
    return all(own_name(s) in mine or getattr(server, s, None) for s in settings)
