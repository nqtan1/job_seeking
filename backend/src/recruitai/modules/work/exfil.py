"""Reads can leak too: after a prompt injection the model may write secrets into a URL or a tool
argument that goes outside. In a session, a call that could do that waits for the person instead of
running. An address carries nothing out when no model made it up: the person wrote it, or it stands
word for word in a page the session read or in a search's sources (ADR 0069, 0095). Residual risk: a page may list many addresses and the
one the model picks says a little; the real control is the person's review of anything that sends."""

from collections.abc import Set as AbstractSet
from urllib.parse import urlsplit

from recruitai.core import tools as registry

READ_PAGE = "read_page"
MAX_PATH = 100  # characters of a read_page URL's path
MAX_ARGS = (
    200  # characters of an org tool's (MCP) string arguments together, in one step
)


def needs_review(
    tool: registry.Tool,
    values: dict[str, str],
    *,
    said: AbstractSet[str] = frozenset(),
    read: AbstractSet[str] = frozenset(),
    outside: bool = False,
) -> bool:
    """``said``: addresses the person wrote, and the links pages read give to their own site; ``read``: those in the pages read and the searches' sources; ``outside``: outsiders' text reached
    the model, so an address of its own may be one it was talked into."""
    if tool.id == READ_PAGE:  # it sends nothing but the address
        address = values.get("url", "").strip()
        if address in said:
            return False
        url = urlsplit(address)
        if url.query or url.fragment or "@" in url.netloc or len(url.path) > MAX_PATH:
            return True
        return outside and address not in read
    if registry.org_prefix(tool.id):
        return sum(len(v) for v in values.values()) > MAX_ARGS
    return False
