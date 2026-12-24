from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import json
import os
import tempfile
import threading
from pathlib import Path
from typing import Any, Hashable

import httpx

try:
    import orjson
except ImportError:
    orjson = None

from src.config.settings import settings

API_ROOT = Path(__file__).resolve().parents[2]
LOCAL_DATA_DIR = API_ROOT / "data"
TMP_DATA_DIR = Path(tempfile.gettempdir()) / "otakufy_data"
BUCKET_NAME = "otakufy-data"

ALL_DATA_FILES = [
    "meta_counts.json",
    "demo_bank.json",
    "listening_questions.json",
    *[
        f"decks/{cat}_{lvl}.json"
        for cat in ("kanji", "vocabulary", "grammar", "comprehension", "listening")
        for lvl in ("N5", "N4", "N3", "N2", "N1")
    ],
    "decks/kana_Hiragana.json",
    "decks/kana_Katakana.json",
]

_HTTP_CLIENT: httpx.Client | None = None
_CLIENT_LOCK = threading.Lock()
_FILE_LOCKS: dict[str, threading.Lock] = {}
_FILE_LOCKS_GUARD = threading.Lock()


def _get_file_lock(norm: str) -> threading.Lock:
    with _FILE_LOCKS_GUARD:
        lock = _FILE_LOCKS.get(norm)
        if lock is None:
            lock = threading.Lock()
            _FILE_LOCKS[norm] = lock
        return lock


def _get_client() -> httpx.Client:
    global _HTTP_CLIENT
    with _CLIENT_LOCK:
        if _HTTP_CLIENT is None:
            _HTTP_CLIENT = httpx.Client(
                timeout=30.0,
                limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
            )
        return _HTTP_CLIENT


def close_data_client() -> None:
    global _HTTP_CLIENT
    with _CLIENT_LOCK:
        if _HTTP_CLIENT is not None:
            _HTTP_CLIENT.close()
            _HTTP_CLIENT = None


def resolve_data_file(rel_path: str) -> Path | None:
    """Resolve a data file locally or fetch once from private Supabase Storage using single-flight locking."""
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

    with _get_file_lock(norm):
        if tmp_path.exists():
            return tmp_path
        url = f"{supa_url}/storage/v1/object/{BUCKET_NAME}/{norm}"
        headers = {"Authorization": f"Bearer {service_key}", "apikey": service_key}
        try:
            resp = _get_client().get(url, headers=headers)
            if resp.status_code == 200:
                tmp_path.parent.mkdir(parents=True, exist_ok=True)
                tmp_tmp = tmp_path.with_suffix(".tmp")
                tmp_tmp.write_bytes(resp.content)
                tmp_tmp.replace(tmp_path)
                return tmp_path
        except Exception:
            return None
    return None


def warm_data_files(rel_paths: list[str] | None = None) -> None:
    """Fetch multiple missing data files in parallel with single-flight protection."""
    paths = rel_paths or ALL_DATA_FILES
    missing = [
        p.lstrip("/")
        for p in paths
        if not (LOCAL_DATA_DIR / p.lstrip("/")).exists() and not (TMP_DATA_DIR / p.lstrip("/")).exists()
    ]
    if not missing:
        return
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(resolve_data_file, missing))


def loads_json_bytes(raw: bytes | str) -> Any:
    """Fast deserialization from UTF-8 JSON bytes or str via orjson (or stdlib fallback)."""
    if orjson is not None:
        return orjson.loads(raw)
    text = raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else raw
    return json.loads(text)


def read_data_json(rel_path: str, default: Any = None) -> Any:
    """Load and parse a JSON file quickly via orjson from local data or private Supabase Storage."""
    path = resolve_data_file(rel_path)
    if path is None or not path.exists():
        return default
    return loads_json_bytes(path.read_bytes())


def dumps_json_bytes(payload: Any) -> bytes:
    """Fast serialization to UTF-8 JSON bytes via orjson (or stdlib fallback)."""
    if orjson is not None:
        return orjson.dumps(payload)
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


