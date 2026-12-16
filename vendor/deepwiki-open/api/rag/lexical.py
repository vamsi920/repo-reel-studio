"""Keyword ranking for repositories without embeddings (BM25, in process).

Claude has no embedding model, so this is what finds the code when no embedder
is configured or the configured one refuses. It reads every chunk once per
question and keeps nothing, and the same question over the same chunks always
gives the same order.
"""

import math
import re
from collections import Counter
from collections.abc import Iterator, Sequence

from adalflow.core.types import Document

K1 = 1.5
B = 0.75
# A file called session.py is about sessions, whatever its text repeats.
PATH_WEIGHT = 3

_WORD = re.compile(r"[^\W_]+")
# parseHTTPResponse2 -> parse, HTTP, Response, 2
_PARTS = re.compile(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[^\W\d_]+")
_ENDINGS = ("ing", "ed", "es", "s")
_STOP_WORDS = frozenset(
    "a an and any are as at be by can could do does for from give has have how i if in into is it "
    "its me my not of on or our show so tell than that the their then there these this to us was we "
    "what when where which who why will with would you your about explain describe please repository "
    "repo project code file work use".split()
)
_OVERVIEW = re.compile(
    r"(^|/)(readme[^/]*|package\.json|pyproject\.toml|go\.mod|cargo\.toml)$", re.IGNORECASE
)


def _stem(word: str) -> str:
    """Enough to match stored/store/stores; both sides go through it."""
    for ending in _ENDINGS:
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            word = word[: -len(ending)]
            break
    return word[:-1] if len(word) > 3 and word.endswith("e") else word


def _terms(text: str) -> Iterator[str]:
    for word in _WORD.findall(text):
        parts = _PARTS.findall(word)
        if len(parts) > 1:
            yield word.lower()
        for part in parts:
            yield _stem(part.lower())


def _path(doc: Document) -> str:
    return str((doc.meta_data or {}).get("file_path", ""))


def _overview(documents: Sequence[Document], top_k: int) -> list[tuple[int, float]]:
    """For a question with no searchable word: the files that introduce a repo."""
    found = [i for i, doc in enumerate(documents) if _OVERVIEW.search(_path(doc))]
    found.sort(key=lambda i: (_path(documents[i]).count("/"), i))
    return [(i, 0.0) for i in (found or range(len(documents)))][:top_k]


def rank(query: str, documents: Sequence[Document], top_k: int) -> list[tuple[int, float]]:
    """``(document index, score)`` of the best matches, best first."""
    stop = {_stem(word) for word in _STOP_WORDS}
    wanted = {term for term in _terms(query) if term not in stop}
    if not wanted:
        return _overview(documents, top_k)

    hits: list[tuple[int, int, Counter]] = []
    document_frequency: Counter = Counter()
    total_length = 0
    for index, doc in enumerate(documents):
        counts: Counter = Counter()
        length = 0
        for term in _terms(doc.text or ""):
            length += 1
            if term in wanted:
                counts[term] += 1
        for term in _terms(_path(doc)):
            if term in wanted:
                counts[term] += PATH_WEIGHT
        total_length += length
        if counts:
            document_frequency.update(counts.keys())
            hits.append((index, length, counts))
    if not hits:
        return _overview(documents, top_k)

    average = total_length / len(documents) or 1.0
    scored = []
    for index, length, counts in hits:
        norm = K1 * (1 - B + B * length / average)
        score = 0.0
        # Sorted: float addition order must not depend on set order.
        for term in sorted(counts):
            frequency = document_frequency[term]
            idf = math.log(1 + (len(documents) - frequency + 0.5) / (frequency + 0.5))
            score += idf * counts[term] * (K1 + 1) / (counts[term] + norm)
        scored.append((index, score))
    scored.sort(key=lambda pair: (-pair[1], pair[0]))
    return scored[:top_k]
