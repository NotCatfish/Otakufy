"""
Strict automated acceptance suite verifying all documented backend invariants across
AI_HANDOFF.md, CHANGELOG.md, SECURITY_AUDIT_HISTORY.md, ROADMAP.md, and README.md.
"""
from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time
from unittest.mock import AsyncMock, patch
import uuid

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils as asym_utils
from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from src.config import security, settings as settings_mod
from src.main import app, create_app, rate_limit_records
from src.routers import listening as listening_mod
from src.routers import mock_exam as mock_mod
from src.routers import practice as practice_mod
from src.services.batch_store import InMemoryBatchStore, get_batch_store
from src.services.data_loader import BoundedBytesCache


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _sign_es256(priv_key, kid: str, claims: dict) -> str:
    header = {"alg": "ES256", "typ": "JWT", "kid": kid}
    signing_input = f"{_b64u(json.dumps(header).encode())}.{_b64u(json.dumps(claims).encode())}".encode("ascii")
    der_sig = priv_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r, s = asym_utils.decode_dss_signature(der_sig)
    raw_sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return signing_input.decode("ascii") + "." + _b64u(raw_sig)


@pytest.fixture()
def isolated_store():
    store = InMemoryBatchStore()
    app.dependency_overrides[get_batch_store] = lambda: store
    yield store
    app.dependency_overrides.clear()


@pytest.fixture()
def signed_in_user(isolated_store):
    uid = f"user-{uuid.uuid4()}"
    app.dependency_overrides[security.get_optional_verified_user] = lambda: uid
    app.dependency_overrides[security.verify_supabase_user] = lambda: uid
    yield uid, isolated_store
    app.dependency_overrides.clear()


# ==============================================================================
# 1. JLPT Neural TTS Endpoint & Bounded LRU Disk Caching (HIGH-02)
# ==============================================================================
class TestListeningTtsContracts:
    def test_tts_rejects_unauthenticated_non_demo_and_enforces_bounds(self, tmp_path):
        rate_limit_records.clear()
        listening_mod.tts_rate_limiter.clear()
        client = TestClient(app)
        with (
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(listening_mod, "_get_demo_tts_allowlist", return_value={"こんにちは"}),
            patch.object(listening_mod, "_synthesize_text", new=AsyncMock(return_value=b"ID3mp3")) as mock_synth,
        ):
            assert client.get("/api/v1/listening/tts", params={"text": "   "}).status_code == 400
            assert client.get("/api/v1/listening/tts", params={"text": ""}).status_code == 422
            assert client.get("/api/v1/listening/tts", params={"text": "あ" * 601}).status_code == 422
            # Non-demo text blocked for unauthenticated callers
            r_unauth = client.get("/api/v1/listening/tts", params={"text": "秘密の質問文"})
            assert r_unauth.status_code == 401
            # Demo allowlisted text succeeds for guests
            r_demo = client.get("/api/v1/listening/tts", params={"text": "こんにちは"})
            assert r_demo.status_code == 200
            assert mock_synth.await_count == 1
            # Exhaust burst window (max_requests=20) -> 429
            for _ in range(listening_mod.tts_rate_limiter.max_requests):
                client.get("/api/v1/listening/tts", params={"text": "こんにちは"})
            r_rl = client.get("/api/v1/listening/tts", params={"text": "こんにちは"})
            assert r_rl.status_code == 429

    def test_tts_uses_nanami_voice_atomic_lru_cache_and_handles_failure(self, tmp_path, signed_in_user):
        rate_limit_records.clear()
        listening_mod.tts_rate_limiter.clear()
        client = TestClient(app)
        sample_text = "日本語能力試験"
        expected_digest = hashlib.sha256(sample_text.encode("utf-8")).hexdigest()[:24]

        with (
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(listening_mod, "_synthesize_text", new=AsyncMock(return_value=b"ID3nanami-mp3")) as mock_synth,
        ):
            r1 = client.get("/api/v1/listening/tts", params={"text": f"  {sample_text}  "})
            assert r1.status_code == 200
            assert r1.content == b"ID3nanami-mp3"
            mock_synth.assert_awaited_once_with(sample_text, "ja-JP-NanamiNeural")
            assert (tmp_path / "tts" / f"{expected_digest}.mp3").exists()
            assert not list((tmp_path / "tts").glob("*.tmp.mp3"))

            # Second request hits disk cache without re-synthesizing
            r2 = client.get("/api/v1/listening/tts", params={"text": sample_text})
            assert r2.status_code == 200
            assert r2.content == b"ID3nanami-mp3"
            assert mock_synth.await_count == 1

        with (
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(listening_mod, "_synthesize_text", new=AsyncMock(return_value=b"")),
        ):
            r_fail = client.get("/api/v1/listening/tts", params={"text": "別の文章"})
            assert r_fail.status_code == 502

        # LRU eviction enforces _TTS_MAX_FILES
        tts_dir = tmp_path / "tts"
        with patch.object(listening_mod, "_TTS_MAX_FILES", 2):
            (tts_dir / "old1.mp3").write_bytes(b"111")
            (tts_dir / "old2.mp3").write_bytes(b"222")
            listening_mod._enforce_tts_cache_budget(tts_dir)
            assert len(list(tts_dir.glob("*.mp3"))) <= 2


