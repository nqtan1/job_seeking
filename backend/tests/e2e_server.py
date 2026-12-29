"""The real API on the real DB, worker queue and Firebase emulator, with the two things that
cost money or leave the machine replaced: the LLM (canned answers per schema, so the browser
journey is deterministic) and France Travail. ``E2E_LIVE_LLM=1`` skips the fake LLM.

    uv run uvicorn tests.e2e_server:app --port 8000
"""

# Set before recruitai is imported: it reads its Settings once, at import time (worker.py).
import os

# The isolated stack has no .env: switch on the features the browser tests cover.
for _flag in ("HELPERS_ENABLED", "CV_REVIEW_ENABLED", "DIARY_ENABLED"):
    os.environ.setdefault(_flag, "true")
# The job provider is faked below, but the tool is "Not set up" without credentials (CI has no .env).
for _key in ("FRANCE_TRAVAIL_CLIENT_ID", "FRANCE_TRAVAIL_CLIENT_SECRET"):
    os.environ.setdefault(_key, "e2e-fake")

from tests.app_role import sign_in_for_e2e

sign_in_for_e2e()
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, Any

from fastapi import Depends, FastAPI

from recruitai.ai.dependencies import get_lane, get_llm_gateway, get_speech
from recruitai.ai.gateway import (
    ChatEvent,
    FakeLLMGateway,
    GroundedAnswer,
    Source,
    TextDelta,
    ToolCall,
    ToolCalls,
)
from recruitai.ai.speech import FakeSpeech
from recruitai.core.app_check import verify_app_check
from recruitai.core.db import bind_org, new_session
from recruitai.core.errors import AiBlocked
from recruitai.core.tenancy import OrgContext, get_org_context
from recruitai.main import create_app
from recruitai.modules.agents.flows import plans
from recruitai.modules.agents.helpers.runner import Plan, TextResult
from recruitai.modules.candidates.schemas import (
    CVInformation,
    Experience,
    Formation,
    PersonalInfo,
    RawSkill,
)
from recruitai.modules.coach.team import ASK, Review
from recruitai.modules.coach.tools import MAKE
from recruitai.modules.diary.story import DiaryDraft
from recruitai.modules.jobs.router import get_job_provider
from recruitai.modules.jobs.schemas import JobPosition
from recruitai.modules.letters.schemas import (
    BlockText,
    MotivationQuestion,
    MotivationQuestions,
)
from recruitai.modules.matching.schemas import FitCheck
from recruitai.modules.radar.router import get_provider as get_radar_provider
from tests.e2e_canned import DIARY_DRAFT, LETTER_DRAFT
from tests.e2e_radar_fakes import Provider as RadarProvider
from tests.fixtures.jobs import FakeJobProvider

CANNED: dict[str, Any] = {
    DiaryDraft.__name__: DIARY_DRAFT,
    "CVInformation": CVInformation(
        personal_info=PersonalInfo(name="Ada Lovelace", email="ada@example.test"),
        formations=[
            Formation(degree="Master", field="Informatique", institution="Paris-Saclay")
        ],
        experiences=[
            Experience(
                job_title="Senior Python Engineer",
                company="Acme Corp",
                start_date="Jan 2021",
                end_date="Present",
                description="Built FastAPI services with PostgreSQL and Docker.",
            )
        ],
        skills=[RawSkill(name="Python"), RawSkill(name="FastAPI")],
        summary="Backend engineer.",
    ),
    "JobPosition": JobPosition.model_validate(
        {
            "title": "Développeur Python Backend",
            "company": {"name": "Fictiva Logiciels"},
            "badges": {},
            "about_company": {},
            "missions": ["Build APIs"],
            "tech_stack": ["Python", "FastAPI"],
            "working_methods": [],
            "profile": {
                "experience": "3 ans",
                "education": "Bac+5",
                "technical_skills": ["Python"],
                "soft_skills": [],
                "nice_to_have": [],
            },
            "modalities": {},
            "source_meta": {},
        }
    ),
    "FitCheck": FitCheck.model_validate(
        {
            "is_fit": True,
            "fit_score": 82,
            "recommendation": "go",
            "strengths": ["Python and FastAPI experience"],
            "gaps": ["No Kubernetes"],
            "reasons": ["Strong stack match"],
            "key_missing_requirements": [],
            "confidence": 0.8,
            "summary": "A solid match.",
            "constructive_feedback": "Mention your FastAPI services.",
        }
    ),
    "LetterDraft": LETTER_DRAFT,
    "BlockText": BlockText(text="Un texte réécrit."),
    "MotivationQuestions": MotivationQuestions(
        questions=[
            MotivationQuestion(question=q, hint=h)
            for q, h in (
                (
                    "What draws you to this exact product or mission?",
                    "A name or a reason.",
                ),
                (
                    "Which moment made you want to work in this field?",
                    "What happened, what you did.",
                ),
                (
                    "What do you want to build or learn in this role?",
                    "One concrete thing.",
                ),
            )
        ]
    ),
    "Plan": Plan(),
    "TextResult": TextResult(text="A canned helper answer."),
    "Review": Review.model_validate(  # the check of a flow chat's answer
        {
            "points": [
                {"text": "The agent answered", "quote": "A canned helper answer."},
                {"text": "The profile is solid", "quote": "nowhere to be found"},
            ]
        }
    ),
}


