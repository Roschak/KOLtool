from __future__ import annotations

import os
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "kol_pulse.db"
RETENTION_DAYS = 90  # 3 months automatic retention


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_iso(dt: datetime | None = None) -> str:
    return (dt or utc_now()).isoformat()


def expiry_iso(days: int = RETENTION_DAYS) -> str:
    return (utc_now() + timedelta(days=days)).isoformat()


def get_db_path() -> Path:
    env_path = os.environ.get("KOL_DB_PATH")
    if env_path:
        return Path(env_path)
    if os.environ.get("VERCEL") == "1" or os.environ.get("KOL_SERVERLESS", "").strip().lower() == "true":
        return Path(tempfile.gettempdir()) / "kol_pulse.db"
    return DEFAULT_DB_PATH


def init_db(db_path: Path | None = None) -> Path:
    path = db_path or get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(path) as conn:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                password_salt TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'agency',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS device_sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                device_id TEXT NOT NULL,
                device_name TEXT NOT NULL,
                token_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                last_seen_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                UNIQUE (user_id, device_id)
            );

            CREATE TABLE IF NOT EXISTS campaign_folders (
                id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                brand_name TEXT NOT NULL,
                sub_category TEXT NOT NULL DEFAULT '',
                grid_month TEXT NOT NULL DEFAULT '',
                budget_idr REAL NOT NULL DEFAULT 0,
                target_kol_count INTEGER NOT NULL DEFAULT 10,
                target_deliverables_count INTEGER NOT NULL DEFAULT 20,
                target_views_kpi INTEGER NOT NULL DEFAULT 1000000,
                target_engagement_kpi INTEGER NOT NULL DEFAULT 25000,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS campaign_deliverables (
                id TEXT PRIMARY KEY,
                campaign_id TEXT NOT NULL REFERENCES campaign_folders(id) ON DELETE CASCADE,
                kol_canonical_name TEXT NOT NULL,
                username TEXT NOT NULL,
                platform TEXT NOT NULL,
                deliverable_type TEXT NOT NULL,
                followers INTEGER,
                tier TEXT NOT NULL,
                persona TEXT NOT NULL DEFAULT 'Uncategorized',
                phase TEXT NOT NULL DEFAULT 'Unassigned',
                post_date TEXT,
                link_post TEXT NOT NULL DEFAULT '',
                normalized_url TEXT NOT NULL DEFAULT '',
                rate_idr REAL NOT NULL DEFAULT 0,
                actual_views INTEGER,
                boosted_views INTEGER NOT NULL DEFAULT 0,
                likes INTEGER,
                comments INTEGER,
                shares INTEGER,
                saves INTEGER,
                metrics_status TEXT NOT NULL DEFAULT 'complete',
                metric_source TEXT NOT NULL DEFAULT '',
                remarks TEXT NOT NULL DEFAULT '',
                last_updated_utc TEXT
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_campaign_url
                ON campaign_deliverables (campaign_id, normalized_url)
                WHERE normalized_url <> '';

            CREATE INDEX IF NOT EXISTS idx_campaigns_expires_at
                ON campaign_folders (expires_at);

            CREATE TABLE IF NOT EXISTS retention_audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                purged_campaigns_count INTEGER NOT NULL,
                purged_campaign_ids TEXT NOT NULL,
                executed_at_utc TEXT NOT NULL
            );
            """
        )
    return path


@contextmanager
def db_session(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    path = db_path or get_db_path()
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