# ==============================================================================
# 2. Practice Access Tiers, Rolling 100-Card Batches & Anti-Scraping Guards
# ==============================================================================
class TestPracticeAntiScrapingAndRollingBatches:
    def test_guest_demo_enforces_30_card_limit_and_validates_inputs(self):
        rate_limit_records.clear()
        client = TestClient(app)

        r_over = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5", "amount": 31})
        assert r_over.status_code == 403
        assert r_over.json()["detail"]["code"] == "GUEST_LIMIT"

        r_bad_cat = client.get("/api/v1/practice/demo", params={"category": "hacked", "level": "N5"})
        assert r_bad_cat.status_code == 400

        r_zero = client.get("/api/v1/practice/demo", params={"category": "kanji", "level": "N5", "amount": 0})
        assert r_zero.status_code == 400

        r_non_int = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5", "amount": True})
        assert r_non_int.status_code == 422

    def test_signed_in_rolling_batch_caps_at_100_resumes_and_enforces_pace_and_switch_cooldown(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        fake_pool = [{"id": f"k_{i}", "question_type": "kanji_reading", "jlpt_level": "N5"} for i in range(250)]
        with patch.object(practice_mod, "_load_practice_pool", return_value=fake_pool):
            r1 = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5", "amount": 250})
            assert r1.status_code == 200
            assert "no-store" in (r1.headers.get("cache-control") or "")
            assert "authorization" in (r1.headers.get("vary") or "").lower()
            d1 = r1.json()
            assert d1["mode"] == "signed_in_sticky"
            assert d1["resumed"] is False
            assert len(d1["active_ids"]) == 100

            # Sticky resume must return exact same active_ids
            r2 = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5", "amount": 250})
            assert r2.status_code == 200
            d2 = r2.json()
            assert d2["resumed"] is True
            assert d2["active_ids"] == d1["active_ids"]

            # Immediate advance on 4 cards must fail 429 PACE_LIMIT (< 4 * 2.5s = 10s)
            completed = d1["active_ids"][:4]
            r_pace = client.post(
                "/api/v1/practice/advance",
                json={"mode_key": d1["mode_key"], "completed_ids": completed},
            )
            assert r_pace.status_code == 429
            assert r_pace.json()["detail"]["code"] == "PACE_LIMIT"

            # Backdate batch_issued_at by 15s -> advance succeeds and refills to 100
            row = store.batches[(uid, d1["mode_key"])]
            row["batch_issued_at"] = (datetime.now(timezone.utc) - timedelta(seconds=15)).isoformat()
            r_adv = client.post(
                "/api/v1/practice/advance",
                json={"mode_key": d1["mode_key"], "completed_ids": completed},
            )
            assert r_adv.status_code == 200
            adv_data = r_adv.json()
            assert adv_data["popped_count"] == 4
            assert adv_data["added_count"] == 4
            assert len(adv_data["active_ids"]) == 100
            for cid in completed:
                assert cid not in adv_data["active_ids"]

            # First free switch succeeds; immediate second switch fails 429 SWITCH_COOLDOWN (30m)
            r_sw1 = client.post("/api/v1/practice/switch", json={"mode_key": d1["mode_key"], "amount": 50})
            assert r_sw1.status_code == 200
            assert r_sw1.json()["switched"] is True
            assert len(r_sw1.json()["active_ids"]) == 50

            r_sw2 = client.post("/api/v1/practice/switch", json={"mode_key": d1["mode_key"], "amount": 50})
            assert r_sw2.status_code == 429
            assert r_sw2.json()["detail"]["code"] == "SWITCH_COOLDOWN"

    def test_meta_auth_cache_isolation(self, signed_in_user):
        rate_limit_records.clear()
        client = TestClient(app)
        r_auth = client.get("/api/v1/practice/meta", params={"category": "kanji", "level": "N5"})
        assert r_auth.status_code == 200
        assert "no-store" in (r_auth.headers.get("cache-control") or "")
        assert "authorization" in (r_auth.headers.get("vary") or "").lower()


# ==============================================================================
# 3. Listening & Mock Exam Strict Contracts
# ==============================================================================
class TestListeningAndMockExamContracts:
    def test_listening_announcement_blocks_live_tts_in_production(self, tmp_path):
        rate_limit_records.clear()
        client = TestClient(app)
        with (
            patch.dict(os.environ, {"VERCEL": "1", "ENV": "production"}, clear=False),
            patch.object(settings_mod.settings, "listening_audio_cdn_url", ""),
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(listening_mod, "_synthesize_text", new=AsyncMock(return_value=b"should-not-run")) as mock_synth,
        ):
            resp = client.get("/api/v1/listening/announcement", params={"kind": "exam_start"})
            assert resp.status_code == 503
            mock_synth.assert_not_awaited()

    def test_extract_audio_qid_parser_equivalence_and_guest_audio_gate(self):
        assert listening_mod._extract_audio_qid("/api/listening/audio/q_123") == "q_123"
        assert listening_mod._extract_audio_qid("https://otakufy.vercel.app/api/v1/listening/audio/q_123/?foo=1") == "q_123"
        assert listening_mod._extract_audio_qid("/api/v1/listening/announcement?kind=exam_start") is None

        rate_limit_records.clear()
        client = TestClient(app)
        with patch.object(listening_mod, "_load_demo_bank", return_value=({}, {"allowed_1"})):
            r_blocked = client.get("/api/v1/listening/audio/private_secret_999")
            assert r_blocked.status_code == 401

    def test_mock_exam_guest_vs_signed_in_sticky_and_submit_validation(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        mock_mod._GUEST_DEMO_EXAM_BYTES.clear()
        client = TestClient(app)

        vocab_pool = [
            {"id": "p1_q1", "jlpt_level": "N5", "question_type": "kanji_reading", "correct_answer": "A", "options": ["A", "B"]},
            {"id": "p1_q2", "jlpt_level": "N5", "question_type": "kanji_reading", "correct_answer": "C", "options": ["C", "D"]},
            {"id": "p1_q3", "jlpt_level": "N5", "question_type": "kanji_reading", "correct_answer": "E", "options": ["E", "F"]},
            {"id": "p1_q4", "jlpt_level": "N5", "question_type": "kanji_reading", "correct_answer": "G", "options": ["G", "H"]},
        ]
        fake_exam = {
            "exam_id": "ex-1",
            "exam_hash": "hash-1",
            "level": "N5",
            "exam_mode": "flexible",
            "config": {"mode": "2sec", "pass_total": 80, "lang_read_min": 38, "listen_min": 19},
            "part1": {
                "questions": [
                    {"id": "p1_q1", "section": "vocabulary", "question_type": "kanji_reading", "correct_answer": "A"},
                    {"id": "p1_q2", "section": "vocabulary", "question_type": "kanji_reading", "correct_answer": "C"},
                    {"id": "p1_q3", "section": "vocabulary", "question_type": "kanji_reading", "correct_answer": "E"},
                ]
            },
            "part2": {"questions": [{"id": "p2_q1", "section": "listening", "question_type": "task_comprehension", "correct_answer": "B"}]},
        }
        store.batches[(uid, "vocabulary:N5:kanji_reading")] = {
            "user_id": uid,
            "mode_key": "vocabulary:N5:kanji_reading",
            "active_ids": ["p1_q1", "p1_q2", "p1_q3"],
            "seen_ids": [],
            "batch_issued_at": (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat(),
            "metadata": {},
        }

        with (
            patch.object(mock_mod, "_build_exam_payload", return_value=fake_exam),
            patch.object(mock_mod, "_get_pool", side_effect=lambda fn, lvl, qt=None: vocab_pool if fn == "vocabulary_questions.json" and qt == "kanji_reading" else []),
        ):
            r_gen1 = client.get("/api/v1/mock-exam/generate", params={"level": "N5", "mode": "flexible"})
            assert r_gen1.status_code == 200
            j1 = r_gen1.json()
            assert j1["resumed"] is False
            assert "no-store" in (r_gen1.headers.get("cache-control") or "")
            assert "correct_answer" not in j1["part1"]["questions"][0]
            assert "correct_answer" not in j1["part2"]["questions"][0]

            r_gen2 = client.get("/api/v1/mock-exam/generate", params={"level": "N5", "mode": "flexible"})
            assert r_gen2.status_code == 200
            j2 = r_gen2.json()
            assert j2["resumed"] is True
            assert "correct_answer" not in j2["part1"]["questions"][0]

            r_bad_part = client.post("/api/v1/mock-exam/submit-part", json={"level": "N5", "mode": "flexible", "part": 9})
            assert r_bad_part.status_code == 400

            # Immediate partial submit of 2 questions within 2.5s/q triggers 429 PACE_LIMIT
            r_fast = client.post(
                "/api/v1/mock-exam/submit-part",
                json={"level": "N5", "mode": "flexible", "part": 1, "answers": {"p1_q1": "A", "p1_q2": "WRONG"}},
            )
            assert r_fast.status_code == 429
            assert r_fast.json()["detail"]["code"] == "PACE_LIMIT"

            # Backdate by 10s -> partial submit grades answered items, keeps p1_q3 sticky, keeps p1_q2 in shared pool, pops p1_q1
            store.batches[(uid, "mock_exam:N5:flexible")]["batch_issued_at"] = (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()
            r_sub1 = client.post(
                "/api/v1/mock-exam/submit-part",
                json={"level": "N5", "mode": "flexible", "part": 1, "answers": {"p1_q1": "A", "p1_q2": "WRONG"}},
            )
            assert r_sub1.status_code == 200
            d_sub1 = r_sub1.json()
            assert d_sub1["completed"] is False
            assert d_sub1["part1_submitted"] is False
            assert d_sub1["remaining_part1_count"] == 1
            assert d_sub1["correct_answers"] == {"p1_q1": "A", "p1_q2": "C"}

            # Shared pool: p1_q1 (correct) popped & replaced by p1_q4; p1_q2 (wrong) stays sticky & marked revealed
            sec_row = store.batches[(uid, "vocabulary:N5:kanji_reading")]
            assert "p1_q1" not in sec_row["active_ids"]
            assert "p1_q2" in sec_row["active_ids"]
            assert "p1_q3" in sec_row["active_ids"]
            assert "p1_q2" in (sec_row["metadata"].get("revealed_ids") or [])

            # Resuming flexible exam returns only unanswered p1_q3 in part1
            r_resume = client.get("/api/v1/mock-exam/generate", params={"level": "N5", "mode": "flexible"})
            assert r_resume.status_code == 200
            rem_p1_ids = [q["id"] for q in r_resume.json()["part1"]["questions"]]
            assert rem_p1_ids == ["p1_q3"]

            # Strict mode enforces 10-minute MOCK_COOLDOWN on completion
            strict_exam = {**fake_exam, "exam_id": "ex-strict", "exam_mode": "strict"}
            with patch.object(mock_mod, "_build_exam_payload", return_value=strict_exam):
                assert client.get("/api/v1/mock-exam/generate", params={"level": "N5", "mode": "strict"}).status_code == 200
            r_strict_early = client.post(
                "/api/v1/mock-exam/submit-part",
                json={"level": "N5", "mode": "strict", "part": "both", "answers": {"p1_q1": "A", "p2_q1": "B"}},
            )
            assert r_strict_early.status_code == 429
            assert r_strict_early.json()["detail"]["code"] == "MOCK_COOLDOWN"

            store.batches[(uid, "mock_exam:N5:strict")]["batch_issued_at"] = (datetime.now(timezone.utc) - timedelta(minutes=11)).isoformat()
            r_strict_ok = client.post(
                "/api/v1/mock-exam/submit-part",
                json={"level": "N5", "mode": "strict", "part": "both", "answers": {"p1_q1": "A", "p1_q2": "C", "p1_q3": "E", "p2_q1": "B"}},
            )
            assert r_strict_ok.status_code == 200
            assert r_strict_ok.json()["completed"] is True
            assert r_strict_ok.json()["scorecard"]["totalScore"] == 180
            assert r_strict_ok.json()["scorecard"]["passed"] is True

    def test_mock_exam_guest_strips_answers_and_grades_demo(self):
        rate_limit_records.clear()
        mock_mod._GUEST_DEMO_EXAM_BYTES.clear()
        client = TestClient(app)

        fake_exam = {
            "level": "N5",
            "config": mock_mod.EXAM_CONFIG["N5"],
            "part1": {"questions": [{"id": "q1", "section": "vocabulary", "correct_answer": "A"}]},
            "part2": {"questions": [{"id": "q2", "section": "listening", "correct_answer": "B"}]},
        }
        with patch.object(mock_mod, "_load_demo_exams", return_value={"N5_flexible": fake_exam, "N5_strict": fake_exam}):
            r_demo = client.get("/api/v1/mock-exam/generate", params={"level": "N5", "mode": "flexible"})
            assert r_demo.status_code == 200
            demo_json = r_demo.json()
            for q in demo_json["part1"]["questions"] + demo_json["part2"]["questions"]:
                assert "correct_answer" not in q

            r_grade = client.post(
                "/api/v1/mock-exam/grade-demo",
                json={"level": "N5", "mode": "flexible", "part": "both", "answers": {}},
            )
            assert r_grade.status_code == 200
            graded = r_grade.json()
            assert graded["completed"] is True
            assert len(graded["correct_answers"]) > 0
            assert "totalScore" in graded["scorecard"]

    def test_listening_questions_signed_in_sticky_batch_and_advance(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        fake_pool = [{"id": f"lq_{i}", "jlpt_level": "N5", "question_type": "task_comprehension"} for i in range(180)]
        with patch.object(listening_mod, "_filter_questions", return_value=fake_pool):
            r1 = client.get("/api/v1/listening/questions", params={"level": "N5", "question_type": "task_comprehension"})
            assert r1.status_code == 200
            rows1 = r1.json()
            assert len(rows1) == 100
            mode_key = r1.headers.get("x-listening-mode-key")
            assert mode_key == "listening:N5:task_comprehension"

            r2 = client.get("/api/v1/listening/questions", params={"level": "N5", "question_type": "task_comprehension"})
            assert r2.status_code == 200
            assert [x["id"] for x in r2.json()] == [x["id"] for x in rows1]

            completed = [x["id"] for x in rows1[:4]]
            r_pace = client.post("/api/v1/listening/advance", json={"mode_key": mode_key, "completed_ids": completed})
            assert r_pace.status_code == 429

            store.batches[(uid, mode_key)]["batch_issued_at"] = (
                datetime.now(timezone.utc) - timedelta(seconds=15)
            ).isoformat()
            r_adv = client.post("/api/v1/listening/advance", json={"mode_key": mode_key, "completed_ids": completed})
            assert r_adv.status_code == 200
            assert r_adv.json()["popped_count"] == 4
            assert len(r_adv.json()["active_ids"]) == 100

    def test_practice_srs_due_hydrates_all_categories(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)
        store.srs_reviews[uid] = [
            {"item_id": "k1", "category": "kanji"},
            {"item_id": "l1", "category": "listening"},
        ]

        def _fake_pool(cat, lvl, sub_type=None):
            if cat == "kanji":
                return [{"id": "k1", "kanji": "日"}]
            if cat == "listening":
                return [{"id": "l1", "jlpt_level": "N5"}]
            return []

        with patch.object(practice_mod, "_load_practice_pool", side_effect=_fake_pool):
            r = client.post("/api/v1/practice/srs-due", json={"category": "random"})
            assert r.status_code == 200
            data = r.json()
            assert data["count"] == 2
            assert {c["_source"] for c in data["cards"]} == {"kanji", "listening"}


# ==============================================================================
# 4. Production Middleware, Local JWT Verification & Bounded Thread-Safe Cache
# ==============================================================================
class TestProductionSecurityAndBounds:
    def test_production_startup_rejects_empty_proxy_secret_and_sets_headers_on_403(self):
        with (
            patch.dict(os.environ, {"VERCEL": "1", "ENV": "production"}, clear=False),
            patch.object(settings_mod.settings, "proxy_shared_secret", ""),
        ):
            with pytest.raises(RuntimeError):
                create_app()

        with (
            patch.dict(os.environ, {"VERCEL": "1", "ENV": "production"}, clear=False),
            patch.object(settings_mod.settings, "proxy_shared_secret", "strong-prod-secret"),
        ):
            prod_app = create_app()
            prod_client = TestClient(prod_app)
            r403 = prod_client.get("/api/v1/listening/count")
            assert r403.status_code == 403
            assert r403.headers.get("x-content-type-options") == "nosniff"
            assert r403.headers.get("x-frame-options") == "DENY"
            assert r403.headers.get("referrer-policy") == "no-referrer"
            assert "frame-ancestors 'none'" in (r403.headers.get("content-security-policy") or "")

    def test_local_jwt_verifier_rejects_expired_wrong_iss_and_wrong_aud(self):
        import asyncio

        priv = ec.generate_private_key(ec.SECP256R1())
        pub_nums = priv.public_key().public_numbers()
        jwk = {
            "kty": "EC",
            "crv": "P-256",
            "alg": "ES256",
            "kid": "k-strict",
            "x": _b64u(pub_nums.x.to_bytes(32, "big")),
            "y": _b64u(pub_nums.y.to_bytes(32, "big")),
        }
        sb_url = "https://example.supabase.co"
        now = int(time.time())
        base_claims = {
            "sub": str(uuid.uuid4()),
            "aud": "authenticated",
            "iss": f"{sb_url}/auth/v1",
            "exp": now + 600,
        }

        with (
            patch.object(settings_mod.settings, "next_public_supabase_url", sb_url),
            patch.object(security, "_get_jwks", new=AsyncMock(return_value={"k-strict": jwk})),
        ):
            for bad_override in (
                {"exp": now - 10},
                {"iss": "https://evil.supabase.co/auth/v1"},
                {"aud": "anon"},
            ):
                tok = _sign_es256(priv, "k-strict", {**base_claims, **bad_override})
                with pytest.raises(HTTPException) as exc:
                    asyncio.run(security.verify_supabase_token(f"Bearer {tok}"))
                assert exc.value.status_code == 401

    def test_bounded_bytes_cache_thread_safety(self):
        cache = BoundedBytesCache(maxsize=16)
        errors: list[Exception] = []

        def worker(tid: int):
            try:
                for i in range(60):
                    cache.set((tid, i), b"payload")
                    _ = cache.get((tid, i))
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(t,)) for t in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert not errors
        assert len(cache) <= 16


# ==============================================================================
# 5. Phase 2 Server-Side Practice Grading, Reveal & Verified Session Completion
# ==============================================================================
class TestPhase2ServerVerifiedGrading:
    def test_signed_in_session_strips_answers_and_grades_server_side(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        kanji_card = {
            "id": "k_1",
            "kanji": "経済",
            "jlpt_level": "N3",
            "readings": ["けいざい"],
            "meanings": ["economy"],
            "senses": [],
        }
        vocab_card = {
            "id": "v_1",
            "jlpt_level": "N5",
            "question_type": "kanji_reading",
            "target_word": "猫",
            "options": ["ねこ", "いぬ"],
            "correct_answer": "ねこ",
        }
        listen_card = {
            "id": "l_1",
            "jlpt_level": "N5",
            "question_type": "task_comprehension",
            "options": ["1", "2"],
            "answer": "1",
            "dialogue": [{"speaker": "M", "text": "test"}],
            "explanation": "exp",
        }

        def _pool(cat, lvl, sub_type=None):
            if cat == "kanji":
                return [kanji_card]
            if cat == "vocabulary":
                return [vocab_card]
            if cat == "listening":
                return [listen_card]
            return []

        with (
            patch.object(practice_mod, "_load_practice_pool", side_effect=_pool),
            patch.object(listening_mod, "_filter_questions", return_value=[listen_card]),
        ):
            r_sess = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N3"})
            assert r_sess.status_code == 200
            c0 = r_sess.json()["cards"][0]
            assert "readings" not in c0 and "meanings" not in c0 and "correct_answer" not in c0

            r_sess_v = client.post("/api/v1/practice/session", json={"category": "vocabulary", "level": "N5"})
            assert r_sess_v.status_code == 200

            store.seed_quiz_session(uid, "sess-1", category="random", queue_length=2)

            r_list = client.get("/api/v1/listening/questions", params={"level": "N5"})
            assert r_list.status_code == 200
            lc0 = r_list.json()[0]
            assert "answer" not in lc0 and "dialogue" not in lc0 and "explanation" not in lc0

            # Kanji romaji + meaning typo tolerance parity
            r_grade_k = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-1",
                    "mode_key": r_sess.json()["mode_key"],
                    "item_id": "k_1",
                    "category": "kanji",
                    "reading_input": "keizai",
                    "meaning_input": "econmy",
                },
            )
            assert r_grade_k.status_code == 200
            gk = r_grade_k.json()
            assert gk["outcome"] == "correct"
            assert gk["earned_xp"] == 3
            assert gk["reveal"]["reading"] == ["けいざい"]

            # Reveal marks item ineligible for XP
            r_rev = client.post(
                "/api/v1/practice/reveal",
                json={
                    "session_id": "sess-1",
                    "mode_key": r_sess_v.json()["mode_key"],
                    "item_id": "v_1",
                    "category": "vocabulary",
                },
            )
            assert r_rev.status_code == 200
            assert r_rev.json()["reveal"]["answer"] == "ねこ"
            assert r_rev.json()["earned_xp"] == 0

            # Subsequent completion awards verified XP for unrevealed kanji item only
            r_comp = client.post(
                "/api/v1/practice/complete-session",
                json={"session_id": "sess-1", "category": "kanji", "assigned_date": "2026-12-07", "queue_length": 2},
            )
            assert r_comp.status_code == 200
            assert r_comp.json()["verified_score"] == 3
            assert store.quiz_sessions[(uid, "sess-1")]["status"] == "completed"
            assert store.quest_records[-1]["correct_count"] == 1

            # Add to SRS via backend (v_1 was issued to user in practice:vocabulary:N5:all)
            r_add = client.post("/api/v1/practice/srs-add", json={"items": [{"item_id": "v_1", "category": "vocabulary"}]})
            assert r_add.status_code == 200
            assert r_add.json()["added"] == 1


class TestPhase6SilentBugAndTokenRevocation:
    def test_batch_pack_threads_request_into_announcement(self):
        import asyncio
        from fastapi import Response
        import src.routers.listening as listening_mod
        from starlette.requests import Request

        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/listening/batch-pack",
            "headers": [],
            "client": ("127.0.0.1", 12345),
        }
        req = Request(scope)
        captured = {}

        async def _fake_announcement(**kwargs):
            captured.update(kwargs)
            return Response(content=b"ANN", media_type="audio/mpeg")

        async def _run():
            with (
                patch.object(listening_mod, "get_listening_announcement", side_effect=_fake_announcement),
                patch.object(listening_mod, "_extract_response_audio_bytes", new=AsyncMock(return_value=b"ANN")),
            ):
                data = await listening_mod._get_clip_bytes_from_url(
                    "/api/v1/listening/announcement?kind=exam_start",
                    user_id=None,
                    request=req,
                )
                assert data == b"ANN"
                assert captured["request"] is req

        asyncio.run(_run())

    def test_token_revocation_rejects_stale_iat_when_redis_marker_exists(self):
        import asyncio
        from unittest.mock import MagicMock
        import src.config.security as sec_mod

        fake_resp = MagicMock()
        fake_resp.status_code = 200
        fake_resp.json.return_value = {"result": "2000"}
        fake_client = MagicMock()
        fake_client.get = AsyncMock(return_value=fake_resp)

        async def _run():
            with (
                patch.dict(
                    os.environ,
                    {"UPSTASH_REDIS_REST_URL": "https://mock.upstash.io", "UPSTASH_REDIS_REST_TOKEN": "tok"},
                ),
                patch.object(sec_mod, "_get_http_client", return_value=fake_client),
            ):
                assert await sec_mod._is_token_revoked("user-1", 1500.0) == "revoked"
                assert await sec_mod._is_token_revoked("user-1", None) == "revoked"
                assert await sec_mod._is_token_revoked("user-1", 2005.0) == "active"

        asyncio.run(_run())


# ==============================================================================
# 7. Round 7 Phases 1 & 2 Acceptance Suite
# ==============================================================================
class TestRound7Phase1AndPhase2:
    def test_grade_and_reveal_require_session_id_and_ownership(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        kanji_card = {
            "id": "k_r7",
            "kanji": "経済",
            "jlpt_level": "N3",
            "readings": ["けいざい"],
            "meanings": ["economy"],
            "senses": [],
        }

        with patch.object(practice_mod, "_load_practice_pool", return_value=[kanji_card]):
            # Missing session_id rejected with 422
            r_missing = client.post(
                "/api/v1/practice/grade",
                json={"item_id": "k_r7", "category": "kanji", "reading_input": "keizai", "meaning_input": "economy"},
            )
            assert r_missing.status_code == 422

            r_rev_missing = client.post(
                "/api/v1/practice/reveal",
                json={"item_id": "k_r7", "category": "kanji"},
            )
            assert r_rev_missing.status_code == 422

            # Out-of-batch item ownership rejected with 403 on grade, reveal, srs-add
            store.seed_quiz_session(uid, "sess-own", category="kanji", queue_length=1)
            r_unowned_grade = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-own",
                    "mode_key": "practice:kanji:N3",
                    "item_id": "k_r7",
                    "category": "kanji",
                    "reading_input": "keizai",
                    "meaning_input": "economy",
                },
            )
            assert r_unowned_grade.status_code == 403

            r_unowned_rev = client.post(
                "/api/v1/practice/reveal",
                json={
                    "session_id": "sess-own",
                    "mode_key": "practice:kanji:N3",
                    "item_id": "k_r7",
                    "category": "kanji",
                },
            )
            assert r_unowned_rev.status_code == 403

            r_unowned_add = client.post(
                "/api/v1/practice/srs-add",
                json={"items": [{"item_id": "k_r7", "category": "kanji"}]},
            )
            assert r_unowned_add.status_code == 403

    def test_cross_session_reveal_taint_and_server_session_metadata(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        kanji_card = {
            "id": "k_taint",
            "kanji": "日本",
            "jlpt_level": "N5",
            "readings": ["にほん"],
            "meanings": ["japan"],
            "senses": [],
        }
        clean_card = {
            "id": "k_clean",
            "kanji": "本",
            "jlpt_level": "N5",
            "readings": ["ほん"],
            "meanings": ["book"],
            "senses": [],
        }

        with patch.object(practice_mod, "_load_practice_pool", return_value=[kanji_card, clean_card]):
            r_sess = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5"})
            assert r_sess.status_code == 200

            store.seed_quiz_session(uid, "sess-1", category="kanji", queue_length=2)
            store.seed_quiz_session(uid, "sess-2", category="kanji", queue_length=2)

            # Reveal k_taint in sess-1 marks k_taint in active batch revealed_ids
            r_rev = client.post(
                "/api/v1/practice/reveal",
                json={
                    "session_id": "sess-1",
                    "mode_key": r_sess.json()["mode_key"],
                    "item_id": "k_taint",
                    "category": "kanji",
                },
            )
            assert r_rev.status_code == 200
            assert r_rev.json()["earned_xp"] == 0

            # Grading in a brand new session sess-2 still sees cross-session reveal taint for k_taint,
            # while clean card k_clean still earns XP and session preserves had_failure=True
            r_grade = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-2",
                    "mode_key": r_sess.json()["mode_key"],
                    "item_id": "k_taint",
                    "category": "kanji",
                    "reading_input": "nihon",
                    "meaning_input": "japan",
                },
            )
            assert r_grade.status_code == 200
            g = r_grade.json()
            assert g["outcome"] == "incorrect"
            assert g["earned_xp"] == 0

            r_clean = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-2",
                    "mode_key": r_sess.json()["mode_key"],
                    "item_id": "k_clean",
                    "category": "kanji",
                    "reading_input": "hon",
                    "meaning_input": "book",
                },
            )
            assert r_clean.status_code == 200
            assert r_clean.json()["outcome"] == "correct"
            assert r_clean.json()["earned_xp"] > 0

            # Forged client category/queue_length ignored in favor of quiz_sessions values
            r_comp = client.post(
                "/api/v1/practice/complete-session",
                json={
                    "session_id": "sess-2",
                    "category": "vocabulary",
                    "assigned_date": "2026-12-07",
                    "queue_length": 99,
                },
            )
            assert r_comp.status_code == 200
            assert r_comp.json()["verified_score"] > 0
            qrec = store.quest_records[-1]
            assert qrec["category"] == "kanji"
            assert qrec["queue_length"] == 2
            assert qrec["had_failure"] is True

    def test_srs_reveal_taints_completion_and_rapid_replay_cooldown(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        kanji_card = {
            "id": "k_srs",
            "kanji": "山",
            "jlpt_level": "N5",
            "readings": ["やま"],
            "meanings": ["mountain"],
            "senses": [],
        }

        store.srs_reviews[uid] = [{"item_id": "k_srs", "category": "kanji", "is_completed": False}]
        store.seed_quiz_session(uid, "sess-srs", category="srs", queue_length=1)

        with patch.object(practice_mod, "_load_practice_pool", return_value=[kanji_card]):
            r_rev = client.post(
                "/api/v1/practice/reveal",
                json={
                    "session_id": "sess-srs",
                    "mode_key": None,
                    "item_id": "k_srs",
                    "category": "kanji",
                    "is_srs_mode": True,
                },
            )
            assert r_rev.status_code == 200
            assert r_rev.json()["earned_xp"] == 0

            # Grading correctly in SRS mode after reveal must NOT complete SRS or earn XP
            r_grade = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-srs",
                    "mode_key": None,
                    "item_id": "k_srs",
                    "category": "kanji",
                    "reading_input": "yama",
                    "meaning_input": "mountain",
                    "is_srs_mode": True,
                },
            )
            assert r_grade.status_code == 200
            g = r_grade.json()
            assert g["passed_srs"] is False
            assert g["earned_xp"] == 0
            assert store.srs_reviews[uid][0]["is_completed"] is False

        # Rapid replay cooldown in InMemoryBatchStore.submit_verified_srs_review
        import asyncio
        asyncio.run(store.submit_verified_srs_review(uid, "kanji", "k_cd", True))
        first_seen = store.srs_progress[(uid, "kanji", "k_cd")]["times_seen"]
        asyncio.run(store.submit_verified_srs_review(uid, "kanji", "k_cd", True))
        assert store.srs_progress[(uid, "kanji", "k_cd")]["times_seen"] == first_seen

    def test_mode_key_init_quota_returns_429_on_sixth_fresh_mode(self, signed_in_user):
        uid, _ = signed_in_user
        rate_limit_records.clear()
        practice_mod._LOCAL_SESSION_INITS.clear()
        client = TestClient(app)

        kanji_card = {
            "id": "k_q",
            "kanji": "水",
            "jlpt_level": "N5",
            "readings": ["みず"],
            "meanings": ["water"],
            "senses": [],
        }

        with patch.object(practice_mod, "_load_practice_pool", return_value=[kanji_card]):
            for idx, lvl in enumerate(["N5", "N4", "N3", "N2", "N1"]):
                r = client.post(
                    "/api/v1/practice/session",
                    json={"category": "kanji", "level": lvl},
                )
                assert r.status_code == 200, f"expected 200 on init #{idx + 1}"

            r_sixth = client.post(
                "/api/v1/practice/session",
                json={"category": "kanji", "level": "Global"},
            )
            assert r_sixth.status_code == 429

    def test_concurrent_grade_and_mock_submit_part_are_atomic(self, signed_in_user):
        import asyncio
        uid, store = signed_in_user

        store.seed_quiz_session(uid, "sess-conc", category="kanji", queue_length=1)

        async def _grade_race():
            return await asyncio.gather(
                store.record_graded_item(uid, "sess-conc", None, "k_c", "grade", 10, True, "kanji", False),
                store.record_graded_item(uid, "sess-conc", None, "k_c", "grade", 10, True, "kanji", False),
            )

        results = asyncio.run(_grade_race())
        xp_awards = [int(r.get("xp_awarded") or 0) for r in results]
        assert sorted(xp_awards) == [0, 10]

        async def _mock_race():
            await store.upsert_batch(
                user_id=uid,
                mode_key="mock_exam:N5",
                active_ids=["lq_mock_1"],
                seen_ids=[],
                batch_issued_at=(datetime.now(timezone.utc) - timedelta(seconds=1200)).isoformat(),
                metadata={
                    "part1_submitted": False,
                    "part2_submitted": False,
                    "completed": False,
                    "submitted_answers": {},
                    "exam_payload": {"part2": {"questions": [{"id": "lq_mock_1"}]}},
                },
            )
            r1, r2 = await asyncio.gather(
                store.record_mock_part_submission(uid, "mock_exam:N5", "1", {"q1": "A"}, cooldown_seconds=600),
                store.record_mock_part_submission(uid, "mock_exam:N5", "2", {"lq_mock_1": "2"}, cooldown_seconds=600),
            )
            return r1, r2

        r1, r2 = asyncio.run(_mock_race())
        assert {r1.get("status"), r2.get("status")} == {"OK"}
        assert r1.get("completed") or r2.get("completed")
        merged = r2["merged_answers"] if r2.get("completed") else r1["merged_answers"]
        assert merged == {"q1": "A", "lq_mock_1": "2"}

    def test_listening_and_mock_review_ownership_checks(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        # Out-of-batch mock review-details rejected 403
        with patch.object(mock_mod, "_load_demo_exams", return_value={}):
            r_bad_rev = client.post("/api/v1/mock-exam/review-details", json={"question_ids": ["secret_lq_1"]})
            assert r_bad_rev.status_code == 403

            # Seed completed mock exam listening id -> 200
            import asyncio
            asyncio.run(
                store.upsert_batch(
                    user_id=uid,
                    mode_key="mock_exam:N5",
                    active_ids=[],
                    seen_ids=["secret_lq_1"],
                    batch_issued_at=datetime.now(timezone.utc).isoformat(),
                    metadata={"completed": True, "last_completed_listening_ids": ["secret_lq_1"]},
                )
            )
            with patch.object(
                mock_mod,
                "_get_index",
                return_value={"by_id": {"secret_lq_1": {"id": "secret_lq_1", "dialogue": [], "explanation": "ok"}}},
            ):
                r_ok_rev = client.post("/api/v1/mock-exam/review-details", json={"question_ids": ["secret_lq_1"]})
                assert r_ok_rev.status_code == 200
                assert "secret_lq_1" in r_ok_rev.json()

        # Listening audio + batch-pack ownership
        listening_mod.batch_pack_rate_limiter.clear()
        with (
            patch.object(listening_mod, "_load_demo_bank", return_value=({}, set())),
            patch.object(listening_mod, "_load_questions"),
            patch.dict(listening_mod.__dict__, {"_QUESTIONS_BY_ID": {}}),
        ):
            r_unauth_audio = client.get("/api/v1/listening/audio/unowned_lq")
            assert r_unauth_audio.status_code == 403

            r_unauth_pack = client.post(
                "/api/v1/listening/batch-pack",
                headers={"X-Requested-With": "XMLHttpRequest"},
                json={"urls": ["/api/v1/listening/audio/unowned_lq"]},
            )
            assert r_unauth_pack.status_code == 403

            # Grant via practice:all:N5 active_ids -> passes ownership check (returns 404 when missing audio, not 403)
            import asyncio
            asyncio.run(
                store.upsert_batch(
                    user_id=uid,
                    mode_key="practice:all:N5",
                    active_ids=["owned_all_lq"],
                    seen_ids=[],
                    batch_issued_at=datetime.now(timezone.utc).isoformat(),
                )
            )
            r_owned_audio = client.get("/api/v1/listening/audio/owned_all_lq")
            assert r_owned_audio.status_code == 404

    def test_redis_revocation_error_falls_through_to_gotrue_fail_closed(self):
        import asyncio
        from unittest.mock import MagicMock
        import src.config.security as sec_mod

        gotrue_calls: list[str] = []

        async def _fake_get(url, **_kwargs):
            if "revoked_before" in str(url):
                raise RuntimeError("redis network down")
            gotrue_calls.append(str(url))
            resp = MagicMock()
            resp.status_code = 401
            return resp

        fake_client = MagicMock()
        fake_client.get = _fake_get

        priv = ec.generate_private_key(ec.SECP256R1())
        pub_nums = priv.public_key().public_numbers()
        kid = "kid-err-fallback"
        jwk = {
            "kid": kid,
            "kty": "EC",
            "crv": "P-256",
            "x": _b64u(pub_nums.x.to_bytes(32, "big")),
            "y": _b64u(pub_nums.y.to_bytes(32, "big")),
        }
        uid = str(uuid.uuid4())
        token = _sign_es256(
            priv,
            kid,
            {
                "sub": uid,
                "iss": "https://proj.supabase.co/auth/v1",
                "aud": "authenticated",
                "exp": int(time.time()) + 300,
                "iat": int(time.time()),
            },
        )

        async def _run():
            with (
                patch.dict(
                    os.environ,
                    {
                        "UPSTASH_REDIS_REST_URL": "https://mock.upstash.io",
                        "UPSTASH_REDIS_REST_TOKEN": "tok",
                    },
                ),
                patch.object(sec_mod.settings, "next_public_supabase_url", "https://proj.supabase.co"),
                patch.object(sec_mod.settings, "next_public_supabase_anon_key", "anon-key"),
                patch.object(sec_mod, "_get_jwks", new=AsyncMock(return_value={kid: jwk})),
                patch.object(sec_mod, "_get_http_client", return_value=fake_client),
            ):
                status = await sec_mod._is_token_revoked(uid, time.time())
                assert status == "error"
                with pytest.raises(HTTPException) as exc_info:
                    await sec_mod.verify_supabase_token(f"Bearer {token}")
                assert exc_info.value.status_code == 401
                assert any("/auth/v1/user" in c for c in gotrue_calls)

        asyncio.run(_run())

    def test_round7_phase4_private_audio_headers_and_fail_closed_signing(self, signed_in_user, tmp_path):
        import asyncio
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        assert settings_mod.settings.listening_audio_private_bucket is True

        # Non-demo audio cache hit emits private, max-age=300 + Vary: Authorization
        sample_mp3 = tmp_path / "owned_r7_p4.mp3"
        sample_mp3.write_bytes(b"ID3test-audio")
        asyncio.run(
            store.upsert_batch(
                user_id=uid,
                mode_key="listening:N5",
                active_ids=["owned_r7_p4"],
                seen_ids=[],
                batch_issued_at=datetime.now(timezone.utc).isoformat(),
            )
        )
        with (
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(settings_mod.settings, "listening_audio_cdn_url", ""),
            patch.object(listening_mod, "_load_demo_bank", return_value=({}, {"demo_only_id"})),
            patch.object(listening_mod, "_load_questions"),
            patch.dict(listening_mod.__dict__, {"_QUESTIONS_BY_ID": {"owned_r7_p4": {"id": "owned_r7_p4", "dialogue": []}}}),
        ):
            r_priv = client.get("/api/v1/listening/audio/owned_r7_p4")
            assert r_priv.status_code == 200
            assert "private" in r_priv.headers.get("cache-control", "")
            assert "max-age=300" in r_priv.headers.get("cache-control", "")
            assert "Authorization" in r_priv.headers.get("vary", "")

            # Non-demo /tts also emits private, max-age=300 + Vary: Authorization
            tts_dir = tmp_path / "tts"
            tts_dir.mkdir(parents=True, exist_ok=True)
            digest = hashlib.sha256("私だけの音声".encode("utf-8")).hexdigest()[:24]
            (tts_dir / f"{digest}.mp3").write_bytes(b"ID3tts-audio")
            with patch.object(listening_mod, "_get_demo_tts_allowlist", return_value=set()):
                r_tts = client.get("/api/v1/listening/tts", params={"text": "私だけの音声"})
                assert r_tts.status_code == 200
                assert "private" in r_tts.headers.get("cache-control", "")
                assert "Authorization" in r_tts.headers.get("vary", "")

        # _sign_storage_audio_url raises 503 when private bucket enabled and signing fails/missing creds
        async def _check_fail_closed():
            with (
                patch.object(settings_mod.settings, "listening_audio_cdn_url", "https://proj.supabase.co/storage/v1/object/public/listening-audio"),
                patch.object(settings_mod.settings, "listening_audio_private_bucket", True),
                patch.object(settings_mod.settings, "supabase_service_role_key", ""),
            ):
                with pytest.raises(HTTPException) as exc:
                    await listening_mod._sign_storage_audio_url("x.mp3")
                assert exc.value.status_code == 503

        asyncio.run(_check_fail_closed())


class TestRound8Hardening:
    """Round 8 invariants: HIGH-01..04, MED-01..03, LOW-03, INFO-03, Bug #2."""

    def test_cross_session_grade_replay_and_srs_one_time_xp_blocked_and_zero_xp_completes_session(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        card = {
            "id": "k_r8_1",
            "category": "kanji",
            "level": "N5",
            "kanji": "山",
            "kunyomi": ["yama"],
            "readings": ["やま"],
            "onyomi": [],
            "meanings": ["mountain"],
            "senses": [],
        }

        with (
            patch.object(practice_mod, "_load_practice_pool", return_value=[card]),
            patch.object(practice_mod, "_LOCAL_SESSION_INITS", {}),
        ):
            r_sess = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5", "amount": 10})
            assert r_sess.status_code == 200
            mode_key = r_sess.json()["mode_key"]

            store.seed_quiz_session(uid, "sess-r8-1", category="kanji", queue_length=1)
            g1 = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-r8-1",
                    "mode_key": mode_key,
                    "item_id": "k_r8_1",
                    "category": "kanji",
                    "reading_input": "yama",
                    "meaning_input": "mountain",
                },
            )
            assert g1.status_code == 200
            assert g1.json()["earned_xp"] > 0

            # Replay same active card in a brand-new session -> 0 XP & tainted
            store.seed_quiz_session(uid, "sess-r8-2", category="kanji", queue_length=1)
            g2 = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-r8-2",
                    "mode_key": mode_key,
                    "item_id": "k_r8_1",
                    "category": "kanji",
                    "reading_input": "yama",
                    "meaning_input": "mountain",
                },
            )
            assert g2.status_code == 200
            assert g2.json()["earned_xp"] == 0
            assert g2.json()["outcome"] == "incorrect"

            # Zero-XP completion marks quiz_sessions status = 'completed' (Bug #2)
            c2 = client.post(
                "/api/v1/practice/complete-session",
                json={"session_id": "sess-r8-2", "category": "kanji", "assigned_date": "2026-12-07", "queue_length": 1},
            )
            assert c2.status_code == 200
            assert c2.json()["verified_score"] == 0
            assert store.quiz_sessions[(uid, "sess-r8-2")]["status"] == "completed"

            # SRS mode awards XP at most once per srs_reviews row
            store.srs_reviews[uid] = [{"item_id": "k_r8_1", "category": "kanji", "is_completed": False, "xp_awarded": False}]
            store.seed_quiz_session(uid, "sess-srs-1", category="srs", queue_length=1)
            srs1 = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-srs-1",
                    "mode_key": None,
                    "item_id": "k_r8_1",
                    "category": "kanji",
                    "reading_input": "yama",
                    "meaning_input": "mountain",
                    "is_srs_mode": True,
                },
            )
            assert srs1.status_code == 200
            assert srs1.json()["earned_xp"] > 0

            store.seed_quiz_session(uid, "sess-srs-2", category="srs", queue_length=1)
            srs2 = client.post(
                "/api/v1/practice/grade",
                json={
                    "session_id": "sess-srs-2",
                    "mode_key": None,
                    "item_id": "k_r8_1",
                    "category": "kanji",
                    "reading_input": "yama",
                    "meaning_input": "mountain",
                    "is_srs_mode": True,
                },
            )
            assert srs2.status_code == 200
            assert srs2.json()["earned_xp"] == 0

    def test_listening_and_mock_exam_init_quotas_and_review_details_isolation(self, signed_in_user):
        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        fake_q = {
            "id": "lq_r8_1",
            "level": "N5",
            "question_type": "task_based",
            "audio_file": "lq_r8_1.mp3",
            "dialogue": [{"speaker": "A", "text": "はい"}],
            "correct_answer": 1,
            "explanation": "test",
            "options": ["1", "2", "3", "4"],
        }

        with (
            patch.object(listening_mod, "_filter_questions", return_value=[fake_q]),
            patch.object(practice_mod, "_LOCAL_SESSION_INITS", {}),
        ):
            assert client.get("/api/v1/listening/questions", params={"level": "N5", "question_type": "random"}).status_code == 200
            assert client.get("/api/v1/listening/questions", params={"level": "N4", "question_type": "random"}).status_code == 200
            # 3rd distinct listening bucket in 30m returns 429
            assert client.get("/api/v1/listening/questions", params={"level": "N3", "question_type": "random"}).status_code == 429

        p1_q = {"id": "p1_q1", "category": "kanji", "correct_answer": "A", "options": ["A", "B", "C", "D"]}
        p2_q = {"id": "p2_r8_q", "category": "listening", "correct_answer": "1", "options": ["1", "2", "3", "4"], "dialogue": [{"speaker": "A", "text": "d"}], "explanation": "exp"}

        def _fake_build(lvl, mode):
            return {"level": lvl, "mode": mode, "part1": {"questions": [p1_q]}, "part2": {"questions": [p2_q]}}

        with (
            patch.object(mock_mod, "_build_exam_payload", side_effect=_fake_build),
            patch.object(mock_mod, "_get_index", return_value={"by_id": {"p2_r8_q": p2_q}}),
            patch.object(practice_mod, "_LOCAL_SESSION_INITS", {}),
        ):
            for lvl in ("N5", "N4", "N3"):
                assert client.get("/api/v1/mock-exam/generate", params={"level": lvl, "mode": "strict"}).status_code == 200
            # 4th distinct mock exam init in 30m returns 429
            assert client.get("/api/v1/mock-exam/generate", params={"level": "N2", "mode": "strict"}).status_code == 429

            # Unsubmitted Part 2 review-details must be 403
            r_unsub = client.post("/api/v1/mock-exam/review-details", json={"question_ids": ["p2_r8_q"]})
            assert r_unsub.status_code == 403

            # Once part2_submitted is True, review-details returns 200
            store.batches[(uid, "mock_exam:N5:strict")]["metadata"]["part2_submitted"] = True
            r_sub = client.post("/api/v1/mock-exam/review-details", json={"question_ids": ["p2_r8_q"]})
            assert r_sub.status_code == 200
            assert "p2_r8_q" in r_sub.json()

    def test_cooldown_429_mapping_and_token_revocation_settings_fallback(self):
        from src.services.batch_store import SupabaseBatchStore
        import httpx

        store = SupabaseBatchStore("https://example.supabase.co", "service-key")
        resp = httpx.Response(400, text='{"message":"Please wait at least 15 seconds between claiming XP."}')
        with pytest.raises(HTTPException) as exc:
            store._handle_error(resp)
        assert exc.value.status_code == 429

        sec_src = (API_DIR / "src" / "config" / "security.py").read_text(encoding="utf-8")
        assert "settings.upstash_redis_rest_url" in sec_src


