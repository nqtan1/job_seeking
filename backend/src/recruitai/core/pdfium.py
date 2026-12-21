"""pdfium is not thread-safe: every module that opens a PDF with it takes this one lock."""

import threading
from types import TracebackType

from recruitai.core.errors import UpstreamUnavailable

WAIT_S = 60


class PdfBusy(UpstreamUnavailable, TimeoutError):
    """Waited too long behind another PDF: a 503 "try again" in the API, an OSError for the
    extract task (which ends with ``extract_failed``)."""


class _TimedLock:
    """``with lock:`` that gives up after ``WAIT_S`` instead of waiting behind a stuck PDF.
    ponytail: a native hang inside one page still blocks that thread (and the lock)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()

    def __enter__(self) -> None:
        if not self._lock.acquire(timeout=WAIT_S):
            raise PdfBusy

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self._lock.release()


lock = _TimedLock()
