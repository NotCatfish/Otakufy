from __future__ import annotations

import json
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field, StrictInt

from src.config.security import get_optional_verified_user, verify_supabase_user
from src.services.batch_store import BaseBatchStore, get_batch_store
from src.services.data_loader import BoundedBytesCache, dumps_json_bytes, read_data_json, warm_data_files

router = APIRouter(prefix="/practice", tags=["practice"])

REPO_ROOT = Path(__file__).resolve().parents[3]
API_ROOT = Path(__file__).resolve().parents[2]
DECKS_DIR = API_ROOT / "data" / "decks"
DEMO_BANK_PATH = API_ROOT / "data" / "demo_bank.json"
LISTENING_PATH = (
    API_ROOT / "data" / "listening_questions.json"
    if (API_ROOT / "data" / "listening_questions.json").exists()
    else REPO_ROOT / "data_pipeline" / "json" / "listening_questions.json"
)

GUEST_DEMO_LIMIT = 30
MAX_ACTIVE_BATCH = 100
MIN_SECONDS_PER_CARD = 2.5
SWITCH_COOLDOWN_SECONDS = 30 * 60

VALID_CATEGORIES = ("kanji", "vocabulary", "grammar", "comprehension", "listening", "all")
VALID_LEVELS = ("N5", "N4", "N3", "N2", "N1", "Random", "Global")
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

_DECK_CACHE: dict[str, list[dict]] = {}
_DEMO_BANK_CACHE: Optional[dict] = None
_META_SUMMARY_CACHE: Optional[dict] = None
_GUEST_DEMO_BYTES_CACHE = BoundedBytesCache(maxsize=128)
_GUEST_META_BYTES_CACHE: Optional[bytes] = None
PUBLIC_CACHE_HEADERS = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
    "CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
    "Vary": "Authorization",
}


def _build_meta_summary() -> dict:
    global _META_SUMMARY_CACHE
    if _META_SUMMARY_CACHE is not None:
        return _META_SUMMARY_CACHE

    warm_data_files()
    demo_bank = _load_demo_bank()
    full_counts: dict[str, int] = {}
    demo_counts: dict[str, int] = {}
    category_totals: dict[str, int] = {}

    for cat in VALID_CATEGORIES:
        for lvl in VALID_LEVELS:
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

    _META_SUMMARY_CACHE = {
        "full_counts": full_counts,
        "demo_counts": demo_counts,
        "category_totals": category_totals,
    }
    return _META_SUMMARY_CACHE


def preload_practice_caches() -> None:
    """Warm deck/demo caches and precomputed metadata summary at process startup."""
    _build_meta_summary()


def _apply_cache_headers(response: Response, is_public: bool) -> None:
    response.headers["Vary"] = "Authorization"
    if is_public:
        response.headers["Cache-Control"] = "public, s-maxage=300, stale-while-revalidate=86400"
    else:
        response.headers["Cache-Control"] = "private, no-store"


def _build_guest_demo_payload(cat: str, lvl: str, sub_type: Optional[str], requested: int) -> dict:
    if requested > GUEST_DEMO_LIMIT:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "GUEST_LIMIT",
                "limit": GUEST_DEMO_LIMIT,
                "requested": requested,
                "message": "Guest demo is limited to 30 cards per module. Sign in to unlock full decks.",
            },
        )
    demo_bank = _load_demo_bank()
    demo_pool = _get_demo_practice_items(demo_bank, cat, lvl)
    if sub_type and sub_type.lower() not in ("random", "all"):
        st = sub_type.lower()
        demo_pool = [r for r in demo_pool if (r.get("question_type") or "").lower() == st]
    full_total = len(_load_practice_pool(cat, lvl, sub_type))
    cards = demo_pool[: min(requested, GUEST_DEMO_LIMIT)]
    return {
        "mode": "guest_demo",
        "mode_key": _build_mode_key(cat, lvl, sub_type),
        "cards": cards,
        "active_ids": [str(c["id"]) for c in cards if c.get("id") is not None],
        "total_in_pool": full_total,
        "full_total_in_pool": full_total,
        "demo_pool_count": len(demo_pool),
        "active_count": len(cards),
        "is_rolling": False,
    }


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _parse_iso(ts: str) -> datetime:
    cleaned = (ts or "").strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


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
    if raw.lower() == "random":
        return "Random"
    if raw.lower() == "global":
        return "Global"
    return "N5"


