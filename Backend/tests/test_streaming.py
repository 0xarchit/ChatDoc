"""Regression coverage for the upload and chat SSE contracts."""
import json
import unittest
from unittest.mock import MagicMock, Mock, patch

import httpx
from fastapi.testclient import TestClient

from app import main
from app.config import Settings
from app.llm import OpenAICompatibleLLM
from app.ocr import OCR_PAGE_LIMIT, OCRStats, scan_pdf
from app.streaming import finish


def frames(response):
    return [
        (lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: ")))
        for message in response.text.strip().split("\n\n")
        if (lines := message.splitlines())[0].startswith("event:")
    ]


class StreamingTests(unittest.TestCase):
    def test_upload_reports_indexing_and_rolls_back_partial_writes(self):
        embedder = Mock(batch_size=1)
        embedder.embed_documents.return_value = [[0.1, 0.2]]
        store = Mock(collection_name="test")
        store.insert_chunks.side_effect = [1, 0]
        settings = Settings(chunk_size_tokens=4, chunk_overlap_tokens=0)
        with patch.object(main, "get_settings", return_value=settings), \
             patch.object(main, "_make_embedder", return_value=(embedder, "test")), \
             patch.object(main, "_make_store", return_value=store), TestClient(main.app) as client:
            response = client.post("/upload", files={"file": ("policy.txt", b"one two three four five six")},
                                   headers={"Accept": "text/event-stream"})
        events = frames(response)
        self.assertEqual([data["stage"] for event, data in events if event == "status"],
                         ["extracting", "chunking", "embedding", "indexing", "embedding", "indexing"])
        self.assertEqual(events[-1][0], "error")
        store.delete_by_upload.assert_called_once_with(store.insert_chunks.call_args_list[0].args[0][0]["upload_id"])

    def test_llm_stream_forwards_deltas_and_preserves_final_usage(self):
        stream_body = (
            'data: {"choices":[{"delta":{"content":"One "}}]}\n\n'
            'data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n\n'
            'data: {"choices":[],"usage":{"completion_tokens":2}}\n\n'
            'data: [DONE]\n\n'
        )
        response = httpx.Response(200, text=stream_body, headers={"Content-Type": "text/event-stream"})
        with patch("app.llm.httpx.stream") as open_stream:
            open_stream.return_value.__enter__.return_value = response
            events = main._answer_events(OpenAICompatibleLLM("https://example.test/v1", "test", "test"), [])
            self.assertEqual(next(events), ("delta", {"text": "One "}))
            self.assertEqual(next(events), ("delta", {"text": "answer"}))
            with self.assertRaises(StopIteration) as completed:
                next(events)
        self.assertEqual(completed.exception.value.content, "One answer")
        self.assertEqual(completed.exception.value.usage, {"completion_tokens": 2})

    def test_ocr_cap_preserves_searchable_text_on_later_pages(self):
        scanned = MagicMock()
        scanned.get_textpage.return_value.get_text_bounded.return_value = ""
        scanned.get_objects.side_effect = lambda **_: iter([object()])
        scanned.get_size.return_value = (600, 800)
        native = Mock()
        native.get_textpage.return_value.get_text_bounded.return_value = "Searchable text from the final page."
        pages_fixture = [scanned] * (OCR_PAGE_LIMIT + 1) + [native]
        pdf = MagicMock()
        pdf.__len__.return_value = len(pages_fixture)
        pdf.__getitem__.side_effect = pages_fixture.__getitem__
        stats = OCRStats()
        with patch("pypdfium2.PdfDocument") as document, patch("app.ocr._tesseract", return_value="tesseract"), \
             patch("app.ocr._recognize", return_value="Scanned passage") as recognize:
            document.return_value = pdf
            pages = finish(scan_pdf(b"fixture", stats))
        self.assertEqual(recognize.call_count, OCR_PAGE_LIMIT)
        self.assertEqual(stats.skipped, 1)
        self.assertEqual(pages[-1], (OCR_PAGE_LIMIT + 2, "Searchable text from the final page."))
        self.assertEqual(len(pages), OCR_PAGE_LIMIT + 1)
