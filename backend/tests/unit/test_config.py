import pytest
from pydantic import ValidationError

from recruitai.ai import gemini
from recruitai.config import AGENTS, Settings
from recruitai.core.errors import UpstreamUnavailable

DB = "postgresql+psycopg://u:p@localhost:5432/x_test"

# Every prod-only guard test starts from a baseline that satisfies every *other* prod guard,
# then flips exactly the one setting under test. Keeps new guards from silently breaking
# older tests the way individually-patched env vars did.
PROD_OK = {
    "ENV": "prod",
    "DATABASE_URL": DB,
    "FIREBASE_PROJECT_ID": "prod-project",
    "STORAGE_BACKEND": "gcs",
}


def _set(monkeypatch, overrides: dict[str, str | None] | None = None) -> None:
    monkeypatch.delenv("FIREBASE_AUTH_EMULATOR_HOST", raising=False)  # set by conftest
    for key, value in {**PROD_OK, **(overrides or {})}.items():
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)


def test_missing_required_settings_fail_fast(monkeypatch):
    monkeypatch.delenv("ENV", raising=False)
    monkeypatch.setenv("DATABASE_URL", DB)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)

    monkeypatch.setenv("ENV", "local")
    monkeypatch.delenv("DATABASE_URL")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_prod_baseline_is_valid(monkeypatch):
    """Sanity check for the fixture above: if this fails, every guard test below is
    meaningless (it would "pass" only because the baseline itself never validates)."""
    _set(monkeypatch)
    Settings(_env_file=None)


def test_prod_refuses_the_firebase_emulator(monkeypatch):
    _set(monkeypatch, {"FIREBASE_AUTH_EMULATOR_HOST": "localhost:9099"})
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_files_of_a_deployed_app_outlive_its_container(monkeypatch):
    _set(monkeypatch, {"STORAGE_BACKEND": None})  # defaults to "local"
    with pytest.raises(ValidationError):
        Settings(_env_file=None)
    monkeypatch.setenv("LOCAL_STORAGE_PERSISTENT", "true")  # a volume (ADR 0097)
    Settings(_env_file=None)
    monkeypatch.setenv("STORAGE_BACKEND", "s3")
    with pytest.raises(ValidationError, match="S3_BUCKET"):
        Settings(_env_file=None)
    monkeypatch.setenv("S3_BUCKET", "b")
    Settings(_env_file=None)


def test_a_short_or_broken_key_is_refused_and_never_printed(monkeypatch):
    _set(monkeypatch, {"SECRETS_BACKEND": "env"})
    for name, bad, good in (
        ("SECRETS_KEY", "bm90LTMyLWJ5dGVz", "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="),
        ("SERVICE_TOKEN", "too-short", "x" * 32),
    ):  # fmt: skip
        monkeypatch.setenv(name, bad)
        with pytest.raises(ValidationError, match=name) as refused:
            Settings(_env_file=None)
        assert bad not in str(refused.value)
        monkeypatch.setenv(name, good)
        Settings(_env_file=None)


def test_prod_takes_a_compatible_server_only_by_name_and_over_tls(monkeypatch):
    _set(monkeypatch)
    agents = {a: {"provider": "gemini"} for a in AGENTS} | {
        "coach": {"provider": "qwen"}
    }
    with pytest.raises(ValidationError):
        Settings(_env_file=None, agents=agents)
    named = {"ai_provider": "qwen", "qwen_model_name": "m"}
    with pytest.raises(ValidationError, match="https"):
        Settings(_env_file=None, qwen_base_url="http://models.example/v1", **named)
    s = Settings(_env_file=None, qwen_base_url="https://models.example/v1", **named)
    for url in ("anthropic_base_url", "openai_base_url", "qwen_vl_base_url"):
        with pytest.raises(ValidationError, match="https"):
            Settings(_env_file=None, **{url: "http://models.example"})
    # a free Gemini key does not count in prod, and Vertex is never left to guess its region
    with pytest.raises(UpstreamUnavailable):
        gemini.build_client(Settings(_env_file=None, gemini_api_key="k"))
    assert (s.provider_for("fit@1"), s.agent_model("fit@1", "")) == ("qwen", "m")


def test_every_agent_must_be_routed(monkeypatch):
    _set(monkeypatch, {"ENV": "local", "STORAGE_BACKEND": "local"})
    monkeypatch.setenv(
        "CONFIG_FILE", ""
    )  # init values are deep-merged with the test yaml
    with pytest.raises(ValidationError, match="missing"):
        Settings(_env_file=None, agents={"fit": {"provider": "qwen"}})


def test_gemini_auth_is_detected_from_env(monkeypatch):
    _set(monkeypatch, {"ENV": "local", "STORAGE_BACKEND": "local"})
    assert Settings(_env_file=None).gemini_auth == "vertex"  # no key
    assert Settings(_env_file=None, gemini_api_key="k").gemini_auth == "api_key"
    both = Settings(_env_file=None, gemini_api_key="k", google_genai_use_vertexai=True)
    assert both.gemini_auth == "vertex"
    _set(monkeypatch)  # prod ignores a key, unless it is said to be a paid one
    assert Settings(_env_file=None, gemini_api_key="k").gemini_auth == "vertex"
    paid = Settings(_env_file=None, gemini_api_key="k", gemini_paid_key=True)
    assert paid.gemini_auth == "api_key"


