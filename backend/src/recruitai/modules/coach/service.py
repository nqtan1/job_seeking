"""The career coach: a persisted, org-scoped conversation (ADR 0009/0016). Stateless at the model
layer; a turn is stored only once the reply is complete, so a failed one can just be resent."""

import asyncio
import logging
import re
import time
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import asdict, dataclass, field, replace
from datetime import datetime
from typing import Any, Literal, cast
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import (
    BackendCapabilities,
    ChatEvent,
    Effort,
    Lane,
    LLMGateway,
    Source,
    TextDelta,
    ThoughtDelta,
    ToolCall,
    ToolCalls,
    ToolCallTurn,
    ToolResult,
    ToolResultTurn,
    ToolSpec,
    Turn,
    Usage,
    UserTurn,
)
from recruitai.ai.prompts.coach import PROMPT_VERSION
from recruitai.ai.prompts.spoken import SPOKEN_OVERLAY
from recruitai.ai.routing import RoutingGateway, check_choice, with_model
from recruitai.ai.text import addresses
from recruitai.config import Settings, get_settings
from recruitai.core.db import bind_org
from recruitai.core.errors import (
    AiBlocked,
    NotFound,
    UpstreamUnavailable,
    ValidationFailed,
)
from recruitai.core.export import rows_as_dicts
from recruitai.core.language import Language
from recruitai.core.sensitive import hide
from recruitai.core.storage import Storage
from recruitai.core.tools import Tool
from recruitai.modules.coach import (
    actions,
    files,
    files_repository,
    inbox,
    made_files,
    ratings,
    repository,
    turns,
)
from recruitai.modules.coach import team as flow_chat
from recruitai.modules.coach import tools as tools_module
from recruitai.modules.coach.context import (
    BLOCKED,
    HISTORY_MAX_MESSAGES,
    Prompt,
    build_prompt,
    helper_spec,
    is_chief,
    profile_of,
    team_of,
    unblocked,
    window,
)
from recruitai.modules.coach.effort import effort_of
from recruitai.modules.coach.models import ChatFile, Conversation, Message
from recruitai.modules.coach.schemas import (
    MAX_MESSAGE_CHARS,
    ActionOutcome,
    ChatFileOut,
    Citation,
    MessageMeta,
    MessageOut,
    ProposalMeta,
    RatingOut,
    Role,
    StepMeta,
    TeamCheck,
    TokenUse,
)
from recruitai.modules.documents import library
from recruitai.modules.jobs import service as jobs

logger = logging.getLogger(__name__)


async def create_conversation(
    db: AsyncSession,
    *,
    org_id: UUID,
    job_id: UUID | None = None,
    agent_id: UUID | None = None,
    flow_id: UUID | None = None,
    settings: Settings | None = None,
    scope: list[UUID] | None = None,
) -> Conversation:
    """``agent_id``: a helper to chat with; ``flow_id``: a flow, whose agents answer as a team
    (404 for another org's or an archived one, or when helpers are switched off: ``settings`` is
    then required). One of the two at most."""
    if agent_id is not None and flow_id is not None:
        raise ValidationFailed("Chat with an agent or a flow, not both.")
    profile = await profile_of(db, org_id)
    if job_id is not None:  # 404 for another org's job
        await jobs.get_job(db, org_id=org_id, job_id=job_id)
    if agent_id is not None:
        await helper_spec(db, settings, org_id=org_id, agent_id=agent_id)
    flows_own: list[str] = []  # where the flow itself searches: its chat starts there
    if flow_id is not None:
        team = await team_of(db, settings, org_id=org_id, flow_id=flow_id)
        flows_own = list(team.scope)
    if scope is None:
        kept = flows_own or None
    else:
        kept = await library.check_scope(db, org_id=org_id, ids=scope, had=flows_own)
    conversation = await repository.create_conversation(
        db,
        org_id=org_id,
        candidate_id=profile.id if profile else None,
        job_id=job_id,
        agent_id=agent_id,
        flow_id=flow_id,
        scope=kept,
    )
    await db.commit()
    return conversation


async def _helper_off(
    db: AsyncSession, settings: Settings, *, org_id: UUID, conversation_id: UUID
) -> bool:
    """A chat whose helper or flow was archived, deleted or switched off since: its cards no
    longer run (the turn's own check, at confirm)."""
    conversation = await repository.get_conversation(
        db, org_id=org_id, conversation_id=conversation_id
    )
    if conversation is None:
        return False
    try:
        if conversation.agent_id is not None:
            await helper_spec(
                db, settings, org_id=org_id, agent_id=conversation.agent_id
            )
        if conversation.flow_id is not None:
            await team_of(db, settings, org_id=org_id, flow_id=conversation.flow_id)
    except NotFound:
        return True
    return False


async def decide_action(
    db: AsyncSession,
    llm: LLMGateway,
    settings: Settings,
    *,
    org_id: UUID,
    user_id: UUID,
    conversation_id: UUID,
    action_id: UUID,
    decision: Literal["confirm", "cancel"],
    language: Language,
) -> ActionOutcome:
    """Confirm (runs it, once) or cancel a proposed action (``actions.decide``)."""
    off = decision == "confirm" and await _helper_off(
        db, settings, org_id=org_id, conversation_id=conversation_id
    )
    return await actions.decide(
        db,
        llm,
        settings,
        org_id=org_id,
        user_id=user_id,
        conversation_id=conversation_id,
        action_id=action_id,
        decision=decision,
        language=language,
        helper_off=off,
    )


