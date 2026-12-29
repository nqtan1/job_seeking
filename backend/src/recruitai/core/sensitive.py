"""What no model may read or write (ADR 0092): bank cards, bank accounts, identity numbers, passwords
and access keys, each replaced by a tag such as ``[CARD_NUMBER]``. Pure text in, text out: nothing
leaves this process to be checked, and only kinds and counts are ever logged.

A number counts only if its own check digits say so, or if a word before it does ("CCCD: ..."), so
that offer references, SIRET numbers and phone numbers stay. Names, e-mails, phones and postal
addresses are not here: a CV and a letter need them (``coach/guard.py`` keeps them out of searches)."""

import re
import unicodedata
from collections import Counter
from collections.abc import Iterator
from typing import Any

CARD = "CARD_NUMBER"
CARD_CODE = "CARD_CODE"
ACCOUNT = "BANK_ACCOUNT"
ID = "ID_NUMBER"
PASSWORD = "PASSWORD"
KEY = "ACCESS_KEY"

_GAP = r"[ \u00a0\u202f.\-]?"  # how people space a long number
_START, _END = r"(?<![\w.\-])", r"(?![\w]|[.\-]\d)"

_URL = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
# as cards are written: in one piece, by four, or 4-6-5; never any row of numbers (a table).
# Looked at, not consumed: "4111 1111 1111 1111 123" is a card and its code.
_SEP = r"(?:[ \u00a0\u202f.\-]{1,3}|\r?\n)"
_CARDS = [
    re.compile(rf"{_START}(?=({shape})(?!\d))")
    for shape in (
        r"\d{15,19}",
        rf"\d{{4}}(?:{_SEP}\d{{4}}){{3}}",
        rf"\d{{4}}(?:{_SEP}\d{{4}}){{3}}{_SEP}\d{{3}}",
        rf"\d{{4}}{_SEP}\d{{6}}{_SEP}\d{{5}}",
    )
]
# Amex, Mastercard, Visa, Discover, JCB, UnionPay, NAPAS (Vietnam)
_ISSUERS = re.compile(
    r"3[47]\d{13}|(?:5[1-5]|2[2-7])\d{14}|4\d{15}|(?:6011|65\d\d|35\d\d)\d{12}"
    r"|62\d{14,17}|9704\d{12}(?:\d{3})?"
)
_IBAN = re.compile(
    rf"{_START}(?=([A-Z]{{2}}\d\d(?:{_GAP}[A-Z0-9]){{11,30}}))", re.IGNORECASE
)
_IBAN_LENGTH = {
    code: size
    for size, codes in {
        15: "NO", 16: "BE", 18: "DK FI NL", 19: "MK SI", 20: "AT EE LT LU XK",
        21: "CH HR LI LV", 22: "BG DE GB GE IE ME RS", 23: "AE GI IL", 24: "CZ ES MD RO SA SE SK",
        26: "IS PT TR", 27: "FR GR IT MC SM", 28: "AL CY HU LB MA PL", 29: "BR EG UA", 31: "MT",
    }.items()
    for code in codes.split()
}  # fmt: skip
# France (NIR): sex, year, month, department, commune, order, key
_NIR = re.compile(
    rf"{_START}[12]{_GAP}\d\d{_GAP}\d\d{_GAP}(?:\d\d|2[AB]){_GAP}\d{{3}}{_GAP}\d{{3}}{_GAP}\d\d{_END}",
    re.IGNORECASE,
)
# Vietnam (CCCD): province 001 to 096, century and sex, year of birth, six digits
_CCCD = re.compile(rf"{_START}0(?:0[1-9]|[1-8]\d|9[0-6])[0-3]\d{{8}}{_END}")
_SSN = re.compile(rf"{_START}(?!000|666|9)\d{{3}}-(?!00)\d\d-(?!0000)\d{{4}}{_END}")

_KEYS = re.compile(
    r"-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----(?:(?:\s|\\n)*[A-Za-z0-9+/=]{16,})*"
    r"(?:(?:\s|\\n)*[A-Za-z0-9+/=]{0,76}(?:\s|\\n)*-----END [A-Z ]{0,30}PRIVATE KEY-----)?"
    r"|(?<![\w\-])(?:"
    r"eyJ[\w\-]{15,}(?:\.[\w\-]*){0,2}"  # a signed token (JWT)
    r"|[sr]k_(?:live|test)_\w{16,}|sk-(?=[\w\-]*\d)[\w\-]{20,}"
    r"|gh[opusr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|glpat-[\w\-]{20,}|(?:hf|npm)_[A-Za-z0-9]{30,}"
    r"|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w\-]{35}|ya29\.[\w\-]{20,}|GOCSPX-[\w\-]{20,}"
    r"|(?i:bearer)\s{1,3}(?=[\w.~+/=\-]{0,99}\d)[\w.~+/=\-]{20,}"
    r"|xox[abeoprs]-[\w\-]{10,}|SG\.[\w\-]{16,}\.[\w\-]{16,}|\d{8,10}:AA[\w\-]{33}"
    r")"
)
_IN_URL = re.compile(r"://[^\s/:@]{1,64}:(?P<value>[^\s/@]{3,})@")  # user:password@host

