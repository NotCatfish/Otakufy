from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timezone
import time
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field, StrictInt

from src.config.security import (
    _LOCAL_SESSION_INITS,
    get_optional_verified_user,
    verify_supabase_user,
)
from src.services.batch_helpers import (
    PUBLIC_CACHE_HEADERS,
    advance_sticky_batch,
    apply_cache_headers as _apply_cache_headers,
    index_by_id as _index_by_id,
    load_demo_bank_data,
    pick_unseen_ids as _pick_unseen_ids,
)
from src.services.batch_store import BaseBatchStore, get_batch_store
from src.services.data_loader import (
    dumps_json_bytes,
    find_listening_card_by_id,
    get_deck,
    get_deck_index,
    get_listening_level_deck,
    read_data_json,
    warm_data_files,
)
from src.services.practice_grader import (
    build_card_reveal,
    build_guest_obfuscated_card,
    calculate_question_xp,
    grade_practice_card,
    obfuscate_kanji_answer_blob,
    strip_practice_card_answers,
)

router = APIRouter(prefix="/practice", tags=["practice"])

GUEST_DEMO_LIMIT = 100
MAX_ACTIVE_BATCH = 100
KANJI_BATCH_MAX = 3
MIN_SECONDS_PER_CARD = 0.0
SWITCH_COOLDOWN_SECONDS = 0

VALID_CATEGORIES = ("kanji", "kana", "vocabulary", "grammar", "comprehension", "listening", "all")
VALID_LEVELS = ("N5", "N4", "N3", "N2", "N1", "Hiragana", "Katakana", "Random", "Global")
VALID_SUB_TYPES = {
    "comprehension",
    "fill_in_the_blank",
    "kanji_reading",
    "kanji_writing",
    "paraphrase",
    "scramble",
    "usage",
    "task_comprehension",
    "key_point",
    "outline",
    "utterance",
    "quick_response",
    "integrated",
    "random",
    "all",
}

_DEMO_BANK_CACHE: Optional[dict] = None
_META_SUMMARY_CACHE: Optional[dict] = None
_GUEST_META_BYTES_CACHE: Optional[bytes] = None


def _build_meta_summary() -> dict:
    global _META_SUMMARY_CACHE
    if _META_SUMMARY_CACHE is not None:
        return _META_SUMMARY_CACHE

    precomputed = read_data_json("meta_counts.json")
    if (
        isinstance(precomputed, dict)
        and isinstance(precomputed.get("full_counts"), dict)
        and isinstance(precomputed.get("demo_counts"), dict)
        and isinstance(precomputed.get("category_totals"), dict)
    ):
        if "sub_type_counts" not in precomputed or not isinstance(precomputed.get("sub_type_counts"), dict):
            precomputed = {**precomputed, "sub_type_counts": {}}
        _META_SUMMARY_CACHE = precomputed
        return _META_SUMMARY_CACHE

    demo_bank = _load_demo_bank()
    full_counts: dict[str, int] = {}
    demo_counts: dict[str, int] = {}
    category_totals: dict[str, int] = {}
    sub_type_counts: dict[str, int] = {}

    for cat in VALID_CATEGORIES:
        cat_levels = ("Hiragana", "Katakana", "Random", "Global") if cat == "kana" else ("N5", "N4", "N3", "N2", "N1", "Random", "Global")
        for lvl in cat_levels:
            key = f"{cat}_{lvl}"
            full_len = len(_load_practice_pool(cat, lvl))
            demo_len = len(_get_demo_practice_items(demo_bank, cat, lvl))
            full_counts[key] = full_len
            demo_counts[key] = demo_len
            if cat == "all":
                alias_key = f"random_{lvl}"
                full_counts[alias_key] = full_len
                demo_counts[alias_key] = demo_len
        global_len = full_counts.get(f"{cat}_Global", 0)
        category_totals["random" if cat == "all" else cat] = global_len

    fallback_sub_types = {
        "vocabulary": ("kanji_reading", "kanji_writing", "paraphrase", "usage"),
        "grammar": ("fill_in_the_blank", "scramble"),
        "listening": ("task_comprehension", "key_point", "outline", "utterance", "quick_response", "integrated"),
        "comprehension": ("comprehension",),
    }
    for cat, sts in fallback_sub_types.items():
        for lvl in ("N5", "N4", "N3", "N2", "N1", "Random", "Global"):
            pool = _load_practice_pool(cat, lvl)
            for st in sts:
                if cat == "comprehension":
                    sub_type_counts[f"{cat}_{lvl}_{st}"] = sum(
                        1 for r in pool if (r.get("question_type") or "comprehension").lower() == st
                    )
                else:
                    sub_type_counts[f"{cat}_{lvl}_{st}"] = sum(
                        1 for r in pool if (r.get("question_type") or "").lower() == st
                    )

    _META_SUMMARY_CACHE = {
        "full_counts": full_counts,
        "demo_counts": demo_counts,
        "category_totals": category_totals,
        "sub_type_counts": sub_type_counts,
    }
    return _META_SUMMARY_CACHE


