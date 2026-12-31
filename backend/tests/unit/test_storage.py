"""core/storage.py: LocalStorage, S3Storage (a stubbed client) and object_key (GCS:
test_gcs_storage.py)."""

from io import BytesIO
from pathlib import Path
from uuid import uuid4

import pytest
from botocore.response import StreamingBody
from botocore.stub import Stubber

from recruitai.config import get_settings
from recruitai.core.storage import (
    CHUNK_BYTES,
    LocalStorage,
    ObjectNotFound,
    S3Storage,
    get_storage,
    object_key,
)


def test_object_key_shape():
    org_id = uuid4()
    key = object_key(org_id, "cv")
    assert key.startswith(f"orgs/{org_id}/cv/")
    assert key != object_key(org_id, "cv")  # a fresh uuid each call


async def test_put_get_delete_round_trip(tmp_path: Path):
    storage = LocalStorage(tmp_path)
    key = object_key(uuid4(), "cv")

    await storage.put(key, b"hello")
    assert await storage.get(key) == b"hello"

    await storage.delete(key)
    with pytest.raises(ObjectNotFound):
        await storage.get(key)


async def test_delete_prefix_removes_everything_under_it(tmp_path: Path):
    storage = LocalStorage(tmp_path)
    org_id = uuid4()
    a, b = object_key(org_id, "cv"), object_key(org_id, "jd")
    await storage.put(a, b"a")
    await storage.put(b, b"b")

    await storage.delete_prefix(f"orgs/{org_id}")

    with pytest.raises(ObjectNotFound):
        await storage.get(a)
    with pytest.raises(ObjectNotFound):
        await storage.get(b)


async def test_key_cannot_escape_the_storage_root(tmp_path: Path):
    storage = LocalStorage(tmp_path)
    with pytest.raises(ValueError, match="escapes"):
        await storage.get("../../etc/passwd")


async def test_an_object_is_read_in_pieces_and_a_missing_one_is_said_first(
    tmp_path: Path,
):
    storage = LocalStorage(tmp_path)
    key = object_key(uuid4(), "export")
    data = b"x" * (2 * CHUNK_BYTES + 3)
    await storage.put(key, data)
    got = [piece async for piece in await storage.stream(key)]
    assert [len(p) for p in got] == [CHUNK_BYTES, CHUNK_BYTES, 3]
    with pytest.raises(ObjectNotFound):
        await storage.stream(object_key(uuid4(), "export"))


async def test_s3_keeps_the_same_promises_as_the_other_backends():
    settings = get_settings().model_copy(
        update={
            "storage_backend": "s3",
            "s3_bucket": "b",
            "s3_endpoint_url": "http://minio.invalid:9000",
            "s3_region": "auto",
            "s3_access_key_id": "test",
            "s3_secret_access_key": "test",
        }
    )
    storage = get_storage(settings)
    assert isinstance(storage, S3Storage)
    config = storage._client.meta.config
    assert config.request_checksum_calculation == "when_required"
    assert config.response_checksum_validation == "when_required"

    def body() -> dict[str, StreamingBody]:
        return {"Body": StreamingBody(BytesIO(b"data"), 4)}

    at = {"Bucket": "b", "Key": "orgs/x/cv/y"}
    with Stubber(storage._client) as s3:
        put = at | {"Body": b"data", "ContentType": "application/pdf"}
        s3.add_response("put_object", {}, put)
        s3.add_response("get_object", body(), at)
        s3.add_response("get_object", body(), at)
        s3.add_client_error("get_object", "NoSuchKey", http_status_code=404)
        s3.add_client_error("get_object", "NoSuchKey", http_status_code=404)
        s3.add_client_error("get_object", "NoSuchBucket", http_status_code=404)
        listed = {"Bucket": "b", "Prefix": "orgs/x/"}
        s3.add_response(
            "list_objects_v2",
            {
                "Contents": [{"Key": "orgs/x/a"}],
                "IsTruncated": True,
                "NextContinuationToken": "more",
            },
            listed,
        )
        s3.add_response(
            "list_objects_v2",
            {"Contents": [{"Key": "orgs/x/b"}]},
            listed | {"ContinuationToken": "more"},
        )
        for key in ("orgs/x/a", "orgs/x/b"):
            s3.add_response("delete_object", {}, {"Bucket": "b", "Key": key})

        await storage.put("orgs/x/cv/y", b"data", content_type="application/pdf")
        assert await storage.get("orgs/x/cv/y") == b"data"
        assert [p async for p in await storage.stream("orgs/x/cv/y")] == [b"data"]
        with pytest.raises(ObjectNotFound):
            await storage.get("orgs/x/cv/y")
        with pytest.raises(ObjectNotFound):
            await storage.stream("orgs/x/cv/y")
        with pytest.raises(storage._client.exceptions.NoSuchBucket):  # not "missing"
            await storage.get("orgs/x/cv/y")
        await storage.delete_prefix("orgs/x/")  # every page
        s3.assert_no_pending_responses()
