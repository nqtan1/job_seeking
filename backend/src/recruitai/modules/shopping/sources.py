"""Where offers and vouchers come from (ADR 0085): one small adapter per outside service, each turning
its answer into ``Offer``. An item that does not have the expected shape is skipped, never guessed.
These are the operator's fixed addresses; a link found in an answer is shown, never opened here."""

import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlsplit

import httpx

from recruitai.core.tools import one_line, visible

TIMEOUT_S = 15.0
PER_SOURCE = 20  # the offers a source finds closest to the query
MAX_TITLE = 160
MAX_URL = 2000
SERPAPI = "https://serpapi.com/search.json"
SHOPIFY = "https://catalog.shopify.com/api/ucp/mcp"
ACCESSTRADE = "https://api.accesstrade.vn"
RATES = "https://api.frankfurter.dev/v2/rates?base=EUR"
RATES_TTL = timedelta(hours=12)

# ISO 4217 currencies whose smallest unit is not a hundredth (Shopify gives minor units)
_DIGITS = {
    **dict.fromkeys(("VND", "JPY", "KRW", "CLP", "ISK", "XAF", "XOF", "XPF"), 0),
    **dict.fromkeys(("KWD", "BHD", "OMR", "JOD", "TND"), 3),
}
# what is left of a Google Shopping price once the number is gone; anything else is not guessed
_SYMBOLS = {
    "€": "EUR", "EUR": "EUR", "₫": "VND", "đ": "VND", "VND": "VND", "VNĐ": "VND",
    "$": "USD", "US$": "USD", "USD": "USD", "£": "GBP",
}  # fmt: skip


def http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT_S)


@dataclass(frozen=True)
class Search:
    query: str
    country: str  # FR | VN
    language: str
    keys: dict[str, str]  # setting name -> key ("" = none)
    shopify_profile: str


@dataclass(frozen=True)
class Offer:
    title: str
    shop: str
    price: Decimal
    currency: str
    url: str
    shipping: str = ""  # as the source says it; "" = not known


def clean(text: Any, limit: int = MAX_TITLE) -> str:
    return one_line(visible(str(text or "")))[:limit]


def link(value: Any) -> str:
    """An https address safe to show, else ''."""
    url = str(value or "").strip()
    try:
        parts = urlsplit(url)
    except ValueError:
        return ""
    bad = len(url) > MAX_URL or re.search(r"[\s<>\"'()\[\]\\]", url)
    return "" if bad or parts.scheme != "https" or not parts.hostname else url


def _amount(value: Any) -> Decimal:
    """A positive price, else ``ValueError``."""
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        raise ValueError("not a price") from None
    if not number.is_finite() or number <= 0:
        raise ValueError("not a price")
    return number


def _each(rows: Any, read: Callable[[Any], Offer | None]) -> list[Offer]:
    found = []
    for row in rows if isinstance(rows, list) else []:
        try:
            offer = read(row)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            continue
        if offer and offer.title and offer.url:
            found.append(offer)
    return found[:PER_SOURCE]


async def google_shopping(http: httpx.AsyncClient, s: Search) -> list[Offer]:
    r = await http.get(
        SERPAPI,
        params={
            "engine": "google_shopping", "q": s.query, "gl": s.country.lower(),
            "hl": s.language, "api_key": s.keys["serpapi_api_key"],
        },
    )  # fmt: skip
    r.raise_for_status()

    def read(row: Any) -> Offer | None:
        symbol = re.sub(r"[\d\s.,]", "", str(row["price"]))
        return Offer(
            clean(row["title"]), clean(row.get("source")), _amount(row["extracted_price"]),
            _SYMBOLS[symbol], link(row.get("product_link") or row.get("link")),
            clean(row.get("delivery"), 80),
        )  # fmt: skip

    return _each(r.json().get("shopping_results"), read)


def _minor(money: Any) -> tuple[Decimal, str]:
    currency = str(money["currency"])
    return _amount(money["amount"]).scaleb(-_DIGITS.get(currency, 2)), currency


