import os
from pathlib import Path
import tempfile
from typing import Optional
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
_DEV_OR_TEST = os.getenv("ENV", "").lower() in ("development", "test") or bool(os.getenv("PYTEST_CURRENT_TEST"))


class Settings(BaseSettings):
    """Centralized configuration management for API and security boundaries."""

    api_title: str = "Otakufy API"
    version: str = "0.1.0"
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    proxy_shared_secret: str = "otakufy-local-proxy-secret" if _DEV_OR_TEST else ""

    # Supabase Auth & Service Configuration (read from root .env or api/.env)
    next_public_supabase_url: Optional[str] = None
    next_public_supabase_anon_key: Optional[str] = None
    supabase_service_role_key: Optional[str] = None

    # Optional Distributed Rate Limiting & Audio CDN
    upstash_redis_rest_url: Optional[str] = None
    upstash_redis_rest_token: Optional[str] = None
    listening_audio_cdn_url: Optional[str] = None
    listening_audio_private_bucket: bool = True

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, v):
        if isinstance(v, str):
            return [i.strip() for i in v.split(",") if i.strip()]
        return v

    # File Upload Security Settings
    max_file_size: int = 2 * 1024 * 1024  # Strict 2MB Limit
    upload_dir: Path = Path(tempfile.gettempdir()) / "otakufy_uploads"
    allowed_signatures: dict[bytes, str] = {
        b"\xFF\xD8\xFF": "jpg",
        b"\x89PNG\x0D\x0A\x1A\x0A": "png",
        b"RIFF": "webp",
    }

    model_config = SettingsConfigDict(
        env_file=(str(_ROOT_ENV), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
try:
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
except OSError:
    settings.upload_dir = Path("/tmp/otakufy_uploads")
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
