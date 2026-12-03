import asyncio
from collections import OrderedDict, deque
from contextlib import asynccontextmanager
import hashlib
import hmac
import logging
import os
import time
from typing import Optional

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
import httpx

from src.config.security import close_security_http_client
from src.config.settings import settings
from src.routers import health, listening, mock_exam, practice
from src.services.batch_store import close_batch_store
from src.services.data_loader import LOCAL_DATA_DIR, close_data_client

# Bounded LRU in-memory rate limiting keyed by salted IP hash (200 requests / minute)
rate_limit_records: OrderedDict[str, deque] = OrderedDict()
RATE_LIMIT = 200
MAX_IP_BUCKETS = 50_000
_last_prune_ts = 0.0
_REDIS_CLIENT: Optional[httpx.AsyncClient] = None


def _get_redis_client() -> Optional[httpx.AsyncClient]:
    global _REDIS_CLIENT
    url = (settings.upstash_redis_rest_url or os.getenv("UPSTASH_REDIS_REST_URL") or "").strip()
    token = (settings.upstash_redis_rest_token or os.getenv("UPSTASH_REDIS_REST_TOKEN") or "").strip()
    if not url or not token:
        return None
    if _REDIS_CLIENT is None or _REDIS_CLIENT.is_closed:
        _REDIS_CLIENT = httpx.AsyncClient(
            base_url=url.rstrip("/"),
            headers={"Authorization": f"Bearer {token}"},
            timeout=1.5,
            limits=httpx.Limits(max_connections=100, max_keepalive_connections=25),
        )
    return _REDIS_CLIENT


async def _is_rate_limited(ip_key: str) -> bool:
    redis_client = _get_redis_client()
    if redis_client is not None:
        window = int(time.time() // 60)
        redis_key = f"rl:{ip_key}:{window}"
        try:
            resp = await redis_client.post("/pipeline", json=[["INCR", redis_key], ["EXPIRE", redis_key, 70]])
            if resp.status_code == 200:
                res = resp.json()
                count = int((res[0] or {}).get("result") or 0)
                return count > RATE_LIMIT
        except Exception:
            pass

    global _last_prune_ts
    now = time.time()
    bucket = rate_limit_records.get(ip_key)
    if bucket is None:
        bucket = deque()
        rate_limit_records[ip_key] = bucket
    else:
        rate_limit_records.move_to_end(ip_key)

    while bucket and now - bucket[0] >= 60:
        bucket.popleft()

    if len(rate_limit_records) > MAX_IP_BUCKETS or now - _last_prune_ts >= 60:
        _last_prune_ts = now
        stale_keys = [k for k, dq in rate_limit_records.items() if not dq or now - dq[-1] >= 60]
        for k in stale_keys:
            rate_limit_records.pop(k, None)
        while len(rate_limit_records) > MAX_IP_BUCKETS:
            rate_limit_records.popitem(last=False)

    if len(bucket) >= RATE_LIMIT:
        return True

    bucket.append(now)
    return False


class RouterRegistry:
    """OOP Registry responsible for consolidating and attaching API routers."""

    routers = (health.router, listening.router, mock_exam.router, practice.router)

    @classmethod
    def register_all(cls, app: FastAPI, prefix: str = "/api/v1") -> None:
        v1_router = APIRouter(prefix=prefix)
        for router in cls.routers:
            v1_router.include_router(router)
        app.include_router(v1_router)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if LOCAL_DATA_DIR.exists():
        await asyncio.to_thread(practice.preload_practice_caches)
    yield
    await close_batch_store()
    await close_security_http_client()
    close_data_client()
    global _REDIS_CLIENT
    if _REDIS_CLIENT is not None and not _REDIS_CLIENT.is_closed:
        await _REDIS_CLIENT.aclose()
        _REDIS_CLIENT = None


_logger = logging.getLogger("otakufy.security")


def create_app() -> FastAPI:
    """Application factory initializing FastAPI, middleware, and routers."""
    is_prod = bool(os.getenv("VERCEL") or os.getenv("ENV", "").lower() == "production")
    if is_prod and (
        not settings.proxy_shared_secret
        or settings.proxy_shared_secret == "otakufy-local-proxy-secret"
    ):
        raise RuntimeError("PROXY_SHARED_SECRET must be set to a non-default secret in production.")
    if is_prod and _get_redis_client() is None:
        _logger.warning("UPSTASH_REDIS_REST_URL/TOKEN not configured; rate limiting is per-instance only.")

    app = FastAPI(
        title=settings.api_title,
        version=settings.version,
        docs_url=None if is_prod else "/api/docs",
        openapi_url=None if is_prod else "/api/openapi.json",
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def rate_limit_middleware(request: Request, call_next):
        proxy_secret = request.headers.get("x-proxy-secret") or ""
        trusted_proxy = bool(proxy_secret) and bool(settings.proxy_shared_secret) and hmac.compare_digest(
            proxy_secret, settings.proxy_shared_secret
        )
        if is_prod and request.url.path not in ("/api/v1/health", "/api/v1/health/") and not trusted_proxy:
            response = JSONResponse(status_code=403, content={"detail": "Direct backend access forbidden"})
            response.headers.setdefault("X-Content-Type-Options", "nosniff")
            response.headers.setdefault("X-Frame-Options", "DENY")
            response.headers.setdefault("Referrer-Policy", "no-referrer")
            response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
            return response

        if trusted_proxy:
            forwarded = request.headers.get("x-forwarded-for") or request.headers.get("x-real-ip") or ""
            raw_ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")
        else:
            raw_ip = request.client.host if request.client else "unknown"

        ip_key = hashlib.sha256(f"{raw_ip}:{settings.proxy_shared_secret}".encode("utf-8")).hexdigest()[:16]
        if await _is_rate_limited(ip_key):
            response = JSONResponse(status_code=429, content={"detail": "Too Many Requests"})
        else:
            response = await call_next(request)

        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        return response

    app.add_middleware(GZipMiddleware, minimum_size=500)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
    )
    RouterRegistry.register_all(app)
    return app


app = create_app()
