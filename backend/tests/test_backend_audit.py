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
from app.scraper_service import (
    normalize_post_url,
    parse_instagram_embed_html,
    parse_tiktok_rehydration_html,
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
