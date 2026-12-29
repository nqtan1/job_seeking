"""Make a long text fit a budget without cutting it blind (ADR 0067).

A text within its budget is returned as is: no model call, nothing lost. A longer one is condensed
by the model, chunk by chunk, to keep facts, figures, quotes and sources, and only if that fails (a
quota, an outage) it is cut with the middle left out, never just the end, and the cut is marked."""

import logging

from pydantic import BaseModel, Field

from recruitai.ai.gateway import LLMGateway, TextPart, generate_retrying_invalid
from recruitai.ai.prompts.condense import FEATURE, MESSAGE, SYSTEM
from recruitai.ai.text import fence
from recruitai.core.errors import AppError

logger = logging.getLogger(__name__)

CHUNK = 20_000  # characters one model call reads
MAX_CHUNKS = (
    8  # past this the text is cut first: the cost of one condensing stays bounded
)


class Condensed(BaseModel):
    text: str = Field(max_length=CHUNK)


def cut(text: str, budget: int) -> str:
    """The start and the end of the text with a marker for what is left out between them."""
    if len(text) <= budget:
        return text
    mark = f"\n[… {len(text) - budget} characters left out …]\n"
    room = max(budget - len(mark), 0)
    return text[: room * 2 // 3] + mark + text[len(text) - room // 3 :]


def _chunks(text: str) -> list[str]:
    """Pieces of at most ``CHUNK`` characters, cut at a paragraph or line end where one is near."""
    out = []
    while text:
        piece = text[:CHUNK]
        if len(text) > CHUNK:
            at = max(piece.rfind("\n\n"), piece.rfind("\n"))
            piece = piece[: at + 1] if at > CHUNK // 2 else piece
        out.append(piece)
        text = text[len(piece) :]
    return out


async def _condense(llm: LLMGateway, text: str, target: int, purpose: str) -> str:
    message = MESSAGE.format(target=target, purpose=purpose, text=fence(text))
    got = await generate_retrying_invalid(
        llm, schema=Condensed, system=SYSTEM, parts=[TextPart(message)], feature=FEATURE
    )
    return got.text.strip()


def condensing_calls(text: str, budget: int) -> int:
    """About how many model calls ``fit`` makes for this text (0 when it fits): for a caller with a
    budget of calls. The last pass over a still-long text is not foreseen."""
    return 0 if len(text) <= budget else len(_chunks(cut(text, CHUNK * MAX_CHUNKS)))


async def fit(llm: LLMGateway, text: str, *, budget: int, purpose: str) -> str:
    """``text`` within ``budget`` characters. ``purpose`` says what it is and what it is for, in a
    few words ("the answer a reviewer will check"), so the model knows what matters."""
    if len(text) <= budget:
        return text
    try:
        pieces = _chunks(cut(text, CHUNK * MAX_CHUNKS))
        share = max(budget // len(pieces), 400)
        parts = [await _condense(llm, p, share, purpose) for p in pieces]
        joined = "\n\n".join(p for p in parts if p)
        if len(joined) > budget:  # still long: one more pass over the whole
            joined = await _condense(llm, cut(joined, CHUNK), budget, purpose)
    except AppError:
        logger.warning("condense failed", extra={"chars": len(text)})
        return cut(text, budget)
    return cut(joined, budget) if joined else cut(text, budget)