class TestPracticeGraderAndSecurityDeepRuntime:
    """Strict runtime unit tests for practice_grader, RateLimiter multi-hit, and SupabaseBatchStore errors."""

    def test_romaji_to_kana_and_strip_practice_card_answers(self):
        from src.services.practice_grader import romaji_to_kana, strip_practice_card_answers

        assert romaji_to_kana("kippu") == "きっぷ"
        assert romaji_to_kana("kanji") == "かんじ"
        assert romaji_to_kana("shin'ya") == "しんや"
        assert romaji_to_kana("ko-hi-") == "こーひー"
        assert romaji_to_kana("日本123") == "日本123"

        raw_card = {
            "id": "c1",
            "kanji": "水",
            "options": ["a", "b"],
            "correct_answer": "a",
            "answer": "a",
            "readings": ["みず"],
            "meanings": ["water"],
            "senses": [{"glosses": ["water"]}],
            "example_ja": "水を飲む",
            "example_ro": "mizu wo nomu",
            "example_en": "drink water",
            "dialogue": [{"speaker": "A", "text": "x"}],
            "explanation": "secret",
        }
        stripped = strip_practice_card_answers(raw_card)
        assert stripped == {"id": "c1", "kanji": "水", "options": ["a", "b"]}

    def test_grade_practice_card_and_xp_calculation(self):
        from src.services.practice_grader import calculate_card_xp, grade_practice_card

        kanji_card = {
            "id": "k1",
            "jlpt_level": "N1",
            "readings": ["けいざい"],
            "meanings": ["economy"],
            "senses": [],
        }
        assert grade_practice_card(kanji_card, "kanji", reading_input="keizai", meaning_input="econmy")[0] == "correct"
        assert grade_practice_card(kanji_card, "kanji", reading_input="keizau", meaning_input="economy")[0] == "partial"
        assert grade_practice_card(kanji_card, "kanji", reading_input="keizai", meaning_input="", skip_english=True)[0] == "correct"
        assert grade_practice_card(kanji_card, "kanji", reading_input="wrong", meaning_input="wrong")[0] == "incorrect"

        assert calculate_card_xp(kanji_card, is_partial=False) == 20
        assert calculate_card_xp(kanji_card, is_partial=True) == 10
        assert calculate_card_xp({"jlpt_level": "N4"}) == 11
        assert calculate_card_xp({"jlpt_level": "N3"}) == 13
        assert calculate_card_xp({"jlpt_level": "N2"}) == 16
        assert calculate_card_xp({}) == 10

        mcq = {"id": "v1", "correct_answer": "選択肢1"}
        assert grade_practice_card(mcq, "vocabulary", selected_option="選択肢1")[0] == "correct"
        assert grade_practice_card(mcq, "vocabulary", selected_option="選択肢2")[0] == "incorrect"

        comp = {"id": "r1", "correct_answer": json.dumps({"q1": "B"})}
        assert grade_practice_card(comp, "comprehension", selected_option="B", sub_key="q1")[0] == "correct"

    def test_rate_limiter_multi_hit_in_memory_and_redis(self):
        import asyncio
        from unittest.mock import AsyncMock

        limiter = security.RateLimiter(seconds=30, max_requests=3, detail="TTS limit", scope="tts-test")

        class FakeClient:
            host = "198.51.100.7"

        class FakeReq:
            headers = {}
            client = FakeClient()

        with patch.dict(os.environ, {"UPSTASH_REDIS_REST_URL": "", "UPSTASH_REDIS_REST_TOKEN": ""}, clear=False):
            for _ in range(3):
                asyncio.run(limiter.enforce(FakeReq()))
            with pytest.raises(HTTPException) as exc:
                asyncio.run(limiter.enforce(FakeReq()))
            assert exc.value.status_code == 429

        # Redis multi-hit pipeline INCR check
        calls = {"n": 0}

        class FakeResp:
            status_code = 200

            def json(self):
                calls["n"] += 1
                return [{"result": calls["n"]}, {"result": 1}]

        mock_http = AsyncMock()
        mock_http.post = AsyncMock(return_value=FakeResp())
        with (
            patch.dict(
                os.environ,
                {"UPSTASH_REDIS_REST_URL": "https://mock.upstash.io", "UPSTASH_REDIS_REST_TOKEN": "tok"},
                clear=False,
            ),
            patch.object(security, "_get_http_client", return_value=mock_http),
        ):
            for _ in range(3):
                asyncio.run(limiter.enforce(FakeReq()))
            with pytest.raises(HTTPException) as exc_r:
                asyncio.run(limiter.enforce(FakeReq()))
            assert exc_r.value.status_code == 429

    def test_supabase_batch_store_error_mappings(self):
        import httpx
        from src.services.batch_store import SupabaseBatchStore

        store = SupabaseBatchStore("https://example.supabase.co", "service-key")
        for status_code, body, expected_status in (
            (404, '{"message":"PGRST205 Could not find the table"}', 503),
            (400, '{"message":"Please wait at least 15 seconds between claiming XP."}', 429),
            (500, '{"message":"internal upstream error"}', 502),
        ):
            with pytest.raises(HTTPException) as exc:
                store._handle_error(httpx.Response(status_code, text=body))
            assert exc.value.status_code == expected_status


