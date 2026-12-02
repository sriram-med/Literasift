"""Run one NCBI E-utilities request for the Node host and return the raw response."""
import json
import sys
from urllib.error import HTTPError, URLError

from Bio import Entrez


def main():
    if sys.argv[1:] == ["--check"]:
        return 0
    request = json.load(sys.stdin)
    operation = request["operation"]
    methods = {"esearch": Entrez.esearch, "esummary": Entrez.esummary, "efetch": Entrez.efetch}
    if operation not in methods:
        print("unsupported_operation", file=sys.stderr)
        return 1
    # LiteraSift owns pacing and retry policy across all requests.
    Entrez.max_tries = 1
    try:
        with methods[operation](**request["params"]) as response:
            payload = response.read()
        sys.stdout.buffer.write(payload.encode("utf-8") if isinstance(payload, str) else payload)
    except HTTPError as error:
        print(f"http_{error.code}", file=sys.stderr)
        return 1
    except (URLError, TimeoutError, OSError):
        print("connection_error", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
