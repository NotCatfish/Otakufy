from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any

import httpx

from src.config.settings import settings

API_ROOT = Path(__file__).resolve().parents[2]
LOCAL_DATA_DIR = API_ROOT / "data"
TMP_DATA_DIR = Path(tempfile.gettempdir()) / "otakufy_data"
BUCKET_NAME = "otakufy-data"


def resolve_data_file(rel_path: str) -> Path | None:
    """Resolve a data file locally or fetch it once from private Supabase Storage."""
    norm = rel_path.lstrip("/")
    local_path = LOCAL_DATA_DIR / norm
    if local_path.exists():
        return local_path

    tmp_path = TMP_DATA_DIR / norm
    if tmp_path.exists():
        return tmp_path

    supa_url = (settings.next_public_supabase_url or os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
    service_key = settings.supabase_service_role_key or os.getenv("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not supa_url or not service_key:
        return None

    url = f"{supa_url}/storage/v1/object/{BUCKET_NAME}/{norm}"
    headers = {"Authorization": f"Bearer {service_key}", "apikey": service_key}
    try:
        with httpx.Client(timeout=30.0) as client:
            resp = client.get(url, headers=headers)
        if resp.status_code == 200:
            tmp_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path.write_bytes(resp.content)
            return tmp_path
    except Exception:
        return None
    return None


def read_data_json(rel_path: str, default: Any = None) -> Any:
    """Load and parse a JSON file from local data or private Supabase Storage."""
    path = resolve_data_file(rel_path)
    if path is None or not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))
