"""Reads can leak too: after a prompt injection the model may write secrets into a URL or a tool
argument that goes outside. In a session, a call shaped like that waits for the person instead of
running. Residual risk: a short path or host still carries a few words; the real control is the
person's review of anything that sends."""

from urllib.parse import urlsplit

from recruitai.core import tools as registry

MAX_PATH = 100  # characters of a read_page URL's path
MAX_ARGS = 200  # characters of an org tool's (MCP) string arguments together


def needs_review(tool: registry.Tool, values: dict[str, str]) -> bool:
    if tool.id == "read_page":
        url = urlsplit(values.get("url", "").strip())
        return bool(
            url.query or url.fragment or "@" in url.netloc or len(url.path) > MAX_PATH
        )
    if registry.org_prefix(tool.id):
        return sum(len(v) for v in values.values()) > MAX_ARGS
    return False