def preload_practice_caches() -> None:
    """Warm deck/demo caches and precomputed metadata summary at process startup."""
    _build_meta_summary()


def _infer_card_source(card: dict, fallback_cat: str) -> str:
    if fallback_cat and fallback_cat != "all":
        return fallback_cat
    if card.get("_source"):
        return str(card["_source"]).lower()
    if card.get("dialogue") is not None or card.get("audio_url"):
        return "listening"
    if card.get("kanji") and card.get("readings") is not None:
        return "kanji"
    qt = str(card.get("question_type") or "").lower()
    if qt in ("kanji_reading", "kanji_writing", "paraphrase", "usage"):
        return "vocabulary"
    if qt in ("fill_in_the_blank", "scramble"):
        return "grammar"
    if qt == "comprehension" or isinstance(card.get("options"), dict):
        return "comprehension"
    return "kanji"


def _build_guest_open_payload(
    cat: str,
    lvl: str,
    sub_type: Optional[str],
    requested: int,
    exclude_ids: Optional[list[str]] = None,
) -> dict:
    pool = _load_practice_pool(cat, lvl, sub_type)
    target_size = min(max(1, requested), MAX_ACTIVE_BATCH, len(pool)) if pool else 0
    excl = {str(x) for x in (exclude_ids or []) if x is not None}
    picked_ids, _ = _pick_unseen_ids(pool, target_size, [], exclude_ids=excl)
    if len(picked_ids) < target_size and excl:
        extra_ids, _ = _pick_unseen_ids(pool, target_size - len(picked_ids), [], exclude_ids=set(picked_ids))
        picked_ids.extend(extra_ids)
    by_id = _index_by_id(pool)
    cards = []
    for qid in picked_ids:
        raw_card = by_id.get(qid)
        if not raw_card:
            continue
        src_cat = _infer_card_source(raw_card, cat)
        obf = build_guest_obfuscated_card(raw_card, src_cat)
        if cat == "all":
            obf["_source"] = src_cat
        cards.append(obf)
    return {
        "mode": "guest_open",
        "mode_key": _build_mode_key(cat, lvl, sub_type),
        "cards": cards,
        "active_ids": [str(c["id"]) for c in cards if c.get("id") is not None],
        "total_in_pool": len(pool),
        "full_total_in_pool": len(pool),
        "demo_pool_count": len(pool),
        "active_count": len(cards),
        "is_rolling": requested > MAX_ACTIVE_BATCH,
        "requested_amount": requested,
    }


def _build_guest_demo_payload(cat: str, lvl: str, sub_type: Optional[str], requested: int) -> dict:
    return _build_guest_open_payload(cat, lvl, sub_type, requested)


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_category(category: Optional[str]) -> str:
    cat = (category or "kanji").strip().lower()
    if cat == "random":
        cat = "all"
    if cat not in VALID_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Unsupported category: {category}")
    return cat


def _normalize_sub_type(sub_type: Optional[str]) -> Optional[str]:
    if sub_type is None:
        return None
    cleaned = sub_type.strip().lower()
    if not cleaned:
        return None
    if cleaned not in VALID_SUB_TYPES:
        raise HTTPException(status_code=400, detail="Unsupported sub_type")
    return cleaned


def _normalize_level(level: Optional[str]) -> str:
    raw = (level or "N5").strip()
    upper = raw.upper()
    if upper in ("N1", "N2", "N3", "N4", "N5"):
        return upper
    low = raw.lower()
    if low == "hiragana":
        return "Hiragana"
    if low == "katakana":
        return "Katakana"
    if low in ("random", "mixed"):
        return "Random"
    if low == "global":
        return "Global"
    return "N5"


def _load_demo_bank() -> dict:
    global _DEMO_BANK_CACHE
    if _DEMO_BANK_CACHE is None:
        _DEMO_BANK_CACHE = load_demo_bank_data(GUEST_DEMO_LIMIT)
    return _DEMO_BANK_CACHE


def _load_json_cached(key: str, rel_path: str) -> list[dict]:
    return get_deck(rel_path)


def _required_deck_paths(cat: str, lvl: str) -> list[str]:
    if cat == "kana":
        levels = ("Hiragana", "Katakana") if lvl in ("Random", "Global", "N5") else (lvl,)
        return [f"decks/kana_{l_code}.json" for l_code in levels]
    levels = ("N5", "N4", "N3", "N2", "N1") if lvl in ("Random", "Global") else (lvl,)
    cats = ("kanji", "vocabulary", "grammar", "comprehension", "listening") if cat == "all" else (cat,)
    return [f"decks/{c}_{l_code}.json" for c in cats for l_code in levels]


