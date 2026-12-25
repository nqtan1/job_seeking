"""The shopping pack (ADR 0085): read tools that find offers and vouchers. The app never buys. Prices
are converted, filtered and sorted here, never by a model; a commission is never read."""

import asyncio
import json
import logging
import re
from decimal import Decimal
from statistics import median
from typing import Any

import httpx

from recruitai.config import get_settings
from recruitai.core import secrets as sealed
from recruitai.core.errors import RateLimited
from recruitai.core.throttle import hit_shared
from recruitai.core.tools import Call, Tool, ToolFailed, register
from recruitai.modules.coach.guard import query_problem
from recruitai.modules.shopping import sources
from recruitai.modules.shopping.sources import Offer, Search

logger = logging.getLogger(__name__)

DAY_S = 86_400.0
CALLS_PER_DAY = 30  # per person, both tools together
MAX_OFFERS = 15
MAX_DEALS = 20
DEADLINE_S = 25.0  # all sources together
# a search for a phone also finds its cases: far under the middle price = something else
ODD_SHARE = Decimal("0.25")
ODD_FROM = 5  # too few offers say nothing about a middle price

_COUNTRIES = {
    "FR": ("fr", "france", "pháp", "phap"),
    "VN": ("vn", "vietnam", "viet nam", "việt nam", "viêt nam"),
}
_CURRENCY = {"FR": "EUR", "VN": "VND"}
_LANGUAGE = {"FR": "fr", "VN": "vi"}
# how people say it -> Accesstrade's own name
_MERCHANTS = {"tiki": "tikivn", "sendo": "sendovn"}


class ShoppingInput(ToolFailed):
    status_code = 422
    code = "shopping_input"
    default_detail = (
        "Check the product (at most 200 characters, no personal data), the country (FR or VN) "
        "and the prices (numbers)."
    )


class ShopsUnavailable(ToolFailed):
    code = "shops_unavailable"
    default_detail = "No shop search answered. Try again later."


def country_of(text: str) -> str:
    said = text.strip().casefold()
    for code, names in _COUNTRIES.items():
        if said in names:
            return code
    raise ShoppingInput()


def price_of(text: str) -> Decimal | None:
    """A price as people type it: ``1.000.000``, ``1 500 €``, ``79,90``. Empty = no limit."""
    said = re.sub(r"[\s€$₫đ]|eur|vnd|vnđ", "", text.strip().casefold())
    if not said:
        return None
    if re.fullmatch(r"\d{1,3}([.,]\d{3})+", said):
        said = re.sub(r"[.,]", "", said)
    said = said.replace(",", ".")
    if not re.fullmatch(r"\d{1,12}(\.\d{1,2})?", said):
        raise ShoppingInput()
    return Decimal(said)


def money(amount: Decimal, currency: str) -> str:
    return f"{amount:,.0f} {currency}" if currency == "VND" else f"{amount:,.2f} {currency}"  # fmt: skip


async def _allowed(name: str, key: str, limit: int) -> bool:
    return await hit_shared(name, key, limit=limit, per_s=DAY_S) is None


async def _one_call(c: Call, *said: str) -> None:
    """Checks the text sent outside, then counts the call."""
    if any(t.strip() and query_problem(t, None) for t in said):
        raise ShoppingInput()
    if not await _allowed("shopping", str(c.user_id or c.org_id), CALLS_PER_DAY):
        raise RateLimited(code="daily_limit")


async def _keys(c: Call) -> tuple[dict[str, str], bool]:
    """The keys to use (the person's own first), and whether the SerpApi one is the server's."""
    s = get_settings()
    own = await sealed.own(c.db, c.org_id, "serpapi_api_key", None)
    keys = {
        "serpapi_api_key": own or s.serpapi_api_key or "",
        "accesstrade_access_key": await sealed.own(
            c.db, c.org_id, "accesstrade_access_key", s.accesstrade_access_key
        ),
    }
    return keys, not own


async def _ask(
    source: sources.Source, http: httpx.AsyncClient, s: Search
) -> list[Offer] | None:
    """None: it did not answer. One source down never costs the others."""
    try:
        async with asyncio.timeout(DEADLINE_S):
            return await source.find(http, s)
    except (httpx.HTTPError, TimeoutError, AttributeError, KeyError, TypeError, ValueError) as exc:  # fmt: skip
        logger.warning("shop search failed", extra={"error_type": type(exc).__name__})
        return None


async def _in_currency(
    http: httpx.AsyncClient, offers: list[Offer], currency: str
) -> list[tuple[Decimal, Offer]]:
    """Each offer with its price in ``currency``; one whose currency has no rate is left out."""
    known: dict[str, Decimal] = {}
    if any(o.currency != currency for o in offers):
        try:
            known = await sources.rates(http)
        except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
            logger.warning("no exchange rates", extra={"error_type": type(exc).__name__})  # fmt: skip
    out = []
    for o in offers:
        if o.currency == currency:
            out.append((o.price, o))
        elif o.currency in known and currency in known:
            out.append((o.price / known[o.currency] * known[currency], o))
    return out


def _line(n: int, price: Decimal, o: Offer, currency: str) -> str:
    was = "" if o.currency == currency else f" ({money(o.price, o.currency)})"
    shipping = {"": "shipping not included", "0": "free shipping"}.get(
        o.shipping, f"shipping: {o.shipping}"
    )
    return f"{n}. {o.title} · {o.shop} · {money(price, currency)}{was} · {shipping} · {o.url}"


