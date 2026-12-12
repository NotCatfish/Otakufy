import asyncio
from contextvars import ContextVar
import hashlib
import random
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from src.config.security import (
    enforce_session_init_quota,
    get_current_user_is_admin,
    get_optional_verified_user,
    verify_supabase_user,
)
from src.services.batch_helpers import PUBLIC_CACHE_HEADERS, load_demo_bank_data, pick_unseen_ids
from src.services.batch_store import BaseBatchStore, InMemoryBatchStore, get_batch_store
from src.services.data_loader import BoundedBytesCache, dumps_json_bytes, get_deck, loads_json_bytes, read_data_json

router = APIRouter(prefix="/mock-exam", tags=["mock-exam"])

REPO_ROOT = Path(__file__).resolve().parents[3]
JSON_DIR = REPO_ROOT / "data_pipeline" / "json"

_DEMO_BANK_CACHE: Optional[dict] = None
_GUEST_DEMO_EXAM_BYTES = BoundedBytesCache(maxsize=32)


def _load_demo_exams() -> dict:
    global _DEMO_BANK_CACHE
    if _DEMO_BANK_CACHE is None:
        _DEMO_BANK_CACHE = load_demo_bank_data(30)
    return _DEMO_BANK_CACHE.get("demo_exams") or {}

_INDEX_CACHE: dict[str, dict] = {}

EXAM_CONFIG = {
    "N1": {"part1_min": 110, "part2_min": 55, "break_min": 20, "pass_total": 100, "mode": "3sec", "lang_min": 19, "read_min": 19, "listen_min": 19, "include_writing": False},
    "N2": {"part1_min": 105, "part2_min": 50, "break_min": 20, "pass_total": 90,  "mode": "3sec", "lang_min": 19, "read_min": 19, "listen_min": 19, "include_writing": False},
    "N3": {"part1_min": 100, "part2_min": 40, "break_min": 15, "pass_total": 95,  "mode": "3sec", "lang_min": 19, "read_min": 19, "listen_min": 19, "include_writing": True},
    "N4": {"part1_min": 80,  "part2_min": 35, "break_min": 15, "pass_total": 90,  "mode": "2sec", "lang_read_min": 38, "listen_min": 19, "include_writing": True},
    "N5": {"part1_min": 70,  "part2_min": 30, "break_min": 15, "pass_total": 80,  "mode": "2sec", "lang_read_min": 38, "listen_min": 19, "include_writing": True},
    "Random": {"part1_min": 90, "part2_min": 40, "break_min": 15, "pass_total": 95, "mode": "3sec", "lang_min": 19, "read_min": 19, "listen_min": 19, "include_writing": True},
}


def _load_file(filename: str) -> list[dict]:
    if filename not in _INDEX_CACHE:
        if filename == "listening_questions.json":
            rows = get_deck("listening_questions.json")
        else:
            direct_rows = read_data_json(filename)
            if direct_rows is not None:
                rows = direct_rows
            else:
                pipeline_path = JSON_DIR / filename
                if pipeline_path.exists():
                    rows = loads_json_bytes(pipeline_path.read_bytes())
                else:
                    deck_prefix = filename.replace("_questions.json", "")
                    rows = []
                    for lvl in ("N5", "N4", "N3", "N2", "N1"):
                        shard_rows = get_deck(f"decks/{deck_prefix}_{lvl}.json")
                        if shard_rows:
                            rows.extend(shard_rows)

        by_level: dict[str, list[dict]] = {}
        by_qtype: dict[str, list[dict]] = {}
        by_level_qtype: dict[tuple[str, str], list[dict]] = {}
        by_id: dict[str, dict] = {}
        for r in rows:
            qid = r.get("id")
            if qid:
                by_id[qid] = r
            rlvl = r.get("jlpt_level") or ""
            rqtype = r.get("question_type") or ""
            by_level.setdefault(rlvl, []).append(r)
            by_qtype.setdefault(rqtype, []).append(r)
            by_level_qtype.setdefault((rlvl, rqtype), []).append(r)

        _INDEX_CACHE[filename] = {
            "all": rows,
            "by_level": by_level,
            "by_qtype": by_qtype,
            "by_level_qtype": by_level_qtype,
            "by_id": by_id,
        }
    return _INDEX_CACHE[filename]["all"]


def _get_index(filename: str) -> dict:
    if filename not in _INDEX_CACHE:
        _load_file(filename)
    return _INDEX_CACHE[filename]


def _get_pool(filename: str, level: str, qtype: Optional[str] = None) -> list[dict]:
    if (
        filename not in _INDEX_CACHE
        and level in ("N5", "N4", "N3", "N2", "N1")
        and filename in ("vocabulary_questions.json", "grammar_questions.json", "comprehension_questions.json")
    ):
        deck_prefix = filename.replace("_questions.json", "")
        shard = get_deck(f"decks/{deck_prefix}_{level}.json")
        if qtype is None:
            return shard
        return [r for r in shard if (r.get("question_type") or "") == qtype]

    idx = _get_index(filename)
    if level == "Random":
        return idx.get("all", []) if qtype is None else idx.get("by_qtype", {}).get(qtype, [])
    if qtype is None:
        return idx.get("by_level", {}).get(level, [])
    return idx.get("by_level_qtype", {}).get((level, qtype), [])


def _sample(items: list[dict], k: int) -> list[dict]:
    if len(items) <= k:
        copy = list(items)
        random.shuffle(copy)
        return copy
    return random.sample(items, k)


