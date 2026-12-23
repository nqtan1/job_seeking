from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class ItemOut(BaseModel):
    id: UUID
    kind: str
    title: str | None
    doi: str | None
    group: str | None
    mime: str
    size: int
    created_at: datetime
    search_state: Literal["ready", "pending", "no_text"] | None = Field(
        description="Whether agents can search this paper: `pending` = not yet (POST /index tries "
        "again), `no_text` = a scan without readable text. Null for a saved web page."
    )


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
        description="Short-lived signed link to the PDF; null for a saved web page."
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
