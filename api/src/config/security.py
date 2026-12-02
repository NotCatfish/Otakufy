import base64
import hashlib
import json
import time
import uuid
from typing import Optional

import httpx
from fastapi import Depends, Header, HTTPException, Request

from src.config.settings import settings


class RateLimiter:
    """OOP Token-Bucket / Window Rate Limiter Dependency."""

    def __init__(self, seconds: int, detail: str = "Rate limit exceeded. Please wait."):
        self.seconds = seconds
        self.detail = detail
        self.db: dict[str, float] = {}

    def __call__(self, request: Request):
        client_ip = request.client.host if request.client else "unknown"
        now = time.time()

        if len(self.db) > 1000:
            keys_to_delete = list(self.db.keys())[:200]
            for k in keys_to_delete:
                self.db.pop(k, None)

        if now - self.db.get(client_ip, 0) < self.seconds:
            raise HTTPException(status_code=429, detail=self.detail)
        self.db[client_ip] = now

    def clear(self):
        """Reset rate limiter store (useful for testing)."""
        self.db.clear()


submission_rate_limiter = RateLimiter(seconds=5, detail="Rate limit exceeded. Please wait.")
upload_rate_limiter = RateLimiter(seconds=10, detail="Too many requests. Please wait.")


def verify_csrf_token(
    request: Request,
    x_requested_with: str | None = Header(default=None, alias="X-Requested-With"),
    x_client_info: str | None = Header(default=None, alias="X-Client-Info"),
    authorization: str | None = Header(default=None),
) -> bool:
    """Anti-CSRF guard requiring custom header or Authorization on mutating calls."""
    if not (x_requested_with or x_client_info or authorization):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: Missing custom client headers required for Anti-CSRF protection.",
        )
    return True


def extract_unverified_jwt_token(authorization: str = Header(...)) -> str:
    """Structural Bearer JWT extractor (legacy route compatibility)."""
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Invalid authorization header format. Expected Bearer token.")
    token = authorization.split("Bearer ", 1)[-1].strip()
    if len(token.split(".")) != 3:
        raise HTTPException(status_code=401, detail="Malformed JWT token structure.")
    return token


def get_secure_deps(rate_limiter: RateLimiter) -> list:
    """Standard array of security dependencies for legacy routers."""
    return [
        Depends(verify_csrf_token),
        Depends(extract_unverified_jwt_token),
        Depends(rate_limiter),
    ]


# Short-lived verified JWT cache: sha256(token) -> (user_id, cache_expires_at)
_VERIFIED_TOKEN_CACHE: dict[str, tuple[str, float]] = {}
_MAX_TOKEN_CACHE = 5000
_HTTP_CLIENT: Optional[httpx.AsyncClient] = None


def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
        _HTTP_CLIENT = httpx.AsyncClient(timeout=5.0)
    return _HTTP_CLIENT


def _decode_b64url_json(segment: str) -> dict:
    pad = "=" * (-len(segment) % 4)
    raw = base64.urlsafe_b64decode(segment + pad)
    return json.loads(raw.decode("utf-8"))


def _precheck_jwt_structure(authorization: str) -> tuple[str, float]:
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Invalid authorization header format.")
    token = authorization[7:].strip()
    parts = token.split(".")
    if len(parts) != 3 or not all(parts):
        raise HTTPException(status_code=401, detail="Malformed JWT token.")

    try:
        header = _decode_b64url_json(parts[0])
        claims = _decode_b64url_json(parts[1])
    except Exception:
        raise HTTPException(status_code=401, detail="Corrupted JWT encoding.")

    alg = (header.get("alg") or "").upper()
    if not alg or alg == "NONE":
        raise HTTPException(status_code=401, detail="Unsigned JWT tokens are rejected.")

    now = time.time()
    exp = claims.get("exp")
    if not isinstance(exp, (int, float)) or exp <= now:
        raise HTTPException(status_code=401, detail="Expired JWT token.")

    sub = claims.get("sub")
    try:
        uuid.UUID(str(sub))
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid JWT subject.")

    return token, float(exp)


async def verify_supabase_token(authorization: str) -> str:
    """
    Cryptographically verify a Supabase Bearer JWT via Supabase Auth /auth/v1/user.
    Never trusts unsigned tokens, client headers, or request-body user_ids.
    """
    token, token_exp = _precheck_jwt_structure(authorization)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.time()

    cached = _VERIFIED_TOKEN_CACHE.get(token_hash)
    if cached and cached[1] > now:
        return cached[0]

    sb_url = (settings.next_public_supabase_url or "").rstrip("/")
    sb_key = settings.next_public_supabase_anon_key or settings.supabase_service_role_key
    if not sb_url or not sb_key:
        raise HTTPException(status_code=503, detail="Auth verification service not configured.")

    try:
        client = _get_http_client()
        resp = await client.get(
            f"{sb_url}/auth/v1/user",
            headers={
                "apikey": sb_key,
                "Authorization": f"Bearer {token}",
            },
        )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Auth verification temporarily unreachable.")

    if resp.status_code != 200:
        _VERIFIED_TOKEN_CACHE.pop(token_hash, None)
        raise HTTPException(status_code=401, detail="Invalid or revoked Supabase session token.")

    user_data = resp.json()
    user_id = user_data.get("id")
    try:
        uuid.UUID(str(user_id))
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid verified user identity.")

    if len(_VERIFIED_TOKEN_CACHE) >= _MAX_TOKEN_CACHE:
        for old_k in list(_VERIFIED_TOKEN_CACHE.keys())[:1000]:
            _VERIFIED_TOKEN_CACHE.pop(old_k, None)

    _VERIFIED_TOKEN_CACHE[token_hash] = (str(user_id), min(token_exp, now + 60.0))
    return str(user_id)


async def verify_supabase_user(
    authorization: str = Header(..., alias="Authorization"),
) -> str:
    """Strict FastAPI dependency requiring a verified authenticated Supabase user_id."""
    return await verify_supabase_token(authorization)


async def get_optional_verified_user(
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
) -> Optional[str]:
    """
    Optional auth dependency:
    - Absent Authorization -> None (Guest Demo mode).
    - Present Authorization -> MUST verify cleanly or immediately raise 401 (blocks spoofing).
    """
    if not authorization or not authorization.strip():
        return None
    return await verify_supabase_token(authorization)