class TestWholeSiteCoreSecurityAndInfra:
    """Consolidated whole-site backend security, container, routing, and cache contracts."""

    def test_retired_legacy_endpoints_and_unverified_jwt_helpers_removed(self):
        assert not hasattr(security, "extract_unverified_jwt_token")
        assert not hasattr(security, "get_secure_deps")
        assert not (API_DIR / "src" / "routers" / "avatar_uploads.py").exists()
        assert not (API_DIR / "src" / "routers" / "score_submissions.py").exists()

        client = TestClient(app)
        assert client.post("/api/v1/submission/score", json={"username": "u", "score": 100}).status_code == 404
        assert client.post("/api/v1/upload/avatar").status_code == 404

    def test_health_supports_get_head_and_emits_security_headers(self):
        rate_limit_records.clear()
        client = TestClient(app)
        for method in (client.get, client.head):
            resp = method("/api/v1/health/")
            assert resp.status_code == 200
            assert resp.headers.get("x-content-type-options") == "nosniff"
            assert resp.headers.get("x-frame-options") == "DENY"
            assert resp.headers.get("referrer-policy") == "no-referrer"
            assert "frame-ancestors 'none'" in (resp.headers.get("content-security-policy") or "")

    def test_verify_csrf_token_and_jwt_precheck_strict_rejection(self):
        with pytest.raises(HTTPException) as exc_csrf:
            security.verify_csrf_token(request=None, x_requested_with=None, x_client_info=None, authorization=None)
        assert exc_csrf.value.status_code == 403
        assert security.verify_csrf_token(request=None, x_requested_with="XMLHttpRequest", x_client_info=None, authorization=None) is True

        hdr = _b64u(json.dumps({"alg": "none", "typ": "JWT"}).encode())
        pld = _b64u(json.dumps({"sub": str(uuid.uuid4()), "exp": 4_102_444_800}).encode())
        with pytest.raises(HTTPException) as exc_none:
            security._precheck_jwt_structure(f"Bearer {hdr}.{pld}.sig")
        assert exc_none.value.status_code == 401

        with pytest.raises(HTTPException) as exc_bad:
            security._precheck_jwt_structure("Bearer not.a.valid.jwt.token")
        assert exc_bad.value.status_code == 401

    def test_prod_disables_docs_narrows_cors_and_supply_chain_pinned(self):
        with (
            patch.dict(os.environ, {"VERCEL": "1", "ENV": "production"}, clear=False),
            patch.object(settings_mod.settings, "proxy_shared_secret", "prod-test-secret-123"),
        ):
            prod_app = create_app()
        assert prod_app.docs_url is None
        assert prod_app.openapi_url is None
        cors_mw = next((m for m in prod_app.user_middleware if "CORSMiddleware" in str(m.cls)), None)
        assert cors_mw is not None
        assert "*" not in cors_mw.kwargs.get("allow_methods", [])
        assert "*" not in cors_mw.kwargs.get("allow_headers", [])

        req_lines = [
            ln.strip()
            for ln in (API_DIR / "requirements.txt").read_text(encoding="utf-8").splitlines()
            if ln.strip() and not ln.strip().startswith("#")
        ]
        assert req_lines
        for line in req_lines:
            assert ">=" not in line and "==" in line, f"Unpinned requirement: {line}"

        dockerfile = (API_DIR / "Dockerfile").read_text(encoding="utf-8")
        assert "@sha256:" in dockerfile
        assert "ENV=production" in dockerfile or "ENV production" in dockerfile
        user_lines = [ln.strip() for ln in dockerfile.splitlines() if ln.strip().upper().startswith("USER ")]
        assert user_lines and "root" not in user_lines[-1].lower()

    def test_announcement_all_kinds_and_traversal_blocked(self, tmp_path):
        client = TestClient(app)
        with (
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(listening_mod, "_synthesize_text", new=AsyncMock(return_value=b"ID3fake-mp3-bytes")),
        ):
            for bad_qtype in ("../../escape", "arbitrary_unlisted_type", "../etc/passwd"):
                r = client.get("/api/v1/listening/announcement", params={"kind": "mondai_intro", "qtype": bad_qtype})
                assert r.status_code in (400, 404, 422)
            for params in (
                {"kind": "exam_start"},
                {"kind": "exam_end"},
                {"kind": "mondai_intro", "qtype": "task_comprehension", "mondai_num": 1},
                {"kind": "qnum", "num": 2},
                {"kind": "rei", "qtype": "task_comprehension"},
            ):
                listening_mod.announcement_rate_limiter.clear()
                resp = client.get("/api/v1/listening/announcement", params=params)
                assert resp.status_code == 200
                assert resp.content.startswith(b"ID3fake-mp3-bytes")
            assert client.get("/api/v1/listening/announcement", params={"kind": "invalid_kind"}).status_code == 400

    def test_guest_cache_headers_and_batch_pack_csrf_and_cdn_redirect(self, tmp_path):
        import asyncio
        from fastapi.responses import RedirectResponse

        rate_limit_records.clear()
        practice_mod._GUEST_DEMO_BYTES_CACHE.clear()
        listening_mod._GUEST_QUESTIONS_BYTES_CACHE.clear()
        mock_mod._GUEST_DEMO_EXAM_BYTES.clear()
        client = TestClient(app)
        r_meta = client.get("/api/v1/practice/meta")
        assert r_meta.status_code == 200 and "s-maxage=300" in r_meta.headers.get("cache-control", "")

        fake_practice_bank = {"practice": {"kanji_N1": [{"id": f"k_{i}"} for i in range(30)]}}
        fake_listen_bank = {"practice": {"listening_N5": [{"id": f"l_{i}", "question_type": "task_comprehension"} for i in range(30)]}}
        fake_listen_ids = {f"l_{i}" for i in range(30)}
        fake_exam = {
            "level": "N5",
            "config": mock_mod.EXAM_CONFIG["N5"],
            "part1": {"questions": [{"id": "q1", "section": "vocabulary", "correct_answer": "A"}]},
            "part2": {"questions": [{"id": "q2", "section": "listening", "correct_answer": "B"}]},
        }
        with (
            patch.object(practice_mod, "_load_demo_bank", return_value=fake_practice_bank),
            patch.object(listening_mod, "_load_demo_bank", return_value=(fake_listen_bank, fake_listen_ids)),
            patch.object(mock_mod, "_load_demo_exams", return_value={"N5_flexible": fake_exam, "N5_strict": fake_exam}),
        ):
            r_demo = client.get("/api/v1/practice/demo?category=kanji&level=N1")
            assert r_demo.status_code == 200 and len(r_demo.json()["cards"]) == 30

            r_listen = client.get("/api/v1/listening/questions?level=N5")
            assert r_listen.status_code == 200 and len(r_listen.json()) == 30

            r_exam = client.get("/api/v1/mock-exam/generate?level=N5")
            assert r_exam.status_code == 200 and "s-maxage=300" in r_exam.headers.get("cache-control", "")

        # Batch-pack CSRF + guest 15-URL cap + CDN redirect extraction
        listening_mod.batch_pack_rate_limiter.clear()
        assert client.post("/api/v1/listening/batch-pack", json={"urls": []}).status_code == 403
        assert (
            client.post(
                "/api/v1/listening/batch-pack",
                headers={"X-Requested-With": "XMLHttpRequest"},
                json={"urls": [f"/api/v1/listening/audio/demo_{i}" for i in range(16)]},
            ).status_code
            == 400
        )

        async def fake_redirect(_qid: str, user_id=None):
            return RedirectResponse(url="https://cdn.example.com/listening-audio/q1.mp3", status_code=307)

        class FakeResp:
            status_code = 200
            content = b"ID3mock-cdn"

        class FakeClient:
            async def get(self, url, **_kwargs):
                return FakeResp()

        with (
            patch.object(listening_mod, "get_listening_audio", side_effect=fake_redirect),
            patch("src.config.security._get_http_client", return_value=FakeClient()),
        ):
            assert asyncio.run(listening_mod._get_clip_bytes_from_url("/api/listening/audio/q1")) == b"ID3mock-cdn"