# what the Assistant plans when asked to watch a price (ADR 0090)
WATCH = plans.Plan.model_validate(
    {
        "kind": "steps",
        "name": "Bike price watch",
        "goal": "Watch the price of a gravel bike.",
        "steps": [
            {
                "step": "web_search",
                "title": "Find today's price",
                "inputs": [{"name": "query", "value": "price of {{start.item}}"}],
            },
            {
                "step": "save_note",
                "title": "Keep it",
                "inputs": [
                    {"name": "title", "value": "Bike price"},
                    {"name": "body", "value": "{{s1.answer}}"},
                ],
            },
        ],
        "start": [{"name": "item", "value": "gravel bike"}],
        "cadence": "daily",
        "at_time": "07:30",
    }
)
PLAN = "# Study plan\n\n1. Read\n2. Write\n\n| Week | Work |\n|---|---|\n| 1 | Read |"


# every answer block (ADR 0086), after a search
SHOWN = """```verdict
Lyon keeps you 440 € a month better off [1].
```

| City | Rent | Net pay left |
|---|---|---|
| **Lyon** [1] | 780 € | 1,620 € [=] |
| **Paris** [1] | 1,240 € | 1,180 € [=] |

```chart
{"type": "bar", "title": "Rent per month", "unit": "€", "labels": ["Lyon", "Paris", "Lille"], "series": [{"name": "2025", "values": [750, 1190, 660]}, {"name": "2026", "values": [780, 1240, 690]}]}
```

```chart
{"type": "line", "title": "Rent in Lyon", "unit": "€", "labels": ["2022", "2023", "2024", "2025", "2026"], "series": [{"name": "Rent", "values": [620, 650, 690, 750, 780]}]}
```

```offers
[{"title": "Studio near Part-Dieu", "shop": "Example homes", "price": "760 €", "url": "https://homes.example/1", "note": "charges not included"}]
```

- [ ] Ask the owner for the energy report [?]
- [ ] Book two visits
"""


def _canned_field(annotation: Any) -> Any:
    if getattr(annotation, "__origin__", None) is list:
        return ["A canned item."]
    return "A canned answer."


class CannedLLMGateway(FakeLLMGateway):
    async def generate(self, *, schema: type, **_: object) -> Any:  # type: ignore[override]
        if schema is plans.Plan:
            return WATCH
        if schema.__name__ in CANNED:
            return CANNED[schema.__name__]
        # a helper's own result shape (a role's fields): a plain canned answer for each field
        return schema(
            **{n: _canned_field(f.annotation) for n, f in schema.model_fields.items()}
        )

    async def stream(self, **_: object) -> AsyncGenerator[str]:  # type: ignore[override]
        for chunk in ("Votre ", "profil ", "est solide."):
            yield chunk

    async def converse(self, **kwargs: Any) -> AsyncGenerator[ChatEvent]:  # type: ignore[override]
        """A flow's chat asks its first agent, then answers; asked for a PDF, a chat makes one; any
        other chat answers at once."""
        first = kwargs["turns"][0]
        if "Refuse this" in first.text:  # what the vendor's safety filter does
            raise AiBlocked()
        if len(kwargs["turns"]) == 1 and "my plan as a PDF" in first.text:
            args = {"title": "Study plan", "content": PLAN, "format": "pdf"}
            yield ToolCalls([ToolCall(MAKE, args)], None)
            return
        plan = "Watch bike prices" in first.text or "do this again" in first.text
        if len(kwargs["turns"]) == 1 and plan:
            args = {"request": "Watch the price of a gravel bike every morning"}
            yield ToolCalls([ToolCall("make_plan", args)], None)
            return
        if len(kwargs["turns"]) == 1 and "Hand over the rents" in first.text:
            asked = "Compare the rent in Lyon and in Porto"
            args = {"title": "Lyon or Porto", "request": asked}
            yield ToolCalls([ToolCall("start_work", args)], None)
            return
        if "Lyon or Paris" in first.text and "offers" not in first.text:
            if len(kwargs["turns"]) == 1:
                args = {"query": "rent Lyon Paris", "purpose": "market"}
                yield ToolCalls([ToolCall("web_research", args)], None)
            else:
                yield TextDelta(SHOWN)
            return
        if len(kwargs["turns"]) == 1 and ASK in {t.name for t in kwargs["tools"]}:
            args = {"agent": "a1", "task": "Answer it.", "why": "It fits best."}
            yield ToolCalls([ToolCall(ASK, args)], None)
            return
        async for event in super().converse(**kwargs):
            yield event

    async def ground(self, **_: object) -> GroundedAnswer:  # type: ignore[override]
        said = "The median rent of a studio is 780 € in Lyon and 1,240 € in Paris."
        page = Source("Rent observatory", "https://rents.example/2026", "rents.example", quote=said)  # fmt: skip
        return GroundedAnswer(f"{said}[1]", [page], ["rent Lyon Paris"], "")


def canned_lane(ctx: Annotated[OrgContext, Depends(get_org_context)]) -> Any:
    @asynccontextmanager
    async def lane() -> AsyncIterator[Any]:
        async with new_session() as db:
            await bind_org(db, ctx.org_id)
            yield db, CannedLLMGateway()

    return lane


def build_app() -> FastAPI:
    app = create_app()
    app.dependency_overrides[verify_app_check] = lambda: None
    app.dependency_overrides[get_job_provider] = lambda: FakeJobProvider()
    app.dependency_overrides[get_radar_provider] = lambda: RadarProvider()
    if os.environ.get("E2E_LIVE_LLM") != "1":
        app.dependency_overrides[get_llm_gateway] = lambda: CannedLLMGateway()
        app.dependency_overrides[get_lane] = canned_lane
        app.dependency_overrides[get_speech] = lambda: FakeSpeech(
            "What do I have today?"
        )
    return app


app = build_app()
