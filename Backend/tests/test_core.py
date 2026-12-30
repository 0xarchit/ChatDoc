"""Offline unit tests for config resolution, ingest, retrieval and API guards.

Run from Backend/:  python -m unittest discover -s tests -v
"""
from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from app.config import (
    ConfigError,
    ProviderSettings,
    Settings,
    resolve_embedding,
    resolve_llm,
    resolve_vector,
)
from app.generation import build_citations, build_context, build_messages
from app.ingest import Chunk, ExtractedPage, chunk_pages, count_tokens, split_text
from app.retrieval import (
    matched_terms,
    resolve_retrieval_params,
    retrieve,
    rrf_fuse,
    tokenize,
)
from app.schemas import RetrievalOptions
from app.vectorstore import build_upload_filter, validate_upload_id

CLEAR_ENV = {
    k: ""
    for k in (
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_MODEL",
        "EMBEDDING_BASE_URL",
        "EMBEDDING_API_KEY",
        "EMBEDDING_MODEL",
        "EMBEDDING_DIM",
        "ZILLIZ_URI",
        "ZILLIZ_TOKEN",
        "COLLECTION_NAME",
        "ADMIN_TOKEN",
        "CORS_ORIGINS",
    )
}


class ConfigTests(unittest.TestCase):
    def test_missing_vars_are_named_not_printed(self):
        with patch.dict(os.environ, {**CLEAR_ENV, "LLM_API_KEY": "secret-value"}, clear=False):
            s = Settings.from_env()
            with self.assertRaises(ConfigError) as ctx:
                resolve_llm(s)
            self.assertEqual(ctx.exception.missing, ["LLM_BASE_URL", "LLM_MODEL"])
            self.assertNotIn("secret-value", str(ctx.exception))

    def test_overrides_beat_env(self):
        with patch.dict(
            os.environ,
            {
                **CLEAR_ENV,
                "LLM_BASE_URL": "https://env.example/v1",
                "LLM_API_KEY": "env-key",
                "LLM_MODEL": "env-model",
            },
            clear=False,
        ):
            s = Settings.from_env()
            self.assertEqual(resolve_llm(s), ("https://env.example/v1", "env-key", "env-model"))
            override = ProviderSettings(
                llm_base_url="https://byok.example/v1",
                llm_api_key="byok-key",
                llm_model="byok-model",
            )
            self.assertEqual(
                resolve_llm(s, override),
                ("https://byok.example/v1", "byok-key", "byok-model"),
            )

    def test_embedding_and_vector_resolution(self):
        s = Settings.from_env() if not os.getenv("EMBEDDING_BASE_URL") else Settings()
        with patch.dict(
            os.environ,
            {
                **CLEAR_ENV,
                "EMBEDDING_BASE_URL": "https://emb.example/v1",
                "EMBEDDING_API_KEY": "k",
                "EMBEDDING_MODEL": "BAAI/bge-m3",
                "ZILLIZ_URI": "https://zilliz.example",
                "COLLECTION_NAME": "c1",
            },
            clear=False,
        ):
            s = Settings.from_env()
            self.assertEqual(
                resolve_embedding(s),
                ("https://emb.example/v1", "k", "BAAI/bge-m3"),
            )
            self.assertEqual(resolve_vector(s), ("https://zilliz.example", "", "c1"))
        _ = s

    def test_public_config_has_no_secrets(self):
        with patch.dict(
            os.environ,
            {
                **CLEAR_ENV,
                "LLM_BASE_URL": "https://secret-base.example/v1",
                "LLM_API_KEY": "top-secret-key",
                "LLM_MODEL": "m1",
                "EMBEDDING_BASE_URL": "https://emb.example/v1",
                "EMBEDDING_API_KEY": "emb-secret",
                "EMBEDDING_MODEL": "bge",
            },
            clear=False,
        ):
            s = Settings.from_env()
            pub = s.public_dict()
            blob = repr(pub)
            for secret in ("secret-base", "top-secret-key", "emb-secret", "emb.example"):
                self.assertNotIn(secret, blob)


