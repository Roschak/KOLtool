from __future__ import annotations

import asyncio
import json
import os
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

from app.auth import register_user
from app.cleanup_worker import run_retention_cleanup
from app.env_loader import load_env_file
from app.main import create_app
from app.repository import SupabaseRestRepository, get_repository
from app.scraper_service import (
    _enrich_missing_followers,
    _try_free_single_url,
    fetch_instagram_apify_batch,
    fetch_tiktok_apify_batch,
    get_scraper_budget_status,
    normalize_post_url,
    parse_instagram_embed_html,
    parse_instagram_web_json,
    parse_tiktok_rehydration_html,
    reset_scraper_runtime_state,
    scrape_batch,
)
from app.supabase_client import SupabaseConfig, ensure_supabase_bucket_exists
from seed_accounts import seed_two_accounts


class AsgiTestHelper:
    def __init__(self, db_file: Path) -> None:
        self.app = create_app(db_path=db_file)
        self.transport = httpx.ASGITransport(app=self.app)

    def request(
        self,
        method: str,
        url: str,
        json_body: Any = None,
        headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        async def _call() -> httpx.Response:
            async with httpx.AsyncClient(
                transport=self.transport, base_url="http://testserver"
            ) as client:
                return await client.request(method, url, json=json_body, headers=headers)

        return asyncio.run(_call())

    def get(self, url: str, headers: dict[str, str] | None = None) -> httpx.Response:
        return self.request("GET", url, headers=headers)

    def post(
        self, url: str, json: Any = None, headers: dict[str, str] | None = None
    ) -> httpx.Response:
        return self.request("POST", url, json_body=json, headers=headers)

    def patch(
        self, url: str, json: Any = None, headers: dict[str, str] | None = None
    ) -> httpx.Response:
        return self.request("PATCH", url, json_body=json, headers=headers)

    def put(
        self, url: str, json: Any = None, headers: dict[str, str] | None = None
    ) -> httpx.Response:
        return self.request("PUT", url, json_body=json, headers=headers)

    def delete(self, url: str, headers: dict[str, str] | None = None) -> httpx.Response:
        return self.request("DELETE", url, headers=headers)


def test_superadmin_rbac_and_closed_public_registration(tmp_path: Path) -> None:
    db_file = tmp_path / "test_rbac.db"
    client = AsgiTestHelper(db_file)

    # Public registration is closed by default (403 Forbidden)
    pub_reg = client.post(
        "/api/auth/register",
        json={"email": "rogue@example.com", "password": "StrongPassword123!"},
    )
    assert pub_reg.status_code == 403

    # Seed 1 superadmin + 2 agency accounts
    seeded = seed_two_accounts(
        "team1@kolpulse.local",
        "Team1Secret!2026",
        "team2@kolpulse.local",
        "Team2Secret!2026",
        superadmin_email="boss@kolpulse.local",
        superadmin_password="BossSecret!2026",
        db_path=db_file,
    )
    assert [s["role"] for s in seeded] == ["superadmin", "agency", "agency"]

    boss_tok = client.post(
        "/api/auth/login",
        json={
            "email": "boss@kolpulse.local",
            "password": "BossSecret!2026",
            "device_id": "boss-laptop",
        },
    ).json()["token"]
    team1_tok = client.post(
        "/api/auth/login",
        json={
            "email": "team1@kolpulse.local",
            "password": "Team1Secret!2026",
            "device_id": "team1-phone",
        },
    ).json()["token"]

    # Agency user cannot call superadmin endpoints (403 Forbidden)
    assert (
        client.post(
            "/api/admin/users",
            json={"email": "new@agency.com", "password": "StrongPassword123!"},
            headers={"Authorization": f"Bearer {team1_tok}"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/admin/supabase/init-bucket",
            headers={"Authorization": f"Bearer {team1_tok}"},
        ).status_code
        == 403
    )

    # Superadmin creates a 3rd agency account and lists all users
    created = client.post(
        "/api/admin/users",
        json={"email": "team3@kolpulse.local", "password": "Team3Secret!2026", "role": "agency"},
        headers={"Authorization": f"Bearer {boss_tok}"},
    )
    assert created.status_code == 201
    assert created.json()["role"] == "agency"

    users_list = client.get(
        "/api/admin/users",
        headers={"Authorization": f"Bearer {boss_tok}"},
    )
    assert users_list.status_code == 200
    assert len(users_list.json()) == 4


def test_auth_three_device_limit_and_security_headers(tmp_path: Path) -> None:
    db_file = tmp_path / "test_auth.db"
    client = AsgiTestHelper(db_file)

    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"

    register_user("ops@agency.com", "StrongPassword123!", role="agency", db_path=db_file)

    r1 = client.post(
        "/api/auth/login",
        json={
            "email": "ops@agency.com",
            "password": "StrongPassword123!",
            "device_id": "iphone-15-pro",
            "device_name": "iPhone Safari",
        },
    )
    assert r1.status_code == 200
    assert r1.headers.get("X-Content-Type-Options") == "nosniff"
    assert r1.headers.get("X-Frame-Options") == "DENY"
    assert r1.headers.get("Cache-Control") == "no-store"
    tok1 = r1.json()["token"]

    r2 = client.post(
        "/api/auth/login",
        json={
            "email": "ops@agency.com",
            "password": "StrongPassword123!",
            "device_id": "windows-edge-01",
            "device_name": "Windows Desktop",
        },
    )
    assert r2.status_code == 200
    tok2 = r2.json()["token"]

    r3 = client.post(
        "/api/auth/login",
        json={
            "email": "ops@agency.com",
            "password": "StrongPassword123!",
            "device_id": "android-pixel",
            "device_name": "Android App",
        },
    )
    assert r3.status_code == 200
    assert r3.json()["max_devices"] == 3
    assert r3.json()["connected_count"] == 3
    assert r3.json()["online_count"] == 3
    tok3 = r3.json()["token"]

    dev_res = client.get("/api/auth/devices?online_only=true", headers={"Authorization": f"Bearer {tok3}"})
    assert dev_res.status_code == 200
    assert dev_res.json()["online_count"] == 3
    assert all(d["is_online"] is True for d in dev_res.json()["devices"])

    r4 = client.post(
        "/api/auth/login",
        json={
            "email": "ops@agency.com",
            "password": "StrongPassword123!",
            "device_id": "ipad-pro-04",
            "device_name": "iPad Safari",
        },
    )
    assert r4.status_code == 409
    assert r4.json()["detail"]["code"] == "MAX_DEVICES_REACHED"
    assert len(r4.json()["detail"]["active_devices"]) == 3

    assert client.post("/api/auth/heartbeat", headers={"Authorization": f"Bearer {tok1}"}).status_code == 200

    r4_replace = client.post(
        "/api/auth/login",
        json={
            "email": "ops@agency.com",
            "password": "StrongPassword123!",
            "device_id": "ipad-pro-04",
            "device_name": "iPad Safari",
            "replace_device_id": "iphone-15-pro",
        },
    )
    assert r4_replace.status_code == 200
    tok4 = r4_replace.json()["token"]

    assert client.get("/api/auth/devices", headers={"Authorization": f"Bearer {tok1}"}).status_code == 401
    assert client.get("/api/auth/devices", headers={"Authorization": f"Bearer {tok2}"}).status_code == 200
    assert client.get("/api/auth/devices", headers={"Authorization": f"Bearer {tok3}"}).status_code == 200
    assert client.get("/api/auth/devices", headers={"Authorization": f"Bearer {tok4}"}).status_code == 200
    assert client.get("/api/auth/devices", headers={"Authorization": f"Bearer {tok4}tamper"}).status_code == 401


def test_campaign_folder_isolation_dedup_and_manual_ig_override(tmp_path: Path) -> None:
    db_file = tmp_path / "test_folders.db"
    client = AsgiTestHelper(db_file)

    register_user("a@agency.com", "Password123!", role="agency", db_path=db_file)
    register_user("b@agency.com", "Password123!", role="agency", db_path=db_file)
    tok_a = client.post(
        "/api/auth/login",
        json={"email": "a@agency.com", "password": "Password123!", "device_id": "dev-a"},
    ).json()["token"]
    tok_b = client.post(
        "/api/auth/login",
        json={"email": "b@agency.com", "password": "Password123!", "device_id": "dev-b"},
    ).json()["token"]

    hdr_a = {"Authorization": f"Bearer {tok_a}"}
    hdr_b = {"Authorization": f"Bearer {tok_b}"}

    f1 = client.post("/api/campaigns", json={"name": "Folder A1", "brand_name": "Brand A1"}, headers=hdr_a).json()
    f2 = client.post("/api/campaigns", json={"name": "Folder A2", "brand_name": "Brand A2"}, headers=hdr_a).json()

    assert client.get(f"/api/campaigns/{f1['id']}/deliverables", headers=hdr_b).status_code == 403
    assert client.delete(f"/api/campaigns/{f1['id']}", headers=hdr_b).status_code == 403

    up = client.post(
        f"/api/campaigns/{f1['id']}/deliverables",
        json=[
            {
                "username": "creator_one",
                "platform": "Instagram",
                "link_post": "https://www.instagram.com/reel/XyZ987AbC/?igsh=abc123",
                "actual_views": 12_345,
                "likes": None,
                "comments": 19,
                "shares": None,
                "saves": None,
                "metrics_status": "hidden_metrics",
            },
            {
                "username": "creator_one",
                "platform": "Instagram",
                "link_post": "https://instagram.com/reel/XyZ987AbC/",
                "actual_views": 12_501,
                "likes": None,
                "comments": 21,
                "shares": None,
                "saves": None,
                "metrics_status": "hidden_metrics",
            },
        ],
        headers=hdr_a,
    )
    assert up.status_code == 200
    assert up.json() == {"inserted": 1, "updated": 1}

    list_f1 = client.get(f"/api/campaigns/{f1['id']}/deliverables", headers=hdr_a).json()
    list_f2 = client.get(f"/api/campaigns/{f2['id']}/deliverables", headers=hdr_a).json()
    assert len(list_f1) == 1
    assert len(list_f2) == 0
    assert list_f1[0]["actual_views"] == 12_501
    assert list_f1[0]["likes"] is None

    did = list_f1[0]["id"]
    patched = client.patch(
        f"/api/campaigns/{f1['id']}/deliverables/{did}",
        json={"likes": 843, "shares": 77, "saves": 129},
        headers=hdr_a,
    )
    assert patched.status_code == 200
    assert patched.json()["likes"] == 843
    assert patched.json()["shares"] == 77
    assert patched.json()["saves"] == 129
    assert patched.json()["metrics_status"] == "verified_manual"

    # Second device logged into the SAME agency account immediately sees folders & updates
    tok_a_dev2 = client.post(
        "/api/auth/login",
        json={"email": "a@agency.com", "password": "Password123!", "device_id": "dev-a-2"},
    ).json()["token"]
    hdr_a2 = {"Authorization": f"Bearer {tok_a_dev2}"}

    upd_camp = client.patch(
        f"/api/campaigns/{f1['id']}",
        json={"name": "Folder A1 Synced", "budget_idr": 55_000_000},
        headers=hdr_a,
    )
    assert upd_camp.status_code == 200
    assert upd_camp.json()["name"] == "Folder A1 Synced"

    shared_list = client.get("/api/campaigns", headers=hdr_a2).json()
    assert any(c["id"] == f1["id"] and c["name"] == "Folder A1 Synced" for c in shared_list)

    rep = client.put(
        f"/api/campaigns/{f2['id']}/deliverables/replace",
        json=[
            {
                "username": "kol_sync_test",
                "platform": "TikTok",
                "link_post": "https://www.tiktok.com/@kol_sync_test/video/12345",
                "followers": 25_000,
                "tier": "MICRO",
                "actual_views": 88_123,
            }
        ],
        headers=hdr_a,
    )
    assert rep.status_code == 200
    assert rep.json() == {"inserted": 1, "updated": 0}
    deliv_on_dev2 = client.get(f"/api/campaigns/{f2['id']}/deliverables", headers=hdr_a2).json()
    assert len(deliv_on_dev2) == 1
    assert deliv_on_dev2[0]["username"] == "kol_sync_test"
    assert deliv_on_dev2[0]["actual_views"] == 88_123


def test_scraper_parsers_and_url_dedup() -> None:
    fake_tt_payload = {
        "__DEFAULT_SCOPE__": {
            "webapp.video-detail": {
                "itemInfo": {
                    "itemStruct": {
                        "createTime": 1762300800,
                        "author": {"uniqueId": "creator_tt", "nickname": "Creator TT"},
                        "authorStats": {"followerCount": 14_321},
                        "stats": {
                            "playCount": 987_654,
                            "diggCount": 12_345,
                            "commentCount": 321,
                            "shareCount": 111,
                            "collectCount": 222,
                        },
                    }
                }
            }
        }
    }
    tt_html = f'<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{json.dumps(fake_tt_payload)}</script></html>'
    tt_res = parse_tiktok_rehydration_html(
        tt_html, "https://www.tiktok.com/@creator_tt/video/123456?_r=1&_t=abc"
    )
    assert tt_res.normalized_url == "https://tiktok.com/@creator_tt/video/123456"
    assert tt_res.followers == 14_321
    assert tt_res.actual_views == 987_654
    assert tt_res.likes == 12_345
    assert tt_res.comments == 321
    assert tt_res.shares == 111
    assert tt_res.saves == 222
    assert tt_res.metrics_status == "complete"

    ig_html = '<html><body><span class="UsernameText">ig_creator_01</span><div>and others</div><div>14 comments</div></body></html>'
    ig_res = parse_instagram_embed_html(ig_html, "https://www.instagram.com/reel/AbCdEf12/?igsh=xyz")
    assert ig_res.normalized_url == "https://instagram.com/reel/AbCdEf12"
    assert ig_res.username == "ig_creator_01"
    assert ig_res.likes is None
    assert ig_res.comments == 14
    assert ig_res.shares is None
    assert ig_res.saves is None
    assert ig_res.metrics_status == "hidden_metrics"

    assert normalize_post_url("https://www.instagram.com/reel/AbCdEf12/") == "https://instagram.com/reel/AbCdEf12"
    res, skipped = asyncio.run(
        scrape_batch(
            [
                "https://example.com/post/1",
                "https://example.com/post/1",
            ]
        )
    )
    assert len(res) == 1
    assert skipped == 1
    assert res[0].metrics_status == "unavailable"


def test_three_month_retention_worker_purges_only_expired_campaigns(tmp_path: Path) -> None:
    db_file = tmp_path / "test_worker.db"
    client = AsgiTestHelper(db_file)
    register_user("worker@agency.com", "Password123!", role="agency", db_path=db_file)
    tok = client.post(
        "/api/auth/login",
        json={"email": "worker@agency.com", "password": "Password123!", "device_id": "dev-w"},
    ).json()["token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    fresh = client.post("/api/campaigns", json={"name": "Fresh Campaign"}, headers=hdr).json()
    old = client.post("/api/campaigns", json={"name": "Old 90d Campaign"}, headers=hdr).json()
    client.post(
        f"/api/campaigns/{old['id']}/deliverables",
        json=[{"username": "old_u", "platform": "TikTok", "link_post": "https://tiktok.com/@old_u/video/1"}],
        headers=hdr,
    )

    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    with sqlite3.connect(db_file) as conn:
        conn.execute("UPDATE campaign_folders SET expires_at = ? WHERE id = ?", (yesterday, old["id"]))

    cleanup = run_retention_cleanup(db_path=db_file)
    assert cleanup["purged_count"] == 1
    assert cleanup["purged_campaign_ids"] == [old["id"]]

    remaining = client.get("/api/campaigns", headers=hdr).json()
    assert [c["id"] for c in remaining] == [fresh["id"]]

    with sqlite3.connect(db_file) as conn:
        del_count = conn.execute(
            "SELECT COUNT(*) FROM campaign_deliverables WHERE campaign_id = ?", (old["id"],)
        ).fetchone()[0]
        assert del_count == 0


def test_supabase_auto_bucket_creation_and_env_loader(tmp_path: Path) -> None:
    # 1. Env loader parses .env cleanly without overwriting existing env
    env_file = tmp_path / ".env"
    env_file.write_text(
        '# comment\nTEST_KOL_A="hello_world"\nTEST_KOL_B=12345\n', encoding="utf-8"
    )
    os.environ["TEST_KOL_B"] = "existing_value"
    load_env_file(env_file)
    assert os.environ.get("TEST_KOL_A") == "hello_world"
    assert os.environ.get("TEST_KOL_B") == "existing_value"
    os.environ.pop("TEST_KOL_A", None)
    os.environ.pop("TEST_KOL_B", None)

    # 2. Supabase auto-bucket creates private bucket on 404, idempotent on 200
    cfg = SupabaseConfig(
        url="https://demo-proj.supabase.co",
        anon_key="anon-key",
        service_role_key="service-role-key",
        bucket_name="kol-pulse-files",
        db_url="",
    )

    created_calls: list[dict[str, Any]] = []

    def mock_handler_create(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path == "/storage/v1/bucket/kol-pulse-files":
            return httpx.Response(404, json={"error": "Bucket not found"})
        if request.method == "POST" and request.url.path == "/storage/v1/bucket":
            body = json.loads(request.content.decode("utf-8"))
            created_calls.append(body)
            return httpx.Response(200, json={"name": body["name"]})
        return httpx.Response(500)

    res_created = asyncio.run(
        ensure_supabase_bucket_exists(cfg, transport=httpx.MockTransport(mock_handler_create))
    )
    assert res_created["status"] == "created"
    assert res_created["bucket"] == "kol-pulse-files"
    assert res_created["public"] is False
    assert created_calls[0]["public"] is False

    def mock_handler_exists(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"id": "kol-pulse-files", "public": False})

    res_exists = asyncio.run(
        ensure_supabase_bucket_exists(cfg, transport=httpx.MockTransport(mock_handler_exists))
    )
    assert res_exists["status"] == "already_exists"


def test_security_ssrf_guard_and_login_rate_limiter(tmp_path: Path) -> None:
    db_file = tmp_path / "test_sec.db"
    client = AsgiTestHelper(db_file)
    register_user("sec@agency.com", "StrongPass!2026", role="agency", db_path=db_file)

    # SSRF attack URLs must be blocked cleanly
    ssrf_res, _ = asyncio.run(
        scrape_batch(
            [
                "http://127.0.0.1:8000/admin",
                "http://169.254.169.254/latest/meta-data/",
                "http://localhost:5432/",
            ]
        )
    )
    assert len(ssrf_res) == 3
    assert all(r.metric_source == "SSRF Security Guard" for r in ssrf_res)
    assert all(r.metrics_status == "unavailable" for r in ssrf_res)

    # Brute-force login rate limiter triggers 429 after 10 failures
    for _ in range(10):
        resp = client.post(
            "/api/auth/login",
            json={"email": "sec@agency.com", "password": "WrongPassword!", "device_id": "atk-dev"},
        )
        assert resp.status_code == 401

    blocked = client.post(
        "/api/auth/login",
        json={"email": "sec@agency.com", "password": "StrongPass!2026", "device_id": "atk-dev"},
    )
    assert blocked.status_code == 429


def test_supabase_rest_repository_crud_and_dedup(monkeypatch: Any, tmp_path: Path) -> None:
    cfg = SupabaseConfig(
        url="https://demo-project.supabase.co",
        anon_key="sb_publishable_demo",
        service_role_key="sb_secret_demo",
        bucket_name="kol-pulse-files",
        db_url="",
    )

    store: dict[str, list[dict[str, Any]]] = {
        "agency_accounts": [],
        "device_sessions": [],
        "campaign_folders": [],
        "campaign_deliverables": [],
        "retention_audit_logs": [],
    }

    def mock_postgrest(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("apikey") == "sb_secret_demo"
        assert request.headers.get("Authorization") == "Bearer sb_secret_demo"

        table = request.url.path.split("/rest/v1/")[-1]
        params = dict(request.url.params)
        body = json.loads(request.content.decode("utf-8")) if request.content else None

        if request.method == "GET":
            rows = list(store[table])
            for key, expr in params.items():
                if key in ("select", "order", "limit"):
                    continue
                if expr.startswith("eq."):
                    val = expr[3:]
                    rows = [r for r in rows if str(r.get(key, "")) == val]
                elif expr.startswith("lte."):
                    val = expr[4:]
                    rows = [r for r in rows if str(r.get(key, "")) <= val]
                elif expr.startswith("in.(") and expr.endswith(")"):
                    vals = set(expr[4:-1].split(","))
                    rows = [r for r in rows if str(r.get(key, "")) in vals]
            if "limit" in params:
                rows = rows[: int(params["limit"])]
            return httpx.Response(200, json=rows)

        if request.method == "POST":
            store[table].append(dict(body))
            if request.headers.get("Prefer") == "return=representation":
                return httpx.Response(201, json=[dict(body)])
            return httpx.Response(201)

        if request.method == "PATCH":
            updated_rows: list[dict[str, Any]] = []
            for r in store[table]:
                match = True
                for key, expr in params.items():
                    if expr.startswith("eq.") and str(r.get(key, "")) != expr[3:]:
                        match = False
                if match:
                    r.update(body)
                    updated_rows.append(dict(r))
            if request.headers.get("Prefer") == "return=representation":
                return httpx.Response(200, json=updated_rows)
            return httpx.Response(204)

        if request.method == "DELETE":
            deleted_rows: list[dict[str, Any]] = []
            kept: list[dict[str, Any]] = []
            for r in store[table]:
                match = True
                for key, expr in params.items():
                    if expr.startswith("eq.") and str(r.get(key, "")) != expr[3:]:
                        match = False
                    elif expr.startswith("neq.") and str(r.get(key, "")) == expr[4:]:
                        match = False
                    elif expr.startswith("lte.") and not (str(r.get(key, "")) <= expr[4:]):
                        match = False
                    elif expr.startswith("in.(") and expr.endswith(")"):
                        vals = set(expr[4:-1].split(","))
                        if str(r.get(key, "")) not in vals:
                            match = False
                if match:
                    deleted_rows.append(dict(r))
                else:
                    kept.append(r)
            store[table] = kept
            if request.headers.get("Prefer") == "return=representation":
                return httpx.Response(200, json=deleted_rows)
            return httpx.Response(204)

        return httpx.Response(405)

    repo = SupabaseRestRepository(config=cfg, transport=httpx.MockTransport(mock_postgrest))
    assert repo.backend_name == "supabase"

    user = repo.create_user("ops@agency.com", "scrypt$salt$hash", "agency")
    assert user["email"] == "ops@agency.com"
    assert repo.get_user_by_email("OPS@agency.com")["id"] == user["user_id"]

    sid = repo.create_device_session(
        user_id=user["user_id"],
        device_id="dev-supa-1",
        device_name="Mac Studio",
        token_hash="hash-1",
        now_iso="2026-06-01T00:00:00Z",
        expires_at="2026-07-01T00:00:00Z",
    )
    assert len(store["device_sessions"]) == 1
    assert sid == store["device_sessions"][0]["id"]

    camp = repo.create_campaign(
        owner_id=user["user_id"],
        data={
            "name": "Q3 Skincare",
            "brand_name": "Lumina",
            "sub_category": "Serum",
            "grid_month": "2026-09",
            "budget_idr": 125000000.0,
            "target_kol_count": 10,
            "target_deliverables_count": 20,
            "target_views_kpi": 500000,
            "target_engagement_kpi": 25000,
        },
    )
    assert camp["name"] == "Q3 Skincare"

    base_item = {
        "kol_canonical_name": "Nadia",
        "username": "@nadia",
        "platform": "Instagram",
        "deliverable_type": "IG Reels",
        "followers": 42000,
        "tier": "Micro",
        "persona": "Beauty",
        "phase": "Phase 1",
        "post_date": "2026-09-01",
        "link_post": "https://www.instagram.com/reel/Cxyz123/?igsh=abc",
        "normalized_url": "https://www.instagram.com/reel/Cxyz123",
        "rate_idr": 3500000.0,
        "actual_views": 18234,
        "boosted_views": 0,
        "likes": None,
        "comments": 41,
        "shares": 12,
        "saves": 88,
        "metrics_status": "partial",
        "metric_source": "Instagram Embed",
        "remarks": "Likes hidden",
        "last_updated_utc": "2026-09-02T00:00:00Z",
    }
    first_upsert = repo.upsert_deliverables(camp["id"], [base_item])
    assert first_upsert == {"inserted": 1, "updated": 0}
    second_upsert = repo.upsert_deliverables(
        camp["id"], [{**base_item, "actual_views": 19001, "likes": 777, "metrics_status": "complete"}]
    )
    assert second_upsert == {"inserted": 0, "updated": 1}
    delivs = repo.list_deliverables(camp["id"])
    assert len(delivs) == 1
    assert delivs[0]["actual_views"] == 19001
    assert delivs[0]["likes"] == 777

    # Force expiry in mock store and verify retention cleanup removes expired folder & logs audit
    store["campaign_folders"][0]["expires_at"] = "2026-01-01T00:00:00Z"
    cleanup = repo.run_retention_cleanup("2026-06-01T00:00:00Z")
    assert cleanup["purged_count"] == 1
    assert cleanup["purged_campaign_ids"] == [camp["id"]]
    assert len(store["campaign_folders"]) == 0
    assert len(store["retention_audit_logs"]) == 1

    sid2 = repo.create_device_session(
        user_id=user["user_id"],
        device_id="dev-supa-2",
        device_name="Office Laptop",
        token_hash="hash-2",
        now_iso="2026-06-01T00:00:00Z",
        expires_at="2026-07-01T00:00:00Z",
    )
    assert len(store["device_sessions"]) == 2
    repo.update_user_password(user["user_id"], "scrypt$newsalt$newhash")
    assert repo.get_user_by_id(user["user_id"])["password_hash"] == "scrypt$newsalt$newhash"
    revoked_count = repo.delete_user_sessions(user["user_id"], except_session_id=sid2)
    assert revoked_count == 1
    assert [s["id"] for s in store["device_sessions"]] == [sid2]

    # Verify get_repository() auto-selection
    monkeypatch.setenv("SUPABASE_URL", "https://demo-project.supabase.co")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_demo")
    assert get_repository().backend_name == "supabase"
    assert get_repository(db_path=tmp_path / "override.db").backend_name == "sqlite"


def test_password_change_and_admin_reset_security(tmp_path: Path) -> None:
    db_file = tmp_path / "test_pw.db"
    client = AsgiTestHelper(db_file)

    seeded = seed_two_accounts(
        "team1@kolpulse.local",
        "Team1OldPass!2026",
        "team2@kolpulse.local",
        "Team2OldPass!2026",
        superadmin_email="boss@kolpulse.local",
        superadmin_password="BossOldPass!2026",
        db_path=db_file,
    )
    boss_id = next(s["user_id"] for s in seeded if s["role"] == "superadmin")
    team1_id = next(s["user_id"] for s in seeded if s["email"] == "team1@kolpulse.local")

    # Log in superadmin on 2 devices, agency user on 1 device
    boss_dev1_tok = client.post(
        "/api/auth/login",
        json={"email": "boss@kolpulse.local", "password": "BossOldPass!2026", "device_id": "boss-1"},
    ).json()["token"]
    boss_dev2_tok = client.post(
        "/api/auth/login",
        json={"email": "boss@kolpulse.local", "password": "BossOldPass!2026", "device_id": "boss-2"},
    ).json()["token"]
    team1_tok = client.post(
        "/api/auth/login",
        json={"email": "team1@kolpulse.local", "password": "Team1OldPass!2026", "device_id": "t1-1"},
    ).json()["token"]

    # 1. Agency user cannot reset anyone's password (403)
    assert (
        client.post(
            f"/api/admin/users/{team1_id}/reset-password",
            json={"new_password": "HijackPassword!99"},
            headers={"Authorization": f"Bearer {team1_tok}"},
        ).status_code
        == 403
    )

    # 2. Admin reset endpoint MUST refuse resetting a Superadmin unilaterally (403)
    refused = client.post(
        f"/api/admin/users/{boss_id}/reset-password",
        json={"new_password": "BossBypass!2026"},
        headers={"Authorization": f"Bearer {boss_dev1_tok}"},
    )
    assert refused.status_code == 403

    # 3. Superadmin resets agency user password -> succeeds and revokes active agency sessions
    reset_ok = client.post(
        f"/api/admin/users/{team1_id}/reset-password",
        json={"new_password": "Team1Reset!2026"},
        headers={"Authorization": f"Bearer {boss_dev1_tok}"},
    )
    assert reset_ok.status_code == 200
    assert reset_ok.json()["revoked_sessions"] == 1
    assert (
        client.get("/api/auth/devices", headers={"Authorization": f"Bearer {team1_tok}"}).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "team1@kolpulse.local", "password": "Team1OldPass!2026", "device_id": "t1-1"},
        ).status_code
        == 401
    )
    # 3b. Agency user CANNOT change own password (Superadmin-only password management)
    agency_pw_change = client.post(
        "/api/auth/change-password",
        json={
            "current_password": "Team1Reset!2026",
            "new_password": "AgencySelfChange!2026",
            "revoke_other_sessions": True,
        },
        headers={"Authorization": f"Bearer {team1_tok}"},
    )
    # team1_tok was revoked above; log in first and test that agency role gets 403
    assert agency_pw_change.status_code == 401
    team1_fresh_tok = client.post(
        "/api/auth/login",
        json={"email": "team1@kolpulse.local", "password": "Team1Reset!2026", "device_id": "t1-1"},
    ).json()["token"]
    agency_pw_forbidden = client.post(
        "/api/auth/change-password",
        json={
            "current_password": "Team1Reset!2026",
            "new_password": "AgencySelfChange!2026",
            "revoke_other_sessions": True,
        },
        headers={"Authorization": f"Bearer {team1_fresh_tok}"},
    )
    assert agency_pw_forbidden.status_code == 403

    # 4. Superadmin changing own password requires correct current_password
    wrong_cur = client.post(
        "/api/auth/change-password",
        json={"current_password": "WrongOldPassword!", "new_password": "BossNewPass!2026"},
        headers={"Authorization": f"Bearer {boss_dev1_tok}"},
    )
    assert wrong_cur.status_code == 401

    ok_change = client.post(
        "/api/auth/change-password",
        json={
            "current_password": "BossOldPass!2026",
            "new_password": "BossNewPass!2026",
            "revoke_other_sessions": True,
        },
        headers={"Authorization": f"Bearer {boss_dev1_tok}"},
    )
    assert ok_change.status_code == 200
    assert ok_change.json()["revoked_other_sessions"] == 1
    # Current session remains active; other device was kicked out
    assert (
        client.get("/api/auth/devices", headers={"Authorization": f"Bearer {boss_dev1_tok}"}).status_code
        == 200
    )
    assert (
        client.get("/api/auth/devices", headers={"Authorization": f"Bearer {boss_dev2_tok}"}).status_code
        == 401
    )
    # New password works for subsequent logins
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "boss@kolpulse.local", "password": "BossNewPass!2026", "device_id": "boss-3"},
        ).status_code
        == 200
    )


