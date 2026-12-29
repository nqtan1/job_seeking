"""ADR 0092: no model reads or writes cards, accounts, identity numbers, passwords or keys. All the
values below are the public test numbers of their issuers, or made up."""

import io
import time
from collections import Counter

import pytest
from fpdf import FPDF
from pydantic import BaseModel, Field

from recruitai.ai.gateway import (
    FakeLLMGateway,
    FilePart,
    GroundedAnswer,
    TextDelta,
    TextPart,
    ThoughtDelta,
    ToolCall,
    ToolCalls,
    ToolCallTurn,
    ToolResult,
    ToolResultTurn,
    Usage,
    UserTurn,
)
from recruitai.ai.routing import RoutingGateway
from recruitai.config import get_settings
from recruitai.core.errors import UpstreamUnavailable
from recruitai.core.sensitive import Stream, hide
from recruitai.modules.coach.guard import query_problem

CARD = "4111 1111 1111 1111"
IBAN = "FR14 2004 1010 0505 0001 3M02 606"
# split, so that secret scanners do not take this file for a leak
STRIPE = "sk_" + "live_" + "a1B2c3D4e5F6g7H8i9J0"
PEM = "-----BEGIN PRIVATE" + " KEY-----\n" + "MIIEvQIBADANBgkq\n" * 9
PEM += "abc=\n-----END PRIVATE" + " KEY-----"

HIDDEN = [
    (f"Pay with {CARD} 123 please", "Pay with [CARD_NUMBER] 123 please"),
    ("4111111111111111, exp 12/27", "[CARD_NUMBER], exp 12/27"),
    ("Order 5 5555-5555-5555-4444.", "Order 5 [CARD_NUMBER]."),
    ("amex 3782 822463 10005", "amex [CARD_NUMBER]"),
    ("4111  1111\n1111  1111", "[CARD_NUMBER]"),
    ("Số thẻ 9704 3600 0000 0000 123", "Số thẻ [CARD_NUMBER]"),
    ("CVV: 123", "CVV: [CARD_CODE]"),
    (f"IBAN {IBAN} MERCI", "IBAN [BANK_ACCOUNT] MERCI"),
    ("de89370400440532013000", "[BANK_ACCOUNT]"),
    ("STK 0071000123456 VCB", "STK [BANK_ACCOUNT] VCB"),
    ("sécu 2 55 08 14 168 025 38", "sécu [ID_NUMBER]"),
    ("255081416802538", "[ID_NUMBER]"),
    ("CCCD số: 001 099 012 345", "CCCD số: [ID_NUMBER]"),
    ("cccd của tôi là 001 099 012 346", "cccd của tôi là [ID_NUMBER]"),
    ("001099012345", "[ID_NUMBER]"),
    ("Passeport n° 12AB34567", "Passeport n° [ID_NUMBER]"),
    ("My password is hunter2!", "My password is [PASSWORD]"),
    ("Mật khẩu của tôi là: abc@123", "Mật khẩu của tôi là: [PASSWORD]"),
    ("mật khẩu Wi-Fi là 12345678", "mật khẩu Wi-Fi là [PASSWORD]"),
    ("login tan, pass：abcd1234", "login tan, pass：[PASSWORD]"),
    ("mã PIN của tôi là 4829", "mã PIN của tôi là [PASSWORD]"),
    ("Bearer abcdefghijklmnop1234567890", "[ACCESS_KEY]"),
    ("**Mot de passe :** `S3cret`", "**Mot de passe :** `[PASSWORD]`"),
    ('{"api_key": "zz-12345"}', '{"api_key": "[PASSWORD]"}'),
    ("postgres://app:s3cr3t@db/x", "postgres://app:[PASSWORD]@db/x"),
    (f"key {STRIPE}.", "key [ACCESS_KEY]."),
    (f"{PEM}\nBye", "[ACCESS_KEY]\nBye"),
    ("password: Hunter2!x", "password: [PASSWORD]"),
    ("mot de passe : Azerty123!", "mot de passe : [PASSWORD]"),
    ("mật khẩu: Bimat#2024", "mật khẩu: [PASSWORD]"),
    ("password: $ecret9!", "password: [PASSWORD]"),
    ("password: john.smith2", "password: [PASSWORD]"),
    ("password: $UMMER2024", "password: [PASSWORD]"),
    ("password: $SECRET123", "password: [PASSWORD]"),
    ("password: {Passw0rd}", "password: [PASSWORD]"),
    ("password: Jean.Dupont(1987)", "password: [PASSWORD]"),
    ("password: my_dog(3)#", "password: [PASSWORD]"),
    ("password: os.Azerty123", "password: [PASSWORD]"),
    ("password: your_Summer2024", "password: [PASSWORD]"),
    ("password: your-Secret123", "password: [PASSWORD]"),
    ("pwd: Ab_1(xyz", "pwd: [PASSWORD]"),
    ("AKIA" + "ABCDEFGHIJKLMNOP", "[ACCESS_KEY]"),
    ("ghp_" + "a1B2c3D4e5" * 4, "[ACCESS_KEY]"),
]

