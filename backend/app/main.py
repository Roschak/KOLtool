import asyncio
import os
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .auth import (
    ActiveDeviceError,
    AuthContext,
    MAX_DEVICES_PER_ACCOUNT,
    authenticate_bearer_token,
    list_all_users,
    list_user_devices,
    login_with_device_limit,
    register_user,
)
from .cleanup_worker import retention_worker_loop, run_retention_cleanup
from .db import db_session, expiry_iso, get_db_path, init_db, utc_iso
from .env_loader import load_env_file
from .scraper_service import normalize_post_url, scrape_batch
from .supabase_client import ensure_supabase_bucket_exists, load_supabase_config

load_env_file()


class RegisterBody(BaseModel):
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=8, max_length=128)


class AdminCreateUserBody(BaseModel):
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(default="agency")


class LoginBody(BaseModel):
    email: str
    password: str
    device_id: str = Field(min_length=4, max_length=120)
    device_name: str = Field(default="Web Browser", max_length=120)
    replace_device_id: str | None = None


class CampaignCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    brand_name: str = Field(default="KOL Campaign", max_length=120)
    sub_category: str = Field(default="", max_length=120)
    grid_month: str = Field(default="", max_length=40)
    budget_idr: float = Field(default=0, ge=0)
    target_kol_count: int = Field(default=10, ge=1)
    target_deliverables_count: int = Field(default=20, ge=1)
    target_views_kpi: int = Field(default=1_000_000, ge=1)
    target_engagement_kpi: int = Field(default=25_000, ge=1)


class DeliverableIn(BaseModel):
    kol_canonical_name: str = ""
    username: str = Field(min_length=1, max_length=120)
    platform: str = "TikTok"
    deliverable_type: str = "Content"
    followers: int | None = Field(default=None, ge=0)
    tier: str = "NANO"
    persona: str = "Uncategorized"
    phase: str = "Unassigned"
    post_date: str | None = None
    link_post: str = ""
    rate_idr: float = Field(default=0, ge=0)
    actual_views: int | None = Field(default=None, ge=0)
    boosted_views: int = Field(default=0, ge=0)
    likes: int | None = Field(default=None, ge=0)
    comments: int | None = Field(default=None, ge=0)
    shares: int | None = Field(default=None, ge=0)
    saves: int | None = Field(default=None, ge=0)
    metrics_status: str = "complete"
    metric_source: str = ""
    remarks: str = ""
    last_updated_utc: str | None = None


class DeliverablePatchBody(BaseModel):
    followers: int | None = Field(default=None, ge=0)
    actual_views: int | None = Field(default=None, ge=0)
    likes: int | None = Field(default=None, ge=0)
    comments: int | None = Field(default=None, ge=0)
    shares: int | None = Field(default=None, ge=0)
    saves: int | None = Field(default=None, ge=0)
    metrics_status: str | None = None
    metric_source: str | None = None
    remarks: str | None = None


class ScrapeBatchBody(BaseModel):
    urls: list[str] = Field(min_length=1, max_length=200)
    apify_token: str | None = None
    ig_access_token: str | None = None
    ig_media_ids: dict[str, str] | None = None
    save_to_campaign: bool = True