def test_cors_and_private_network_access_for_vercel(monkeypatch: Any, tmp_path: Path) -> None:
    monkeypatch.setenv(
        "KOL_CORS_ORIGINS",
        "http://localhost:5173,https://koltool-pi.vercel.app",
    )
    db_file = tmp_path / "test_cors.db"
    client = AsgiTestHelper(db_file)

    allowed_preflight = client.request(
        "OPTIONS",
        "/api/auth/login",
        headers={
            "Origin": "https://koltool-pi.vercel.app",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
            "Access-Control-Request-Private-Network": "true",
        },
    )
    assert allowed_preflight.status_code == 200
    assert allowed_preflight.headers.get("access-control-allow-origin") == "https://koltool-pi.vercel.app"
    assert allowed_preflight.headers.get("access-control-allow-private-network") == "true"

    blocked_preflight = client.request(
        "OPTIONS",
        "/api/auth/login",
        headers={
            "Origin": "https://evil-attacker.example.com",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Private-Network": "true",
        },
    )
    assert blocked_preflight.status_code == 400
    assert "access-control-allow-origin" not in blocked_preflight.headers


def test_scraper_rejects_feed_urls_and_parses_ig_json_and_indonesian() -> None:
    feed_res, _ = asyncio.run(
        scrape_batch(["https://www.instagram.com/", "https://www.instagram.com/reels"])
    )
    assert len(feed_res) == 2
    assert all(r.metric_source == "URL Check (Bukan Link Post/Reel)" for r in feed_res)
    assert all(r.metrics_status == "unavailable" for r in feed_res)

    ig_json_html = '{"username":"beauty_kol","like_count":1847,"comment_count":63}'
    parsed = parse_instagram_embed_html(ig_json_html, "https://www.instagram.com/reel/C9RealCode/")
    assert parsed.username == "beauty_kol"
    assert parsed.likes == 1847
    assert parsed.comments == 63
    assert parsed.metrics_status == "partial"

    # Ported postaddictme/instagram-php-scraper GraphQL & v1 __a=1 JSON payload
    gql_payload = {
        "graphql": {
            "shortcode_media": {
                "is_video": True,
                "video_view_count": 48921,
                "like_and_view_counts_disabled": False,
                "edge_media_preview_like": {"count": 1523},
                "edge_media_to_parent_comment": {"count": 47},
                "taken_at_timestamp": 1765000000,
                "owner": {
                    "username": "nadia_beauty",
                    "full_name": "Nadia Putri",
                    "edge_followed_by": {"count": 124500},
                },
            }
        }
    }
    res_gql = parse_instagram_web_json(gql_payload, "https://www.instagram.com/reel/C9RealCode/")
    assert res_gql is not None
    assert res_gql.username == "nadia_beauty"
    assert res_gql.kol_canonical_name == "Nadia Putri"
    assert res_gql.followers == 124500
    assert res_gql.actual_views == 48921
    assert res_gql.likes == 1523
    assert res_gql.comments == 47
    assert res_gql.metrics_status == "partial"

    # When IG owner hides likes (`like_and_view_counts_disabled: true`), preserve None!
    gql_hidden = {
        "graphql": {
            "shortcode_media": {
                **gql_payload["graphql"]["shortcode_media"],
                "like_and_view_counts_disabled": True,
            }
        }
    }
    res_hidden = parse_instagram_web_json(gql_hidden, "https://www.instagram.com/reel/C9HiddenCode/")
    assert res_hidden is not None
    assert res_hidden.likes is None
    assert res_hidden.metrics_status == "hidden_metrics"


