"""Pure library helpers (ADR 0058): hostile saved pages become inert, titles and DOIs are found,
a PDF gives pages with line boxes as fractions."""

from pathlib import Path

import pytest

from recruitai.modules.documents import pages

HOSTILE = """<html><head><title>t</title><style>body{}</style><script>alert(1)</script></head>
<body onload="x()"><p onclick="e()" style="color:red">Hello <a href="javascript:alert(1)">bad</a>
<a href=" Ja\tvaScript:alert(2)">bad2</a> <a href="https://ok.test/?a=1&b=2">fine</a></p>
<iframe src="https://evil.test"></iframe><form action="/steal"><input name="pw"><button>go</button></form>
<img src="x" onerror="alert(3)"><img src="https://ok.test/a.png" alt="a"><object data="x"></object>
<svg onload="alert(4)"><script>5</script></svg><!-- comment --><b>unclosed</body></html>"""


def test_hostile_html_is_inert():
    clean = pages.sanitise_html(HOSTILE).lower()
    for bad in (
        "<script", "<style", "<iframe", "<form", "<input", "<button", "<object", "<svg",
        "onload", "onclick", "onerror", "style=", "javascript:", "alert", "<!--", "evil.test",
    ):  # fmt: skip
        assert bad not in clean
    assert "hello" in clean and 'href="https://ok.test/?a=1&amp;b=2"' in clean
    assert '<img src="https://ok.test/a.png" alt="a">' in clean
    assert clean.count("<b>") == clean.count("</b>") == 1  # an unclosed tag is closed


def test_title_doi_and_pdf_pages(monkeypatch):
    assert pages.title_of("\n  Deep   Learning \nby A") == "Deep Learning"
    assert pages.doi_of("see doi:10.1234/ABC.def-1).") == "10.1234/abc.def-1"
    assert pages.doi_of("no identifier") is None
    data = (Path(__file__).parents[1] / "fixtures" / "cv_sample.pdf").read_bytes()
    first = pages.extract_pages(data)[0]
    assert first["n"] == 1 and first["width"] > 0 and first["text"].strip()
    assert all(
        0 <= b["x"] <= 1 and 0 <= b["y"] <= 1 and b["w"] > 0 for b in first["boxes"]
    )
    with pytest.raises(pages.ExtractFailed):  # unreadable
        pages.extract_pages(b"%PDF-1.4 not really")
    for limit in ("MAX_CHARS", "MAX_BOXES", "MAX_BOXES_PAGE"):  # past a limit
        monkeypatch.setattr(pages, limit, 5)
        with pytest.raises(pages.ExtractFailed):
            pages.extract_pages(data)
        monkeypatch.undo()
    assert pages.clean_text("a\ud800b") == "a?b"
