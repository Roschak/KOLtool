from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any, Protocol

import httpx

from .db import db_session, expiry_iso, get_db_path, init_db, utc_iso
from .supabase_client import SupabaseConfig, load_supabase_config


class Repository(Protocol):
    backend_name: str

    def get_user_by_email(self, email: str) -> dict[str, Any] | None: ...
    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None: ...
    def create_user(self, email: str, stored_password_hash: str, role: str) -> dict[str, Any]: ...
    def update_user_password(self, user_id: str, stored_password_hash: str) -> None: ...
    def delete_user_sessions(self, user_id: str, except_session_id: str | None = None) -> int: ...
    def list_users_with_device_counts(self) -> list[dict[str, Any]]: ...

    def purge_expired_user_sessions(self, user_id: str, now_iso: str) -> None: ...
    def list_user_device_sessions(self, user_id: str) -> list[dict[str, Any]]: ...
    def create_device_session(
        self,
        user_id: str,
        device_id: str,
        device_name: str,
        token_hash: str,
        now_iso: str,
        expires_at: str,
    ) -> str: ...
    def update_device_session(
        self,
        session_id: str,
        device_name: str,
        token_hash: str,
        now_iso: str,
        expires_at: str,
    ) -> None: ...
    def delete_device_session(self, session_id: str) -> None: ...
    def get_session_with_user(
        self, session_id: str, user_id: str, device_id: str
    ) -> dict[str, Any] | None: ...
    def touch_device_session(self, session_id: str, now_iso: str) -> None: ...

    def list_campaigns(self, owner_id: str) -> list[dict[str, Any]]: ...
    def create_campaign(self, owner_id: str, data: dict[str, Any]) -> dict[str, Any]: ...
    def get_campaign(self, campaign_id: str) -> dict[str, Any] | None: ...
    def update_campaign(self, campaign_id: str, fields: dict[str, Any]) -> dict[str, Any]: ...
    def delete_campaign(self, campaign_id: str) -> None: ...

    def list_deliverables(self, campaign_id: str) -> list[dict[str, Any]]: ...
    def upsert_deliverables(self, campaign_id: str, items: list[dict[str, Any]]) -> dict[str, int]: ...
    def replace_deliverables(self, campaign_id: str, items: list[dict[str, Any]]) -> dict[str, int]: ...
    def get_deliverable(self, deliverable_id: str, campaign_id: str) -> dict[str, Any] | None: ...
    def patch_deliverable(self, deliverable_id: str, fields: dict[str, Any]) -> dict[str, Any]: ...

    def run_retention_cleanup(self, now_iso: str) -> dict[str, Any]: ...