def test_apify_credit_saver_cache_batching_and_daily_budget(monkeypatch: Any, tmp_path: Path) -> None:
    reset_scraper_runtime_state()
    monkeypatch.setenv("APIFY_API_TOKEN", "apify_api_fake_test_only")
    monkeypatch.setenv("APIFY_CACHE_TTL_HOURS", "6")
    monkeypatch.setenv("APIFY_MAX_PAID_ITEMS_PER_DAY", "2")

    calls: list[dict[str, Any]] = []

    def mock_apify(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        calls.append({"url": str(request.url), "body": body})
        if "apify~instagram-scraper" in str(request.url):
            assert body["resultsLimit"] == 1
            return httpx.Response(
                200,
                json=[
                    {
                        "shortCode": "C8BatchTest",
                        "ownerUsername": "ig_batch_kol",
                        "ownerFullName": "IG Batch KOL",
                        "ownerFollowersCount": 51200,
                        "videoPlayCount": 19432,
                        "likesCount": -1,
                        "commentsCount": 88,
                        "sharesCount": 15,
                        "timestamp": "2026-12-01T10:00:00Z",
                    }
                ],
            )
        if "apidojo~tiktok-scraper" in str(request.url):
            assert body["maxItems"] == 1
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "7707325541208149281",
                        "inputSource": "https://www.tiktok.com/@mattos_fan/video/7707325541208149281",
                        "views": 7147328,
                        "likes": 788557,
                        "comments": 6254,
                        "shares": 130651,
                        "bookmarks": 72056,
                        "uploadedAt": 1794501571,
                        "uploadedAtFormatted": "2026-11-12T16:39:31.000Z",
                        "channel": {
                            "name": "Matos Fan",
                            "username": "mattos_fan",
                            "followers": None,
                        },
                    }
                ],
            )
        return httpx.Response(404)

    async def _run_batch_parsers() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_apify)) as client:
            ig_map = await fetch_instagram_apify_batch(
                client,
                [("https://www.instagram.com/reel/C8BatchTest/", "https://instagram.com/reel/C8BatchTest")],
                "apify_api_fake_test_only",
            )
            ig_item = ig_map["https://instagram.com/reel/C8BatchTest"]
            assert ig_item.actual_views == 19432
            assert ig_item.likes is None  # hidden (-1) preserved as null
            assert ig_item.metrics_status == "hidden_metrics"
            assert ig_item.followers == 51200

            tt_map = await fetch_tiktok_apify_batch(
                client,
                [(
                    "https://www.tiktok.com/@mattos_fan/video/7707325541208149281",
                    "https://tiktok.com/@mattos_fan/video/7707325541208149281",
                    "https://www.tiktok.com/@mattos_fan/video/7707325541208149281",
                )],
                "apify_api_fake_test_only",
            )
            tt_item = tt_map["https://tiktok.com/@mattos_fan/video/7707325541208149281"]
            assert tt_item.username == "mattos_fan"
            assert tt_item.kol_canonical_name == "Matos Fan"
            assert tt_item.actual_views == 7147328
            assert tt_item.likes == 788557
            assert tt_item.comments == 6254
            assert tt_item.shares == 130651
            assert tt_item.saves == 72056
            assert tt_item.post_date == "2026-11-12"
            assert tt_item.metrics_status == "complete"

    asyncio.run(_run_batch_parsers())
    assert len(calls) == 2

    # Fresh existing_deliverables within 6h TTL must reuse DB cache with 0 Apify spend
    fresh_iso = datetime.now(timezone.utc).isoformat()
    cached_res, _ = asyncio.run(
        scrape_batch(
            ["https://www.instagram.com/reel/C8CachedReel/"],
            existing_deliverables=[
                {
                    "normalized_url": "https://instagram.com/reel/C8CachedReel",
                    "link_post": "https://www.instagram.com/reel/C8CachedReel/",
                    "username": "cached_ig",
                    "kol_canonical_name": "Cached IG",
                    "platform": "Instagram",
                    "deliverable_type": "IG Reels",
                    "followers": 10200,
                    "actual_views": 5432,
                    "likes": 321,
                    "comments": 12,
                    "shares": 4,
                    "saves": 9,
                    "metrics_status": "complete",
                    "metric_source": "Apify Instagram Scraper (Batch)",
                    "remarks": "",
                    "last_updated_utc": fresh_iso,
                }
            ],
            force_refresh=False,
        )
    )
    assert cached_res[0].actual_views == 5432
    assert "(Cache Hemat)" in cached_res[0].metric_source
    budget = get_scraper_budget_status()
    assert budget["apify_configured"] is True
    assert budget["daily_paid_items_used"] == 0
    assert budget["daily_paid_items_remaining"] == 2

    # /api/scraper/status must never leak the secret token
    db_file = tmp_path / "test_budget.db"
    client = AsgiTestHelper(db_file)
    register_user("budget@agency.com", "StrongPass!2026", role="agency", db_path=db_file)
    tok = client.post(
        "/api/auth/login",
        json={"email": "budget@agency.com", "password": "StrongPass!2026", "device_id": "dev-b1"},
    ).json()["token"]
    status_resp = client.get("/api/scraper/status", headers={"Authorization": f"Bearer {tok}"})
    assert status_resp.status_code == 200
    assert status_resp.json()["apify_configured"] is True
    assert "apify_api_fake_test_only" not in status_resp.text


