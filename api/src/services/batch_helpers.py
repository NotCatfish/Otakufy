"""Shared cache headers, demo-bank loader, and sticky batch-advance helpers for routers."""
from __future__ import annotations

from datetime import datetime, timezone
import random
from typing import Callable, Optional

from fastapi import HTTPException, Response

from src.services.batch_store import BaseBatchStore
from src.services.data_loader import read_data_json
from src.services.practice_grader import strip_practice_card_answers

PUBLIC_CACHE_HEADERS = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
    "CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
    "Vary": "Authorization",
}


def apply_cache_headers(response: Response, is_public: bool) -> None:
    response.headers["Vary"] = "Authorization"
    if is_public:
        response.headers["Cache-Control"] = "public, s-maxage=300, stale-while-revalidate=86400"
    else:
        response.headers["Cache-Control"] = "private, no-store"


def index_by_id(pool: list[dict]) -> dict[str, dict]:
    return {str(item["id"]): item for item in pool if item.get("id") is not None}


def pick_unseen_ids(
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
    cycle_exclude = excluded | set(picked)
    wrap_candidates = [qid for qid in pool_ids if qid not in cycle_exclude]
    if wrap_candidates:
        extra = random.sample(wrap_candidates, min(remaining_needed, len(wrap_candidates)))
        picked.extend(extra)
    return picked, []


def load_demo_bank_data(default_limit: int = 30) -> dict:
    data = read_data_json("demo_bank.json")
    if data is not None:
        return data
    return {"demo_limit": default_limit, "practice": {}, "demo_exams": {}}


async def advance_sticky_batch(
    *,
    store: BaseBatchStore,
    user_id: str,
    mode_key: str,
    completed_ids: list[str],
    pool: list[dict],
    max_active: int,
    pace_seconds: float,
    not_found_detail: str,
    clear_revealed_taint: bool = False,
    strip_card: Callable[[dict], dict] = strip_practice_card_answers,
) -> dict:
    """Shared sticky rolling-batch advance flow for practice and listening routers."""
    row = await store.get_batch(user_id, mode_key)
    if not row:
        raise HTTPException(status_code=404, detail=not_found_detail)

    by_id = index_by_id(pool)
    current_active = [str(qid) for qid in (row.get("active_ids") or [])]
    active_set = set(current_active)

    popped_ids: list[str] = []
    popped_set: set[str] = set()
    for qid in completed_ids:
        s_id = str(qid)
        if s_id in active_set and s_id not in popped_set:
            popped_ids.append(s_id)
            popped_set.add(s_id)

    k = len(popped_ids)
    if k == 0:
        return {
            "mode_key": mode_key,
            "cards": [strip_card(by_id[qid]) for qid in current_active if qid in by_id],
            "active_ids": current_active,
            "popped_count": 0,
            "added_count": 0,
            "total_in_pool": len(pool),
        }

    claim = await store.claim_practice_advance_slot(
        user_id=user_id,
        mode_key=mode_key,
        completed_count=k,
        pace_seconds=pace_seconds,
    )
    status = claim.get("status")
    if status == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=not_found_detail)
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

    slots_to_fill = min(k, max(0, max_active - len(remaining_active)))
    new_ids, next_seen = pick_unseen_ids(
        pool,
        slots_to_fill,
        seen_ids,
        exclude_ids=set(remaining_active),
    )
    new_active = (remaining_active + new_ids)[:max_active]
    now_iso = claim.get("batch_issued_at") or datetime.now(timezone.utc).isoformat()
    meta = dict(claim.get("metadata") or row.get("metadata") or {})
    if clear_revealed_taint and meta.get("revealed_ids"):
        meta["revealed_ids"] = [
            rid
            for rid in meta["revealed_ids"]
            if str(rid) not in popped_set and not any(str(rid).startswith(f"{pid}_") for pid in popped_set)
        ]

    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=new_active,
        seen_ids=next_seen,
        batch_issued_at=now_iso,
        metadata=meta,
    )
    return {
        "mode_key": mode_key,
        "cards": [strip_card(by_id[qid]) for qid in new_active if qid in by_id],
        "active_ids": new_active,
        "popped_count": k,
        "added_count": len(new_ids),
        "total_in_pool": len(pool),
        "seen_count": len(next_seen),
        "batch_issued_at": now_iso,
    }
