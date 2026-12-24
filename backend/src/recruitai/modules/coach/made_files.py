"""An agent hands over a text as a PDF or a Word file (ADR 0084): the chat's with ``make_file``, a work's with
its final answer (``work.loop``). No card to confirm: it only adds a file to this chat or work, at the
person's request. The file goes with the reply (``files.attach``), so it is listed, read again later and
deleted like the files the person sends."""

import asyncio
from typing import Any, get_args
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.gateway import ToolSpec
from recruitai.core.errors import ValidationFailed
from recruitai.core.filenames import safe_filename
from recruitai.core.storage import Storage
from recruitai.modules.coach import files
from recruitai.modules.coach.models import ChatFile
from recruitai.modules.coach.tools import MAKE, ToolContext, ToolRun
from recruitai.modules.documents import textfile

MAX_PER_REPLY = 4
BOTH = "both"
_FORMATS: tuple[textfile.Format, ...] = get_args(textfile.Format)

SPEC = ToolSpec(
    MAKE,
    "Make a PDF or a Word file the user can open and download, when they ask for a file, a PDF, a Word "
    "document, or something to print or send. The file appears under your reply by itself.",
    {
        "type": "object",
        "properties": {
            "title": {
                "type": "string",
                "description": "The file's name, without extension, in the language of the text.",
            },
            "content": {
                "type": "string",
                "description": "The whole document in Markdown, finished, starting with '# ' and its "
                "title. Take in everything agreed in the conversation. No comments to the user.",
            },
            "format": {
                "type": "string",
                "enum": [*_FORMATS, BOTH],
                "description": "pdf unless they ask for Word or want to edit it.",
            },
        },
        "required": ["title", "content", "format"],
    },
)


def _refused(code: str, hint: str, label: str) -> ToolRun:
    return ToolRun({"error": code, "hint": hint}, label, ok=False)


async def keep(
    db: AsyncSession,
    storage: Storage,
    home: files.Home,
    content: str,
    fmt: textfile.Format,
    *,
    title: str,
) -> ChatFile:
    """The file, kept but not yet with a message. ``ValidationFailed`` says why it cannot be made."""
    data = await asyncio.to_thread(textfile.render, content, fmt, title=title)
    name = safe_filename(title, ext=fmt)
    return await files.save(db, storage, home, data=data, filename=name, text=content)


async def make(
    args: dict[str, Any], label: str, ctx: ToolContext, made: list[UUID]
) -> ToolRun:
    """Adds the ids of the new files to ``made``: the reply takes them once it is stored."""
    asked = args.get("format")
    formats = _FORMATS if asked == BOTH else tuple(f for f in _FORMATS if f == asked)
    title = str(args.get("title") or "").strip()
    content = str(args.get("content") or "").strip()
    if ctx.storage is None or not formats or not title or not content:
        return _refused(
            "invalid_arguments",
            "Give title, content and format (pdf, docx, both).",
            label,
        )
    if len(made) + len(formats) > MAX_PER_REPLY:
        return _refused("file_limit", "Enough files for one reply: answer now.", label)
    home = files.Home(ctx.org_id, ctx.conversation_id)
    names: list[str] = []
    try:
        for fmt in formats:
            file = await keep(ctx.db, ctx.storage, home, content, fmt, title=title)
            made.append(file.id)
            names.append(file.name)
    except ValidationFailed as exc:  # a fixed sentence of ours, that says what to do
        await ctx.db.commit()  # frees the locks of ``save``: the model is called next
        return _refused(exc.code, exc.detail, label)
    return ToolRun(
        {
            "files": names,
            "next": "The file is shown under your reply. Say in a sentence or two what it holds and what "
            "they can ask to change. Do not repeat its text and give no link.",
        },
        label,
    )