async def set_job(
    db: AsyncSession, *, org_id: UUID, conversation_id: UUID, job_id: UUID | None
) -> Conversation:
    """Attach, switch or detach the job in focus. 404 for another org's job."""
    conversation = await get_conversation(
        db, org_id=org_id, conversation_id=conversation_id
    )
    if job_id is not None:
        await jobs.get_job(db, org_id=org_id, job_id=job_id)
    await repository.set_job(
        db, org_id=org_id, conversation_id=conversation_id, job_id=job_id
    )
    await db.commit()
    await db.refresh(conversation)
    return conversation


async def set_scope(
    db: AsyncSession, *, org_id: UUID, conversation_id: UUID, scope: list[UUID]
) -> Conversation:
    """Where the chat searches the library from the next message on (empty = all of it)."""
    conversation = await get_conversation(
        db, org_id=org_id, conversation_id=conversation_id
    )
    kept = await library.check_scope(
        db, org_id=org_id, ids=scope, had=conversation.scope
    )
    await repository.set_scope(
        db, org_id=org_id, conversation_id=conversation_id, scope=kept
    )
    await db.commit()
    await db.refresh(conversation)
    return conversation


async def delete_conversation(
    db: AsyncSession, storage: Storage, *, org_id: UUID, conversation_id: UUID
) -> None:
    """With its messages and its files (their objects first, so a failure can be tried again)."""
    await get_conversation(db, org_id=org_id, conversation_id=conversation_id)  # 404
    await files.drop_folder(db, storage, files.Home(org_id, conversation_id))
    await repository.delete_conversation(
        db, org_id=org_id, conversation_id=conversation_id
    )
    await db.commit()


async def focus_job(
    db: AsyncSession, conversation: Conversation
) -> tuple[UUID, str | None, str | None] | None:
    """(id, title, company) of the job in focus; None when none, or it was deleted since."""
    if conversation.job_id is None:
        return None
    try:
        job = await jobs.get_job(
            db, org_id=conversation.org_id, job_id=conversation.job_id
        )
    except NotFound:
        return None
    company = job.data.get("company")
    name = company.get("name") if isinstance(company, dict) else None
    title = job.data.get("title")
    return (
        job.id,
        title if isinstance(title, str) else None,
        name if isinstance(name, str) else None,
    )


async def get_conversation(
    db: AsyncSession, *, org_id: UUID, conversation_id: UUID
) -> Conversation:
    conversation = await repository.get_conversation(
        db, org_id=org_id, conversation_id=conversation_id
    )
    if conversation is None:
        raise NotFound("Conversation not found.")
    return conversation


async def assistant_conversation(db: AsyncSession, *, org_id: UUID) -> Conversation:
    """The org's Assistant conversation (ADR 0042), created on first call."""
    conversation = await inbox.assistant_conversation(db, org_id=org_id)
    await db.commit()
    return conversation


async def list_conversations(
    db: AsyncSession, *, org_id: UUID, limit: int = 30, offset: int = 0
) -> list[tuple[Conversation, str | None, datetime]]:
    return await repository.list_conversations(
        db, org_id=org_id, limit=limit, offset=offset
    )


WAIT_NEWER_S = 20


async def wait_newer(
    db: AsyncSession, *, org_id: UUID, conversation_id: UUID, after: str
) -> None:
    """Return once the chat's last message is not ``after`` any more, or after ``WAIT_NEWER_S``.
    The open request also keeps this instance's CPU on: Cloud Run slows it between requests, and
    with it a turn that goes on after its page was cut off."""
    for _ in range(WAIT_NEWER_S):
        await bind_org(db, org_id)
        last = await repository.last_message_id(
            db, org_id=org_id, conversation_id=conversation_id
        )
        if str(last or "") != after:
            return
        await db.rollback()  # the connection goes back to the pool while we wait
        await asyncio.sleep(1)
    await bind_org(db, org_id)


async def list_messages(
    db: AsyncSession,
    *,
    org_id: UUID,
    conversation_id: UUID,
    limit: int = 100,
    offset: int = 0,
    latest: bool = False,
    user_id: UUID | None = None,
) -> list[MessageOut]:
    """Each proposed card with its action's live state, so it shows what happened."""
    await get_conversation(db, org_id=org_id, conversation_id=conversation_id)
    messages = await repository.list_messages(
        db,
        org_id=org_id,
        conversation_id=conversation_id,
        limit=limit,
        offset=offset,
        latest=latest,
    )
    states = await actions.states(db, org_id=org_id, conversation_id=conversation_id)
    sent = await files.sent(db, files.Home(org_id, conversation_id))
    rated = await ratings.of_messages(
        db, org_id=org_id, user_id=user_id, conversation_id=conversation_id
    )
    return [
        _message_out(m, states, sent.get(m.id, []), rated.get(m.id)) for m in messages
    ]


def _message_out(
    m: Message,
    states: dict[UUID, actions.State],
    sent: list[ChatFile],
    rating: RatingOut | None,
) -> MessageOut:
    meta = _meta(m.meta)
    for card in meta.actions if meta else []:
        if card.action_id in states:
            card.status, card.code, card.result = states[card.action_id]
    return MessageOut(
        id=m.id,
        role=cast(Role, m.role),  # the DB CHECK allows only user/assistant
        content=m.content,
        created_at=m.created_at,
        meta=meta,
        rating=rating,
        files=[ChatFileOut.model_validate(f, from_attributes=True) for f in sent],
    )


def _meta(raw: dict[str, Any] | None) -> MessageMeta | None:
    """An unreadable ``meta`` (another schema_version) must not break reading the history."""
    try:
        return MessageMeta.model_validate(raw) if raw else None
    except ValidationError:
        logger.warning("coach message meta not readable")
        return None


Event = tuple[str, dict[str, Any]]
TOOL_TIMEOUT_S = 45.0  # a full web answer takes 10 to 30 s
THOUGHT_MAX = 8_000  # stored with the reply: what the person can read back later
MAX_CALLS_PER_ROUND = 4
MAX_WEB_SEARCHES_PER_TURN = 4  # each one is a metered, billed grounded call