def _allowed_origins() -> list[str]:
    raw = os.environ.get(
        "KOL_CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173",
    )
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def create_app(db_path: Path | None = None) -> FastAPI:
    resolved_db = init_db(db_path or get_db_path())

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            _app.state.supabase_bucket_status = await ensure_supabase_bucket_exists()
        except Exception as exc:
            _app.state.supabase_bucket_status = {
                "configured": False,
                "status": "error",
                "message": str(exc),
            }
        stop_event = asyncio.Event()
        worker_task = asyncio.create_task(
            retention_worker_loop(stop_event=stop_event, db_path=resolved_db)
        )
        try:
            yield
        finally:
            stop_event.set()
            await worker_task

    app = FastAPI(
        title="KOL Pulse Secure Backend & Scraper",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=_allowed_origins(),
        allow_origin_regex=os.environ.get("KOL_CORS_ORIGIN_REGEX", r"^https://.*\.vercel\.app$"),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def security_headers_middleware(request: Request, call_next) -> Response:
        response: Response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.url.path.startswith("/api/auth"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def require_auth(
        authorization: Annotated[str | None, Header()] = None,
    ) -> AuthContext:
        if not authorization or not authorization.lower().startswith("bearer "):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token autentikasi dibutuhkan.",
            )
        token = authorization.split(" ", 1)[1].strip()
        ctx = authenticate_bearer_token(token, db_path=resolved_db)
        if not ctx:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Sesi tidak valid atau sudah kedaluwarsa.",
            )
        return ctx

    def require_superadmin(
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> AuthContext:
        if ctx.role != "superadmin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Hak akses Superadmin diperlukan untuk tindakan ini.",
            )
        return ctx

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "service": "kol-pulse-backend", "time_utc": utc_iso()}

    @app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
    def api_register(body: RegisterBody) -> dict[str, str]:
        allow_public = os.environ.get("KOL_ALLOW_PUBLIC_REGISTER", "false").strip().lower() == "true"
        if not allow_public:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Pendaftaran publik ditutup. Hubungi Superadmin untuk membuat akun baru.",
            )
        try:
            return register_user(body.email, body.password, role="agency", db_path=resolved_db)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/admin/users")
    def api_admin_list_users(
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> list[dict[str, Any]]:
        return list_all_users(db_path=resolved_db)

    @app.post("/api/admin/users", status_code=status.HTTP_201_CREATED)
    def api_admin_create_user(
        body: AdminCreateUserBody,
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, str]:
        try:
            return register_user(
                body.email,
                body.password,
                role=body.role,
                db_path=resolved_db,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/admin/supabase/status")
    def api_supabase_status(
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, Any]:
        cfg = load_supabase_config()
        return {
            "configured": cfg.is_storage_ready,
            "supabase_url": cfg.url or None,
            "bucket_name": cfg.bucket_name,
            "has_db_url": bool(cfg.db_url),
            "last_bucket_check": getattr(app.state, "supabase_bucket_status", None),
        }

    @app.post("/api/admin/supabase/init-bucket")
    async def api_supabase_init_bucket(
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, Any]:
        res = await ensure_supabase_bucket_exists()
        app.state.supabase_bucket_status = res
        return res

    @app.post("/api/auth/login")
    def api_login(body: LoginBody) -> dict[str, Any]:
        try:
            return login_with_device_limit(
                email=body.email,
                password=body.password,
                device_id=body.device_id,
                device_name=body.device_name,
                replace_device_id=body.replace_device_id,
                db_path=resolved_db,
            )
        except ActiveDeviceError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "MAX_DEVICES_REACHED",
                    "message": f"Akun sudah aktif di {MAX_DEVICES_PER_ACCOUNT} perangkat. Pilih 1 perangkat lama untuk diganti agar sesi lain tidak terpental.",
                    "max_devices": MAX_DEVICES_PER_ACCOUNT,
                    "active_devices": exc.active_devices,
                },
            ) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=401, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/auth/devices")
    def api_list_devices(
        ctx: Annotated[AuthContext, Depends(require_auth)],
        online_only: bool = False,
    ) -> dict[str, Any]:
        info = list_user_devices(ctx.user_id, online_only=online_only, db_path=resolved_db)
        return {"current_device_id": ctx.device_id, **info}

    @app.post("/api/auth/heartbeat")
    def api_heartbeat(ctx: Annotated[AuthContext, Depends(require_auth)]) -> dict[str, Any]:
        info = list_user_devices(ctx.user_id, online_only=False, db_path=resolved_db)
        return {"current_device_id": ctx.device_id, "time_utc": utc_iso(), **info}

    @app.post("/api/auth/logout")
    def api_logout(ctx: Annotated[AuthContext, Depends(require_auth)]) -> dict[str, bool]:
        with db_session(resolved_db) as conn:
            conn.execute("DELETE FROM device_sessions WHERE id = ?", (ctx.session_id,))
        return {"logged_out": True}

    @app.get("/api/campaigns")
    def api_list_campaigns(ctx: Annotated[AuthContext, Depends(require_auth)]) -> list[dict[str, Any]]:
        with db_session(resolved_db) as conn:
            rows = conn.execute(
                """
                SELECT c.*,
                       (SELECT COUNT(*) FROM campaign_deliverables d WHERE d.campaign_id = c.id) AS deliverables_count
                FROM campaign_folders c
                WHERE c.owner_id = ?
                ORDER BY c.created_at DESC
                """,
                (ctx.user_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    @app.post("/api/campaigns", status_code=status.HTTP_201_CREATED)
    def api_create_campaign(
        body: CampaignCreateBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        cid = f"cmp-{uuid.uuid4().hex[:12]}"
        now = utc_iso()
        exp = expiry_iso(90)
        with db_session(resolved_db) as conn:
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
                    ctx.user_id,
                    body.name.strip(),
                    body.brand_name.strip(),
                    body.sub_category.strip(),
                    body.grid_month.strip(),
                    body.budget_idr,
                    body.target_kol_count,
                    body.target_deliverables_count,
                    body.target_views_kpi,
                    body.target_engagement_kpi,
                    now,
                    exp,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM campaign_folders WHERE id = ?", (cid,)).fetchone()
        return dict(row)

    def _assert_campaign_owner(conn, campaign_id: str, user_id: str) -> None:
        row = conn.execute(
            "SELECT owner_id FROM campaign_folders WHERE id = ?",
            (campaign_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Folder campaign tidak ditemukan.")
        if str(row["owner_id"]) != user_id:
            raise HTTPException(status_code=403, detail="Akses ditolak ke folder campaign ini.")

    @app.delete("/api/campaigns/{campaign_id}")
    def api_delete_campaign(
        campaign_id: str,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, bool]:
        with db_session(resolved_db) as conn:
            _assert_campaign_owner(conn, campaign_id, ctx.user_id)
            conn.execute("DELETE FROM campaign_folders WHERE id = ?", (campaign_id,))
        return {"deleted": True}

    @app.get("/api/campaigns/{campaign_id}/deliverables")
    def api_list_deliverables(
        campaign_id: str,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> list[dict[str, Any]]:
        with db_session(resolved_db) as conn:
            _assert_campaign_owner(conn, campaign_id, ctx.user_id)
            rows = conn.execute(
                "SELECT * FROM campaign_deliverables WHERE campaign_id = ? ORDER BY rowid ASC",
                (campaign_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    @app.post("/api/campaigns/{campaign_id}/deliverables")
    def api_upsert_deliverables(
        campaign_id: str,
        items: list[DeliverableIn],
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, int]:
        inserted = 0
        updated = 0
        with db_session(resolved_db) as conn:
            _assert_campaign_owner(conn, campaign_id, ctx.user_id)
            for item in items:
                norm_url = normalize_post_url(item.link_post)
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
                            item.kol_canonical_name or item.username,
                            item.username,
                            item.platform,
                            item.deliverable_type,
                            item.followers,
                            item.tier,
                            item.persona,
                            item.phase,
                            item.post_date,
                            item.rate_idr,
                            item.actual_views,
                            item.boosted_views,
                            item.likes,
                            item.comments,
                            item.shares,
                            item.saves,
                            item.metrics_status,
                            item.metric_source,
                            item.remarks,
                            item.last_updated_utc or utc_iso(),
                            existing["id"],
                        ),
                    )
                    updated += 1
                else:
                    did = f"del-{uuid.uuid4().hex[:12]}"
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
                            item.kol_canonical_name or item.username,
                            item.username,
                            item.platform,
                            item.deliverable_type,
                            item.followers,
                            item.tier,
                            item.persona,
                            item.phase,
                            item.post_date,
                            item.link_post,
                            norm_url,
                            item.rate_idr,
                            item.actual_views,
                            item.boosted_views,
                            item.likes,
                            item.comments,
                            item.shares,
                            item.saves,
                            item.metrics_status,
                            item.metric_source,
                            item.remarks,
                            item.last_updated_utc or utc_iso(),
                        ),
                    )
                    inserted += 1
            conn.execute(
                "UPDATE campaign_folders SET updated_at = ? WHERE id = ?",
                (utc_iso(), campaign_id),
            )
        return {"inserted": inserted, "updated": updated}

    @app.patch("/api/campaigns/{campaign_id}/deliverables/{deliverable_id}")
    def api_patch_deliverable(
        campaign_id: str,
        deliverable_id: str,
        body: DeliverablePatchBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        with db_session(resolved_db) as conn:
            _assert_campaign_owner(conn, campaign_id, ctx.user_id)
            row = conn.execute(
                "SELECT * FROM campaign_deliverables WHERE id = ? AND campaign_id = ?",
                (deliverable_id, campaign_id),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Deliverable tidak ditemukan.")

            fields = body.model_dump(exclude_unset=True)
            if not fields:
                return dict(row)

            fields["last_updated_utc"] = utc_iso()
            if "metrics_status" not in fields:
                fields["metrics_status"] = "verified_manual"
            if "metric_source" not in fields:
                fields["metric_source"] = "Verified Creator Insight (Manual)"

            set_clause = ", ".join(f"{k} = ?" for k in fields)
            conn.execute(
                f"UPDATE campaign_deliverables SET {set_clause} WHERE id = ?",
                [*fields.values(), deliverable_id],
            )
            updated_row = conn.execute(
                "SELECT * FROM campaign_deliverables WHERE id = ?",
                (deliverable_id,),
            ).fetchone()
        return dict(updated_row)

    @app.post("/api/campaigns/{campaign_id}/scrape")
    async def api_scrape_campaign(
        campaign_id: str,
        body: ScrapeBatchBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        with db_session(resolved_db) as conn:
            _assert_campaign_owner(conn, campaign_id, ctx.user_id)

        results, duplicates_skipped = await scrape_batch(
            urls=body.urls,
            apify_token=body.apify_token,
            ig_access_token=body.ig_access_token,
            ig_media_ids=body.ig_media_ids,
        )

        if body.save_to_campaign and results:
            deliverables = [
                DeliverableIn(
                    kol_canonical_name=r.kol_canonical_name,
                    username=r.username,
                    platform=r.platform,
                    deliverable_type=r.deliverable_type,
                    followers=r.followers,
                    post_date=r.post_date,
                    link_post=r.link_post,
                    actual_views=r.actual_views,
                    likes=r.likes,
                    comments=r.comments,
                    shares=r.shares,
                    saves=r.saves,
                    metrics_status=r.metrics_status,
                    metric_source=r.metric_source,
                    remarks=r.remarks,
                    last_updated_utc=r.last_updated_utc,
                )
                for r in results
            ]
            api_upsert_deliverables(campaign_id, deliverables, ctx)

        return {
            "scraped_count": len(results),
            "duplicates_skipped": duplicates_skipped,
            "results": [r.to_dict() for r in results],
        }

    @app.post("/api/admin/run-retention-cleanup")
    def api_run_retention_cleanup(
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        _ = ctx
        return run_retention_cleanup(db_path=resolved_db)

    return app


app = create_app()
