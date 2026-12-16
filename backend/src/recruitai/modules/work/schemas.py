from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints

MESSAGE_CHARS = 8_000

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class WorkIn(BaseModel):
    title: Annotated[Text, StringConstraints(max_length=200)]
    group: Annotated[Text, StringConstraints(max_length=64)] | None = None


class WorkOut(BaseModel):
    id: UUID
    title: str
    group: str | None
    status: Literal["open", "done", "archived"]
    created_at: datetime


class SessionIn(BaseModel):
    message: Annotated[Text, StringConstraints(max_length=MESSAGE_CHARS)]
    agent_id: UUID | None = Field(
        None, description="The agent that works on it; none = you, at level 3."
    )


class SessionStarted(BaseModel):
    session_id: UUID
    task_id: UUID
