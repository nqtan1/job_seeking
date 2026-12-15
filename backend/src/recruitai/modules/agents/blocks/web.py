"""read_page: a public https page, as text. The guard lives in ``core.http_fetch`` (one place for
every outside fetch); this keeps the names the blocks and tests already import."""

from recruitai.core.http_fetch import MAX_TEXT, Page, fetch, page_text

__all__ = ["MAX_TEXT", "Page", "fetch_public_page", "page_text"]


async def fetch_public_page(url: str) -> Page:
    return await fetch(url)
