"""The weekly check (ADR 0087) reads Google's pages as they are written, offline here."""

import importlib.util
from datetime import UTC, datetime
from pathlib import Path

SCRIPT = Path(__file__).parents[3] / ".github/scripts/tech_watch.py"
spec = importlib.util.spec_from_file_location("tech_watch", SCRIPT)
assert spec and spec.loader
watch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watch)

NOTES = """# Release notes
## December 18, 2026 {#12-18-2026}
* **New** [model](/docs/models/x)
## December 1, 2026 {#12-01-2026}
* Old
"""
ROW = "<tr>\n<th>\n\n`{}`\n\n</th>\n<th>\n\nMay 1, 2026\n\n</th>\n<td>\n\n{}\n\n</td>\n<td>{}</td>\n</tr>\n"


def test_only_this_weeks_notes_and_our_models_are_kept():
    notes = watch.release_notes(NOTES, datetime(2026, 12, 17, tzinfo=UTC))
    assert "December 18" in notes and "Old" not in notes
    assert "(https://ai.google.dev/gemini-api/docs/models/x)" in notes
    page = ROW.format("m-1", "June 1, 2027", "`m-2`") + ROW.format("other", "x", "")
    assert watch.shutdowns(page, ["m-1", "m-9"]) == {
        "m-1": "June 1, 2027; Google suggests `m-2`",
        "m-9": "not listed on Google's page",
    }


def test_our_own_files_are_still_readable():
    root = Path(__file__).parents[2]
    assert "gemini-3.8-flash" in watch.models_used((root / "config.yaml").read_text())
    lock = (root / "uv.lock").read_text()
    assert "?" not in [watch.locked(lock, p) for p in watch.PACKAGES]


def test_an_outage_is_said_and_nobody_is_notified(monkeypatch):
    def get(url: str) -> str:
        if "changelog" in url:
            return f"## {datetime.now(UTC):%B %d, %Y} {{#x}}\nThanks @somebody"
        raise OSError

    monkeypatch.setattr(watch, "get", get)
    text, failed = watch.report(datetime(2026, 1, 1, tzinfo=UTC))
    assert failed == 3 and "Could not be read (OSError)" in text
    assert "@somebody" not in text and "somebody" in text
