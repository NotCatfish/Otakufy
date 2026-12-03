"""
Phase-gated acceptance test suite for Security Audit 01 remediations (FastAPI / Backend).
Run per phase with:
  pytest api/tests/test_audit_remediation_phases.py -k "phase1" -v
  pytest api/tests/test_audit_remediation_phases.py -k "phase3" -v
  pytest api/tests/test_audit_remediation_phases.py -k "phase5" -v
  pytest api/tests/test_audit_remediation_phases.py -k "phase6" -v
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
from pathlib import Path
import sys
from unittest.mock import patch

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

from src.main import app, create_app
from src.config import security, settings as settings_mod


def _make_unsigned_jwt(sub: str = "11111111-1111-4111-8111-111111111111") -> str:
    hdr = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode()).decode().rstrip("=")
    pld = base64.urlsafe_b64encode(json.dumps({"sub": sub, "exp": 4_102_444_800}).encode()).decode().rstrip("=")
    return f"{hdr}.{pld}.forgedsig"


# ==============================================================================
# PHASE 1: CRIT-02 — Unverified JWT Extraction & Legacy Route Retirement
# ==============================================================================
class TestPhase1CriticalBackendAuth:
    def test_phase1_unverified_jwt_helper_removed(self):
        """CRIT-02: extract_unverified_jwt_token and get_secure_deps must not exist."""
        assert not hasattr(security, "extract_unverified_jwt_token")
        assert not hasattr(security, "get_secure_deps")

    def test_phase1_legacy_endpoints_retired_or_verified(self):
        """CRIT-02: /api/v1/upload/avatar and /api/v1/submission/score must reject forged tokens or be retired (404)."""
        client = TestClient(app)
        forged_headers = {
            "Authorization": f"Bearer {_make_unsigned_jwt()}",
            "X-Requested-With": "XMLHttpRequest",
        }
        r_score = client.post(
            "/api/v1/submission/score",
            json={"username": "valid_user", "score": 100, "session_token": "a" * 32},
            headers=forged_headers,
        )
        assert r_score.status_code in (401, 404, 410)

        r_upload = client.post(
            "/api/v1/upload/avatar",
            files={"file": ("avatar.jpg", b"\xFF\xD8\xFF\xE0", "image/jpeg")},
            headers=forged_headers,
        )
        assert r_upload.status_code in (401, 404, 410)


# ==============================================================================
# PHASE 3: HIGH-03, Silent Batch-Pack Bug, & LOW-02 Health HEAD
# ==============================================================================
class TestPhase3BackendRoutesAndAudio:
    def test_phase3_review_details_filters_guest_and_caps_batch(self):
        """HIGH-03: Guest callers cannot dump arbitrary private question_ids or exceed batch cap."""
        client = TestClient(app)

        # Oversized batch must be rejected cleanly (422 or 400)
        r_big = client.post(
            "/api/v1/mock-exam/review-details",
            json={"question_ids": [f"fake_{i}" for i in range(101)]},
        )
        assert r_big.status_code in (400, 401, 422)

        # Arbitrary non-demo listening IDs must NOT be leaked to unauthenticated guests
        from src.routers import mock_exam

        mock_index = {"by_id": {"priv_listen_999": {"dialogue": ["secret"], "explanation": "secret"}}}
        with patch.object(mock_exam, "_get_index", return_value=mock_index):
            r_priv = client.post(
                "/api/v1/mock-exam/review-details",
                json={"question_ids": ["priv_listen_999"]},
            )
        assert r_priv.status_code in (200, 401, 403)
        if r_priv.status_code == 200:
            assert "priv_listen_999" not in r_priv.json()

    def test_phase3_announcement_qtype_allowlisted_no_traversal(self, tmp_path):
        """HIGH-03: /listening/announcement must reject unknown/traversal qtype values with 400."""
        from src.routers import listening

        client = TestClient(app)
        with (
            patch.object(listening, "CACHE_DIR", tmp_path),
            patch.object(listening, "_synthesize_text", return_value=b"fake-mp3"),
        ):
            for bad_qtype in ["../../escape", "arbitrary_unlisted_type", "../etc/passwd"]:
                r = client.get("/api/v1/listening/announcement", params={"kind": "mondai_intro", "qtype": bad_qtype})
                assert r.status_code in (400, 404, 422)

    def test_phase3_batch_pack_handles_cdn_redirect_without_empty_bytes(self):
        """Silent Bug: _get_clip_bytes_from_url must work even when get_listening_audio returns RedirectResponse."""
        from fastapi.responses import RedirectResponse
        from src.routers import listening

        expected_audio = b"ID3\x04\x00mock-mp3-audio-payload"

        async def fake_redirect(_qid: str, user_id=None):
            return RedirectResponse(url="https://cdn.example.com/listening-audio/q1.mp3", status_code=307)

        class FakeResp:
            status_code = 200
            content = expected_audio

        class FakeClient:
            async def get(self, url, **_kwargs):
                return FakeResp()

        with (
            patch.object(listening, "get_listening_audio", side_effect=fake_redirect),
            patch("src.config.security._get_http_client", return_value=FakeClient()),
        ):
            data = asyncio.run(listening._get_clip_bytes_from_url("/api/listening/audio/q1"))
        assert data == expected_audio

    def test_phase3_health_supports_head(self):
        """LOW-02: /api/v1/health must support HEAD without 405 Method Not Allowed."""
        client = TestClient(app)
        r = client.head("/api/v1/health/")
        assert r.status_code == 200


# ==============================================================================
# PHASE 5: MED-03, MED-04, MED-05, MED-06
# ==============================================================================
class TestPhase5MediumBackendHardening:
    def test_phase5_proxy_secret_fails_closed_in_production(self):
        """MED-05: Production startup must refuse default proxy_shared_secret."""
        with (
            patch.dict(os.environ, {"VERCEL": "1", "ENV": "production"}, clear=False),
            patch.object(settings_mod.settings, "proxy_shared_secret", "otakufy-local-proxy-secret"),
        ):
            with pytest.raises((RuntimeError, ValueError)):
                create_app()

    def test_phase5_local_jwt_verifier_requires_iss_and_aud(self):
        """MED-05: _verify_jws_locally must reject tokens missing iss or aud."""
        from cryptography.hazmat.primitives.asymmetric import ec

        priv = ec.generate_private_key(ec.SECP256R1())
        pub_nums = priv.public_key().public_numbers()

        def b64u(b: bytes) -> str:
            return base64.urlsafe_b64encode(b).decode().rstrip("=")

        jwk = {
            "kty": "EC",
            "crv": "P-256",
            "x": b64u(pub_nums.x.to_bytes(32, "big")),
            "y": b64u(pub_nums.y.to_bytes(32, "big")),
        }

        def sign_claims(claims: dict) -> str:
            from cryptography.hazmat.primitives import hashes
            from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

            h = b64u(json.dumps({"alg": "ES256", "kid": "k1"}).encode())
            p = b64u(json.dumps(claims).encode())
            msg = f"{h}.{p}".encode()
            r, s = decode_dss_signature(priv.sign(msg, ec.ECDSA(hashes.SHA256())))
            sig = b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
            return f"{h}.{p}.{sig}"

        # Missing iss and aud -> must raise 401!
        tok_missing_claims = sign_claims({"sub": "11111111-1111-4111-8111-111111111111", "exp": 4_102_444_800})
        with pytest.raises(HTTPException) as exc:
            security._verify_jws_locally(tok_missing_claims, jwk, "https://example.supabase.co")
        assert exc.value.status_code == 401

    def test_phase5_openapi_docs_disabled_and_cors_narrowed_in_prod(self):
        """MED-06: Production FastAPI must disable /api/docs + /api/openapi.json and avoid wildcard CORS methods/headers."""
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


# ==============================================================================
# PHASE 6: LOW-01 Supply Chain & Container Hygiene
# ==============================================================================
class TestPhase6SupplyChainAndContainer:
    def test_phase6_requirements_pinned_exact_versions(self):
        """LOW-01: api/requirements.txt must pin exact versions (==) instead of unbounded >=."""
        req_lines = [
            ln.strip()
            for ln in (API_DIR / "requirements.txt").read_text(encoding="utf-8").splitlines()
            if ln.strip() and not ln.strip().startswith("#")
        ]
        assert req_lines, "requirements.txt should not be empty"
        for line in req_lines:
            assert ">=" not in line, f"Unpinned range found in requirements.txt: {line}"
            assert "==" in line, f"Expected exact pin (==) in requirements.txt: {line}"

    def test_phase6_dockerfile_digest_and_non_root_user(self):
        """LOW-01: api/Dockerfile must pin base image via @sha256: and drop privileges with USER."""
        dockerfile = (API_DIR / "Dockerfile").read_text(encoding="utf-8")
        assert "@sha256:" in dockerfile, "Dockerfile FROM must pin @sha256 digest"
        user_lines = [ln.strip() for ln in dockerfile.splitlines() if ln.strip().upper().startswith("USER ")]
        assert user_lines and "root" not in user_lines[-1].lower(), "Dockerfile must switch to a non-root USER"


# ==============================================================================
# PHASE 7: MED-02, LOW-01, LOW-03 (Announcement Fix, Security Headers, Dead Code)
# ==============================================================================
class TestPhase7ListeningAndHeaders:
    def test_phase7_listening_announcement_all_kinds(self, tmp_path):
        """MED-02: /api/v1/listening/announcement must handle all valid kinds without UnboundLocalError or dead rei branch."""
        from unittest.mock import AsyncMock
        from src.routers import listening as listening_mod

        with (
            patch.object(listening_mod, "CACHE_DIR", tmp_path),
            patch.object(listening_mod, "_synthesize_text", new=AsyncMock(return_value=b"ID3fake-mp3-bytes")),
        ):
            test_client = TestClient(app)
            for params in (
                {"kind": "exam_start"},
                {"kind": "exam_end"},
                {"kind": "mondai_intro", "qtype": "task_comprehension", "mondai_num": 1},
                {"kind": "qnum", "num": 2},
                {"kind": "rei", "qtype": "task_comprehension"},
            ):
                listening_mod.announcement_rate_limiter.clear()
                resp = test_client.get("/api/v1/listening/announcement", params=params)
                assert resp.status_code == 200, f"Announcement failed for {params}: {resp.status_code} {resp.text}"
                assert resp.content.startswith(b"ID3fake-mp3-bytes")

            bad_kind = test_client.get("/api/v1/listening/announcement", params={"kind": "invalid_kind"})
            assert bad_kind.status_code == 400

    def test_phase7_api_security_headers_and_dead_routers_removed(self):
        """LOW-01/LOW-03: FastAPI responses include security headers and broken dead routers are removed."""
        test_client = TestClient(app)
        resp = test_client.get("/api/v1/health/")
        assert resp.status_code == 200
        assert resp.headers.get("x-content-type-options") == "nosniff"
        assert resp.headers.get("x-frame-options") == "DENY"
        assert resp.headers.get("referrer-policy") == "no-referrer"
        assert "frame-ancestors 'none'" in (resp.headers.get("content-security-policy") or "")

        assert not (API_DIR / "src" / "routers" / "avatar_uploads.py").exists()
        assert not (API_DIR / "src" / "routers" / "score_submissions.py").exists()


# ==============================================================================
# PHASE 13: MED-03 & MED-02 (Batch-Pack Auth/Parsing/Cap + Production Logging)
# ==============================================================================
class TestPhase13BatchPackHardening:
    def test_phase13_batch_pack_requires_csrf_and_caps_guests(self):
        """MED-03: /api/v1/listening/batch-pack must require anti-CSRF headers, cap guests to 15 URLs, and reject non-demo audio."""
        from src.routers import listening as listening_mod

        listening_mod.batch_pack_rate_limiter.clear()
        test_client = TestClient(app)

        # Missing CSRF header -> 403
        no_csrf = test_client.post("/api/v1/listening/batch-pack", json={"urls": []})
        assert no_csrf.status_code == 403

        # Guest > 15 URLs -> 400
        too_many = test_client.post(
            "/api/v1/listening/batch-pack",
            headers={"X-Requested-With": "XMLHttpRequest"},
            json={"urls": [f"/api/v1/listening/audio/demo_{i}" for i in range(16)]},
        )
        assert too_many.status_code == 400

        listening_mod.batch_pack_rate_limiter.clear()
        # Guest requesting unauthorized audio ID (even with query params) -> 401
        with patch.object(listening_mod, "_load_demo_bank", return_value=({}, {"allowed-demo-id"})):
            unauth_audio = test_client.post(
                "/api/v1/listening/batch-pack",
                headers={"X-Requested-With": "XMLHttpRequest"},
                json={"urls": ["https://example.com/api/v1/listening/audio/secret-id?foo=bar"]},
            )
            assert unauth_audio.status_code == 401

        listening_mod.batch_pack_rate_limiter.clear()

    def test_phase13_get_clip_bytes_propagates_user_id_and_rate_limits(self):
        """MED-03: _get_clip_bytes_from_url must pass user_id explicitly into get_listening_audio, and endpoint rate limits."""
        import asyncio
        from unittest.mock import AsyncMock
        from src.routers import listening as listening_mod

        listening_mod.batch_pack_rate_limiter.clear()
        mock_get_audio = AsyncMock(side_effect=HTTPException(status_code=401, detail="blocked"))
        with patch.object(listening_mod, "get_listening_audio", mock_get_audio):
            with pytest.raises(HTTPException):
                asyncio.run(listening_mod._get_clip_bytes_from_url("/api/v1/listening/audio/q123", user_id=None))
            mock_get_audio.assert_awaited_once_with("q123", user_id=None)

        test_client = TestClient(app)
        with patch.object(listening_mod, "_load_demo_bank", return_value=({}, {"q1"})):
            with patch.object(listening_mod, "_fetch_clip_safe", new=AsyncMock(return_value=b"abc")):
                first = test_client.post(
                    "/api/v1/listening/batch-pack",
                    headers={"X-Requested-With": "XMLHttpRequest"},
                    json={"urls": ["/api/v1/listening/audio/q1"]},
                )
                assert first.status_code == 200
                second = test_client.post(
                    "/api/v1/listening/batch-pack",
                    headers={"X-Requested-With": "XMLHttpRequest"},
                    json={"urls": ["/api/v1/listening/audio/q1"]},
                )
                assert second.status_code == 429

        listening_mod.batch_pack_rate_limiter.clear()


# ==============================================================================
# PHASE 18: LOW-02 (Distributed Per-Endpoint FastAPI RateLimiter)
# ==============================================================================
class TestPhase18DistributedRateLimiter:
    def test_phase18_rate_limiter_enforce_uses_redis_nx_and_hashes_ip(self):
        """LOW-02: RateLimiter.enforce() uses Upstash SET NX EX with hashed IP and falls back cleanly."""
        import asyncio
        from unittest.mock import AsyncMock
        from src.config import security

        limiter = security.RateLimiter(seconds=5, detail="Cooldown active", scope="batch-pack")

        class FakeClient:
            host = "203.0.113.55"

        class FakeRequest:
            headers = {}
            client = FakeClient()

        class FakeResp:
            status_code = 200

            def json(self):
                return [{"result": None}]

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
            with pytest.raises(HTTPException) as exc:
                asyncio.run(limiter.enforce(FakeRequest()))
            assert exc.value.status_code == 429
            sent_json = mock_http.post.call_args.kwargs.get("json") or []
            assert "203.0.113.55" not in str(sent_json)
            assert "ep_rl:batch-pack:" in str(sent_json)


# ==============================================================================
# PHASES 20, 22, 23: Round 5 Backend Hardening
# ==============================================================================
class TestPhase20To23Round5Hardening:
    def test_phase20_guest_caches_bounded_and_query_params_allowlisted(self):
        """HIGH-01: Reject unknown level/question_type/sub_type with 400 and bound LRU cache size."""
        from src.routers import listening as listening_mod
        from src.routers import practice as practice_mod
        from src.services.data_loader import BoundedBytesCache

        test_client = TestClient(app)
        r_bad_l = test_client.get("/api/v1/listening/questions", params={"level": "N99"})
        assert r_bad_l.status_code == 400
        r_bad_qt = test_client.get("/api/v1/listening/count", params={"question_type": "invalid_type_xyz"})
        assert r_bad_qt.status_code == 400
        r_bad_st = test_client.get("/api/v1/practice/demo", params={"category": "kanji", "level": "N5", "sub_type": "bogus"})
        assert r_bad_st.status_code == 400

        cache = BoundedBytesCache(maxsize=3)
        for i in range(6):
            cache.set(("k", i), b"x")
        assert len(cache) == 3
        assert cache.get(("k", 0)) is None
        assert cache.get(("k", 5)) == b"x"
        assert isinstance(listening_mod._GUEST_QUESTIONS_BYTES_CACHE, BoundedBytesCache)
        assert isinstance(practice_mod._GUEST_DEMO_BYTES_CACHE, BoundedBytesCache)

    def test_phase22_prod_requires_proxy_secret_and_dockerfile_sets_env_production(self):
        """MED-04: Dockerfile sets ENV=production and prod FastAPI rejects unproxied non-health requests."""
        dockerfile = (API_DIR / "Dockerfile").read_text(encoding="utf-8")
        assert "ENV=production" in dockerfile or "ENV production" in dockerfile

        with (
            patch.dict(os.environ, {"VERCEL": "1", "ENV": "production"}, clear=False),
            patch.object(settings_mod.settings, "proxy_shared_secret", "prod-secret-xyz"),
        ):
            prod_app = create_app()
            prod_client = TestClient(prod_app)
            assert prod_client.get("/api/v1/health/").status_code == 200
            assert prod_client.get("/api/v1/practice/meta").status_code == 403
            ok = prod_client.get("/api/v1/practice/meta", headers={"X-Proxy-Secret": "prod-secret-xyz"})
            assert ok.status_code == 200
            assert "authorization" in (ok.headers.get("vary") or "").lower()

    def test_phase23_pydantic_validation_mock_review_and_atomic_locks(self):
        """MED-05: Non-int amount returns 422; mock review-details reads part2.questions; concurrent switches cannot race."""
        from src.routers import mock_exam as mock_mod
        from src.services.batch_store import InMemoryBatchStore, get_batch_store

        test_client = TestClient(app)
        bad_session = test_client.post(
            "/api/v1/practice/session",
            json={"category": "kanji", "level": "N5", "amount": "not_an_int"},
        )
        assert bad_session.status_code == 422

        fake_demo = {
            "N5_flexible": {
                "part2": {"questions": [{"id": "demo_l_1"}]},
            }
        }
        fake_index = {"by_id": {"demo_l_1": {"dialogue": [{"text": "ok"}], "explanation": "exp"}}}
        with (
            patch.object(mock_mod, "_load_demo_exams", return_value=fake_demo),
            patch.object(mock_mod, "_get_index", return_value=fake_index),
        ):
            rev = test_client.post("/api/v1/mock-exam/review-details", json={"question_ids": ["demo_l_1"]})
            assert rev.status_code == 200
            assert "demo_l_1" in rev.json()

        store = InMemoryBatchStore()
        async def race_switches():
            return await asyncio.gather(
                store.claim_switch_pass_slot("u1", 1800),
                store.claim_switch_pass_slot("u1", 1800),
            )
        results = asyncio.run(race_switches())
        statuses = sorted(r["status"] for r in results)
        assert statuses == ["OK", "SWITCH_COOLDOWN"]
        assert get_batch_store() is not None