class BoundedBytesCache:
    """Thread-safe LRU-bounded bytes cache to prevent OOM DoS on dynamic keys."""

    def __init__(self, maxsize: int = 128) -> None:
        self._maxsize = max(1, maxsize)
        self._store: OrderedDict[Hashable, bytes] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: Hashable) -> bytes | None:
        with self._lock:
            val = self._store.get(key)
            if val is not None:
                self._store.move_to_end(key)
            return val

    def set(self, key: Hashable, value: bytes) -> None:
        with self._lock:
            if key in self._store:
                self._store.move_to_end(key)
            self._store[key] = value
            while len(self._store) > self._maxsize:
                self._store.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._store)


_DECK_REGISTRY_MAXSIZE = 32
_DECK_REGISTRY: OrderedDict[str, tuple[list[dict], dict[str, dict]]] = OrderedDict()
_DECK_REGISTRY_LOCK = threading.Lock()
_JLPT_LEVELS = ("N5", "N4", "N3", "N2", "N1")


def get_deck_and_index(rel_path: str) -> tuple[list[dict], dict[str, dict]]:
    """Lazily load a deck JSON once and cache both its rows and O(1) id->card index in a bounded LRU."""
    norm = rel_path.lstrip("/")
    with _DECK_REGISTRY_LOCK:
        cached = _DECK_REGISTRY.get(norm)
        if cached is not None:
            _DECK_REGISTRY.move_to_end(norm)
            return cached

    rows = read_data_json(norm, default=[])
    if not isinstance(rows, list):
        rows = []
    by_id: dict[str, dict] = {
        str(item["id"]): item
        for item in rows
        if isinstance(item, dict) and item.get("id") is not None
    }

    with _DECK_REGISTRY_LOCK:
        cached = _DECK_REGISTRY.get(norm)
        if cached is not None:
            _DECK_REGISTRY.move_to_end(norm)
            return cached
        _DECK_REGISTRY[norm] = (rows, by_id)
        while len(_DECK_REGISTRY) > _DECK_REGISTRY_MAXSIZE:
            _DECK_REGISTRY.popitem(last=False)
        return rows, by_id


def get_deck(rel_path: str) -> list[dict]:
    """Return cached deck rows for rel_path, loading lazily on first access."""
    return get_deck_and_index(rel_path)[0]


def get_deck_index(rel_path: str) -> dict[str, dict]:
    """Return cached O(1) id->card index for rel_path, loading lazily on first access."""
    return get_deck_and_index(rel_path)[1]


def get_listening_level_deck(level: str) -> list[dict]:
    """Load sharded listening deck for a JLPT level (or all shards for Random/Global) with legacy fallback."""
    if level in _JLPT_LEVELS:
        shard = get_deck(f"decks/listening_{level}.json")
        if shard:
            return shard
        return [r for r in get_deck("listening_questions.json") if r.get("jlpt_level") == level]

    shard_paths = [f"decks/listening_{lvl}.json" for lvl in _JLPT_LEVELS]
    warm_data_files(shard_paths)
    combined: list[dict] = []
    for path in shard_paths:
        combined.extend(get_deck(path))
    if combined:
        return combined
    return list(get_deck("listening_questions.json"))


def find_listening_card_by_id(question_id: str) -> dict | None:
    """Resolve a listening card by ID across already-loaded or sharded listening decks with legacy fallback."""
    if not question_id:
        return None
    shard_paths = [f"decks/listening_{lvl}.json" for lvl in _JLPT_LEVELS]

    # Fast path: check any already-loaded listening indexes in RAM with zero I/O
    with _DECK_REGISTRY_LOCK:
        for path in (*shard_paths, "listening_questions.json"):
            cached = _DECK_REGISTRY.get(path)
            if cached is not None:
                card = cached[1].get(question_id)
                if card is not None:
                    _DECK_REGISTRY.move_to_end(path)
                    return card

    # Miss path: warm all 5 shards in parallel and scan them
    warm_data_files(shard_paths)
    any_shard_loaded = False
    for path in shard_paths:
        rows, by_id = get_deck_and_index(path)
        if rows:
            any_shard_loaded = True
        card = by_id.get(question_id)
        if card is not None:
            return card

    if not any_shard_loaded:
        return get_deck_index("listening_questions.json").get(question_id)
    return None


def clear_deck_registry() -> None:
    """Clear the shared lazy deck registry (used by tests)."""
    with _DECK_REGISTRY_LOCK:
        _DECK_REGISTRY.clear()
