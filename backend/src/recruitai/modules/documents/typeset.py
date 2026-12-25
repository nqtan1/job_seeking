"""A Markdown text as a LaTeX document (ADR 0084), read by ``textfile.blocks`` and compiled by the worker with
Tectonic: the layout of a printed paper and real formulas.

The text is untrusted. Everything is escaped, except formulas: TeX can read files of the machine, so a
formula passes only through ``formulas.formula``; any other is printed as it was typed."""

import re

from fontTools.ttLib import TTFont

from recruitai.modules.documents.formulas import formula
from recruitai.modules.documents.textfile import (
    FONTS,
    Block,
    Span,
    blocks,
    clean,
    column_widths,
    plain,
)

# --- text ------------------------------------------------------------------------------------------

_SPECIAL = {
    "\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "$": r"\$", "&": r"\&", "#": r"\#", "%": r"\%",
    "_": r"\_", "^": r"\textasciicircum{}", "~": r"\textasciitilde{}", "\n": "\\\\\n",
    "-": "{-}", "`": "{`}", "'": "{'}", "[": "{[}", "]": "{]}", "\u00a0": "~",
}  # fmt: skip
# what Latin Modern prints: Latin with Vietnamese, usual punctuation
_LATIN = re.compile(r"[\x20-\x7e\u00a0-\u017f\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9\u2013\u2014\u2018-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u20ab\n]")  # fmt: skip
_NOTO = frozenset(TTFont(FONTS / "NotoSans-Regular.ttf", lazy=True).getBestCmap())


def _escape(text: str) -> str:
    out = []
    for c in text:
        safe = _SPECIAL.get(c, c)
        if not _LATIN.match(c):  # Greek, Cyrillic, arrows, ticks: a font that has them
            safe = f"{{\\{'other' if ord(c) in _NOTO else 'sign'} {safe}}}"
        out.append(safe)
    return "".join(out)


def _url(link: str) -> str:
    kept = re.sub(r"[\\{}^`\s\"<>|]", lambda m: f"%{ord(m[0]):02X}", link)
    return re.sub(r"([%#&_~$])", r"\\\1", kept.encode("ascii", "ignore").decode())


def _tex(spans: list[Span], *, maths: bool) -> str:
    out = []
    for s in spans:
        if s.math and maths and (tex := formula(s.text)):
            out.append(f"\\({tex}\\)")
            continue
        text = _escape(f"${s.text}$" if s.math else s.text)
        if s.code or s.math:
            text = f"{{\\small\\ttfamily {text}}}"
        for on, command in ((s.bold, "textbf"), (s.italic, "emph")):
            text = f"\\{command}{{{text}}}" if on else text
        # an address never holds a line break, and \sout takes no link: one or the other
        text = f"\\href{{{_url(s.link)}}}{{{text}}}" if s.link else f"\\sout{{{text}}}" if s.strike else text  # fmt: skip
        out.append(text)
    # a line break that nothing follows (or nothing precedes) is an error in LaTeX
    return re.sub(r"^(\s*\\\\\n)+|(\\\\\n\s*)+$", "", "".join(out))


def _paragraph(b: Block, maths: bool) -> str:
    body = _tex(b.spans, maths=maths)
    level = min(b.level, 8)
    if b.quote:
        body = f"\\itshape\\color{{soft}}{body}"
    if not level and not b.quote:
        return f"{body}\\par"
    indent = 1.7 * level + (1.2 if b.quote else 0)
    mark = f"\\hskip-1.7em\\makebox[1.7em][l]{{{_escape(b.marker)}}}" if b.marker else ""  # fmt: skip
    return f"{{\\leftskip={indent:.1f}em\\noindent{mark}{body}\\par}}"


