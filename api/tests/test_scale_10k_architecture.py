import base64
import json
import os
import sys
import time
import uuid

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils as asym_utils
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from src.config import security
from src.config.settings import settings
from src.main import app, rate_limit_records

client = TestClient(app)


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _sign_es256_jwt(priv_key, kid: str, claims: dict) -> str:
    header = {"alg": "ES256", "typ": "JWT", "kid": kid}
    signing_input = f"{_b64u(json.dumps(header).encode())}.{_b64u(json.dumps(claims).encode())}".encode("ascii")
    der_sig = priv_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r, s = asym_utils.decode_dss_signature(der_sig)
    raw_sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return signing_input.decode("ascii") + "." + _b64u(raw_sig)


def test_local_es256_jwt_verification():
    priv = ec.generate_private_key(ec.SECP256R1())
    pub_nums = priv.public_key().public_numbers()
    jwk = {
        "kty": "EC",
        "crv": "P-256",
        "alg": "ES256",
        "kid": "test-kid-1",
        "x": _b64u(pub_nums.x.to_bytes(32, "big")),
        "y": _b64u(pub_nums.y.to_bytes(32, "big")),
    }
    uid = str(uuid.uuid4())
    sb_url = "https://example.supabase.co"
    claims = {
        "sub": uid,
        "aud": "authenticated",
        "iss": f"{sb_url}/auth/v1",
        "exp": int(time.time()) + 3600,
    }
    tok = _sign_es256_jwt(priv, "test-kid-1", claims)
    assert security._verify_jws_locally(tok, jwk, sb_url) == uid

    # Tampered payload should fail signature check immediately
    p0, p1, p2 = tok.split(".")
    bad_claims = {**claims, "sub": str(uuid.uuid4())}
    tampered = f"{p0}.{_b64u(json.dumps(bad_claims).encode())}.{p2}"
    try:
        security._verify_jws_locally(tampered, jwk, sb_url)
        assert False, "Tampered JWT should raise HTTPException"
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 401


def test_guest_cache_headers_and_demo_get_endpoint():
    rate_limit_records.clear()
    r_meta = client.get("/api/v1/practice/meta")
    assert r_meta.status_code == 200
    assert "s-maxage=300" in r_meta.headers.get("cache-control", "")
    assert "authorization" in r_meta.headers.get("vary", "").lower()

    r_demo = client.get("/api/v1/practice/demo?category=kanji&level=N1")
    assert r_demo.status_code == 200
    body = r_demo.json()
    assert body["mode"] == "guest_demo"
    assert len(body["cards"]) == 30
    assert "s-maxage=300" in r_demo.headers.get("cache-control", "")

    r_blocked = client.get("/api/v1/practice/demo?category=kanji&level=N1&amount=50")
    assert r_blocked.status_code == 403

    r_listen = client.get("/api/v1/listening/questions?level=N5")
    assert r_listen.status_code == 200
    assert len(r_listen.json()) == 30
    assert "s-maxage=300" in r_listen.headers.get("cache-control", "")

    r_exam = client.get("/api/v1/mock-exam/generate?level=N5")
    assert r_exam.status_code == 200
    assert "s-maxage=300" in r_exam.headers.get("cache-control", "")


def test_post_session_remains_private_and_enforces_guest_limit():
    rate_limit_records.clear()
    r = client.post("/api/v1/practice/session", json={"category": "kanji", "level": "N5"})
    assert r.status_code == 200
    assert "no-store" in r.headers.get("cache-control", "")
    assert len(r.json()["cards"]) == 30


def test_listening_cdn_redirect_when_configured(monkeypatch, tmp_path):
    rate_limit_records.clear()
    from src.routers import listening

    monkeypatch.setattr(settings, "listening_audio_cdn_url", "https://cdn.example.com/audio")
    monkeypatch.setattr(listening, "CACHE_DIR", tmp_path)
    _, allowed = listening._load_demo_bank()
    sample_id = next(iter(allowed))

    r = client.get(f"/api/v1/listening/audio/{sample_id}", follow_redirects=False)
    assert r.status_code == 307
    assert r.headers.get("location") == f"https://cdn.example.com/audio/{sample_id}.mp3"
    assert "immutable" in r.headers.get("cache-control", "")
