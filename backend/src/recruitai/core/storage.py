"""File storage (ARCHITECTURE.md §4.8, §6): a ``Storage`` protocol, ``LocalStorage`` (dev/
test, the default; also a persistent volume, ADR 0097), ``GCSStorage`` (Google Cloud) and ``S3Storage``
(any S3-compatible service). Framework-free: services import it without FastAPI.

It makes no link. A file is read by the server and sent to a signed-in caller
(``core/file_response.py``); a signed URL would open for anyone it was copied to.

Keys are always server-generated (``orgs/{org_id}/{kind}/{uuid}``) via ``object_key()``: no
code path may build one from a filename or any other client-supplied string.
"""

import shutil
from collections.abc import AsyncIterator, Callable
from contextlib import suppress
from functools import lru_cache, partial
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol
from uuid import UUID

from anyio.to_thread import run_sync

from recruitai.config import Settings, get_settings
from recruitai.core.ids import new_id

if TYPE_CHECKING:
    from botocore.response import StreamingBody
    from mypy_boto3_s3 import S3Client

CHUNK_BYTES = 1024 * 1024


def object_key(org_id: UUID, kind: str, object_id: UUID | None = None) -> str:
    return f"orgs/{org_id}/{kind}/{object_id or new_id()}"


class ObjectNotFound(Exception):
    pass


class Storage(Protocol):
    async def put(self, key: str, data: bytes, *, content_type: str = "") -> None: ...
    async def get(self, key: str) -> bytes: ...
    async def stream(self, key: str) -> AsyncIterator[bytes]:
        """The object in pieces. A missing one raises here, before the first piece is asked."""
        ...

    async def delete(self, key: str) -> None: ...
    async def delete_prefix(self, prefix: str) -> None: ...


async def _pieces(
    first: bytes, read: Callable[[int], bytes], close: Callable[[], None]
) -> AsyncIterator[bytes]:
    try:
        piece = first
        while piece:
            yield piece
            piece = await run_sync(read, CHUNK_BYTES)
    finally:
        close()


class LocalStorage:
    """Files live under ``root``: dev and tests, or a persistent volume the api and worker share."""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if path != self.root and self.root not in path.parents:
            raise ValueError(f"key escapes the storage root: {key!r}")
        return path

    async def put(self, key: str, data: bytes, *, content_type: str = "") -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    async def get(self, key: str) -> bytes:
        try:
            return self._path(key).read_bytes()
        except FileNotFoundError:
            raise ObjectNotFound(key) from None

    async def stream(self, key: str) -> AsyncIterator[bytes]:
        try:
            file = self._path(key).open("rb")
        except FileNotFoundError:
            raise ObjectNotFound(key) from None
        return _pieces(file.read(CHUNK_BYTES), file.read, file.close)

    async def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    async def delete_prefix(self, prefix: str) -> None:
        base = self._path(prefix)
        shutil.rmtree(base, ignore_errors=True)


class GCSStorage:
    """Prod. Wraps a ``google.cloud.storage.Bucket``. The SDK is synchronous, so every call
    runs in a thread (checklist item 12) — never on the event loop."""

    def __init__(self, bucket: object) -> None:
        self._bucket = bucket

    async def put(self, key: str, data: bytes, *, content_type: str = "") -> None:
        blob = self._bucket.blob(key)  # type: ignore[attr-defined]
        await run_sync(
            partial(blob.upload_from_string, data, content_type=content_type or None)
        )

    async def get(self, key: str) -> bytes:
        from google.api_core.exceptions import NotFound as GcsNotFound

        blob = self._bucket.blob(key)  # type: ignore[attr-defined]
        try:
            result: bytes = await run_sync(blob.download_as_bytes)
        except GcsNotFound:
            raise ObjectNotFound(key) from None
        return result

    async def stream(self, key: str) -> AsyncIterator[bytes]:
        from google.api_core.exceptions import NotFound as GcsNotFound

        blob = self._bucket.blob(key)  # type: ignore[attr-defined]
        file = await run_sync(partial(blob.open, "rb", chunk_size=CHUNK_BYTES))
        try:
            first: bytes = await run_sync(file.read, CHUNK_BYTES)
        except GcsNotFound:
            raise ObjectNotFound(key) from None
        return _pieces(first, file.read, file.close)

    async def delete(self, key: str) -> None:
        await self._delete_blob(self._bucket.blob(key))  # type: ignore[attr-defined]

    async def _delete_blob(self, blob: Any) -> None:
        """Already gone is done, as with ``LocalStorage``."""
        from google.api_core.exceptions import NotFound as GcsNotFound

        with suppress(GcsNotFound):
            await run_sync(blob.delete)

    async def delete_prefix(self, prefix: str) -> None:
        blobs = await run_sync(
            partial(lambda: list(self._bucket.list_blobs(prefix=prefix)))  # type: ignore[attr-defined]
        )
        for blob in blobs:
            await self._delete_blob(blob)


