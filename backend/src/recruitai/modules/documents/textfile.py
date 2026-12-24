"""A text in Markdown as a PDF or a Word file (ADR 0084): what a person downloads from an answer, and what
the chat's ``make_file`` keeps. Pure and offline: no picture or address of the text is ever fetched, raw
HTML stays plain text. ``blocks`` reads the Markdown once; ``_Pdf`` and ``_word`` only draw it, and
``typeset`` turns it into LaTeX, for the worker.

CPU work (up to a second or two): call ``render`` off the event loop."""

import io
import re
import unicodedata
from dataclasses import dataclass, field, replace
from functools import cache
from pathlib import Path
from typing import Any, Literal

from docx import Document
from docx.document import Document as WordDocument
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from docx.text.paragraph import Paragraph
from docx.text.run import Run
from fontTools.ttLib import TTFont
from fpdf import FPDF
from fpdf.fonts import FontFace
from markdown_it import MarkdownIt
from markdown_it.token import Token
from mdit_py_plugins.dollarmath import dollarmath_plugin

from recruitai.core.errors import ValidationFailed
from recruitai.modules.documents.formulas import equation

Format = Literal["pdf", "docx"]
MIME: dict[Format, str] = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
MAX_CHARS = 100_000
_MAX_COLUMNS, _MAX_CELL_LINES = 8, 30  # a bigger table is written as lines
_LINE_CHARS = 85  # of a table, across the page


@dataclass(frozen=True)
class Span:
    text: str
    bold: bool = False
    italic: bool = False
    strike: bool = False
    code: bool = False
    math: bool = False  # LaTeX, without its dollars
    link: str = ""


@dataclass
class Block:
    kind: Literal["heading", "text", "code", "table", "rule", "math"]
    spans: list[Span] = field(default_factory=list)
    level: int = 0  # of a heading (1 to 6), or how deep in lists
    marker: str = ""  # "•" or "3." on the first paragraph of a list item
    first: bool = False  # of its numbered list: the numbering starts again
    quote: bool = False
    rows: list[list[list[Span]]] = field(default_factory=list)  # the header first


# --- reading the Markdown ----------------------------------------------------------------------

# deeper than ``maxNesting`` the parser drops text without a word (its default is 20)
_MARKDOWN = MarkdownIt("commonmark", {"html": False, "maxNesting": 200}).enable(
    ["table", "strikethrough"]
)
# $x$ and $$x$$; "$5 and $10" stays money
dollarmath_plugin(_MARKDOWN, allow_space=False, allow_digits=False, double_inline=True)
# what XML and fonts cannot carry
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff\ufffe\uffff]")
_BR = re.compile(r"<br\s*/?>", re.IGNORECASE)
_LINK = re.compile(r"(https?://|mailto:)", re.IGNORECASE)
_TASK = {"[ ] ": "☐", "[x] ": "☑", "[X] ": "☑"}


def _spans(inline: Token) -> list[Span]:
    out: list[Span] = []
    now = Span("")
    for t in inline.children or []:
        match t.type:
            case "strong_open" | "strong_close":
                now = replace(now, bold=t.nesting == 1)
            case "em_open" | "em_close":
                now = replace(now, italic=t.nesting == 1)
            case "s_open" | "s_close":
                now = replace(now, strike=t.nesting == 1)
            case "link_open":
                href = str(t.attrGet("href") or "")
                now = replace(now, link=href if _LINK.match(href) else "")
            case "link_close":
                now = replace(now, link="")
            case "softbreak" | "hardbreak":  # a line break shows, as in the app
                out.append(replace(now, text="\n"))
            case "math_inline" | "math_inline_double":
                out.append(replace(now, text=t.content.strip(), math=True))
            case "code_inline":
                out.append(replace(now, text=t.content, code=True))
            case _:  # text; a picture leaves only its description
                out.append(replace(now, text=_BR.sub("\n", t.content)))
    return [s for s in out if s.text]