# Pauses before the provider is asked again. One immediate try was not enough: "too many requests"
# (Vertex shares its capacity) was never retried, and a 5xx often lasts a second or two.
_WAITS_S = (1.0, 3.0)
_RETRY_WITHIN_S = 45.0  # a new try after this would not fit the request's 120 s
_BUSY = frozenset({408, 429})


def _status(exc: UpstreamUnavailable) -> int | None:
    """The provider's HTTP status, if it answered with one."""
    cause = exc.__cause__
    # Google's SDK says ``code``; OpenAI's and Anthropic's ``status_code`` (OpenAI's ``code`` is a word)
    for name in ("status_code", "code"):
        if isinstance(status := getattr(cause, name, None), int):
            return status
    return None


def _passes(exc: UpstreamUnavailable) -> bool:
    """Whether the same request may work a moment later: busy, a 5xx, a dropped connection. Not a
    timeout: it already took all the time there is."""
    status = _status(exc)
    if status is None:  # no answer at all: the connection
        return exc.code == "ai_unavailable" and exc.__cause__ is not None
    # 200: it had begun to answer, then said it cannot (Claude: overloaded)
    return status in _BUSY or status >= 500 or status == 200


async def _converse(llm: LLMGateway, **kwargs: Any) -> AsyncGenerator[ChatEvent]:
    """One model call of the loop. A failure that passes is tried again after a pause, until the
    first event; once anything was yielded, never."""
    began = time.monotonic()
    for wait in (*_WAITS_S, None):
        yielded = False
        try:
            async with aclosing(llm.converse(**kwargs)) as events:
                async for event in events:
                    yielded = True
                    yield event
            return
        except UpstreamUnavailable as exc:
            late = time.monotonic() - began > _RETRY_WITHIN_S
            again = wait is not None and not (yielded or late) and _passes(exc)
            # the status only: the SDK's text may echo the chat
            if not isinstance(exc, AiBlocked):
                logger.warning(
                    "coach model call failed",
                    extra={
                        "code": exc.code,
                        "provider_status": _status(exc),
                        "error_type": type(exc.__cause__).__name__,
                        "again": again,
                    },
                )
            if not again or wait is None:
                raise
            kwargs["continuation"] = True  # the turn was charged once already
        await asyncio.sleep(wait)


@dataclass
class _TurnState:
    """What one coach turn gathers across its model rounds."""

    degraded: list[str]
    read_untrusted: bool  # outside text other than the job in focus (web, history...)
    texts: list[str] = field(default_factory=list)
    thoughts: list[str] = field(default_factory=list)
    used: list[int] = field(
        default_factory=lambda: [0, 0, 0]
    )  # input, output, thinking
    steps: list[StepMeta] = field(default_factory=list)
    sources: dict[str, Source] = field(default_factory=dict)
    queries: list[str] = field(default_factory=list)
    suggestions: str | None = None
    started: bool = False
    searches: int = 0
    rounds: int = 0
    effort: Effort | None = None  # how hard the model thinks this turn (ADR 0086)
    allow: bool = True
    pending: ToolCalls | None = None
    proposals: list[ProposalMeta] = field(default_factory=list)
    made: list[UUID] = field(default_factory=list)  # files made for the person
    # a flow's chat (ADR 0070): agents asked, and what the answer may be checked against
    asks: int = 0
    choosing: bool = False  # the lead has not yet said who works (ADR 0071)
    findings: list[flow_chat.Finding] = field(default_factory=list)
    check: TeamCheck | None = None


async def stream_reply(
    db: AsyncSession,
    llm: LLMGateway,
    settings: Settings,
    *,
    org_id: UUID,
    conversation_id: UUID,
    content: str | None,
    replace_last: bool = False,
    language: Language = "en",
    user_id: UUID | None = None,
    lane: Lane | None = None,
    file_ids: list[UUID] | None = None,
    storage: Storage | None = None,
    model: str | None = None,
    spoken: bool = False,
    turn_id: UUID | None = None,
) -> AsyncGenerator[Event]:
    """The coach's turn as events ``(name, data)``. Bounded tool loop (ADR 0023). Refusals and the
    first model call's errors raise before the first event (problem+json). ``replace_last`` regenerates.
    ``lane``: a session per agent, so those of a flow's chat work side by side (none: they are not offered).
    ``file_ids``: files of this chat sent with the message; ``storage``: where they are looked at
    (none: only their text is read). ``model``: the person's pick; it talks, the tools keep theirs.
    ``spoken``: the person talks and hears the answer (ADR 0093): a fast model, a short reply.
    ``turn_id``: the web's name for this turn, to stop it by."""
    hold = await turns.claim(
        db,
        org_id=org_id,
        conversation_id=conversation_id,
        for_s=settings.coach_turn_timeout_s + settings.ai_call_timeout_s * 2,
        turn=turn_id,
    )
    reply = _reply(
        db,
        llm,
        settings,
        hold=hold,
        content=content,
        replace_last=replace_last,
        language=language,
        user_id=user_id,
        lane=lane,
        file_ids=file_ids,
        storage=storage,
        model=model,
        spoken=spoken,
    )
    try:
        async with aclosing(turns.watched(reply, db, hold)) as events:
            async for event in events:
                yield event
    except turns.TurnStopped:
        await _take_back(db, storage, hold)
        raise
    finally:
        await turns.release(db, hold)


async def _take_back(
    db: AsyncSession, storage: Storage | None, hold: turns.Hold
) -> None:
    """A stopped turn leaves nothing: its cards are cancelled, the files it made removed."""
    await db.rollback()
    cards = [c.model_dump(mode="json") for c in hold.cards]
    await actions.drop_pending(db, org_id=hold.org_id, metas=[{"actions": cards}])
    await db.commit()
    home = files.Home(hold.org_id, hold.conversation_id)
    for file_id in hold.made if storage else []:
        await files.remove(db, cast(Storage, storage), home, file_id)