def _load_practice_pool(category: str, level: str, sub_type: Optional[str] = None) -> list[dict]:
    cat = _normalize_category(category)
    lvl = _normalize_level(level)
    if cat == "kana":
        levels_to_load = ("Hiragana", "Katakana") if lvl in ("Random", "Global", "N5") else (lvl,)
    else:
        levels_to_load = ("N5", "N4", "N3", "N2", "N1") if lvl in ("Random", "Global") else (lvl,)

    # Hydrate all required shards concurrently on cold start
    warm_data_files(_required_deck_paths(cat, lvl))

    if cat == "all":
        items: list[dict] = []
        for sub_cat in ("kanji", "vocabulary", "grammar", "comprehension", "listening"):
            items.extend(_load_practice_pool(sub_cat, lvl, sub_type=None))
        return items

    if cat == "listening":
        items = []
        for l_code in levels_to_load:
            items.extend(get_listening_level_deck(l_code))
    else:
        items = []
        for l_code in levels_to_load:
            rows = _load_json_cached(f"{cat}_{l_code}", f"decks/{cat}_{l_code}.json")
            items.extend(rows)

    if sub_type and sub_type.lower() not in ("random", "all"):
        st = sub_type.lower()
        items = [r for r in items if (r.get("question_type") or "").lower() == st]

    return items


_ORIGINAL_LOAD_PRACTICE_POOL = _load_practice_pool


def _build_mode_key(category: str, level: str, sub_type: Optional[str] = None) -> str:
    cat = _normalize_category(category)
    lvl = _normalize_level(level)
    if sub_type and sub_type.lower() not in ("random", "all"):
        return f"practice:{cat}:{lvl}:{sub_type.lower()}"
    return f"practice:{cat}:{lvl}"


def _parse_mode_key(mode_key: str) -> tuple[str, str, Optional[str]]:
    parts = (mode_key or "").split(":")
    if len(parts) < 3 or parts[0] != "practice":
        raise HTTPException(status_code=400, detail=f"Invalid practice mode_key: {mode_key}")
    cat = _normalize_category(parts[1])
    lvl = _normalize_level(parts[2])
    sub_type = _normalize_sub_type(parts[3]) if len(parts) > 3 and parts[3] else None
    return cat, lvl, sub_type


def _get_demo_practice_items(demo_bank: dict, cat: str, lvl: str) -> list[dict]:
    practice_map = demo_bank.get("practice", {})
    if cat == "all":
        return list(practice_map.get(f"random_{lvl}") or practice_map.get(f"all_{lvl}") or [])
    return list(practice_map.get(f"{cat}_{lvl}", []))


@router.get("/meta")
async def get_practice_meta(
    response: Response,
    category: Optional[str] = Query(default=None),
    level: Optional[str] = Query(default=None),
    sub_type: Optional[str] = Query(default=None),
    user_id: Optional[str] = Depends(get_optional_verified_user),
):
    _apply_cache_headers(response, is_public=(user_id is None))
    if category and level:
        cat = _normalize_category(category)
        lvl = _normalize_level(level)
        norm_sub_type = _normalize_sub_type(sub_type)
        full_count: Optional[int] = None
        if _load_practice_pool is _ORIGINAL_LOAD_PRACTICE_POOL:
            summary = _build_meta_summary()
            if norm_sub_type and norm_sub_type not in ("random", "all"):
                val = (summary.get("sub_type_counts") or {}).get(f"{cat}_{lvl}_{norm_sub_type}")
                if isinstance(val, int):
                    full_count = val
            else:
                val = (summary.get("full_counts") or {}).get(f"{cat}_{lvl}")
                if isinstance(val, int):
                    full_count = val
        if full_count is None:
            full_count = len(_load_practice_pool(cat, lvl, norm_sub_type))
        return {
            "mode": "guest_open" if user_id is None else "signed_in_open",
            "limit": MAX_ACTIVE_BATCH,
            "count": full_count,
            "full_count": full_count,
            "demo_count": full_count,
        }

    summary = _build_meta_summary()
    full_counts = summary["full_counts"]
    category_totals = summary["category_totals"]
    sub_type_counts = summary.get("sub_type_counts") or {}

    if user_id is None:
        global _GUEST_META_BYTES_CACHE
        if _GUEST_META_BYTES_CACHE is None:
            _GUEST_META_BYTES_CACHE = dumps_json_bytes(
                {
                    "mode": "guest_open",
                    "limit": MAX_ACTIVE_BATCH,
                    "counts": full_counts,
                    "full_counts": full_counts,
                    "demo_counts": full_counts,
                    "category_totals": category_totals,
                    "sub_type_counts": sub_type_counts,
                }
            )
        return Response(content=_GUEST_META_BYTES_CACHE, media_type="application/json", headers=PUBLIC_CACHE_HEADERS)

    return {
        "mode": "signed_in_open",
        "limit": MAX_ACTIVE_BATCH,
        "counts": full_counts,
        "full_counts": full_counts,
        "demo_counts": full_counts,
        "category_totals": category_totals,
        "sub_type_counts": sub_type_counts,
    }


