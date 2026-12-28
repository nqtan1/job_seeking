"""The Assistant hands a big request to a Work (``start_work``): proposed on a card in the chat, begun
once the person confirms it. Chat only: a flow must not start one from what a page said."""

from recruitai.config import get_settings
from recruitai.core.tools import Call, Cap, Tool, ToolFailed, one_line, register
from recruitai.modules.work import service
from recruitai.modules.work.schemas import MESSAGE_CHARS

TITLE_CHARS = 120


def work_args(values: dict[str, str]) -> dict[str, str]:
    """What the card shows and the handler uses: the title in one line, the whole request, and the
    most it may use."""
    settings = get_settings()
    return {
        "title": one_line(values["title"])[:TITLE_CHARS],
        "request": values["request"][:MESSAGE_CHARS],
        "ai_max": str(settings.session_max_ai_uses),
        "minutes": str(settings.session_max_minutes),
    }


async def _start_work(c: Call) -> dict[str, str]:
    if c.user_id is None:
        raise ToolFailed()
    work = await service.create_work(
        c.db, org_id=c.org_id, user_id=c.user_id, title=c.get("title"), group=None,
        message=c.get("request"),
    )  # fmt: skip
    return {"work_id": str(work.id)}


register(
    Tool(
        "start_work",
        "core",
        (("title", True), ("request", True)),
        ("work_id",),
        description="Hand over a big request to be done now, once, in the background: research "
        "from several sources, a comparison, a report, a decision to prepare, several questions "
        "that belong together. A Work makes its own to-do list, may use several agents and up to "
        "20 minutes, and tells the user when the answer is ready. Not for a question you can "
        "answer well here with a few searches, nor for something to repeat.",
        hints={
            "title": "A few words that name the work, in the user's language.",
            "request": "The whole request in the user's language, understandable on its own: the "
            "Work does not see this chat. Keep every part and constraint they gave, the facts "
            "from this chat that matter, the web addresses they wrote, and what the answer must "
            "look like.",
        },
        effect="write",
        cap=Cap(20),
        chat=True,
        chat_only=True,
        flag="chief_enabled",
    ),
    _start_work,
)