_BLOCKED_REPLY: dict[Language, str] = {
    "en": "**Blocked by the guardrail.** This request may be harmful, or is not something the "
    "agents can help with, so nobody answered it. Your message stays in this chat. You can say it "
    "another way, or ask something else.",
    "fr": "**Bloqué par le garde-fou.** Cette demande peut être dangereuse, ou n’est pas prise en "
    "charge par les agents : personne n’y a donc répondu. Votre message reste dans cette "
    "discussion. Vous pouvez le reformuler ou demander autre chose.",
    "vi": "**Đã bị lớp bảo vệ chặn.** Yêu cầu này có thể gây hại hoặc không được các agent hỗ trợ, "
    "nên không có câu trả lời. Tin nhắn của bạn vẫn được giữ trong cuộc trò chuyện này. Bạn có thể "
    "diễn đạt lại hoặc hỏi điều khác.",
}


async def _answer(
    llm: LLMGateway,
    speaker: LLMGateway,
    settings: Settings,
    prompt: Prompt,
    tools: list[ToolSpec],
    tool_ctx: tools_module.ToolContext,
    state: _TurnState,
    content: str,
    language: Language,
) -> AsyncGenerator[Event]:
    """The model's answer in ``state``, or the guardrail's words when the provider refused."""
    try:
        async with aclosing(
            _rounds(speaker, settings, prompt, tools, tool_ctx, state)
        ) as events:
            async for event in events:
                yield event
        async with aclosing(_check(llm, prompt, content, state)) as events:
            async for event in events:
                yield event
    except AiBlocked:  # an answer, not a failure: the question stays in the chat
        state.degraded.append(BLOCKED)
        state.texts, state.thoughts = [_BLOCKED_REPLY[language]], []
        yield "notice", {"code": BLOCKED}  # the page drops what it had shown
        yield "token", {"text": state.texts[0]}


async def _reply(
    db: AsyncSession,
    llm: LLMGateway,
    settings: Settings,
    *,
    hold: turns.Hold,
    content: str | None,
    replace_last: bool,
    language: Language,
    user_id: UUID | None,
    lane: Lane | None,
    file_ids: list[UUID] | None,
    storage: Storage | None,
    model: str | None,
    spoken: bool,
) -> AsyncGenerator[Event]:
    """``stream_reply`` once the conversation is ours."""
    org_id, conversation_id = hold.org_id, hold.conversation_id
    check_choice(settings, model)
    turn = await _turn_input(
        db,
        org_id=org_id,
        conversation_id=conversation_id,
        content=content,
        replace_last=replace_last,
        file_ids=file_ids or [],
    )
    conversation, content = turn.conversation, turn.content
    recent = unblocked(turn.recent)
    history = window(recent)
    speaker = _speaker(llm, settings, conversation, model, spoken=spoken)
    caps = speaker.capabilities(PROMPT_VERSION)
    seen = await files.view(storage, turn.files, turn.own, caps)
    prompt = await build_prompt(
        db,
        conversation,
        history,
        len(recent) - len(history),
        content,
        language,
        settings,
        {
            i: st[0]
            for i, st in (
                await actions.states(db, org_id=org_id, conversation_id=conversation_id)
            ).items()
        },
        seen,
        {i: [f.name for f in fs] for i, fs in files.by_message(turn.files).items()},
    )
    if spoken:
        prompt = replace(prompt, system=prompt.system + SPOKEN_OVERLAY)
    tools, tool_ctx, web = _turn_tools(
        db, llm, settings, prompt, conversation, language,
        user_id=user_id, lane=lane, message=content, seen=seen, caps=caps, history=history,
        storage=storage,
    )  # fmt: skip
    degraded: list[str] = []
    if settings.coach_job_focus and not web and prompt.job_attached:
        degraded.append("web_unavailable")  # said to the user, never a silent gap
    if seen.missing:
        degraded.append("file_not_shown")
    if turn.hidden:
        degraded.append("sensitive_hidden")
    state = _TurnState(
        degraded=degraded,
        read_untrusted=_read_untrusted(turn.files, prompt, history),
        proposals=hold.cards,
        made=hold.made,
    )
    if spoken:
        # never "low": the fast model then skips its thinking at times and says it aloud instead
        state.effort = "medium"
    elif settings.answer_effort_auto:
        state.effort = effort_of(content, files=bool(turn.own))
    async with aclosing(
        _answer(
            llm, speaker, settings, prompt, tools, tool_ctx, state, content, language
        )
    ) as events:
        async for event in events:
            yield event
    async with aclosing(
        _store_reply(
            db,
            speaker,
            prompt,
            state,
            hold=hold,
            content=content,
            replaced=turn.replaced,
            own=[f.id for f in turn.own],
        )
    ) as events:
        async for event in events:
            yield event


def _read_untrusted(
    sent: list[ChatFile], prompt: Prompt, history: list[Message]
) -> bool:
    """Outsiders' text reached the model (a job ad, web results earlier in the chat, a file, a tool
    this turn): what it proposes after that is marked untrusted on its card (``actions.propose``)."""
    outside = bool(sent) or bool(prompt.team and prompt.team.last)
    # a report (ADR 0090) carries what a run read from outsiders
    reported = any(
        ((m.meta or {}).get("inbox") or {}).get("kind") == "report" for m in history
    )
    return (outside or reported) or any(
        s.get("untrusted")
        or ((t := tools_module.tool_of(s.get("tool", ""))) is not None and t.untrusted)
        for m in history
        for s in (m.meta or {}).get("steps", [])
    )


