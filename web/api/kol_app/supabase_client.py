from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any

import httpx

DEFAULT_BUCKET_NAME = "kol-pulse-files"
DEFAULT_FILE_SIZE_LIMIT_BYTES = 52_428_800  # 50 MB for Excel/CSV/PPTX/PDF


@dataclass(frozen=True)
class SupabaseConfig:
    url: str
    anon_key: str
    service_role_key: str
    bucket_name: str
    db_url: str

    @property
    def is_storage_ready(self) -> bool:
        return bool(self.url and self.service_role_key and self.bucket_name)


def load_supabase_config() -> SupabaseConfig:
    anon_or_pub = (
        os.environ.get("SUPABASE_PUBLISHABLE_KEY", "").strip()
        or os.environ.get("SUPABASE_ANON_KEY", "").strip()
    )
    secret_or_service = (
        os.environ.get("SUPABASE_SECRET_KEY", "").strip()
        or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    )
    return SupabaseConfig(
        url=os.environ.get("SUPABASE_URL", "").strip().rstrip("/"),
        anon_key=anon_or_pub,
        service_role_key=secret_or_service,
        bucket_name=os.environ.get("SUPABASE_STORAGE_BUCKET", DEFAULT_BUCKET_NAME).strip()
        or DEFAULT_BUCKET_NAME,
        db_url=os.environ.get("SUPABASE_DB_URL", "").strip(),
    )


async def ensure_supabase_bucket_exists(
    config: SupabaseConfig | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    """
    Checks if the configured Supabase Storage bucket exists; if not, creates a private
    bucket automatically using the service_role key.
    """
    cfg = config or load_supabase_config()
    if not cfg.is_storage_ready:
        return {
            "configured": False,
            "bucket": cfg.bucket_name,
            "status": "not_configured",
            "message": "SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diisi di .env.",
        }

    headers = {
        "apikey": cfg.service_role_key,
        "Authorization": f"Bearer {cfg.service_role_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(transport=transport, timeout=15.0) as client:
        check_url = f"{cfg.url}/storage/v1/bucket/{cfg.bucket_name}"
        check_resp = await client.get(check_url, headers=headers)

        if check_resp.status_code == 200:
            return {
                "configured": True,
                "bucket": cfg.bucket_name,
                "status": "already_exists",
                "public": False,
            }

        # Supabase returns 400 or 404 when a bucket does not exist yet
        if check_resp.status_code in (400, 404):
            create_url = f"{cfg.url}/storage/v1/bucket"
            payload = {
                "id": cfg.bucket_name,
                "name": cfg.bucket_name,
                "public": False,
                "file_size_limit": DEFAULT_FILE_SIZE_LIMIT_BYTES,
                "allowed_mime_types": [
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "application/vnd.ms-excel",
                    "text/csv",
                    "application/pdf",
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                ],
            }
            create_resp = await client.post(create_url, headers=headers, json=payload)
            if create_resp.status_code in (200, 201):
                return {
                    "configured": True,
                    "bucket": cfg.bucket_name,
                    "status": "created",
                    "public": False,
                }
            return {
                "configured": True,
                "bucket": cfg.bucket_name,
                "status": "error",
                "http_status": create_resp.status_code,
                "message": create_resp.text[:300],
            }

        return {
            "configured": True,
            "bucket": cfg.bucket_name,
            "status": "error",
            "http_status": check_resp.status_code,
            "message": check_resp.text[:300],
        }
