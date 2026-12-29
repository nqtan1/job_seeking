"""``recruitai.smoke``: what it reports. The checks themselves only mean something against a real
deployment; the worker one runs for real in ``integration/test_smoke_worker.py``."""

from pathlib import Path

import yaml

from recruitai import smoke
from recruitai.ai.gateway import QuotaExceeded
from recruitai.config import AgentLLM, get_settings

PROD = Path(__file__).parents[2] / "config.prod.yaml"


async def _ok() -> None: ...


async def _down() -> None:
    raise ConnectionError("postgres://user:secret@host")


async def _quota() -> None:
    raise QuotaExceeded()


async def test_one_failure_fails_the_run_after_every_check_and_prints_no_detail(capsys):
    assert await smoke.run({"a": _down, "b": _ok}) is False
    out = capsys.readouterr().out
    assert "a: FAILED ConnectionError" in out and "b: ok" in out
    assert "secret" not in out


async def test_a_used_up_quota_is_not_a_failed_deploy(capsys):
    assert await smoke.run({"model": _quota}) is True
    assert "skipped" in capsys.readouterr().out


def test_each_text_model_is_tried_once():
    deployed = yaml.safe_load(PROD.read_text())["agents"]
    settings = get_settings().model_copy(
        update={"agents": {k: AgentLLM(**v) for k, v in deployed.items()}}
    )
    models = [settings.agent_model(f, "") for f in smoke.features(settings)]
    assert models and len(models) == len(set(models))
    assert not any("tts" in m or "transcribe" in m for m in models)
