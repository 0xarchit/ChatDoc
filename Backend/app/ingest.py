"""Document text extraction and token-budgeted chunking with source metadata."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass
from io import BytesIO
from typing import Iterable

from .ocr import IMAGE_EXTENSIONS, OCRStats, scan_image, scan_pdf
from .streaming import finish, status

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".csv", ".xlsx", ".pptx", ".docx"} | IMAGE_EXTENSIONS

_TOKEN_RE = re.compile(r"\w+|[^\w\s]")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_WORD_SPLIT_RE = re.compile(r"\S+")


@dataclass
class ExtractedPage:
    page: int  # 1-based page / slide / sheet number
    text: str


@dataclass
class Chunk:
    chunk_index: int
    page: int
    text: str


def count_tokens(text: str) -> int:
    """Lightweight token estimate (words + punctuation); dependency-free."""
    return len(_TOKEN_RE.findall(text))


def extract_pages(content: bytes, filename: str) -> list[ExtractedPage]:
    return finish(extraction_events(content, filename, OCRStats()))


def extraction_events(content: bytes, filename: str, ocr: OCRStats):
    ext = os.path.splitext(filename or "")[1].lower()
    if ext == ".pdf":
        pairs = yield from scan_pdf(content, ocr)
        return [ExtractedPage(number, text) for number, text in pairs]
    if ext in IMAGE_EXTENSIONS:
        text = yield from scan_image(content, ocr)
        return [ExtractedPage(1, text)] if text else []

    yield status("extracting")
    pages: list[ExtractedPage] = []
    if ext == ".txt":
        text = _decode_text(content)
        if text.strip():
            pages.append(ExtractedPage(page=1, text=text))
    elif ext == ".csv":
        import pandas as pd

        df = pd.read_csv(BytesIO(content))
        text = df.to_string()
        if text.strip():
            pages.append(ExtractedPage(page=1, text=text))
    elif ext == ".xlsx":
        import pandas as pd

        sheets = pd.read_excel(BytesIO(content), sheet_name=None)
        for i, (_name, df) in enumerate(sheets.items(), start=1):
            text = df.to_string()
            if text.strip():
                pages.append(ExtractedPage(page=i, text=text))
    elif ext == ".pptx":
        from pptx import Presentation

        prs = Presentation(BytesIO(content))
        for i, slide in enumerate(prs.slides, start=1):
            parts: list[str] = []
            for shape in slide.shapes:
                if getattr(shape, "has_table", False):
                    for row in shape.table.rows:
                        parts.append(" | ".join(cell.text for cell in row.cells))
                elif hasattr(shape, "text") and shape.text:
                    parts.append(shape.text)
            text = "\n".join(parts)
            if text.strip():
                pages.append(ExtractedPage(page=i, text=text))
    elif ext == ".docx":
        from docx import Document as DocxDocument

        doc = DocxDocument(BytesIO(content))
        parts = [p.text for p in doc.paragraphs if p.text and p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                parts.append(" | ".join(cell.text for cell in row.cells))
        text = "\n".join(parts)
        if text.strip():
            pages.append(ExtractedPage(page=1, text=text))
    else:
        raise ValueError(f"Unsupported file type: {ext or '(none)'}")

    if not pages:
        return []
    # Drop empty pages
    return [p for p in pages if p.text and p.text.strip()]


def _decode_text(content: bytes) -> str:
    for enc in ("utf-8", "utf-8-sig", "utf-16", "utf-16le", "utf-16be", "cp1252"):
        try:
            return content.decode(enc)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="ignore")


def _split_long_unit(unit: str, chunk_size: int) -> list[str]:
    """Split a single oversized sentence/unit into <= chunk_size token pieces."""
    words = _WORD_SPLIT_RE.findall(unit)
    if len(words) <= 1:
        # Pathological unbroken string: hard cut by characters.
        return [unit[i : i + max(1, chunk_size * 4)] for i in range(0, len(unit), max(1, chunk_size * 4))]
    pieces: list[str] = []
    cur: list[str] = []
    cur_tokens = 0
    for w in words:
        wt = count_tokens(w)
        if cur and cur_tokens + wt > chunk_size:
            pieces.append(" ".join(cur))
            cur = []
            cur_tokens = 0
        cur.append(w)
        cur_tokens += wt
    if cur:
        pieces.append(" ".join(cur))
    return pieces


def _units(text: str, chunk_size: int) -> list[str]:
    raw = [u.strip() for u in _SENTENCE_SPLIT_RE.split(text) if u and u.strip()]
    units: list[str] = []
    for u in raw:
        if count_tokens(u) > chunk_size:
            units.extend(_split_long_unit(u, chunk_size))
        else:
            units.append(u)
    return units


def split_text(text: str, chunk_size: int, overlap: int) -> list[str]:
    """Pack sentence units into token-budgeted chunks with trailing overlap."""
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap must be >= 0 and < chunk_size")
    text = text.strip()
    if not text:
        return []
    units = _units(text, chunk_size)
    if not units:
        return []

    chunks: list[str] = []
    i = 0
    n = len(units)
    while i < n:
        cur: list[str] = []
        cur_tokens = 0
        j = i
        while j < n:
            t = count_tokens(units[j])
            if cur and cur_tokens + t > chunk_size:
                break
            cur.append(units[j])
            cur_tokens += t
            j += 1
        chunks.append(" ".join(cur))

        if j >= n:
            break

        # Step back over trailing units up to the overlap budget.
        back = 0
        back_tokens = 0
        k = j - 1
        while k > i:
            t = count_tokens(units[k])
            if back_tokens + t > overlap:
                break
            back_tokens += t
            back += 1
            k -= 1
        next_i = j - back
        if next_i <= i:
            next_i = i + 1
        i = next_i
    return chunks


def chunk_pages(
    pages: Iterable[ExtractedPage], chunk_size: int, overlap: int
) -> list[Chunk]:
    chunks: list[Chunk] = []
    idx = 0
    for page in pages:
        for text in split_text(page.text, chunk_size, overlap):
            chunks.append(Chunk(chunk_index=idx, page=page.page, text=text))
            idx += 1
    return chunks