class S3Storage:
    """AWS S3, Cloudflare R2, MinIO, Scaleway... The SDK is synchronous: every call runs in a
    thread, as with ``GCSStorage``."""

    def __init__(self, client: "S3Client", bucket: str) -> None:
        self._client, self._bucket = client, bucket

    async def put(self, key: str, data: bytes, *, content_type: str = "") -> None:
        await run_sync(
            partial(
                self._client.put_object,
                Bucket=self._bucket,
                Key=key,
                Body=data,
                ContentType=content_type or "application/octet-stream",
            )
        )

    async def _body(self, key: str) -> "StreamingBody":
        try:
            found = await run_sync(
                partial(self._client.get_object, Bucket=self._bucket, Key=key)
            )
        except self._client.exceptions.NoSuchKey:
            raise ObjectNotFound(key) from None
        return found["Body"]

    async def get(self, key: str) -> bytes:
        body = await self._body(key)
        try:
            return await run_sync(body.read)
        finally:
            body.close()

    async def stream(self, key: str) -> AsyncIterator[bytes]:
        body = await self._body(key)
        return _pieces(await run_sync(body.read, CHUNK_BYTES), body.read, body.close)

    async def delete(self, key: str) -> None:
        """S3 answers a missing key like a deleted one."""
        await run_sync(
            partial(self._client.delete_object, Bucket=self._bucket, Key=key)
        )

    async def delete_prefix(self, prefix: str) -> None:
        # ponytail: one call per object; the batch delete needs a checksum some services refuse
        pages = self._client.get_paginator("list_objects_v2").paginate(
            Bucket=self._bucket, Prefix=prefix
        )
        keys = await run_sync(
            lambda: [o["Key"] for page in pages for o in page.get("Contents", [])]
        )
        for key in keys:
            await self.delete(key)


def _s3_client(settings: Settings) -> "S3Client":
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key_id,
        aws_secret_access_key=settings.s3_secret_access_key,
        config=Config(
            signature_version="s3v4",
            connect_timeout=5,
            read_timeout=60,
            retries={"mode": "standard", "max_attempts": 3},
            # the SDK's newer default checksums are refused by several S3-compatible services
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


def get_storage(settings: Settings) -> Storage:
    if settings.storage_backend == "local":
        return LocalStorage(Path(settings.local_storage_root))
    if settings.storage_backend == "s3":
        if not settings.s3_bucket:
            raise ValueError("S3_BUCKET is required when STORAGE_BACKEND=s3")
        return S3Storage(_s3_client(settings), settings.s3_bucket)
    from google.cloud import storage as gcs_sdk

    if not settings.gcs_bucket:
        raise ValueError("GCS_BUCKET is required when STORAGE_BACKEND=gcs")
    client = gcs_sdk.Client()
    return GCSStorage(client.bucket(settings.gcs_bucket))


@lru_cache
def get_storage_dependency() -> Storage:
    """FastAPI dependency: one Storage instance per process (a fresh GCS client per request
    would be wasteful; LocalStorage is cheap either way)."""
    return get_storage(get_settings())
