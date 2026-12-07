from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .db import db_session, utc_iso, utc_now

MAX_DEVICES_PER_ACCOUNT = 3
SESSION_TTL_DAYS = 30
ONLINE_WINDOW_SECONDS = 300  # 5 minutes = device considered online

# Ephemeral secret fallback for local dev/testing; override via KOL_SECRET_KEY in production.
_RUNTIME_DEV_SECRET = secrets.token_hex(32)


def _get_secret_key() -> bytes:
    raw = os.environ.get("KOL_SECRET_KEY") or _RUNTIME_DEV_SECRET
    return raw.encode("utf-8")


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


def verify_password(password: str, expected_hash: str, salt: str) -> bool:
    candidate, _ = hash_password(password, salt=salt)
    return hmac.compare_digest(candidate, expected_hash)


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


def _purge_expired_sessions(conn: sqlite3.Connection, user_id: str) -> None:
    now_iso = utc_iso()
    conn.execute(
        "DELETE FROM device_sessions WHERE user_id = ? AND expires_at <= ?",
        (user_id, now_iso),
    )


def register_user(
    email: str,
    password: str,
    role: str = "agency",
    db_path: Path | None = None,
) -> dict[str, str]:
    clean_email = email.strip().lower()
    if len(password) < 8:
        raise ValueError("Password minimal 8 karakter.")
    clean_role = role.strip().lower()
    if clean_role not in ("superadmin", "agency"):
        raise ValueError("Role harus 'superadmin' atau 'agency'.")
    pw_hash, salt = hash_password(password)
    user_id = f"usr-{uuid.uuid4().hex[:12]}"
    created_at = utc_iso()

    with db_session(db_path) as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE email = ?", (clean_email,)
        ).fetchone()
        if existing:
            raise ValueError("Email sudah terdaftar.")
        conn.execute(
            """
            INSERT INTO users (id, email, password_hash, password_salt, role, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, clean_email, pw_hash, salt, clean_role, created_at),
        )
    return {"user_id": user_id, "email": clean_email, "role": clean_role}


def list_all_users(db_path: Path | None = None) -> list[dict[str, Any]]:
    with db_session(db_path) as conn:
        rows = conn.execute(
            """
            SELECT u.id, u.email, u.role, u.created_at,
                   (SELECT COUNT(*) FROM device_sessions d WHERE d.user_id = u.id) AS active_devices_count
            FROM users u
            ORDER BY u.created_at ASC
            """
        ).fetchall()
    return [dict(r) for r in rows]


def _annotate_device_online(row: sqlite3.Row, now: datetime) -> dict[str, Any]:
    last_seen_str = str(row["last_seen_at"])
    is_online = False
    try:
        dt = datetime.fromisoformat(last_seen_str)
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
) -> dict[str, Any]:
    clean_email = email.strip().lower()
    clean_device_id = device_id.strip()
    if not clean_device_id:
        raise ValueError("device_id wajib diisi.")

    with db_session(db_path) as conn:
        user = conn.execute(
            "SELECT id, email, password_hash, password_salt, role FROM users WHERE email = ?",
            (clean_email,),
        ).fetchone()
        if not user or not verify_password(password, user["password_hash"], user["password_salt"]):
            raise PermissionError("Email atau password salah.")

        user_id = str(user["id"])
        _purge_expired_sessions(conn, user_id)

        active_rows = conn.execute(
            """
            SELECT id, device_id, device_name, created_at, last_seen_at
            FROM device_sessions
            WHERE user_id = ?
            ORDER BY last_seen_at DESC
            """,
            (user_id,),
        ).fetchall()

        now = utc_now()
        now_iso = utc_iso(now)
        exp_iso = utc_iso(now + timedelta(days=SESSION_TTL_DAYS))

        existing_same = next((r for r in active_rows if r["device_id"] == clean_device_id), None)
        if existing_same:
            session_id = str(existing_same["id"])
            token = sign_session_token(session_id, user_id, clean_device_id, exp_iso)
            conn.execute(
                """
                UPDATE device_sessions
                SET device_name = ?, token_hash = ?, last_seen_at = ?, expires_at = ?
                WHERE id = ?
                """,
                (device_name.strip() or existing_same["device_name"], _hash_token(token), now_iso, exp_iso, session_id),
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
                    conn.execute("DELETE FROM device_sessions WHERE id = ?", (target["id"],))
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

            session_id = f"ses-{uuid.uuid4().hex[:12]}"
            token = sign_session_token(session_id, user_id, clean_device_id, exp_iso)
            conn.execute(
                """
                INSERT INTO device_sessions (id, user_id, device_id, device_name, token_hash, created_at, last_seen_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    user_id,
                    clean_device_id,
                    device_name.strip() or "Unknown Device",
                    _hash_token(token),
                    now_iso,
                    now_iso,
                    exp_iso,
                ),
            )

        updated_devices = conn.execute(
            "SELECT device_id, device_name, last_seen_at FROM device_sessions WHERE user_id = ? ORDER BY last_seen_at DESC",
            (user_id,),
        ).fetchall()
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
) -> dict[str, Any]:
    now = utc_now()
    with db_session(db_path) as conn:
        _purge_expired_sessions(conn, user_id)
        rows = conn.execute(
            "SELECT device_id, device_name, created_at, last_seen_at, expires_at FROM device_sessions WHERE user_id = ? ORDER BY last_seen_at DESC",
            (user_id,),
        ).fetchall()
    devices = [_annotate_device_online(r, now) for r in rows]
    online_count = sum(1 for d in devices if d["is_online"])
    filtered = [d for d in devices if d["is_online"]] if online_only else devices
    return {
        "max_devices": MAX_DEVICES_PER_ACCOUNT,
        "connected_count": len(devices),
        "online_count": online_count,
        "devices": filtered,
    }


def authenticate_bearer_token(token: str, db_path: Path | None = None) -> AuthContext | None:
    payload = decode_and_verify_token(token)
    if not payload:
        return None
    session_id = str(payload.get("sid", ""))
    user_id = str(payload.get("uid", ""))
    device_id = str(payload.get("did", ""))
    if not session_id or not user_id or not device_id:
        return None

    now_iso = utc_iso()
    token_digest = _hash_token(token)

    with db_session(db_path) as conn:
        row = conn.execute(
            """
            SELECT s.id, s.token_hash, s.expires_at, u.email, u.role
            FROM device_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.id = ? AND s.user_id = ? AND s.device_id = ?
            """,
            (session_id, user_id, device_id),
        ).fetchone()
        if not row:
            return None
        if str(row["expires_at"]) <= now_iso:
            conn.execute("DELETE FROM device_sessions WHERE id = ?", (session_id,))
            return None
        if not hmac.compare_digest(str(row["token_hash"]), token_digest):
            return None
        conn.execute(
            "UPDATE device_sessions SET last_seen_at = ? WHERE id = ?",
            (now_iso, session_id),
        )
        return AuthContext(
            user_id=user_id,
            email=str(row["email"]),
            role=str(row["role"]),
            device_id=device_id,
            session_id=session_id,
        )
