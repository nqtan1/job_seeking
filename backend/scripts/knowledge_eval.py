"""Which search finds the right page: today's index (ADR 0058) or the GraphRAG service (ADR 0078)?

    uv run python scripts/knowledge_eval.py <org id> <user id> questions.yaml

Asks both the same questions about a real library, with the app's own settings (RAG_URL set, the
library indexed in both). Real, paid model calls, on that person's daily limits: one per question and
search. Prints counts and ids only, never text of a paper. The file, e.g. 20 questions of which half
need two papers:

    - question: Which institute did Marie Curie direct, and what did it publish?
      expect:                       # every page a good answer needs
        - {document: 0192..., page: 3}
        - {document: 0192..., page: 1}
"""

import asyncio
import sys
from pathlib import Path
from uuid import UUID

import yaml

from recruitai import packs  # noqa: F401  registers the readers the search uses
from recruitai.ai.dependencies import build_llm_gateway
from recruitai.config import get_settings
from recruitai.core.db import create_engine, create_session_factory
from recruitai.modules.documents import knowledge, rag

K = 5
NEAR = 1  # a passage starts on one page and may run into the next
Page = tuple[UUID, int]


def score(expected: list[Page], got: list[Page]) -> tuple[float, float]:
    """(share of the expected pages found, 1 / rank of the first one)."""

    def fits(want: Page, hit: Page) -> bool:
        return want[0] == hit[0] and 0 <= want[1] - hit[1] <= NEAR

    found = sum(any(fits(w, h) for h in got) for w in expected)
    first = next(
        (i for i, h in enumerate(got, 1) if any(fits(w, h) for w in expected)), None
    )
    return found / len(expected), 1 / first if first else 0.0


async def main(org: UUID, user: UUID, file: Path) -> None:
    settings = get_settings()
    if not rag.on():
        sys.exit("RAG_URL is not set")
    totals: dict[str, list[tuple[float, float]]] = {"today": [], "graph": []}
    async with create_session_factory(create_engine(settings))() as db:
        llm = build_llm_gateway(settings, db, org_id=org, user_id=user)
        for n, item in enumerate(yaml.safe_load(file.read_text()), 1):
            question = item["question"]
            want = [(UUID(str(e["document"])), int(e["page"])) for e in item["expect"]]
            old = await knowledge.search(db, llm, org_id=org, query=question, k=K)
            new = await rag.search(
                db, org_id=org, user_id=user, query=question, k=K, document_ids=None
            )
            if new is None or new.missing:
                sys.exit("the service does not hold the whole library (yet)")
            totals["today"].append(score(want, [(h.document_id, h.page) for h in old]))
            totals["graph"].append(
                score(want, [(h.document_id, h.page) for h in new.passages])
            )
            print(n, *(f"{k} {v[-1][0]:.2f}" for k, v in totals.items()))
    print(f"\n{'':8}pages found in {K}   first right rank (mean 1/rank)")
    for name, scores in totals.items():
        recall, rank = (sum(s) / len(scores) for s in zip(*scores, strict=True))
        print(f"{name:8}{recall:15.0%}   {rank:.2f}")


if __name__ == "__main__":
    asyncio.run(main(UUID(sys.argv[1]), UUID(sys.argv[2]), Path(sys.argv[3])))