def _table(b: Block, maths: bool) -> str:
    widths = column_widths(b.rows)
    if widths is None:  # too big for a page: each row as "Column: value" lines
        head, *rows = b.rows
        lines = [
            Block("text", [Span(f"{plain(name)}: ", bold=True), *cell], level=1)
            for row in rows
            for name, cell in zip(head, row)
        ]
        return "\n".join(_paragraph(line, maths) for line in lines)
    gaps = 2 * len(widths)
    columns = "".join(
        f">{{\\raggedright\\arraybackslash}}p{{\\dimexpr{w / sum(widths):.4f}\\linewidth-{gaps / len(widths):.1f}\\tabcolsep\\relax}}"
        for w in widths
    )

    def row(cells: list[list[Span]], bold: bool = False) -> str:
        texts = [_tex(c, maths=maths).replace("\\\\\n", "\\newline ") for c in cells]
        return " & ".join(f"\\textbf{{{t}}}" if bold else t for t in texts) + r" \\"

    body = "\n\\addlinespace[2pt]\n".join(row(r) for r in b.rows[1:])
    return (
        f"{{\\small\\begin{{longtable}}{{@{{}}{columns}@{{}}}}\n\\toprule\n{row(b.rows[0], True)}\n"
        f"\\midrule\\endhead\n{body}\n\\bottomrule\n\\end{{longtable}}}}"
    )


_HEADINGS = {1: "section*", 2: "subsection*", 3: "subsubsection*"}


def _block(b: Block, maths: bool) -> str:
    match b.kind:
        case "heading":
            body = _tex(b.spans, maths=maths).replace("\\\\\n", " ")
            return f"\\{_HEADINGS.get(b.level, 'subsubsection*')}{{{body}}}"
        case "math":
            tex = formula(b.spans[0].text) if maths else None
            if tex is None:
                return _paragraph(Block("text", b.spans), maths=False)
            return f"\\[{tex}\\]"
        case "code":
            lines = b.spans[0].text.expandtabs(4).split("\n")
            # the strut first: LaTeX drops the spaces that open a line
            code = "\\\\\n".join(
                "\\strut " + _escape(line).replace(" ", "\\ ") for line in lines
            )
            return (
                f"\\begin{{shaded*}}\\small\\ttfamily\\noindent {code}\\end{{shaded*}}"
            )
        case "table":
            return _table(b, maths)
        case "rule":
            return "\\par\\medskip{\\color{line}\\hrule}\\medskip"
        case _:
            return _paragraph(b, maths)


_HEAD = r"""\documentclass[11pt]{article}
\usepackage[a4paper,margin=2.4cm]{geometry}
\usepackage{amsmath,xcolor,longtable,booktabs,array,framed,fancyhdr}
\usepackage[normalem]{ulem}
\usepackage{unicode-math}
\setmainfont{lmroman10-regular.otf}[BoldFont=lmroman10-bold.otf,ItalicFont=lmroman10-italic.otf,BoldItalicFont=lmroman10-bolditalic.otf]
\setmonofont{lmmono10-regular.otf}[BoldFont=lmmono10-regular.otf,ItalicFont=lmmono10-regular.otf,BoldItalicFont=lmmono10-regular.otf]
\setmathfont{latinmodern-math.otf}
\newfontfamily\other{NotoSans-Regular.ttf}[Path=FONTS/,Scale=0.88,BoldFont=NotoSans-Bold.ttf,ItalicFont=NotoSans-Italic.ttf,BoldItalicFont=NotoSans-BoldItalic.ttf]
\newfontfamily\sign{DejaVuSansMono.ttf}[Path=FONTS/,Scale=0.85,BoldFont=DejaVuSansMono.ttf,ItalicFont=DejaVuSansMono.ttf,BoldItalicFont=DejaVuSansMono.ttf]
\definecolor{shadecolor}{gray}{0.955}
\definecolor{soft}{gray}{0.3}
\definecolor{line}{gray}{0.75}
\definecolor{link}{RGB}{20,80,170}
\usepackage[colorlinks,allcolors=link]{hyperref}
\pagestyle{fancy}\fancyhf{}\renewcommand{\headrulewidth}{0pt}\cfoot{\small\thepage}
\setlength{\parindent}{0pt}\setlength{\parskip}{0.45em plus 0.1em}
\setlength{\emergencystretch}{3em}\hbadness=10000
\begin{document}
""".replace("FONTS", str(FONTS))


def document(markdown: str, *, maths: bool = True) -> str:
    """``maths=False``: every formula as it was typed, when one of them does not compile."""
    parsed = blocks(clean(markdown))
    title = ""
    if parsed and parsed[0].kind == "heading":
        body = _tex(parsed.pop(0).spans, maths=maths).replace("\\\\\n", " ")
        title = f"\\begin{{center}}{{\\LARGE\\bfseries {body}\\par}}\\end{{center}}\\medskip\n"  # fmt: skip
    return "\n\n".join([_HEAD + title, *(_block(b, maths) for b in parsed), "\\end{document}\n"])  # fmt: skip