@router.get("/demo")
async def get_guest_demo_deck(
    response: Response,
    category: str = Query(default="kanji"),
    level: str = Query(default="N5"),
    sub_type: Optional[str] = Query(default=None),
    amount: Optional[int] = Query(default=None),
    user_id: Optional[str] = Depends(get_optional_verified_user),
):
    cat = _normalize_category(category)
    lvl = _normalize_level(level)
    norm_sub_type = _normalize_sub_type(sub_type)
    requested = int(amount) if amount is not None else MAX_ACTIVE_BATCH
    if requested <= 0:
        raise HTTPException(status_code=400, detail="Requested card amount must be positive.")
    _apply_cache_headers(response, is_public=False)
    return _build_guest_open_payload(cat, lvl, norm_sub_type, requested)


class PracticeSessionRequest(BaseModel):
    category: Optional[str] = "kanji"
    level: Optional[str] = "N5"
    sub_type: Optional[str] = None
    amount: Optional[StrictInt] = Field(default=None, gt=0, le=500)
    exclude_ids: list[str] = Field(default_factory=list, max_length=200)


class PracticeAdvanceRequest(BaseModel):
    mode_key: str
    completed_ids: list[str] = Field(default_factory=list, max_length=200)


class PracticeSwitchRequest(BaseModel):
    mode_key: str
    amount: Optional[StrictInt] = Field(default=None, gt=0, le=500)


class SrsDueRequest(BaseModel):
    category: Optional[str] = "random"


class PracticeGradeRequest(BaseModel):
    session_id: str
    item_id: str
    category: str
    mode_key: Optional[str] = None
    reading_input: str = ""
    meaning_input: str = ""
    selected_option: Optional[str] = None
    skip_english: bool = False
    is_srs_mode: bool = False


class PracticeRevealRequest(BaseModel):
    session_id: str
    item_id: str
    category: str
    mode_key: Optional[str] = None
    is_srs_mode: bool = False


class PracticeSrsAddItem(BaseModel):
    item_id: str
    category: str = "kanji"
    level: str = "N5-N1"


class PracticeSrsAddRequest(BaseModel):
    items: list[PracticeSrsAddItem] = Field(default_factory=list, max_length=100)


class PracticeCompleteSessionRequest(BaseModel):
    session_id: str
    category: str = ""
    assigned_date: str
    queue_length: StrictInt = Field(..., gt=0, le=500)


class KanjiWindowRequest(BaseModel):
    mode_key: str
    item_ids: list[str] = Field(min_length=1, max_length=KANJI_BATCH_MAX)


class KanjiBatchItem(BaseModel):
    item_id: str
    action: str = "grade"
    reading_input: str = ""
    meaning_input: str = ""
    skip_english: bool = False


class KanjiBatchRequest(BaseModel):
    session_id: str
    mode_key: str
    items: list[KanjiBatchItem] = Field(min_length=1, max_length=KANJI_BATCH_MAX)


class CardsByIdsItem(BaseModel):
    item_id: str
    category: str = "kanji"


class CardsByIdsRequest(BaseModel):
    items: list[CardsByIdsItem] = Field(default_factory=list, max_length=100)


_OWNERSHIP_CACHE_TTL_SECONDS = 60.0
_OWNERSHIP_CACHE_MAX_ENTRIES = 2048
_OWNERSHIP_CACHE: OrderedDict[tuple[str, str], tuple[float, frozenset[str]]] = OrderedDict()


def _set_ownership_cache(user_id: str, mode_key: str, active_ids: list) -> frozenset[str]:
    allowed = frozenset(str(x) for x in (active_ids or []))
    key = (str(user_id), str(mode_key))
    _OWNERSHIP_CACHE[key] = (time.monotonic() + _OWNERSHIP_CACHE_TTL_SECONDS, allowed)
    _OWNERSHIP_CACHE.move_to_end(key)
    while len(_OWNERSHIP_CACHE) > _OWNERSHIP_CACHE_MAX_ENTRIES:
        _OWNERSHIP_CACHE.popitem(last=False)
    return allowed


def _invalidate_ownership_cache(user_id: str, mode_key: str) -> None:
    _OWNERSHIP_CACHE.pop((str(user_id), str(mode_key)), None)


async def _assert_caller_owns_practice_item(
    store: BaseBatchStore,
    user_id: str,
    mode_key: Optional[str],
    base_id: str,
    is_srs_mode: bool,
) -> None:
    if is_srs_mode:
        due = await store.get_due_srs_items(user_id=user_id, limit=MAX_ACTIVE_BATCH)
        allowed = {str(r.get("item_id")) for r in due if r.get("item_id") is not None}
        if str(base_id) not in allowed:
            raise HTTPException(status_code=403, detail="Item is not in your due SRS queue.")
        return

    clean_mk = (mode_key or "").strip()
    if not clean_mk:
        raise HTTPException(status_code=400, detail="mode_key is required when not in SRS mode.")
    _parse_mode_key(clean_mk)

    cache_key = (str(user_id), clean_mk)
    cached = _OWNERSHIP_CACHE.get(cache_key)
    if cached is not None:
        expires_at, cached_allowed = cached
        if time.monotonic() < expires_at and str(base_id) in cached_allowed:
            _OWNERSHIP_CACHE.move_to_end(cache_key)
            return

    batch = await store.get_batch(user_id, clean_mk)
    allowed = _set_ownership_cache(user_id, clean_mk, batch.get("active_ids") or []) if batch else frozenset()
    if str(base_id) not in allowed:
        raise HTTPException(status_code=403, detail="Item is not in your active practice batch.")


