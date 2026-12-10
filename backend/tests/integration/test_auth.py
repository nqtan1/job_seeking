"""core/auth.py: token verification only, no database access.

The Auth emulator skips expiry checks, so the expired case makes ``verify_id_token`` raise
``ExpiredIdTokenError`` directly and asserts the 401.
"""

from unittest.mock import patch

import pytest
from firebase_admin import auth as firebase_auth
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.config import Settings, get_settings
from recruitai.core.auth import get_current_user, get_firebase_app
from recruitai.core.errors import Unauthorized


@pytest.fixture(scope="session")
def firebase_app():
    return get_firebase_app(get_settings())


async def test_valid_token_resolves_current_user_and_writes_no_row(
    emulator_token, firebase_app, db_session: AsyncSession
):
    token = emulator_token("uid-auth-valid", "auth-valid@example.test")

    user = await get_current_user(
        firebase_app,
        Settings.model_construct(session_absolute_days=7, auth_time_leeway_seconds=30),
        authorization=f"Bearer {token}",
    )

    assert (user.firebase_uid, user.email) == (
        "uid-auth-valid",
        "auth-valid@example.test",
    )
    assert user.auth_time > 0
    count = (
        await db_session.execute(
            text(  # the seeded system accounts (migration 0051) are not sign-ins
                "SELECT count(*) FROM users WHERE firebase_uid NOT LIKE 'system:%'"
            )
        )
    ).scalar()
    assert count == 0


@pytest.mark.parametrize(
    "authorization",
    [None, "not-bearer-scheme abc", "Bearer ", "Bearer not-a-real-jwt-at-all"],
)
async def test_missing_malformed_or_invalid_token_is_401(firebase_app, authorization):
    with pytest.raises(Unauthorized):
        await get_current_user(
            firebase_app,
            Settings.model_construct(
                session_absolute_days=7, auth_time_leeway_seconds=30
            ),
            authorization=authorization,
        )


async def test_expired_token_is_401(firebase_app):
    with (
        patch.object(
            firebase_auth,
            "verify_id_token",
            side_effect=firebase_auth.ExpiredIdTokenError("token expired", cause=None),
        ),
        pytest.raises(Unauthorized),
    ):
        await get_current_user(
            firebase_app,
            Settings.model_construct(
                session_absolute_days=7, auth_time_leeway_seconds=30
            ),
            authorization="Bearer irrelevant",
        )
