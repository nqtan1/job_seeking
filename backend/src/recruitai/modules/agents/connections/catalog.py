"""Outside services a person connects with one click (ADR 0087): their addresses are fixed here,
so nothing a server answers can send us elsewhere. Every rule of ``mcp.py`` still applies.

Before adding one: list its tools with our own client; without ``readOnlyHint: true`` on at least one
of them it is of no use here. ``PYTHONPATH=src`` is all ``mcp.list_tools`` needs."""

from dataclasses import dataclass
from urllib.parse import urlsplit


@dataclass(frozen=True)
class SignIn:
    """The service's own OAuth 2.1 addresses, as it publishes them."""

    issuer: str
    authorize: str
    token: str
    register: str
    scope: str = ""


@dataclass(frozen=True)
class Service:
    id: str  # its description on the Tools page is the web text ``tools.svc.<id>``
    name: str
    url: str
    sign_in: SignIn | None = None


def _own(origin: str, scope: str = "") -> SignIn:
    paths = (f"{origin}/authorize", f"{origin}/token", f"{origin}/register")
    return SignIn(origin, *paths, scope)


# checked 2026-12-25 with our own client; the two that need an account could not be listed without one
SERVICES = (
    Service("notion", "Notion", "https://mcp.notion.com/mcp", _own("https://mcp.notion.com")),
    Service("linear", "Linear", "https://mcp.linear.app/mcp", _own("https://mcp.linear.app", "read")),
    Service("datagouv", "data.gouv.fr", "https://mcp.data.gouv.fr/mcp"),
    Service("kiwi", "Kiwi.com", "https://mcp.kiwi.com"),
    Service("exa", "Exa", "https://mcp.exa.ai/mcp"),
    Service("huggingface", "Hugging Face", "https://huggingface.co/mcp"),
    Service("mslearn", "Microsoft Learn", "https://learn.microsoft.com/api/mcp"),
    Service("context7", "Context7", "https://mcp.context7.com/mcp"),
    Service("aws", "AWS Documentation", "https://knowledge-mcp.global.api.aws"),
    Service("cloudflare", "Cloudflare Docs", "https://docs.mcp.cloudflare.com/mcp"),
)  # fmt: skip
HOSTS = frozenset(urlsplit(s.url).hostname or "" for s in SERVICES)


def by_id(service_id: str) -> Service | None:
    return next((s for s in SERVICES if s.id == service_id), None)


def by_url(url: str) -> Service | None:
    return next((s for s in SERVICES if s.url == url), None)
