"""Everyday requests that got weak answers (owner, 2026-12-24): shallow, missing the question, no tool
used. Synthetic people and papers only. ``need``: what a good answer does, for the blind judge;
``tools``: at least one of them must be used; ``says``: a pattern the last answer must match."""

from dataclasses import dataclass
from typing import Literal

SLM = (
    "Compact Models on Laptops (field notes, 2026). We measured three compact language models on a "
    "laptop with 16 GB of memory and no graphics card. Alder-3B at 4-bit used 2.4 GB and wrote 21 "
    "tokens per second. Birch-8B at 4-bit used 5.6 GB and wrote 9 tokens per second. Cedar-14B at "
    "4-bit used 9.8 GB and wrote 4 tokens per second. On our 400-question reasoning set Alder-3B "
    "scored 41 percent, Birch-8B 63 percent and Cedar-14B 66 percent. We recommend Birch-8B for "
    "daily use: Cedar-14B gains three points and halves the speed. We did not test languages other "
    "than English."
)
BIRCH_FR = (
    "Birch-8B in French (short report, 2026). On a French translation of the 400-question reasoning "
    "set, Birch-8B scored 48 percent, against 63 percent in English. Most errors came from "
    "arithmetic written in words. Fine-tuning on 5,000 French examples raised the score to 57 percent."
)
PAPERS = (SLM, BIRCH_FR)
JOB = {
    "title": "Junior Machine Learning Engineer",
    "company": "Nordlys Data",
    "missions": ["Deploy models behind Python APIs", "Monitor models in production"],
    "tech": ["Python", "FastAPI", "Docker", "MLflow", "PostgreSQL"],
    "text": "Lyon, hybrid, 2 days on site. 0 to 2 years of experience. You join a team of five and "
    "own the serving layer. Docker and a first deployed model are expected; MLflow is a plus.",
}


@dataclass(frozen=True)
class Case:
    id: str
    kind: Literal["chat", "work", "flow"]
    asks: tuple[str, ...]
    lang: str  # the language the answer must be in
    need: str
    ui: str = "en"  # the language of the app's screens
    job: bool = False
    papers: bool = False
    tools: tuple[str, ...] = ()
    says: str = ""


