import asyncio
import os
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
    RateLimitError,
    admin_reset_user_password,
    authenticate_bearer_token,
    change_own_password,
    check_login_rate_limit,
    clear_login_failures,
    list_all_users,
    list_user_devices,
    login_with_device_limit,
    record_login_failure,
    register_user,
)
from .cleanup_worker import retention_worker_loop, run_retention_cleanup
from .db import utc_iso
from .env_loader import load_env_file
from .repository import get_repository
from .scraper_service import (
    auto_discover_and_scrape,
    get_scraper_budget_status,
    normalize_post_url,
    scrape_batch,
)
from .supabase_client import ensure_supabase_bucket_exists, load_supabase_config

load_env_file()


class RegisterBody(BaseModel):
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=8, max_length=128)


class AdminCreateUserBody(BaseModel):
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(default="agency")


class ChangeOwnPasswordBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    revoke_other_sessions: bool = True


class AdminResetPasswordBody(BaseModel):
    new_password: str = Field(min_length=8, max_length=128)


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


class CampaignUpdateBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    brand_name: str | None = Field(default=None, max_length=120)
    sub_category: str | None = Field(default=None, max_length=120)
    grid_month: str | None = Field(default=None, max_length=40)
    budget_idr: float | None = Field(default=None, ge=0)
    target_kol_count: int | None = Field(default=None, ge=1)
    target_deliverables_count: int | None = Field(default=None, ge=1)
    target_views_kpi: int | None = Field(default=None, ge=1)
    target_engagement_kpi: int | None = Field(default=None, ge=1)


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
    force_refresh: bool = False


class AutoDiscoverScrapeBody(BaseModel):
    mode: str = Field(default="keyword")  # keyword | usernames | folder_sync
    queries: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=lambda: ["tiktok", "instagram"])
    max_items: int = Field(default=5, ge=1, le=20)
    apify_token: str | None = None
    save_to_campaign: bool = True
    force_refresh: bool = False


def is_serverless_runtime() -> bool:
    return (
        os.environ.get("VERCEL") == "1"
        or os.environ.get("KOL_SERVERLESS", "").strip().lower() == "true"
    )


