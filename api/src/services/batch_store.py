from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Optional, Protocol
import httpx
from fastapi import HTTPException

from src.config.settings import settings


class BaseBatchStore(Protocol):
    async def get_batch(self, user_id: str, mode_key: str) -> Optional[dict]: ...
    async def upsert_batch(
        self,
        user_id: str,
        mode_key: str,
        active_ids: list[str],
        seen_ids: list[str],
        batch_issued_at: str,
        metadata: Optional[dict] = None,
    ) -> dict: ...
    async def delete_batch(self, user_id: str, mode_key: str) -> None: ...
    async def get_switch_pass(self, user_id: str) -> Optional[dict]: ...
    async def upsert_switch_pass(self, user_id: str, last_free_switch_at: str) -> dict: ...
    async def claim_practice_advance_slot(
        self,
        user_id: str,
        mode_key: str,
        completed_count: int,
        pace_seconds: float,
    ) -> dict: ...
    async def claim_switch_pass_slot(
        self,
        user_id: str,
        cooldown_seconds: int,
    ) -> dict: ...
    async def get_due_srs_items(
        self,
        user_id: str,
        category: Optional[str] = None,
        limit: int = 100,
    ) -> list[dict]: ...
    async def submit_verified_srs_review(
        self,
        user_id: str,
        category: str,
        item_id: str,
        is_correct: bool,
    ) -> None: ...
    async def complete_verified_srs_item(
        self,
        user_id: str,
        item_id: str,
        attempts: int,
        correct_attempts: int,
        points: int,
    ) -> None: ...
    async def add_srs_items(
        self,
        user_id: str,
        items: list[dict],
    ) -> None: ...
    async def award_verified_quiz_xp(
        self,
        user_id: str,
        session_id: str,
        xp_to_add: int,
    ) -> list[dict]: ...
    async def record_verified_quest_progress(
        self,
        user_id: str,
        assigned_date: str,
        category: str,
        correct_count: int,
        max_streak: int,
        queue_length: int,
        session_id: str,
        had_failure: bool = False,
    ) -> None: ...
    async def record_srs_attempt(
        self,
        user_id: str,
        item_id: str,
        is_correct: bool,
        is_reveal: bool = False,
    ) -> dict: ...
    async def record_graded_item(
        self,
        user_id: str,
        session_id: str,
        mode_key: Optional[str],
        item_key: str,
        action: str,
        earned_xp: int,
        is_correct: bool,
        effective_cat: str,
        is_srs_mode: bool = False,
    ) -> dict: ...
    async def record_mock_part_submission(
        self,
        user_id: str,
        mode_key: str,
        part: str,
        new_answers: dict,
        cooldown_seconds: int = 600,
        partial_prune: bool = False,
        pace_seconds: float = 2.5,
    ) -> dict: ...
    async def mark_quiz_session_completed(self, user_id: str, session_id: str) -> None: ...
    async def get_user_issued_item_ids(self, user_id: str) -> set[str]: ...
    async def get_user_authorized_mock_listening_ids(self, user_id: str) -> set[str]: ...
    async def get_user_authorized_listening_ids(self, user_id: str) -> set[str]: ...


