"""A stand-in for the genai client's two voice calls (ADR 0091)."""

import asyncio
from types import SimpleNamespace
from typing import Any

from google.genai import types


def sound_chunk(
    data: bytes, *, out: int | None = None
) -> types.GenerateContentResponse:
    parts = [types.Part.from_bytes(data=data, mime_type="audio/l16")] if data else []
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(parts=parts))],
        usage_metadata=None
        if out is None
        else types.GenerateContentResponseUsageMetadata(
            prompt_token_count=4, candidates_token_count=out
        ),
    )


class StubVoice:
    """``heard``: what a recording says. ``chunks``: the sound of any text; an exception among
    them is raised where it stands."""

    def __init__(self, *, heard: str | None = "Hello", chunks: Any = ()) -> None:
        self.heard, self.chunks = heard, list(chunks)
        self.asked: list[dict[str, Any]] = []
        self.aio = SimpleNamespace(models=self)

    async def generate_content(self, **kwargs: Any) -> types.GenerateContentResponse:
        self.asked.append(kwargs)
        parts = [types.Part(text=self.heard)] if self.heard is not None else []
        return types.GenerateContentResponse(
            candidates=[types.Candidate(content=types.Content(parts=parts))],
            usage_metadata=types.GenerateContentResponseUsageMetadata(
                prompt_token_count=50, candidates_token_count=5
            ),
        )

    async def generate_content_stream(self, **kwargs: Any) -> Any:
        self.asked.append(kwargs)

        async def chunks() -> Any:
            for chunk in self.chunks:
                await asyncio.sleep(0)
                if isinstance(chunk, Exception):
                    raise chunk
                yield chunk

        return chunks()
