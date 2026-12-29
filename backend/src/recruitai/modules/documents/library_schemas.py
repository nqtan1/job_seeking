from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from recruitai.modules.documents.models import SearchState


class ItemOut(BaseModel):
    id: UUID
    kind: str
    title: str | None
    doi: str | None
    group: str | None
    mime: str
    size: int
    created_at: datetime
    search_state: SearchState | None = Field(
        description="Whether agents can search this paper: `ready` = indexed, `pending` = waiting "
        "for its job, `failed` = not indexed and nothing is working on it (POST /index tries "
        "again), `no_text` = a scan without readable text, `off` = you switched it off "
        "(POST /library/for-agents). Null for a saved web page."
    )
    search_error: str | None = Field(
        default=None, description="Why it `failed`: the code of its last job, if known."
    )


class IndexOut(BaseModel):
    """How many of your papers are in each `search_state`."""

    ready: int = 0
    pending: int = 0
    failed: int = 0
    no_text: int = 0
    off: int = 0


class GraphOut(BaseModel):
    """The graph: people, topics and ideas linked across your papers (built after the index)."""

    status: Literal["off", "unavailable", "done", "building", "tomorrow", "idle"] = (
        Field(
            description="`off` = not used here, `unavailable` = no answer from its service now, "
            "`tomorrow` = it goes on when your daily AI use starts again, `idle` = unfinished and "
            "nothing is working on it (POST starts it)."
        )
    )
    papers: int = Field(description="Papers that can be in it.")
    done: list[UUID] = Field(description="Papers that are completely in it.")


class ForAgentsIn(BaseModel):
    on: bool
    document_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=200)
    collection_id: UUID | None = Field(
        default=None, description="Every paper that is in this collection now."
    )

    @model_validator(mode="after")
    def _one_target(self) -> Self:
        if (self.document_ids is None) == (self.collection_id is None):
            raise ValueError("Send document_ids or collection_id, not both.")
        return self


class ForAgentsOut(BaseModel):
    changed: int = Field(description="Papers that were not in this state already.")


class IndexAccepted(BaseModel):
    task_id: UUID


class ItemsOut(BaseModel):
    items: list[ItemOut]
    next: str | None = Field(
        description="Cursor for the next page, or null at the end."
    )


class BoxOut(BaseModel):
    """One printed line, as fractions (0-1) of the page, origin top-left."""

    x: float
    y: float
    w: float
    h: float
    text: str


class PageOut(BaseModel):
    n: int = Field(description="Page number, starting at 1.")
    width: float
    height: float
    text: str
    boxes: list[BoxOut]


class ReaderOut(BaseModel):
    pages: list[PageOut] = Field(
        description="Empty while the pages are still being read, and for saved web pages."
    )
    file_url: str | None = Field(
        description="Where the API sends the PDF (needs the sign-in); null for a saved web page."
    )
    html: str | None = Field(
        description="The sanitised saved page (kind web); null for a PDF."
    )


class ItemDetailOut(ItemOut, ReaderOut):
    links: list[str]
    collection_ids: list[UUID]


class ItemPatch(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    group: str | None = Field(
        default=None, max_length=64, description="An empty text clears the group."
    )


class CollectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class CollectionOut(BaseModel):
    id: UUID
    name: str
    count: int
    papers: int = Field(description="How many of its items are papers.")
    for_agents: int = Field(description="How many of its papers your agents may read.")


MAX_SCOPE = 20

ScopeIds = Annotated[
    list[UUID],
    Field(
        max_length=MAX_SCOPE,
        description="Where the library is searched: collections and single items, by id. A "
        "collection counts with what it holds when a search runs. Empty = the whole library.",
    ),
]


class ScopeItem(BaseModel):
    id: UUID
    title: str | None
    kind: Literal["collection", "paper", "web", "gone"] = Field(
        description="`gone`: deleted since, so nothing is searched there."
    )


class CollectionItemIn(BaseModel):
    document_id: UUID


class TidyItemOut(BaseModel):
    id: UUID
    title: str | None
    kind: str


class TidyOut(BaseModel):
    id: UUID
    reason: str
    first: TidyItemOut
    second: TidyItemOut


class MergedOut(BaseModel):
    kept: UUID = Field(
        description="The item that stays; the other one is merged into it."
    )
