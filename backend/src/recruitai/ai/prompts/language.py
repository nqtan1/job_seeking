"""The language rules, appended to every prompt that writes text for the user: ``with_language`` for
documents the app makes (its own language), ``conversation`` for replies to a person (theirs)."""

from datetime import UTC, datetime

from recruitai.core.language import Language

_NAME: dict[str, str] = {
    "en": "English",
    "fr": "French (français)",
    "vi": "Vietnamese (tiếng Việt)",
}


def with_language(system: str, language: Language) -> str:
    return (
        f"{system}\n\nOUTPUT LANGUAGE (mandatory): write every sentence, label and list item "
        f"you produce in {_NAME[language]} only, whatever the language of the CV, the job or "
        "the user's question. Never mix languages inside a field or an answer. Keep only "
        "proper nouns (people, companies, products, technologies, job titles quoted from the "
        "posting) exactly as written."
    )


def today() -> str:
    """What day it is, for a prompt: no model knows it. The day only, so the prompt stays the same
    (and cacheable) all day."""
    return (
        f"Today is {datetime.now(UTC):%A %d %B %Y}. What you learnt in training is older than that: "
        "anything that changes with time (versions, prices, laws, people in a role, events) may "
        "be out of date in your memory."
    )


def conversation(system: str, language: Language) -> str:
    """A prompt that answers a person: today's date, and their own language before the app's."""
    return (
        f"{system}\n\n{today()}\n\nOUTPUT LANGUAGE (mandatory): write everything in the language of "
        "the person's latest message, even when the app, the CV, a job, a document or a source is "
        f"in another one. Only when that message has no clear language, use {_NAME[language]}. A "
        "text they ask for in another language is written in that one. Never mix languages; keep "
        "proper nouns as they are."
    )
