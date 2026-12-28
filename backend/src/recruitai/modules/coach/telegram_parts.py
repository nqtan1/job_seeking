"""What the Assistant looks like in a Telegram chat (ADR 0090): the fixed texts, an answer and a card
as plain text, and the buttons. Plain text only (no parse_mode): nothing in it is markup."""

import json
import re
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from recruitai.ai import blocks
from recruitai.core import tools as registry
from recruitai.core.language import Language
from recruitai.core.telegram import MAX_MESSAGE, Buttons
from recruitai.core.tools import one_line, visible
from recruitai.modules.agents.flows import runs as flow_runs
from recruitai.modules.agents.flows.models import FlowRunStep
from recruitai.modules.coach.schemas import Citation, ProposalMeta

MAX_PARTS = 3  # messages of one answer; the rest is in the app
MAX_SOURCES = 5
RUN_LINK = "/automations/runs/"
# cards that are only confirmed on the web
WEB_ONLY = frozenset({"calendar_delete_event"})
# args that are ids, machine copies, or already said by the card's summary
_HIDDEN = frozenset(
    {"graph", "colors", "new_start", "new_end", "start", "end", "ai_max", "minutes"}
)

TEXT: dict[str, dict[Language, str]] = {
    "start": {"en": "Start", "fr": "Démarrer", "vi": "Bắt đầu"},
    "confirm": {"en": "Confirm", "fr": "Confirmer", "vi": "Xác nhận"},
    "cancel": {"en": "Cancel", "fr": "Annuler", "vi": "Hủy"},
    "show": {"en": "Show", "fr": "Afficher", "vi": "Xem"},
    "approve": {"en": "Approve", "fr": "Approuver", "vi": "Phê duyệt"},
    "reject": {"en": "Reject", "fr": "Rejeter", "vi": "Từ chối"},
    "change": {
        "en": "To change it, just write what to change.",
        "fr": "Pour modifier, écrivez simplement ce qu'il faut changer.",
        "vi": "Muốn đổi, bạn chỉ cần nhắn điều cần đổi.",
    },
    "untrusted": {
        "en": "Warning: suggested after reading content from outside. Check it before you confirm.",
        "fr": "Attention : proposé après lecture d'un contenu extérieur. Vérifiez avant de confirmer.",
        "vi": "Cảnh báo: đề xuất này có sau khi đọc nội dung bên ngoài. Hãy kiểm tra trước khi xác nhận.",
    },
    "web_only": {
        "en": "Confirm this one in the app:",
        "fr": "Confirmez celle-ci dans l'application :",
        "vi": "Hãy xác nhận việc này trong ứng dụng:",
    },
    "more": {
        "en": "The rest is in the app:",
        "fr": "La suite est dans l'application :",
        "vi": "Phần còn lại ở trong ứng dụng:",
    },
    "goal": {"en": "Goal", "fr": "Objectif", "vi": "Mục tiêu"},
    "search": {
        "en": "Search: {query}",
        "fr": "Recherche : {query}",
        "vi": "Tìm: {query}",
    },
    "job_steps": {
        "en": "1. Find up to 5 new offers\n2. Check your fit with each one\n3. From {fit}/100: a letter, interview questions, CV advice and a tracker card",
        "fr": "1. Chercher jusqu'à 5 nouvelles offres\n2. Évaluer votre adéquation avec chacune\n3. À partir de {fit}/100 : une lettre, des questions d'entretien, des conseils pour le CV et une fiche de suivi",
        "vi": "1. Tìm tối đa 5 tin tuyển dụng mới\n2. Đánh giá mức phù hợp với từng tin\n3. Từ {fit}/100: thư xin việc, câu hỏi phỏng vấn, góp ý CV và thẻ theo dõi",
    },
    "keep": {
        "en": "Runs once now. Its schedule does not change.",
        "fr": "Une exécution maintenant. Sa planification ne change pas.",
        "vi": "Chạy một lần ngay bây giờ. Lịch chạy không thay đổi.",
    },
    "hourly": {"en": "Every hour", "fr": "Toutes les heures", "vi": "Mỗi giờ"},
    "daily": {
        "en": "Every day at {at}",
        "fr": "Tous les jours à {at}",
        "vi": "Hằng ngày lúc {at}",
    },
    "weekly": {
        "en": "Every {day} at {at}",
        "fr": "Chaque {day} à {at}",
        "vi": "Mỗi {day} lúc {at}",
    },
    "work_max": {
        "en": "At most {ai} AI uses and {minutes} minutes.",
        "fr": "Au plus {ai} utilisations de l'IA et {minutes} minutes.",
        "vi": "Tối đa {ai} lượt AI và {minutes} phút.",
    },
    "ai_per_day": {
        "en": "AI calls a day: about {n}",
        "fr": "Appels IA par jour : environ {n}",
        "vi": "Số lần gọi AI mỗi ngày: khoảng {n}",
    },
    "done": {"en": "Done.", "fr": "Fait.", "vi": "Đã xong."},
    "cancelled": {"en": "Cancelled.", "fr": "Annulé.", "vi": "Đã hủy."},
    "failed": {
        "en": "It did not run ({code}). The app says more.",
        "fr": "Non exécuté ({code}). Voir l'application.",
        "vi": "Chưa chạy được ({code}). Xem trong ứng dụng.",
    },
    "expired": {
        "en": "Expired. Ask me again.",
        "fr": "Expiré. Redemandez-le-moi.",
        "vi": "Đã hết hạn. Hãy nhờ tôi lại.",
    },
    "decided": {
        "en": "Already answered.",
        "fr": "Déjà répondu.",
        "vi": "Đã trả lời rồi.",
    },
    "gone": {
        "en": "This is no longer there.",
        "fr": "Ceci n'existe plus.",
        "vi": "Mục này không còn nữa.",
    },
    "approved": {
        "en": "Approved. The run goes on.",
        "fr": "Approuvé. L'exécution continue.",
        "vi": "Đã phê duyệt. Lần chạy tiếp tục.",
    },
    "rejected": {
        "en": "Rejected. The run stops here.",
        "fr": "Rejeté. L'exécution s'arrête ici.",
        "vi": "Đã từ chối. Lần chạy dừng ở đây.",
    },
    "quota": {
        "en": "Today's AI limit is reached. Try again tomorrow.",
        "fr": "La limite IA du jour est atteinte. Réessayez demain.",
        "vi": "Đã hết hạn mức AI hôm nay. Hãy thử lại vào ngày mai.",
    },
    "down": {
        "en": "The AI service is not answering. Try again in a moment.",
        "fr": "Le service IA ne répond pas. Réessayez dans un instant.",
        "vi": "Dịch vụ AI chưa phản hồi. Hãy thử lại sau ít phút.",
    },
    "busy": {
        "en": "I am still answering in the app. Write again in a moment.",
        "fr": "Je réponds encore dans l'application. Réécrivez dans un instant.",
        "vi": "Tôi đang trả lời trong ứng dụng. Hãy nhắn lại sau ít phút.",
    },
    "error": {
        "en": "I could not answer that. Try again, or open the app.",
        "fr": "Je n'ai pas pu répondre. Réessayez ou ouvrez l'application.",
        "vi": "Tôi chưa trả lời được. Hãy thử lại hoặc mở ứng dụng.",
    },
}
_DAYS: dict[Language, tuple[str, ...]] = {
    "en": (
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
        "Sunday",
    ),
    "fr": ("lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"),
    "vi": ("thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"),
}


