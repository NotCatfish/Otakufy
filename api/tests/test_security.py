import base64
import json
import os
import sys

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

# Add api root to path for imports
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from src.config.security import RateLimiter, verify_csrf_token, _precheck_jwt_structure
from src.main import app

client = TestClient(app)


def _unsigned_token(alg: str = "none") -> str:
    hdr = base64.urlsafe_b64encode(json.dumps({"alg": alg, "typ": "JWT"}).encode()).decode().rstrip("=")
    pld = base64.urlsafe_b64encode(json.dumps({"sub": "11111111-1111-4111-8111-111111111111", "exp": 4102444800}).encode()).decode().rstrip("=")
    return f"{hdr}.{pld}.sig"


def test_retired_legacy_endpoints_return_404():
    """Retired legacy endpoints (/api/v1/submission/score, /api/v1/upload/avatar) must return 404."""
    r1 = client.post("/api/v1/submission/score", json={"username": "user1", "score": 100, "session_token": "a" * 32})
    assert r1.status_code == 404

    r2 = client.post(
        "/api/v1/upload/avatar",
        files={"file": ("avatar.jpg", b"\xFF\xD8\xFF\xE0", "image/jpeg")},
    )
    assert r2.status_code == 404


def test_verify_csrf_token_requires_custom_or_auth_header():
    """verify_csrf_token rejects requests missing X-Requested-With, X-Client-Info, and Authorization."""
    with pytest.raises(HTTPException) as exc:
        verify_csrf_token(request=None, x_requested_with=None, x_client_info=None, authorization=None)
    assert exc.value.status_code == 403
    assert verify_csrf_token(request=None, x_requested_with="XMLHttpRequest", x_client_info=None, authorization=None) is True


def test_jwt_precheck_rejects_unsigned_and_malformed_tokens():
    """_precheck_jwt_structure rejects alg=none and malformed tokens."""
    with pytest.raises(HTTPException) as exc_none:
        _precheck_jwt_structure(f"Bearer {_unsigned_token('none')}")
    assert exc_none.value.status_code == 401

    with pytest.raises(HTTPException) as exc_bad:
        _precheck_jwt_structure("Bearer not.a.valid.jwt.token")
    assert exc_bad.value.status_code == 401


def test_rate_limiter_enforces_window():
    """RateLimiter rejects rapid repeat requests from the same IP and resets cleanly."""
    limiter = RateLimiter(seconds=10, detail="Too many requests. Please wait.")

    class FakeClient:
        host = "203.0.113.10"

    class FakeRequest:
        headers = {}
        client = FakeClient()

    limiter(FakeRequest())
    with pytest.raises(HTTPException) as exc:
        limiter(FakeRequest())
    assert exc.value.status_code == 429
    limiter.clear()
    limiter(FakeRequest())
