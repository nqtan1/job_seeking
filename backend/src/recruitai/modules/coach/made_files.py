"""An agent hands over a text as a PDF or a Word file (ADR 0084): the chat's with ``make_file``, a work's with
its final answer (``work.loop``). No card to confirm: it only adds a file to this chat or work, at the
person's request. The file goes with the reply (``files.attach``), so it is listed, read again later and
deleted like the files the person sends.

A PDF is ready at once in a plain layout, then the worker typesets it with LaTeX (``typeset``, a second or two)
and puts it in the same place: the API has neither the compiler nor the memory. If that fails, the first stays."""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any, get_args
from uuid import UUID

import procrastinate
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai.blocks import plain
from recruitai.ai.gateway import ToolSpec
from recruitai.core.errors import ValidationFailed
from recruitai.core.filenames import safe_filename
from recruitai.core.storage import Storage
from recruitai.core.tasks import enqueue, mark_done, mark_failed
from recruitai.modules.coach import files, filetext
from recruitai.modules.coach import files_repository as repository
from recruitai.modules.coach.models import ChatFile
from recruitai.modules.coach.tools import MAKE, ToolContext, ToolRun
from recruitai.modules.documents import textfile, typeset
from recruitai.modules.letters.tasks import RenderError, check_tex_allowed, compile_tex

logger = logging.getLogger(__name__)

MAX_PER_REPLY = 4
TASK = "chatfile:typeset"  # registered by the worker (namespace "chatfile")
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
                "title. Formulas in LaTeX between $ (in a line) or $$ (on their own). "
                "Take in everything agreed in the conversation. No comments to the user.",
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
    commit: bool = True,
) -> ChatFile:
    """The file, kept but not yet with a message (``commit=False``: the caller commits both at once). ``ValidationFailed`` says why it cannot be made."""
    content = plain(content)  # a file draws no answer block
    data = await asyncio.to_thread(textfile.render, content, fmt, title=title)
    name = safe_filename(title, ext=fmt)
    file = await files.save(db, storage, home, data=data, filename=name, text=content)
    if fmt == "pdf":
        ids = {"org_id": str(home.org_id), "file_id": str(file.id)}
        await enqueue(db, task=TASK, org_id=home.org_id, kind=TASK, task_kwargs=ids)
        if commit:
            await db.commit()
    return file


async def typeset_file(
    db: AsyncSession,
    storage: Storage,
    *,
    org_id: UUID,
    file_id: UUID,
    compile_pdf: Callable[[str], Awaitable[bytes]] = compile_tex,
) -> None:
    """The PDF again, from the text it was made from. ``RenderError`` when LaTeX refuses it."""
    file = await repository.by_id(db, org_id=org_id, file_id=file_id)
    if file is None or not (owner := file.conversation_id or file.work_id):
        return  # removed meanwhile
    key, text = file.storage_key, file.text
    home = files.Home(org_id, owner, "chat" if file.conversation_id else "work")
    await db.commit()  # nothing held open while the compiler runs
    try:
        tex = await asyncio.to_thread(typeset.document, text)
        check_tex_allowed(tex)  # a second lock: nothing in it should ever need it
        pdf = await compile_pdf(tex)
    except RenderError as exc:
        if exc.code != "render_failed":
            raise
        # one formula LaTeX cannot read must not cost the layout: all of them as they were typed
        tex = await asyncio.to_thread(typeset.document, text, maths=False)
        pdf = await compile_pdf(tex)
    pages = (await asyncio.to_thread(filetext.read, pdf)).pages
    # a removal and this wait for each other: nothing is written for a file that is gone
    await repository.lock_home(db, home)
    if await repository.replace_content(
        db, org_id=org_id, file_id=file_id, data=pdf, pages=pages
    ):
        await storage.put(key, pdf, content_type=textfile.MIME["pdf"])
    await db.commit()


blueprint = procrastinate.Blueprint()


@blueprint.task(name="typeset")
async def typeset_task(task_run_id: str, org_id: str, file_id: str) -> None:
    from recruitai.worker import (  # the worker owns the resources
        session_factory,
        storage,
    )

    async with session_factory() as db:
        try:
            await typeset_file(db, storage, org_id=UUID(org_id), file_id=UUID(file_id))
        except Exception as exc:  # noqa: BLE001  (the plain PDF stays; ids and type only in the log)
            await db.rollback()
            code = exc.code if isinstance(exc, RenderError) else "render_failed"
            logger.warning(
                "typeset failed",
                extra={
                    "error_type": type(exc).__name__,
                    "code": code,
                    "task_run_id": task_run_id,
                },
            )
            await mark_failed(db, UUID(task_run_id), error_code=code)
            return
        await mark_done(db, UUID(task_run_id))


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
