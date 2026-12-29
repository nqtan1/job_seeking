"""GCSStorage: a mocked google-cloud-storage client — never a real GCS call."""

from unittest.mock import MagicMock

import pytest
from google.api_core.exceptions import NotFound as GcsNotFound

from recruitai.core.storage import GCSStorage, ObjectNotFound


def _bucket_with_blob() -> tuple[MagicMock, MagicMock]:
    blob = MagicMock()
    bucket = MagicMock()
    bucket.blob.return_value = blob
    return bucket, blob


async def test_put_uploads_bytes_with_content_type():
    bucket, blob = _bucket_with_blob()
    storage = GCSStorage(bucket)

    await storage.put("orgs/x/cv/y", b"data", content_type="application/pdf")

    bucket.blob.assert_called_once_with("orgs/x/cv/y")
    blob.upload_from_string.assert_called_once_with(
        b"data", content_type="application/pdf"
    )


async def test_get_returns_bytes():
    bucket, blob = _bucket_with_blob()
    blob.download_as_bytes.return_value = b"data"
    storage = GCSStorage(bucket)

    assert await storage.get("orgs/x/cv/y") == b"data"


async def test_get_missing_object_raises_object_not_found():
    bucket, blob = _bucket_with_blob()
    blob.download_as_bytes.side_effect = GcsNotFound("gone")
    storage = GCSStorage(bucket)

    with pytest.raises(ObjectNotFound):
        await storage.get("orgs/x/cv/y")


async def test_an_object_is_streamed_and_a_missing_one_is_said_first():
    bucket, blob = _bucket_with_blob()
    blob.open.return_value.read.side_effect = [b"ab", b"c", b""]
    storage = GCSStorage(bucket)

    pieces = [p async for p in await storage.stream("orgs/x/cv/y")]

    assert pieces == [b"ab", b"c"]
    blob.open.return_value.close.assert_called_once()

    blob.open.return_value.read.side_effect = GcsNotFound("gone")
    with pytest.raises(ObjectNotFound):
        await storage.stream("orgs/x/cv/y")


async def test_delete_prefix_deletes_every_matching_blob():
    bucket, _ = _bucket_with_blob()
    blob_a, blob_b = MagicMock(), MagicMock()
    bucket.list_blobs.return_value = [blob_a, blob_b]
    storage = GCSStorage(bucket)

    await storage.delete_prefix("orgs/x/")

    bucket.list_blobs.assert_called_once_with(prefix="orgs/x/")
    blob_a.delete.assert_called_once()
    blob_b.delete.assert_called_once()


async def test_deleting_a_missing_object_succeeds_like_the_local_backend():
    bucket, blob = _bucket_with_blob()
    blob.delete.side_effect = GcsNotFound("gone")
    bucket.list_blobs.return_value = [blob, blob]
    storage = GCSStorage(bucket)

    await storage.delete("orgs/x/export/y")
    await storage.delete_prefix("orgs/x/")

    assert blob.delete.call_count == 3