async def shopify(http: httpx.AsyncClient, s: Search) -> list[Offer]:
    """Shopify's Global Catalog. Its MCP server is called as plain JSON-RPC: one stateless request."""
    r = await http.post(
        SHOPIFY,
        headers={"Accept": "application/json, text/event-stream"},
        json={
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "search_catalog", "arguments": {
                "meta": {"ucp-agent": {"profile": s.shopify_profile}},
                "catalog": {
                    "query": s.query,
                    "context": {"address_country": s.country},
                    "filters": {"ships_to": {"country": s.country}, "available": True},
                    "pagination": {"limit": PER_SOURCE},
                },
            }},
        },
    )  # fmt: skip
    r.raise_for_status()

    def read(row: Any) -> Offer | None:
        variant = row["variants"][0]
        price, currency = _minor(variant["price"])
        return Offer(
            clean(row["title"]), clean(variant["seller"].get("name")), price, currency,
            link(variant.get("url")), _shipping(variant),
        )  # fmt: skip

    return _each(r.json()["result"]["structuredContent"]["products"], read)


def _shipping(variant: Any) -> str:
    """The cheapest delivery option, if the merchant shares it."""
    try:
        options = [
            _minor(o["total"])
            for m in variant["fulfillment"]["methods"]
            for o in m["options"]
            if o["total"]["amount"]
        ]
        free = any(
            o["total"]["amount"] == 0
            for m in variant["fulfillment"]["methods"]
            for o in m["options"]
        )
    except (AttributeError, KeyError, TypeError, ValueError):
        return ""
    if free or not options:
        return "0" if free else ""
    price, currency = min(options)
    return f"{price:,} {currency}"


def _accesstrade(s: Search) -> dict[str, str]:
    return {"Authorization": f"Token {s.keys['accesstrade_access_key']}"}


async def tiktok_shop(http: httpx.AsyncClient, s: Search) -> list[Offer]:
    """TikTok Shop Vietnam through Accesstrade. Written from its documentation (ADR 0085): check the
    price format against a real answer. ``commission`` is there and is not read."""
    r = await http.get(
        f"{ACCESSTRADE}/v2/tiktokshop_product_feeds",
        headers=_accesstrade(s),
        params={
            "sort_field": "RECOMMENDED",
            "limit": PER_SOURCE,
            "title_keywords": s.query,
        },
    )
    r.raise_for_status()

    def read(row: Any) -> Offer | None:
        if row.get("has_inventory") is False:
            return None
        price = row["sales_price"]
        return Offer(
            clean(row["title"]), clean(row["shop"].get("name")) or "TikTok Shop",
            _amount(price["minimum_amount"]), str(price["currency"]), link(row["detail_link"]),
        )  # fmt: skip

    return _each(r.json()["data"]["products"], read)


@dataclass(frozen=True)
class Source:
    name: str
    countries: tuple[str, ...]
    key: str | None  # the setting that holds its key; None: it needs none
    find: Callable[[httpx.AsyncClient, Search], Awaitable[list[Offer]]]


SOURCES = (
    Source("Google Shopping", ("FR", "VN"), "serpapi_api_key", google_shopping),
    Source("Shopify", ("FR", "VN"), None, shopify),
    Source("TikTok Shop", ("VN",), "accesstrade_access_key", tiktok_shop),
)


@dataclass(frozen=True)
class Deal:
    name: str
    codes: str
    ends: str
    url: str
    about: str


async def vouchers(http: httpx.AsyncClient, key: str, merchant: str) -> list[Deal]:
    """The active offers of one Vietnamese merchant (Accesstrade), with the merchant's own link."""
    r = await http.get(
        f"{ACCESSTRADE}/v1/offers_informations",
        headers={"Authorization": f"Token {key}"},
        params={"merchant": merchant, "status": 1, "limit": 100},
    )
    r.raise_for_status()
    today = datetime.now(UTC).date().isoformat()
    deals = []
    for row in r.json()["data"]:
        ends = str(row.get("end_time") or "")[:10]
        url = link(row.get("link"))
        if not url or (ends and ends < today):
            continue
        codes = [
            clean(c.get("coupon_code"), 40)
            for c in row.get("coupons") or []
            if isinstance(c, dict)
        ]
        deals.append(
            Deal(
                clean(row.get("name")), ", ".join(filter(None, codes)), ends, url,
                clean(row.get("content"), 300),
            )
        )  # fmt: skip
    return deals


_rates: tuple[float, dict[str, Decimal]] | None = None


async def rates(http: httpx.AsyncClient) -> dict[str, Decimal]:
    """How much of each currency one euro is, kept 12 hours in this process."""
    global _rates
    if _rates and time.monotonic() - _rates[0] < RATES_TTL.total_seconds():
        return _rates[1]
    r = await http.get(RATES)
    r.raise_for_status()
    found = {str(x["quote"]): _amount(x["rate"]) for x in r.json()}
    _rates = (time.monotonic(), found | {"EUR": Decimal(1)})
    return _rates[1]
