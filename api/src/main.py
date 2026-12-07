import asyncio
from collections import OrderedDict, deque
from contextlib import asynccontextmanager
import logging
import os
import time

from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from src.config.security import (
    close_security_http_client,
    extract_trusted_client_ip,
    get_upstash_config,
    hash_ip_key,
    is_trusted_proxy_request,
    upstash_pipeline,
)
from src.config.settings import settings
from src.routers import health, listening, mock_exam, practice
from src.services.batch_store import close_batch_store
from src.services.data_loader import LOCAL_DATA_DIR, close_data_client

# Bounded LRU in-memory rate limiting keyed by salted IP hash (200 requests / minute)
rate_limit_records: OrderedDict[str, deque] = OrderedDict()
RATE_LIMIT = 200
MAX_IP_BUCKETS = 50_000
_last_prune_ts = 0.0


def apply_security_headers(response: Response) -> Response:
    """Attach strict API security headers to every FastAPI response."""
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    return response


async def _is_rate_limited(ip_key: str) -> bool:
    redis_url, redis_token = get_upstash_config()
    if redis_url and redis_token:
        window = int(time.time() // 60)
        redis_key = f"rl:{ip_key}:{window}"
        try:
            res = await upstash_pipeline([["INCR", redis_key], ["EXPIRE", redis_key, 70]], timeout=1.5)
            if res is not None:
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


_logger = logging.getLogger("otakufy.security")


def create_app() -> FastAPI:
    """Application factory initializing FastAPI, middleware, and routers."""
    is_prod = bool(os.getenv("VERCEL") or os.getenv("ENV", "").lower() == "production")
    if is_prod and (
        not settings.proxy_shared_secret
        or settings.proxy_shared_secret == "otakufy-local-proxy-secret"
    ):
        raise RuntimeError("PROXY_SHARED_SECRET must be set to a non-default secret in production.")
    if is_prod and not all(get_upstash_config()):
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
        trusted_proxy = is_trusted_proxy_request(request)
        if is_prod and request.url.path not in ("/api/v1/health", "/api/v1/health/") and not trusted_proxy:
            return apply_security_headers(
                JSONResponse(status_code=403, content={"detail": "Direct backend access forbidden"})
            )

        ip_key = hash_ip_key(extract_trusted_client_ip(request))
        if await _is_rate_limited(ip_key):
            response = JSONResponse(status_code=429, content={"detail": "Too Many Requests"})
        else:
            response = await call_next(request)

        return apply_security_headers(response)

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