class UploadIdTests(unittest.TestCase):
    def test_rejects_injection(self):
        for bad in ['abc" or "1"=="1', "", "a" * 65, "x; drop", "a b"]:
            with self.assertRaises(ValueError):
                validate_upload_id(bad)
        self.assertEqual(validate_upload_id("550e8400-e29b-41d4-a716-446655440000"), "550e8400-e29b-41d4-a716-446655440000")

    def test_multi_upload_filter(self):
        self.assertEqual(
            build_upload_filter(["a-1", "b-2"]),
            'upload_id in ["a-1", "b-2"]',
        )
        with self.assertRaises(ValueError):
            build_upload_filter([])
        with self.assertRaises(ValueError):
            build_upload_filter(['ok" or "1'])


class IngestTests(unittest.TestCase):
    def test_split_respects_budget_and_overlap(self):
        sentences = " ".join(f"Sentence number {i} talks about policy section {i}." for i in range(40))
        chunks = split_text(sentences, chunk_size=60, overlap=15)
        self.assertGreater(len(chunks), 2)
        for chunk in chunks:
            self.assertLessEqual(count_tokens(chunk), 70)  # small slack for unit boundaries
        # Consecutive chunks overlap.
        joined_pairs = any(
            chunks[i].split()[-3:] == chunks[i + 1].split()[:3] for i in range(len(chunks) - 1)
        )
        self.assertTrue(joined_pairs or chunks[1].split()[0] in chunks[0])

    def test_split_rejects_bad_overlap(self):
        with self.assertRaises(ValueError):
            split_text("hello", chunk_size=10, overlap=10)
        with self.assertRaises(ValueError):
            split_text("hello", chunk_size=0, overlap=0)

    def test_long_unbroken_unit_is_split(self):
        text = " ".join(["word"] * 500)
        chunks = split_text(text, chunk_size=50, overlap=5)
        self.assertTrue(all(count_tokens(c) <= 50 for c in chunks))

    def test_chunk_pages_preserves_page_and_index(self):
        pages = [
            ExtractedPage(page=1, text="First page text. " * 5),
            ExtractedPage(page=4, text="Second page text. " * 5),
        ]
        chunks = chunk_pages(pages, chunk_size=20, overlap=5)
        self.assertEqual([c.chunk_index for c in chunks], list(range(len(chunks))))
        self.assertEqual(chunks[0].page, 1)
        self.assertEqual(chunks[-1].page, 4)
        self.assertTrue(all(isinstance(c, Chunk) for c in chunks))


class RetrievalTests(unittest.TestCase):
    def test_tokenize_and_matched_terms(self):
        self.assertEqual(tokenize("Carry-Forward Leave, 2026!"), ["carry", "forward", "leave", "2026"])
        terms = matched_terms("What is the carry forward leave policy for 2026?", "Leave can be carry forward to 2026.")
        self.assertEqual(terms, ["carry", "forward", "leave", "2026"])
        self.assertNotIn("the", terms)

    def test_rrf_fuse_order(self):
        fused = rrf_fuse(["a", "b", "c"], ["c", "a"], rrf_k=60)
        self.assertEqual([k for k, _ in fused], ["a", "c", "b"])
        self.assertAlmostEqual(fused[0][1], 1 / 61 + 1 / 62)

    def test_retrieve_hybrid_explainability(self):
        def hit(cid, score, text, page=1):
            return {
                "id": cid,
                "distance": score,
                "entity": {
                    "chunk_id": cid,
                    "source": "policy.pdf",
                    "page": page,
                    "chunk_index": 0,
                    "text": text,
                },
            }

        class FakeStore:
            def search_dense(self, _vec, _uid, _limit):
                return [
                    hit("c1", 0.91, "Carry forward leave up to 10 days."),
                    hit("c2", 0.70, "Sick leave rules."),
                ]

            def search_sparse(self, _q, _uid, _limit):
                return [
                    hit("c2", 8.5, "Sick leave rules."),
                    hit("c1", 4.2, "Carry forward leave up to 10 days."),
                ]

            def hybrid_search(self, _vec, _q, _uid, **_kw):
                return [
                    hit("c1", 0.032, "Carry forward leave up to 10 days."),
                    hit("c2", 0.028, "Sick leave rules."),
                ]

        settings = Settings()
        opts = RetrievalOptions()
        params = resolve_retrieval_params(settings, opts)
        selected, candidates, timings = retrieve(
            FakeStore(), [0.1, 0.2], "carry forward leave", ["uid-1"], params
        )
        self.assertEqual(len(selected), 2)
        self.assertTrue(all(c["selected_for_prompt"] for c in selected))
        first = selected[0]
        self.assertEqual(first["chunk_id"], "c1")
        self.assertEqual(first["dense_rank"], 1)
        self.assertEqual(first["sparse_rank"], 2)
        self.assertEqual(first["fused_rank"], 1)
        self.assertAlmostEqual(first["fused_score"], 0.032)
        self.assertEqual(first["matched_terms"], ["carry", "forward", "leave"])
        self.assertIn("dense", timings)
        self.assertIn("sparse", timings)
        self.assertIn("hybrid", timings)

    def test_retrieve_dense_only(self):
        class FakeStore:
            def search_dense(self, _vec, _uid, _limit):
                return [
                    {
                        "id": 1,
                        "distance": 0.8,
                        "entity": {"chunk_id": "c1", "text": "alpha", "source": "f", "page": 2},
                    }
                ]

        params = resolve_retrieval_params(Settings(), RetrievalOptions(mode="dense", top_k=1))
        selected, candidates, _timings = retrieve(FakeStore(), [0.1], "alpha", ["u"], params)
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0]["dense_score"], 0.8)
        self.assertIsNone(selected[0]["sparse_score"])
        self.assertEqual(selected[0]["page"], 2)


