"""What a chat file says (ADR 0073): the type by content, the text, the limits, the refusals."""

import io

import pytest
from PIL import Image

from recruitai.core.errors import ValidationFailed
from recruitai.modules.coach import filetext
from recruitai.modules.coach.filetext import read
from tests.unit.test_docx import make_docx


def pdf(*pages: str) -> bytes:
    """A real little PDF, one line of text a page ("" = a page with nothing to read: a scan)."""
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(len(pages)))
    objects = [
        "<</Type/Catalog/Pages 2 0 R>>",
        f"<</Type/Pages/Kids[{kids}]/Count {len(pages)}>>",
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]
    for i, text in enumerate(pages):
        stream = f"BT /F1 12 Tf 20 100 Td ({text}) Tj ET"
        objects += [
            f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents {5 + 2 * i} 0 R/Resources<</Font<</F1 3 0 R>>>>>>",
            f"<</Length {len(stream)}>>stream\n{stream}\nendstream",
        ]
    out, at = "%PDF-1.4\n", []
    for n, body in enumerate(objects, 1):
        at.append(len(out))
        out += f"{n} 0 obj{body}endobj\n"
    start = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n"
    out += "".join(f"{o:010d} 00000 n \n" for o in at)
    out += f"trailer<</Size {len(objects) + 1}/Root 1 0 R>>\nstartxref\n{start}\n%%EOF"
    return out.encode()


def picture(form: str = "PNG", size: tuple[int, int] = (40, 20), **save) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, "red").save(out, form, **save)
    return out.getvalue()


def test_text_comes_from_each_format_whatever_its_name():
    assert read("\ufeff# Notes\r\n- café".encode()).text == "# Notes\n- café"
    assert read("Tiếng Việt".encode("utf-16")).text == "Tiếng Việt"
    word = read(make_docx("First line\n|A cell"))
    assert (word.mime, word.text) == (filetext.DOCX, "First line\nA cell")
    got = read(pdf("The rent is 900 euros a month", "The notice is 3 months long"))
    assert (got.mime, got.pages, got.truncated) == ("application/pdf", 2, False)
    assert got.text.startswith("[page 1]\nThe rent is 900") and "[page 2]" in got.text


def test_an_image_is_turned_upright_made_smaller_and_loses_its_exif():
    exif = Image.Exif()
    exif[0x0112] = 6  # rotated by the phone
    exif[0x010E] = "at home"
    got = read(picture("JPEG", (3000, 1000), exif=exif))
    img = Image.open(io.BytesIO(got.data))
    assert got.mime == "image/jpeg" and not img.getexif() and b"at home" not in got.data
    assert img.height == filetext.MAX_SIDE_PX > img.width
    assert read(picture("WEBP")).mime == "image/jpeg"
    assert read(picture()).mime == "image/png"


def test_a_scan_is_kept_to_be_looked_at_up_to_the_page_limit():
    top = filetext.MAX_SCAN_PAGES
    got = read(pdf(*[""] * top))
    assert (got.text, got.pages) == ("", top)
    with pytest.raises(ValidationFailed) as err:
        read(pdf(*[""] * (top + 1)))
    assert err.value.code == "file_scan_too_long"


def test_a_long_text_is_cut_and_says_so():
    top = filetext.MAX_TEXT
    assert not read(b"x" * top).truncated
    got = read(b"x" * (top + 1))
    assert got.truncated and len(got.text) == top


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (b"", "file_empty"),
        (b"  \n", "file_empty"),
        (b"PK\x03\x04not a word file\x00\xff", "file_unsupported"),
        (b"MZ\x90\x00\x03", "file_unsupported"),
        (b"\x89PNG\r\n\x1a\nbroken", "file_unreadable"),
        (b"%PDF-1.4 broken", "file_unreadable"),
        (b"x" * (filetext.MAX_BYTES + 1), "file_too_large"),
        (picture(size=(5001, 5000)), "file_too_large"),
    ],
)
def test_what_cannot_be_read_is_refused_with_a_code(data: bytes, code: str):
    with pytest.raises(ValidationFailed) as err:
        read(data)
    assert err.value.code == code
