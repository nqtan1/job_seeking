"""core/storage.py: LocalStorage + the object_key/signature helpers (GCS: test_gcs_storage.py)."""

from pathlib import Path
from uuid import uuid4

import pytest

from recruitai.core.storage import CHUNK_BYTES, LocalStorage, ObjectNotFound, object_key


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
