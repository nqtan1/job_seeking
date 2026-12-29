"""The bytes of a stored file, for a caller the route has already checked. The only way a file leaves
the storage: no link that works without a sign-in exists, so a copied address opens nothing."""

from fastapi import Response
from fastapi.responses import StreamingResponse

from recruitai.core.errors import NotFound
from recruitai.core.storage import ObjectNotFound, Storage

_HEADERS = {
    # never kept by a shared cache, nor on a disk another person of this computer could read
    "Cache-Control": "private, no-store",
    # opened on its own, a file someone sent never runs as a page of the app
    "Content-Disposition": "attachment",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
}


async def file_response(storage: Storage, key: str, mime: str) -> Response:
    """Sent in pieces: an export can be larger than the instance's memory."""
    try:
        chunks = await storage.stream(key)
    except ObjectNotFound:
        raise NotFound("File not found.") from None
    return StreamingResponse(chunks, media_type=mime, headers=_HEADERS)