def _load_demo_bank() -> dict:
    global _DEMO_BANK_CACHE
    if _DEMO_BANK_CACHE is None:
        data = read_data_json("demo_bank.json")
        if data is not None:
            _DEMO_BANK_CACHE = data
        else:
            _DEMO_BANK_CACHE = {"demo_limit": GUEST_DEMO_LIMIT, "practice": {}, "demo_exams": {}}
    return _DEMO_BANK_CACHE


def _load_json_cached(key: str, rel_path: str) -> list[dict]:
    if key not in _DECK_CACHE:
        _DECK_CACHE[key] = read_data_json(rel_path, default=[]) or []
    return _DECK_CACHE[key]


def _load_practice_pool(category: str, level: str, sub_type: Optional[str] = None) -> list[dict]:
    cat = _normalize_category(category)
    lvl = _normalize_level(level)
    levels_to_load = ("N5", "N4", "N3", "N2", "N1") if lvl in ("Random", "Global") else (lvl,)

    if cat == "all":
        items: list[dict] = []
        for sub_cat in ("kanji", "vocabulary", "grammar", "comprehension", "listening"):
            items.extend(_load_practice_pool(sub_cat, lvl, sub_type=None))
        return items

    if cat == "listening":
        all_rows = _load_json_cached("listening_all", "listening_questions.json")
        if lvl not in ("Random", "Global"):
            items = [r for r in all_rows if r.get("jlpt_level") == lvl]
        else:
            items = list(all_rows)
    else:
        items = []
        for l_code in levels_to_load:
            rows = _load_json_cached(f"{cat}_{l_code}", f"decks/{cat}_{l_code}.json")
            items.extend(rows)

    if sub_type and sub_type.lower() not in ("random", "all"):
        st = sub_type.lower()
        items = [r for r in items if (r.get("question_type") or "").lower() == st]

    return items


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


def _index_by_id(pool: list[dict]) -> dict[str, dict]:
    return {str(item["id"]): item for item in pool if item.get("id") is not None}