def blocks(markdown: str) -> list[Block]:
    out: list[Block] = []
    lists: list[int | None] = []  # open lists: the next number, None for bullets
    marker, first, quotes = "", False, 0
    before = Token("", "", 0)
    for t in _MARKDOWN.parse(markdown):
        match t.type:
            case "bullet_list_open":
                lists.append(None)
            case "ordered_list_open":
                lists.append(int(t.attrGet("start") or 1))
                first = True
            case "bullet_list_close" | "ordered_list_close":
                lists.pop()
            case "list_item_open":
                n = lists[-1]
                marker = "•" if n is None else f"{n}."
                if n is not None:
                    lists[-1] = n + 1
            case "blockquote_open" | "blockquote_close":
                quotes += t.nesting
            case "hr":
                out.append(Block("rule"))
            case "fence" | "code_block":
                text = [Span(t.content.rstrip("\n"), code=True)]
                out.append(Block("code", text, level=len(lists)))
            case "math_block":
                out.append(Block("math", [Span(t.content.strip(), math=True)]))
            case "table_open":
                out.append(Block("table"))
            case "tr_open":
                out[-1].rows.append([])
            case "inline":
                spans = _spans(t)
                if before.type in ("th_open", "td_open"):
                    out[-1].rows[-1].append(spans)
                elif before.type == "heading_open":
                    out.append(Block("heading", spans, level=int(before.tag[1])))
                else:
                    head = spans[0].text if marker == "•" and spans else ""
                    if head[:4] in _TASK:
                        marker = _TASK[head[:4]]
                        spans[0] = replace(spans[0], text=head[4:])
                    out.append(
                        Block("text", spans, len(lists), marker, first, quotes > 0)
                    )
                    marker, first = "", False
        before = t
    return out


def clean(markdown: str) -> str:
    return unicodedata.normalize("NFC", _CONTROL.sub("", markdown))


def plain(spans: list[Span]) -> str:
    return "".join(s.text for s in spans)


def column_widths(rows: list[list[list[Span]]]) -> list[int] | None:
    """Each column by its longest cell, so a short one leaves room to the others; None for a table that no
    page holds (many columns, or a cell of half a page)."""
    lengths = [[len(plain(cell)) for cell in row] for row in rows]
    widths = [min(max(*column, 8), 45) for column in zip(*lengths)]
    lines = max(
        n * sum(widths) / (w * _LINE_CHARS)
        for row in lengths
        for n, w in zip(row, widths)
    )
    return None if len(widths) > _MAX_COLUMNS or lines > _MAX_CELL_LINES else widths


def render(markdown: str, fmt: Format, *, title: str) -> bytes:
    """``title`` only names the document in its properties: the text carries its own heading."""
    if len(markdown) > MAX_CHARS:
        raise ValidationFailed(
            f"A file takes at most {MAX_CHARS} characters.", code="file_too_large"
        )
    parsed = blocks(clean(markdown))
    if not parsed:
        raise ValidationFailed("There is no text to put in a file.", code="file_empty")
    title = _CONTROL.sub("", title)
    return _pdf(parsed, title) if fmt == "pdf" else _word(parsed, title)


# --- PDF ---------------------------------------------------------------------------------------

FONTS = Path(__file__).parent / "fonts"
_TEXT, _MONO = "NotoSans", "DejaVuSansMono"
_STYLES = {"": "Regular", "B": "Bold", "I": "Italic", "BI": "BoldItalic"}
_INK, _SOFT, _RULE, _BLUE = (
    (28, 28, 30),
    (110, 110, 115),
    (200, 200, 205),
    (20, 80, 170),
)
_HEADINGS = {
    1: 20.0,
    2: 15.0,
    3: 12.5,
}  # points; smaller ones look like the text, in bold
_SIZE, _LINE = 10.5, 5.6  # points, millimetres
_INDENT = 6.5  # one list level, millimetres
_MAX_DEPTH = 8  # deeper lists stop moving to the right
_SAME = str.maketrans({"✅": "✔", "❌": "✘"})  # emoji that have a plain sign


@cache
def _known() -> frozenset[int]:
    """The characters the fonts can print."""
    files = (f"{_TEXT}-Regular", _MONO)
    maps = [TTFont(FONTS / f"{f}.ttf", lazy=True).getBestCmap() for f in files]
    return frozenset().union(*maps) | {10}


def _printable(text: str) -> str:
    """Emoji and other signs without a glyph go; a letter never goes silently."""
    text = text.translate(_SAME).replace("\t", "    ")
    lost = {c for c in text if ord(c) not in _known()}
    if any(unicodedata.category(c)[0] in "LN" for c in lost):
        raise ValidationFailed(
            "The PDF cannot show some letters of this text: choose Word instead.",
            code="pdf_letters",
        )
    return "".join(c for c in text if c not in lost)