async def _product_search(c: Call) -> dict[str, str]:
    query, country = c.get("query").strip(), country_of(c.get("country"))
    low, high = price_of(c.get("min_price")), price_of(c.get("max_price"))
    if not query:
        raise ShoppingInput()
    await _one_call(c, query)
    settings, currency = get_settings(), _CURRENCY[country]
    keys, server_key = await _keys(c)
    await c.db.commit()  # nothing held open while the shops answer
    notes, asked = [], []
    for source in sources.SOURCES:
        if country not in source.countries:
            continue
        if source.key and not keys[source.key]:
            notes.append(f"{source.name}: not set up.")
        elif (
            source.key == "serpapi_api_key"
            and server_key
            and not await _allowed(
                "shopping_serpapi", "server", settings.shopping_serpapi_daily
            )
        ):
            notes.append(f"{source.name}: today's shared limit is reached.")
        else:
            asked.append(source)
    search = Search(
        query, country, _LANGUAGE[country], keys, settings.shopify_agent_profile
    )
    async with sources.http_client() as http:
        answers = await asyncio.gather(*(_ask(s, http, search) for s in asked))
        notes += [f"{s.name}: no answer." for s, a in zip(asked, answers, strict=True) if a is None]  # fmt: skip
        if all(a is None for a in answers):
            raise ShopsUnavailable()
        found = list(dict.fromkeys(o for a in answers for o in a or []))
        priced = await _in_currency(http, found, currency)
    if dropped := len(found) - len(priced):
        notes.append(f"{dropped} offers left out: no exchange rate.")
    # ponytail: one share of the middle price for every product; per-category rules if it misjudges
    if low is None and len(priced) >= ODD_FROM:
        floor = median(p for p, _ in priced) * ODD_SHARE
        usual = [x for x in priced if x[0] >= floor]
        if odd := len(priced) - len(usual):
            notes.append(f"{odd} much cheaper offers left out, probably accessories: set min_price to see them.")  # fmt: skip
        priced = usual
    kept = sorted(
        (x for x in priced if (low is None or x[0] >= low) and (high is None or x[0] <= high)),
        key=lambda x: x[0],
    )[:MAX_OFFERS]  # fmt: skip
    items = [
        {"title": o.title, "shop": o.shop, "price": f"{p:.2f}", "currency": currency, "url": o.url}
        for p, o in kept
    ]  # fmt: skip
    return {
        "text": "\n".join(_line(i, p, o, currency) for i, (p, o) in enumerate(kept, 1)),
        "items": json.dumps(items, ensure_ascii=False),
        "count": str(len(kept)),
        "cheapest": f"{kept[0][0]:.2f}" if kept else "",
        "notes": "\n".join(notes),
    }


async def _deals_search(c: Call) -> dict[str, str]:
    said, keyword = c.get("merchant").strip().casefold(), c.get("keyword").strip()
    merchant = _MERCHANTS.get(said, said)
    if not re.fullmatch(r"[a-z0-9_.-]{2,40}", merchant):
        raise ShoppingInput()
    await _one_call(c, keyword)
    keys, _ = await _keys(c)
    key = keys["accesstrade_access_key"]
    await c.db.commit()
    if not key:
        raise ShopsUnavailable()
    try:
        async with asyncio.timeout(DEADLINE_S), sources.http_client() as http:
            deals = await sources.vouchers(http, key, merchant)
    except (httpx.HTTPError, TimeoutError, AttributeError, KeyError, TypeError, ValueError) as exc:  # fmt: skip
        logger.warning("voucher search failed", extra={"error_type": type(exc).__name__})  # fmt: skip
        raise ShopsUnavailable() from None
    word = keyword.casefold()
    kept = [d for d in deals if word in f"{d.name} {d.about}".casefold()][:MAX_DEALS]
    lines = []
    for i, d in enumerate(kept, 1):
        parts = [
            d.name,
            f"code {d.codes}" if d.codes else "no code",
            f"until {d.ends}" if d.ends else "",
            d.about,
            d.url,
        ]
        lines.append(f"{i}. " + " · ".join(p for p in parts if p))
    return {"text": "\n".join(lines), "count": str(len(kept))}


_COMMON: dict[str, Any] = {
    "chat": True,
    "mcp": True,
    "untrusted": True,
    "flag": "shopping_enabled",
}

register(
    Tool(
        "product_search",
        "shopping",
        (
            ("query", True),
            ("country", True),
            ("max_price", False),
            ("min_price", False),
        ),
        ("text", "items", "count", "cheapest", "notes"),
        description=(
            "Find a product in online shops of France or Vietnam and get up to 15 offers, cheapest "
            "first, with shop, price in the country's currency, shipping when known, and link. Use "
            "it for any question about where to buy or what something costs. It finds offers, not "
            "opinions: use web_search for reviews. Quote prices and links exactly as given, and "
            "say what notes reports as missing. It never buys."
        ),
        hints={
            "query": "Brand, model and size as a shop would write them, e.g. 'Sony WH-1000XM5'. "
            "No personal data.",
            "country": "FR or VN: where the person buys.",
            "max_price": "Highest price in EUR (FR) or VND (VN), digits only.",
            "min_price": "Lowest price, to leave out accessories.",
        },
        **_COMMON,
    ),
    _product_search,
)
register(
    Tool(
        "deals_search",
        "shopping",
        (("merchant", True), ("keyword", False)),
        ("text", "count"),
        needs=("accesstrade_access_key",),
        description=(
            "List the vouchers and promotions running now at one Vietnamese shop, with code, end "
            "date and link. Vietnam only. The shop decides who can use a code: never promise it works."
        ),
        hints={
            "merchant": "One shop: shopee, tiki, lazada, sendo...",
            "keyword": "A word the promotion must contain, e.g. 'freeship'.",
        },
        **_COMMON,
    ),
    _deals_search,
)