def _pick_unseen_ids(
    pool: list[dict],
    count: int,
    seen_ids: list[str],
    exclude_ids: Optional[set[str]] = None,
) -> tuple[list[str], list[str]]:
    pool_ids = [str(item["id"]) for item in pool if item.get("id") is not None]
    if not pool_ids or count <= 0:
        return [], list(seen_ids)

    excluded = set(exclude_ids or set())
    seen_set = set(str(x) for x in seen_ids)
    candidates = [qid for qid in pool_ids if qid not in seen_set and qid not in excluded]

    new_seen = list(seen_ids)
    if len(candidates) >= count:
        picked = random.sample(candidates, count)
        return picked, new_seen

    picked = list(candidates)
    random.shuffle(picked)
    remaining_needed = count - len(picked)
    # Pool exhausted: wrap around using unseen-in-new-cycle items, excluding active/picked
    cycle_exclude = excluded | set(picked)
    wrap_candidates = [qid for qid in pool_ids if qid not in cycle_exclude]
    if wrap_candidates:
        extra = random.sample(wrap_candidates, min(remaining_needed, len(wrap_candidates)))
        picked.extend(extra)
    # Reset seen history to only what is currently active/picked in the new cycle
    return picked, []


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
    demo_bank = _load_demo_bank()
    if category and level:
        cat = _normalize_category(category)
        lvl = _normalize_level(level)
        norm_sub_type = _normalize_sub_type(sub_type)
        full_count = len(_load_practice_pool(cat, lvl, norm_sub_type))
        demo_items = _get_demo_practice_items(demo_bank, cat, lvl)
        if norm_sub_type and norm_sub_type not in ("random", "all"):
            demo_items = [r for r in demo_items if (r.get("question_type") or "").lower() == norm_sub_type]
        demo_count = len(demo_items)
        return {
            "mode": "guest_demo" if user_id is None else "signed_in_sticky",
            "limit": GUEST_DEMO_LIMIT if user_id is None else MAX_ACTIVE_BATCH,
            "count": demo_count if user_id is None else full_count,
            "full_count": full_count,
            "demo_count": demo_count,
        }

    summary = _build_meta_summary()
    full_counts = summary["full_counts"]
    demo_counts = summary["demo_counts"]
    category_totals = summary["category_totals"]
    counts = demo_counts if user_id is None else full_counts

    if user_id is None:
        global _GUEST_META_BYTES_CACHE
        if _GUEST_META_BYTES_CACHE is None:
            _GUEST_META_BYTES_CACHE = dumps_json_bytes(
                {
                    "mode": "guest_demo",
                    "limit": GUEST_DEMO_LIMIT,
                    "counts": demo_counts,
                    "full_counts": full_counts,
                    "demo_counts": demo_counts,
                    "category_totals": category_totals,
                }
            )
        return Response(content=_GUEST_META_BYTES_CACHE, media_type="application/json", headers=PUBLIC_CACHE_HEADERS)

    return {
        "mode": "signed_in_sticky",
        "limit": MAX_ACTIVE_BATCH,
        "counts": counts,
        "full_counts": full_counts,
        "demo_counts": demo_counts,
        "category_totals": category_totals,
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
    requested = int(amount) if amount is not None else GUEST_DEMO_LIMIT
    if requested <= 0:
        raise HTTPException(status_code=400, detail="Requested card amount must be positive.")
    if user_id is None and requested <= GUEST_DEMO_LIMIT:
        cache_key = (cat, lvl, norm_sub_type, requested)
        cached = _GUEST_DEMO_BYTES_CACHE.get(cache_key)
        if cached is None:
            cached = dumps_json_bytes(_build_guest_demo_payload(cat, lvl, norm_sub_type, requested))
            _GUEST_DEMO_BYTES_CACHE.set(cache_key, cached)
        return Response(content=cached, media_type="application/json", headers=PUBLIC_CACHE_HEADERS)
    _apply_cache_headers(response, is_public=(user_id is None))
    return _build_guest_demo_payload(cat, lvl, norm_sub_type, requested)


class PracticeSessionRequest(BaseModel):
    category: Optional[str] = "kanji"
    level: Optional[str] = "N5"
    sub_type: Optional[str] = None
    amount: Optional[StrictInt] = Field(default=None, gt=0, le=500)


class PracticeAdvanceRequest(BaseModel):
    mode_key: str
    completed_ids: list[str] = Field(default_factory=list, max_length=200)


class PracticeSwitchRequest(BaseModel):
    mode_key: str
    amount: Optional[StrictInt] = Field(default=None, gt=0, le=500)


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
    requested = payload.amount if payload.amount is not None else (GUEST_DEMO_LIMIT if user_id is None else MAX_ACTIVE_BATCH)

    mode_key = _build_mode_key(cat, lvl, sub_type)

    if user_id is None:
        return _build_guest_demo_payload(cat, lvl, sub_type, requested)

    pool = _load_practice_pool(cat, lvl, sub_type)
    by_id = _index_by_id(pool)
    existing = await store.get_batch(user_id, mode_key)

    if existing and existing.get("active_ids"):
        active_ids = [str(qid) for qid in existing["active_ids"] if str(qid) in by_id]
        if active_ids:
            cards = [by_id[qid] for qid in active_ids]
            return {
                "mode": "signed_in_sticky",
                "mode_key": mode_key,
                "cards": cards,
                "active_ids": active_ids,
                "total_in_pool": len(pool),
                "seen_count": len(existing.get("seen_ids") or []),
                "batch_issued_at": existing.get("batch_issued_at"),
                "is_rolling": requested > MAX_ACTIVE_BATCH,
                "requested_amount": requested,
                "resumed": True,
            }

    target_size = min(requested, MAX_ACTIVE_BATCH, len(pool))
    prior_seen = list(existing.get("seen_ids") or []) if existing else []
    active_ids, next_seen = _pick_unseen_ids(pool, target_size, prior_seen)
    now_iso = _now_utc().isoformat()
    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=active_ids,
        seen_ids=next_seen,
        batch_issued_at=now_iso,
        metadata={"requested_amount": requested},
    )
    cards = [by_id[qid] for qid in active_ids if qid in by_id]
    return {
        "mode": "signed_in_sticky",
        "mode_key": mode_key,
        "cards": cards,
        "active_ids": active_ids,
        "total_in_pool": len(pool),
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
    completed_raw = payload.completed_ids

    cat, lvl, sub_type = _parse_mode_key(mode_key)
    row = await store.get_batch(user_id, mode_key)
    if not row:
        raise HTTPException(status_code=404, detail="No active batch found for this mode.")

    pool = _load_practice_pool(cat, lvl, sub_type)
    by_id = _index_by_id(pool)
    current_active = [str(qid) for qid in (row.get("active_ids") or [])]
    active_set = set(current_active)

    popped_ids: list[str] = []
    popped_set: set[str] = set()
    for qid in completed_raw:
        s_id = str(qid)
        if s_id in active_set and s_id not in popped_set:
            popped_ids.append(s_id)
            popped_set.add(s_id)

    k = len(popped_ids)
    if k == 0:
        cards = [by_id[qid] for qid in current_active if qid in by_id]
        return {
            "mode_key": mode_key,
            "cards": cards,
            "active_ids": current_active,
            "popped_count": 0,
            "added_count": 0,
            "total_in_pool": len(pool),
        }

    claim = await store.claim_practice_advance_slot(
        user_id=user_id,
        mode_key=mode_key,
        completed_count=k,
        pace_seconds=MIN_SECONDS_PER_CARD,
    )
    status = claim.get("status")
    if status == "NOT_FOUND":
        raise HTTPException(status_code=404, detail="No active batch found for this mode.")
    if status == "PACE_LIMIT":
        wait_seconds = claim.get("wait_seconds", 0)
        raise HTTPException(
            status_code=429,
            detail={
                "code": "PACE_LIMIT",
                "wait_seconds": wait_seconds,
                "message": f"Pace limit: wait {wait_seconds}s before advancing {k} cards.",
            },
        )

    locked_active = [str(qid) for qid in (claim.get("active_ids") or current_active)]
    locked_seen = [str(x) for x in (claim.get("seen_ids") or row.get("seen_ids") or [])]
    remaining_active = [qid for qid in locked_active if qid not in popped_set]
    seen_ids = list(dict.fromkeys(locked_seen + popped_ids))

    slots_to_fill = min(k, max(0, MAX_ACTIVE_BATCH - len(remaining_active)))
    new_ids, next_seen = _pick_unseen_ids(
        pool,
        slots_to_fill,
        seen_ids,
        exclude_ids=set(remaining_active),
    )
    new_active = (remaining_active + new_ids)[:MAX_ACTIVE_BATCH]
    now_iso = claim.get("batch_issued_at") or _now_utc().isoformat()

    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=new_active,
        seen_ids=next_seen,
        batch_issued_at=now_iso,
        metadata=claim.get("metadata") or row.get("metadata") or {},
    )
    cards = [by_id[qid] for qid in new_active if qid in by_id]
    return {
        "mode_key": mode_key,
        "cards": cards,
        "active_ids": new_active,
        "popped_count": k,
        "added_count": len(new_ids),
        "total_in_pool": len(pool),
        "seen_count": len(next_seen),
        "batch_issued_at": now_iso,
    }


