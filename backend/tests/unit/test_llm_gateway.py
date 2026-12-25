"""ai/gateway.py: the LLMGateway protocol + FakeLLMGateway."""

from typing import Literal

import pytest
from pydantic import BaseModel, ValidationError

from recruitai.ai.gateway import FakeLLMGateway, LLMGateway, TextPart
from recruitai.modules.work.loop import Next


class Greeting(BaseModel):
    text: str


async def summarize_via_gateway(gateway: LLMGateway, name: str) -> Greeting:
    """A stand-in for a real service — the point is that it only knows the protocol,
    never a concrete backend."""
    return await gateway.generate(
        schema=Greeting,
        system="You write short greetings.",
        parts=[TextPart(text=f"Greet {name}")],
        feature="test_greeting",
    )


async def test_dummy_service_gets_the_queued_fixture():
    gateway = FakeLLMGateway()
    gateway.queue("test_greeting", Greeting(text="hi Ada"))

    result = await summarize_via_gateway(gateway, "Ada")

    assert result == Greeting(text="hi Ada")
    assert len(gateway.calls) == 1
    call = gateway.calls[0]
    assert call.feature == "test_greeting"
    assert call.model == "fast"
    assert call.parts == [TextPart(text="Greet Ada")]


async def test_missing_fixture_raises_loudly():
    gateway = FakeLLMGateway()
    with pytest.raises(AssertionError, match="no queued response"):
        await summarize_via_gateway(gateway, "Ada")


async def test_wrong_schema_fixture_raises_type_error():
    class OtherSchema(BaseModel):
        n: int

    gateway = FakeLLMGateway()
    gateway.queue("test_greeting", OtherSchema(n=1))

    with pytest.raises(TypeError):
        await summarize_via_gateway(gateway, "Ada")


async def test_queue_is_fifo_per_feature():
    gateway = FakeLLMGateway()
    gateway.queue("test_greeting", Greeting(text="first"))
    gateway.queue("test_greeting", Greeting(text="second"))

    first = await summarize_via_gateway(gateway, "x")
    second = await summarize_via_gateway(gateway, "x")

    assert (first.text, second.text) == ("first", "second")


def test_without_nul_removes_nul_characters_that_postgres_jsonb_cannot_store():
    from pydantic import BaseModel

    from recruitai.ai.gateway import without_nul

    class Out(BaseModel):
        text: str
        items: list[str]

    clean = Out(text="fine", items=["ok"])
    assert without_nul(clean) is clean  # nothing to remove: the same object, no rebuild

    dirty = Out(text="Bon\x00jour", items=["a\x00", "b"])
    assert without_nul(dirty) == Out(text="Bonjour", items=["a", "b"])


async def test_what_a_model_is_asked_to_fill_is_accepted_by_the_provider_and_says_something():
    """2026-12-25: an empty choice in ``Next`` made Vertex refuse every step of every work."""

    class Empty(BaseModel):
        kind: Literal["", "pdf"] = ""

    llm = FakeLLMGateway()
    llm.queue("x@1", Empty())
    with pytest.raises(AssertionError, match="empty choice"):
        await llm.generate(schema=Empty, system="", parts=[], feature="x@1")
    said = Next.model_validate({"done": True, "answer": "Hello", "file": ""})
    llm.queue("y@1", said)
    assert await llm.generate(schema=Next, system="", parts=[], feature="y@1") is said
    assert said.file is None and Next(done=False, tool="web_search").answer == ""
    with pytest.raises(ValidationError):
        Next(done=True, answer="  ")
    # what it may skip, it skips: a file to make with no text in it
    assert {"done", "answer"} <= set(Next.model_json_schema()["required"])
