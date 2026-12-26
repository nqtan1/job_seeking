"""The platform's Telegram bot (ADR 0036): a protocol, the HTTP client, and a recording fake for tests.
Services take a ``Telegram`` as an argument (like ``EmailSender``), never import httpx for it.

The bot token is in the URL of every request, so nothing here logs a URL, a chat id or a message, and
every failure is a fixed code."""

from dataclasses import dataclass, field
from typing import Literal, Protocol
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings
from recruitai.core import secrets as sealed

API = "https://api.telegram.org"
MAX_MESSAGE = 4096  # Telegram's own limit for one message
TIMEOUT_S = 10.0
ALLOWED = ["message", "callback_query"]
NOT_SENT = (
    httpx.ConnectError,
    httpx.ConnectTimeout,
    httpx.PoolTimeout,
)  # nothing left yet


class TelegramError(Exception):
    """The send or poll failed. ``blocked``: the bot was refused by the chat (HTTP 403).
    ``unknown``: the request left but no answer came (read timeout), so the message may have been
    delivered; false for a connect error or an error status, where it certainly was not."""

    def __init__(self, blocked: bool = False, unknown: bool = False) -> None:
        super().__init__("telegram_failed")
        self.blocked = blocked
        self.unknown = unknown


Buttons = list[list[tuple[str, str]]]  # rows of (label, data of at most 64 bytes)


@dataclass(frozen=True)
class Update:
    """Something a private chat sent the bot. ``text``: the message (empty when it has none: a photo,
    a voice note) or the pressed button's data. ``message_id``: for a button, the bot's message.
    ``other``: nothing to read (a group), kept so that its id is confirmed and it never comes back."""

    update_id: int
    chat_id: int
    text: str
    kind: Literal["message", "button", "other"] = "message"
    message_id: int | None = None
    callback_id: str | None = None


class Telegram(Protocol):
    username: str

    async def send(
        self, chat_id: int, text: str, buttons: Buttons | None = None
    ) -> int:
        """Plain text; returns the message's id."""
        ...

    async def updates(self, offset: int | None = None, wait_s: int = 0) -> list[Update]:
        """Pending updates, waiting up to ``wait_s`` for one. ``offset`` confirms
        those below it; until then they come back. 409 (another poller) is a ``TelegramError``."""
        ...

    async def edit(self, chat_id: int, message_id: int, text: str) -> None:
        """Replace a message's text; its buttons go."""
        ...

    async def typing(self, chat_id: int) -> None: ...

    async def answer_button(self, callback_id: str) -> None:
        """Stops the spinner on a pressed button."""
        ...


def _update(raw: dict[str, object]) -> Update:
    """One of Telegram's updates; ``other`` when it is not from a private chat."""
    number = int(str(raw["update_id"]))
    message = raw.get("message")
    press = raw.get("callback_query")
    if isinstance(press, dict):
        message = press.get("message")
    if not isinstance(message, dict):
        return Update(number, 0, "", "other")
    chat = message.get("chat") or {}
    if chat.get("type") != "private":
        return Update(number, 0, "", "other")
    if isinstance(press, dict):
        return Update(
            number,
            chat["id"],
            str(press.get("data") or ""),
            "button",
            message.get("message_id"),
            str(press["id"]),
        )
    text = message.get("text")
    return Update(number, chat["id"], text if isinstance(text, str) else "")