def test_prod_cannot_disable_app_check(monkeypatch):
    _set(monkeypatch, {"APP_CHECK_ENFORCED": "false"})
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_qwen_vl_key_accepts_the_short_env_name(monkeypatch):
    _set(monkeypatch, {"ENV": "local", "QWEN_VL_KEY": "k"})
    assert Settings(_env_file=None).qwen_vl_api_key == "k"  # type: ignore[call-arg]


def test_config_yaml_is_overridden_by_env(monkeypatch, tmp_path):
    f = tmp_path / "config.yaml"
    f.write_text(
        "ai_daily_quota_per_user: 7\nagents:\n"
        + "".join(f"  {a}: {{provider: qwen, model: m}}\n" for a in AGENTS)
    )
    _set(monkeypatch, {"ENV": "local", "STORAGE_BACKEND": "local"})
    monkeypatch.setenv("CONFIG_FILE", str(f))
    s = Settings(_env_file=None)
    assert (s.provider_for("fit@1"), s.ai_daily_quota_per_user) == ("qwen", 7)
    monkeypatch.setenv("AI_DAILY_QUOTA_PER_USER", "9")
    assert Settings(_env_file=None).ai_daily_quota_per_user == 9


def test_agent_model_override(monkeypatch):
    _set(monkeypatch, {"ENV": "local", "STORAGE_BACKEND": "local"})
    agents = {a: {"provider": "gemini"} for a in AGENTS} | {
        "fit": {"provider": "qwen", "model": "big"}
    }
    s = Settings(_env_file=None, agents=agents)
    assert (s.provider_for("fit@1"), s.agent_model("fit@1", "dflt")) == ("qwen", "big")
    assert (s.provider_for("coach@1"), s.agent_model("coach@1", "dflt")) == (
        "gemini",
        "dflt",
    )


def test_shipped_config_files_load_as_prod(monkeypatch):
    """config.prod.yaml is baked into the images: a typo there only shows at deploy time, when
    the migrate job dies parsing it (2026-10-14)."""
    from pathlib import Path

    root = Path(__file__).parents[2]
    for name in ("config.yaml", "config.prod.yaml"):
        _set(monkeypatch, {"CONFIG_FILE": str(root / name)})
        if name == "config.yaml":  # the dev file may name non-prod providers
            monkeypatch.setenv("ENV", "local")
            monkeypatch.setenv("STORAGE_BACKEND", "local")
        assert set(Settings(_env_file=None).agents) >= set(AGENTS), name  # type: ignore[call-arg]


def test_every_prompt_sent_to_the_gateway_has_a_route(monkeypatch):
    """A feature with no route fails every call (the diary, 2026-12-26)."""
    import re
    from pathlib import Path

    root = Path(__file__).parents[2]
    used = {
        name
        for source in (root / "src").rglob("*.py")
        for name in re.findall(r'"([a-z_]+)@[a-z_]*\d+"', source.read_text())
    } - {"roles"}  # a label of a list, never sent as a feature
    assert "diary" in used and used <= set(AGENTS)
    # without a route's own model, a tier falls back to one the app offers today
    _set(monkeypatch, {"CONFIG_FILE": str(root / "config.yaml"), "ENV": "local"})
    monkeypatch.setenv("STORAGE_BACKEND", "local")
    offered = {m.model for m in Settings(_env_file=None).chat_models}  # type: ignore[call-arg]
    defaults = {
        Settings.model_fields[f].default for f in ("gemini_flash_lite", "gemini_flash")
    }
    assert defaults <= offered


def test_one_setting_moves_every_agent_to_another_vendor(monkeypatch):
    from pathlib import Path

    root = Path(__file__).parents[2]
    for name in ("GOOGLE_CLOUD_PROJECT", "GEMINI_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    for file in ("config.yaml", "config.prod.yaml"):
        _set(monkeypatch, {"CONFIG_FILE": str(root / file), "AI_PROVIDER": ""})
        before = Settings(_env_file=None)  # type: ignore[call-arg]
        assert before.ai_provider is None

        def moved(provider: str, **keys: str) -> Settings:
            monkeypatch.setenv("AI_PROVIDER", provider)
            return Settings(_env_file=None, voice_enabled=True, **keys)  # type: ignore[call-arg]

        s = moved("anthropic", anthropic_api_key="k", openai_api_key="k")
        for agent, was in before.agents.items():
            if not agent.startswith("voice_"):
                fast = was.model == "gemini-3.5-flash-lite"
                assert s.agents[agent].model == (
                    "claude-haiku-5-5" if fast else "claude-sonnet-5-6"
                ), agent
        assert {m.provider for m in s.chat_models} == {"anthropic"}
        # what Claude does not do goes to the other vendor that has a key
        assert (s.embed_provider, s.provider_for("voice_speak@1")) == (
            "openai",
            "openai",
        )
        assert s.voice_enabled
        assert not moved("anthropic", anthropic_api_key="k").voice_enabled

        s = moved("openai", openai_api_key="k")
        assert {a.provider for a in s.agents.values()} == {"openai"}
        # an index made before the move is still read with the model that made it
        assert s.provider_of_embeddings("gemini-embedding-001") == "gemini"
        # every model has its weight: an unknown one counts as the dearest
        used = {a.model for a in s.agents.values()} | {s.embed_model}
        assert used <= set(s.token_weights)
