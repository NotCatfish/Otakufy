import asyncio
from collections import OrderedDict
from contextvars import ContextVar
import base64
import hashlib
import hmac
import os
import time
import uuid
from typing import Optional

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa, utils as asym_utils
import httpx
from fastapi import Header, HTTPException, Request

from src.config.settings import settings
from src.services.data_loader import loads_json_bytes


def get_upstash_config() -> tuple[str, str]:
    """Return normalized (url, token) for Upstash Redis REST or ('', '') when unconfigured."""
    url = (settings.upstash_redis_rest_url or os.getenv("UPSTASH_REDIS_REST_URL") or "").strip().rstrip("/")
    token = (settings.upstash_redis_rest_token or os.getenv("UPSTASH_REDIS_REST_TOKEN") or "").strip()
    return url, token


def is_trusted_proxy_request(request: Request) -> bool:
    """Return True when X-Proxy-Secret matches the configured shared secret."""
    proxy_secret = request.headers.get("x-proxy-secret") or ""
    return bool(proxy_secret) and bool(settings.proxy_shared_secret) and hmac.compare_digest(
        proxy_secret, settings.proxy_shared_secret
    )


def extract_trusted_client_ip(request: Request) -> str:
    """Extract client IP, trusting forwarded headers only from the authenticated Next.js proxy."""
    if is_trusted_proxy_request(request):
        fwd = request.headers.get("x-forwarded-for") or request.headers.get("x-real-ip") or ""
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def hash_ip_key(raw_ip: str) -> str:
    """Compute a short salted SHA-256 bucket key for rate limiting."""
    return hashlib.sha256(f"{raw_ip}:{settings.proxy_shared_secret}".encode("utf-8")).hexdigest()[:16]


async def upstash_pipeline(commands: list[list], timeout: float = 2.0) -> Optional[list]:
    """Execute an Upstash Redis REST pipeline using the shared HTTP client pool."""
    redis_url, redis_token = get_upstash_config()
    if not redis_url or not redis_token:
        return None
    client = _get_http_client()
    resp = await client.post(
        f"{redis_url}/pipeline",
        headers={"Authorization": f"Bearer {redis_token}"},
        json=commands,
        timeout=timeout,
    )
    if resp.status_code != 200:
        return None
    data = resp.json()
    return data if isinstance(data, list) else None