def say(key: str, language: Language, **values: object) -> str:
    return TEXT[key][language].format(**values)


_MARKDOWN = (
    (
        re.compile(r"^[ \t]*(```.*|\|?[ \t]*:?-{3,}[-:| \t]*)\n?", re.MULTILINE),
        "",
    ),  # fences, rules
    (re.compile(r"^#{1,6}[ \t]+", re.MULTILINE), ""),
    (re.compile(r"\*\*(.+?)\*\*|__(.+?)__"), r"\1\2"),
    (re.compile(r"`([^`\n]+)`"), r"\1"),
)
_LINK = re.compile(r"!?\[([^\]\n]*)\]\(([^)\s]+)\)")


def _address(uri: str, base_url: str) -> str:
    return base_url + uri if uri.startswith("/") else uri


def plain(text: str, base_url: str) -> str:
    """Markdown as readable plain text; a link shows its address."""
    out = blocks.plain(text)
    for pattern, to in _MARKDOWN:
        out = pattern.sub(to, out)
    return _LINK.sub(lambda m: f"{m[1]} ({_address(m[2], base_url)})", out).strip()


def split(text: str, more: str) -> list[str]:
    """At most ``MAX_PARTS`` messages, cut between paragraphs where it can; ``more`` ends a cut one."""
    parts: list[str] = []
    rest = text.strip()
    while rest and len(parts) < MAX_PARTS:
        room = MAX_MESSAGE
        if len(parts) == MAX_PARTS - 1 and len(rest) > room:
            room -= len(more) + 2
        cut = len(rest)
        if cut > room:
            cuts = (rest.rfind(sep, 0, room + 1) for sep in ("\n\n", "\n", " "))
            cut = next((c for c in cuts if c > 0), room)
        parts.append(rest[:cut].rstrip())
        rest = rest[cut:].lstrip()
    if rest:
        parts[-1] += f"\n\n{more}"
    return parts


