"""The canned letter of the browser tests: the API (chat, flows) and the worker (POST /letters
runs there) both answer with it. Import after the e2e env is set (recruitai reads Settings once)."""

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