def _find_card_in_category_index(cat: str, raw_id: str) -> Optional[dict]:
    """O(1) lookup of a card by item_id using the shared lazy Deck Registry indexes."""
    if cat == "listening":
        return find_listening_card_by_id(raw_id)
    if cat == "kana":
        for lvl in ("Hiragana", "Katakana"):
            card = get_deck_index(f"decks/kana_{lvl}.json").get(raw_id)
            if card is not None:
                return card
        return None
    for lvl in ("N5", "N4", "N3", "N2", "N1"):
        card = get_deck_index(f"decks/{cat}_{lvl}.json").get(raw_id)
        if card is not None:
            return card
    return None


def _find_card_for_grading(category: str, item_id: str) -> tuple[dict, str, str, Optional[str]]:
    """Locate authoritative private card by item_id across decks.

    Returns (card, effective_category, base_item_id, comprehension_sub_key).
    """
    raw_cat = (category or "kanji").strip().lower()
    if raw_cat in ("all", "random", ""):
        search_cats = ("kanji", "kana", "vocabulary", "grammar", "comprehension", "listening")
    else:
        search_cats = (_normalize_category(raw_cat),)

    raw_id = str(item_id or "").strip()
    if not raw_id:
        raise HTTPException(status_code=400, detail="item_id is required")

    for cat in search_cats:
        if _load_practice_pool is not _ORIGINAL_LOAD_PRACTICE_POOL:
            by_id = _index_by_id(_load_practice_pool(cat, "Global"))
            if raw_id in by_id:
                return by_id[raw_id], cat, raw_id, None
            if cat == "comprehension" and "_" in raw_id:
                parent_id, sub_key = raw_id.rsplit("_", 1)
                if parent_id in by_id:
                    return by_id[parent_id], cat, parent_id, sub_key
            continue

        card = _find_card_in_category_index(cat, raw_id)
        if card is not None:
            return card, cat, raw_id, None
        if cat == "comprehension" and "_" in raw_id:
            parent_id, sub_key = raw_id.rsplit("_", 1)
            parent_card = _find_card_in_category_index(cat, parent_id)
            if parent_card is not None:
                return parent_card, cat, parent_id, sub_key

    raise HTTPException(status_code=404, detail="Practice item not found")