class TestKanaLettersPractice:
    def test_kana_decks_window_and_5q_batch(self, signed_in_user):
        import src.routers.practice as practice_mod
        from src.services.practice_grader import grade_practice_card

        uid, store = signed_in_user
        rate_limit_records.clear()
        client = TestClient(app)

        hira = practice_mod._load_practice_pool("kana", "Hiragana")
        kata = practice_mod._load_practice_pool("kana", "Katakana")
        mixed = practice_mod._load_practice_pool("kana", "Random")
        assert len(hira) == 107
        assert len(kata) == 138
        assert len(mixed) == 245

        fa_card = next(c for c in kata if c["kanji"] == "ファ")
        outcome, r_ok, m_ok, _ = grade_practice_card(fa_card, "kana", reading_input="fa", skip_english=True)
        assert outcome == "correct" and r_ok is True and m_ok is False

        r_sess = client.post("/api/v1/practice/session", json={"category": "kana", "level": "Random", "amount": 5})
        assert r_sess.status_code == 200
        data = r_sess.json()
        assert len(data["cards"]) == 5
        assert "readings" not in data["cards"][0]

        ids = [str(c["id"]) for c in data["cards"]]
        r_win = client.post("/api/v1/practice/kanji-window", json={"mode_key": data["mode_key"], "item_ids": ids})
        assert r_win.status_code == 200
        assert len(r_win.json()["answers"]) == 5

        store.seed_quiz_session(uid, "kana-sess-1", category="kana", queue_length=5)
        batch_items = [
            {"item_id": cid, "action": "grade", "reading_input": "a", "meaning_input": "", "skip_english": True}
            for cid in ids
        ]
        r_batch = client.post(
            "/api/v1/practice/kanji-batch",
            json={"session_id": "kana-sess-1", "mode_key": data["mode_key"], "items": batch_items},
        )
        assert r_batch.status_code == 200
        assert r_batch.json()["processed"] == 5


