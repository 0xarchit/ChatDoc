"""Bounded English OCR for scanned PDF pages and standalone images."""
from __future__ import annotations

import os
import shutil
import subprocess
from contextlib import closing
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

from .streaming import status

OCR_PAGE_LIMIT = 20
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg"}
_RENDER_EDGE = 2000
_MAX_IMAGE_PIXELS = 16_000_000
_MAX_EXTRACTED_CHARS = 8_000_000


@dataclass
class OCRStats:
    attempted: int = 0
    recovered: int = 0
    skipped: int = 0
    unreadable: int = 0
    unavailable: bool = False


def _tesseract() -> str | None:
    configured = os.getenv("TESSERACT_CMD", "tesseract")
    return shutil.which(configured) or (configured if Path(configured).is_file() else None)


def _recognize(image, command: str) -> str:
    image.thumbnail((_RENDER_EDGE, _RENDER_EDGE))
    with BytesIO() as png:
        image.save(png, format="PNG")
        result = subprocess.run(
            [command, "stdin", "stdout", "-l", "eng", "--dpi", "180"],
            input=png.getvalue(), capture_output=True, check=True, timeout=30,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        )
    return result.stdout.decode("utf-8", errors="replace").strip()


def scan_image(content: bytes, stats: OCRStats):
    from PIL import Image, ImageOps

    command = _tesseract()
    if not command:
        stats.unavailable = True
        return ""
    with Image.open(BytesIO(content), formats=("PNG", "JPEG")) as image:
        if image.width * image.height > _MAX_IMAGE_PIXELS:
            raise ValueError("Image exceeds 16 megapixels. Resize it before uploading.")
        stats.attempted = 1
        yield status("ocr", page=1, total=1, current=1, limit=OCR_PAGE_LIMIT)
        try:
            with ImageOps.exif_transpose(image) as oriented:
                with oriented.convert("L") as gray:
                    text = _recognize(gray, command)
        except (OSError, subprocess.SubprocessError):
            text = ""
    stats.recovered = int(bool(text))
    stats.unreadable = int(not text)
    return text


def scan_pdf(content: bytes, stats: OCRStats):
    import pypdfium2 as pdfium

    command = _tesseract()
    pages = []
    extracted_chars = 0
    with closing(pdfium.PdfDocument(content)) as pdf:
        total = len(pdf)
        for index in range(total):
            number = index + 1
            if index % max(1, total // 80) == 0:
                yield status("extracting", completed=index, total=total)
            page = pdf[index]
            try:
                textpage = page.get_textpage()
                try:
                    text = textpage.get_text_bounded().strip()
                finally:
                    textpage.close()
                sparse_text = sum(ch.isalnum() for ch in text[:100]) < 24
                has_image = sparse_text and next(
                    page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_IMAGE]), None
                ) is not None
                if has_image:
                    if stats.attempted >= OCR_PAGE_LIMIT:
                        stats.skipped += 1
                    elif not command:
                        stats.unavailable = True
                        stats.skipped += 1
                    else:
                        stats.attempted += 1
                        yield status("ocr", page=number, total=total, current=stats.attempted, limit=OCR_PAGE_LIMIT)
                        try:
                            width, height = page.get_size()
                            bitmap = page.render(scale=min(2.5, _RENDER_EDGE / max(width, height)),
                                                 grayscale=True, limit_image_cache=True)
                            try:
                                with bitmap.to_pil() as image:
                                    recognized = _recognize(image, command)
                            finally:
                                bitmap.close()
                        except (OSError, ValueError, ZeroDivisionError, subprocess.SubprocessError, pdfium.PdfiumError):
                            recognized = ""
                        if recognized:
                            stats.recovered += 1
                            if not text or " ".join(text.split()).casefold() in " ".join(recognized.split()).casefold():
                                text = recognized
                            else:
                                text = f"{text}\n{recognized}"
                        else:
                            stats.unreadable += 1
                        yield status("extracting", completed=index, total=total)
                if text:
                    extracted_chars += len(text)
                    if extracted_chars > _MAX_EXTRACTED_CHARS:
                        raise ValueError("PDF contains too much extracted text. Split it into smaller files.")
                    pages.append((number, text))
            finally:
                page.close()
        yield status("extracting", completed=total, total=total)
    return pages
