"""core/auth.py is_admin: verified email on the allowlist, case-insensitive, plus a second
factor when admin_mfa_required; nobody else."""

import pytest

from recruitai.config import Settings
from recruitai.core.auth import CurrentUser, is_admin


def test_admin_needs_allowlisted_and_verified_email():
    s = Settings.model_construct(admin_emails=["Boss@Example.com"])
    ok = CurrentUser("u1", "boss@example.com", email_verified=True)
    unverified = CurrentUser("u2", "boss@example.com", email_verified=False)
    other = CurrentUser("u3", "other@example.com", email_verified=True)

    assert is_admin(ok, s)
    assert not is_admin(unverified, s)
    assert not is_admin(other, s)
    assert not is_admin(ok, Settings.model_construct(admin_emails=[]))


def test_admin_needs_a_second_factor_only_when_required():
    plain = CurrentUser("u1", "boss@example.com", email_verified=True)
    mfa = CurrentUser("u1", "boss@example.com", email_verified=True, second_factor=True)
    off = Settings.model_construct(admin_emails=["boss@example.com"])
    on = Settings.model_construct(
        admin_emails=["boss@example.com"], admin_mfa_required=True
    )

    assert is_admin(plain, off)
    assert not is_admin(plain, on)
    assert is_admin(mfa, on)
    # Requiring it before anyone can enrol would lock every admin out: refused at start-up.
    with pytest.raises(ValueError, match="TOTP_ENABLED"):
        Settings.model_construct(admin_mfa_required=True)._admin_mfa_needs_totp()