class SupabaseBatchStore:
    """Service-role PostgREST store with pooled HTTP client for user_active_batches and user_switch_passes."""

    def __init__(self, supabase_url: str, service_role_key: str) -> None:
        self.base_url = (supabase_url or "").rstrip("/")
        self.service_role_key = service_role_key or ""
        self._client: Optional[httpx.AsyncClient] = None

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=8.0,
                limits=httpx.Limits(max_connections=200, max_keepalive_connections=50),
            )
        return self._client

    async def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    def _headers(self, prefer: Optional[str] = None) -> dict[str, str]:
        if not self.base_url or not self.service_role_key:
            raise HTTPException(
                status_code=503,
                detail="Supabase service role credentials are not configured on the backend.",
            )
        headers = {
            "apikey": self.service_role_key,
            "Authorization": f"Bearer {self.service_role_key}",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _handle_error(self, resp: httpx.Response) -> None:
        if resp.status_code < 400:
            return
        detail = resp.text
        if "PGRST205" in detail or "Could not find the table" in detail:
            raise HTTPException(
                status_code=503,
                detail="Active batch tables are not migrated yet on Supabase.",
            )
        if "Invalid or inactive quiz session" in detail or "Item category does not match" in detail:
            raise HTTPException(status_code=400, detail="Invalid or inactive quiz session.")
        if "Please wait at least 15 seconds" in detail:
            raise HTTPException(status_code=429, detail="Please wait at least 15 seconds between claiming XP.")
        raise HTTPException(status_code=502, detail="Upstream batch store error.")

    async def get_batch(self, user_id: str, mode_key: str) -> Optional[dict]:
        url = f"{self.base_url}/rest/v1/user_active_batches"
        params = {
            "user_id": f"eq.{user_id}",
            "mode_key": f"eq.{mode_key}",
            "select": "user_id,mode_key,active_ids,seen_ids,batch_issued_at,metadata,updated_at",
            "limit": "1",
        }
        client = self._get_client()
        resp = await client.get(url, headers=self._headers(), params=params)
        self._handle_error(resp)
        rows = resp.json()
        return rows[0] if rows else None

    async def upsert_batch(
        self,
        user_id: str,
        mode_key: str,
        active_ids: list[str],
        seen_ids: list[str],
        batch_issued_at: str,
        metadata: Optional[dict] = None,
    ) -> dict:
        url = f"{self.base_url}/rest/v1/user_active_batches"
        params = {"on_conflict": "user_id,mode_key"}
        payload = {
            "user_id": user_id,
            "mode_key": mode_key,
            "active_ids": active_ids,
            "seen_ids": seen_ids,
            "batch_issued_at": batch_issued_at,
            "metadata": metadata or {},
        }
        client = self._get_client()
        resp = await client.post(
            url,
            headers=self._headers(prefer="resolution=merge-duplicates,return=representation"),
            params=params,
            json=payload,
        )
        self._handle_error(resp)
        rows = resp.json()
        return rows[0] if rows else payload

    async def delete_batch(self, user_id: str, mode_key: str) -> None:
        url = f"{self.base_url}/rest/v1/user_active_batches"
        params = {"user_id": f"eq.{user_id}", "mode_key": f"eq.{mode_key}"}
        client = self._get_client()
        resp = await client.delete(url, headers=self._headers(), params=params)
        self._handle_error(resp)

    async def get_switch_pass(self, user_id: str) -> Optional[dict]:
        url = f"{self.base_url}/rest/v1/user_switch_passes"
        params = {
            "user_id": f"eq.{user_id}",
            "select": "user_id,last_free_switch_at,updated_at",
            "limit": "1",
        }
        client = self._get_client()
        resp = await client.get(url, headers=self._headers(), params=params)
        self._handle_error(resp)
        rows = resp.json()
        return rows[0] if rows else None

    async def upsert_switch_pass(self, user_id: str, last_free_switch_at: str) -> dict:
        url = f"{self.base_url}/rest/v1/user_switch_passes"
        params = {"on_conflict": "user_id"}
        payload = {
            "user_id": user_id,
            "last_free_switch_at": last_free_switch_at,
        }
        client = self._get_client()
        resp = await client.post(
            url,
            headers=self._headers(prefer="resolution=merge-duplicates,return=representation"),
            params=params,
            json=payload,
        )
        self._handle_error(resp)
        rows = resp.json()
        return rows[0] if rows else payload

    async def claim_practice_advance_slot(
        self,
        user_id: str,
        mode_key: str,
        completed_count: int,
        pace_seconds: float,
    ) -> dict:
        url = f"{self.base_url}/rest/v1/rpc/claim_practice_advance_slot"
        client = self._get_client()
        resp = await client.post(
            url,
            headers=self._headers(),
            json={
                "p_user_id": user_id,
                "p_mode_key": mode_key,
                "p_completed_count": completed_count,
                "p_pace_seconds": pace_seconds,
            },
        )
        self._handle_error(resp)
        data = resp.json()
        if isinstance(data, list):
            return data[0] if data else {}
        return data if isinstance(data, dict) else {}

    async def claim_switch_pass_slot(
        self,
        user_id: str,
        cooldown_seconds: int,
    ) -> dict:
        url = f"{self.base_url}/rest/v1/rpc/claim_switch_pass_slot"
        client = self._get_client()
        resp = await client.post(
            url,
            headers=self._headers(),
            json={
                "p_user_id": user_id,
                "p_cooldown_seconds": cooldown_seconds,
            },
        )
        self._handle_error(resp)
        data = resp.json()
        if isinstance(data, list):
            return data[0] if data else {}
        return data if isinstance(data, dict) else {}

    async def get_due_srs_items(
        self,
        user_id: str,
        category: Optional[str] = None,
        limit: int = 100,
    ) -> list[dict]:
        url = f"{self.base_url}/rest/v1/srs_reviews"
        params = {
            "user_id": f"eq.{user_id}",
            "is_completed": "eq.false",
            "select": "item_id,category",
            "limit": str(max(1, min(int(limit), 100))),
        }
        if category and category not in ("all", "random"):
            params["category"] = f"eq.{category}"
        client = self._get_client()
        resp = await client.get(url, headers=self._headers(), params=params)
        self._handle_error(resp)
        rows = resp.json()
        return rows if isinstance(rows, list) else []

    async def _postgrest_rpc(self, fn_name: str, payload: dict) -> object:
        url = f"{self.base_url}/rest/v1/rpc/{fn_name}"
        client = self._get_client()
        resp = await client.post(url, headers=self._headers(), json=payload)
        self._handle_error(resp)
        if not resp.content:
            return None
        return resp.json()

    async def submit_verified_srs_review(
        self,
        user_id: str,
        category: str,
        item_id: str,
        is_correct: bool,
    ) -> None:
        await self._postgrest_rpc(
            "submit_review",
            {
                "p_category": category,
                "p_item_id": item_id,
                "p_is_correct": is_correct,
                "p_user_id": user_id,
            },
        )

    async def complete_verified_srs_item(
        self,
        user_id: str,
        item_id: str,
        attempts: int,
        correct_attempts: int,
        points: int,
    ) -> None:
        await self._postgrest_rpc(
            "complete_srs_review_item",
            {
                "p_user_id": user_id,
                "p_item_id": item_id,
                "p_attempts": attempts,
                "p_correct_attempts": correct_attempts,
                "p_points": points,
            },
        )

    async def add_srs_items(self, user_id: str, items: list[dict]) -> None:
        if not items:
            return
        url = f"{self.base_url}/rest/v1/srs_reviews"
        params = {"on_conflict": "user_id,item_id,category"}
        seen: set[tuple[str, str]] = set()
        payload = []
        for item in items[:100]:
            iid = str(item["item_id"])
            cat = str(item.get("category") or "kanji")
            if (iid, cat) in seen:
                continue
            seen.add((iid, cat))
            payload.append({
                "user_id": user_id,
                "item_id": iid,
                "category": cat,
                "level": str(item.get("level") or "N5-N1"),
                "attempts_count": 0,
                "correct_attempts": 0,
                "is_completed": False,
            })
        client = self._get_client()
        resp = await client.post(
            url,
            headers=self._headers(prefer="resolution=ignore-duplicates"),
            params=params,
            json=payload,
        )
        self._handle_error(resp)

    async def award_verified_quiz_xp(
        self,
        user_id: str,
        session_id: str,
        xp_to_add: int,
    ) -> list[dict]:
        data = await self._postgrest_rpc(
            "award_quiz_xp",
            {
                "p_session_id": session_id,
                "xp_to_add": int(xp_to_add),
                "p_user_id": user_id,
            },
        )
        return data if isinstance(data, list) else []

    async def record_verified_quest_progress(
        self,
        user_id: str,
        assigned_date: str,
        category: str,
        correct_count: int,
        max_streak: int,
        queue_length: int,
        session_id: str,
        had_failure: bool = False,
    ) -> None:
        await self._postgrest_rpc(
            "record_quest_progress",
            {
                "p_assigned_date": assigned_date,
                "p_category": category,
                "p_correct_count": int(correct_count),
                "p_max_streak": int(max_streak),
                "p_queue_length": int(queue_length),
                "p_session_id": session_id,
                "p_user_id": user_id,
                "p_had_failure": bool(had_failure),
            },
        )

    async def record_srs_attempt(
        self,
        user_id: str,
        item_id: str,
        is_correct: bool,
        is_reveal: bool = False,
    ) -> dict:
        data = await self._postgrest_rpc(
            "record_srs_attempt",
            {
                "p_user_id": user_id,
                "p_item_id": item_id,
                "p_is_correct": bool(is_correct),
                "p_is_reveal": bool(is_reveal),
            },
        )
        return data if isinstance(data, dict) else {}

    async def record_graded_item(
        self,
        user_id: str,
        session_id: str,
        mode_key: Optional[str],
        item_key: str,
        action: str,
        earned_xp: int,
        is_correct: bool,
        effective_cat: str,
        is_srs_mode: bool = False,
    ) -> dict:
        data = await self._postgrest_rpc(
            "record_graded_item",
            {
                "p_user_id": user_id,
                "p_session_id": session_id,
                "p_mode_key": mode_key or "",
                "p_item_key": item_key,
                "p_action": action,
                "p_earned_xp": int(earned_xp),
                "p_is_correct": bool(is_correct),
                "p_effective_cat": effective_cat,
                "p_is_srs_mode": bool(is_srs_mode),
            },
        )
        return data if isinstance(data, dict) else {}

    async def record_mock_part_submission(
        self,
        user_id: str,
        mode_key: str,
        part: str,
        new_answers: dict,
        cooldown_seconds: int = 600,
        partial_prune: bool = False,
        pace_seconds: float = 2.5,
    ) -> dict:
        data = await self._postgrest_rpc(
            "record_mock_part_submission",
            {
                "p_user_id": user_id,
                "p_mode_key": mode_key,
                "p_part": str(part),
                "p_new_answers": {str(k): str(v) for k, v in (new_answers or {}).items()},
                "p_cooldown_seconds": int(cooldown_seconds),
                "p_partial_prune": bool(partial_prune),
                "p_pace_seconds": float(pace_seconds),
            },
        )
        return data if isinstance(data, dict) else {}

    async def mark_quiz_session_completed(self, user_id: str, session_id: str) -> None:
        url = f"{self.base_url}/rest/v1/quiz_sessions"
        params = {
            "id": f"eq.{session_id}",
            "user_id": f"eq.{user_id}",
            "status": "eq.active",
        }
        client = self._get_client()
        resp = await client.patch(
            url,
            headers=self._headers(),
            params=params,
            json={"status": "completed"},
        )
        self._handle_error(resp)

    async def _list_user_batches(self, user_id: str) -> list[dict]:
        url = f"{self.base_url}/rest/v1/user_active_batches"
        params = {
            "user_id": f"eq.{user_id}",
            "select": "mode_key,active_ids,seen_ids,metadata",
        }
        client = self._get_client()
        resp = await client.get(url, headers=self._headers(), params=params)
        self._handle_error(resp)
        rows = resp.json()
        return rows if isinstance(rows, list) else []

    async def get_user_issued_item_ids(self, user_id: str) -> set[str]:
        rows = await self._list_user_batches(user_id)
        allowed: set[str] = set()
        for row in rows:
            mk = str(row.get("mode_key") or "")
            if mk.startswith("quiz_receipt:") or mk.startswith("mock_exam:"):
                continue
            for qid in row.get("active_ids") or []:
                allowed.add(str(qid))
            for qid in row.get("seen_ids") or []:
                allowed.add(str(qid))
        return allowed

    async def get_user_authorized_mock_listening_ids(self, user_id: str) -> set[str]:
        rows = await self._list_user_batches(user_id)
        allowed: set[str] = set()
        for row in rows:
            mk = str(row.get("mode_key") or "")
            if not mk.startswith("mock_exam:"):
                continue
            meta = row.get("metadata") or {}
            for qid in meta.get("last_completed_listening_ids") or []:
                allowed.add(str(qid))
            if meta.get("part2_submitted") is True:
                p2 = (meta.get("exam_payload") or {}).get("part2") or {}
                for q in p2.get("questions") or []:
                    if isinstance(q, dict) and q.get("id") is not None:
                        allowed.add(str(q["id"]))
        return allowed

    async def get_user_authorized_listening_ids(self, user_id: str) -> set[str]:
        batches, srs_listening = await asyncio.gather(
            self._list_user_batches(user_id),
            self.get_due_srs_items(user_id=user_id, category="listening", limit=100),
        )
        allowed: set[str] = {str(r["item_id"]) for r in srs_listening if r.get("item_id") is not None}
        for row in batches:
            mk = str(row.get("mode_key") or "")
            if mk.startswith("listening:") or mk.startswith("practice:listening:") or mk.startswith("practice:all:") or mk.startswith("practice:random:"):
                for qid in row.get("active_ids") or []:
                    allowed.add(str(qid))
            elif mk.startswith("mock_exam:"):
                for qid in row.get("active_ids") or []:
                    allowed.add(str(qid))
                meta = row.get("metadata") or {}
                for qid in meta.get("last_completed_listening_ids") or []:
                    allowed.add(str(qid))
                p2 = (meta.get("exam_payload") or {}).get("part2") or {}
                for q in p2.get("questions") or []:
                    if isinstance(q, dict) and q.get("id") is not None:
                        allowed.add(str(q["id"]))
        return allowed


class InMemoryBatchStore:
    """In-memory batch store with per-key asyncio locks for deterministic unit/integration tests."""

    def __init__(self) -> None:
        self.batches: dict[tuple[str, str], dict] = {}
        self.switch_passes: dict[str, dict] = {}
        self.srs_reviews: dict[str, list[dict]] = {}
        self.srs_progress: dict[tuple[str, str, str], dict] = {}
        self.quiz_sessions: dict[tuple[str, str], dict] = {}
        self.awarded_xp: list[dict] = []
        self.quest_records: list[dict] = []
        self._batch_locks: dict[tuple[str, str], asyncio.Lock] = {}
        self._switch_locks: dict[str, asyncio.Lock] = {}
        self._session_locks: dict[tuple[str, str], asyncio.Lock] = {}

    def seed_quiz_session(
        self,
        user_id: str,
        session_id: str,
        category: str = "random",
        queue_length: int = 10,
        status: str = "active",
    ) -> None:
        self.quiz_sessions[(user_id, session_id)] = {
            "id": session_id,
            "user_id": user_id,
            "category": category,
            "queue_length": queue_length,
            "status": status,
        }

    async def get_batch(self, user_id: str, mode_key: str) -> Optional[dict]:
        row = self.batches.get((user_id, mode_key))
        return dict(row) if row else None

    async def upsert_batch(
        self,
        user_id: str,
        mode_key: str,
        active_ids: list[str],
        seen_ids: list[str],
        batch_issued_at: str,
        metadata: Optional[dict] = None,
    ) -> dict:
        row = {
            "user_id": user_id,
            "mode_key": mode_key,
            "active_ids": list(active_ids),
            "seen_ids": list(seen_ids),
            "batch_issued_at": batch_issued_at,
            "metadata": dict(metadata or {}),
        }
        self.batches[(user_id, mode_key)] = row
        return dict(row)

    async def delete_batch(self, user_id: str, mode_key: str) -> None:
        self.batches.pop((user_id, mode_key), None)

    async def get_switch_pass(self, user_id: str) -> Optional[dict]:
        row = self.switch_passes.get(user_id)
        return dict(row) if row else None

    async def upsert_switch_pass(self, user_id: str, last_free_switch_at: str) -> dict:
        row = {"user_id": user_id, "last_free_switch_at": last_free_switch_at}
        self.switch_passes[user_id] = row
        return dict(row)

    async def claim_practice_advance_slot(
        self,
        user_id: str,
        mode_key: str,
        completed_count: int,
        pace_seconds: float,
    ) -> dict:
        lock = self._batch_locks.setdefault((user_id, mode_key), asyncio.Lock())
        async with lock:
            row = self.batches.get((user_id, mode_key))
            if not row:
                return {"status": "NOT_FOUND"}
            now = datetime.now(timezone.utc)
            raw_ts = (row.get("batch_issued_at") or now.isoformat()).replace("Z", "+00:00")
            issued_at = datetime.fromisoformat(raw_ts)
            if issued_at.tzinfo is None:
                issued_at = issued_at.replace(tzinfo=timezone.utc)
            elapsed = (now - issued_at).total_seconds()
            min_required = completed_count * pace_seconds
            if elapsed < min_required:
                return {"status": "PACE_LIMIT", "wait_seconds": round(min_required - elapsed, 1)}
            now_iso = now.isoformat()
            row["batch_issued_at"] = now_iso
            return {
                "status": "OK",
                "active_ids": list(row.get("active_ids") or []),
                "seen_ids": list(row.get("seen_ids") or []),
                "metadata": dict(row.get("metadata") or {}),
                "batch_issued_at": now_iso,
            }

    async def claim_switch_pass_slot(
        self,
        user_id: str,
        cooldown_seconds: int,
    ) -> dict:
        lock = self._switch_locks.setdefault(user_id, asyncio.Lock())
        async with lock:
            now = datetime.now(timezone.utc)
            row = self.switch_passes.get(user_id)
            if row and row.get("last_free_switch_at"):
                raw_ts = str(row["last_free_switch_at"]).replace("Z", "+00:00")
                last_at = datetime.fromisoformat(raw_ts)
                if last_at.tzinfo is None:
                    last_at = last_at.replace(tzinfo=timezone.utc)
                elapsed = (now - last_at).total_seconds()
                if elapsed < cooldown_seconds:
                    return {"status": "SWITCH_COOLDOWN", "remaining_seconds": int(cooldown_seconds - elapsed)}
            now_iso = now.isoformat()
            self.switch_passes[user_id] = {"user_id": user_id, "last_free_switch_at": now_iso}
            return {"status": "OK", "last_free_switch_at": now_iso}

    async def get_due_srs_items(
        self,
        user_id: str,
        category: Optional[str] = None,
        limit: int = 100,
    ) -> list[dict]:
        rows = list(self.srs_reviews.get(user_id) or [])
        if category and category not in ("all", "random"):
            rows = [r for r in rows if r.get("category") == category]
        return rows[: max(1, min(int(limit), 100))]

    async def submit_verified_srs_review(
        self,
        user_id: str,
        category: str,
        item_id: str,
        is_correct: bool,
    ) -> None:
        key = (user_id, category, item_id)
        existing = self.srs_progress.get(key)
        now_ts = datetime.now(timezone.utc).timestamp()
        if existing and is_correct and float(existing.get("next_review_ts") or 0) > now_ts:
            return
        srs_lvl = int(existing.get("srs_level", 0)) if existing else 0
        seen = int(existing.get("times_seen", 0)) + 1 if existing else 1
        corr = int(existing.get("times_correct", 0)) + (1 if is_correct else 0) if existing else (1 if is_correct else 0)
        srs_lvl = min(srs_lvl + 1, 9) if is_correct else max(srs_lvl - 2, 0)
        self.srs_progress[key] = {
            "user_id": user_id,
            "category": category,
            "item_id": item_id,
            "srs_level": srs_lvl,
            "times_seen": seen,
            "times_correct": corr,
            "is_correct": is_correct,
            "next_review_ts": now_ts + 60.0,
        }

    async def complete_verified_srs_item(
        self,
        user_id: str,
        item_id: str,
        attempts: int,
        correct_attempts: int,
        points: int,
    ) -> None:
        for r in self.srs_reviews.get(user_id) or []:
            if str(r.get("item_id")) == str(item_id):
                r["is_completed"] = True
                r["attempts_count"] = attempts
                r["correct_attempts"] = correct_attempts
                r["points_at_completion"] = points

    async def add_srs_items(self, user_id: str, items: list[dict]) -> None:
        existing = self.srs_reviews.setdefault(user_id, [])
        seen = {(str(x.get("item_id")), str(x.get("category") or "kanji")) for x in existing}
        for item in items[:100]:
            iid = str(item["item_id"])
            cat = str(item.get("category") or "kanji")
            if (iid, cat) not in seen:
                existing.append({"item_id": iid, "category": cat, "is_completed": False})
                seen.add((iid, cat))

    async def award_verified_quiz_xp(
        self,
        user_id: str,
        session_id: str,
        xp_to_add: int,
    ) -> list[dict]:
        entry = {"user_id": user_id, "session_id": session_id, "xp_added": int(xp_to_add), "new_level": 1, "new_xp": int(xp_to_add), "new_streak": 1}
        self.awarded_xp.append(entry)
        return [entry]

    async def record_verified_quest_progress(
        self,
        user_id: str,
        assigned_date: str,
        category: str,
        correct_count: int,
        max_streak: int,
        queue_length: int,
        session_id: str,
        had_failure: bool = False,
    ) -> None:
        sess = self.quiz_sessions.get((user_id, session_id))
        sess_cat = sess.get("category", category) if sess else category
        sess_qlen = sess.get("queue_length", queue_length) if sess else queue_length
        self.quest_records.append(
            {
                "user_id": user_id,
                "assigned_date": assigned_date,
                "category": sess_cat,
                "correct_count": correct_count,
                "max_streak": max_streak,
                "queue_length": sess_qlen,
                "session_id": session_id,
                "had_failure": bool(had_failure),
            }
        )

    async def record_srs_attempt(
        self,
        user_id: str,
        item_id: str,
        is_correct: bool,
        is_reveal: bool = False,
    ) -> dict:
        now_ts = datetime.now(timezone.utc).timestamp()
        for r in self.srs_reviews.get(user_id) or []:
            if str(r.get("item_id")) == str(item_id) and not r.get("is_completed"):
                if is_reveal:
                    r["points"] = 0
                    r["last_revealed_ts"] = now_ts
                    r["attempts_count"] = int(r.get("attempts_count") or 0) + 1
                    return {"found": True, "passed_srs": False, "tainted": True}
                attempts = int(r.get("attempts_count") or 0) + 1
                correct = int(r.get("correct_attempts") or 0) + (1 if is_correct else 0)
                points = (int(r.get("points") or 0) + 1) if is_correct else max(0, int(r.get("points") or 0) - 1)
                last_rev = r.get("last_revealed_ts")
                tainted = last_rev is not None and (now_ts - float(last_rev)) < 600
                passed = (not tainted) and ((attempts == 1 and is_correct) or points >= 4)
                r["attempts_count"] = attempts
                r["correct_attempts"] = correct
                r["points"] = points
                if passed:
                    r["is_completed"] = True
                    r["points_at_completion"] = points
                return {"found": True, "passed_srs": passed, "tainted": tainted}
        return {"found": False, "passed_srs": False, "tainted": False}

    async def record_graded_item(
        self,
        user_id: str,
        session_id: str,
        mode_key: Optional[str],
        item_key: str,
        action: str,
        earned_xp: int,
        is_correct: bool,
        effective_cat: str,
        is_srs_mode: bool = False,
    ) -> dict:
        lock = self._session_locks.setdefault((user_id, session_id), asyncio.Lock())
        async with lock:
            sess = self.quiz_sessions.get((user_id, session_id))
            if not sess or sess.get("status") != "active":
                raise HTTPException(status_code=400, detail="Invalid or inactive quiz session.")
            sess_cat = str(sess.get("category") or "random").lower()
            if sess_cat not in ("all", "random", "srs") and effective_cat.lower() != sess_cat:
                raise HTTPException(status_code=400, detail="Item category does not match active quiz session.")

            tainted = False
            eff_xp = max(0, int(earned_xp))
            eff_correct = bool(is_correct)

            if not is_srs_mode and mode_key:
                batch = self.batches.get((user_id, mode_key))
                if batch is not None:
                    bmeta = dict(batch.get("metadata") or {})
                    revealed = list(bmeta.get("revealed_ids") or [])
                    if item_key in revealed:
                        tainted = True
                        eff_xp = 0
                        eff_correct = False
                    elif action in ("reveal", "grade"):
                        revealed.append(item_key)
                        bmeta["revealed_ids"] = revealed
                        batch["metadata"] = bmeta

            if is_srs_mode and action == "grade" and eff_xp > 0:
                item_str = str(item_key)
                base_id = item_str.split("_", 1)[0]
                for r in self.srs_reviews.get(user_id, []):
                    if str(r.get("item_id")) in (item_str, base_id):
                        if r.get("xp_awarded"):
                            tainted = True
                            eff_xp = 0
                            eff_correct = False
                        else:
                            r["xp_awarded"] = True
                        break

            if action == "reveal":
                tainted = True
                eff_xp = 0
                eff_correct = False

            rcpt_key = f"quiz_receipt:{session_id}"
            rcpt_row = self.batches.get((user_id, rcpt_key))
            if not rcpt_row:
                rcpt_row = {
                    "user_id": user_id,
                    "mode_key": rcpt_key,
                    "active_ids": [],
                    "seen_ids": [],
                    "batch_issued_at": datetime.now(timezone.utc).isoformat(),
                    "metadata": {"category": sess_cat, "queue_length": sess.get("queue_length", 10)},
                }
                self.batches[(user_id, rcpt_key)] = rcpt_row

            rcpt = dict(rcpt_row.get("metadata") or {})
            graded = dict(rcpt.get("graded") or {})
            if item_key in graded:
                return {
                    "already_graded": True,
                    "xp_awarded": 0,
                    "tainted": tainted,
                    "had_failure": bool(rcpt.get("had_failure")),
                }

            graded[item_key] = "revealed" if (action == "reveal" or tainted) else ("correct" if eff_correct else "incorrect")
            score = int(rcpt.get("score") or 0) + eff_xp
            corr = int(rcpt.get("correct_count") or 0) + (1 if eff_correct else 0)
            cur_streak = (int(rcpt.get("current_streak") or 0) + 1) if eff_correct else 0
            max_streak = max(int(rcpt.get("max_streak") or 0), cur_streak)
            had_failure = bool(rcpt.get("had_failure")) or (action == "reveal") or tainted or (not eff_correct)
            rcpt.update(
                {
                    "graded": graded,
                    "score": score,
                    "correct_count": corr,
                    "current_streak": cur_streak,
                    "max_streak": max_streak,
                    "had_failure": had_failure,
                    "category": sess_cat,
                    "queue_length": sess.get("queue_length", 10),
                }
            )
            rcpt_row["metadata"] = rcpt
            return {
                "already_graded": False,
                "xp_awarded": eff_xp,
                "tainted": tainted,
                "had_failure": had_failure,
            }

    async def mark_quiz_session_completed(self, user_id: str, session_id: str) -> None:
        sess = self.quiz_sessions.get((user_id, session_id))
        if sess and sess.get("status") == "active":
            sess["status"] = "completed"
            sess["completed_at"] = datetime.now(timezone.utc).isoformat()

    async def record_mock_part_submission(
        self,
        user_id: str,
        mode_key: str,
        part: str,
        new_answers: dict,
        cooldown_seconds: int = 600,
        partial_prune: bool = False,
        pace_seconds: float = 2.5,
    ) -> dict:
        lock = self._batch_locks.setdefault((user_id, mode_key), asyncio.Lock())
        async with lock:
            row = self.batches.get((user_id, mode_key))
            if not row:
                return {"status": "NOT_FOUND"}
            meta = dict(row.get("metadata") or {})
            exam_payload = dict(meta.get("exam_payload") or {})
            pre_prune_payload = {
                **exam_payload,
                "part1": {**(exam_payload.get("part1") or {}), "questions": list((exam_payload.get("part1") or {}).get("questions") or [])},
                "part2": {**(exam_payload.get("part2") or {}), "questions": list((exam_payload.get("part2") or {}).get("questions") or [])},
            }
            p1_qs = pre_prune_payload["part1"]["questions"]
            p2_qs = pre_prune_payload["part2"]["questions"]
            now = datetime.now(timezone.utc)
            raw_ts = str(row.get("batch_issued_at") or now.isoformat()).replace("Z", "+00:00")
            issued_at = datetime.fromisoformat(raw_ts)
            if issued_at.tzinfo is None:
                issued_at = issued_at.replace(tzinfo=timezone.utc)
            elapsed = (now - issued_at).total_seconds()
            part_str = str(part).lower()

            if partial_prune:
                p1_ids = {str(q.get("id")) for q in p1_qs if isinstance(q, dict) and q.get("id") is not None}
                p2_ids = {str(q.get("id")) for q in p2_qs if isinstance(q, dict) and q.get("id") is not None}
                answered_ids = {
                    str(k)
                    for k, v in (new_answers or {}).items()
                    if str(v or "").strip()
                    and (
                        (part_str in ("1", "both") and str(k) in p1_ids)
                        or (part_str in ("2", "both") and str(k) in p2_ids)
                    )
                }
                if answered_ids and elapsed < len(answered_ids) * pace_seconds:
                    wait_s = int((len(answered_ids) * pace_seconds) - elapsed) + 1
                    return {"status": "PACE_LIMIT", "wait_seconds": max(1, wait_s)}

                rem_p1 = [q for q in p1_qs if str(q.get("id")) not in answered_ids] if part_str in ("1", "both") else p1_qs
                rem_p2 = [q for q in p2_qs if str(q.get("id")) not in answered_ids] if part_str in ("2", "both") else p2_qs
                new_p1 = len(rem_p1) == 0
                new_p2 = len(rem_p2) == 0
                will_complete = new_p1 and new_p2

                merged_answers = {str(k): str(v) for k, v in (meta.get("submitted_answers") or {}).items()}
                for k, v in (new_answers or {}).items():
                    merged_answers[str(k)] = str(v)

                answered_p2_ids = [str(q.get("id")) for q in p2_qs if isinstance(q, dict) and str(q.get("id")) in answered_ids]
                last_listening = list(dict.fromkeys([str(x) for x in (meta.get("last_completed_listening_ids") or [])] + answered_p2_ids))

                if isinstance(exam_payload.get("part1"), dict):
                    exam_payload["part1"] = {**exam_payload["part1"], "questions": rem_p1}
                if isinstance(exam_payload.get("part2"), dict):
                    exam_payload["part2"] = {**exam_payload["part2"], "questions": rem_p2}

                row["active_ids"] = [str(q["id"]) for q in rem_p1 + rem_p2 if isinstance(q, dict) and q.get("id") is not None]
                row["seen_ids"] = list(dict.fromkeys([str(x) for x in (row.get("seen_ids") or [])] + list(answered_ids)))
                if answered_ids:
                    row["batch_issued_at"] = now.isoformat()

                meta["part1_submitted"] = new_p1
                meta["part2_submitted"] = new_p2
                meta["completed"] = will_complete
                meta["submitted_answers"] = merged_answers
                meta["exam_payload"] = exam_payload
                meta["last_completed_listening_ids"] = last_listening

                if will_complete:
                    row["active_ids"] = []
                    meta.pop("exam_payload", None)
                    meta.pop("submitted_answers", None)

                row["metadata"] = meta
                return {
                    "status": "OK",
                    "part1_submitted": new_p1,
                    "part2_submitted": new_p2,
                    "completed": will_complete,
                    "remaining_part1_count": len(rem_p1),
                    "remaining_part2_count": len(rem_p2),
                    "merged_answers": merged_answers,
                    "exam_payload": pre_prune_payload,
                }

            new_p1 = bool(meta.get("part1_submitted")) or part_str in ("1", "both")
            new_p2 = bool(meta.get("part2_submitted")) or part_str in ("2", "both")
            will_complete = new_p1 and new_p2
            if will_complete and elapsed < cooldown_seconds:
                return {"status": "PACE_LIMIT", "wait_seconds": int(cooldown_seconds - elapsed) + 1}

            merged_answers = {str(k): str(v) for k, v in (meta.get("submitted_answers") or {}).items()}
            for k, v in (new_answers or {}).items():
                merged_answers[str(k)] = str(v)
            meta["part1_submitted"] = new_p1
            meta["part2_submitted"] = new_p2
            meta["completed"] = will_complete
            meta["submitted_answers"] = merged_answers

            if will_complete:
                p2 = (exam_payload.get("part2") or {}).get("questions") or exam_payload.get("part2_listening") or []
                last_listening = list(dict.fromkeys(str(q["id"]) for q in p2 if isinstance(q, dict) and q.get("id") is not None))
                seen = list(dict.fromkeys([str(x) for x in (row.get("seen_ids") or [])] + [str(x) for x in (row.get("active_ids") or [])]))
                row["active_ids"] = []
                row["seen_ids"] = seen
                row["batch_issued_at"] = now.isoformat()
                meta.pop("exam_payload", None)
                meta.pop("submitted_answers", None)
                meta["last_completed_listening_ids"] = last_listening

            row["metadata"] = meta
            return {
                "status": "OK",
                "part1_submitted": new_p1,
                "part2_submitted": new_p2,
                "completed": will_complete,
                "remaining_part1_count": 0 if new_p1 else len(p1_qs),
                "remaining_part2_count": 0 if new_p2 else len(p2_qs),
                "merged_answers": merged_answers,
                "exam_payload": pre_prune_payload,
            }

    async def get_user_issued_item_ids(self, user_id: str) -> set[str]:
        allowed: set[str] = set()
        for (uid, mk), row in self.batches.items():
            if uid != user_id or mk.startswith("quiz_receipt:") or mk.startswith("mock_exam:"):
                continue
            for qid in row.get("active_ids") or []:
                allowed.add(str(qid))
            for qid in row.get("seen_ids") or []:
                allowed.add(str(qid))
        return allowed

    async def get_user_authorized_mock_listening_ids(self, user_id: str) -> set[str]:
        allowed: set[str] = set()
        for (uid, mk), row in self.batches.items():
            if uid != user_id or not mk.startswith("mock_exam:"):
                continue
            meta = row.get("metadata") or {}
            for qid in meta.get("last_completed_listening_ids") or []:
                allowed.add(str(qid))
            if meta.get("part2_submitted") is True:
                p2 = (meta.get("exam_payload") or {}).get("part2") or {}
                for q in p2.get("questions") or []:
                    if isinstance(q, dict) and q.get("id") is not None:
                        allowed.add(str(q["id"]))
        return allowed

    async def get_user_authorized_listening_ids(self, user_id: str) -> set[str]:
        allowed = await self.get_user_authorized_mock_listening_ids(user_id)
        for r in self.srs_reviews.get(user_id) or []:
            if not r.get("is_completed") and r.get("category") == "listening" and r.get("item_id") is not None:
                allowed.add(str(r["item_id"]))
        for (uid, mk), row in self.batches.items():
            if uid != user_id:
                continue
            if mk.startswith("listening:") or mk.startswith("practice:listening:") or mk.startswith("practice:all:") or mk.startswith("practice:random:"):
                for qid in row.get("active_ids") or []:
                    allowed.add(str(qid))
        return allowed


_DEFAULT_STORE: Optional[SupabaseBatchStore] = None


def get_batch_store() -> BaseBatchStore:
    global _DEFAULT_STORE
    if _DEFAULT_STORE is None:
        _DEFAULT_STORE = SupabaseBatchStore(
            settings.next_public_supabase_url or "",
            settings.supabase_service_role_key or "",
        )
    return _DEFAULT_STORE


async def close_batch_store() -> None:
    global _DEFAULT_STORE
    if _DEFAULT_STORE is not None:
        await _DEFAULT_STORE.close()
        _DEFAULT_STORE = None