_WRAP = r"[\s\"'`*]{0,6}"  # quotes, Markdown and spaces around a value
_IS = rf"(?:{_WRAP}[:=：]|\s{{1,3}}(?:is|are|est|là|la)\s{{0,3}}:?(?=\W)){_WRAP}"
_OWNER = r"(?: wi-?fi)?(?: (?:của )?(?:tôi|mình|em|anh|chị))?"
_PASSWORD = re.compile(
    r"(?<!\w)(?<!\bboarding )(?:password|passwd|pwd|passphrase|mots? de passe|mdp|pass|mật khẩu|mat khau"
    r"|api[ _\-]?key|clé api|secret key|client[ _\-]?secret|access[ _\-]?token)"
    # with a digit or a sign in it: "Password: required" is a label, not a password
    rf"{_OWNER}{_IS}(?!\[|https?:)(?=[^\s\"'`]{{0,99}}[\d@#$^&])(?P<value>[^\s\"'`<>,;]{{4,}})",
    re.IGNORECASE,
)
# What follows a label in code or in a CV and is no secret: the whole value, in a narrow shape.
# A real password can look like code ("$UMMER2024", "your_Summer2024"): when unsure, it is masked.
_LABEL = r"password|passwd|pwd|pass|secret|token|key|api|client|access|here"
_NOT_SECRET = re.compile(
    r"(?:"
    # an environment variable: capitals with an underscore, or just the label
    r"\$\{?(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|PASSWORD|SECRET|TOKEN)\}?"
    r"|\{[a-z]+(?:_[a-z0-9]+)+\}"  # a template field
    rf"|(?i:your(?:[_\-](?:{_LABEL}))+)(?:[_\-]\d+)?"  # "put yours here"
    r"|(?:settings|config|self|os|env|process|secrets)(?:\.[a-z_][a-z0-9_]*)*"
    r"\.[a-z]+(?:_[a-z0-9]+)+"  # an attribute
    r"|[ABC][12](?:[/\-][ABC][12])*"  # a language level
    # a call of a function, with nothing, a name or a small number in it
    r"|[a-z]+(?:[_.][a-z0-9]+)+\((?:[A-Za-z_]\w*|\d{1,3})?\)"
    r")[.:)]*"
)
_NUMBER = (
    _OWNER
    + r"[^\w\n]{0,3}(?:(?:number|num|no|nr|n[°ºo]|numéro|số|so|is|est|là|la|code)[^\w\n]{0,3}){0,3}"
)
_LABELLED = (
    (
        CARD,
        re.compile(
            r"(?<!\w)(?:số thẻ|so the|card number|numéro de carte(?: bancaire)?)"
            rf"{_NUMBER}(?P<value>\d(?:{_GAP}\d){{11,18}})(?!\w)",
            re.IGNORECASE,
        ),
    ),
    (
        CARD_CODE,
        re.compile(
            rf"(?<!\w)(?:cvv2?|cvc2?|cryptogramme(?: visuel)?){_NUMBER}(?P<value>\d{{3,4}})(?!\d)",
            re.IGNORECASE,
        ),
    ),
    (
        PASSWORD,
        re.compile(
            rf"(?<!\w)(?:otp|(?:code|mã|ma) pin|pin code|pin){_OWNER}{_IS}(?P<value>\d{{4,8}})(?!\d)",
            re.IGNORECASE,
        ),
    ),
    (
        ID,
        re.compile(
            r"(?<!\w)(?:passports?|passeport|hộ chiếu|ho chieu|cccd|cmnd|căn cước(?: công dân)?"
            r"|can cuoc(?: cong dan)?|social security|ssn|sécurité sociale|sécu|nir"
            r"|carte d['’]identité|identity card|national id|permis de conduire|driving licen[cs]e)"
            rf"{_NUMBER}(?P<value>\d\d[A-Z]{{2}}\d{{5}}|[A-Z]{{0,2}}\d(?:{_GAP}\d){{5,14}})(?!\w)",
            re.IGNORECASE,
        ),
    ),
    (
        ACCOUNT,
        re.compile(
            r"(?<!\w)(?:stk|số tài khoản|so tai khoan|(?:bank )?account number"
            rf"|numéro de compte){_NUMBER}(?P<value>\d(?:{_GAP}\d){{5,18}})(?!\w)",
            re.IGNORECASE,
        ),
    ),
)  # fmt: skip


def _luhn(digits: str) -> bool:
    total = 0
    for i, c in enumerate(reversed(digits)):
        n = int(c) * (1 + i % 2)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


