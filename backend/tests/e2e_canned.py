"""The canned letter of the browser tests: the API (chat, flows) and the worker (POST /letters
runs there) both answer with it. Import after the e2e env is set (recruitai reads Settings once)."""

from recruitai.modules.diary.story import DiaryDraft, DraftLine
from recruitai.modules.letters.schemas import LetterDraft

LETTER_DRAFT = LetterDraft(
    subject="Candidature Développeur Python Backend",
    salutation="Madame, Monsieur,",
    opening="Je vous écris pour candidater au poste de développeur Python.",
    body=[
        "Chez Acme Corp, j'ai construit des services FastAPI.",
        "Je souhaite rejoindre Fictiva Logiciels.",
    ],
    closing="Veuillez agréer mes salutations distinguées.",
)

# cites the first fact and states no number, so it passes the diary's code check whatever the facts
DIARY_DRAFT = DiaryDraft(
    summary=[DraftLine(text="You moved your work forward.", facts=["f1"])],
    highlights=[DraftLine(text="Your first step counts.", facts=["f1"])],
    ideas=["Pick the next thing to finish."],
)
