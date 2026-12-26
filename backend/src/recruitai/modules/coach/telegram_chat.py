"""``coach:telegram_turn`` (ADR 0090): answer one stored Telegram message or button press of a linked
person, in their Assistant conversation, with the same ``stream_reply``, ``decide_action`` and
``decide_review`` as the web. The job holds ids only; the stored row is taken first, so a model turn is
never paid twice. Failures are a short fixed text, never exception text."""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import aclosing, asynccontextmanager, suppress
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

import procrastinate
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.dependencies import build_llm_gateway, get_lane
from recruitai.ai.gateway import Lane, LLMGateway, QuotaExceeded
from recruitai.ai.overrides import effective_settings
from recruitai.config import Settings, get_settings
from recruitai.core.db import bind_org, ensure_db
from recruitai.core.errors import AppError, NotFound, UpstreamUnavailable
from recruitai.core.language import Language
from recruitai.core.storage import Storage
from recruitai.core.tasks import mark_done, mark_failed
from recruitai.core.telegram import Telegram, TelegramError, get_telegram
from recruitai.core.tenancy import OrgContext, act_for
from recruitai.modules.agents.connections import updates
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.coach import actions, inbox, repository, service
from recruitai.modules.coach import telegram_parts as parts
from recruitai.modules.coach.schemas import MessageMeta
from recruitai.modules.coach.turns import ChatBusy

logger = logging.getLogger(__name__)
blueprint = procrastinate.Blueprint()  # registered by the worker, namespace "coach"
TYPING_S = 5.0  # Telegram shows "typing" that long
BUSY_WAIT_S = 5.0
BUSY_MAX_S = 150.0


@dataclass
class Chat:
    """What one job works with: the person, their chat, and how to reach the model."""

    db: AsyncSession
    bot: Telegram
    settings: Settings
    llm: LLMGateway
    lane: Lane | None
    storage: Storage | None
    org_id: UUID
    user_id: UUID
    chat_id: int
    language: Language
    conversation_id: UUID

    @property
    def url(self) -> str:
        return f"{self.settings.app_base_url}/chat/{self.conversation_id}"

    async def send(
        self, text: str, buttons: list[list[tuple[str, str]]] | None = None
    ) -> None:
        await self.db.commit()  # nothing held open while Telegram answers
        await self.bot.send(self.chat_id, text, buttons)


@asynccontextmanager
async def _typing(bot: Telegram, chat_id: int) -> AsyncIterator[None]:
    async def keep() -> None:
        while True:
            with suppress(TelegramError):
                await bot.typing(chat_id)
            await asyncio.sleep(TYPING_S)

    task = asyncio.create_task(keep())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


async def _reply(chat: Chat, content: str) -> UUID:
    """The Assistant's stored answer to ``content``; waits while the web holds the conversation."""
    waited = 0.0
    while True:
        try:
            events = service.stream_reply(
                chat.db,
                chat.llm,
                chat.settings,
                org_id=chat.org_id,
                conversation_id=chat.conversation_id,
                content=content,
                language=chat.language,
                user_id=chat.user_id,
                lane=chat.lane,
                storage=chat.storage,
            )
            answer: UUID | None = None
            async with aclosing(events):
                async for name, data in events:
                    if name == "done":
                        answer = UUID(data["message_id"])
            if answer is None:
                raise UpstreamUnavailable(code="ai_response_invalid")
            return answer
        except ChatBusy:
            if waited >= BUSY_MAX_S:
                raise
            await asyncio.sleep(BUSY_WAIT_S)
            waited += BUSY_WAIT_S


async def _answer(chat: Chat, content: str) -> None:
    async with _typing(chat.bot, chat.chat_id):
        answer = await _reply(chat, content)
    message = await repository.get_message(
        chat.db, org_id=chat.org_id, message_id=answer
    )
    if message is None:
        return
    meta = MessageMeta.model_validate(message.meta) if message.meta else None
    base = chat.settings.app_base_url
    text = parts.plain(message.content, base)
    if meta and meta.citations:
        text += "\n\n" + parts.sources(meta.citations, base)
    for piece in parts.split(text, f"{parts.say('more', chat.language)} {chat.url}"):
        await chat.send(piece)
    for proposal in meta.actions if meta else []:
        await chat.send(*parts.card(proposal, chat.language, chat.url))


async def _card_press(chat: Chat, action_id: UUID, yes: bool) -> str:
    """The card's text with what happened; ``decide_action`` runs it at most once."""
    of = {"org_id": chat.org_id, "conversation_id": chat.conversation_id}
    action = await repository.lock_action(chat.db, **of, action_id=action_id)
    if action is None:
        return parts.say("gone", chat.language)
    summary = action.summary
    if action.tool in parts.WEB_ONLY:
        return f"{summary}\n{parts.say('web_only', chat.language)} {chat.url}"
    try:
        outcome = await service.decide_action(
            chat.db,
            chat.llm,
            chat.settings,
            **of,
            user_id=chat.user_id,
            action_id=action_id,
            decision="confirm" if yes else "cancel",
            language=chat.language,
        )
    except actions.ActionDecided:
        said = parts.say("decided", chat.language)
    except actions.ActionExpired:
        said = parts.say("expired", chat.language)
    else:
        said = parts.say(outcome.status, chat.language, code=outcome.code)
    return f"{summary}\n{said}"