def _iban_end(text: str, m: re.Match[str]) -> int | None:
    """Where the account number really ends (the pattern also takes the words after it)."""
    size = _IBAN_LENGTH.get(m[1][:2].upper())
    kept = [i for i in range(*m.span(1)) if text[i].isalnum()]
    if size is None or len(kept) < size:
        return None
    end = kept[size - 1] + 1
    if text[end : end + 1].isalnum():
        return None
    code = "".join(text[i] for i in kept[:size]).upper()
    number = "".join(str(int(c, 36)) for c in code[4:] + code[:4])
    return end if int(number) % 97 == 1 else None


def _nir(text: str) -> bool:
    code = re.sub(r"\W", "", text).upper()
    number = int(code[:13].replace("2A", "19").replace("2B", "18"))
    return 97 - number % 97 == int(code[13:])


def _numbers(text: str) -> Iterator[tuple[int, int, str]]:
    for shape in _CARDS:
        for m in shape.finditer(text):
            digits = re.sub(r"\D", "", m[1])
            if _ISSUERS.fullmatch(digits) and _luhn(digits):
                yield *m.span(1), CARD
    for m in _IBAN.finditer(text):
        if end := _iban_end(text, m):
            yield m.start(), end, ACCOUNT
    for m in _NIR.finditer(text):
        if _nir(m[0]):
            yield *m.span(), ID
    for pattern in (_CCCD, _SSN):
        for m in pattern.finditer(text):
            yield *m.span(), ID


def find(text: str) -> list[tuple[int, int, str]]:
    """(start, end, kind) of everything sensitive, in order, never overlapping."""
    links = [m.span() for m in _URL.finditer(text)]
    tokens = [(*m.span(), KEY) for m in _KEYS.finditer(text)]
    # inside an address, a long number or a signed token is that page's own id
    found = [
        f
        for f in [*_numbers(text), *(t for t in tokens if text.startswith("eyJ", t[0]))]
        if not any(a <= f[0] < b for a, b in links)
    ]
    found += [t for t in tokens if not text.startswith("eyJ", t[0])]
    found += [(*m.span("value"), PASSWORD) for m in _IN_URL.finditer(text)]
    found += [
        (*m.span("value"), PASSWORD)
        for m in _PASSWORD.finditer(text)
        if not _NOT_SECRET.fullmatch(m["value"])
    ]
    for kind, pattern in _LABELLED:
        found += [(*m.span("value"), kind) for m in pattern.finditer(text)]
    kept: list[tuple[int, int, str]] = []
    for start, end, kind in sorted(found, key=lambda f: (f[0], -f[1])):
        if kept and start < kept[-1][1]:
            kept[-1] = (kept[-1][0], max(end, kept[-1][1]), kept[-1][2])
        else:
            kept.append((start, end, kind))
    return kept


def hide(text: str, seen: Counter[str] | None = None) -> str:
    """``text`` with a tag in place of everything sensitive; what was found is counted in ``seen``."""
    whole = unicodedata.normalize(
        "NFC", text
    )  # a PDF may write "ậ" as three characters
    found = find(whole)
    if not found:
        return text
    out, at = [], 0
    for start, end, kind in found:
        out += [whole[at:start], f"[{kind}]"]
        at = end
        if seen is not None:
            seen[kind] += 1
    return "".join([*out, whole[at:]])


def hide_in(value: Any, seen: Counter[str] | None = None) -> Any:
    """``hide`` for every string of a JSON-like value (keys stay)."""
    if isinstance(value, str):
        return hide(value, seen)
    if isinstance(value, (list, tuple)):
        return type(value)(hide_in(v, seen) for v in value)
    if isinstance(value, dict):
        return {k: hide_in(v, seen) for k, v in value.items()}
    return value


class Stream:
    """``hide`` for a text that arrives in pieces: a number may be cut anywhere, so the last
    ``HOLD`` characters wait until what follows is known. ``flush`` gives them at the end."""

    HOLD = 80  # longer than any label with the start of its value
    CONTEXT = 120  # already sent, still read: the label may be there

    def __init__(self, seen: Counter[str]) -> None:
        self._seen = seen
        self._text = ""  # what was sent lately, then what waits
        self._sent = 0

    def feed(self, piece: str) -> str:
        self._text += piece
        return self._send(len(self._text) - self.HOLD)

    def flush(self) -> str:
        out = self._send(len(self._text))
        self._text, self._sent = "", 0
        return out

    def _send(self, upto: int) -> str:
        if upto <= self._sent:
            return ""
        out = []
        for start, end, kind in find(self._text):
            if end <= self._sent:
                continue
            if start >= upto:
                break
            if end > upto:  # it may still grow
                upto = max(start, self._sent)
                break
            out += [self._text[self._sent : max(start, self._sent)], f"[{kind}]"]
            self._seen[kind] += 1
            self._sent = end
        out.append(self._text[self._sent : upto])
        self._sent = max(upto, self._sent)
        # cut between words: half an address would not look like one
        edge = max(self._sent - self.CONTEXT, 0)
        gone = max(self._text.rfind(c, 0, edge) for c in " \n") + 1
        self._text, self._sent = self._text[gone:], self._sent - gone
        return "".join(out)