class SqliteRepository:
    backend_name = "sqlite"

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = init_db(db_path or get_db_path())

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        with db_session(self.db_path) as conn:
            row = conn.execute(
                "SELECT id, email, password_hash, password_salt, role, created_at FROM users WHERE email = ?",
                (email.strip().lower(),),
            ).fetchone()
            return dict(row) if row else None

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        with db_session(self.db_path) as conn:
            row = conn.execute(
                "SELECT id, email, password_hash, password_salt, role, created_at FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            return dict(row) if row else None

    def create_user(self, email: str, stored_password_hash: str, role: str) -> dict[str, Any]:
        uid = str(uuid.uuid4())
        now = utc_iso()
        parts = stored_password_hash.split("$", 2)
        salt = parts[1] if len(parts) == 3 else ""
        with db_session(self.db_path) as conn:
            conn.execute(
                """
                INSERT INTO users (id, email, password_hash, password_salt, role, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (uid, email.strip().lower(), stored_password_hash, salt, role, now),
            )
        return {"user_id": uid, "email": email.strip().lower(), "role": role}

    def update_user_password(self, user_id: str, stored_password_hash: str) -> None:
        parts = stored_password_hash.split("$", 2)
        salt = parts[1] if len(parts) == 3 else ""
        with db_session(self.db_path) as conn:
            conn.execute(
                "UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?",
                (stored_password_hash, salt, user_id),
            )

    def delete_user_sessions(self, user_id: str, except_session_id: str | None = None) -> int:
        with db_session(self.db_path) as conn:
            if except_session_id:
                cur = conn.execute(
                    "DELETE FROM device_sessions WHERE user_id = ? AND id != ?",
                    (user_id, except_session_id),
                )
            else:
                cur = conn.execute(
                    "DELETE FROM device_sessions WHERE user_id = ?",
                    (user_id,),
                )
            return int(cur.rowcount or 0)

    def list_users_with_device_counts(self) -> list[dict[str, Any]]:
        with db_session(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT u.id, u.email, u.role, u.created_at,
                       (SELECT COUNT(*) FROM device_sessions d WHERE d.user_id = u.id) AS active_devices_count
                FROM users u
                ORDER BY u.created_at ASC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def purge_expired_user_sessions(self, user_id: str, now_iso: str) -> None:
        with db_session(self.db_path) as conn:
            conn.execute(
                "DELETE FROM device_sessions WHERE user_id = ? AND expires_at <= ?",
                (user_id, now_iso),
            )

    def list_user_device_sessions(self, user_id: str) -> list[dict[str, Any]]:
        with db_session(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT id, device_id, device_name, created_at, last_seen_at, expires_at
                FROM device_sessions
                WHERE user_id = ?
                ORDER BY last_seen_at DESC
                """,
                (user_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def create_device_session(
        self,
        user_id: str,
        device_id: str,
        device_name: str,
        token_hash: str,
        now_iso: str,
        expires_at: str,
    ) -> str:
        sid = str(uuid.uuid4())
        with db_session(self.db_path) as conn:
            conn.execute(
                """
                INSERT INTO device_sessions (id, user_id, device_id, device_name, token_hash, created_at, last_seen_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (sid, user_id, device_id, device_name, token_hash, now_iso, now_iso, expires_at),
            )
        return sid

    def update_device_session(
        self,
        session_id: str,
        device_name: str,
        token_hash: str,
        now_iso: str,
        expires_at: str,
    ) -> None:
        with db_session(self.db_path) as conn:
            conn.execute(
                """
                UPDATE device_sessions
                SET device_name = ?, token_hash = ?, last_seen_at = ?, expires_at = ?
                WHERE id = ?
                """,
                (device_name, token_hash, now_iso, expires_at, session_id),
            )

    def delete_device_session(self, session_id: str) -> None:
        with db_session(self.db_path) as conn:
            conn.execute("DELETE FROM device_sessions WHERE id = ?", (session_id,))

    def get_session_with_user(
        self, session_id: str, user_id: str, device_id: str
    ) -> dict[str, Any] | None:
        with db_session(self.db_path) as conn:
            row = conn.execute(
                """
                SELECT s.id, s.token_hash, s.expires_at, u.email, u.role
                FROM device_sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.id = ? AND s.user_id = ? AND s.device_id = ?
                """,
                (session_id, user_id, device_id),
            ).fetchone()
            return dict(row) if row else None

    def touch_device_session(self, session_id: str, now_iso: str) -> None:
        with db_session(self.db_path) as conn:
            conn.execute(
                "UPDATE device_sessions SET last_seen_at = ? WHERE id = ?",
                (now_iso, session_id),
            )

    def list_campaigns(self, owner_id: str) -> list[dict[str, Any]]:
        with db_session(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT c.*,
                       (SELECT COUNT(*) FROM campaign_deliverables d WHERE d.campaign_id = c.id) AS deliverables_count
                FROM campaign_folders c
                WHERE c.owner_id = ?
                ORDER BY c.created_at DESC
                """,
                (owner_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def create_campaign(self, owner_id: str, data: dict[str, Any]) -> dict[str, Any]:
        cid = str(uuid.uuid4())
        now = utc_iso()
        exp = expiry_iso(90)
        with db_session(self.db_path) as conn:
            conn.execute(
                """
                INSERT INTO campaign_folders (
                    id, owner_id, name, brand_name, sub_category, grid_month,
                    budget_idr, target_kol_count, target_deliverables_count,
                    target_views_kpi, target_engagement_kpi, created_at, expires_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cid,
                    owner_id,
                    data["name"],
                    data["brand_name"],
                    data["sub_category"],
                    data["grid_month"],
                    data["budget_idr"],
                    data["target_kol_count"],
                    data["target_deliverables_count"],
                    data["target_views_kpi"],
                    data["target_engagement_kpi"],
                    now,
                    exp,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM campaign_folders WHERE id = ?", (cid,)).fetchone()
            return dict(row)

    def get_campaign(self, campaign_id: str) -> dict[str, Any] | None:
        with db_session(self.db_path) as conn:
            row = conn.execute(
                "SELECT * FROM campaign_folders WHERE id = ?", (campaign_id,)
            ).fetchone()
            return dict(row) if row else None

    def update_campaign(self, campaign_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        payload = {**fields, "updated_at": utc_iso()}
        with db_session(self.db_path) as conn:
            set_clause = ", ".join(f"{k} = ?" for k in payload)
            conn.execute(
                f"UPDATE campaign_folders SET {set_clause} WHERE id = ?",
                [*payload.values(), campaign_id],
            )
            row = conn.execute(
                "SELECT * FROM campaign_folders WHERE id = ?", (campaign_id,)
            ).fetchone()
            return dict(row)

    def delete_campaign(self, campaign_id: str) -> None:
        with db_session(self.db_path) as conn:
            conn.execute("DELETE FROM campaign_folders WHERE id = ?", (campaign_id,))

    def list_deliverables(self, campaign_id: str) -> list[dict[str, Any]]:
        with db_session(self.db_path) as conn:
            rows = conn.execute(
                "SELECT * FROM campaign_deliverables WHERE campaign_id = ? ORDER BY rowid ASC",
                (campaign_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def upsert_deliverables(self, campaign_id: str, items: list[dict[str, Any]]) -> dict[str, int]:
        inserted = 0
        updated = 0
        with db_session(self.db_path) as conn:
            for item in items:
                norm_url = item["normalized_url"]
                existing = (
                    conn.execute(
                        "SELECT id FROM campaign_deliverables WHERE campaign_id = ? AND normalized_url = ?",
                        (campaign_id, norm_url),
                    ).fetchone()
                    if norm_url
                    else None
                )
                if existing:
                    conn.execute(
                        """
                        UPDATE campaign_deliverables
                        SET kol_canonical_name = ?, username = ?, platform = ?, deliverable_type = ?,
                            followers = ?, tier = ?, persona = ?, phase = ?, post_date = ?,
                            rate_idr = ?, actual_views = ?, boosted_views = ?,
                            likes = ?, comments = ?, shares = ?, saves = ?,
                            metrics_status = ?, metric_source = ?, remarks = ?, last_updated_utc = ?
                        WHERE id = ?
                        """,
                        (
                            item["kol_canonical_name"],
                            item["username"],
                            item["platform"],
                            item["deliverable_type"],
                            item["followers"],
                            item["tier"],
                            item["persona"],
                            item["phase"],
                            item["post_date"],
                            item["rate_idr"],
                            item["actual_views"],
                            item["boosted_views"],
                            item["likes"],
                            item["comments"],
                            item["shares"],
                            item["saves"],
                            item["metrics_status"],
                            item["metric_source"],
                            item["remarks"],
                            item["last_updated_utc"],
                            existing["id"],
                        ),
                    )
                    updated += 1
                else:
                    did = str(uuid.uuid4())
                    conn.execute(
                        """
                        INSERT INTO campaign_deliverables (
                            id, campaign_id, kol_canonical_name, username, platform, deliverable_type,
                            followers, tier, persona, phase, post_date, link_post, normalized_url,
                            rate_idr, actual_views, boosted_views, likes, comments, shares, saves,
                            metrics_status, metric_source, remarks, last_updated_utc
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            did,
                            campaign_id,
                            item["kol_canonical_name"],
                            item["username"],
                            item["platform"],
                            item["deliverable_type"],
                            item["followers"],
                            item["tier"],
                            item["persona"],
                            item["phase"],
                            item["post_date"],
                            item["link_post"],
                            norm_url,
                            item["rate_idr"],
                            item["actual_views"],
                            item["boosted_views"],
                            item["likes"],
                            item["comments"],
                            item["shares"],
                            item["saves"],
                            item["metrics_status"],
                            item["metric_source"],
                            item["remarks"],
                            item["last_updated_utc"],
                        ),
                    )
                    inserted += 1
            conn.execute(
                "UPDATE campaign_folders SET updated_at = ? WHERE id = ?",
                (utc_iso(), campaign_id),
            )
        return {"inserted": inserted, "updated": updated}

    def replace_deliverables(self, campaign_id: str, items: list[dict[str, Any]]) -> dict[str, int]:
        deduped: list[dict[str, Any]] = []
        seen_idx: dict[str, int] = {}
        for item in items:
            norm = str(item.get("normalized_url") or "")
            if norm:
                if norm in seen_idx:
                    deduped[seen_idx[norm]] = item
                    continue
                seen_idx[norm] = len(deduped)
            deduped.append(item)

        with db_session(self.db_path) as conn:
            conn.execute("DELETE FROM campaign_deliverables WHERE campaign_id = ?", (campaign_id,))
            conn.execute(
                "UPDATE campaign_folders SET updated_at = ? WHERE id = ?",
                (utc_iso(), campaign_id),
            )
        if not deduped:
            return {"inserted": 0, "updated": 0}
        return self.upsert_deliverables(campaign_id, deduped)

    def get_deliverable(self, deliverable_id: str, campaign_id: str) -> dict[str, Any] | None:
        with db_session(self.db_path) as conn:
            row = conn.execute(
                "SELECT * FROM campaign_deliverables WHERE id = ? AND campaign_id = ?",
                (deliverable_id, campaign_id),
            ).fetchone()
            return dict(row) if row else None

    def patch_deliverable(self, deliverable_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        with db_session(self.db_path) as conn:
            set_clause = ", ".join(f"{k} = ?" for k in fields)
            conn.execute(
                f"UPDATE campaign_deliverables SET {set_clause} WHERE id = ?",
                [*fields.values(), deliverable_id],
            )
            row = conn.execute(
                "SELECT * FROM campaign_deliverables WHERE id = ?", (deliverable_id,)
            ).fetchone()
            if row:
                conn.execute(
                    "UPDATE campaign_folders SET updated_at = ? WHERE id = ?",
                    (utc_iso(), str(row["campaign_id"])),
                )
            return dict(row)

    def run_retention_cleanup(self, now_iso: str) -> dict[str, Any]:
        with db_session(self.db_path) as conn:
            expired_rows = conn.execute(
                "SELECT id FROM campaign_folders WHERE expires_at <= ?",
                (now_iso,),
            ).fetchall()
            expired_ids = [str(r["id"]) for r in expired_rows]
            if expired_ids:
                placeholders = ",".join("?" for _ in expired_ids)
                conn.execute(
                    f"DELETE FROM campaign_folders WHERE id IN ({placeholders})",
                    expired_ids,
                )
            conn.execute(
                """
                INSERT INTO retention_audit_logs (purged_campaigns_count, purged_campaign_ids, executed_at_utc)
                VALUES (?, ?, ?)
                """,
                (len(expired_ids), json.dumps(expired_ids), now_iso),
            )
        return {
            "purged_count": len(expired_ids),
            "purged_campaign_ids": expired_ids,
            "executed_at_utc": now_iso,
        }


class SupabaseRestRepository:
    """
    Production PostgreSQL persistence via Supabase PostgREST (/rest/v1) using
    the backend-only Secret Key (service_role), keeping RLS strictly closed to clients.
    """

    backend_name = "supabase"

    def __init__(
        self,
        config: SupabaseConfig | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.config = config or load_supabase_config()
        if not self.config.is_storage_ready:
            raise ValueError("SUPABASE_URL dan SUPABASE_SECRET_KEY wajib diisi.")
        self._rest_base = f"{self.config.url}/rest/v1"
        self._headers = {
            "apikey": self.config.service_role_key,
            "Authorization": f"Bearer {self.config.service_role_key}",
            "Content-Type": "application/json",
        }
        self._client = httpx.Client(transport=transport, timeout=20.0)

    def _req(
        self,
        method: str,
        path: str,
        params: dict[str, str] | None = None,
        json_body: Any = None,
        prefer: str | None = None,
    ) -> Any:
        headers = dict(self._headers)
        if prefer:
            headers["Prefer"] = prefer
        resp = self._client.request(
            method,
            f"{self._rest_base}{path}",
            params=params,
            json=json_body,
            headers=headers,
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Supabase REST {resp.status_code}: {resp.text[:300]}")
        if not resp.content:
            return None
        return resp.json()

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        rows = self._req(
            "GET",
            "/agency_accounts",
            params={"email": f"eq.{email.strip().lower()}", "select": "*", "limit": "1"},
        )
        return rows[0] if rows else None

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        rows = self._req(
            "GET",
            "/agency_accounts",
            params={"id": f"eq.{user_id}", "select": "*", "limit": "1"},
        )
        return rows[0] if rows else None

    def create_user(self, email: str, stored_password_hash: str, role: str) -> dict[str, Any]:
        uid = str(uuid.uuid4())
        rows = self._req(
            "POST",
            "/agency_accounts",
            json_body={
                "id": uid,
                "email": email.strip().lower(),
                "password_hash": stored_password_hash,
                "role": role,
            },
            prefer="return=representation",
        )
        created = rows[0]
        return {"user_id": str(created["id"]), "email": str(created["email"]), "role": str(created["role"])}

    def update_user_password(self, user_id: str, stored_password_hash: str) -> None:
        self._req(
            "PATCH",
            "/agency_accounts",
            params={"id": f"eq.{user_id}"},
            json_body={"password_hash": stored_password_hash},
        )

    def delete_user_sessions(self, user_id: str, except_session_id: str | None = None) -> int:
        params: dict[str, str] = {"user_id": f"eq.{user_id}"}
        if except_session_id:
            params["id"] = f"neq.{except_session_id}"
        deleted = self._req(
            "DELETE",
            "/device_sessions",
            params=params,
            prefer="return=representation",
        )
        return len(deleted) if isinstance(deleted, list) else 0

    def list_users_with_device_counts(self) -> list[dict[str, Any]]:
        users = self._req(
            "GET",
            "/agency_accounts",
            params={"select": "id,email,role,created_at", "order": "created_at.asc"},
        )
        sessions = self._req(
            "GET",
            "/device_sessions",
            params={"select": "user_id"},
        )
        counts: dict[str, int] = {}
        for s in sessions:
            u = str(s["user_id"])
            counts[u] = counts.get(u, 0) + 1
        return [{**u, "active_devices_count": counts.get(str(u["id"]), 0)} for u in users]

    def purge_expired_user_sessions(self, user_id: str, now_iso: str) -> None:
        self._req(
            "DELETE",
            "/device_sessions",
            params={"user_id": f"eq.{user_id}", "expires_at": f"lte.{now_iso}"},
        )

    def list_user_device_sessions(self, user_id: str) -> list[dict[str, Any]]:
        return self._req(
            "GET",
            "/device_sessions",
            params={
                "user_id": f"eq.{user_id}",
                "select": "id,device_id,device_name,created_at,last_seen_at,expires_at",
                "order": "last_seen_at.desc",
            },
        )

    def create_device_session(
        self,
        user_id: str,
        device_id: str,
        device_name: str,
        token_hash: str,
        now_iso: str,
        expires_at: str,
    ) -> str:
        sid = str(uuid.uuid4())
        self._req(
            "POST",
            "/device_sessions",
            json_body={
                "id": sid,
                "user_id": user_id,
                "device_id": device_id,
                "device_name": device_name,
                "token_hash": token_hash,
                "created_at": now_iso,
                "last_seen_at": now_iso,
                "expires_at": expires_at,
            },
        )
        return sid

    def update_device_session(
        self,
        session_id: str,
        device_name: str,
        token_hash: str,
        now_iso: str,
        expires_at: str,
    ) -> None:
        self._req(
            "PATCH",
            "/device_sessions",
            params={"id": f"eq.{session_id}"},
            json_body={
                "device_name": device_name,
                "token_hash": token_hash,
                "last_seen_at": now_iso,
                "expires_at": expires_at,
            },
        )

    def delete_device_session(self, session_id: str) -> None:
        self._req("DELETE", "/device_sessions", params={"id": f"eq.{session_id}"})

    def get_session_with_user(
        self, session_id: str, user_id: str, device_id: str
    ) -> dict[str, Any] | None:
        rows = self._req(
            "GET",
            "/device_sessions",
            params={
                "id": f"eq.{session_id}",
                "user_id": f"eq.{user_id}",
                "device_id": f"eq.{device_id}",
                "select": "id,token_hash,expires_at",
                "limit": "1",
            },
        )
        if not rows:
            return None
        user_rows = self._req(
            "GET",
            "/agency_accounts",
            params={"id": f"eq.{user_id}", "select": "email,role", "limit": "1"},
        )
        if not user_rows:
            return None
        return {**rows[0], "email": user_rows[0]["email"], "role": user_rows[0]["role"]}

    def touch_device_session(self, session_id: str, now_iso: str) -> None:
        self._req(
            "PATCH",
            "/device_sessions",
            params={"id": f"eq.{session_id}"},
            json_body={"last_seen_at": now_iso},
        )

    def list_campaigns(self, owner_id: str) -> list[dict[str, Any]]:
        folders = self._req(
            "GET",
            "/campaign_folders",
            params={
                "owner_id": f"eq.{owner_id}",
                "select": "*",
                "order": "created_at.desc",
            },
        )
        if not folders:
            return []
        ids = ",".join(str(f["id"]) for f in folders)
        delivs = self._req(
            "GET",
            "/campaign_deliverables",
            params={"campaign_id": f"in.({ids})", "select": "campaign_id"},
        )
        counts: dict[str, int] = {}
        for d in delivs:
            cid = str(d["campaign_id"])
            counts[cid] = counts.get(cid, 0) + 1
        return [{**f, "deliverables_count": counts.get(str(f["id"]), 0)} for f in folders]

    def create_campaign(self, owner_id: str, data: dict[str, Any]) -> dict[str, Any]:
        now = utc_iso()
        exp = expiry_iso(90)
        rows = self._req(
            "POST",
            "/campaign_folders",
            json_body={
                "id": str(uuid.uuid4()),
                "owner_id": owner_id,
                "name": data["name"],
                "brand_name": data["brand_name"],
                "sub_category": data["sub_category"],
                "grid_month": data["grid_month"],
                "budget_idr": data["budget_idr"],
                "target_kol_count": data["target_kol_count"],
                "target_deliverables_count": data["target_deliverables_count"],
                "target_views_kpi": data["target_views_kpi"],
                "target_engagement_kpi": data["target_engagement_kpi"],
                "created_at": now,
                "expires_at": exp,
                "updated_at": now,
            },
            prefer="return=representation",
        )
        return rows[0]

    def get_campaign(self, campaign_id: str) -> dict[str, Any] | None:
        rows = self._req(
            "GET",
            "/campaign_folders",
            params={"id": f"eq.{campaign_id}", "select": "*", "limit": "1"},
        )
        return rows[0] if rows else None

    def update_campaign(self, campaign_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        rows = self._req(
            "PATCH",
            "/campaign_folders",
            params={"id": f"eq.{campaign_id}"},
            json_body={**fields, "updated_at": utc_iso()},
            prefer="return=representation",
        )
        return rows[0]

    def delete_campaign(self, campaign_id: str) -> None:
        self._req("DELETE", "/campaign_folders", params={"id": f"eq.{campaign_id}"})

    def list_deliverables(self, campaign_id: str) -> list[dict[str, Any]]:
        return self._req(
            "GET",
            "/campaign_deliverables",
            params={
                "campaign_id": f"eq.{campaign_id}",
                "select": "*",
                "order": "last_updated_utc.asc.nullslast",
            },
        )

    def upsert_deliverables(self, campaign_id: str, items: list[dict[str, Any]]) -> dict[str, int]:
        inserted = 0
        updated = 0
        existing_rows = self._req(
            "GET",
            "/campaign_deliverables",
            params={"campaign_id": f"eq.{campaign_id}", "select": "id,normalized_url"},
        )
        by_url = {
            str(r["normalized_url"]): str(r["id"])
            for r in existing_rows
            if r.get("normalized_url")
        }

        for item in items:
            norm_url = item["normalized_url"]
            existing_id = by_url.get(norm_url) if norm_url else None
            payload = {
                "campaign_id": campaign_id,
                "kol_canonical_name": item["kol_canonical_name"],
                "username": item["username"],
                "platform": item["platform"],
                "deliverable_type": item["deliverable_type"],
                "followers": item["followers"],
                "tier": item["tier"],
                "persona": item["persona"],
                "phase": item["phase"],
                "post_date": item["post_date"],
                "link_post": item["link_post"],
                "normalized_url": norm_url,
                "rate_idr": item["rate_idr"],
                "actual_views": item["actual_views"],
                "boosted_views": item["boosted_views"],
                "likes": item["likes"],
                "comments": item["comments"],
                "shares": item["shares"],
                "saves": item["saves"],
                "metrics_status": item["metrics_status"],
                "metric_source": item["metric_source"],
                "remarks": item["remarks"],
                "last_updated_utc": item["last_updated_utc"],
            }
            if existing_id:
                self._req(
                    "PATCH",
                    "/campaign_deliverables",
                    params={"id": f"eq.{existing_id}"},
                    json_body=payload,
                )
                updated += 1
            else:
                new_id = str(uuid.uuid4())
                self._req(
                    "POST",
                    "/campaign_deliverables",
                    json_body={"id": new_id, **payload},
                )
                if norm_url:
                    by_url[norm_url] = new_id
                inserted += 1

        self._req(
            "PATCH",
            "/campaign_folders",
            params={"id": f"eq.{campaign_id}"},
            json_body={"updated_at": utc_iso()},
        )
        return {"inserted": inserted, "updated": updated}

    def replace_deliverables(self, campaign_id: str, items: list[dict[str, Any]]) -> dict[str, int]:
        deduped: list[dict[str, Any]] = []
        seen_idx: dict[str, int] = {}
        for item in items:
            norm = str(item.get("normalized_url") or "")
            if norm:
                if norm in seen_idx:
                    deduped[seen_idx[norm]] = item
                    continue
                seen_idx[norm] = len(deduped)
            deduped.append(item)

        self._req(
            "DELETE",
            "/campaign_deliverables",
            params={"campaign_id": f"eq.{campaign_id}"},
        )
        inserted = 0
        for start in range(0, len(deduped), 50):
            chunk = deduped[start : start + 50]
            rows_payload = [
                {
                    "id": str(uuid.uuid4()),
                    "campaign_id": campaign_id,
                    "kol_canonical_name": item["kol_canonical_name"],
                    "username": item["username"],
                    "platform": item["platform"],
                    "deliverable_type": item["deliverable_type"],
                    "followers": item["followers"],
                    "tier": item["tier"],
                    "persona": item["persona"],
                    "phase": item["phase"],
                    "post_date": item["post_date"],
                    "link_post": item["link_post"],
                    "normalized_url": item["normalized_url"],
                    "rate_idr": item["rate_idr"],
                    "actual_views": item["actual_views"],
                    "boosted_views": item["boosted_views"],
                    "likes": item["likes"],
                    "comments": item["comments"],
                    "shares": item["shares"],
                    "saves": item["saves"],
                    "metrics_status": item["metrics_status"],
                    "metric_source": item["metric_source"],
                    "remarks": item["remarks"],
                    "last_updated_utc": item["last_updated_utc"],
                }
                for item in chunk
            ]
            self._req("POST", "/campaign_deliverables", json_body=rows_payload)
            inserted += len(chunk)

        self._req(
            "PATCH",
            "/campaign_folders",
            params={"id": f"eq.{campaign_id}"},
            json_body={"updated_at": utc_iso()},
        )
        return {"inserted": inserted, "updated": 0}

    def get_deliverable(self, deliverable_id: str, campaign_id: str) -> dict[str, Any] | None:
        rows = self._req(
            "GET",
            "/campaign_deliverables",
            params={
                "id": f"eq.{deliverable_id}",
                "campaign_id": f"eq.{campaign_id}",
                "select": "*",
                "limit": "1",
            },
        )
        return rows[0] if rows else None

    def patch_deliverable(self, deliverable_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        rows = self._req(
            "PATCH",
            "/campaign_deliverables",
            params={"id": f"eq.{deliverable_id}"},
            json_body=fields,
            prefer="return=representation",
        )
        updated = rows[0]
        if updated.get("campaign_id"):
            self._req(
                "PATCH",
                "/campaign_folders",
                params={"id": f"eq.{updated['campaign_id']}"},
                json_body={"updated_at": utc_iso()},
            )
        return updated

    def run_retention_cleanup(self, now_iso: str) -> dict[str, Any]:
        expired = self._req(
            "GET",
            "/campaign_folders",
            params={"expires_at": f"lte.{now_iso}", "select": "id"},
        )
        expired_ids = [str(r["id"]) for r in expired]
        if expired_ids:
            ids_csv = ",".join(expired_ids)
            self._req(
                "DELETE",
                "/campaign_folders",
                params={"id": f"in.({ids_csv})"},
            )
        self._req(
            "POST",
            "/retention_audit_logs",
            json_body={
                "purged_campaigns_count": len(expired_ids),
                "purged_campaign_ids": expired_ids,
                "executed_at_utc": now_iso,
            },
        )
        return {
            "purged_count": len(expired_ids),
            "purged_campaign_ids": expired_ids,
            "executed_at_utc": now_iso,
        }


def get_repository(db_path: Path | None = None) -> Repository:
    """
    Uses Supabase PostgreSQL (PostgREST) automatically when configured in .env,
    unless an explicit local SQLite db_path is requested (e.g. isolated unit tests).
    """
    if db_path is not None:
        return SqliteRepository(db_path=db_path)
    cfg = load_supabase_config()
    if cfg.is_storage_ready:
        return SupabaseRestRepository(config=cfg)
    return SqliteRepository()
