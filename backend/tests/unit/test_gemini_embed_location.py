"""Embeddings use their own Vertex location: the embedding model is a 404 from the "eu" multi-region
that text generation uses on dev (found 2026-12-20: every library index failed)."""

from unittest.mock import MagicMock, patch

from recruitai.ai import gemini
from recruitai.config import Settings


def _gateway(location: str) -> tuple[gemini.GeminiGateway, MagicMock]:
    settings = Settings.model_validate(
        {
            "google_genai_use_vertexai": True,
            "google_cloud_project": "p",
            "google_cloud_location": location,
        }
    )
    text_client = MagicMock(name="text")
    return gemini.GeminiGateway(
        client=text_client,
        settings=settings,
        db=MagicMock(),
        org_id=MagicMock(),
        user_id=MagicMock(),
    ), text_client


def test_embeddings_leave_the_generation_location():
    gateway, _ = _gateway("eu")
    with patch.object(gemini.genai, "Client") as client:
        assert gateway._embed_client() is client.return_value
    assert client.call_args.kwargs["location"] == "europe-west9"


def test_same_location_reuses_the_client():
    gateway, text_client = _gateway("europe-west9")
    assert gateway._embed_client() is text_client
