"""Firebase-emulator token helper. Talks to the emulator's REST API directly, independent
of our own ``core/auth.py``."""

import os
import uuid
from collections.abc import Callable

import httpx
import pytest

_BASE = "identitytoolkit.googleapis.com/v1"
_API_KEY = "fake-api-key"
_PROJECT = os.environ.get("FIREBASE_PROJECT_ID", "demo-recruitai")


def _host() -> str:
    return os.environ.get("FIREBASE_AUTH_EMULATOR_HOST", "localhost:9099")


def mint_emulator_token(
    uid: str, email: str, password: str = "test-password-123", *, verified: bool = True
) -> str:
    """Create the user with the given uid in the emulator (idempotent) and return a real ID token.
    ``verified`` sets the token's ``email_verified`` (the app gates AI quota and e-mail on it)."""
    base = f"http://{_host()}/{_BASE}"
    user = {"localId": uid, "email": email, "emailVerified": verified}
    created = httpx.post(
        f"{base}/projects/{_PROJECT}/accounts",
        headers={"Authorization": "Bearer owner"},
        json={**user, "password": password},
        timeout=10,
    )
    if "EXISTS" in created.text:
        pass  # the address belongs to another uid: sign in as that one, as before
    elif "DUPLICATE" in created.text:  # this uid exists: set its verified flag
        httpx.post(
            f"{base}/projects/{_PROJECT}/accounts:update",
            headers={"Authorization": "Bearer owner"},
            json=user,
            timeout=10,
        ).raise_for_status()
    else:
        created.raise_for_status()
    signed_in = httpx.post(
        f"{base}/accounts:signInWithPassword",
        params={"key": _API_KEY},
        json={"email": email, "password": password, "returnSecureToken": True},
        timeout=10,
    )
    signed_in.raise_for_status()
    token: str = signed_in.json()["idToken"]
    return token


@pytest.fixture
def emulator_token() -> Callable[[str, str], str]:
    return mint_emulator_token


@pytest.fixture
def two_tenant_tokens() -> tuple[str, str]:
    """Two distinct users for cross-tenant tests (every module needs one)."""
    tag = uuid.uuid4().hex[:8]
    a = mint_emulator_token(f"uid-a-{tag}", f"a-{tag}@example.test")
    b = mint_emulator_token(f"uid-b-{tag}", f"b-{tag}@example.test")
    return a, b