class TestBadgeExamsAndXpScaling:
    def test_integer_xp_scaling(self):
        from src.services.practice_grader import calculate_question_xp

        assert calculate_question_xp({"jlpt_level": "Hiragana"}, "kana") == 1
        assert calculate_question_xp({"jlpt_level": "N5"}, "vocabulary") == 1
        assert calculate_question_xp({"jlpt_level": "N4"}, "kanji") == 2
        assert calculate_question_xp({"jlpt_level": "N3"}, "grammar") == 3
        assert calculate_question_xp({"jlpt_level": "N2"}, "comprehension") == 4
        assert calculate_question_xp({"jlpt_level": "N1"}, "listening") == 5
        assert isinstance(calculate_question_xp({"jlpt_level": "N1"}, "kanji"), int)

    def test_badge_exam_lifecycle_cooldown_and_promotion(self, signed_in_user):
        from datetime import datetime, timedelta, timezone
        from unittest.mock import patch
        import src.routers.mock_exam as mock_mod

        uid, store = signed_in_user
        client = TestClient(app)

        # T1: Guest rejection
        anon_client = TestClient(app)
        app_overrides_backup = dict(app.dependency_overrides)
        app.dependency_overrides.clear()
        try:
            assert anon_client.get("/api/v1/mock-exam/badge/status").status_code in (401, 403, 422)
            assert anon_client.post("/api/v1/mock-exam/badge/start", json={"level": "N5"}).status_code in (401, 403, 422)
        finally:
            app.dependency_overrides.update(app_overrides_backup)

        def _fake_exam(lvl, exam_mode="strict"):
            cfg = mock_mod.EXAM_CONFIG[lvl]
            return {
                "exam_id": f"mock_{lvl}",
                "level": lvl,
                "mode": exam_mode,
                "config": cfg,
                "part1": {
                    "title": f"{lvl} Part 1",
                    "time_limit_seconds": cfg["part1_min"] * 60,
                    "questions": [
                        {
                            "id": f"p1_{i}",
                            "section": "reading" if i > 5 else "vocabulary",
                            "options": ["1", "2"],
                            "correct_answer": "1",
                        }
                        for i in range(1, 11)
                    ],
                },
                "part2": {
                    "title": f"{lvl} Part 2",
                    "time_limit_seconds": cfg["part2_min"] * 60,
                    "questions": [
                        {"id": f"p2_{i}", "section": "listening", "options": ["1", "2"], "correct_answer": "1"}
                        for i in range(1, 11)
                    ],
                },
            }

        with patch.object(mock_mod, "_build_exam_payload", side_effect=_fake_exam):
            # T2 & T3: Level-wise expiry (N1 = 185 min) & Single active lock
            r_n1 = client.post("/api/v1/mock-exam/badge/start", json={"level": "N1"})
            assert r_n1.status_code == 200
            d_n1 = r_n1.json()
            assert "correct_answer" not in d_n1["exam"]["part1"]["questions"][0]
            dur_n1 = (
                datetime.fromisoformat(d_n1["expires_at"]) - datetime.fromisoformat(d_n1["started_at"])
            ).total_seconds()
            assert dur_n1 == 185 * 60

            r_dup = client.post("/api/v1/mock-exam/badge/start", json={"level": "N5"})
            assert r_dup.status_code == 409

            # Save draft & T5: < 90% submit triggers 1h cooldown
            r_draft = client.post(
                "/api/v1/mock-exam/badge/save-draft",
                json={"attempt_id": d_n1["attempt_id"], "current_stage": "part2", "draft_answers": {"p1_1": "1"}},
            )
            assert r_draft.status_code == 200

            r_early = client.post(
                "/api/v1/mock-exam/badge/submit",
                json={"attempt_id": d_n1["attempt_id"], "answers": {"p1_1": "1"}},
            )
            assert r_early.status_code == 200
            assert r_early.json()["cooldown_until"] is not None
            assert r_early.json()["consecutive_passes"] == 0

            # Double submit rejected
            assert (
                client.post(
                    "/api/v1/mock-exam/badge/submit",
                    json={"attempt_id": d_n1["attempt_id"], "answers": {"p1_1": "1"}},
                ).status_code
                == 404
            )

            # Cooldown blocks immediate restart
            assert client.post("/api/v1/mock-exam/badge/start", json={"level": "N3"}).status_code == 429

            # Clear cooldown for next test: T6 & T7 (>=90% immediate retry, skip N5/N4 -> N3 2x promotion)
            store.badge_progress[(uid, "N1")]["cooldown_until"] = (
                datetime.now(timezone.utc) - timedelta(seconds=5)
            ).isoformat()

            full_pass_answers = {f"p1_{i}": "1" for i in range(1, 11)} | {f"p2_{i}": "1" for i in range(1, 11)}
            for expected_streak, expected_earned in [(1, False), (2, True)]:
                rs = client.post("/api/v1/mock-exam/badge/start", json={"level": "N3"})
                assert rs.status_code == 200
                aid = rs.json()["attempt_id"]
                rsub = client.post("/api/v1/mock-exam/badge/submit", json={"attempt_id": aid, "answers": full_pass_answers})
                assert rsub.status_code == 200
                body = rsub.json()
                assert body["passed"] is True
                assert body["cooldown_until"] is None
                assert body["consecutive_passes"] == expected_streak
                assert body["badge_earned"] is expected_earned
                if expected_earned:
                    assert body["badge_serial"] == 1
                    assert body["total_earners"] == 1

            assert store.profile_ranks[uid] == "N3"
            assert client.post("/api/v1/mock-exam/badge/start", json={"level": "N3"}).status_code == 403

            # T8: N1 requires 3 consecutive passes & resets on fail
            for _ in range(2):
                rs = client.post("/api/v1/mock-exam/badge/start", json={"level": "N1"})
                assert rs.status_code == 200
                rsub = client.post("/api/v1/mock-exam/badge/submit", json={"attempt_id": rs.json()["attempt_id"], "answers": full_pass_answers})
                assert rsub.json()["badge_earned"] is False
            assert store.badge_progress[(uid, "N1")]["consecutive_passes"] == 2

            # Fail 3rd attempt -> resets to 0
            rs_fail = client.post("/api/v1/mock-exam/badge/start", json={"level": "N1"})
            fail_answers = {f"p1_{i}": "2" for i in range(1, 11)} | {f"p2_{i}": "2" for i in range(1, 11)}
            r_fail = client.post("/api/v1/mock-exam/badge/submit", json={"attempt_id": rs_fail.json()["attempt_id"], "answers": fail_answers})
            assert r_fail.json()["passed"] is False
            assert r_fail.json()["consecutive_passes"] == 0
            assert store.profile_ranks[uid] == "N3"
            assert client.post("/api/v1/mock-exam/badge/start", json={"level": "N3"}).status_code == 403

            # T4: Expired active exam auto-reconciles on /badge/status
            rs_exp = client.post("/api/v1/mock-exam/badge/start", json={"level": "N5"})
            assert rs_exp.status_code == 200
            exp_id = rs_exp.json()["attempt_id"]
            store.badge_attempts[exp_id]["expires_at"] = (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()
            r_stat = client.get("/api/v1/mock-exam/badge/status")
            assert r_stat.status_code == 200
            assert r_stat.json()["active_attempt"] is None
            assert r_stat.json()["global_cooldown_until"] is not None