def _speaker(
    llm: LLMGateway,
    settings: Settings,
    conversation: Conversation,
    model: str | None,
    *,
    spoken: bool,
) -> LLMGateway:
    """Who talks: the model the person picked, else a fast one when the answer is heard (ADR 0093),
    else in the chief's chat its own (ADR 0090)."""
    picked = with_model(llm, settings, PROMPT_VERSION, model)
    own = settings.agents.get("talk" if spoken else "chief")
    if (
        picked is llm
        and own is not None
        and isinstance(llm, RoutingGateway)
        and (spoken or is_chief(settings, conversation))
    ):
        return llm.with_model(PROMPT_VERSION, own)
    return picked


@dataclass
class _TurnInput:
    conversation: Conversation
    recent: list[Message]
    replaced: list[Message]  # the pair being regenerated
    content: str
    files: list[ChatFile]  # every file the chat has shown, this message's included
    own: list[ChatFile]  # this message's
    hidden: bool  # a card number or a password was taken out of it (ADR 0092)


async def _turn_input(
    db: AsyncSession,
    *,
    org_id: UUID,
    conversation_id: UUID,
    content: str | None,
    replace_last: bool,
    file_ids: list[UUID],
) -> _TurnInput:
    """What the turn answers and with what, refused early."""
    conversation = await get_conversation(
        db, org_id=org_id, conversation_id=conversation_id
    )
    recent = await repository.recent_messages(
        db,
        org_id=org_id,
        conversation_id=conversation_id,
        limit=HISTORY_MAX_MESSAGES + 2,
    )
    replaced: list[Message] = []
    if replace_last:
        if len(recent) < 2 or [m.role for m in recent[-2:]] != ["user", "assistant"]:
            raise ValidationFailed("There is no reply to regenerate.")
        replaced = recent[-2:]
        recent = recent[:-2]
        content = replaced[0].content
    every, own = await files.for_turn(
        db,
        files.Home(org_id, conversation_id),
        file_ids=file_ids,
        resent=replaced[0].id if replaced else None,
    )
    if replaced:  # what the reply being replaced had made goes with it
        every = [f for f in every if f.sent_with != replaced[1].id]
    content = (content or "").strip()
    if (not content and not own) or len(content) > MAX_MESSAGE_CHARS:
        raise ValidationFailed(
            f"A message must be 1 to {MAX_MESSAGE_CHARS} characters."
        )
    safe = hide(content)  # neither the model nor the database gets the rest
    return _TurnInput(
        conversation, recent, replaced, safe, every, own, hidden=safe != content
    )


def _turn_tools(
    db: AsyncSession,
    llm: LLMGateway,
    settings: Settings,
    prompt: Prompt,
    conversation: Conversation,
    language: Language,
    *,
    user_id: UUID | None,
    lane: Lane | None,
    message: str,
    seen: files.View,
    caps: BackendCapabilities,
    history: list[Message],
    storage: Storage | None,
) -> tuple[list[ToolSpec], tools_module.ToolContext, bool]:
    """(tools offered this turn, their context, whether web grounding is available)."""
    # ``caps``: the model that talks; the tools keep their own (``llm``)
    web = llm.capabilities(PROMPT_VERSION).web_grounding
    tools = (
        tools_module.specs(
            prompt.tools,
            settings,
            job_attached=prompt.job_attached,
            function_calling=caps.function_calling,
            web=web,
        )
        if settings.coach_job_focus
        else []
    )
    if prompt.team and lane and settings.coach_job_focus and caps.function_calling:
        tools = [*flow_chat.specs(prompt.team), *tools]
    if seen.more and settings.coach_job_focus and caps.function_calling:
        tools.append(files.read_spec(seen))
    if storage and settings.coach_job_focus and caps.function_calling:
        if conversation.agent_id is None:
            # in its place, so a turn stays within MAX_TOOLS (AP-01): it is set up once, and in Automate too
            tools = [t for t in tools if t.name != "set_up_job_hunter"]
        tools.append(made_files.SPEC)
    tool_ctx = tools_module.ToolContext(
        db=db,
        llm=llm,
        org_id=conversation.org_id,
        user_id=user_id,
        job_id=prompt.job_id,
        profile=prompt.profile,
        feature=PROMPT_VERSION,
        conversation_id=conversation.id,
        job_title=prompt.job_title,
        language=language,
        team=prompt.team,
        lane=lane,
        message=message,
        files=seen,
        scope=tuple(conversation.scope or ()),
        storage=storage,
        given=addresses(
            "\n".join([message, *(m.content for m in history if m.role == "user")])
        ),
    )
    return tools, tool_ctx, web


async def _rounds(
    llm: LLMGateway,
    settings: Settings,
    prompt: Prompt,
    tools: list[ToolSpec],
    tool_ctx: tools_module.ToolContext,
    state: _TurnState,
) -> AsyncGenerator[Event]:
    """Model call, tool calls, model call... until the model answers without calling a tool."""
    turns: list[Turn] = [UserTurn(prompt.text, tuple(tool_ctx.files.parts))]
    deadline = time.monotonic() + settings.coach_turn_timeout_s
    choice = [t for t in tools if t.name in flow_chat.CHOICE]
    # a flow's lead must choose who works first (ADR 0071); the chief is not made to
    team = tool_ctx.team
    lead = team is not None and team.flow_id is not None
    state.choosing = lead and flow_chat.ASK in {t.name for t in choice}
    while True:
        state.pending = None
        offered = choice if state.choosing else tools
        async with aclosing(_model_round(llm, prompt, turns, offered, state)) as events:
            async for event in events:
                yield event
        pending = state.pending
        # past the step limit or the deadline, calls are ignored even if a backend still sends them
        if pending is None or not state.allow:
            break
        state.rounds += 1
        results: list[ToolResult] = []
        async with aclosing(
            _run_calls(pending.calls, offered, tool_ctx, state, results)
        ) as events:
            async for event in events:
                yield event
        turns += [ToolCallTurn(pending.calls, pending.raw), ToolResultTurn(results)]
        if state.rounds >= settings.coach_max_steps:
            state.allow = False
            state.degraded.append("step_limit")
            yield "notice", {"code": "step_limit"}
        elif time.monotonic() > deadline:
            state.allow = False
            state.degraded.append("turn_timeout")
            yield "notice", {"code": "turn_timeout"}


