from __future__ import annotations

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
        raise HTTPException(status_code=502, detail=f"Supabase batch store error ({resp.status_code}): {detail}")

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


class InMemoryBatchStore:
    """In-memory batch store for deterministic unit/integration tests."""

    def __init__(self) -> None:
        self.batches: dict[tuple[str, str], dict] = {}
        self.switch_passes: dict[str, dict] = {}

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