class _Pdf(FPDF):
    def __init__(self, title: str) -> None:
        super().__init__(format="A4")
        for style, name in _STYLES.items():
            self.add_font(_TEXT, style, FONTS / f"{_TEXT}-{name}.ttf")
        self.add_font(_MONO, "", FONTS / f"{_MONO}.ttf")
        self.set_fallback_fonts([_MONO, _TEXT], exact_match=False)
        self.set_title(title)
        self.set_margin(22)
        self.set_auto_page_break(True, 20)
        self.add_page()

    def footer(self) -> None:
        self.set_y(-14)
        self.set_font(_TEXT, "", 8)
        self.set_text_color(*_SOFT)
        self.cell(0, 5, f"{self.page_no()} / {{nb}}", align="C")

    def spans(
        self, spans: list[Span], size: float, *, left: float = 0, **on: bool
    ) -> None:
        """One paragraph of rich text, ``left`` millimetres inside the margin. As one paragraph and not
        ``write`` span by span: that one cuts a word where a bold part or a link meets the edge."""
        with (
            self.text_columns(l_margin=self.l_margin + left) as column,
            column.paragraph(line_height=1.5 if size < 12 else 1.25) as p,
        ):
            for s in spans:
                bold, italic = (
                    s.bold or on.get("bold"),
                    s.italic or on.get("italic"),
                )
                style = ("B" if bold else "") + ("I" if italic else "")
                extra = ("S" if s.strike else "") + ("U" if s.link else "")
                self.set_font(
                    _MONO if s.code else _TEXT,
                    extra if s.code else style + extra,
                    size * 0.92 if s.code else size,
                )
                self.set_text_color(*(_BLUE if s.link else _INK))
                text = f"${s.text}$" if s.math else s.text
                p.write(_printable(text), link=s.link or None)

    def paragraph(self, b: Block) -> None:
        left = _INDENT * min(b.level, _MAX_DEPTH) + (4 if b.quote else 0)
        if self.will_page_break(_LINE):
            self.add_page()
        top, page = self.get_y(), self.page
        if b.marker:
            self.set_font(_TEXT, "", _SIZE)
            self.set_text_color(*_INK)
            mark = _printable(b.marker)
            width = self.get_string_width(mark) + 2 * self.c_margin
            self.set_x(max(0, self.l_margin + left - width - 1))
            self.cell(width, _LINE, mark)
            self.set_xy(self.l_margin, top)
        self.spans(b.spans, _SIZE, left=left, italic=b.quote)
        if b.quote and self.page == page:
            self.set_draw_color(*_RULE)
            self.set_line_width(0.8)
            x = self.l_margin + left - 3
            self.line(x, top, x, self.get_y())
        self.ln(0.8 if b.level else 2.4)

    def heading(self, b: Block) -> None:
        if self.will_page_break(30):  # never alone at the foot of a page
            self.add_page()
        elif self.get_y() > self.t_margin:
            self.ln(3)
        self.spans(b.spans, _HEADINGS.get(b.level, 11.0), bold=True)
        self.ln(2)

    def code(self, b: Block) -> None:
        self.set_font(_MONO, "", 9)
        self.set_text_color(*_INK)
        self.set_fill_color(244, 244, 246)
        text = _printable(b.spans[0].text)
        self.multi_cell(0, 4.8, text, fill=True, align="L", padding=2, new_x="LMARGIN", new_y="NEXT")  # fmt: skip
        self.ln(3)

    def rule(self) -> None:
        self.set_draw_color(*_RULE)
        self.set_line_width(0.2)
        self.line(self.l_margin, self.get_y() + 1, self.w - self.r_margin, self.get_y() + 1)  # fmt: skip
        self.ln(5)

    def grid(self, b: Block) -> None:
        rows = [[_printable(plain(c)) for c in row] for row in b.rows]
        self.set_font(_TEXT, "", 9)
        self.set_text_color(*_INK)
        widths = column_widths(b.rows)
        if widths is None:
            self.as_lines(b)
            return
        self.ln(1.5)
        self.set_draw_color(*_RULE)
        self.set_line_width(0.2)
        head = FontFace(emphasis="BOLD", fill_color=(244, 244, 246))
        with self.table(
            col_widths=widths, line_height=4.8, padding=1.4, text_align="LEFT",
            headings_style=head,
        ) as table:  # fmt: skip
            for cells, row in zip(b.rows, rows):
                line = table.row()
                for spans, text in zip(cells, row):
                    # ponytail: a cell is plain text with one link at most (fpdf2 cells take no rich text)
                    links = {s.link for s in spans if s.link}
                    line.cell(text, link=links.pop() if len(links) == 1 else None)
        self.ln(4)

    def as_lines(self, b: Block) -> None:
        """A table that fits no page: each row as "Column: value" lines."""
        head, *rows = b.rows
        for row in rows:
            for name, cell in zip(head, row):
                label = Span(f"{plain(name)}: ", bold=True)
                self.paragraph(Block("text", [label, *cell], level=1))
            self.ln(2)