class GenerationTests(unittest.TestCase):
    def test_context_budget_and_citations(self):
        selected = [
            {"chunk_id": "c1", "source": "p.pdf", "page": 1, "text": "A" * 100},
            {"chunk_id": "c2", "source": "p.pdf", "page": 2, "text": "B" * 100},
        ]
        context, included = build_context(selected, max_chars=150)
        self.assertEqual(len(included), 1)
        self.assertIn("[1] source=p.pdf page=1", context)
        cits = build_citations(included)
        self.assertEqual(cits[0]["index"], 1)
        self.assertEqual(cits[0]["chunk_id"], "c1")

    def test_messages_trim_history(self):
        from app.schemas import ChatTurn

        history = [ChatTurn(role="user", content=f"q{i}") for i in range(10)]
        msgs = build_messages("final?", "[1] ctx", history=history, history_turns=2)
        self.assertEqual(msgs[0]["role"], "system")
        self.assertEqual(len(msgs), 1 + 4 + 1)
        self.assertEqual(msgs[-1], {"role": "user", "content": "final?"})


class ApiGuardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.update(CLEAR_ENV)
        from fastapi.testclient import TestClient

        from app.main import app

        cls.client = TestClient(app)

    def test_config_and_active(self):
        r = self.client.get("/config")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["schema_version"], "v2")
        self.assertNotIn("llm_api_key", body)
        self.assertEqual(self.client.get("/active").json(), {"message": "API is Active"})

    def test_query_reports_missing_config(self):
        r = self.client.post("/query", json={"question": "hi", "upload_ids": ["uid-1"]})
        self.assertEqual(r.status_code, 503)
        body = r.json()
        self.assertIn("EMBEDDING_BASE_URL", body["missing"])
        self.assertIn("LLM_BASE_URL", body["missing"])

    def test_query_rejects_bad_upload_id(self):
        r = self.client.post("/query", json={"question": "hi", "upload_ids": ['x" or "1']})
        self.assertEqual(r.status_code, 400)

    def test_query_limits_documents_per_chat(self):
        r = self.client.post(
            "/query",
            json={"question": "hi", "upload_ids": ["a", "b", "c", "d"]},
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("max", r.json()["detail"])

    def test_v1_routes_removed(self):
        self.assertEqual(self.client.get("/deleteall").status_code, 404)
        self.assertEqual(self.client.delete("/delete/some-id").status_code, 404)

    def test_admin_requires_configured_token(self):
        r = self.client.post("/admin/delete-all")
        self.assertEqual(r.status_code, 503)

    def test_upload_rejects_unsupported_extension(self):
        r = self.client.post("/upload", files={"file": ("evil.exe", b"MZ", "application/octet-stream")})
        self.assertEqual(r.status_code, 400)


if __name__ == "__main__":
    unittest.main()