@router.post("/switch")
async def switch_practice_batch(
    payload: PracticeSwitchRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    mode_key = payload.mode_key or ""
    cat, lvl, sub_type = _parse_mode_key(mode_key)
    requested = payload.amount if payload.amount is not None else MAX_ACTIVE_BATCH

    claim = await store.claim_switch_pass_slot(
        user_id=user_id,
        cooldown_seconds=SWITCH_COOLDOWN_SECONDS,
    )
    if claim.get("status") == "SWITCH_COOLDOWN":
        remaining = int(claim.get("remaining_seconds", 0))
        raise HTTPException(
            status_code=429,
            detail={
                "code": "SWITCH_COOLDOWN",
                "remaining_seconds": remaining,
                "message": f"Free switch pass is on cooldown. Try again in {remaining}s.",
            },
        )

    pool = _load_practice_pool(cat, lvl, sub_type)
    by_id = _index_by_id(pool)
    existing = await store.get_batch(user_id, mode_key)
    prior_active = set(str(x) for x in (existing.get("active_ids") or [])) if existing else set()
    prior_seen = list(existing.get("seen_ids") or []) if existing else []

    target_size = min(requested, MAX_ACTIVE_BATCH, len(pool))
    new_ids, next_seen = _pick_unseen_ids(pool, target_size, prior_seen, exclude_ids=prior_active)
    if len(new_ids) < target_size and prior_active:
        extra_needed = target_size - len(new_ids)
        fallback_pool = [qid for qid in prior_active if qid not in set(new_ids)]
        new_ids.extend(fallback_pool[:extra_needed])

    now_iso = claim.get("last_free_switch_at") or _now_utc().isoformat()
    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=new_ids,
        seen_ids=next_seen,
        batch_issued_at=now_iso,
        metadata={"requested_amount": requested},
    )
    cards = [by_id[qid] for qid in new_ids if qid in by_id]
    return {
        "mode": "signed_in_sticky",
        "mode_key": mode_key,
        "cards": cards,
        "active_ids": new_ids,
        "total_in_pool": len(pool),
        "switched": True,
        "next_free_switch_in_seconds": SWITCH_COOLDOWN_SECONDS,
        "batch_issued_at": now_iso,
    }
