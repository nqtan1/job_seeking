"""The token meter (ADR 0068): provider-neutral, no SDK and no database.

An adapter (``ai/gemini.py``, ``ai/qwen.py``, the next one) tells a ``Meter`` what the provider
counted, in one shape: ``input`` is the whole billed prompt, ``cached`` the part of it served from a
cache, ``output`` everything generated, reasoning included. Limits and weights read only that.
"""

import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from recruitai.ai.gateway import (
    FilePart,
    Part,
    TextPart,
    ToolCallTurn,
    ToolSpec,
    Turn,
    UserTurn,
)
from recruitai.config import TokenWeights

# Used only when a provider counts nothing. ponytail: a byte heuristic and a flat figure per file
# (a page or an image), a real tokenizer per model if estimated rows ever weigh on the totals.
BYTES_PER_TOKEN = 4
FILE_TOKENS = 1_000


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text.encode()) / BYTES_PER_TOKEN)


def estimate_prompt(
    system: str, items: Sequence[Part | Turn | str], tools: Sequence[ToolSpec] = ()
) -> int:
    texts = [system] + [f"{t.name}{t.description}{t.parameters}" for t in tools]
    files = 0
    for item in items:
        if isinstance(item, str):
            texts.append(item)
        elif isinstance(item, TextPart):
            texts.append(item.text)
        elif isinstance(item, UserTurn):
            texts += [
                item.text,
                *(p.text for p in item.parts if isinstance(p, TextPart)),
            ]
            files += sum(p.pages for p in item.parts if isinstance(p, FilePart))
        elif isinstance(item, FilePart):
            files += item.pages
        elif isinstance(item, ToolCallTurn):
            texts += [json.dumps(c.args, default=str) for c in item.calls]
        else:
            texts += [json.dumps(r.result, default=str) for r in item.results]
    return estimate_tokens("".join(texts)) + files * FILE_TOKENS


@dataclass
class Meter:
    """One model call's count. ``count`` takes the provider's running total (the last one wins);
    ``prompt_estimate`` and ``received`` are the fallback when it never says."""

    prompt_estimate: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cached_tokens: int = 0
    reported: bool = False
    # Known only from the answer when another service chose the model (ADR 0078).
    model: str | None = None
    # Ran on the person's own model server: recorded, weighs nothing.
    own: bool = False
    _reply: str = ""

    def count(self, *, input: int, output: int, cached: int = 0) -> None:
        self.input_tokens, self.output_tokens = input, output
        self.cached_tokens = min(cached, input)
        self.reported = True

    def received(self, text: str) -> None:
        self._reply += text

    def settle(self, *, ok: bool, left: bool = False) -> bool:
        """Fill what the provider did not say; True when any figure is an estimate. A call that
        failed before any reply costs nothing; one the caller ``left`` costs its prompt."""
        replied = estimate_tokens(self._reply)
        if not ok and not left and not self.reported and not replied:
            return False
        if not self.reported:
            self.input_tokens = self.input_tokens or self.prompt_estimate
            self.output_tokens = self.output_tokens or replied
            return True
        if not ok and replied > self.output_tokens:  # cut before the final count
            self.output_tokens = replied
            return True
        return False


def units(
    weights: Mapping[str, TokenWeights],
    model: str,
    *,
    input: int,
    output: int,
    cached: int = 0,
) -> int:
    """What one call weighs against a limit."""
    w = weights.get(model) or weights.get("default") or TokenWeights()
    cached_weight = w.input if w.cached_input is None else w.cached_input
    return math.ceil(
        (input - cached) * w.input + cached * cached_weight + output * w.output
    )
