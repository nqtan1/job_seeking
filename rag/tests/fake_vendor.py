"""The models' servers, played locally: Google's three REST calls and an OpenAI-compatible server.
Vectors are bags of words, so texts sharing words are close; the graph is what a test declares."""

import hashlib
import json
import re
from typing import Any

import httpx

DIM = 64


def vector(text: str, dim: int = DIM) -> list[float]:
    v = [0.0] * dim
    for word in re.findall(r"\w+", text.lower()):
        v[int.from_bytes(hashlib.sha256(word.encode()).digest()[:4]) % dim] += 1.0
    v[0] += 0.01  # never the zero vector: it has no cosine
    return v


class Vendor:
    def __init__(self) -> None:
        self.requests: list[tuple[str, dict[str, Any], httpx.Headers]] = []
        # a sentence found in a passage -> (source, relation, target)
        self.facts: dict[str, tuple[str, str, str]] = {}
        self.fail: dict[str, int] = {}  # part of the URL -> status
        self.garble: str | None = None  # an answer about this text is cut short

    def sent(self, part: str) -> list[dict[str, Any]]:
        return [body for url, body, _ in self.requests if part in url]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        url, body = str(request.url), json.loads(request.content)
        self.requests.append((url, body, request.headers))
        for part, status in self.fail.items():
            if part in url:
                return httpx.Response(status, json={"error": "secret vendor text"})
        return httpx.Response(200, json=self._answer(url, body))

    def _answer(self, url: str, body: dict[str, Any]) -> dict[str, Any]:
        if url.endswith(":predict"):
            text = body["instances"][0]["content"]
            stats = {"token_count": len(text.split())}
            return {
                "predictions": [
                    {"embeddings": {"values": vector(text), "statistics": stats}}
                ]
            }
        if url.endswith("/embeddings"):  # another model: another vector length
            rows = [
                {"index": i, "embedding": vector(t, 32)}
                for i, t in enumerate(body["input"])
            ]
            return {"data": rows, "usage": {"prompt_tokens": 7}}
        if url.endswith(":rank"):
            words = set(re.findall(r"\w+", body["query"].lower()))
            scored = [
                {
                    "id": r["id"],
                    "score": len(words & set(re.findall(r"\w+", r["content"].lower()))),
                }
                for r in body["records"]
            ]
            return {"records": scored}
        if url.endswith("/rerank"):
            n = len(body["documents"])
            return {"results": [{"index": i, "relevance_score": i} for i in range(n)]}
        google = url.endswith(":generateContent")
        text = (
            body["contents"][0]["parts"][0]["text"]
            if google
            else body["messages"][1]["content"]
        )
        answer = self._graph(text)
        if google:
            return {
                "candidates": [{"content": {"parts": [{"text": answer}]}}],
                "usageMetadata": {
                    "promptTokenCount": 100,
                    "candidatesTokenCount": 10,
                    "thoughtsTokenCount": 5,
                },
            }
        return {
            "choices": [{"message": {"content": answer}}],
            "usage": {"prompt_tokens": 50, "completion_tokens": 5},
        }

    def _graph(self, text: str) -> str:
        if self.garble and self.garble in text:
            return '{"entities": [{"p": 1, "na'
        entities, relations = [], []
        for p, passage in re.findall(
            r'<passage p="(\d+)">\n(.*?)\n</passage>', text, re.DOTALL
        ):
            for sentence, (s, r, t) in self.facts.items():
                if sentence in passage:
                    entities += [
                        {"p": int(p), "name": x, "type": "other"} for x in (s, t)
                    ]
                    relations.append(
                        {"p": int(p), "source": s, "relation": r, "target": t}
                    )
        return json.dumps({"entities": entities, "relations": relations})