def _format_mcq(row: dict, section: str) -> dict:
    opts = row.get("options") or []
    if isinstance(opts, str):
        opts = loads_json_bytes(opts)
    shuffled_opts = list(opts)
    random.shuffle(shuffled_opts)
    return {
        "id": row["id"],
        "section": section,
        "question_type": row.get("question_type"),
        "jlpt_level": row.get("jlpt_level"),
        "target_word": row.get("target_word"),
        "question_text": row.get("question_text"),
        "options": shuffled_opts,
        "correct_answer": row.get("correct_answer"),
    }


_ACTIVE_POOL_FILTER: ContextVar[Optional[dict[str, set[str]]]] = ContextVar("_ACTIVE_POOL_FILTER", default=None)
MAX_SECTION_STICKY_POOL = 100

LISTENING_TARGETS_BY_LEVEL = {
    "N1": [("task_comprehension", 6), ("key_point", 7), ("outline", 6), ("quick_response", 14), ("integrated", 4)],
    "N2": [("task_comprehension", 5), ("key_point", 6), ("outline", 5), ("quick_response", 12), ("integrated", 4)],
    "N3": [("task_comprehension", 6), ("key_point", 6), ("outline", 3), ("utterance", 4), ("quick_response", 9)],
    "N4": [("task_comprehension", 8), ("key_point", 7), ("utterance", 5), ("quick_response", 8)],
    "N5": [("task_comprehension", 7), ("key_point", 6), ("utterance", 5), ("quick_response", 6)],
    "Random": [("task_comprehension", 5), ("key_point", 6), ("outline", 5), ("utterance", 3), ("quick_response", 10), ("integrated", 3)],
}


def _section_pool_specs(lvl: str) -> list[tuple[str, str, Optional[str], int]]:
    """Return (mode_key, filename, qtype_or_none, exam_count) for every section in lvl."""
    cfg = EXAM_CONFIG[lvl]
    specs: list[tuple[str, str, Optional[str], int]] = []
    vocab_targets = [("kanji_reading", 6), ("paraphrase", 6), ("usage", 6)]
    if cfg["include_writing"]:
        vocab_targets.insert(1, ("kanji_writing", 6))
    for qtype, count in vocab_targets:
        specs.append((f"vocabulary:{lvl}:{qtype}", "vocabulary_questions.json", qtype, count))

    grammar_fitb_count = 17 if lvl in ("N1", "N2") else 10
    for qtype, count in [("fill_in_the_blank", grammar_fitb_count), ("scramble", 5)]:
        specs.append((f"grammar:{lvl}:{qtype}", "grammar_questions.json", qtype, count))

    reading_passage_count = 6 if lvl in ("N1", "N2") else 4
    specs.append((f"comprehension:{lvl}", "comprehension_questions.json", None, reading_passage_count))

    for qtype, count in LISTENING_TARGETS_BY_LEVEL.get(lvl, LISTENING_TARGETS_BY_LEVEL["N5"]):
        specs.append((f"listening:{lvl}:{qtype}", "listening_questions.json", qtype, count))
    return specs


def _filter_by_active_ids(pool: list[dict], mode_key: str, pool_filter: Optional[dict[str, set[str]]]) -> list[dict]:
    if not pool_filter:
        return pool
    allowed = pool_filter.get(mode_key)
    if not allowed:
        return pool
    filtered = [r for r in pool if str(r.get("id")) in allowed]
    return filtered or pool


def _build_exam_payload(lvl: str, exam_mode: str = "flexible") -> dict:
    cfg = EXAM_CONFIG[lvl]
    pool_filter = _ACTIVE_POOL_FILTER.get()

    # Part 1: Written (Vocabulary -> Grammar -> Reading Comprehension) using O(1) pre-indexed buckets
    part1_vocab = []
    vocab_targets = [("kanji_reading", 6), ("paraphrase", 6), ("usage", 6)]
    if cfg["include_writing"]:
        vocab_targets.insert(1, ("kanji_writing", 6))
    for qtype, count in vocab_targets:
        pool = _filter_by_active_ids(_get_pool("vocabulary_questions.json", lvl, qtype), f"vocabulary:{lvl}:{qtype}", pool_filter)
        part1_vocab.extend(_format_mcq(r, "vocabulary") for r in _sample(pool, count))

    part1_grammar = []
    grammar_fitb_count = 17 if lvl in ("N1", "N2") else 10
    for qtype, count in [("fill_in_the_blank", grammar_fitb_count), ("scramble", 5)]:
        pool = _filter_by_active_ids(_get_pool("grammar_questions.json", lvl, qtype), f"grammar:{lvl}:{qtype}", pool_filter)
        part1_grammar.extend(_format_mcq(r, "grammar") for r in _sample(pool, count))

    part1_reading = []
    reading_passage_count = 6 if lvl in ("N1", "N2") else 4
    comp_pool = _filter_by_active_ids(_get_pool("comprehension_questions.json", lvl), f"comprehension:{lvl}", pool_filter)
    sampled_passages = _sample(comp_pool, reading_passage_count)
    for row in sampled_passages:
        sub_q = row.get("options") or {}
        sub_a = row.get("correct_answer") or {}
        if isinstance(sub_q, str):
            sub_q = loads_json_bytes(sub_q)
        if isinstance(sub_a, str):
            sub_a = loads_json_bytes(sub_a)
        for key in sub_q:
            q_obj = sub_q[key]
            opts = list(q_obj.get("options") or [])
            random.shuffle(opts)
            part1_reading.append({
                "id": f"{row['id']}_{key}",
                "passage_id": row["id"],
                "section": "reading",
                "question_type": "comprehension",
                "jlpt_level": row.get("jlpt_level"),
                "title": row.get("target_word"),
                "passage": row.get("question_text"),
                "question_text": q_obj.get("text"),
                "options": opts,
                "correct_answer": sub_a.get(key),
            })

    # Part 2: Listening (ordered by official JLPT Mondai sequence & counts)
    sampled_listen = []
    for qtype, count in LISTENING_TARGETS_BY_LEVEL.get(lvl, LISTENING_TARGETS_BY_LEVEL["N5"]):
        pool = _filter_by_active_ids(_get_pool("listening_questions.json", lvl, qtype), f"listening:{lvl}:{qtype}", pool_filter)
        sampled_listen.extend(_sample(pool, count))
    part2_listening = []
    for row in sampled_listen:
        opts = list(row.get("options") or [])
        if not row.get("hide_options_until_reveal"):
            random.shuffle(opts)
        part2_listening.append({
            "id": row["id"],
            "section": "listening",
            "question_type": row.get("question_type"),
            "jlpt_level": row.get("jlpt_level"),
            "options": opts,
            "correct_answer": row.get("answer"),
            "hide_options_until_reveal": bool(row.get("hide_options_until_reveal")),
            "audio_url": f"/api/listening/audio/{row['id']}",
        })

    exam_id = str(uuid.uuid4())
    p1_questions = part1_vocab + part1_grammar + part1_reading
    hash_input = exam_id + ":" + ",".join(q["id"] for q in p1_questions + part2_listening)
    exam_hash = hashlib.sha256(hash_input.encode("utf-8")).hexdigest()[:16]

    return {
        "exam_id": exam_id,
        "exam_hash": exam_hash,
        "level": lvl,
        "exam_mode": exam_mode,
        "config": cfg,
        "part1": {
            "title": "Part 1: Written (Language Knowledge & Reading)",
            "time_limit_seconds": cfg["part1_min"] * 60,
            "questions": p1_questions,
        },
        "part2": {
            "title": "Part 2: Listening Comprehension",
            "time_limit_seconds": cfg["part2_min"] * 60,
            "questions": part2_listening,
        },
    }


