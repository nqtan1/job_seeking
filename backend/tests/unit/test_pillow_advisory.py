"""CVE-2026-137940 (pillow, no patched version) is ignored by the audit in ci.yml because the code it
is in, ImageMath, is never used here. Delete this file and that exception when pillow has a fix."""

from pathlib import Path

import recruitai


def test_image_math_is_never_used():
    source = Path(recruitai.__file__).parent.rglob("*.py")
    assert [p.name for p in source if "ImageMath" in p.read_text()] == []
