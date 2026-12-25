"""Typesets a document that uses everything ``documents/typeset.py`` can write, with Tectonic (ADR 0084).

Run once with the network when the worker image is built (it fills the package cache) and by CI with
``--network none``: a package or a font missing from the cache fails there. Exits non-zero on failure.
"""

import asyncio

from recruitai.modules.documents.typeset import document
from recruitai.modules.letters.tasks import compile_tex

SAMPLE = r"""# Đề cương: **Xác suất** *và* `mã` → ✓ Ωμέγα

Chữ **đậm**, *nghiêng*, ***cả hai***, ~~bỏ~~, `code tiếng Việt`, [liên kết](https://example.com/a_b?x=1&y=%20#z).
Giá $5 and $10, 100% & a_b #1 {x} ~ ^ \ → ✓ Ωμέγα **→ ✓ Ω** *→ ✓ Ω*.

## Công thức $x^2$

$$\begin{align*}
L(\theta) &= -\sum_{i=1}^{n} \log p_\theta(y_i \mid x_i) \\
\nabla L &= \int_0^1 \sqrt{x^2 + 1}\,dx + \lim_{x \to \infty} \frac{\hat{\beta}}{\vec{v}}
\end{align*}$$

$$f(x) = \begin{cases} 1 & \text{nếu } x > 0 \\ 0 & \text{ngược lại} \end{cases} \quad
M = \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix} \in \mathbb{R}^{2}, \mathcal{N}, \mathbf{x}, \mathfrak{g}, \mathrm{d}$$

### Danh sách

1. Một $\alpha_{i_j}$
   - hai
     - ba
- [x] xong

| Cột | $O(n)$ |
|---|---|
| **a** | $\frac{1}{2}$ [b](https://b.example) |

> Trích dẫn *nghiêng* **đậm** `mã`

---

```python
def f(x):
    return x  # bình phương → ✓
```
"""
HOSTILE = r"$\input{/etc/passwd}$ \write18{x} $\csname input\endcsname$ \end{document} $\frac{1$"


async def main() -> None:
    for text in (SAMPLE, HOSTILE):
        pdf = await compile_tex(document(text), timeout_s=300)
        assert pdf.startswith(b"%PDF-")
    print("typeset: ok")


asyncio.run(main())
