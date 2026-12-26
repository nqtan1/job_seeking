"""What changed this week in the technology the app stands on (ADR 0087): official pages only, no
model call, no secret. Prints one Markdown report; ``.github/workflows/tech-watch.yml`` files it as an
issue. It never changes a model: a person runs ``backend/tests/evals/quality`` and decides.

    python3 .github/scripts/tech_watch.py [days]"""

import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = "https://ai.google.dev/gemini-api/docs"
MCP_BLOG = "https://blog.modelcontextprotocol.io/index.xml"
PACKAGES = ("google-genai", "mcp", "openai")
MAX_BYTES = 2_000_000
MAX_NEWS = 12_000  # characters of release notes


def get(url: str) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "tech-watch"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        return answer.read(MAX_BYTES).decode()


def models_used(config: str) -> list[str]:
    return sorted(set(re.findall(r"\bmodel: ([a-z][\w.-]+)", config)))


def release_notes(page: str, since: datetime) -> str:
    """The dated sections of Google's changelog that are not older than ``since``."""
    kept = []
    for part in re.split(r"^## ", page, flags=re.MULTILINE)[1:]:
        title, _, body = part.partition("\n")
        try:
            named = f"{title.split('{')[0].strip()} +0000"
            day = datetime.strptime(named, "%B %d, %Y %z")
        except ValueError:
            continue
        if day >= since:
            kept.append(f"### {title.split('{')[0].strip()}\n{body.strip()}")
    return "\n\n".join(kept).replace("](/docs", f"]({DOCS}")


def shutdowns(page: str, models: list[str]) -> dict[str, str]:
    """For each of our models, what Google's table says of its end ("not listed" when absent)."""
    out = dict.fromkeys(models, "not listed on Google's page")
    for row in re.findall(r"<tr>(.*?)</tr>", page, flags=re.DOTALL):
        cells = [
            " ".join(re.sub(r"<[^>]+>", " ", c).split())
            for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", row, flags=re.DOTALL)
        ]
        name = cells[0].strip("`") if cells else ""
        if name in out and len(cells) >= 3:
            better = (
                f"; Google suggests {cells[3]}" if len(cells) > 3 and cells[3] else ""
            )
            out[name] = (cells[2] or "no date given") + better
    return out


def posts(feed: str, since: datetime) -> list[str]:
    out = []
    for item in ET.fromstring(feed).iter("item"):
        when = parsedate_to_datetime(item.findtext("pubDate", ""))
        if when >= since:
            out.append(f"- [{item.findtext('title')}]({item.findtext('link')})")
    return out


def locked(lock: str, package: str) -> str:
    found = re.search(rf'name = "{re.escape(package)}"\nversion = "([^"]+)"', lock)
    return found[1] if found else "?"


def report(since: datetime) -> tuple[str, int]:
    """The report and how many of its sources could not be read."""
    models = models_used((ROOT / "backend/config.yaml").read_text())
    lock = (ROOT / "backend/uv.lock").read_text()

    def our_models() -> str:
        table = shutdowns(get(f"{DOCS}/deprecations.md.txt"), models)
        return "\n".join(f"- `{m}`: {said}" for m, said in table.items())

    def packages() -> str:
        lines = []
        for p in PACKAGES:
            new = json.loads(get(f"https://pypi.org/pypi/{p}/json"))["info"]["version"]
            old = locked(lock, p)
            lines.append(
                f"- {p}: {old}" + ("" if new == old else f" → **{new}** is out")
            )
        return "\n".join(lines)

    def news() -> str:
        text = release_notes(get(f"{DOCS}/changelog.md.txt"), since)
        cut = f"\n\n(cut here, the rest is on [the page]({DOCS}/changelog))"
        return text if len(text) <= MAX_NEWS else text[:MAX_NEWS] + cut

    sections = {
        "Our models: when they end": our_models,
        "New from Google": news,
        "New about outside tools (MCP)": lambda: "\n".join(posts(get(MCP_BLOG), since)),
        "Our packages": packages,
    }
    out, failed = [], 0
    for title, read in sections.items():
        try:
            body = read() or "Nothing new."
        except (OSError, ValueError, KeyError, TypeError, ET.ParseError) as exc:
            body, failed = (
                f"Could not be read ({type(exc).__name__}). Look by hand.",
                failed + 1,
            )
        out.append(f"## {title}\n{body}")
    out.append(
        "## Before changing a model\nRun `backend/tests/evals/quality` with `QUALITY_MODEL=<model>` (paid), "
        "compare the two sets of answers blind (`compare.py`), and check the model is served in our region."
    )
    # outsiders' text: it must not notify anybody
    return "\n\n".join(out).replace("@", "@\u200b"), failed


if __name__ == "__main__":
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 8  # weekly, one day of overlap
    text, missing = report(datetime.now(UTC) - timedelta(days=days))
    print(text)
    sys.exit(missing == 4)
