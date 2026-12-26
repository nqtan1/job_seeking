"""Two runs of ``test_live_quality.py`` side by side, without saying which is which: read, choose, then
open the key.

    uv run python -m tests.evals.quality.compare /tmp/before /tmp/after /tmp/blind"""

import json
import random
import sys
from pathlib import Path


def _said(run: dict) -> str:
    return "\n\n".join(f"> {t['ask']}\n\n{t['reply']}" for t in run["turns"])


def compare(one: Path, two: Path, out: Path) -> int:
    out.mkdir(parents=True, exist_ok=True)
    key, pages = {}, []
    for file in sorted(one.glob("*.json")):
        if not (two / file.name).exists():
            continue
        pair = [(str(d), json.loads((d / file.name).read_text())) for d in (one, two)]
        random.shuffle(pair)
        key[file.stem] = {
            side: {
                "run": where,
                **{k: run[k] for k in ("seconds", "calls", "failures")},
            }
            for side, (where, run) in zip("AB", pair, strict=True)
        }
        sides = "\n\n".join(
            f"## {file.stem}: {s}\n\n{_said(run)}"
            for s, (_, run) in zip("AB", pair, strict=True)
        )
        pages.append(f"# {file.stem}\nA good answer: {pair[0][1]['need']}\n\n{sides}")
    (out / "answers.md").write_text("\n\n---\n\n".join(pages))
    (out / "key.json").write_text(json.dumps(key, indent=1))
    return len(pages)


if __name__ == "__main__":
    print(compare(*(Path(a) for a in sys.argv[1:4])), "cases")