async def _model_round(
    llm: LLMGateway,
    prompt: Prompt,
    turns: list[Turn],
    tools: list[ToolSpec],
    state: _TurnState,
) -> AsyncGenerator[Event]:
    """One model call: its text streamed out, its tool calls (if any) left in ``state.pending``."""
    between = True  # no text yet from this call
    # aclosing: if the client disconnects and this generator is closed, the gateway's stream
    # is closed *now* (it records the call's outcome in its ``finally``).
    async with aclosing(
        _converse(
            llm,
            system=prompt.system,
            turns=turns,
            tools=tools,
            feature=PROMPT_VERSION,
            model="smart",
            allow_tools=state.allow,
            must_call=state.choosing and state.allow,
            continuation=state.rounds > 0,
            **({"effort": state.effort} if state.effort else {}),
        )
    ) as events:
        async for event in events:
            if not state.started:  # first model output: no refusal can happen any more
                state.started = True
                yield "context", prompt.counts
                for code in state.degraded:
                    yield "notice", {"code": code}
            if isinstance(event, TextDelta):
                text = event.text
                if between and state.texts and not state.texts[-1].endswith("\n"):
                    text = f"\n\n{text}"  # what was said before a tool ran stands apart
                between = False
                state.texts.append(text)
                yield "token", {"text": text}
            elif isinstance(event, ThoughtDelta):
                state.thoughts.append(event.text)
                yield "thought", {"text": event.text}
            elif isinstance(event, Usage):
                state.used = [
                    a + b
                    for a, b in zip(
                        state.used, (event.input, event.output, event.thinking)
                    )
                ]
            elif isinstance(event, ToolCalls):
                state.pending = event


async def _run_calls(
    calls: list[ToolCall],
    tools: list[ToolSpec],
    tool_ctx: tools_module.ToolContext,
    state: _TurnState,
    results: list[ToolResult],
) -> AsyncGenerator[Event]:
    """Run one round's tool calls in order, each answered in ``results``, with step events. The
    agents of a flow asked in the same round start together (``_start_asks``)."""
    started = _start_asks(calls, tools, tool_ctx, state)
    try:
        async with aclosing(
            _answer_calls(calls, started, tools, tool_ctx, state, results)
        ) as events:
            async for event in events:
                yield event
    finally:
        for task in started.values():
            task.cancel()  # the turn ended early: no agent goes on alone


def _start_asks(
    calls: list[ToolCall],
    tools: list[ToolSpec],
    ctx: tools_module.ToolContext,
    state: _TurnState,
) -> dict[int, asyncio.Task[flow_chat.Asked]]:
    """The round's ``ask_agent`` calls within the turn's budget, each running from now on."""
    started: dict[int, asyncio.Task[flow_chat.Asked]] = {}
    if (
        ctx.team is None
        or ctx.lane is None
        or flow_chat.ASK not in {t.name for t in tools}
    ):
        return started
    for n, call in enumerate(calls[:MAX_CALLS_PER_ROUND]):
        if call.name != flow_chat.ASK or state.asks >= flow_chat.MAX_ASKS:
            continue
        state.asks += 1
        state.choosing = False
        started[n] = asyncio.create_task(
            flow_chat.ask(
                ctx.lane, ctx.team, call, given=ctx.message, files=ctx.files.excerpts,
                org_id=ctx.org_id, user_id=ctx.user_id, job_id=ctx.job_id, scope=ctx.scope,
            )
        )  # fmt: skip
    return started


def _step_event(
    step_id: str,
    call: ToolCall,
    label: str,
    status: str,
    ctx: tools_module.ToolContext,
) -> Event:
    data: dict[str, Any] = {
        "id": step_id,
        "tool": call.name,
        "label": label,
        "status": status,
    }
    if ctx.team is not None and call.name == flow_chat.ASK:
        expert, why = flow_chat.expert_of(ctx.team, call)
        if expert is not None:
            data |= {
                "agent_id": str(expert.agent_id),
                "agent": expert.name,
                "why": why,
            }
    return "step", data