def _pdf(parsed: list[Block], title: str) -> bytes:
    pdf = _Pdf(title)
    for b in parsed:
        match b.kind:
            case "heading":
                pdf.heading(b)
            case "text" | "math":
                pdf.paragraph(b)
            case "code":
                pdf.code(b)
            case "table":
                pdf.grid(b)
            case "rule":
                pdf.rule()
    return bytes(pdf.output())


# --- Word --------------------------------------------------------------------------------------


def _run(p: Paragraph, s: Span) -> None:
    if s.math:
        if (omath := equation(s.text)) is not None:
            p._p.append(omath)
            return
        s = replace(s, text=f"${s.text}$", code=True)
    run = p.add_run()
    for n, part in enumerate(s.text.split("\n")):
        if n:
            run.add_break(WD_BREAK.LINE)
        run.add_text(part)
    run.bold, run.italic = s.bold or None, s.italic or None
    run.font.strike = s.strike or None
    if s.code:
        run.font.name = "Courier New"
    if s.link:
        _linked(p, run, s.link)


def _linked(p: Paragraph, run: Run, url: str) -> None:
    """python-docx reads links but cannot write them: the run moves into a ``w:hyperlink``."""
    run.font.underline, run.font.color.rgb = True, RGBColor(*_BLUE)
    link: Any = OxmlElement("w:hyperlink")
    link.set(
        qn("r:id"), p.part.relate_to(url, RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    )
    link.append(run._r)
    p._p.append(link)


def _new_numbering(doc: WordDocument, style: str, start: int) -> int:
    """A numbering of its own for one list (else Word goes on from the list before)."""
    numbering: Any = doc.part.numbering_part.element
    of_style: Any = doc.styles[style].element
    base = numbering.num_having_numId(of_style.pPr.numPr.numId.val)
    num = numbering.add_num(base.abstractNumId.val)
    num.add_lvlOverride(ilvl=0).add_startOverride(start)
    return int(num.numId)


def _word_text(doc: WordDocument, b: Block, numbers: dict[int, int]) -> None:
    """``numbers``: the numbering of the open list of each depth."""
    if not b.level or not b.marker:
        p = doc.add_paragraph(style="Quote" if b.quote else None)
        if b.level:
            p.paragraph_format.left_indent = Cm(0.63 * min(b.level, _MAX_DEPTH))
    else:
        depth = min(b.level, 3)  # Word's ready-made list styles stop there
        numbered = b.marker[0].isdigit()
        style = ("List Number" if numbered else "List Bullet") + (
            f" {depth}" if depth > 1 else ""
        )
        p = doc.add_paragraph(style=None if b.marker in "☐☑" else style)
        if b.marker in "☐☑":
            p.paragraph_format.left_indent = Cm(0.63 * b.level)
            p.add_run(f"{b.marker} ")
        if numbered:
            if b.first or depth not in numbers:
                numbers[depth] = _new_numbering(doc, style, int(b.marker[:-1]))
            props: Any = p._p.get_or_add_pPr().get_or_add_numPr()
            props.get_or_add_ilvl().val = 0
            props.get_or_add_numId().val = numbers[depth]
    for s in b.spans:
        _run(p, s)


def _word_table(doc: WordDocument, b: Block) -> None:
    table = doc.add_table(rows=len(b.rows), cols=len(b.rows[0]), style="Table Grid")
    for n, (row, cells) in enumerate(zip(table.rows, b.rows)):
        for cell, spans in zip(row.cells, cells):
            for s in spans:
                _run(cell.paragraphs[0], replace(s, bold=s.bold or n == 0))
    doc.add_paragraph()


def _word(parsed: list[Block], title: str) -> bytes:
    doc = Document()
    doc.core_properties.title, doc.core_properties.author = title[:255], ""
    doc.core_properties.comments = ""
    normal: Any = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Calibri", Pt(11)
    numbers: dict[int, int] = {}
    for b in parsed:
        match b.kind:
            case "heading":
                p = doc.add_heading(level=b.level)
                for s in b.spans:
                    _run(p, s)
            case "text":
                _word_text(doc, b, numbers)
            case "table":
                _word_table(doc, b)
            case "math":
                p = doc.add_paragraph()
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                _run(p, b.spans[0])
            case "code":
                _run(doc.add_paragraph(), b.spans[0])
            case "rule":
                doc.add_paragraph("─" * 30)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()
