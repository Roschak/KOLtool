from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .db import utc_iso, utc_now
from .repository import Repository, get_repository

MAX_DEVICES_PER_ACCOUNT = 3
SESSION_TTL_DAYS = 30
ONLINE_WINDOW_SECONDS = 300  # 5 minutes = device considered online
LOGIN_MAX_FAILURES = 10
LOGIN_WINDOW_SECONDS = 300

_RUNTIME_DEV_SECRET = secrets.token_hex(32)
_LOGIN_FAILURES: dict[str, deque[float]] = defaultdict(deque)


class RateLimitError(Exception):
    pass


def _get_secret_key() -> bytes:
    raw = os.environ.get("KOL_SECRET_KEY", "").strip()
    if len(raw) >= 32 and "ganti-dengan" not in raw.lower():
        return raw.encode("utf-8")
    # Deterministic fallback across serverless cold starts when Supabase secret is configured
    sb_secret = (
        os.environ.get("SUPABASE_SECRET_KEY", "").strip()
        or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    )
    if sb_secret:
        return hashlib.sha256(f"kol_pulse_session_key:{sb_secret}".encode("utf-8")).digest()
    return _RUNTIME_DEV_SECRET.encode("utf-8")


def check_login_rate_limit(rate_key: str) -> None:
    now = time.monotonic()
    bucket = _LOGIN_FAILURES[rate_key]
    while bucket and (now - bucket[0]) > LOGIN_WINDOW_SECONDS:
        bucket.popleft()
    if len(bucket) >= LOGIN_MAX_FAILURES:
        raise RateLimitError("Terlalu banyak percobaan login gagal. Coba lagi dalam 5 menit.")


def record_login_failure(rate_key: str) -> None:
    _LOGIN_FAILURES[rate_key].append(time.monotonic())


def clear_login_failures(rate_key: str) -> None:
    _LOGIN_FAILURES.pop(rate_key, None)


def hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    actual_salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=actual_salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
    )
    return base64.b64encode(digest).decode("ascii"), actual_salt


def encode_password_record(password: str) -> str:
    pw_hash, salt = hash_password(password)
    return f"scrypt${salt}${pw_hash}"


def verify_password_record(password: str, stored_hash: str, legacy_salt: str = "") -> bool:
    if stored_hash.startswith("scrypt$"):
        parts = stored_hash.split("$", 2)
        if len(parts) != 3:
            return False
        _, salt, expected_hash = parts
        candidate, _ = hash_password(password, salt=salt)
        return hmac.compare_digest(candidate, expected_hash)
    if legacy_salt:
        candidate, _ = hash_password(password, salt=legacy_salt)
        return hmac.compare_digest(candidate, stored_hash)
    return False


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def sign_session_token(session_id: str, user_id: str, device_id: str, expires_at: str) -> str:
    payload = json.dumps(
        {
            "sid": session_id,
            "uid": user_id,
            "did": device_id,
            "exp": expires_at,
        },
        separators=(",", ":"),
        sort_keys=True,
    ).encode("utf-8")
    b64_payload = base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")
    sig = hmac.new(_get_secret_key(), b64_payload.encode("ascii"), hashlib.sha256).digest()
    b64_sig = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{b64_payload}.{b64_sig}"