def test_one_click_auto_discover_no_link_endpoint(monkeypatch: Any, tmp_path: Path) -> None:
    reset_scraper_runtime_state()
    monkeypatch.setenv("APIFY_API_TOKEN", "apify_api_fake_test_only")
    monkeypatch.setenv("APIFY_CACHE_TTL_HOURS", "6")
    monkeypatch.setenv("APIFY_MAX_PAID_ITEMS_PER_DAY", "20")

    async def fake_auto_discover(
        mode: str,
        queries: list[str],
        platforms: list[str] | None = None,
        max_items: int = 5,
        apify_token: str | None = None,
        force_refresh: bool = False,
    ):
        from app.scraper_service import ScrapedMetricResult

        return (
            [
                ScrapedMetricResult(
                    username="cicaplast_creator",
                    kol_canonical_name="Cicaplast KOL",
                    platform="TikTok",
                    deliverable_type="TikTok",
                    link_post="https://www.tiktok.com/@cicaplast_creator/video/99887766",
                    normalized_url="https://tiktok.com/@cicaplast_creator/video/99887766",
                    followers=45200,
                    actual_views=128400,
                    likes=4310,
                    comments=95,
                    shares=210,
                    saves=340,
                    post_date="2026-12-08",
                    metrics_status="complete",
                    metric_source="Apidojo TikTok Scraper (Batch)",
                    remarks="",
                    last_updated_utc="2026-12-09T00:00:00Z",
                )
            ],
            0,
        )

    import app.main as app_main

    monkeypatch.setattr(app_main, "auto_discover_and_scrape", fake_auto_discover)

    db_file = tmp_path / "test_autodiscover.db"
    client = AsgiTestHelper(db_file)
    register_user("discover@agency.com", "StrongPass!2026", role="agency", db_path=db_file)
    tok = client.post(
        "/api/auth/login",
        json={"email": "discover@agency.com", "password": "StrongPass!2026", "device_id": "dev-d1"},
    ).json()["token"]

    camp = client.post(
        "/api/campaigns",
        json={"name": "Cicaplast Discovery", "brand_name": "Cicaplast"},
        headers={"Authorization": f"Bearer {tok}"},
    ).json()

    # 1-Click keyword discovery without any URL
    resp = client.post(
        f"/api/campaigns/{camp['id']}/auto-scrape",
        json={"mode": "keyword", "queries": ["cicaplast"], "platforms": ["tiktok", "instagram"], "max_items": 5},
        headers={"Authorization": f"Bearer {tok}"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["scraped_count"] == 1
    assert body["results"][0]["actual_views"] == 128400
    assert body["results"][0]["username"] == "cicaplast_creator"

    # Zero-input auto discovery without hashtag, keyword, or username must succeed (HTTP 200)
    resp_auto = client.post(
        f"/api/campaigns/{camp['id']}/auto-scrape",
        json={"mode": "auto", "queries": [], "platforms": ["tiktok", "instagram"], "max_items": 5},
        headers={"Authorization": f"Bearer {tok}"},
    )
    assert resp_auto.status_code == 200
    assert resp_auto.json()["scraped_count"] == 1

    # Verify item was saved into the campaign folder automatically
    saved = client.get(
        f"/api/campaigns/{camp['id']}/deliverables",
        headers={"Authorization": f"Bearer {tok}"},
    ).json()
    assert len(saved) == 1
    assert saved[0]["actual_views"] == 128400


def test_follower_enrichment_preserves_exact_views_and_ig_profile_url(monkeypatch: Any) -> None:
    reset_scraper_runtime_state()
    monkeypatch.setenv("APIFY_API_TOKEN", "apify_api_fake_test_only")
    monkeypatch.setenv("APIFY_MAX_PAID_ITEMS_PER_DAY", "20")

    from app.scraper_service import ScrapedMetricResult

    call_count = 0

    def mock_follower_api(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        if "clockworks~tiktok-scraper" in str(request.url):
            return httpx.Response(200, json=[{"authorMeta": {"name": "mattos_fan", "fans": 85500}}])
        if "apify~instagram-profile-scraper" in str(request.url):
            return httpx.Response(200, json=[{"username": "suwongsofamily", "followersCount": 143200}])
        return httpx.Response(404)

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_follower_api)) as client:
            # 1. Enrich missing followers for TikTok (preserving exact 7153414 views) and IG
            initial = [
                ScrapedMetricResult(
                    username="mattos_fan",
                    kol_canonical_name="Matos Fan",
                    platform="TikTok",
                    deliverable_type="TikTok",
                    link_post="https://www.tiktok.com/@mattos_fan/video/7707325541208149281",
                    normalized_url="https://tiktok.com/@mattos_fan/video/7707325541208149281",
                    followers=None,
                    actual_views=7153414,
                    likes=789296,
                    comments=6264,
                    shares=130759,
                    saves=72124,
                    post_date="2026-11-12",
                    metrics_status="complete",
                    metric_source="Apidojo TikTok Scraper (Batch)",
                    remarks="",
                    last_updated_utc="2026-12-09T00:00:00Z",
                ),
                ScrapedMetricResult(
                    username="suwongsofamily",
                    kol_canonical_name="Suwongso Family",
                    platform="Instagram",
                    deliverable_type="IG Reels",
                    link_post="https://www.instagram.com/reel/DflwV78pW1b/",
                    normalized_url="https://instagram.com/reel/DflwV78pW1b",
                    followers=None,
                    actual_views=37896,
                    likes=None,
                    comments=30,
                    shares=None,
                    saves=None,
                    post_date="2026-11-11",
                    metrics_status="hidden_metrics",
                    metric_source="Apify Instagram Scraper (Batch)",
                    remarks="",
                    last_updated_utc="2026-12-09T00:00:00Z",
                ),
            ]
            enriched = await _enrich_missing_followers(client, initial, "apify_api_fake_test_only")
            assert enriched[0].followers == 85500
            assert enriched[0].actual_views == 7153414  # Unrounded preserved!
            assert enriched[1].followers == 143200
            assert enriched[1].likes is None  # Hidden likes preserved!
            assert call_count == 2

            # 2. Repeat call uses 24h follower cache -> 0 new Apify calls!
            enriched_again = await _enrich_missing_followers(client, initial, "apify_api_fake_test_only")
            assert enriched_again[0].followers == 85500
            assert enriched_again[1].followers == 143200
            assert call_count == 2

            # 3. IG profile URL detected properly instead of rejected as homepage
            prof_res, _ = await _try_free_single_url(client, "https://www.instagram.com/suwongsofamily/")
            assert prof_res.metric_source == "Instagram Profile URL"
            assert prof_res.username == "suwongsofamily"

    asyncio.run(_run())


def test_vercel_serverless_compatibility_and_parity(monkeypatch: Any) -> None:
    import sys

    from app.auth import _get_secret_key
    from app.db import get_db_path
    from app.scraper_service import _apify_timeout

    repo_root = Path(__file__).resolve().parents[2]
    backend_app_dir = repo_root / "backend" / "app"
    web_kol_app_dir = repo_root / "web" / "api" / "kol_app"
    assert web_kol_app_dir.exists()

    backend_py = sorted(p.name for p in backend_app_dir.glob("*.py"))
    web_py = sorted(p.name for p in web_kol_app_dir.glob("*.py"))
    assert backend_py == web_py
    for fname in backend_py:
        assert (backend_app_dir / fname).read_text(encoding="utf-8") == (
            web_kol_app_dir / fname
        ).read_text(encoding="utf-8"), f"Parity mismatch in {fname}"

    web_api_dir = repo_root / "web" / "api"
    assert (web_api_dir / "index.py").exists()
    sys.path.insert(0, str(web_api_dir))
    try:
        import index as vercel_index  # type: ignore[import-not-found]

        route_paths = {getattr(r, "path", "") for r in vercel_index.app.routes}
        assert "/health" in route_paths
        assert "/api/auth/login" in route_paths
        assert "/api/campaigns/{campaign_id}/auto-scrape" in route_paths
    finally:
        sys.path.remove(str(web_api_dir))

    # Serverless mode checks (VERCEL=1)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("KOL_DB_PATH", raising=False)
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.delenv("KOL_SECRET_KEY", raising=False)

    import tempfile

    assert get_db_path() == Path(tempfile.gettempdir()) / "kol_pulse.db"
    assert _apify_timeout(90.0) == 25.0

    # Without Supabase in serverless, /health returns needs_env and /api/auth/login returns 503 guidance
    serverless_app = create_app()

    async def _call_serverless() -> tuple[httpx.Response, httpx.Response]:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=serverless_app), base_url="http://testserver"
        ) as client:
            h = await client.get("/health")
            lg = await client.post(
                "/api/auth/login",
                json={
                    "email": "agent1@koltool.com",
                    "password": "SomePassword123",
                    "device_id": "dev-aida-1",
                    "device_name": "Laptop Aida 1",
                },
            )
            return h, lg

    health, login_503 = asyncio.run(_call_serverless())
    assert health.status_code == 200
    h_json = health.json()
    assert h_json["serverless"] is True
    assert h_json["supabase_configured"] is False
    assert h_json["status"] == "needs_env"

    assert login_503.status_code == 503
    assert "pemeliharaan" in login_503.json()["detail"]
    assert "SUPABASE_URL" not in login_503.json()["detail"]

    # Deterministic secret key fallback when SUPABASE_SECRET_KEY is provided
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_unit_test_dummy_value")
    k1 = _get_secret_key()
    k2 = _get_secret_key()
    assert len(k1) == 32
    assert k1 == k2