async def _answer_calls(
    calls: list[ToolCall],
    started: dict[int, asyncio.Task[flow_chat.Asked]],
    tools: list[ToolSpec],
    tool_ctx: tools_module.ToolContext,
    state: _TurnState,
    results: list[ToolResult],
) -> AsyncGenerator[Event]:
    for n in started:  # they work at the same time: all shown at once
        label = tools_module.label_for(flow_chat.ASK, {})
        yield _step_event(f"{state.rounds}.{n}", calls[n], label, "running", tool_ctx)
    for n, call in enumerate(calls):
        step_id = f"{state.rounds}.{n}"
        if n >= MAX_CALLS_PER_ROUND:  # every parallel call is answered, few are run
            results.append(ToolResult(call.name, {"error": "too_many_calls"}))
            continue
        label = tools_module.label_for(call.name, call.args)
        if n not in started:
            yield _step_event(step_id, call, label, "running", tool_ctx)
        t0 = time.monotonic()
        tool = tools_module.tool_of(call.name)
        # never the model's own text
        known = {*flow_chat.CHOICE, files.READ, tools_module.MAKE}
        ours = call.name if call.name in known else "unknown"
        logged = tool.id if tool is not None else ours
        try:
            if n in started:
                run = _asked(await started[n], label)
            else:
                run = await _run_tool(call, tool, label, tools, tool_ctx, state)
        except Exception as exc:  # noqa: BLE001  (a tool must never crash the chat)
            logger.warning(
                "coach tool failed",
                extra={"tool": logged, "error_type": type(exc).__name__},
            )
            run = tools_module.refused("tool_failed", label)
            state.degraded.append(
                "web_failed" if call.name == "web_research" else "tool_error"
            )
            yield "notice", {"code": state.degraded[-1]}
        ms = int((time.monotonic() - t0) * 1000)
        code = None if run.ok else run.result.get("error")  # a fixed code of ours
        logger.info(
            "coach tool", extra={"tool": logged, "ms": ms, "ok": run.ok, "code": code}
        )
        status: Literal["done", "error"] = "done" if run.ok else "error"
        state.steps.append(_step_meta(call.name, status, ms, run.asked))
        yield _step_event(step_id, call, label, status, tool_ctx)
        _keep_findings(run, tool, state)
        if run.proposal is not None:
            yield (
                "proposal",
                run.proposal.model_dump(mode="json", exclude={"status", "code"}),
            )
        _number_sources(run, state)
        state.queries.extend(q for q in run.queries if q not in state.queries)
        state.suggestions = run.suggestions_html or state.suggestions
        results.append(ToolResult(call.name, run.result))


_MARK = re.compile(r"\[(\d{1,2})\]")


def _number_sources(run: tools_module.ToolRun, state: _TurnState) -> None:
    """One numbering for the whole reply: a second search's [1] becomes the number its source has in
    the list the person sees. A mark whose source is not kept is dropped."""
    for source in run.sources:
        state.sources.setdefault(source.uri, source)
    place = {uri: n for n, uri in enumerate(state.sources, 1)}
    if run.asked is not None or not run.sources:
        return  # an agent's report keeps its own words
    numbers = {i: place[s.uri] for i, s in enumerate(run.sources, 1)}
    if isinstance(found := run.result.get("web_result"), str):
        run.result["web_result"] = _MARK.sub(
            lambda m: f"[{numbers[int(m[1])]}]" if int(m[1]) in numbers else "", found
        )
    run.result["sources"] = [
        {"n": numbers[i], "title": s.title} | ({"page": s.page} if s.page else {})
        for i, s in enumerate(run.sources, 1)
    ]


def _asked(got: flow_chat.Asked, label: str) -> tools_module.ToolRun:
    return tools_module.ToolRun(
        got.result, label, ok=got.ok, sources=got.sources,
        suggestions_html=got.suggestions, asked=got,
    )  # fmt: skip


def _step_meta(
    name: str,
    status: Literal["done", "error"],
    ms: int,
    asked: flow_chat.Asked | None,
) -> StepMeta:
    meta = StepMeta(tool=name, status=status, ms=ms)
    if asked is not None and asked.expert is not None:
        meta.agent_id, meta.agent = asked.expert.agent_id, asked.expert.name
        meta.why, meta.untrusted = asked.why, asked.untrusted
    return meta


def _keep_findings(
    run: tools_module.ToolRun, tool: Tool | None, state: _TurnState
) -> None:
    """What the final check may quote (a flow's chat): what agents read and said, and what the
    lead itself read with a tool."""
    if run.asked is not None:
        state.findings += run.asked.findings
        state.read_untrusted |= run.asked.untrusted
    elif run.ok and run.proposal is None and tool is not None:
        text = "\n".join(v for v in run.result.values() if isinstance(v, str))
        state.findings.append(flow_chat.found(get_settings().app_name, tool.id, text))


async def _check(
    llm: LLMGateway, prompt: Prompt, request: str, state: _TurnState
) -> AsyncGenerator[Event]:
    """After a flow's agents answered: where each statement of the reply comes from (ADR 0070)."""
    reply = "".join(state.texts).strip()
    if prompt.team is None or not reply or not state.findings or not state.asks:
        return
    step = {"id": "check", "tool": flow_chat.CHECKED, "label": "Checking the answer"}
    yield "step", {**step, "status": "running"}
    own = [
        # never the request: a question would back its own claim
        *(flow_chat.Finding("", "source", text) for text in prompt.known),
        flow_chat.Finding(get_settings().app_name, "agent", prompt.fit_report),
        flow_chat.Finding(prompt.team.name, "agent", prompt.team.last),
    ]
    t0 = time.monotonic()
    state.check = await flow_chat.check(
        llm, request=request, reply=reply, findings=[*own, *state.findings]
    )
    status: Literal["done", "error"] = "done" if state.check else "error"
    ms = int((time.monotonic() - t0) * 1000)
    state.steps.append(StepMeta(tool=flow_chat.CHECKED, status=status, ms=ms))
    yield "step", {**step, "status": status}
    if state.check is None:
        state.degraded.append("check_failed")
        yield "notice", {"code": "check_failed"}
    else:
        yield "check", state.check.model_dump(mode="json")