def decode_and_verify_token(token: str) -> dict[str, Any] | None:
    parts = token.split(".")
    if len(parts) != 2:
        return None
    b64_payload, b64_sig = parts
    expected_sig = hmac.new(
        _get_secret_key(), b64_payload.encode("ascii"), hashlib.sha256
    ).digest()
    expected_b64_sig = base64.urlsafe_b64encode(expected_sig).decode("ascii").rstrip("=")
    if not hmac.compare_digest(b64_sig, expected_b64_sig):
        return None
    padded = b64_payload + "=" * (-len(b64_payload) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if not isinstance(payload, dict):
            return None
        return payload
    except Exception:
        return None


@dataclass
class ActiveDeviceError(Exception):
    active_devices: list[dict[str, str]]


@dataclass
class AuthContext:
    user_id: str
    email: str
    role: str
    device_id: str
    session_id: str


def register_user(
    email: str,
    password: str,
    role: str = "agency",
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> dict[str, str]:
    store = repo or get_repository(db_path=db_path)
    clean_email = email.strip().lower()
    if len(password) < 8:
        raise ValueError("Password minimal 8 karakter.")
    clean_role = role.strip().lower()
    if clean_role not in ("superadmin", "agency"):
        raise ValueError("Role harus 'superadmin' atau 'agency'.")

    if store.get_user_by_email(clean_email):
        raise ValueError("Email sudah terdaftar.")

    stored = encode_password_record(password)
    res = store.create_user(clean_email, stored, clean_role)
    return {
        "user_id": str(res["user_id"]),
        "email": str(res["email"]),
        "role": str(res["role"]),
    }


def list_all_users(
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> list[dict[str, Any]]:
    store = repo or get_repository(db_path=db_path)
    return store.list_users_with_device_counts()


def _annotate_device_online(row: dict[str, Any], now: datetime) -> dict[str, Any]:
    last_seen_str = str(row["last_seen_at"])
    is_online = False
    try:
        dt = datetime.fromisoformat(last_seen_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        is_online = (now - dt).total_seconds() <= ONLINE_WINDOW_SECONDS
    except Exception:
        is_online = False
    return {
        "device_id": str(row["device_id"]),
        "device_name": str(row["device_name"]),
        "last_seen_at": last_seen_str,
        "is_online": is_online,
    }


def login_with_device_limit(
    email: str,
    password: str,
    device_id: str,
    device_name: str,
    replace_device_id: str | None = None,
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> dict[str, Any]:
    store = repo or get_repository(db_path=db_path)
    clean_email = email.strip().lower()
    clean_device_id = device_id.strip()
    if not clean_device_id:
        raise ValueError("device_id wajib diisi.")

    user = store.get_user_by_email(clean_email)
    if not user or not verify_password_record(
        password,
        str(user["password_hash"]),
        str(user.get("password_salt") or ""),
    ):
        raise PermissionError("Email atau password salah.")

    user_id = str(user["id"])
    now = utc_now()
    now_iso = utc_iso(now)
    exp_iso = utc_iso(now + timedelta(days=SESSION_TTL_DAYS))

    store.purge_expired_user_sessions(user_id, now_iso)
    active_rows = store.list_user_device_sessions(user_id)

    existing_same = next((r for r in active_rows if r["device_id"] == clean_device_id), None)
    if existing_same:
        session_id = str(existing_same["id"])
        token = sign_session_token(session_id, user_id, clean_device_id, exp_iso)
        store.update_device_session(
            session_id=session_id,
            device_name=device_name.strip() or str(existing_same["device_name"]),
            token_hash=_hash_token(token),
            now_iso=now_iso,
            expires_at=exp_iso,
        )
    else:
        if len(active_rows) >= MAX_DEVICES_PER_ACCOUNT:
            if replace_device_id:
                target = next(
                    (r for r in active_rows if r["device_id"] == replace_device_id.strip()),
                    None,
                )
                if not target:
                    raise ValueError("replace_device_id tidak ditemukan di sesi aktif.")
                store.delete_device_session(str(target["id"]))
            else:
                raise ActiveDeviceError(
                    active_devices=[
                        {
                            "device_id": str(r["device_id"]),
                            "device_name": str(r["device_name"]),
                            "last_seen_at": str(r["last_seen_at"]),
                        }
                        for r in active_rows
                    ]
                )

        # Predictable session_id before signing token
        session_id = str(uuid.uuid4())
        # Create session with temporary placeholder, then store exact token_hash?
        # Even better: pass session_id or sign using a helper! Let's create token directly:
        # Note: SqliteRepository/SupabaseRestRepository generates UUID inside create_device_session;
        # let's align by passing token_hash after or let create_device_session accept session_id?
        # Wait: store.create_device_session returns sid; let's sign token with returned sid and update!
        created_sid = store.create_device_session(
            user_id=user_id,
            device_id=clean_device_id,
            device_name=device_name.strip() or "Unknown Device",
            token_hash="pending",
            now_iso=now_iso,
            expires_at=exp_iso,
        )
        token = sign_session_token(created_sid, user_id, clean_device_id, exp_iso)
        store.update_device_session(
            session_id=created_sid,
            device_name=device_name.strip() or "Unknown Device",
            token_hash=_hash_token(token),
            now_iso=now_iso,
            expires_at=exp_iso,
        )

    updated_devices = store.list_user_device_sessions(user_id)
    annotated = [_annotate_device_online(r, now) for r in updated_devices]

    return {
        "token": token,
        "user": {"id": user_id, "email": str(user["email"]), "role": str(user["role"])},
        "max_devices": MAX_DEVICES_PER_ACCOUNT,
        "connected_count": len(annotated),
        "online_count": sum(1 for d in annotated if d["is_online"]),
        "active_devices": annotated,
    }


def list_user_devices(
    user_id: str,
    online_only: bool = False,
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> dict[str, Any]:
    store = repo or get_repository(db_path=db_path)
    now = utc_now()
    store.purge_expired_user_sessions(user_id, utc_iso(now))
    rows = store.list_user_device_sessions(user_id)
    devices = [_annotate_device_online(r, now) for r in rows]
    online_count = sum(1 for d in devices if d["is_online"])
    filtered = [d for d in devices if d["is_online"]] if online_only else devices
    return {
        "max_devices": MAX_DEVICES_PER_ACCOUNT,
        "connected_count": len(devices),
        "online_count": online_count,
        "devices": filtered,
    }


def authenticate_bearer_token(
    token: str,
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> AuthContext | None:
    payload = decode_and_verify_token(token)
    if not payload:
        return None
    session_id = str(payload.get("sid", ""))
    user_id = str(payload.get("uid", ""))
    device_id = str(payload.get("did", ""))
    if not session_id or not user_id or not device_id:
        return None

    store = repo or get_repository(db_path=db_path)
    now = utc_now()
    now_iso = utc_iso(now)
    token_digest = _hash_token(token)

    row = store.get_session_with_user(session_id, user_id, device_id)
    if not row:
        return None

    exp_dt = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
    if exp_dt.tzinfo is None:
        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
    if exp_dt <= now:
        store.delete_device_session(session_id)
        return None

    if not hmac.compare_digest(str(row["token_hash"]), token_digest):
        return None

    store.touch_device_session(session_id, now_iso)
    return AuthContext(
        user_id=user_id,
        email=str(row["email"]),
        role=str(row["role"]),
        device_id=device_id,
        session_id=session_id,
    )


def change_own_password(
    ctx: AuthContext,
    current_password: str,
    new_password: str,
    revoke_other_sessions: bool = True,
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> dict[str, Any]:
    """Updates the authenticated user's own password after verifying the current password."""
    store = repo or get_repository(db_path=db_path)
    user = store.get_user_by_id(ctx.user_id)
    if not user:
        raise PermissionError("Akun tidak ditemukan.")
    if not verify_password_record(
        current_password,
        str(user["password_hash"]),
        str(user.get("password_salt") or ""),
    ):
        raise PermissionError("Password saat ini salah.")
    if len(new_password) < 8:
        raise ValueError("Password baru minimal 8 karakter.")
    if current_password == new_password:
        raise ValueError("Password baru harus berbeda dari password saat ini.")

    store.update_user_password(ctx.user_id, encode_password_record(new_password))
    revoked = (
        store.delete_user_sessions(ctx.user_id, except_session_id=ctx.session_id)
        if revoke_other_sessions
        else 0
    )
    return {
        "updated": True,
        "email": str(user["email"]),
        "role": str(user["role"]),
        "revoked_other_sessions": revoked,
    }


def admin_reset_user_password(
    admin_ctx: AuthContext,
    target_user_id: str,
    new_password: str,
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> dict[str, Any]:
    """
    Allows a Superadmin to reset an agency user's password and revoke all active sessions.
    Refuses to reset Superadmin accounts unilaterally so admins cannot lock each other out
    without verifying the current password.
    """
    if admin_ctx.role != "superadmin":
        raise PermissionError("Hak akses Superadmin diperlukan untuk mereset password user.")
    if len(new_password) < 8:
        raise ValueError("Password baru minimal 8 karakter.")

    store = repo or get_repository(db_path=db_path)
    target = store.get_user_by_id(target_user_id)
    if not target:
        raise LookupError("Akun user tidak ditemukan.")
    if str(target["role"]) == "superadmin":
        raise PermissionError(
            "Akun Superadmin tidak bisa di-reset sepihak. Gunakan fitur Ganti Password dengan verifikasi password lama."
        )

    store.update_user_password(target_user_id, encode_password_record(new_password))
    revoked = store.delete_user_sessions(target_user_id)
    return {
        "reset": True,
        "user_id": str(target["id"]),
        "email": str(target["email"]),
        "role": str(target["role"]),
        "revoked_sessions": revoked,
    }
