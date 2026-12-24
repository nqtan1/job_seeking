"""A Markdown text as a PDF or a Word file (ADR 0084)."""

import io

import pypdfium2
import pytest
from docx import Document

from recruitai.core.errors import ValidationFailed
from recruitai.modules.documents.textfile import MAX_CHARS, render

PLAN = """# Kế hoạch học tập

Học **mỗi ngày**, xem [trang này](https://example.com/a) và [kia](javascript:alert) ✅ 🎉.

1. Đọc sách
   - ghi chú
2. Làm bài

Rồi:

1. Nghỉ

- [ ] Nộp bài

| Tuần | Việc |
|---|---|
| 1 | Đọc<br>viết |

> Học mãi

```
x = 1
```
<b>raw</b> ![ảnh](http://169.254.169.254/)
"""


def _pdf_text(data: bytes) -> tuple[str, int]:
    pdf = pypdfium2.PdfDocument(data)
    return "\n".join(p.get_textpage().get_text_range() for p in pdf), len(pdf)


def test_a_pdf_keeps_the_text_its_accents_and_its_structure():
    text, pages = _pdf_text(render(PLAN, "pdf", title="Kế hoạch"))
    for part in ("Kế hoạch học tập", "mỗi ngày", "1.", "•", "☐", "viết", "x = 1", "<b>raw</b>", "ảnh"):  # fmt: skip
        assert part in text, part
    assert "**" not in text and "|" not in text and "🎉" not in text and pages == 1


def test_a_word_file_has_real_headings_lists_tables_and_links():
    doc = Document(io.BytesIO(render(PLAN, "docx", title="Kế hoạch")))
    assert doc.core_properties.title == "Kế hoạch"
    by_text = {p.text: p for p in doc.paragraphs}
    assert by_text["Kế hoạch học tập"].style.name == "Heading 1"
    assert by_text["ghi chú"].style.name == "List Bullet 2"
    first, second, again = (
        by_text[t]._p.pPr.numPr.numId.val for t in ("Đọc sách", "Làm bài", "Nghỉ")
    )
    assert first == second != again  # the second list starts at 1 again
    assert doc.tables[0].cell(1, 1).text == "Đọc\nviết"
    links = [link.address for p in doc.paragraphs for link in p.hyperlinks]
    assert links == ["https://example.com/a"]  # never a javascript: one


@pytest.mark.parametrize(
    "text",
    [
        "- " * 60 + "deep",
        "x" * 5000,
        "> " * 30 + "- quoted",
        "|a|b|\n|-|-|",
        "|a|\n|-|\n|" + "long words " * 900 + "|",  # a row taller than a page
        "|" + "h|" * 20 + "\n|" + "-|" * 20 + "\n|" + "cell|" * 20,
        "| | |\n|-|-|\n| | |",
        "```\n" + "line of code " * 40 + "\n" + "x\n" * 200 + "```",
        "a\x00b\x0b\ud800c",
        "🎉",
        "1000000000. big\n",
        "#\n\n-\n",
    ],
    ids=str.split(
        "deep word quotes header tall wide blank code control emoji number bare"
    ),
)
def test_odd_texts_still_make_both_files(text):
    assert render(text, "pdf", title="t\x00").startswith(b"%PDF-")
    assert render(text, "docx", title="t\x00").startswith(b"PK")


def test_what_cannot_be_a_file_says_why():
    for text, code in (("  ", "file_empty"), ("x" * (MAX_CHARS + 1), "file_too_large"), ("中文", "pdf_letters")):  # fmt: skip
        with pytest.raises(ValidationFailed) as refused:
            render(text, "pdf", title="t")
        assert refused.value.code == code
    assert render("中文", "docx", title="t")
    long = "\n\n".join(["Một đoạn văn dài. " * 20] * 250)[:MAX_CHARS]
    assert _pdf_text(render(long, "pdf", title="t"))[1] > 20