@router.post("/session")
async def start_or_resume_practice_session(
    response: Response,
    payload: PracticeSessionRequest,
    user_id: Optional[str] = Depends(get_optional_verified_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    _apply_cache_headers(response, is_public=False)
    cat = _normalize_category(payload.category)
    lvl = _normalize_level(payload.level)
    sub_type = _normalize_sub_type(payload.sub_type)
    requested = payload.amount if payload.amount is not None else MAX_ACTIVE_BATCH

    mode_key = _build_mode_key(cat, lvl, sub_type)

    if user_id is None:
        return _build_guest_open_payload(cat, lvl, sub_type, requested, exclude_ids=payload.exclude_ids)

    pool = _load_practice_pool(cat, lvl, sub_type)
    _invalidate_ownership_cache(user_id, mode_key)
    by_id = _index_by_id(pool)
    target_size = min(requested, MAX_ACTIVE_BATCH, len(pool))
    excl = {str(x) for x in (payload.exclude_ids or []) if x is not None}
    active_ids, next_seen = _pick_unseen_ids(pool, target_size, [], exclude_ids=excl)
    if len(active_ids) < target_size and excl:
        extra_ids, _ = _pick_unseen_ids(pool, target_size - len(active_ids), [], exclude_ids=set(active_ids))
        active_ids.extend(extra_ids)
    now_iso = _now_utc().isoformat()
    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=active_ids,
        seen_ids=next_seen,
        batch_issued_at=now_iso,
        metadata={"requested_amount": requested, "revealed_ids": []},
    )
    cards = []
    for qid in active_ids:
        raw_card = by_id.get(qid)
        if not raw_card:
            continue
        stripped = strip_practice_card_answers(raw_card)
        if cat == "all":
            stripped["_source"] = _infer_card_source(raw_card, cat)
        cards.append(stripped)
    _set_ownership_cache(user_id, mode_key, active_ids)
    return {
        "mode": "signed_in_open",
        "mode_key": mode_key,
        "cards": cards,
        "active_ids": active_ids,
        "total_in_pool": len(pool),
        "full_total_in_pool": len(pool),
        "seen_count": len(next_seen),
        "batch_issued_at": now_iso,
        "is_rolling": requested > MAX_ACTIVE_BATCH,
        "requested_amount": requested,
        "resumed": False,
    }


@router.post("/advance")
async def advance_practice_batch(
    payload: PracticeAdvanceRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    mode_key = payload.mode_key or ""
    cat, lvl, sub_type = _parse_mode_key(mode_key)
    pool = _load_practice_pool(cat, lvl, sub_type)
    _invalidate_ownership_cache(user_id, mode_key)
    return await advance_sticky_batch(
        store=store,
        user_id=user_id,
        mode_key=mode_key,
        completed_ids=payload.completed_ids,
        pool=pool,
        max_active=MAX_ACTIVE_BATCH,
        pace_seconds=MIN_SECONDS_PER_CARD,
        not_found_detail="No active batch found for this mode.",
        clear_revealed_taint=True,
    )


@router.post("/switch")
async def switch_practice_batch(
    payload: PracticeSwitchRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    mode_key = payload.mode_key or ""
    cat, lvl, sub_type = _parse_mode_key(mode_key)
    requested = payload.amount if payload.amount is not None else MAX_ACTIVE_BATCH

    pool = _load_practice_pool(cat, lvl, sub_type)
    _invalidate_ownership_cache(user_id, mode_key)
    by_id = _index_by_id(pool)
    existing = await store.get_batch(user_id, mode_key)
    prior_active = set(str(x) for x in (existing.get("active_ids") or [])) if existing else set()

    target_size = min(requested, MAX_ACTIVE_BATCH, len(pool))
    new_ids, next_seen = _pick_unseen_ids(pool, target_size, [], exclude_ids=prior_active)
    if len(new_ids) < target_size and prior_active:
        extra_needed = target_size - len(new_ids)
        fallback_pool = [qid for qid in prior_active if qid not in set(new_ids)]
        new_ids.extend(fallback_pool[:extra_needed])

    now_iso = _now_utc().isoformat()
    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=new_ids,
        seen_ids=next_seen,
        batch_issued_at=now_iso,
        metadata={"requested_amount": requested, "revealed_ids": []},
    )
    cards = [strip_practice_card_answers(by_id[qid]) for qid in new_ids if qid in by_id]
    _set_ownership_cache(user_id, mode_key, new_ids)
    return {
        "mode": "signed_in_open",
        "mode_key": mode_key,
        "cards": cards,
        "active_ids": new_ids,
        "total_in_pool": len(pool),
        "switched": True,
        "next_free_switch_in_seconds": 0,
        "batch_issued_at": now_iso,
    }


@router.post("/cards-by-ids")
async def get_cards_by_ids(
    response: Response,
    payload: CardsByIdsRequest,
    user_id: Optional[str] = Depends(get_optional_verified_user),
):
    """Hydrate up to 100 cards by ID for Browser-Local SRS (obfuscated `_ab` for guests)."""
    _apply_cache_headers(response, is_public=False)
    hydrated: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for item in payload.items[:100]:
        raw_id = str(item.item_id or "").strip()
        if not raw_id:
            continue
        raw_cat = (item.category or "kanji").strip().lower()
        key = (raw_cat, raw_id)
        if key in seen:
            continue
        seen.add(key)
        try:
            card, eff_cat, _base_id, _sub_key = _find_card_for_grading(raw_cat, raw_id)
        except HTTPException:
            continue
        if user_id is None:
            out_card = build_guest_obfuscated_card(card, eff_cat)
        else:
            out_card = strip_practice_card_answers(card)
        hydrated.append({**out_card, "_source": eff_cat})
    return {"cards": hydrated, "count": len(hydrated)}


@router.post("/srs-due")
async def get_due_srs_cards(
    response: Response,
    payload: SrsDueRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Hydrate up to 100 due SRS cards for the authenticated user from private decks."""
    _apply_cache_headers(response, is_public=False)
    raw_cat = (payload.category or "random").strip().lower()
    cat = "all" if raw_cat in ("random", "all", "") else _normalize_category(raw_cat)

    due_rows = await store.get_due_srs_items(
        user_id=user_id,
        category=None if cat == "all" else cat,
        limit=MAX_ACTIVE_BATCH,
    )
    if not due_rows:
        return {"cards": [], "count": 0}

    grouped_ids: dict[str, list[str]] = {}
    for row in due_rows:
        row_cat = (row.get("category") or "").strip().lower()
        if row_cat not in ("kanji", "kana", "vocabulary", "grammar", "comprehension", "listening"):
            continue
        item_id = row.get("item_id")
        if item_id is not None:
            grouped_ids.setdefault(row_cat, []).append(str(item_id))

    hydrated: list[dict] = []
    use_patched_pool = _load_practice_pool is not _ORIGINAL_LOAD_PRACTICE_POOL
    for sub_cat, ids in grouped_ids.items():
        if use_patched_pool:
            by_id = _index_by_id(_load_practice_pool(sub_cat, "Global"))
            for qid in ids:
                card = by_id.get(qid)
                if card:
                    hydrated.append({**strip_practice_card_answers(card), "_source": sub_cat})
        else:
            for qid in ids:
                card = _find_card_in_category_index(sub_cat, qid)
                if card:
                    hydrated.append({**strip_practice_card_answers(card), "_source": sub_cat})

    return {"cards": hydrated[:MAX_ACTIVE_BATCH], "count": len(hydrated[:MAX_ACTIVE_BATCH])}


async def _process_practice_item(
    *,
    store: BaseBatchStore,
    background_tasks: BackgroundTasks,
    user_id: str,
    session_id: str,
    mode_key: Optional[str],
    category: str,
    item_id: str,
    action: str,
    is_srs_mode: bool = False,
    reading_input: str = "",
    meaning_input: str = "",
    selected_option: Optional[str] = None,
    skip_english: bool = False,
) -> tuple[dict, Optional[tuple[str, str, bool]]]:
    """Shared grading/reveal pipeline for /grade, /reveal, and /kanji-batch."""
    card, eff_cat, base_id, sub_key = _find_card_for_grading(category, item_id)
    await _assert_caller_owns_practice_item(store, user_id, mode_key, base_id, is_srs_mode)

    if action == "reveal":
        outcome = "incorrect"
        is_reading_ok = False
        is_meaning_ok = False
        reveal = build_card_reveal(card, eff_cat, sub_key=sub_key)
        is_correct = False
        raw_xp = 0
    else:
        outcome, is_reading_ok, is_meaning_ok, reveal = grade_practice_card(
            card,
            eff_cat,
            reading_input=reading_input,
            meaning_input=meaning_input,
            selected_option=selected_option,
            skip_english=skip_english,
            sub_key=sub_key,
        )
        is_correct = outcome == "correct"
        raw_xp = calculate_question_xp(card, eff_cat) if is_correct else 0

    rcpt_res = await store.record_graded_item(
        user_id=user_id,
        session_id=session_id,
        mode_key=mode_key,
        item_key=str(item_id),
        action=action,
        earned_xp=raw_xp,
        is_correct=is_correct,
        effective_cat=eff_cat,
        is_srs_mode=is_srs_mode,
    )

    tainted = bool(rcpt_res.get("tainted"))
    earned_xp = int(rcpt_res.get("xp_awarded") or 0)
    if tainted:
        is_correct = False
        outcome = "incorrect"

    passed_srs = False
    if is_srs_mode:
        if action == "reveal" or not tainted:
            srs_res = await store.record_srs_attempt(
                user_id=user_id,
                item_id=base_id,
                is_correct=is_correct,
                is_reveal=(action == "reveal"),
            )
            passed_srs = bool(srs_res.get("passed_srs"))
    elif not tainted and not rcpt_res.get("already_graded"):
        background_tasks.add_task(
            store.submit_verified_srs_review,
            user_id=user_id,
            category=eff_cat,
            item_id=base_id,
            is_correct=is_correct,
        )

    stat_entry = (
        (eff_cat, str(card.get("jlpt_level") or "N5"), is_correct)
        if not tainted and not rcpt_res.get("already_graded")
        else None
    )

    return {
        "outcome": outcome,
        "is_reading_correct": is_reading_ok,
        "is_meaning_correct": is_meaning_ok,
        "passed_srs": passed_srs,
        "earned_xp": earned_xp,
        "new_xp": rcpt_res.get("new_xp"),
        "new_level": rcpt_res.get("new_level"),
        "new_streak": rcpt_res.get("new_streak"),
        "reveal": reveal,
    }, stat_entry


@router.post("/grade")
async def grade_practice_answer(
    response: Response,
    payload: PracticeGradeRequest,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Server-side grade a practice answer and update SRS/session receipts via atomic service_role RPCs."""
    _apply_cache_headers(response, is_public=False)
    res, stat_entry = await _process_practice_item(
        store=store,
        background_tasks=background_tasks,
        user_id=user_id,
        session_id=payload.session_id,
        mode_key=payload.mode_key,
        category=payload.category,
        item_id=payload.item_id,
        action="grade",
        is_srs_mode=payload.is_srs_mode,
        reading_input=payload.reading_input,
        meaning_input=payload.meaning_input,
        selected_option=payload.selected_option,
        skip_english=payload.skip_english,
    )
    if stat_entry:
        background_tasks.add_task(store.record_study_stats, user_id, [stat_entry])
    return res


@router.post("/reveal")
async def reveal_practice_card(
    response: Response,
    payload: PracticeRevealRequest,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Reveal a card on skip/flip, marking it ineligible for XP in the active batch/SRS queue."""
    _apply_cache_headers(response, is_public=False)
    res, stat_entry = await _process_practice_item(
        store=store,
        background_tasks=background_tasks,
        user_id=user_id,
        session_id=payload.session_id,
        mode_key=payload.mode_key,
        category=payload.category,
        item_id=payload.item_id,
        action="reveal",
        is_srs_mode=payload.is_srs_mode,
    )
    if stat_entry:
        background_tasks.add_task(store.record_study_stats, user_id, [stat_entry])
    return {
        "outcome": "incorrect",
        "passed_srs": False,
        "earned_xp": 0,
        "reveal": res["reveal"],
    }


@router.post("/srs-add")
async def add_cards_to_srs(
    response: Response,
    payload: PracticeSrsAddRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Persist failed issued practice items into user's srs_reviews queue via service_role."""
    _apply_cache_headers(response, is_public=False)
    items = [item.model_dump() for item in payload.items]
    if items:
        allowed_ids = await store.get_user_issued_item_ids(user_id)
        for item in items:
            if str(item.get("item_id")) not in allowed_ids:
                raise HTTPException(status_code=403, detail="Only items issued in your practice batches can be added to SRS.")
    await store.add_srs_items(user_id=user_id, items=items)
    return {"success": True, "added": len(items)}


@router.post("/complete-session")
async def complete_practice_session(
    response: Response,
    payload: PracticeCompleteSessionRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Finalize quiz session XP and daily quests strictly from server-verified grading receipts."""
    _apply_cache_headers(response, is_public=False)
    receipt_key = f"quiz_receipt:{payload.session_id}"
    receipt = await store.get_batch(user_id, receipt_key)
    meta = dict(receipt.get("metadata") or {}) if receipt else {}

    verified_score = max(0, int(meta.get("score") or 0))
    verified_correct = max(0, int(meta.get("correct_count") or 0))
    verified_streak = max(0, int(meta.get("max_streak") or 0))
    verified_cat = str(meta.get("category") or "random")
    verified_qlen = max(1, int(meta.get("queue_length") or 1))
    had_failure = bool(meta.get("had_failure"))

    new_level = None
    new_xp = None
    if verified_score > 0:
        await store.record_verified_quest_progress(
            user_id=user_id,
            assigned_date=payload.assigned_date,
            category=verified_cat,
            correct_count=verified_correct,
            max_streak=verified_streak,
            queue_length=verified_qlen,
            session_id=payload.session_id,
            had_failure=had_failure,
        )
    await store.mark_quiz_session_completed(
        user_id=user_id,
        session_id=payload.session_id,
    )

    if receipt is not None:
        await store.delete_batch(user_id, receipt_key)

    return {
        "xp_saved": True,
        "verified_score": verified_score,
        "new_xp": new_xp,
        "new_level": new_level,
    }


@router.post("/kanji-batch")
async def submit_kanji_batch(
    response: Response,
    payload: KanjiBatchRequest,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Grade and record up to 3 Kanji/Kana answers in a single batched request (integer XP + 5q streak)."""
    _apply_cache_headers(response, is_public=False)
    clean_mk = (payload.mode_key or "").strip()
    cat, _lvl, _sub_type = _parse_mode_key(clean_mk)
    if cat not in ("kanji", "kana"):
        raise HTTPException(status_code=400, detail="kanji-batch is only supported for kanji/kana practice.")

    total_xp = 0
    latest_xp = None
    latest_level = None
    latest_streak = None
    stat_items: list[tuple[str, str, bool]] = []

    for item in payload.items[:KANJI_BATCH_MAX]:
        res, stat_entry = await _process_practice_item(
            store=store,
            background_tasks=background_tasks,
            user_id=user_id,
            session_id=payload.session_id,
            mode_key=clean_mk,
            category=cat,
            item_id=item.item_id,
            action="reveal" if item.action == "reveal" else "grade",
            is_srs_mode=False,
            reading_input=item.reading_input,
            meaning_input=item.meaning_input,
            skip_english=item.skip_english,
        )
        total_xp += int(res.get("earned_xp") or 0)
        if stat_entry:
            stat_items.append(stat_entry)
        if res.get("new_xp") is not None:
            latest_xp = res["new_xp"]
        if res.get("new_level") is not None:
            latest_level = res["new_level"]
        if res.get("new_streak") is not None:
            latest_streak = res["new_streak"]

    if stat_items:
        background_tasks.add_task(store.record_study_stats, user_id, stat_items)

    return {
        "processed": len(payload.items[:KANJI_BATCH_MAX]),
        "xp_awarded": total_xp,
        "new_xp": latest_xp,
        "new_level": latest_level,
        "new_streak": latest_streak,
    }


@router.post("/kanji-window")
async def fetch_kanji_answer_window(
    response: Response,
    payload: KanjiWindowRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    """Return obfuscated reveal/grading blobs for at most 3 owned Kanji/Kana cards at a time."""
    _apply_cache_headers(response, is_public=False)
    clean_mk = (payload.mode_key or "").strip()
    cat, lvl, _sub_type = _parse_mode_key(clean_mk)
    if cat not in ("kanji", "kana"):
        raise HTTPException(status_code=400, detail="kanji-window is only supported for kanji/kana practice.")

    direct_by_id = (
        get_deck_index(f"decks/{cat}_{lvl}.json")
        if lvl not in ("Random", "Global")
        else None
    )
    answers: dict[str, str] = {}
    for raw_id in payload.item_ids[:KANJI_BATCH_MAX]:
        qid = str(raw_id or "").strip()
        if not qid:
            continue
        await _assert_caller_owns_practice_item(store, user_id, clean_mk, qid, False)
        card = direct_by_id.get(qid) if direct_by_id is not None else _find_card_in_category_index(cat, qid)
        if card:
            answers[qid] = obfuscate_kanji_answer_blob(card, qid)

    return {"answers": answers}