def _allowed_origins() -> list[str]:
    raw = os.environ.get(
        "KOL_CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173",
    )
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    for env_key in ("VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
        host = os.environ.get(env_key, "").strip().removeprefix("https://").removeprefix("http://")
        if host:
            candidate = f"https://{host}"
            if candidate not in origins:
                origins.append(candidate)
    return origins


class _UnconfiguredServerlessRepo:
    backend_name = "unconfigured"


def create_app(db_path: Path | None = None) -> FastAPI:
    serverless = db_path is None and is_serverless_runtime()
    supabase_cfg = load_supabase_config()
    serverless_missing_supabase = serverless and not supabase_cfg.is_storage_ready
    repo: Any = (
        _UnconfiguredServerlessRepo()
        if serverless_missing_supabase
        else get_repository(db_path=db_path)
    )

    def _ensure_cloud_db_ready() -> None:
        if serverless_missing_supabase:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Backend cloud Vercel belum tersambung ke Supabase. "
                    "Buka Vercel -> Project Settings -> Environment Variables, tambahkan "
                    "SUPABASE_URL, SUPABASE_SECRET_KEY, KOL_SECRET_KEY, dan APIFY_API_TOKEN lalu Redeploy."
                ),
            )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if serverless:
            _app.state.supabase_bucket_status = None
            yield
            return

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
            retention_worker_loop(stop_event=stop_event, repo=repo)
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

    origin_regex = os.environ.get("KOL_CORS_ORIGIN_REGEX", "").strip() or None
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_allowed_origins(),
        allow_origin_regex=origin_regex,
        allow_credentials=False,
        allow_private_network=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def security_headers_middleware(request: Request, call_next) -> Response:
        response: Response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
        if request.url.path.startswith("/api/auth"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def require_auth(
        authorization: Annotated[str | None, Header()] = None,
    ) -> AuthContext:
        _ensure_cloud_db_ready()
        if not authorization or not authorization.lower().startswith("bearer "):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token autentikasi dibutuhkan.",
            )
        token = authorization.split(" ", 1)[1].strip()
        ctx = authenticate_bearer_token(token, repo=repo)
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
    def health() -> dict[str, Any]:
        cfg = load_supabase_config()
        return {
            "status": "needs_env" if serverless_missing_supabase else "ok",
            "service": "kol-pulse-backend",
            "database": repo.backend_name,
            "supabase_configured": cfg.is_storage_ready,
            "serverless": serverless,
            "time_utc": utc_iso(),
        }

    @app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
    def api_register(body: RegisterBody) -> dict[str, str]:
        _ensure_cloud_db_ready()
        allow_public = os.environ.get("KOL_ALLOW_PUBLIC_REGISTER", "false").strip().lower() == "true"
        if not allow_public:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Pendaftaran publik ditutup. Hubungi Superadmin untuk membuat akun baru.",
            )
        try:
            return register_user(body.email, body.password, role="agency", repo=repo)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/admin/users")
    def api_admin_list_users(
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> list[dict[str, Any]]:
        return list_all_users(repo=repo)

    @app.post("/api/admin/users", status_code=status.HTTP_201_CREATED)
    def api_admin_create_user(
        body: AdminCreateUserBody,
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, str]:
        try:
            return register_user(body.email, body.password, role=body.role, repo=repo)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/admin/users/{user_id}/reset-password")
    def api_admin_reset_password(
        user_id: str,
        body: AdminResetPasswordBody,
        admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, Any]:
        try:
            return admin_reset_user_password(
                admin_ctx=admin,
                target_user_id=user_id,
                new_password=body.new_password,
                repo=repo,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/admin/supabase/status")
    def api_supabase_status(
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, Any]:
        cfg = load_supabase_config()
        return {
            "database_backend": repo.backend_name,
            "configured": cfg.is_storage_ready,
            "supabase_url": cfg.url or None,
            "bucket_name": cfg.bucket_name,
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
    def api_login(body: LoginBody, request: Request) -> dict[str, Any]:
        _ensure_cloud_db_ready()
        client_host = request.client.host if request.client else "unknown"
        rate_key = f"{client_host}:{body.email.strip().lower()}"
        try:
            check_login_rate_limit(rate_key)
            res = login_with_device_limit(
                email=body.email,
                password=body.password,
                device_id=body.device_id,
                device_name=body.device_name,
                replace_device_id=body.replace_device_id,
                repo=repo,
            )
            clear_login_failures(rate_key)
            return res
        except RateLimitError as exc:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=str(exc),
            ) from exc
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
            record_login_failure(rate_key)
            raise HTTPException(status_code=401, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/auth/devices")
    def api_list_devices(
        ctx: Annotated[AuthContext, Depends(require_auth)],
        online_only: bool = False,
    ) -> dict[str, Any]:
        info = list_user_devices(ctx.user_id, online_only=online_only, repo=repo)
        return {"current_device_id": ctx.device_id, **info}

    @app.post("/api/auth/heartbeat")
    def api_heartbeat(ctx: Annotated[AuthContext, Depends(require_auth)]) -> dict[str, Any]:
        info = list_user_devices(ctx.user_id, online_only=False, repo=repo)
        return {"current_device_id": ctx.device_id, "time_utc": utc_iso(), **info}

    @app.post("/api/auth/logout")
    def api_logout(ctx: Annotated[AuthContext, Depends(require_auth)]) -> dict[str, bool]:
        repo.delete_device_session(ctx.session_id)
        return {"logged_out": True}

    @app.post("/api/auth/change-password")
    def api_change_own_password(
        body: ChangeOwnPasswordBody,
        ctx: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, Any]:
        try:
            return change_own_password(
                ctx=ctx,
                current_password=body.current_password,
                new_password=body.new_password,
                revoke_other_sessions=body.revoke_other_sessions,
                repo=repo,
            )
        except PermissionError as exc:
            raise HTTPException(status_code=401, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/campaigns")
    def api_list_campaigns(ctx: Annotated[AuthContext, Depends(require_auth)]) -> list[dict[str, Any]]:
        return repo.list_campaigns(ctx.user_id)

    @app.post("/api/campaigns", status_code=status.HTTP_201_CREATED)
    def api_create_campaign(
        body: CampaignCreateBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        return repo.create_campaign(
            ctx.user_id,
            {
                "name": body.name.strip(),
                "brand_name": body.brand_name.strip(),
                "sub_category": body.sub_category.strip(),
                "grid_month": body.grid_month.strip(),
                "budget_idr": body.budget_idr,
                "target_kol_count": body.target_kol_count,
                "target_deliverables_count": body.target_deliverables_count,
                "target_views_kpi": body.target_views_kpi,
                "target_engagement_kpi": body.target_engagement_kpi,
            },
        )

    def _assert_campaign_owner(campaign_id: str, user_id: str) -> None:
        row = repo.get_campaign(campaign_id)
        if not row:
            raise HTTPException(status_code=404, detail="Folder campaign tidak ditemukan.")
        if str(row["owner_id"]) != user_id:
            raise HTTPException(status_code=403, detail="Akses ditolak ke folder campaign ini.")

    @app.patch("/api/campaigns/{campaign_id}")
    def api_update_campaign(
        campaign_id: str,
        body: CampaignUpdateBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        raw_fields = body.model_dump(exclude_unset=True)
        fields: dict[str, Any] = {}
        for k, v in raw_fields.items():
            fields[k] = v.strip() if isinstance(v, str) else v
        if not fields:
            return repo.get_campaign(campaign_id) or {}
        return repo.update_campaign(campaign_id, fields)

    @app.delete("/api/campaigns/{campaign_id}")
    def api_delete_campaign(
        campaign_id: str,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, bool]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        repo.delete_campaign(campaign_id)
        return {"deleted": True}

    def _deliverables_to_dicts(items: list[DeliverableIn]) -> list[dict[str, Any]]:
        return [
            {
                "kol_canonical_name": item.kol_canonical_name or item.username,
                "username": item.username,
                "platform": item.platform,
                "deliverable_type": item.deliverable_type,
                "followers": item.followers,
                "tier": item.tier,
                "persona": item.persona,
                "phase": item.phase,
                "post_date": item.post_date,
                "link_post": item.link_post,
                "normalized_url": normalize_post_url(item.link_post),
                "rate_idr": item.rate_idr,
                "actual_views": item.actual_views,
                "boosted_views": item.boosted_views,
                "likes": item.likes,
                "comments": item.comments,
                "shares": item.shares,
                "saves": item.saves,
                "metrics_status": item.metrics_status,
                "metric_source": item.metric_source,
                "remarks": item.remarks,
                "last_updated_utc": item.last_updated_utc or utc_iso(),
            }
            for item in items
        ]

    @app.get("/api/campaigns/{campaign_id}/deliverables")
    def api_list_deliverables(
        campaign_id: str,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> list[dict[str, Any]]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        return repo.list_deliverables(campaign_id)

    @app.post("/api/campaigns/{campaign_id}/deliverables")
    def api_upsert_deliverables(
        campaign_id: str,
        items: list[DeliverableIn],
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, int]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        return repo.upsert_deliverables(campaign_id, _deliverables_to_dicts(items))

    @app.put("/api/campaigns/{campaign_id}/deliverables/replace")
    def api_replace_deliverables(
        campaign_id: str,
        items: list[DeliverableIn],
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, int]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        return repo.replace_deliverables(campaign_id, _deliverables_to_dicts(items))

    @app.patch("/api/campaigns/{campaign_id}/deliverables/{deliverable_id}")
    def api_patch_deliverable(
        campaign_id: str,
        deliverable_id: str,
        body: DeliverablePatchBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        existing = repo.get_deliverable(deliverable_id, campaign_id)
        if not existing:
            raise HTTPException(status_code=404, detail="Deliverable tidak ditemukan.")

        fields = body.model_dump(exclude_unset=True)
        if not fields:
            return existing

        fields["last_updated_utc"] = utc_iso()
        if "metrics_status" not in fields:
            fields["metrics_status"] = "verified_manual"
        if "metric_source" not in fields:
            fields["metric_source"] = "Verified Creator Insight (Manual)"
        return repo.patch_deliverable(deliverable_id, fields)

    @app.get("/api/scraper/status")
    def api_scraper_status(
        _ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        return get_scraper_budget_status()

    def _compute_kol_tier(followers: int | None) -> str:
        count = followers or 0
        if count >= 1_000_000:
            return "MEGA"
        if count >= 100_000:
            return "MACRO"
        if count >= 50_000:
            return "MID"
        if count >= 10_000:
            return "MICRO"
        return "NANO"

    def _to_deliverable_in(r: Any) -> DeliverableIn:
        clean_user = (str(r.username or "").strip() or "creator")[:120]
        clean_name = (str(r.kol_canonical_name or "").strip() or clean_user)[:200]
        raw_date = str(r.post_date or "").strip()[:10]
        valid_date = (
            raw_date
            if len(raw_date) == 10
            and raw_date[4] == "-"
            and raw_date[7] == "-"
            and raw_date[:4].isdigit()
            and raw_date[5:7].isdigit()
            and raw_date[8:10].isdigit()
            else None
        )
        return DeliverableIn(
            kol_canonical_name=clean_name,
            username=clean_user,
            platform=r.platform,
            deliverable_type=r.deliverable_type,
            followers=r.followers if r.followers is None or r.followers >= 0 else None,
            tier=_compute_kol_tier(r.followers),
            post_date=valid_date,
            link_post=r.link_post,
            actual_views=r.actual_views if r.actual_views is None or r.actual_views >= 0 else None,
            likes=r.likes if r.likes is None or r.likes >= 0 else None,
            comments=r.comments if r.comments is None or r.comments >= 0 else None,
            shares=r.shares if r.shares is None or r.shares >= 0 else None,
            saves=r.saves if r.saves is None or r.saves >= 0 else None,
            metrics_status=r.metrics_status,
            metric_source=r.metric_source,
            remarks=r.remarks,
            last_updated_utc=r.last_updated_utc,
        )

    @app.post("/api/campaigns/{campaign_id}/scrape")
    async def api_scrape_campaign(
        campaign_id: str,
        body: ScrapeBatchBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        existing_rows = [] if body.force_refresh else repo.list_deliverables(campaign_id)

        results, duplicates_skipped = await scrape_batch(
            urls=body.urls,
            apify_token=body.apify_token,
            ig_access_token=body.ig_access_token,
            ig_media_ids=body.ig_media_ids,
            existing_deliverables=existing_rows,
            force_refresh=body.force_refresh,
        )

        if body.save_to_campaign and results:
            api_upsert_deliverables(campaign_id, [_to_deliverable_in(r) for r in results], ctx)

        return {
            "scraped_count": len(results),
            "duplicates_skipped": duplicates_skipped,
            "budget_status": get_scraper_budget_status(),
            "results": [r.to_dict() for r in results],
        }

    @app.post("/api/campaigns/{campaign_id}/auto-scrape")
    async def api_auto_discover_scrape(
        campaign_id: str,
        body: AutoDiscoverScrapeBody,
        ctx: Annotated[AuthContext, Depends(require_auth)],
    ) -> dict[str, Any]:
        _assert_campaign_owner(campaign_id, ctx.user_id)
        existing_rows = repo.list_deliverables(campaign_id)
        clean_mode = body.mode.strip().lower()

        if clean_mode == "folder_sync":
            folder_urls = [
                str(r.get("link_post") or "").strip()
                for r in existing_rows
                if str(r.get("link_post") or "").strip()
            ]
            if folder_urls:
                results, duplicates_skipped = await scrape_batch(
                    urls=folder_urls,
                    apify_token=body.apify_token,
                    existing_deliverables=[] if body.force_refresh else existing_rows,
                    force_refresh=body.force_refresh,
                )
            else:
                folder_handles = list(
                    dict.fromkeys(
                        str(r.get("username") or "").strip()
                        for r in existing_rows
                        if str(r.get("username") or "").strip()
                    )
                )
                if not folder_handles:
                    raise HTTPException(
                        status_code=400,
                        detail="Folder ini belum memiliki Link Post maupun Username KOL untuk di-sync.",
                    )
                try:
                    results, duplicates_skipped = await auto_discover_and_scrape(
                        mode="usernames",
                        queries=folder_handles[:10],
                        platforms=body.platforms,
                        max_items=body.max_items,
                        apify_token=body.apify_token,
                        force_refresh=body.force_refresh,
                    )
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc
        else:
            if clean_mode == "usernames" and not body.queries:
                raise HTTPException(
                    status_code=400,
                    detail="Masukkan minimal 1 Username KOL.",
                )
            effective_mode = "auto" if (clean_mode == "auto" or not body.queries) else clean_mode
            try:
                results, duplicates_skipped = await auto_discover_and_scrape(
                    mode=effective_mode,
                    queries=body.queries,
                    platforms=body.platforms,
                    max_items=body.max_items,
                    apify_token=body.apify_token,
                    force_refresh=body.force_refresh,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

        if body.save_to_campaign and results:
            api_upsert_deliverables(campaign_id, [_to_deliverable_in(r) for r in results], ctx)

        return {
            "scraped_count": len(results),
            "duplicates_skipped": duplicates_skipped,
            "budget_status": get_scraper_budget_status(),
            "results": [r.to_dict() for r in results],
        }

    @app.post("/api/admin/run-retention-cleanup")
    def api_run_retention_cleanup(
        _admin: Annotated[AuthContext, Depends(require_superadmin)],
    ) -> dict[str, Any]:
        return run_retention_cleanup(repo=repo)

    return app


app = create_app()