KEPT = [
    "Appelez le 06 12 34 56 78 ou +33 6 12 34 56 78, tan@example.com",
    "Gọi 0912 345 678 hoặc +84 912 345 678",
    "SIRET 732 829 320 00074, SIREN 732829320, offre 189XKLM",
    "4111 1111 1111 1112",  # not a card: its check digit is wrong
    "45 46 47 48 49 50 51 52 53 54",
    "https://jobs.example/offer/4111111111111111?id=001099012345",
    "0198c1f2-7a3b-7c4d-8e5f-001099012345",
    "Password: required. Mot de passe oublié ? Mật khẩu là gì?",
    "Salaire 45 000 - 52 000 EUR, 2024-2026, scikit sk-learn-and-other-long-names",
    "DOI 10.1145/3292500.3330701, ISBN 978-2-07-036822-8, MST 0101234567-001",
    "Compass: north 45. Mot de passe : 12 caractères minimum",
    "Password: [PASSWORD]",
    "password = generate_password(16)",
    "PASSWORD=$DB_PASSWORD",
    "api_key: settings.gemini_api_key_v2",
    "client_secret=YOUR_CLIENT_SECRET_123",
    "password: {password_field_1}",
    "Boarding pass: AF1234",
    "Pass: B2/C1 level",
    'password=os.environ["DB_PASSWORD"]',
    'password = os.getenv("X")',
    "password: ${DB_PASSWORD}",
    "password: {password}",
    "password: {{ password }}",
    "password=get_password()",
    "password = getpass.getpass()",
    "password: your_password",
    "password: your-password-here",
    "password: <your password>",
]


@pytest.mark.parametrize(("text", "safe"), HIDDEN)
def test_sensitive_values_become_tags_whole_or_in_pieces(text: str, safe: str):
    assert hide(text) == safe
    around = "Hello there. " * 20
    for size in (1, 3, 7, 50):  # however the reply is cut, nothing slips out
        held, whole = Stream(Counter()), f"{around}\n{text}\n{around}"
        out = [held.feed(whole[i : i + size]) for i in range(0, len(whole), size)]
        assert "".join([*out, held.flush()]) == f"{around}\n{safe}\n{around}"


@pytest.mark.parametrize("text", KEPT)
def test_what_a_job_search_needs_stays(text: str):
    assert hide(text) == text
    held = Stream(Counter())
    assert "".join([*(held.feed(c) for c in text), held.flush()]) == text