async def _run_tool(
    call: ToolCall,
    tool: Tool | None,
    label: str,
    tools: list[ToolSpec],
    tool_ctx: tools_module.ToolContext,
    state: _TurnState,
) -> tools_module.ToolRun:
    """One tool call, unless it is unknown or over budget. A write, capped or AI-spending tool is
    only proposed: the user confirms its card (ADR 0042)."""
    if (
        call.name == flow_chat.ASK
    ):  # not started: past the turn's budget, or not a flow's chat
        hint = "Answer with what you have."
        return tools_module.ToolRun(
            {"error": "ask_limit", "hint": hint}, label, ok=False
        )
    if call.name == flow_chat.DIRECT and tool_ctx.team is not None:
        if call.args.get("reason") not in flow_chat.REASONS:
            hint = "Ask the closest agent."
            return tools_module.ToolRun(
                {"error": "invalid_arguments", "hint": hint}, label, ok=False
            )
        state.choosing = False
        return tools_module.ToolRun({"ok": True, "next": "Answer now."}, label)
    if call.name == flow_chat.RUN and tool_ctx.team and tool_ctx.team.flow_id:
        state.choosing = False
        call, tool = flow_chat.run_call(call), tools_module.tool_of("run_routine")
        tools = [*tools, ToolSpec(call.name, "", {})]
    if call.name == files.READ and tool_ctx.files.more:
        got = files.read_more(tool_ctx.files, call.args)
        text = "\n".join([str(got.get("text", "")), *got.get("passages", [])])
        state.findings.append(flow_chat.Finding("", "source", text))
        return tools_module.ToolRun(got, label, ok="error" not in got)
    if call.name == tools_module.MAKE and made_files.SPEC in tools:
        return await asyncio.wait_for(
            made_files.make(call.args, label, tool_ctx, state.made), TOOL_TIMEOUT_S
        )
    if tool is None or call.name not in {t.name for t in tools}:
        return tools_module.refused("unknown_tool", label)
    if tools_module.proposed(tool):
        return await actions.propose(
            call,
            tool,
            label,
            tool_ctx,
            state.proposals,
            read_untrusted=state.read_untrusted,
        )
    searching = (
        call.name == "web_research" and not str(call.args.get("url") or "").strip()
    )
    if searching and state.searches >= MAX_WEB_SEARCHES_PER_TURN:
        return tools_module.ToolRun(
            {
                "error": "research_limit",
                "hint": "Answer with what you found.",
            },
            label,
            ok=False,
        )
    state.searches += searching
    # reading the job in focus again adds no new outsider (it is already in the prompt)
    state.read_untrusted |= tool.untrusted and tool.id != "job_lookup"
    return await asyncio.wait_for(
        tools_module.run(call.name, call.args, tool_ctx), TOOL_TIMEOUT_S
    )


async def _store_reply(
    db: AsyncSession,
    llm: LLMGateway,
    prompt: Prompt,
    state: _TurnState,
    *,
    hold: turns.Hold,
    content: str,
    replaced: list[Message],
    own: list[UUID],
) -> AsyncGenerator[Event]:
    """Citations and suggestions out, then the turn stored (only now: a failed one is resent)."""
    reply = "".join(state.texts).strip()
    if not reply:
        raise UpstreamUnavailable(
            "The AI provider returned an empty response.", code="ai_response_invalid"
        )
    sources = state.sources
    if sources:
        yield (
            "citations",
            {
                "items": [
                    Citation(**asdict(s)).model_dump(mode="json")
                    for s in sources.values()
                ]
            },
        )
    if state.suggestions:
        yield "suggestions", {"html": state.suggestions}
    used = state.used
    meta = MessageMeta(
        prompt_version=PROMPT_VERSION,
        # the guardrail's own words are no model's, so they cannot be rated
        model=""
        if BLOCKED in state.degraded
        else llm.model_name("smart", PROMPT_VERSION),
        job_ref=prompt.job_ref,
        context=prompt.counts,
        steps=state.steps,
        thought="".join(state.thoughts).strip()[:THOUGHT_MAX],
        usage=TokenUse(input=used[0], output=used[1], thinking=used[2])
        if any(used)
        else None,
        citations=[Citation(**asdict(s)) for s in sources.values()],
        queries=state.queries,
        search_suggestions_html=state.suggestions,
        degraded=list(dict.fromkeys(state.degraded)),
        actions=state.proposals,
        check=state.check,
    )
    if meta.usage:
        yield "usage", meta.usage.model_dump()
    org_id, conversation_id = hold.org_id, hold.conversation_id
    await turns.check(db, hold, lock=True)
    if replaced:
        await actions.drop_pending(db, org_id=org_id, metas=[m.meta for m in replaced])
        removed = await repository.delete_messages(
            db, org_id=org_id, message_ids=[m.id for m in replaced]
        )
        if removed != len(replaced):  # another regenerate got there first
            raise ValidationFailed("This reply was already regenerated.")
    stored = await repository.add_turn(
        db,
        org_id=org_id,
        conversation_id=conversation_id,
        user_text=content,
        assistant_text=reply,
        assistant_meta=meta.model_dump(mode="json"),
    )
    # a regenerated message's files were let go with it, above
    for ids, message in ((own, stored[0]), (state.made, stored[1])):
        if ids:
            await files.attach(
                db,
                files.Home(org_id, conversation_id),
                file_ids=ids,
                message_id=message.id,
            )
    await db.commit()
    yield "done", {"message_id": str(stored[1].id)}


async def export_data(
    db: AsyncSession, *, org_id: UUID
) -> dict[str, list[dict[str, Any]]]:
    """Transcripts included: coach conversations are the user's data (ADR 0016)."""
    return {
        "coach_conversations": rows_as_dicts(
            await repository.all_conversations(db, org_id=org_id)
        ),
        "coach_messages": rows_as_dicts(
            await repository.all_messages(db, org_id=org_id)
        ),
        "answer_ratings": rows_as_dicts(await ratings.all_for_org(db, org_id=org_id)),
        "coach_actions": rows_as_dicts(await repository.all_actions(db, org_id=org_id)),
        "chat_files": rows_as_dicts(
            await files_repository.all_for_org(db, org_id=org_id)
        ),
    }


async def chats_between(
    db: AsyncSession, *, org_id: UUID, start: datetime, end: datetime
) -> list[tuple[UUID, str, datetime]]:
    return await repository.chats_between(db, org_id=org_id, start=start, end=end)
