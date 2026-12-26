"""What people write to the platform's bot (ADR 0090). The worker long-polls it: a linking code and
``/stop`` work as before; a linked person's message or button press is stored once (by Telegram's
``update_id``) and queued as ``coach:telegram_turn`` in the same transaction, then confirmed to
Telegram. Text from an unknown chat is dropped, never stored; message text is never logged."""

import asyncio
import logging
import time
from contextlib import suppress
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.exc import InterfaceError, OperationalError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func

from recruitai.core.db import bind_org
from recruitai.core.errors import AppError
from recruitai.core.export import rows_as_dicts
from recruitai.core.language import Language
from recruitai.core.sensitive import hide
from recruitai.core.tasks import enqueue
from recruitai.core.telegram import Telegram, TelegramError, Update
from recruitai.core.throttle import hit, hit_shared
from recruitai.core.tools import visible
from recruitai.modules.agents.connections import repository as repo
from recruitai.modules.agents.connections import service
from recruitai.modules.agents.connections.models import Connection
from recruitai.modules.identity import service as identity

logger = logging.getLogger(__name__)

TURN_TASK = "coach:telegram_turn"
LISTEN_S = 55.0  # of each minute
WAIT_S = 25  # one long poll
PER_MINUTE = 20  # messages and presses of one person
MAX_TEXT = 4000  # one chat message, as on the web
# what one odd message can raise, besides a database that is away
BAD_UPDATE = (SQLAlchemyError, AppError, ValueError, LookupError, TypeError)
REPORTS = ("all", "problems", "none")

_HELP: dict[Language, str] = {
    "en": "Write to me here as in the app. I can answer, plan and set things up; you confirm with a button.\n"
    "/reports all, problems or none: which messages I send you.\n/stop: disconnect.",
    "fr": "Écrivez-moi ici comme dans l'application. Je réponds, je planifie et je prépare ; vous confirmez avec un bouton.\n"
    "/reports all, problems ou none : les messages que je vous envoie.\n/stop : déconnecter.",
    "vi": "Nhắn cho tôi ở đây như trong ứng dụng. Tôi trả lời, lập kế hoạch và thiết lập; bạn xác nhận bằng nút bấm.\n"
    "/reports all, problems hoặc none: tin nhắn nào tôi gửi cho bạn.\n/stop: ngắt kết nối.",
}
_SAY: dict[str, dict[Language, str]] = {
    "chat_off": {
        "en": "Chatting here is switched off. Turn it on in the app, in the Telegram settings.",
        "fr": "La discussion ici est désactivée. Activez-la dans l'application, dans les réglages Telegram.",
        "vi": "Trò chuyện ở đây đang tắt. Hãy bật trong ứng dụng, ở phần cài đặt Telegram.",
    },
    "text_only": {
        "en": "I can only read text for now.",
        "fr": "Je ne lis que le texte pour l'instant.",
        "vi": "Hiện tại tôi chỉ đọc được tin nhắn chữ.",
    },
    "too_long": {
        "en": "That message is too long. Send it in shorter parts.",
        "fr": "Ce message est trop long. Envoyez-le en plusieurs parties.",
        "vi": "Tin nhắn quá dài. Hãy gửi thành nhiều phần ngắn hơn.",
    },
    "slow_down": {
        "en": "Too many messages. Wait a minute, then write again.",
        "fr": "Trop de messages. Attendez une minute, puis réécrivez.",
        "vi": "Quá nhiều tin nhắn. Hãy đợi một phút rồi nhắn lại.",
    },
    "reports_all": {
        "en": "I will send you every message.",
        "fr": "Je vous enverrai tous les messages.",
        "vi": "Tôi sẽ gửi cho bạn mọi tin nhắn.",
    },
    "reports_problems": {
        "en": "I will only send problems and things to review.",
        "fr": "Je n'enverrai que les problèmes et les relectures.",
        "vi": "Tôi chỉ gửi lỗi và những việc cần duyệt.",
    },
    "reports_none": {
        "en": "I will not send you reports.",
        "fr": "Je ne vous enverrai plus de rapports.",
        "vi": "Tôi sẽ không gửi báo cáo cho bạn.",
    },
    "reports_how": {
        "en": "Write /reports all, /reports problems or /reports none.",
        "fr": "Écrivez /reports all, /reports problems ou /reports none.",
        "vi": "Hãy viết /reports all, /reports problems hoặc /reports none.",
    },
}


async def listen(db: AsyncSession, tg: Telegram, *, for_s: float = LISTEN_S) -> None:
    """Long-poll for ``for_s`` seconds. A failed poll (409: another one is running) ends it quietly:
    the next minute tries again."""
    end = time.monotonic() + for_s
    offset: int | None = None
    while (left := end - time.monotonic()) >= 1:
        try:
            offset = await take(db, tg, offset, wait_s=int(min(WAIT_S, left)))
        except TelegramError:
            return
        await asyncio.sleep(0)
    if offset is not None:  # confirm the last batch, or it comes back next minute
        with suppress(TelegramError):
            await tg.updates(offset)


