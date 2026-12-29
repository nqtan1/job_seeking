"""The Assistant inbox (ADR 0042): the one ``core.inbox`` sink, registered on import (``packs.py``
imports this for the API and the worker). An item is an ordinary assistant message in the org's
Assistant conversation, with ``meta.inbox = {kind, link}`` and server-built text: no model call, so
export and deletion cover it like any message. When the user linked Telegram, a task mirrors the
line there after the commit (only the ones in ``PUSHED``) (enqueued in the caller's transaction, so a rollback sends nothing)."""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID

import procrastinate
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import get_settings
from recruitai.core import inbox
from recruitai.core import tools as registry
from recruitai.core.errors import NotFound
from recruitai.core.language import Language
from recruitai.core.tasks import enqueue, mark_done, mark_failed
from recruitai.core.telegram import MAX_MESSAGE, Buttons, Telegram, TelegramError
from recruitai.modules.agents.connections import updates
from recruitai.modules.candidates import service as candidates
from recruitai.modules.coach import repository
from recruitai.modules.coach import telegram_parts as parts
from recruitai.modules.coach.models import Conversation
from recruitai.modules.coach.schemas import InboxMeta, MessageMeta
from recruitai.modules.identity import service as identity

blueprint = procrastinate.Blueprint()  # registered by the worker, namespace "coach"
TELEGRAM_TASK = "coach:telegram_line"
TEMPLATE_VERSION = "inbox-v1"  # the text is a server template: no prompt, no model
MAX_TEXT = 500
MAX_LINES = 5  # listed under the text; the rest is a "+ n"
MAX_LINE = 160
MAX_REPORT = (
    1_200  # a plan's report (ADR 0090): already short, its lines are kept as written
)
# Telegram is for what needs the person or went wrong; "done" lines stay in the inbox (a flow
# that should message the person says so with its own telegram step).
PUSHED: frozenset[str] = frozenset(
    {
        "run_failed",
        "review_needed",
        "reminder",
        "diary_ready",
        "report",
        "connection_lost",
    }
)
PROBLEMS: frozenset[str] = frozenset(
    {"run_failed", "review_needed", "connection_lost"}
)  # ``reports``
# codes that have a sentence of their own, instead of their kind's
_BY_CODE = frozenset(
    {"review_expired", "children_failed", "diary_day", "diary_week", "diary_month"}
)
_TEXT: dict[str, dict[Language, str]] = {
    "run_done": {
        "en": "{name}: done.",
        "fr": "{name} : terminé.",
        "vi": "{name}: đã xong.",
    },
    "run_failed": {
        "en": "{name}: failed ({code}).",
        "fr": "{name} : échec ({code}).",
        "vi": "{name}: thất bại ({code}).",
    },
    # a planned flow ended (ADR 0090): its name, then the report's own lines
    "report": {"en": "{name}", "fr": "{name}", "vi": "{name}"},
    "reminder": {
        "en": "Your job search today: {count} to do.",
        "fr": "Votre recherche d'emploi aujourd'hui : {count} à faire.",
        "vi": "Tìm việc hôm nay: {count} việc cần làm.",
    },
    "connection_lost": {
        "en": "Google Calendar is no longer connected: your events can be neither read nor changed. Connect it again in Tools.",
        "fr": "Google Agenda n'est plus relié : vos événements ne peuvent être ni lus ni modifiés. Reliez-le à nouveau dans Outils.",
        "vi": "Google Calendar đã mất kết nối: không thể đọc hay thay đổi sự kiện của bạn. Hãy kết nối lại trong Công cụ.",
    },
    # never the text under review: this line is mirrored to Telegram (ADR 0052)
    "review_needed": {
        "en": "{flow_name}: waiting for your review.",
        "fr": "{flow_name} : en attente de votre relecture.",
        "vi": "{flow_name}: đang chờ bạn duyệt.",
    },
    # ``diary_ready`` with its period as code: the period only, never content (ADR 0077)
    "diary_day": {
        "en": "Your diary page for the day is ready.",
        "fr": "Votre page de journal du jour est prête.",
        "vi": "Trang nhật ký trong ngày của bạn đã sẵn sàng.",
    },
    "diary_week": {
        "en": "Your diary page for the week is ready.",
        "fr": "Votre page de journal de la semaine est prête.",
        "vi": "Trang nhật ký tuần của bạn đã sẵn sàng.",
    },
    "diary_month": {
        "en": "Your diary page for the month is ready.",
        "fr": "Votre page de journal du mois est prête.",
        "vi": "Trang nhật ký tháng của bạn đã sẵn sàng.",
    },
    # ``run_failed`` with one of these as its code: same kind, a sentence instead of the code
    "children_failed": {
        "en": "{name}: {failed} of {total} started runs failed.",
        "fr": "{name} : {failed} exécution(s) lancée(s) sur {total} en échec.",
        "vi": "{name}: {failed}/{total} lần chạy được khởi động đã thất bại.",
    },
    "review_expired": {
        "en": "{name}: review not done in 14 days, run cancelled.",
        "fr": "{name} : relecture non faite en 14 jours, exécution annulée.",
        "vi": "{name}: quá 14 ngày chưa duyệt, lần chạy đã bị hủy.",
    },
}


async def _telegram_chat(db: AsyncSession, org_id: UUID, user_id: UUID) -> int | None:
    """The user's linked chat, through the registry (agents owns connections, ADR 0039)."""
    got = await registry.read(
        "telegram_chat", registry.Call(db, None, org_id, user_id, None, {})
    )
    return int(got["chat_id"]) if got else None


