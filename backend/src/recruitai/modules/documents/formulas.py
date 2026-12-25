"""Formulas in LaTeX, written by a model: which ones are safe to typeset, and the same as a Word equation."""

import re
from typing import Any

import mathml2omml
from docx.oxml import parse_xml
from latex2mathml.converter import convert as to_mathml

_WORDS = """
alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho
sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
ell hbar imath jmath partial nabla infty aleph Re Im emptyset varnothing
sum prod coprod int iint iiint oint bigcup bigcap bigoplus bigotimes bigvee bigwedge lim limsup liminf max min
sup inf arg det dim ker deg gcd hom Pr exp log ln lg sin cos tan cot sec csc arcsin arccos arctan sinh cosh
tanh coth operatorname bmod pmod mod limits nolimits
le leq ge geq ne neq equiv sim simeq approx cong propto ll gg prec succ preceq succeq in ni notin subset supset
subseteq supseteq subsetneq cup cap setminus parallel perp mid nmid models vdash forall exists nexists neg lnot
land lor wedge vee therefore because to gets mapsto leftarrow rightarrow leftrightarrow Leftarrow Rightarrow
Leftrightarrow longrightarrow longleftarrow Longrightarrow Longleftrightarrow longmapsto iff implies uparrow
downarrow updownarrow Uparrow Downarrow rightleftharpoons hookrightarrow triangleq not
pm mp times div cdot ast star circ bullet oplus ominus otimes odot dagger ldots cdots vdots ddots dots colon
angle triangle square degree prime backslash
frac dfrac tfrac cfrac binom sqrt overline underline hat widehat tilde widetilde bar vec dot ddot check acute
breve overbrace underbrace overset underset stackrel overrightarrow xrightarrow xleftarrow substack boxed 
mathbb mathbf mathcal mathfrak mathit mathrm mathsf mathtt mathscr boldsymbol text textbf textit textrm
displaystyle textstyle scriptstyle
left right middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr langle rangle lfloor rfloor lceil
rceil lvert rvert lVert rVert vert Vert lbrace rbrace lbrack rbrack quad qquad phantom
begin end hline
"""
_COMMANDS = frozenset(_WORDS.split())
_ENVIRONMENTS = frozenset(
    ("matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix")
    + ("cases", "aligned", "alignedat", "gathered", "split", "array")
)
_OUTER = re.compile(r"\\(begin|end)\{(align|equation|gather|multline)\*?\}")
_CONTROL = re.compile(r"\\([A-Za-z]+|.)", re.DOTALL)
_NAMED = re.compile(r"\\(?:begin|end)\s*\{([^}]*)\}")
_FORMULA_MAX = 2_000


def formula(latex: str) -> str | None:
    """The formula, safe to compile inside math mode; None when it is not."""
    inner = {"align": "aligned", "gather": "gathered", "multline": "gathered"}
    tex = _OUTER.sub(
        lambda m: f"\\{m[1]}{{{inner[m[2]]}}}" if m[2] in inner else "", latex
    )
    tex = re.sub(r"\n\s*\n", "\n", tex).strip()  # an empty line ends math mode
    bare = _CONTROL.sub("", tex)
    controls = {m[1] for m in _CONTROL.finditer(tex)}
    if (
        not tex
        or len(tex) > _FORMULA_MAX
        or "^^" in tex  # spells any character, a backslash too
        or any(c in bare for c in "$%#~@")
        or not all(
            c in _COMMANDS
            if c[0].isascii() and c[0].isalpha()
            else c in ",;:! {}|\\%&_#$"
            for c in controls
        )
        or not set(_NAMED.findall(tex)) <= _ENVIRONMENTS
        or len(re.findall(r"\\(?:begin|end)(?![A-Za-z])", tex))
        != len(_NAMED.findall(tex))
        or not _balanced(bare)
        or any(not _drawn(ord(c)) for c in tex)
    ):
        return None
    return tex


def _balanced(bare: str) -> bool:
    depth = 0
    for c in bare:
        depth += (c == "{") - (c == "}")
        if depth < 0:
            return False
    return depth == 0


def _drawn(code: int) -> bool:
    """Latin letters and signs the maths font and the text font both have."""
    return code < 0x250 or 0x370 <= code < 0x400 or 0x1E00 <= code < 0x1F00 or 0x2000 <= code < 0x2300  # fmt: skip


# --- Word --------------------------------------------------------------------------------------

_OMML = "http://schemas.openxmlformats.org/officeDocument/2006/math"
_M = f"{{{_OMML}}}"
_TIGHT = re.compile(r"&(?=\S)")  # latex2mathml breaks on "&=": it wants "& ="
_ROWS = re.compile(r"\{(?:aligned|gathered)\}")  # it knows these two as ``split`` only
_ACCENTS = {"^": "\u0302", "~": "\u0303", "¯": "\u0305", "→": "\u20d7", "˙": "\u0307", "¨": "\u0308"}  # fmt: skip


def equation(latex: str) -> Any | None:
    """A Word equation the person can edit; None when the formula cannot be read."""
    if (tex := formula(latex)) is None:
        return None
    try:
        omml = mathml2omml.convert(
            to_mathml(_ROWS.sub("{split}", _TIGHT.sub("& ", tex)))
        )
        root: Any = parse_xml(
            omml.replace("<m:oMath>", f'<m:oMath xmlns:m="{_OMML}">', 1)
        )
    except Exception:  # noqa: BLE001  (whatever a formula breaks in them: it is shown as typed)
        return None
    # what mathml2omml leaves out: a root without its (hidden) degree makes the file invalid for Word
    for rad in root.iter(f"{_M}rad"):
        if rad.find(f"{_M}deg") is None:
            props = rad.makeelement(f"{_M}radPr")
            hidden = props.makeelement(f"{_M}degHide", {f"{_M}val": "1"})
            props.append(hidden)
            rad.insert(0, props)
            rad.insert(1, rad.makeelement(f"{_M}deg"))
    # and an accent is a sign of its own above the letter
    for over in list(root.iter(f"{_M}limUpp")):
        lim = over.find(f"{_M}lim")
        sign = _ACCENTS.get("".join(lim.itertext())) if lim is not None else None
        if sign:
            over.tag = f"{_M}acc"
            over.remove(lim)
            props = over.makeelement(f"{_M}accPr")
            props.append(props.makeelement(f"{_M}chr", {f"{_M}val": sign}))
            over.insert(0, props)
    return root