@pytest.mark.parametrize(
    "piece", ["password:", "password ", "4111 ", "FR76", "eyJ", "://a:", "sk-", "1 "]
)
def test_a_hostile_text_does_not_make_it_slow(piece: str):
    began = time.process_time()
    hide(piece * (60_000 // len(piece)))
    assert (
        time.process_time() - began < 2
    )  # tens of milliseconds; quadratic is far more


def test_a_search_never_carries_one():
    assert query_problem("CVV 123 what is it", None) == "personal_data"


class Reply(BaseModel):
    text: str
    items: list[str] = []
    code: str = Field("", max_length=8)


def _pdf(text: str) -> FilePart:
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("helvetica", size=12)
    pdf.cell(text=text)
    out = io.BytesIO()
    pdf.output(out)
    return FilePart(out.getvalue(), "application/pdf")


@pytest.fixture
def fake() -> FakeLLMGateway:
    return FakeLLMGateway()


@pytest.fixture
def llm(fake: FakeLLMGateway) -> RoutingGateway:
    return RoutingGateway(get_settings(), lambda settings, provider: fake)


async def test_structured_calls_are_guarded_both_ways(llm, fake, caplog):
    clean, dirty = _pdf("Ada, developer"), _pdf(f"Ada, card {CARD}")
    photo = FilePart(b"x", "image/png")
    fake.queue("fit", Reply(text=f"Use {CARD}", items=[IBAN]))
    with caplog.at_level("INFO"):
        got = await llm.generate(
            schema=Reply, system="S", feature="fit",
            parts=[TextPart(f"iban {IBAN}"), clean, dirty, photo],
        )  # fmt: skip
    assert got == Reply(text="Use [CARD_NUMBER]", items=["[BANK_ACCOUNT]"])
    sent = fake.calls[0]
    assert sent.system.startswith("S") and "Never ask for" in sent.system
    assert sent.parts[0] == TextPart("iban [BANK_ACCOUNT]")
    assert sent.parts[1] is clean and sent.parts[3] is photo
    assert isinstance(sent.parts[2], TextPart)  # its words, in place of the file
    assert "Ada, card [CARD_NUMBER]" in sent.parts[2].text
    logged = [r.__dict__ for r in caplog.records if "hidden" in r.message]
    assert [(r["side"], r["kinds"]) for r in logged] == [
        ("in", "BANK_ACCOUNT:1,CARD_NUMBER:1"),
        ("out", "BANK_ACCOUNT:1,CARD_NUMBER:1"),
    ]

    fake.queue("fit", Reply(text="", code="cvv 123"))  # the tag does not fit
    with pytest.raises(UpstreamUnavailable) as refused:
        await llm.generate(schema=Reply, system="", parts=[], feature="fit")
    assert refused.value.code == "ai_response_invalid"


async def test_a_conversation_is_guarded_both_ways(llm, fake):
    raw = object()
    asked = ToolCallTurn([ToolCall("t", {})], raw)
    fake.queue_turn(
        "coach",
        [
            ThoughtDelta("The card 4111 1111"),
            ThoughtDelta(" 1111 1111 is"),
            TextDelta("It is 4111-1111"),
            TextDelta("-1111-1111"),
            Usage(1, 2),
            ToolCalls([ToolCall("send", {"to": ["x", {"iban": IBAN}]})], raw),
        ],
    )
    events = [
        e
        async for e in llm.converse(
            system="S", tools=[], feature="coach",
            turns=[
                UserTurn(f"My card: {CARD}", (_pdf(CARD),)),
                asked,
                ToolResultTurn([ToolResult("t", {"rows": [{"a": CARD, "n": 3}]})]),
            ],
        )
    ]  # fmt: skip
    assert events == [
        ThoughtDelta("The card [CARD_NUMBER] is"),
        TextDelta("It is [CARD_NUMBER]"),
        Usage(1, 2),
        ToolCalls([ToolCall("send", {"to": ["x", {"iban": "[BANK_ACCOUNT]"}]})], raw),
    ]
    said, call, result = fake.converse_calls[0]["turns"]
    assert "4111" not in repr(said) and call is asked  # signed by its vendor
    assert result.results[0].result == {"rows": [{"a": "[CARD_NUMBER]", "n": 3}]}


async def test_streams_searches_and_embeddings_are_guarded(llm, fake):
    fake.queue_stream("coach", ["Card 4111", "111111111111."])
    parts = [TextPart(CARD)]
    out = [p async for p in llm.stream(system="", parts=parts, feature="coach")]
    assert "".join(out) == "Card [CARD_NUMBER]."
    assert fake.calls[0].parts == [TextPart("[CARD_NUMBER]")]

    fake.queue_ground(GroundedAnswer(CARD, [], [], cited=f"{CARD} [1]"))
    got = await llm.ground(query=f"who has {CARD}", system="", feature="coach")
    assert (got.text, got.cited) == ("[CARD_NUMBER]", "[CARD_NUMBER] [1]")
    assert fake.ground_calls == ["who has [CARD_NUMBER]"]

    await llm.embed([CARD, "rust"], feature="knowledge")
    assert fake.embed_calls[0]["texts"] == ["[CARD_NUMBER]", "rust"]