async def take(
    db: AsyncSession, tg: Telegram, offset: int | None, *, wait_s: int = 0
) -> int | None:
    """One poll. Each update is committed before the offset that confirms it moves past it, so a
    crash in between brings it back, and ``update_id`` keeps it from being handled twice."""
    for update in await tg.updates(offset, wait_s):
        try:
            await receive(db, tg, update)
            await db.commit()  # nothing held open across the next long poll
        except (OperationalError, InterfaceError):
            raise  # the database is away: the update comes back next minute
        except BAD_UPDATE as exc:  # one bad update must not stop everybody's
            await db.rollback()
            logger.error(
                "telegram update dropped", extra={"error_type": type(exc).__name__}
            )
        offset = update.update_id + 1
    return offset


async def receive(db: AsyncSession, tg: Telegram, u: Update) -> None:
    if u.kind == "other":
        return
    if u.callback_id is not None:
        with suppress(TelegramError):
            await tg.answer_button(u.callback_id)
    words = u.text.split() if u.kind == "message" else []
    if words == ["/stop"]:
        return await service.stop_telegram(db, tg, u.chat_id)
    if words[:1] == ["/start"] and len(words) > 1:
        await service.finish_link(db, tg, u.chat_id, u.text, now=datetime.now(UTC))
        return None
    row = await repo.by_chat(db, provider="telegram", chat_id=u.chat_id)
    if row is None:
        return None  # an unknown chat: dropped
    language = await identity.user_language(db, row.user_id)
    reply = await _answer_or_queue(db, row, u, words, language)
    await db.commit()  # nothing held open while Telegram answers
    if reply is not None:
        with suppress(TelegramError):
            await tg.send(u.chat_id, reply)


async def _answer_or_queue(
    db: AsyncSession, row: Connection, u: Update, words: list[str], language: Language
) -> str | None:
    """The short reply the bot gives by itself, or None once the update is queued for the Assistant."""
    who = str(row.user_id)
    if await hit_shared("telegram", who, limit=PER_MINUTE) is not None:
        first = hit("telegram_slow_down", who, limit=1) is None
        return _SAY["slow_down"][language] if first else None
    if words[:1] in (["/help"], ["/start"]):
        return _HELP[language]
    if words[:1] == ["/reports"]:
        choice = words[1].lower() if len(words) == 2 else ""
        if choice not in REPORTS:
            return _SAY["reports_how"][language]
        row.reports = choice
        return _SAY[f"reports_{choice}"][language]
    if not row.chat_enabled:
        return _SAY["chat_off"][language]
    text = hide(visible(u.text).strip())  # before it waits in the table (ADR 0092)
    if not text:
        return _SAY["text_only"][language]
    if len(text) > MAX_TEXT:
        return _SAY["too_long"][language]
    await _queue(db, row, u, text)
    return None


async def _queue(db: AsyncSession, row: Connection, u: Update, text: str) -> None:
    org_id, user_id = row.org_id, row.user_id
    await bind_org(db, org_id)  # row-level security
    stored = await repo.add_update(
        db,
        org_id=org_id,
        user_id=user_id,
        update_id=u.update_id,
        kind=u.kind,
        body=text,
        message_id=u.message_id,
    )
    if stored is None:
        return
    await enqueue(
        db,
        task=TURN_TASK,
        org_id=org_id,
        kind="coach.telegram_turn",
        task_kwargs={
            "org_id": str(org_id),
            "user_id": str(user_id),
            "row_id": str(stored),
        },
        lock=f"telegram:{user_id}",  # a person's messages are answered in order
    )


async def link_of(
    db: AsyncSession, *, org_id: UUID, user_id: UUID
) -> Connection | None:
    """The person's linked Telegram, with what it is used for."""
    row = await repo.get(db, org_id=org_id, user_id=user_id, provider="telegram")
    return row if row is not None and row.status == "active" else None


async def claim(
    db: AsyncSession, *, org_id: UUID, row_id: UUID
) -> tuple[str, str, int | None, datetime] | None:
    """Take a stored update, once: (kind, text or button data, the pressed message, when it came). Its text leaves
    the database in the same commit. None: already taken, or gone. The caller bound the org."""
    row = await repo.lock_update(db, org_id=org_id, row_id=row_id)
    if row is None:
        return None
    taken = (row.kind, row.body or "", row.message_id, row.created_at)
    row.handled_at, row.body = func.now(), None
    await db.commit()
    return taken


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, object]]]:
    """Privacy export: when and what kind, never the text (it is in the conversation)."""
    await bind_org(db, org_id)
    rows = rows_as_dicts(await repo.updates_for_org(db, org_id=org_id))
    return {
        "telegram_updates": [{k: v for k, v in r.items() if k != "body"} for r in rows]
    }


async def sweep(db: AsyncSession, *, cutoff: datetime) -> int:
    """Across every org: the caller bypasses row-level security and commits."""
    return await repo.delete_updates_older_than(db, cutoff=cutoff)
