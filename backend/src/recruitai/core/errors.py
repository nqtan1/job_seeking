"""Domain errors; ``core.error_handlers`` turns them into RFC 9457 problem+json.

FastAPI-free (import-linter). ``detail`` is developer-authored: never ``str(exc)``, user input, SQL or provider text.
"""

import re
from http import HTTPStatus

from pydantic import BaseModel

_CODE_RE = re.compile(r"^[a-z][a-z0-9_]*$")


class AppError(Exception):
    status_code: int = HTTPStatus.INTERNAL_SERVER_ERROR
    code: str = "internal_error"
    default_detail: str = "An unexpected error occurred."

    def __init__(
        self,
        detail: str | None = None,
        *,
        code: str | None = None,
        errors: list[dict[str, str]] | None = None,
        headers: dict[str, str] | None = None,
        extensions: dict[str, bool] | None = None,
    ) -> None:
        if code is not None and not _CODE_RE.fullmatch(code):
            raise ValueError("error code must be snake_case ([a-z][a-z0-9_]*)")
        self.detail = detail or self.default_detail
        self.code = code or type(self).code
        self.errors = errors
        self.headers = headers or {}
        self.extensions = (
            extensions or {}
        )  # extra problem+json members, e.g. ``recent``
        super().__init__(self.detail)


class Unauthorized(AppError):
    """Missing, malformed, invalid, expired or revoked credentials."""

    status_code = HTTPStatus.UNAUTHORIZED
    code = "unauthorized"
    default_detail = (
        "Authentication is required or the provided credentials are invalid."
    )

    def __init__(
        self,
        detail: str | None = None,
        *,
        code: str | None = None,
        extensions: dict[str, bool] | None = None,
    ) -> None:
        super().__init__(
            detail,
            code=code,
            headers={"WWW-Authenticate": "Bearer"},
            extensions=extensions,
        )


class ReauthRequired(Unauthorized):
    """The sign-in is too old (``recent=False``: absolute session lifetime) or too old for a
    sensitive action (``recent=True``: step-up). The web app signs out or re-authenticates."""

    code = "reauth_required"
    default_detail = "Please sign in again to continue."

    def __init__(self, *, recent: bool) -> None:
        super().__init__(extensions={"recent": recent})


class NotFound(AppError):
    """Also the answer for "exists but belongs to another org": never reveal which."""

    status_code = HTTPStatus.NOT_FOUND
    code = "not_found"
    default_detail = "The requested resource was not found."


class Forbidden(AppError):
    status_code = HTTPStatus.FORBIDDEN
    code = "forbidden"
    default_detail = "You do not have permission to perform this action."


class EmailNotVerified(Forbidden):
    """Sending e-mail to others (contact invites, the flow ``send_email`` block) needs a verified
    address: throwaway accounts must not mail anyone."""

    code = "email_not_verified"
    default_detail = "Verify your email address first."


class Conflict(AppError):
    status_code = HTTPStatus.CONFLICT
    code = "conflict"
    default_detail = "The request conflicts with the current state."


class RateLimited(AppError):
    status_code = 429
    code = "rate_limited"
    default_detail = "Too many requests. Please slow down and try again shortly."


class ValidationFailed(AppError):
    status_code = HTTPStatus.UNPROCESSABLE_ENTITY
    code = "validation_failed"
    default_detail = (
        "The request could not be processed because some values are invalid."
    )


class UpstreamUnavailable(AppError):
    """A dependency we call (LLM provider, France Travail, storage) is down or too slow."""

    status_code = HTTPStatus.SERVICE_UNAVAILABLE
    code = "upstream_unavailable"
    default_detail = (
        "A service we depend on is temporarily unavailable. Please try again."
    )

    def __init__(
        self,
        detail: str | None = None,
        *,
        retry_after_s: int | None = None,
        code: str | None = None,
    ) -> None:
        headers = (
            {"Retry-After": str(retry_after_s)} if retry_after_s is not None else None
        )
        super().__init__(detail, code=code, headers=headers)


class AiBlocked(UpstreamUnavailable):
    """The AI provider's own safety filter refused the request or cut its answer (ADR 0092).
    Asking again with the same words is refused again."""

    status_code = HTTPStatus.UNPROCESSABLE_ENTITY
    code = "ai_blocked"
    default_detail = "The guardrail blocked this request."


class ProblemDetail(BaseModel):
    """The exact shape ``core.error_handlers`` writes. Only for OpenAPI docs/codegen
    (``responses=`` on a route) — never used to build a real response body."""

    type: str = "about:blank"
    title: str
    status: int
    detail: str
    code: str
    errors: list[dict[str, str]] | None = None
    recent: bool | None = None  # only on ``reauth_required``
    request_id: str | None = None


def problem_responses(*errors: type[AppError]) -> dict[int | str, dict[str, object]]:
    """``responses=problem_responses(NotFound, Unauthorized)`` for a route's OpenAPI docs."""
    return {
        int(err.status_code): {
            "model": ProblemDetail,
            "description": err.default_detail,
        }
        for err in errors
    }
