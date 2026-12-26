"""How hard the model thinks about one message (ADR 0086), decided by code: a model asked to choose
would cost a call of its own. Only the two clear cases move; anything else stays at the setting."""

import re

from recruitai.ai.gateway import Effort

LONG = 600  # characters: a request with that much in it has several parts
_SMALL_TALK = re.compile(
    r"\W*(thanks?|thank you|thx|ok(ay)?|great|perfect|hi|hello|hey|bye|good (morning|evening|night)"
    r"|merci|bonjour|bonsoir|salut|super|parfait|au revoir|bonne (journée|soirée|nuit)"
    r"|c[ảá]m ơn|cám ơn|xin chào|chào|tạm biệt|tuyệt vời|được rồi)\b[^?\n]{0,40}",
    re.IGNORECASE,
)
_DEEP = re.compile(
    r"\b(compare|versus|vs|pros and cons|trade-?offs?|strategy|step by step|analy[sz]e|prove"
    r"|comparer?|comparaison|stratégie|étape par étape|démontrer?"
    r"|so sánh|chiến lược|từng bước|phân tích|chứng minh|kế hoạch)\b",
    re.IGNORECASE,
)


def effort_of(message: str, *, files: bool) -> Effort | None:
    """``None``: the usual level (``ai_thinking_level``)."""
    said = message.strip()
    if files or len(said) >= LONG or said.count("?") >= 3 or _DEEP.search(said):
        return "high"
    return "low" if _SMALL_TALK.fullmatch(said) else None
