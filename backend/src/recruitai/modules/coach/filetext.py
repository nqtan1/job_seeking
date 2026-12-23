"""What a file shared in a chat says (ADR 0073). Pure: bytes in, a ``Reading`` out, or
``ValidationFailed`` with a sentence for the person. The type comes from the content, never the name.
A new format is one more branch in ``read``."""

import io
import threading
from dataclasses import dataclass

import pypdfium2
from PIL import Image, ImageOps

from recruitai.core.errors import ValidationFailed
from recruitai.core.pdfium import lock as pdfium_lock
from recruitai.modules.documents.docx import docx_to_text, is_docx

MAX_BYTES = 10 * 1024 * 1024
MAX_TEXT = 400_000  # characters kept (a CHECK on ``chat_files.text``)
MAX_PAGES = 200  # pages of a PDF whose text is read
MAX_SCAN_PAGES = (
    30  # a scan is only looked at, so all of it must fit (``files.LOOK_PAGES``)
)
MAX_SIDE_PX = 2048
MAX_PIXELS = 25_000_000  # decoded, checked before decoding
_MIN_CHARS_A_PAGE = 20  # fewer: a scan (a stamp or a page number is not its text)
_IMAGES = ("PNG", "JPEG", "WEBP")
_decoding = threading.Lock()  # one image at a time: the API container has 512 MB

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
UNSUPPORTED = "This file type cannot be read. Send an image (PNG, JPEG, WebP), a PDF, a Word file (.docx), Markdown or text (UTF-8)."


@dataclass(frozen=True)
class Reading:
    mime: str
    data: bytes  # what is stored: an image is re-encoded, the rest is as sent
    text: str = ""
    pages: int = 1
    truncated: bool = False


def _bad(detail: str, code: str = "file_unreadable") -> ValidationFailed:
    return ValidationFailed(detail, code=code)


def _is_image(data: bytes) -> bool:
    return data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")) or (
        data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    )


def _image(data: bytes) -> Reading:
    """Upright, at most ``MAX_SIDE_PX``, without EXIF (a phone writes the place in it)."""
    try:
        with _decoding:
            opened = Image.open(io.BytesIO(data), formats=_IMAGES)
            source = opened.format
            if source == "JPEG":  # decodes a big photo at a fraction of its size
                opened.draft("RGB", (MAX_SIDE_PX, MAX_SIDE_PX))
            if opened.width * opened.height > MAX_PIXELS:
                raise _bad("The image is too large.", "file_too_large")
            clear = "A" in opened.mode or "transparency" in opened.info
            img = ImageOps.exif_transpose(opened).convert("RGBA" if clear else "RGB")
            img.thumbnail((MAX_SIDE_PX, MAX_SIDE_PX))
            img.info.clear()
            out = io.BytesIO()
            if clear or source == "PNG":
                img.save(out, "PNG")
                return Reading("image/png", out.getvalue())
            img.save(out, "JPEG", quality=88)
            return Reading("image/jpeg", out.getvalue())
    except ValidationFailed:
        raise
    except Exception as exc:
        raise _bad("The image could not be read.") from exc


def _pdf(data: bytes) -> Reading:
    texts: list[str] = []
    try:
        with pdfium_lock:
            pdf = pypdfium2.PdfDocument(data)
        try:
            pages = len(pdf)
            for i in range(min(pages, MAX_PAGES)):
                with pdfium_lock:  # page by page: other PDF work gets its turn
                    texts.append(pdf[i].get_textpage().get_text_range())
        finally:
            with pdfium_lock:
                pdf.close()
    except pypdfium2.PdfiumError as exc:
        raise _bad(
            "The PDF could not be opened. Is it protected by a password?"
        ) from exc
    if not pages:
        raise _bad("The PDF has no pages.")
    if sum(len(t.strip()) for t in texts) < _MIN_CHARS_A_PAGE * len(texts):
        if pages > MAX_SCAN_PAGES:
            raise _bad(
                f"This PDF is a scan of {pages} pages: send at most {MAX_SCAN_PAGES} at a time.",
                "file_scan_too_long",
            )
        return Reading("application/pdf", data, pages=pages)
    whole = "\n\n".join(f"[page {n}]\n{t.strip()}" for n, t in enumerate(texts, 1))
    return _text("application/pdf", data, whole, pages=pages, cut=pages > MAX_PAGES)


def _text(
    mime: str, data: bytes, text: str, *, pages: int = 1, cut: bool = False
) -> Reading:
    # NUL and lone surrogates cannot be stored
    clean = text.replace("\x00", "").replace("\r\n", "\n")
    clean = clean.encode("utf-8", "replace").decode().strip()
    if not clean:
        raise _bad("The file is empty.", "file_empty")
    return Reading(mime, data, clean[:MAX_TEXT], pages, cut or len(clean) > MAX_TEXT)


def _decoded(data: bytes) -> str:
    utf16 = data.startswith((b"\xff\xfe", b"\xfe\xff"))
    try:
        text = data.decode("utf-16" if utf16 else "utf-8-sig")
    except UnicodeDecodeError as exc:
        raise _bad(UNSUPPORTED, "file_unsupported") from exc
    if "\x00" in text:
        raise _bad(UNSUPPORTED, "file_unsupported")
    return text


def read(data: bytes) -> Reading:
    """CPU work: call it off the event loop."""
    if len(data) > MAX_BYTES:
        raise _bad("The file is larger than 10 MB.", "file_too_large")
    if _is_image(data):
        return _image(data)
    if data.startswith(b"%PDF-"):
        return _pdf(data)
    if is_docx(data):
        return _text(DOCX, data, docx_to_text(data))
    return _text("text/plain", data, _decoded(data))