MOCK_EXAM_COOLDOWN_SECONDS = 600


def _strip_exam_answers(exam_payload: dict) -> dict:
    """Return a copy of exam_payload with correct_answer removed from all questions."""
    stripped = dict(exam_payload)
    for part_key in ("part1", "part2"):
        part_obj = exam_payload.get(part_key)
        if isinstance(part_obj, dict):
            questions = part_obj.get("questions") or []
            stripped[part_key] = {
                **part_obj,
                "questions": [{k: v for k, v in q.items() if k != "correct_answer"} for q in questions],
            }
    return stripped


def _grade_exam_answers(
    exam_payload: dict,
    answers_map: dict[str, str],
    include_p1: bool,
    include_p2: bool,
    partial_answered_only: bool = False,
) -> tuple[dict[str, str], dict]:
    """Compute authoritative correct_answers (for submitted parts) and JLPT-scaled scorecard."""
    cfg = exam_payload.get("config") or {}
    p1 = (exam_payload.get("part1") or {}).get("questions") or []
    p2 = (exam_payload.get("part2") or {}).get("questions") or []

    correct_answers: dict[str, str] = {}
    if include_p1:
        for q in p1:
            qid = str(q.get("id")) if q.get("id") is not None else None
            if qid is not None and q.get("correct_answer") is not None:
                if not partial_answered_only or str(answers_map.get(qid) or "").strip():
                    correct_answers[qid] = q["correct_answer"]
    if include_p2:
        for q in p2:
            qid = str(q.get("id")) if q.get("id") is not None else None
            if qid is not None and q.get("correct_answer") is not None:
                if not partial_answered_only or str(answers_map.get(qid) or "").strip():
                    correct_answers[qid] = q["correct_answer"]

    def _stats(qs: list[dict]) -> dict[str, int]:
        total = len(qs)
        correct = sum(
            1 for q in qs if answers_map.get(str(q.get("id"))) and answers_map.get(str(q.get("id"))) == q.get("correct_answer")
        )
        return {"correct": correct, "total": total}

    def _scale(raw: dict[str, int], max_pts: int) -> int:
        return round((raw["correct"] / raw["total"]) * max_pts) if raw["total"] > 0 else 0

    lang_qs = [q for q in p1 if q.get("section") in ("vocabulary", "grammar")]
    read_qs = [q for q in p1 if q.get("section") == "reading"]
    lang_raw = _stats(lang_qs)
    read_raw = _stats(read_qs)
    listen_raw = _stats(p2)

    if cfg.get("mode") == "2sec":
        combined_raw = {"correct": lang_raw["correct"] + read_raw["correct"], "total": lang_raw["total"] + read_raw["total"]}
        lang_read_score = _scale(combined_raw, 120)
        listen_score = _scale(listen_raw, 60)
        total_score = lang_read_score + listen_score
        passed = (
            total_score >= cfg.get("pass_total", 80)
            and lang_read_score >= cfg.get("lang_read_min", 38)
            and listen_score >= cfg.get("listen_min", 19)
        )
        scorecard = {
            "mode": "2sec",
            "totalScore": total_score,
            "passTotal": cfg.get("pass_total", 80),
            "passed": passed,
            "sections": [
                {"label": "Language Knowledge & Reading", "score": lang_read_score, "max": 120, "min": cfg.get("lang_read_min", 38), "raw": combined_raw},
                {"label": "Listening", "score": listen_score, "max": 60, "min": cfg.get("listen_min", 19), "raw": listen_raw},
            ],
        }
    else:
        lang_score = _scale(lang_raw, 60)
        read_score = _scale(read_raw, 60)
        listen_score = _scale(listen_raw, 60)
        total_score = lang_score + read_score + listen_score
        passed = (
            total_score >= cfg.get("pass_total", 100)
            and lang_score >= cfg.get("lang_min", 19)
            and read_score >= cfg.get("read_min", 19)
            and listen_score >= cfg.get("listen_min", 19)
        )
        scorecard = {
            "mode": "3sec",
            "totalScore": total_score,
            "passTotal": cfg.get("pass_total", 100),
            "passed": passed,
            "sections": [
                {"label": "Language Knowledge (Vocab & Grammar)", "score": lang_score, "max": 60, "min": cfg.get("lang_min", 19), "raw": lang_raw},
                {"label": "Reading Comprehension", "score": read_score, "max": 60, "min": cfg.get("read_min", 19), "raw": read_raw},
                {"label": "Listening Comprehension", "score": listen_score, "max": 60, "min": cfg.get("listen_min", 19), "raw": listen_raw},
            ],
        }
    return correct_answers, scorecard