class RateLimiter:
    """OOP Token-Bucket / Window Rate Limiter Dependency with Upstash Redis support."""

    def __init__(
        self,
        seconds: int,
        detail: str = "Rate limit exceeded. Please wait.",
        scope: str = "ep",
        max_requests: int = 1,
    ):
        self.seconds = seconds
        self.detail = detail
        self.scope = scope
        self.max_requests = max(1, int(max_requests))
        self.db: dict[str, object] = {}

    def _extract_client_ip(self, request: Request) -> str:
        return extract_trusted_client_ip(request)

    def __call__(self, request: Request):
        client_ip = self._extract_client_ip(request)
        now = time.time()

        if len(self.db) > 1000:
            keys_to_delete = list(self.db.keys())[:200]
            for k in keys_to_delete:
                self.db.pop(k, None)

        if self.max_requests == 1:
            prev = self.db.get(client_ip, 0)
            prev_ts = prev if isinstance(prev, (int, float)) else 0
            if now - prev_ts < self.seconds:
                raise HTTPException(status_code=429, detail=self.detail)
            self.db[client_ip] = now
            return

        bucket = int(now // self.seconds)
        entry = self.db.get(client_ip)
        if not isinstance(entry, tuple) or entry[0] != bucket:
            self.db[client_ip] = (bucket, 1)
            return
        count = entry[1] + 1
        if count > self.max_requests:
            raise HTTPException(status_code=429, detail=self.detail)
        self.db[client_ip] = (bucket, count)

    async def enforce(self, request: Request):
        """Distributed Upstash Redis cooldown/window limiter with in-memory fallback."""
        redis_url, redis_token = get_upstash_config()
        if redis_url and redis_token:
            ip_hash = hash_ip_key(self._extract_client_ip(request))
            try:
                if self.max_requests == 1:
                    redis_key = f"ep_rl:{self.scope}:{ip_hash}"
                    data = await upstash_pipeline([["SET", redis_key, "1", "EX", self.seconds, "NX"]])
                    if data is not None:
                        res = (data[0] or {}).get("result") if data else "OK"
                        if res is None:
                            raise HTTPException(status_code=429, detail=self.detail)
                        return
                else:
                    bucket = int(time.time() // self.seconds)
                    redis_key = f"ep_rl:{self.scope}:{bucket}:{ip_hash}"
                    lua = "local c=redis.call('INCR',KEYS[1]);if c==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end;return c"
                    data = await upstash_pipeline([["EVAL", lua, 1, redis_key, self.seconds + 10]])
                    if data is not None:
                        count = int((data[0] or {}).get("result") or 0) if data else 0
                        if count > self.max_requests:
                            raise HTTPException(status_code=429, detail=self.detail)
                        return
            except HTTPException:
                raise
            except Exception:
                pass
        self(request)

    def clear(self):
        """Reset rate limiter store (useful for testing)."""
        self.db.clear()


submission_rate_limiter = RateLimiter(seconds=5, detail="Rate limit exceeded. Please wait.", scope="submit")
upload_rate_limiter = RateLimiter(seconds=10, detail="Too many requests. Please wait.", scope="upload")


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


# Short-lived verified JWT cache: sha256(token) -> (user_id, cache_expires_at)
_VERIFIED_TOKEN_CACHE: dict[str, tuple[str, float, bool]] = {}
_MAX_TOKEN_CACHE = 5000
_REVOCATION_CACHE: OrderedDict[str, tuple[Optional[float], float]] = OrderedDict()
_REVOCATION_CACHE_TTL = 45.0
_MAX_REVOCATION_CACHE = 5000
_CURRENT_USER_IS_ADMIN: ContextVar[Optional[bool]] = ContextVar("current_user_is_admin", default=None)
_HTTP_CLIENT: Optional[httpx.AsyncClient] = None
_JWKS_CACHE: dict[str, dict] = {}
_JWKS_EXPIRES_AT = 0.0
_JWKS_LOCK: Optional[asyncio.Lock] = None


def _get_jwks_lock() -> asyncio.Lock:
    global _JWKS_LOCK
    if _JWKS_LOCK is None:
        _JWKS_LOCK = asyncio.Lock()
    return _JWKS_LOCK


def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
        _HTTP_CLIENT = httpx.AsyncClient(
            timeout=5.0,
            limits=httpx.Limits(max_connections=100, max_keepalive_connections=50),
        )
    return _HTTP_CLIENT


async def close_security_http_client() -> None:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is not None and not _HTTP_CLIENT.is_closed:
        await _HTTP_CLIENT.aclose()
        _HTTP_CLIENT = None


def _b64url_decode(segment: str) -> bytes:
    pad = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + pad)


def _decode_b64url_json(segment: str) -> dict:
    return loads_json_bytes(_b64url_decode(segment))


async def _get_jwks(sb_url: str, force_refresh: bool = False) -> dict[str, dict]:
    global _JWKS_CACHE, _JWKS_EXPIRES_AT
    now = time.time()
    if not force_refresh and _JWKS_CACHE and now < _JWKS_EXPIRES_AT:
        return _JWKS_CACHE

    async with _get_jwks_lock():
        now = time.time()
        if not force_refresh and _JWKS_CACHE and now < _JWKS_EXPIRES_AT:
            return _JWKS_CACHE
        try:
            client = _get_http_client()
            resp = await client.get(f"{sb_url}/auth/v1/.well-known/jwks.json")
            if resp.status_code == 200:
                keys = resp.json().get("keys") or []
                _JWKS_CACHE = {str(k["kid"]): k for k in keys if k.get("kid")}
                _JWKS_EXPIRES_AT = time.time() + 6 * 3600
        except Exception:
            pass
    return _JWKS_CACHE


def _build_public_key_from_jwk(jwk: dict):
    kty = (jwk.get("kty") or "").upper()
    if kty == "EC" and jwk.get("crv") == "P-256":
        x = int.from_bytes(_b64url_decode(jwk["x"]), "big")
        y = int.from_bytes(_b64url_decode(jwk["y"]), "big")
        return ec.EllipticCurvePublicNumbers(x, y, ec.SECP256R1()).public_key()
    if kty == "RSA":
        n = int.from_bytes(_b64url_decode(jwk["n"]), "big")
        e = int.from_bytes(_b64url_decode(jwk["e"]), "big")
        return rsa.RSAPublicNumbers(e, n).public_key()
    return None


def _verify_jws_locally(token: str, jwk: dict, sb_url: str) -> Optional[str]:
    """Verify ES256 or RS256 JWS signature + claims locally using cached JWK.
    Returns user_id on valid match, raises 401 on invalid signature/claims, or None if unsupported key type.
    """
    hdr_b64, pay_b64, sig_b64 = token.split(".")
    header = _decode_b64url_json(hdr_b64)
    claims = _decode_b64url_json(pay_b64)
    alg = (header.get("alg") or "").upper()
    pub_key = _build_public_key_from_jwk(jwk)
    if pub_key is None:
        return None

    signing_input = f"{hdr_b64}.{pay_b64}".encode("ascii")
    raw_sig = _b64url_decode(sig_b64)

    try:
        if alg == "ES256" and isinstance(pub_key, ec.EllipticCurvePublicKey):
            if len(raw_sig) != 64:
                raise InvalidSignature()
            r = int.from_bytes(raw_sig[:32], "big")
            s = int.from_bytes(raw_sig[32:], "big")
            der_sig = asym_utils.encode_dss_signature(r, s)
            pub_key.verify(der_sig, signing_input, ec.ECDSA(hashes.SHA256()))
        elif alg == "RS256" and isinstance(pub_key, rsa.RSAPublicKey):
            pub_key.verify(raw_sig, signing_input, padding.PKCS1v15(), hashes.SHA256())
        else:
            return None
    except InvalidSignature:
        raise HTTPException(status_code=401, detail="Invalid Supabase JWT signature.")

    now = time.time()
    nbf = claims.get("nbf")
    if isinstance(nbf, (int, float)) and nbf > now + 30:
        raise HTTPException(status_code=401, detail="JWT token not yet valid.")

    iss = claims.get("iss")
    expected_iss = f"{sb_url}/auth/v1"
    if not iss or str(iss).rstrip("/") != expected_iss:
        raise HTTPException(status_code=401, detail="Invalid JWT issuer.")

    aud = claims.get("aud")
    if isinstance(aud, str):
        if aud != "authenticated":
            raise HTTPException(status_code=401, detail="Invalid JWT audience.")
    elif isinstance(aud, list):
        if "authenticated" not in aud:
            raise HTTPException(status_code=401, detail="Invalid JWT audience.")
    else:
        raise HTTPException(status_code=401, detail="Invalid JWT audience.")

    return str(claims.get("sub"))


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


def _extract_jwt_iat_and_admin(token: str) -> tuple[Optional[float], bool]:
    try:
        claims = _decode_b64url_json(token.split(".", 2)[1])
        iat = claims.get("iat")
        app_meta = claims.get("app_metadata") or {}
        is_admin = str(app_meta.get("role") or "").lower() == "admin"
        return (float(iat) if isinstance(iat, (int, float)) else None), is_admin
    except Exception:
        return None, False


def _eval_revoked(revoked_before: Optional[float], token_iat: Optional[float]) -> str:
    if revoked_before is None:
        return "active"
    return "revoked" if (token_iat is None or token_iat < revoked_before) else "active"


async def _is_token_revoked(user_id: str, token_iat: Optional[float]) -> str:
    """Check Upstash revocation timestamp recorded on password change/removal or account deletion.

    Uses a 45s bounded local TTL cache to cut Upstash Redis reads by ~85-95% during active sessions.
    Returns 'revoked', 'active', or 'error' (so transport errors fall through to live /auth/v1/user).
    """
    redis_url, redis_token = get_upstash_config()
    if not redis_url or not redis_token:
        return "active"

    now_mono = time.monotonic()
    cached = _REVOCATION_CACHE.get(user_id)
    if cached is not None and cached[1] > now_mono:
        _REVOCATION_CACHE.move_to_end(user_id)
        return _eval_revoked(cached[0], token_iat)

    try:
        client = _get_http_client()
        resp = await client.get(
            f"{redis_url}/get/revoked_before:{user_id}",
            headers={"Authorization": f"Bearer {redis_token}"},
            timeout=1.5,
        )
        if resp.status_code != 200:
            return "error"
        raw = resp.json().get("result")
        revoked_before = float(raw) if raw is not None else None
        _REVOCATION_CACHE[user_id] = (revoked_before, now_mono + _REVOCATION_CACHE_TTL)
        _REVOCATION_CACHE.move_to_end(user_id)
        while len(_REVOCATION_CACHE) > _MAX_REVOCATION_CACHE:
            _REVOCATION_CACHE.popitem(last=False)
        return _eval_revoked(revoked_before, token_iat)
    except Exception:
        return "error"


def get_current_user_is_admin() -> Optional[bool]:
    """Return JWT-verified admin flag for the active request, if available."""
    return _CURRENT_USER_IS_ADMIN.get()


async def verify_supabase_token(authorization: str) -> str:
    """
    Cryptographically verify a Supabase Bearer JWT locally via cached JWKS (ES256/RS256)
    with fallback to /auth/v1/user if needed.
    """
    token, token_exp = _precheck_jwt_structure(authorization)
    token_iat, jwt_is_admin = _extract_jwt_iat_and_admin(token)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.time()

    cached = _VERIFIED_TOKEN_CACHE.get(token_hash)
    if cached and cached[1] > now:
        rev_state = await _is_token_revoked(cached[0], token_iat)
        if rev_state == "revoked":
            _VERIFIED_TOKEN_CACHE.pop(token_hash, None)
            raise HTTPException(status_code=401, detail="Session token has been revoked.")
        if rev_state == "active":
            _CURRENT_USER_IS_ADMIN.set(cached[2])
            return cached[0]

    sb_url = (settings.next_public_supabase_url or "").rstrip("/")
    sb_key = settings.next_public_supabase_anon_key or settings.supabase_service_role_key
    if not sb_url:
        raise HTTPException(status_code=503, detail="Auth verification service not configured.")

    header = _decode_b64url_json(token.split(".", 1)[0])
    kid = header.get("kid")
    alg = (header.get("alg") or "").upper()
    if kid and alg in ("ES256", "RS256"):
        jwks = await _get_jwks(sb_url)
        jwk = jwks.get(str(kid))
        if jwk is None:
            jwks = await _get_jwks(sb_url, force_refresh=True)
            jwk = jwks.get(str(kid))
        if jwk is not None:
            local_uid = _verify_jws_locally(token, jwk, sb_url)
            if local_uid:
                rev_state = await _is_token_revoked(local_uid, token_iat)
                if rev_state == "revoked":
                    raise HTTPException(status_code=401, detail="Session token has been revoked.")
                if rev_state == "active":
                    if len(_VERIFIED_TOKEN_CACHE) >= _MAX_TOKEN_CACHE:
                        for old_k in list(_VERIFIED_TOKEN_CACHE.keys())[:1000]:
                            _VERIFIED_TOKEN_CACHE.pop(old_k, None)
                    _VERIFIED_TOKEN_CACHE[token_hash] = (local_uid, min(token_exp, now + 60.0), jwt_is_admin)
                    _CURRENT_USER_IS_ADMIN.set(jwt_is_admin)
                    return local_uid

    if not sb_key:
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

    if await _is_token_revoked(str(user_id), token_iat) == "revoked":
        _VERIFIED_TOKEN_CACHE.pop(token_hash, None)
        raise HTTPException(status_code=401, detail="Session token has been revoked.")

    live_is_admin = str(((user_data.get("app_metadata") or {}).get("role") or "")).lower() == "admin"
    if len(_VERIFIED_TOKEN_CACHE) >= _MAX_TOKEN_CACHE:
        for old_k in list(_VERIFIED_TOKEN_CACHE.keys())[:1000]:
            _VERIFIED_TOKEN_CACHE.pop(old_k, None)

    _VERIFIED_TOKEN_CACHE[token_hash] = (str(user_id), min(token_exp, now + 60.0), live_is_admin)
    _CURRENT_USER_IS_ADMIN.set(live_is_admin)
    return str(user_id)


async def verify_supabase_user(
    authorization: str = Header(..., alias="Authorization"),
) -> str:
    """Strict FastAPI dependency requiring a verified authenticated Supabase user_id."""
    return await verify_supabase_token(authorization)


_SESSION_INIT_MAX = 5
_SESSION_INIT_WINDOW_SEC = 1800
_LOCAL_SESSION_INITS: dict[tuple[str, str], list[float]] = {}


async def enforce_session_init_quota(
    user_id: str,
    *,
    prefix: str = "practice_init",
    max_inits: int = _SESSION_INIT_MAX,
    detail: str = "Too many new practice decks initialized. Please study an active deck or wait 30 minutes.",
) -> None:
    """Rate-limit new batch initializations per (prefix, user_id) over a 30-min window."""
    redis_url, redis_token = get_upstash_config()
    if redis_url and redis_token:
        try:
            key_hash = hashlib.sha256(str(user_id).encode("utf-8")).hexdigest()[:24]
            bucket = int(time.time() // _SESSION_INIT_WINDOW_SEC)
            rkey = f"{prefix}:{key_hash}:{bucket}"
            lua = "local c=redis.call('INCR',KEYS[1]);if c==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end;return c"
            data = await upstash_pipeline([["EVAL", lua, 1, rkey, _SESSION_INIT_WINDOW_SEC + 60]])
            if data is not None:
                count = int((data[0] or {}).get("result") or 0)
                if count > max_inits:
                    raise HTTPException(status_code=429, detail=detail)
                return
        except HTTPException:
            raise
        except Exception:
            pass

    now = time.time()
    cutoff = now - _SESSION_INIT_WINDOW_SEC
    if len(_LOCAL_SESSION_INITS) > 20000:
        _LOCAL_SESSION_INITS.clear()
    local_key = (prefix, str(user_id))
    hits = [ts for ts in _LOCAL_SESSION_INITS.get(local_key, []) if ts > cutoff]
    if len(hits) >= max_inits:
        raise HTTPException(status_code=429, detail=detail)
    hits.append(now)
    _LOCAL_SESSION_INITS[local_key] = hits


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
