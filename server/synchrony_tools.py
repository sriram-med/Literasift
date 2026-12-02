"""Local document and citation adapters. Requests are read from stdin."""

import json
import sys
from io import BytesIO


def extract_pdf():
    from docling.datamodel.base_models import DocumentStream
    from docling.document_converter import DocumentConverter

    source = DocumentStream(name="source.pdf", stream=BytesIO(sys.stdin.buffer.read()))
    document = DocumentConverter().convert(source, max_num_pages=100).document
    sys.stdout.buffer.write(document.export_to_markdown()[:2_000_000].encode("utf-8"))


def match_citations():
    from rapidfuzz import fuzz, process, utils

    request = json.load(sys.stdin)
    results = process.extract(
        request["title"], request["candidates"], scorer=fuzz.token_sort_ratio,
        processor=utils.default_process, score_cutoff=88, limit=5,
    )
    json.dump([[key, round(score)] for _, score, key in results], sys.stdout)


if __name__ == "__main__":
    {"pdf": extract_pdf, "match": match_citations}[sys.argv[1]]()