def sources(citations: list[Citation], base_url: str) -> str:
    return "\n".join(
        f"[{n}] {one_line(c.title)[:120]}: {_address(c.uri, base_url)}"
        for n, c in enumerate(citations[:MAX_SOURCES], 1)
    )


def _schedule(args: dict[str, str], language: Language) -> str:
    cadence = args.get("cadence", "")
    if cadence not in ("keep", "hourly", "daily", "weekly"):
        return ""
    day = args.get("weekday", "")
    name = _DAYS[language][int(day)] if day.isdigit() and int(day) < 7 else ""
    return say(cadence, language, at=args.get("at_time", ""), day=name)


def _plan_steps(args: dict[str, str]) -> list[str]:
    """The steps with the text the plan puts in them, then the values the run starts with."""
    lines: list[str] = []
    try:
        for n, s in enumerate(json.loads(args.get("steps", "")), 1):
            who = one_line(s.get("who") or "")[:60]
            if (
                who in registry.all()
            ):  # a tool's id says nothing to a person: its title does
                who = ""
            lines.append(
                f"{n}. {one_line(s['title'])[:120]}" + (f" ({who})" if who else "")
            )
            if given := one_line(visible(s.get("with") or "")):
                lines.append(f"   {given}")
        for name, value in json.loads(args.get("inputs") or "{}").items():
            shown = one_line(visible(str(value)))
            lines.append(f"{name.replace('_', ' ')}: {shown}")
    except (ValueError, KeyError, TypeError, AttributeError):
        return []
    return lines


def _details(card: ProposalMeta, language: Language) -> list[str]:
    args: dict[str, Any] = card.args
    if card.tool == "make_plan":
        goal = one_line(args.get("goal", ""))
        said = goal in card.summary
        lines = [] if said else [f"{say('goal', language)}: {goal}"]
        if args.get("kind") == "job_search":
            lines.append(say("job_steps", language, fit=args.get("min_fit", "")))
            lines.append(say("search", language, query=one_line(args.get("query", ""))))
        else:
            lines += _plan_steps(args)
        lines.append(_schedule(args, language))
        if args.get("ai_per_day"):
            lines.append(say("ai_per_day", language, n=args["ai_per_day"]))
        return [line for line in lines if line]
    lines = [
        visible(value).strip()
        for name, value in args.items()
        if name not in _HIDDEN
        and not name.endswith("_id")
        and value not in card.summary
    ]
    if card.tool == "start_work":
        ai, minutes = args.get("ai_max", ""), args.get("minutes", "")
        lines.append(say("work_max", language, ai=ai, minutes=minutes))
    return lines


def card(
    proposal: ProposalMeta, language: Language, chat_url: str
) -> tuple[str, Buttons | None]:
    """One proposed action: its text and its buttons (none: confirmed in the app)."""
    lines = [proposal.summary, *_details(proposal, language)]
    if proposal.untrusted:
        lines.append(say("untrusted", language))
    # too long for one message: nobody confirms here what they cannot read whole
    if proposal.tool in WEB_ONLY or len("\n".join(lines)) > MAX_MESSAGE - 200:
        lines = [part[:1_000] for part in lines[:3]]
        lines.append(f"{say('web_only', language)} {chat_url}")
        return "\n".join(lines), None
    lines.append(say("change", language))
    yes = "start" if proposal.tool == "make_plan" else "confirm"
    data = f"a:{proposal.action_id.hex}"
    row = [
        (say(yes, language), f"{data}:y"),
        (say("cancel", language), f"{data}:n"),
    ]
    return "\n".join(lines), [row]


async def waiting_reviews(
    db: AsyncSession, *, org_id: UUID, run_id: UUID
) -> list[FlowRunStep]:
    """The review steps a run waits on (404 for another org's run)."""
    _, steps, _ = await flow_runs.run_detail(db, org_id=org_id, run_id=run_id)
    return [
        s
        for s in steps
        if s.status == "waiting" and (s.output or {}).get("kind") == "review"
    ]


def review_buttons(run_id: UUID, node_id: UUID, language: Language) -> Buttons:
    data = f"r:{run_id.hex}:{node_id.hex[:8]}"
    return [
        [
            (say("show", language), f"{data}:s"),
            (say("approve", language), f"{data}:y"),
            (say("reject", language), f"{data}:n"),
        ]
    ]