async def _review_press(
    chat: Chat, run_id: UUID, node: str, choice: Literal["s", "y", "n"]
) -> str | None:
    """Show the text under review, or decide it, only while the run waits on that very step.
    The text to put in place of the pressed message, or None to leave it."""
    try:
        waiting = await parts.waiting_reviews(
            chat.db, org_id=chat.org_id, run_id=run_id
        )
    except NotFound:
        return parts.say("gone", chat.language)
    step = next((s for s in waiting if s.node_id.hex.startswith(node)), None)
    if step is None:
        return parts.say("decided", chat.language)
    if choice == "s":
        under = parts.plain(
            str((step.output or {}).get("value", "")), chat.settings.app_base_url
        )
        more = f"{parts.say('more', chat.language)} {chat.settings.app_base_url}{parts.RUN_LINK}{run_id}"
        for piece in parts.split(under, more):
            await chat.send(piece)
        return None
    try:
        await flow_runs.decide_review(
            chat.db,
            org_id=chat.org_id,
            user_id=chat.user_id,
            run_id=run_id,
            node_id=step.node_id,
            approve=choice == "y",
            value=None,
            note=None,
        )
    except AppError as exc:
        if exc.code != "conflict":
            raise
        return parts.say("decided", chat.language)
    return parts.say("approved" if choice == "y" else "rejected", chat.language)


async def _press(chat: Chat, data: str, message_id: int | None) -> None:
    """A button. Its data only names things: each is looked up in the linked person's org."""
    said: str | None = None
    try:
        match data.split(":"):
            case ["a", action, ("y" | "n") as choice]:
                said = await _card_press(chat, UUID(hex=action), choice == "y")
            case ["r", run, node, ("s" | "y" | "n") as choice] if len(node) == 8:
                said = await _review_press(chat, UUID(hex=run), node, choice)
    except ValueError:  # not an id: not one of our buttons
        return
    if said is not None and message_id is not None:
        await chat.db.commit()
        await chat.bot.edit(chat.chat_id, message_id, said)


def _failure(exc: Exception) -> str:
    if isinstance(exc, QuotaExceeded):
        return "quota"
    if isinstance(exc, UpstreamUnavailable):
        return "down"
    return "busy" if isinstance(exc, ChatBusy) else "error"


async def handle(
    db: AsyncSession,
    bot: Telegram,
    settings: Settings,
    llm: LLMGateway,
    *,
    org_id: UUID,
    user_id: UUID,
    row_id: UUID,
    lane: Lane | None = None,
    storage: Storage | None = None,
) -> None:
    """Take the stored update and act on it, if the person may still chat from that Telegram."""
    await bind_org(db, org_id)  # row-level security
    taken = await updates.claim(db, org_id=org_id, row_id=row_id)
    if taken is None or not (settings.chief_enabled and settings.helpers_enabled):
        return
    kind, body, message_id, came = taken
    link = await updates.link_of(db, org_id=org_id, user_id=user_id)
    if link is None or link.chat_id is None or not link.chat_enabled:
        return
    if link.connected_at and came < link.connected_at:
        return  # written before they linked again: maybe from another chat
    chat_id = link.chat_id
    language = await act_for(db, org_id=org_id, user_id=user_id)
    if language is None:  # blocked, or gone
        return
    conversation = await inbox.assistant_conversation(db, org_id=org_id)
    chat = Chat(
        db, bot, settings, llm, lane, storage,
        org_id, user_id, chat_id, language, conversation.id,
    )  # fmt: skip
    await db.commit()
    try:
        if kind == "button":
            await _press(chat, body, message_id)
        else:
            await _answer(chat, body)
    except TelegramError:
        logger.warning("telegram reply not sent")
    except Exception as exc:  # a fixed text for the person, never exception text
        await db.rollback()
        code = exc.code if isinstance(exc, AppError) else type(exc).__name__
        logger.warning("telegram turn failed", extra={"code": code})
        with suppress(TelegramError):
            await bot.send(chat_id, parts.say(_failure(exc), language))
        if not isinstance(exc, AppError):
            raise


@blueprint.task(name="telegram_turn")
async def telegram_turn(
    task_run_id: str, org_id: str, user_id: str, row_id: str
) -> None:
    """Not retried: the row is already taken, and a model turn is paid once."""
    from recruitai.worker import session_factory, storage  # the worker's resources

    settings = get_settings()
    bot = get_telegram(settings)
    org, user = UUID(org_id), UUID(user_id)
    ensure_db(settings)  # the agents asked in a turn open their own sessions
    async with session_factory() as session:
        try:
            if bot is not None:
                current = await effective_settings(settings, session)
                await handle(
                    session,
                    bot,
                    current,
                    build_llm_gateway(current, session, org_id=org, user_id=user),
                    org_id=org,
                    user_id=user,
                    row_id=UUID(row_id),
                    lane=get_lane(OrgContext(org, user, "owner"), settings),
                    storage=storage,
                )
        except Exception as exc:  # noqa: BLE001  (a safe code, never exception text)
            logger.error(
                "telegram task failed", extra={"error_type": type(exc).__name__}
            )
            await session.rollback()
            await mark_failed(
                session, UUID(task_run_id), error_code="telegram_turn_failed"
            )
            return
        await mark_done(session, UUID(task_run_id))