async def assistant_conversation(db: AsyncSession, *, org_id: UUID) -> Conversation:
    """Get or create, with or without a CV."""
    try:
        candidate_id = (await candidates.get_profile(db, org_id=org_id)).id
    except NotFound:
        candidate_id = None
    return await repository.assistant_conversation(
        db, org_id=org_id, candidate_id=candidate_id
    )


async def _post(
    db: AsyncSession,
    *,
    org_id: UUID,
    user_id: UUID,
    kind: inbox.Kind,
    params: dict[str, str | int],
    link: str | None,
    lines: Sequence[str] = (),
) -> None:
    conversation = await assistant_conversation(db, org_id=org_id)
    today = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    if kind == "reminder" and await repository.inbox_posted_since(
        db, org_id=org_id, conversation_id=conversation.id, kind=kind, since=today
    ):
        return  # one reminder a day (UTC, like the digest), even if the task runs twice
    meta = MessageMeta(
        prompt_version=TEMPLATE_VERSION,
        model="none",
        inbox=InboxMeta(kind=kind, link=link),
    )
    code = params.get("code")
    text = str(code) if code in _BY_CODE else kind
    content = _TEXT[text][await identity.user_language(db, user_id)].format_map(
        {k: registry.one_line(str(v))[:80] for k, v in params.items()}
    )[:MAX_TEXT]
    listed = [registry.one_line(line)[:MAX_LINE] for line in lines[:MAX_LINES]]
    if len(lines) > MAX_LINES:
        listed.append(f"+ {len(lines) - MAX_LINES}")
    if kind == "report":
        listed = ["", registry.visible("\n".join(lines)).strip()[:MAX_REPORT]]
    message = await repository.add_assistant_message(
        db,
        org_id=org_id,
        conversation_id=conversation.id,
        content="\n".join([content, *listed]),
        meta=meta.model_dump(mode="json"),
    )
    # connections are part of agents: switched off, nothing goes to Telegram
    if (
        kind not in PUSHED
        or not get_settings().helpers_enabled
        or await _telegram_chat(db, org_id, user_id) is None
    ):
        return
    await enqueue(
        db,
        task=TELEGRAM_TASK,
        org_id=org_id,
        kind="coach.telegram_line",
        task_kwargs={
            "org_id": str(org_id),
            "user_id": str(user_id),
            "message_id": str(message.id),
        },
    )


inbox.register_sink(_post)


async def _review_buttons(
    db: AsyncSession, *, org_id: UUID, user_id: UUID, item: dict[str, str | None]
) -> Buttons | None:
    """Show / Approve / Reject for a flow run waiting for a review (a session's is on the web)."""
    link = item.get("link") or ""
    if item.get("kind") != "review_needed" or not link.startswith(parts.RUN_LINK):
        return None
    try:
        run_id = UUID(link.removeprefix(parts.RUN_LINK))
        waiting = await parts.waiting_reviews(db, org_id=org_id, run_id=run_id)
    except (ValueError, NotFound):
        return None
    language = await identity.user_language(db, user_id)
    rows = [
        row
        for step in waiting
        for row in parts.review_buttons(run_id, step.node_id, language)
    ]
    return rows or None


async def mirror(
    db: AsyncSession,
    bot: Telegram,
    base_url: str,
    *,
    org_id: UUID,
    user_id: UUID,
    message_id: UUID,
    with_buttons: bool = False,
) -> str | None:
    """Send the inbox line to the user's linked chat: None when sent or nothing to send (unlinked
    or deleted since), else a fixed code. Read at send time, so the job holds only ids."""
    chat_id = await _telegram_chat(db, org_id, user_id)
    message = await repository.get_message(db, org_id=org_id, message_id=message_id)
    if chat_id is None or message is None:
        return None
    item = (message.meta or {}).get("inbox") or {}
    prefs = await updates.link_of(db, org_id=org_id, user_id=user_id)
    wanted = prefs.reports if prefs else "all"
    if wanted == "none" or (wanted == "problems" and item.get("kind") not in PROBLEMS):
        return None
    link = item.get("link")
    buttons = None
    if with_buttons and prefs and prefs.chat_enabled:
        buttons = await _review_buttons(db, org_id=org_id, user_id=user_id, item=item)
    line = message.content + (f"\n{base_url}{link}" if link else "")
    await db.commit()  # nothing held open while Telegram answers
    try:
        await bot.send(chat_id, line[:MAX_MESSAGE], buttons)
    except TelegramError as exc:
        return "telegram_blocked" if exc.blocked else "telegram_failed"
    return None


@blueprint.task(name="telegram_line")
async def telegram_line(
    task_run_id: str, org_id: str, user_id: str, message_id: str
) -> None:
    """Not retried: a blind retry after an unanswered send could deliver the line twice."""
    from recruitai.core.telegram import get_telegram, own_telegram
    from recruitai.worker import session_factory

    settings = get_settings()
    async with session_factory() as session:
        own = await own_telegram(session, UUID(org_id))
        bot = own or get_telegram(settings)
        code = None
        if bot is not None:  # no bot configured: the inbox message is the whole item
            code = await mirror(
                session,
                bot,
                settings.app_base_url,
                org_id=UUID(org_id),
                user_id=UUID(user_id),
                message_id=UUID(message_id),
                # nobody listens to a person's own bot: its presses would go nowhere
                with_buttons=settings.chief_enabled and own is None,
            )
        if code is None:
            await mark_done(session, UUID(task_run_id))
        else:
            await mark_failed(session, UUID(task_run_id), error_code=code)