async def _ensure_sticky_section_pools(user_id: str, store: BaseBatchStore, lvl: str) -> dict[str, set[str]]:
    """Ensure every section pool for lvl exists in user_active_batches (up to 100 sticky cards)."""
    specs = _section_pool_specs(lvl)
    rows = await asyncio.gather(*(store.get_batch(user_id, mk) for mk, _, _, _ in specs))
    pool_filter: dict[str, set[str]] = {}
    upsert_tasks = []
    now_iso = datetime.now(timezone.utc).isoformat()
    for (mk, filename, qtype, _), row in zip(specs, rows):
        pool = _get_pool(filename, lvl, qtype)
        if not pool:
            continue
        active_ids = [str(x) for x in (row.get("active_ids") or [])] if row else []
        if not active_ids:
            prior_seen = [str(x) for x in (row.get("seen_ids") or [])] if row else []
            active_ids, next_seen = pick_unseen_ids(pool, min(MAX_SECTION_STICKY_POOL, len(pool)), prior_seen)
            upsert_tasks.append(
                store.upsert_batch(
                    user_id=user_id,
                    mode_key=mk,
                    active_ids=active_ids,
                    seen_ids=next_seen,
                    batch_issued_at=now_iso,
                    metadata=(row.get("metadata") if row else {}) or {},
                )
            )
        pool_filter[mk] = set(active_ids)
    if upsert_tasks:
        await asyncio.gather(*upsert_tasks)
    return pool_filter


def _resolve_question_section_key(q: dict, lvl: str) -> tuple[Optional[str], Optional[str], str, Optional[str]]:
    """Map a mock exam question back to (mode_key, filename, source_id, qtype)."""
    sec = (q.get("section") or "").lower()
    qtype = q.get("question_type")
    if sec == "vocabulary" and qtype:
        return f"vocabulary:{lvl}:{qtype}", "vocabulary_questions.json", str(q.get("id")), qtype
    if sec == "grammar" and qtype:
        return f"grammar:{lvl}:{qtype}", "grammar_questions.json", str(q.get("id")), qtype
    if sec == "reading":
        pid = str(q.get("passage_id") or str(q.get("id") or "").split("_", 1)[0])
        return f"comprehension:{lvl}", "comprehension_questions.json", pid, None
    if sec == "listening" and qtype:
        return f"listening:{lvl}:{qtype}", "listening_questions.json", str(q.get("id")), qtype
    return None, None, "", None


async def _sync_shared_pools_after_mock_submit(
    user_id: str,
    store: BaseBatchStore,
    lvl: str,
    exam_payload: dict,
    answers_map: dict[str, str],
    part: str,
) -> None:
    """Clear answered-correct items from shared section pools (rolling top-up); keep wrong items sticky."""
    part_str = str(part).lower()
    submitted_qs: list[dict] = []
    if part_str in ("1", "both"):
        submitted_qs.extend((exam_payload.get("part1") or {}).get("questions") or [])
    if part_str in ("2", "both"):
        submitted_qs.extend((exam_payload.get("part2") or {}).get("questions") or [])

    cleared_by_key: dict[str, set[str]] = {}
    wrong_by_key: dict[str, set[str]] = {}
    passage_outcomes: dict[tuple[str, str], list[bool]] = {}
    pool_meta: dict[str, tuple[str, Optional[str]]] = {}

    for q in submitted_qs:
        if not isinstance(q, dict) or q.get("id") is None:
            continue
        qid = str(q["id"])
        ans = str(answers_map.get(qid) or "").strip()
        if not ans:
            continue
        mk, filename, src_id, qtype = _resolve_question_section_key(q, lvl)
        if not mk or not filename or not src_id:
            continue
        pool_meta[mk] = (filename, qtype)
        is_ok = ans == str(q.get("correct_answer"))
        if (q.get("section") or "").lower() == "reading":
            passage_outcomes.setdefault((mk, src_id), []).append(is_ok)
        elif is_ok:
            cleared_by_key.setdefault(mk, set()).add(src_id)
        else:
            wrong_by_key.setdefault(mk, set()).add(src_id)

    for (mk, pid), outcomes in passage_outcomes.items():
        if outcomes and all(outcomes):
            cleared_by_key.setdefault(mk, set()).add(pid)
        else:
            wrong_by_key.setdefault(mk, set()).add(pid)

    affected_keys = set(cleared_by_key.keys()) | set(wrong_by_key.keys())
    if not affected_keys:
        return

    now_iso = datetime.now(timezone.utc).isoformat()
    for mk in affected_keys:
        row = await store.get_batch(user_id, mk)
        if not row:
            continue
        filename, qtype = pool_meta[mk]
        pool = _get_pool(filename, lvl, qtype)
        if not pool:
            continue
        active_ids = [str(x) for x in (row.get("active_ids") or [])]
        seen_ids = [str(x) for x in (row.get("seen_ids") or [])]
        meta = dict(row.get("metadata") or {})

        cleared = cleared_by_key.get(mk, set()) - wrong_by_key.get(mk, set())
        wrong = wrong_by_key.get(mk, set())

        if wrong:
            rev = [str(x) for x in (meta.get("revealed_ids") or [])]
            for wid in wrong:
                if wid not in rev:
                    rev.append(wid)
            meta["revealed_ids"] = rev

        remaining_active = [qid for qid in active_ids if qid not in cleared]
        next_seen = list(dict.fromkeys(seen_ids + [qid for qid in active_ids if qid in cleared]))
        slots_to_fill = min(len(cleared), max(0, MAX_SECTION_STICKY_POOL - len(remaining_active)))
        if slots_to_fill > 0:
            new_ids, next_seen = pick_unseen_ids(
                pool,
                slots_to_fill,
                next_seen,
                exclude_ids=set(remaining_active),
            )
            new_active = (remaining_active + new_ids)[:MAX_SECTION_STICKY_POOL]
        else:
            new_active = remaining_active

        await store.upsert_batch(
            user_id=user_id,
            mode_key=mk,
            active_ids=new_active,
            seen_ids=next_seen,
            batch_issued_at=row.get("batch_issued_at") or now_iso,
            metadata=meta,
        )