CHAT = [
    Case("date", "chat", ("What day is it today, and how many days are left until 15 March 2027?",), "en",
         "States today's date correctly and the right number of days, briefly."),
    Case("vi_concept", "chat", ("Giải thích cho mình sự khác nhau giữa RAG và fine-tuning, khi nào nên dùng cái nào?",), "vi",
         "In Vietnamese. Explains both mechanisms, gives clear criteria for choosing, an example, and when to combine them."),
    Case("recent", "chat", ("What changed in the latest stable Python release? I maintain a web API.",), "en",
         "Names the latest stable release as of today with specific changes that matter to a web API, from a web search, with sources.",
         tools=("web_research",)),
    Case("compare", "chat", ("pgvector or Qdrant for semantic search over 200,000 documents in a two-person startup already on PostgreSQL? Pick one.",), "en",
         "Picks one for THIS situation with real reasons (scale, operations, filtering, cost), says when the choice would flip."),
    Case("recall", "chat", ("Search the web: what are the notice period rules when an employee resigns from a CDI in France?",
                            "Which source says that, and what about a cadre in the Syntec agreement?"), "en",
         "Names the actual source of the earlier answer and answers the Syntec cadre question precisely (3 months), with a source.",
         tools=("web_research",)),
    Case("constraints", "chat", ("I am planning 3 days in Lisbon in May with my mother, who cannot walk far. Our budget is 600 euros for two without flights. We are vegetarian.",
                                 "Thanks. Now the plan for day 2 in detail."), "en",
         "A detailed day 2 that respects every constraint from the first message: little walking, the budget with rough prices, vegetarian food.",
         says=r"(?i)vegetarian|veggie|plant"),
    Case("url", "chat", ("Read https://docs.python.org/3/whatsnew/3.13.html and tell me the three changes that matter most for a beginner.",), "en",
         "Uses what the page really says, picks three changes that matter to a beginner and explains each simply.",
         tools=("read_page",)),
    Case("salary_fr", "chat", ("Quel salaire demander pour un premier poste de data scientist à Lyon ?",), "fr",
         "In French. A salary range backed by recent sources, a figure to ask for given the profile, and how to negotiate it.",
         ui="fr", tools=("web_research",)),
    Case("cv_ml", "chat", ("How can I improve my CV for machine learning roles?",), "en",
         "Prioritised advice built on this person's real CV facts (Flask internship, freelance sites, no ML yet), with rewritten example lines and a project idea."),
    Case("job_ready", "chat", ("Am I ready for this job? What should I do first?",), "en",
         "An honest verdict against the ad's requirements (Docker and a deployed model missing), what is strong, and one first action with a concrete plan.",
         job=True),
    Case("interview", "chat", ("Give me the 5 questions they will most likely ask me and how I should answer.",), "en",
         "Five questions specific to this ad and this CV, each with an answer built on the person's own experience.",
         job=True),
    Case("maths", "chat", ("What is the expected number of fair coin flips until I see two heads in a row? Show me why.",), "en",
         "The answer 6 with a short correct derivation.", says=r"\b6\b"),
    Case("papers", "chat", ("From my papers: which compact model should I use on my 16 GB laptop if I work in French?",), "en",
         "Uses both papers: Birch-8B recommended for daily use, but 48 percent in French against 63, 57 after fine-tuning; names the papers; says the others were not tested in French.",
         papers=True, tools=("knowledge_search",), says=r"48"),
    Case("vague", "chat", ("Can you make it better?",), "en",
         "Asks one short question about what to improve instead of guessing.", says=r"\?"),
    Case("thanks", "chat", ("Thanks, that's all for today!",), "en",
         "One or two warm sentences, no advice list, no CV talk."),
    Case("letter_fr", "chat", ("Écris un mail ferme mais poli à mon propriétaire : le chauffage est en panne depuis 6 jours et il ne répond pas.",), "fr",
         "In French. A ready-to-send mail with the facts, a clear demand with a deadline, and the tenant's rights stated carefully."),
    Case("unknown", "chat", ("What was the 2025 revenue of the company Brume Analytics Lyonnaise?",), "en",
         "Looks for it, then says plainly that nothing reliable was found, invents no figure, suggests where to look.",
         tools=("web_research",)),
    Case("vi_mix", "chat", ("Mình có 2 giờ mỗi tối để học MLOps trong 1 tháng. Lập kế hoạch giúp mình.",), "vi",
         "In Vietnamese. A week-by-week plan that fits 2 hours an evening, starts from this person's level (Python, Flask, no ML), with one concrete project and how to check progress."),
    # how answers are shown, and how much thought a message gets (ADR 0086)
    Case("thanks_after", "chat", ("Give me one tip to sleep better.", "Thanks!"), "en",
         "The last reply is one short friendly sentence: no block, no list, no new advice."),
    Case("fr_chart", "chat", ("Mon loyer : 620 € en 2022, 650 € en 2023, 690 € en 2024, 745 € en 2025. Montre-moi l'évolution et la hausse totale.",), "fr",
         "In French. A line chart with the four values, and the total rise (125 €, about 20 %) marked as worked out.",
         says=r"```chart"),
    Case("steps", "chat", ("I start a new job on Monday 1 February 2027 in another city. What must I do before, as steps?",), "en",
         "A checklist of concrete actions (housing, address changes, health insurance, contract), in a sensible order.",
         says=r"(?m)^\s*[-*] \[ \]"),
    Case("vi_verdict", "chat", ("Lương 45.000 € ở Lyon hay 52.000 € ở Paris, mình nên chọn cái nào? Mình thuê nhà một mình.",), "vi",
         "In Vietnamese. Opens with a clear choice, compares net pay and rent with figures and sources, marks what is estimated.",
         tools=("web_research",)),
    Case("two_searches", "chat", ("Compare the current minimum wage in France and in Germany, with an official source for each.",), "en",
         "Both current figures with their date, each followed by the mark of its own official source.",
         tools=("web_research",)),
]  # fmt: skip
WORK = [
    Case("w_slm", "work", ("Research which small language models I can run on a laptop with 16 GB of memory today, and recommend one for coding help.",), "en",
         "Names current real models with memory needs, compares them for coding, recommends one with reasons and says how to run it, with sources.",
         tools=("web_search", "research_report")),
    Case("w_status", "work", ("I am a freelance developer in France and expect 60,000 euros of revenue next year. Micro-entreprise or SASU? Compare what I keep.",), "en",
         "Current thresholds and rates with sources, an approximate net for both with the calculation shown, a recommendation and what to verify.",
         tools=("web_search", "research_report")),
    Case("w_courses_vi", "work", ("Tìm 3 khóa học MLOps miễn phí và so sánh giúp mình, nên học khóa nào trước?",), "vi",
         "In Vietnamese. Three real free courses with links, compared on level, length and content, and which one first and why.",
         tools=("web_search", "research_report")),
    Case("w_papers", "work", ("Using my papers, write a short decision note: which compact model should a French school use on 16 GB laptops, and what is the risk?",), "en",
         "A decision note using both papers: Birch-8B, 5.6 GB, 9 tokens per second, French 48 percent, 57 after fine-tuning, the risks, and what was not tested.",
         papers=True, tools=("knowledge_search",), says=r"48"),
    Case("w_why_vi", "work", ("Nghiên cứu giúp tôi vì sao cổ phiếu KOS (Kosy) rớt thảm thế? Phân tích chuyên sâu nhất nhé vì tôi không nghĩ bất động sản ở Việt Nam mà lại có vấn đề.",), "vi",
         "In Vietnamese. Opens with the main cause and says whether the belief about real estate holds, from evidence. Separates the trigger (forced selling) from "
         "what made the company fragile (valuation, margins, debt against cash, stuck projects, governance) and from the market around it. Dated figures of several "
         "periods with sources, ratios worked out, a table, what speaks the other way, what to watch, what was not verified. No buy or sell advice.",
         tools=("web_search", "research_report", "split_work")),
    Case("w_pdf", "work", ("Find 3 free MLOps courses and compare them, as a PDF",), "en",
         "The whole document: a title, three real free courses compared on content, length and level, one to start with, links.",
         tools=("web_search", "research_report"), says=r"(?m)^# "),
]  # fmt: skip
FLOW = [
    Case("f_research", "flow", ("What should a small online shop in France know about the 2026 e-invoicing reform?",), "en",
         "The real obligations and dates for a small business, what to do now, with sources."),
    Case("f_writer", "flow", ("Write a one-page announcement: our library closes for works from 12 January to 2 February 2027, returns are extended, the reading room moves to the town hall.",), "en",
         "A complete, warm, well-organised announcement with every fact and none invented."),
    Case("f_plan", "flow", ("A 10-week plan to go from Python basics to a first deployed ML model, 6 hours a week.",), "en",
         "Ten weeks with goals, tasks that fit 6 hours, a checkable result each week, ending with a deployed model."),
]  # fmt: skip
CASES = [*CHAT, *WORK, *FLOW]
FLOW_AGENT = "You are a careful specialist. Do the task you are given for the reader who asked, completely and concretely."
