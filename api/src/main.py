from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
import hashlib
import hmac
import time
from collections import defaultdict, deque
from src.config.settings import settings
from src.routers import health, score_submissions, avatar_uploads, listening, mock_exam, practice

# In-memory rate limiting keyed by salted IP hash (200 requests / minute)
rate_limit_records: dict[str, deque] = defaultdict(deque)
RATE_LIMIT = 200
_last_prune_ts = 0.0

class RouterRegistry:
    """OOP Registry responsible for consolidating and attaching API routers."""

    routers = (health.router, avatar_uploads.router, score_submissions.router, listening.router, mock_exam.router, practice.router)

    @classmethod
    def register_all(cls, app: FastAPI, prefix: str = "/api/v1") -> None:
        v1_router = APIRouter(prefix=prefix)
        for router in cls.routers:
            v1_router.include_router(router)
        app.include_router(v1_router)


def create_app() -> FastAPI:
    """Application factory initializing FastAPI, middleware, and routers."""
    app = FastAPI(
        title=settings.api_title,
        version=settings.version,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
    )

    @app.middleware("http")
    async def rate_limit_middleware(request: Request, call_next):
        proxy_secret = request.headers.get("x-proxy-secret") or ""
        trusted_proxy = bool(proxy_secret) and hmac.compare_digest(proxy_secret, settings.proxy_shared_secret)
        if trusted_proxy:
            forwarded = request.headers.get("x-forwarded-for") or request.headers.get("x-real-ip") or ""
            raw_ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")
        else:
            raw_ip = request.client.host if request.client else "unknown"

        global _last_prune_ts
        ip_key = hashlib.sha256(f"{raw_ip}:{settings.proxy_shared_secret}".encode("utf-8")).hexdigest()[:16]
        now = time.time()

        bucket = rate_limit_records[ip_key]
        while bucket and now - bucket[0] >= 60:
            bucket.popleft()

        if now - _last_prune_ts >= 60:
            _last_prune_ts = now
            stale_keys = [k for k, dq in rate_limit_records.items() if not dq or now - dq[-1] >= 60]
            for k in stale_keys:
                del rate_limit_records[k]

        if len(bucket) >= RATE_LIMIT:
            return JSONResponse(status_code=429, content={"detail": "Too Many Requests"})

        bucket.append(now)
        return await call_next(request)

    app.add_middleware(GZipMiddleware, minimum_size=500)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    RouterRegistry.register_all(app)
    return app


app = create_app()