class HttpTelegram:
    def __init__(self, token: str, username: str) -> None:
        self._token = token.strip()
        self.username = username.strip().lstrip("@")  # t.me/@name is not a bot address

    async def _call(
        self, method: str, *, wait_s: float = 0, **params: object
    ) -> object:
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT_S + wait_s) as client:
                r = await client.post(f"{API}/bot{self._token}/{method}", json=params)
        except (
            httpx.HTTPError
        ) as exc:  # the exception text holds the URL, and the token
            raise TelegramError(unknown=not isinstance(exc, NOT_SENT)) from None
        if r.status_code == 403:  # bot blocked, user deactivated (a 400 proves nothing)
            raise TelegramError(blocked=True)
        if r.status_code != 200:
            raise TelegramError()
        return r.json().get("result")

    async def send(
        self, chat_id: int, text: str, buttons: Buttons | None = None
    ) -> int:
        keys = [
            [{"text": label, "callback_data": data} for label, data in row]
            for row in buttons or []
        ]
        sent = await self._call(
            "sendMessage",
            chat_id=chat_id,
            text=text[:MAX_MESSAGE],
            disable_web_page_preview=True,  # plain text: no parse_mode, so no markup injection
            reply_markup={"inline_keyboard": keys},  # empty: none
        )
        return int(sent["message_id"]) if isinstance(sent, dict) else 0

    async def updates(self, offset: int | None = None, wait_s: int = 0) -> list[Update]:
        confirm = {} if offset is None else {"offset": offset}
        raw = await self._call(
            "getUpdates",
            wait_s=wait_s,
            timeout=wait_s,
            limit=100,
            allowed_updates=ALLOWED,
            **confirm,
        )
        items = raw if isinstance(raw, list) else []
        return [_update(u) for u in items]

    async def edit(self, chat_id: int, message_id: int, text: str) -> None:
        await self._call(
            "editMessageText",
            chat_id=chat_id,
            message_id=message_id,
            text=text[:MAX_MESSAGE],
            disable_web_page_preview=True,
        )

    async def typing(self, chat_id: int) -> None:
        await self._call("sendChatAction", chat_id=chat_id, action="typing")

    async def answer_button(self, callback_id: str) -> None:
        await self._call("answerCallbackQuery", callback_query_id=callback_id)


@dataclass
class FakeTelegram:
    username: str = "recruitai_test_bot"
    sent: list[tuple[int, str]] = field(
        default_factory=list
    )  # message id = its place + 1
    inbox: list[Update] = field(default_factory=list)
    blocked: set[int] = field(default_factory=set)
    buttons: dict[int, Buttons] = field(default_factory=dict)  # by message id
    edits: list[tuple[int, int, str]] = field(default_factory=list)
    typed: list[int] = field(default_factory=list)
    answered: list[str] = field(default_factory=list)

    async def send(
        self, chat_id: int, text: str, buttons: Buttons | None = None
    ) -> int:
        if chat_id in self.blocked:
            raise TelegramError(blocked=True)
        self.sent.append((chat_id, text[:MAX_MESSAGE]))
        if buttons:
            self.buttons[len(self.sent)] = buttons
        return len(self.sent)

    async def updates(self, offset: int | None = None, wait_s: int = 0) -> list[Update]:
        if offset is not None:
            self.inbox = [u for u in self.inbox if u.update_id >= offset]
        return list(self.inbox)

    async def edit(self, chat_id: int, message_id: int, text: str) -> None:
        self.edits.append((chat_id, message_id, text[:MAX_MESSAGE]))

    async def typing(self, chat_id: int) -> None:
        self.typed.append(chat_id)

    async def answer_button(self, callback_id: str) -> None:
        self.answered.append(callback_id)


def get_telegram(settings: Settings) -> Telegram | None:
    """None when no bot is configured: the feature says "not available" instead of failing."""
    if not settings.telegram_bot_token or not settings.telegram_bot_username:
        return None
    return HttpTelegram(settings.telegram_bot_token, settings.telegram_bot_username)


async def own_telegram(db: AsyncSession, org_id: UUID) -> Telegram | None:
    """The person's own bot (token and username typed in the app), or None: callers then use the
    platform's (``get_telegram``). A bot of their own is how they add their own channel."""
    try:
        return HttpTelegram(
            await sealed.open_(db, org_id, sealed.own_name("telegram_bot_token")),
            await sealed.open_(db, org_id, sealed.own_name("telegram_bot_username")),
        )
    except sealed.SecretNotSet:
        return None
