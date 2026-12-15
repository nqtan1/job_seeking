"""/api/v1/tools/{id}/settings (ADR 0056): what a person can set on a tool. Included by the flows
router, which already owns /tools."""

from typing import Annotated, Any

import firebase_admin
from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.auth import get_firebase_app, require_recent_auth
from recruitai.core.db import get_db
from recruitai.core.errors import (
    NotFound,
    Unauthorized,
    ValidationFailed,
    problem_responses,
)
from recruitai.core.ratelimit import rate_limit
from recruitai.core.tenancy import OrgContext, require_role
from recruitai.modules.agents import tool_settings as service

router = APIRouter()
Owner = Annotated[OrgContext, Depends(require_role("owner"))]


class FieldOut(BaseModel):
    key: str
    kind: str
    label_key: str
    required: bool
    choices: list[str]
    min: int | None
    max: int | None


class SettingsOut(BaseModel):
    fields: list[FieldOut]
    values: dict[str, Any]  # secrets are ``{"set": true | false}``, never the value


class SettingsIn(BaseModel):
    values: dict[str, Any]


def _out(data: dict[str, Any]) -> SettingsOut:
    return SettingsOut(
        fields=[
            FieldOut(
                key=f.key,
                kind=f.kind,
                label_key=f.label_key,
                required=f.required,
                choices=list(f.choices),
                min=f.min,
                max=f.max,
            )
            for f in data["fields"]
        ],
        values=data["values"],
    )


@router.get(
    "/tools/{tool_id}/settings",
    response_model=SettingsOut,
    responses=problem_responses(Unauthorized, NotFound),
    dependencies=[Depends(rate_limit("tool_settings", limit=60))],
)
async def get_tool_settings(
    tool_id: str, ctx: Owner, db: Annotated[AsyncSession, Depends(get_db)]
) -> SettingsOut:
    """The settings a tool offers and their values. Secret fields only say whether they are set."""
    return _out(await service.read(db, org_id=ctx.org_id, tool_id=tool_id))


@router.put(
    "/tools/{tool_id}/settings",
    response_model=SettingsOut,
    responses=problem_responses(Unauthorized, NotFound, ValidationFailed),
    dependencies=[Depends(rate_limit("tool_settings", limit=30))],
)
async def put_tool_settings(
    tool_id: str,
    body: SettingsIn,
    ctx: Owner,
    db: Annotated[AsyncSession, Depends(get_db)],
    app: Annotated[firebase_admin.App, Depends(get_firebase_app)],
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> SettingsOut:
    """Save the settings of a tool. A secret field you leave out is kept, an empty one is cleared.
    Setting a secret needs a recent sign-in. Errors name the field keys that are wrong."""
    if service.has_secret_field(tool_id, body.values):
        await require_recent_auth(app, settings, authorization)
    data = await service.write(
        db, org_id=ctx.org_id, tool_id=tool_id, values=body.values
    )
    await db.commit()
    return _out(data)
