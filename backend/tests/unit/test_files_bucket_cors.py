"""The reader (pdf.js) fetches a library PDF from a signed storage URL, a different origin from the
web app: without CORS on the files bucket the browser blocks it and the screen shows the generic
error right after an upload."""

import re
from pathlib import Path

MAIN_TF = Path(__file__).parents[3] / "infra" / "main.tf"


def test_files_bucket_allows_the_web_origin_to_read_signed_pdfs() -> None:
    text = MAIN_TF.read_text()
    bucket = re.search(
        r'resource "google_storage_bucket" "files" \{(.*?)\n\}\n', text, re.DOTALL
    )
    assert bucket, "files bucket not found"
    assert re.search(r"\bcors\s*\{", bucket.group(1)), (
        "google_storage_bucket.files has no cors block: pdf.js cannot fetch the signed PDF URL"
    )