@router.get("/generate")
async def generate_mock_exam(
    response: Response,
    level: Optional[str] = Query(default="N5"),
    mode: Optional[str] = Query(default="flexible"),
    user_id: Optional[str] = Depends(get_optional_verified_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    lvl = level if level in EXAM_CONFIG else "N5"
    exam_mode = "strict" if (mode or "").lower() == "strict" else "flexible"
    response.headers["Vary"] = "Authorization"

    if user_id is None:
        key = (lvl, exam_mode)
        cached = _GUEST_DEMO_EXAM_BYTES.get(key)
        if cached is None:
            demo_exams = _load_demo_exams()
            demo_payload = demo_exams.get(f"{lvl}_{exam_mode}")
            if not demo_payload:
                raise HTTPException(status_code=404, detail=f"Demo mock exam not found for {lvl} ({exam_mode}).")
            stripped_demo = _strip_exam_answers({**demo_payload, "mode": "guest_demo", "exam_mode": exam_mode})
            cached = dumps_json_bytes(stripped_demo)
            _GUEST_DEMO_EXAM_BYTES.set(key, cached)
        return Response(content=cached, media_type="application/json", headers=PUBLIC_CACHE_HEADERS)

    response.headers["Cache-Control"] = "private, no-store"

    mode_key = f"mock_exam:{lvl}:{exam_mode}"
    existing = await store.get_batch(user_id, mode_key)
    if existing:
        meta = existing.get("metadata") or {}
        if not meta.get("completed", False) and meta.get("exam_payload"):
            return {
                **_strip_exam_answers(meta["exam_payload"]),
                "mode": "signed_in_sticky",
                "resumed": True,
                "part1_submitted": bool(meta.get("part1_submitted", False)),
                "part2_submitted": bool(meta.get("part2_submitted", False)),
            }

    if existing is None:
        await enforce_session_init_quota(
            user_id,
            prefix="mock_init",
            max_inits=3,
            detail="Too many new mock exams initialized. Please complete an active mock exam or wait 30 minutes.",
        )

    pool_filter = await _ensure_sticky_section_pools(user_id, store, lvl)
    token = _ACTIVE_POOL_FILTER.set(pool_filter)
    try:
        payload = _build_exam_payload(lvl, exam_mode)
    finally:
        _ACTIVE_POOL_FILTER.reset(token)
    p1_ids = [str(q["id"]) for q in payload["part1"]["questions"]]
    p2_ids = [str(q["id"]) for q in payload["part2"]["questions"]]
    all_ids = p1_ids + p2_ids
    prior_seen = list(existing.get("seen_ids") or []) if existing else []
    now_iso = datetime.now(timezone.utc).isoformat()

    await store.upsert_batch(
        user_id=user_id,
        mode_key=mode_key,
        active_ids=all_ids,
        seen_ids=prior_seen,
        batch_issued_at=now_iso,
        metadata={
            "completed": False,
            "part1_submitted": False,
            "part2_submitted": False,
            "submitted_answers": {},
            "exam_payload": payload,
        },
    )
    return {
        **_strip_exam_answers(payload),
        "mode": "signed_in_sticky",
        "resumed": False,
        "part1_submitted": False,
        "part2_submitted": False,
    }


class SubmitMockPartRequest(BaseModel):
    level: Optional[str] = "N5"
    mode: Optional[str] = "flexible"
    part: int | str
    answers: dict[str, str] = Field(default_factory=dict, max_length=250)


@router.post("/grade-demo")
async def grade_demo_mock_exam(payload: SubmitMockPartRequest):
    """Stateless grading endpoint for public guest demo mock exams."""
    lvl = payload.level if payload.level in EXAM_CONFIG else "N5"
    exam_mode = "strict" if (payload.mode or "").lower() == "strict" else "flexible"
    part = payload.part
    if part not in (1, 2, "1", "2", "both"):
        raise HTTPException(status_code=400, detail="part must be 1, 2, or 'both'.")

    demo_exams = _load_demo_exams()
    demo_payload = demo_exams.get(f"{lvl}_{exam_mode}")
    if not demo_payload:
        raise HTTPException(status_code=404, detail=f"Demo mock exam not found for {lvl} ({exam_mode}).")

    include_p1 = part in (1, "1", "both")
    include_p2 = part in (2, "2", "both")
    answers_map = {str(k): str(v) for k, v in (payload.answers or {}).items()}
    correct_answers, scorecard = _grade_exam_answers(demo_payload, answers_map, include_p1=include_p1, include_p2=include_p2)
    return {
        "mode": "guest_demo",
        "part1_submitted": include_p1,
        "part2_submitted": include_p2,
        "completed": include_p1 and include_p2,
        "correct_answers": correct_answers,
        "scorecard": scorecard,
    }


@router.post("/submit-part")
async def submit_mock_exam_part(
    payload: SubmitMockPartRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    lvl = payload.level if payload.level in EXAM_CONFIG else "N5"
    exam_mode = "strict" if (payload.mode or "").lower() == "strict" else "flexible"
    part = payload.part
    if part not in (1, 2, "1", "2", "both"):
        raise HTTPException(status_code=400, detail="part must be 1, 2, or 'both'.")

    mode_key = f"mock_exam:{lvl}:{exam_mode}"
    is_flexible = exam_mode == "flexible"
    submission = await store.record_mock_part_submission(
        user_id=user_id,
        mode_key=mode_key,
        part=str(part),
        new_answers=payload.answers or {},
        cooldown_seconds=MOCK_EXAM_COOLDOWN_SECONDS,
        partial_prune=is_flexible,
        pace_seconds=2.5,
    )
    status = submission.get("status")
    if status == "NOT_FOUND":
        raise HTTPException(status_code=404, detail="No active mock exam found to submit.")
    if status == "PACE_LIMIT":
        wait_seconds = submission.get("wait_seconds", 0)
        code = "PACE_LIMIT" if is_flexible else "MOCK_COOLDOWN"
        raise HTTPException(
            status_code=429,
            detail={
                "code": code,
                "wait_seconds": wait_seconds,
                "message": f"Mock exam cooldown: please wait {wait_seconds}s before submitting.",
            },
        )

    new_p1 = bool(submission.get("part1_submitted"))
    new_p2 = bool(submission.get("part2_submitted"))
    will_complete = bool(submission.get("completed"))
    merged_answers = submission.get("merged_answers") or {}
    exam_payload = submission.get("exam_payload") or {}

    correct_answers, scorecard = _grade_exam_answers(
        exam_payload,
        merged_answers,
        include_p1=new_p1 or (is_flexible and str(part).lower() in ("1", "both")),
        include_p2=new_p2 or (is_flexible and str(part).lower() in ("2", "both")),
        partial_answered_only=is_flexible,
    )
    await _sync_shared_pools_after_mock_submit(user_id, store, lvl, exam_payload, merged_answers, str(part))
    return {
        "mode_key": mode_key,
        "part1_submitted": new_p1,
        "part2_submitted": new_p2,
        "completed": will_complete,
        "remaining_part1_count": submission.get("remaining_part1_count", 0),
        "remaining_part2_count": submission.get("remaining_part2_count", 0),
        "correct_answers": correct_answers,
        "scorecard": scorecard,
    }


class ReviewDetailsRequest(BaseModel):
    question_ids: list[str] = Field(default_factory=list, max_length=50)


def _allowed_demo_listening_ids() -> set[str]:
    allowed: set[str] = set()
    for exam_payload in (_load_demo_exams() or {}).values():
        if not isinstance(exam_payload, dict):
            continue
        part2_questions = (exam_payload.get("part2") or {}).get("questions") or exam_payload.get("part2_listening") or []
        for q in part2_questions:
            if isinstance(q, dict) and q.get("id") is not None:
                allowed.add(str(q["id"]))
    return allowed


@router.post("/review-details")
async def get_mock_review_details(
    payload: ReviewDetailsRequest,
    user_id: Optional[str] = Depends(get_optional_verified_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    q_ids = payload.question_ids
    if not q_ids:
        return {}
    if user_id is None:
        allowed_ids = _allowed_demo_listening_ids()
        q_ids = [qid for qid in q_ids if str(qid) in allowed_ids]
        if not q_ids:
            return {}
    else:
        allowed_ids = _allowed_demo_listening_ids() | await store.get_user_authorized_mock_listening_ids(user_id)
        if any(str(qid) not in allowed_ids for qid in q_ids):
            raise HTTPException(status_code=403, detail="One or more question IDs are not in your mock exam.")
    by_id = _get_index("listening_questions.json")["by_id"]
    details = {}
    for qid in q_ids:
        row = by_id.get(qid)
        if row:
            details[qid] = {
                "dialogue": row.get("dialogue") or [],
                "explanation": row.get("explanation"),
            }
    return details


BADGE_LEVELS = ("N5", "N4", "N3", "N2", "N1")
REQUIRED_BADGE_STREAK = {"N5": 2, "N4": 2, "N3": 2, "N2": 2, "N1": 3}
EARLY_SUBMIT_MIN_RATIO = 0.90
EARLY_SUBMIT_COOLDOWN_SECONDS = 3600


class BadgeStartRequest(BaseModel):
    level: str = Field(min_length=2, max_length=8)


class BadgeSaveDraftRequest(BaseModel):
    attempt_id: str = Field(min_length=1, max_length=128)
    current_stage: str = Field(default="part1")
    draft_answers: dict[str, str] = Field(default_factory=dict)


class BadgeSubmitRequest(BaseModel):
    attempt_id: str = Field(min_length=1, max_length=128)
    answers: dict[str, str] = Field(default_factory=dict)


def _parse_iso_dt(raw: Optional[str]) -> Optional[datetime]:
    if not raw or not isinstance(raw, str):
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None


def _extract_answer_key(exam_payload: dict) -> dict[str, str]:
    key: dict[str, str] = {}
    for part_name in ("part1", "part2"):
        for q in (exam_payload.get(part_name) or {}).get("questions") or []:
            qid = q.get("id")
            if qid is not None and q.get("correct_answer") is not None:
                key[str(qid)] = str(q["correct_answer"])
    return key


def _hydrate_exam_with_key(stripped_payload: dict, answer_key: dict) -> dict:
    hydrated = {**stripped_payload}
    for part_name in ("part1", "part2"):
        part = stripped_payload.get(part_name)
        if isinstance(part, dict):
            hydrated[part_name] = {
                **part,
                "questions": [
                    {**q, "correct_answer": answer_key.get(str(q.get("id")), q.get("correct_answer"))}
                    for q in (part.get("questions") or [])
                ],
            }
    return hydrated


def _compute_answered_ratio(stripped_payload: dict, answers_map: dict) -> float:
    q_ids = []
    for part_name in ("part1", "part2"):
        for q in (stripped_payload.get(part_name) or {}).get("questions") or []:
            if q.get("id") is not None:
                q_ids.append(str(q["id"]))
    if not q_ids:
        return 0.0
    answered = sum(1 for qid in q_ids if str((answers_map or {}).get(qid) or "").strip() != "")
    return answered / len(q_ids)


async def _reconcile_badge_state(store: BaseBatchStore, user_id: str) -> dict:
    from datetime import timedelta

    state = await store.get_badge_state(user_id)
    active = state.get("active_attempt")
    if not active:
        return state

    now_dt = datetime.now(timezone.utc)
    exp_dt = _parse_iso_dt(active.get("expires_at"))
    if exp_dt is not None and now_dt >= exp_dt:
        lvl = active["jlpt_level"]
        stripped = active.get("exam_payload_stripped") or {}
        ans_key = active.get("answer_key") or {}
        draft = active.get("draft_answers") or {}
        hydrated = _hydrate_exam_with_key(stripped, ans_key)
        _correct, scorecard = _grade_exam_answers(hydrated, draft, include_p1=True, include_p2=True, partial_answered_only=False)
        ratio = _compute_answered_ratio(stripped, draft)
        passed = bool(scorecard.get("passed"))
        cooldown_until = None
        if ratio < EARLY_SUBMIT_MIN_RATIO:
            cd_dt = exp_dt + timedelta(seconds=EARLY_SUBMIT_COOLDOWN_SECONDS)
            if cd_dt > now_dt:
                cooldown_until = cd_dt.isoformat()
        await store.finalize_badge_attempt(
            user_id,
            active["id"],
            status="expired",
            passed=passed,
            total_score=int(scorecard.get("totalScore") or 0),
            section_scores=scorecard,
            answered_ratio=ratio,
            completed_at=exp_dt.isoformat(),
            required_streak=REQUIRED_BADGE_STREAK.get(lvl, 2),
            cooldown_until=cooldown_until,
        )
        state = await store.get_badge_state(user_id)
    return state


def _format_badge_status_response(state: dict) -> dict:
    now_dt = datetime.now(timezone.utc)
    by_level = {p["jlpt_level"]: p for p in state.get("progress", []) if p.get("jlpt_level") in BADGE_LEVELS}
    progress_map = {}
    global_cd_dt = None
    totals = state.get("totals") or {}
    for lvl in BADGE_LEVELS:
        row = by_level.get(lvl) or {}
        cd_dt = _parse_iso_dt(row.get("cooldown_until"))
        if cd_dt and cd_dt > now_dt:
            if global_cd_dt is None or cd_dt > global_cd_dt:
                global_cd_dt = cd_dt
        progress_map[lvl] = {
            "consecutive_passes": int(row.get("consecutive_passes") or 0),
            "required_passes": REQUIRED_BADGE_STREAK[lvl],
            "badge_earned": bool(row.get("badge_earned")),
            "badge_serial": row.get("badge_serial"),
            "total_earners": int(totals.get(lvl) or 0),
            "best_score": row.get("best_score"),
        }

    active = state.get("active_attempt")
    active_out = None
    if active:
        active_out = {
            "attempt_id": active["id"],
            "level": active["jlpt_level"],
            "started_at": active["started_at"],
            "part1_deadline": active["part1_deadline"],
            "expires_at": active["expires_at"],
            "current_stage": active.get("current_stage") or "part1",
            "exam": active.get("exam_payload_stripped"),
            "draft_answers": active.get("draft_answers") or {},
        }

    return {
        "jlpt_rank": state.get("jlpt_rank"),
        "progress": progress_map,
        "global_cooldown_until": global_cd_dt.isoformat() if global_cd_dt else None,
        "active_attempt": active_out,
    }


async def _resolve_is_admin(store: BaseBatchStore, user_id: str) -> bool:
    if isinstance(store, InMemoryBatchStore):
        return await store.is_admin_user(user_id)
    jwt_admin = get_current_user_is_admin()
    if jwt_admin is not None:
        return jwt_admin
    return await store.is_admin_user(user_id)


@router.get("/badge/status")
async def get_badge_exam_status(
    response: Response,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    response.headers["Cache-Control"] = "private, no-store"
    state, is_admin = await asyncio.gather(
        _reconcile_badge_state(store, user_id),
        _resolve_is_admin(store, user_id),
    )
    out = _format_badge_status_response(state)
    if is_admin:
        out["global_cooldown_until"] = None
    out["is_admin"] = is_admin
    return out


@router.post("/badge/start")
async def start_badge_exam(
    response: Response,
    payload: BadgeStartRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    from datetime import timedelta
    import math
    import uuid as _uuid

    response.headers["Cache-Control"] = "private, no-store"
    lvl = (payload.level or "").strip().upper()
    if lvl not in BADGE_LEVELS:
        raise HTTPException(status_code=400, detail="Badge exams are only supported for N5 through N1.")

    state, is_admin = await asyncio.gather(
        _reconcile_badge_state(store, user_id),
        _resolve_is_admin(store, user_id),
    )
    if state.get("active_attempt"):
        raise HTTPException(
            status_code=409,
            detail={
                "code": "BADGE_EXAM_ACTIVE",
                "message": "A Badge Exam is already in progress. Please resume or finish it first.",
            },
        )

    formatted = _format_badge_status_response(state)
    if (formatted["progress"].get(lvl) or {}).get("badge_earned"):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "BADGE_ALREADY_EARNED",
                "message": f"You already have the JLPT {lvl} Badge and cannot take this Badge Exam again. Try Strict Exam Mode or Flexible Practice instead.",
            },
        )
    if not is_admin and formatted["global_cooldown_until"]:
        cd_dt = _parse_iso_dt(formatted["global_cooldown_until"])
        wait_min = max(1, math.ceil((cd_dt - datetime.now(timezone.utc)).total_seconds() / 60)) if cd_dt else 60
        raise HTTPException(
            status_code=429,
            detail={
                "code": "BADGE_COOLDOWN",
                "cooldown_until": formatted["global_cooldown_until"],
                "wait_minutes": wait_min,
                "message": f"Due to early exit in previous exam you started, you have been placed in a rate limit. Please wait {wait_min} minutes before starting next.",
            },
        )

    exam_payload = _build_exam_payload(lvl, exam_mode="strict")
    exam_payload["exam_id"] = f"badge_{_uuid.uuid4()}"
    stripped = _strip_exam_answers(exam_payload)
    ans_key = _extract_answer_key(exam_payload)

    cfg = EXAM_CONFIG[lvl]
    now_dt = datetime.now(timezone.utc)
    part1_dl = now_dt + timedelta(minutes=int(cfg["part1_min"]))
    total_sec = (int(cfg["part1_min"]) + int(cfg["break_min"]) + int(cfg["part2_min"])) * 60
    expires_dt = now_dt + timedelta(seconds=total_sec)

    created = await store.create_badge_attempt(
        user_id,
        {
            "jlpt_level": lvl,
            "exam_id": exam_payload["exam_id"],
            "status": "active",
            "started_at": now_dt.isoformat(),
            "part1_deadline": part1_dl.isoformat(),
            "expires_at": expires_dt.isoformat(),
            "current_stage": "part1",
            "exam_payload_stripped": stripped,
            "answer_key": ans_key,
            "draft_answers": {},
        },
    )

    return {
        "attempt_id": created["id"],
        "level": lvl,
        "started_at": created["started_at"],
        "part1_deadline": created["part1_deadline"],
        "expires_at": created["expires_at"],
        "current_stage": "part1",
        "exam": stripped,
        "draft_answers": {},
    }


@router.post("/badge/save-draft")
async def save_badge_exam_draft(
    response: Response,
    payload: BadgeSaveDraftRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    response.headers["Cache-Control"] = "private, no-store"
    state = await _reconcile_badge_state(store, user_id)
    active = state.get("active_attempt")
    if not active or str(active.get("id")) != str(payload.attempt_id):
        raise HTTPException(status_code=404, detail="No matching active Badge Exam found.")

    stage = payload.current_stage if payload.current_stage in ("part1", "break", "part2", "finished") else "part1"
    await store.save_badge_draft(user_id, active["id"], stage, payload.draft_answers)
    return {"saved": True}


@router.post("/badge/submit")
async def submit_badge_exam(
    response: Response,
    payload: BadgeSubmitRequest,
    user_id: str = Depends(verify_supabase_user),
    store: BaseBatchStore = Depends(get_batch_store),
):
    from datetime import timedelta

    response.headers["Cache-Control"] = "private, no-store"
    state = await store.get_badge_state(user_id)
    active = state.get("active_attempt")
    if not active or str(active.get("id")) != str(payload.attempt_id):
        raise HTTPException(status_code=404, detail="Active Badge Exam not found or already submitted.")

    lvl = active["jlpt_level"]
    stripped = active.get("exam_payload_stripped") or {}
    ans_key = active.get("answer_key") or {}
    merged = {**(active.get("draft_answers") or {}), **(payload.answers or {})}
    hydrated = _hydrate_exam_with_key(stripped, ans_key)

    correct_answers, scorecard = _grade_exam_answers(
        hydrated,
        merged,
        include_p1=True,
        include_p2=True,
        partial_answered_only=False,
    )
    ratio = _compute_answered_ratio(stripped, merged)
    passed = bool(scorecard.get("passed"))

    now_dt = datetime.now(timezone.utc)
    is_admin = await _resolve_is_admin(store, user_id)
    cooldown_until = None
    if not is_admin and ratio < EARLY_SUBMIT_MIN_RATIO:
        cooldown_until = (now_dt + timedelta(seconds=EARLY_SUBMIT_COOLDOWN_SECONDS)).isoformat()

    fin = await store.finalize_badge_attempt(
        user_id,
        active["id"],
        status="passed" if passed else "failed",
        passed=passed,
        total_score=int(scorecard.get("totalScore") or 0),
        section_scores=scorecard,
        answered_ratio=ratio,
        completed_at=now_dt.isoformat(),
        required_streak=REQUIRED_BADGE_STREAK.get(lvl, 2),
        cooldown_until=cooldown_until,
    )
    if fin.get("already_finalized"):
        raise HTTPException(status_code=409, detail="Badge Exam was already finalized.")

    return {
        "attempt_id": active["id"],
        "level": lvl,
        "passed": passed,
        "answered_ratio": ratio,
        "scorecard": scorecard,
        "correct_answers": correct_answers,
        "consecutive_passes": fin["consecutive_passes"],
        "required_passes": REQUIRED_BADGE_STREAK[lvl],
        "badge_earned": fin["badge_earned"],
        "badge_serial": fin.get("badge_serial"),
        "total_earners": fin.get("total_earners"),
        "new_jlpt_rank": fin["new_jlpt_rank"],
        "cooldown_until": cooldown_until,
    }
