from __future__ import annotations

import asyncio
import json
from pathlib import Path

from .db import db_session, utc_iso

RETENTION_CHECK_INTERVAL_SECONDS = 6 * 60 * 60  # every 6 hours


def run_retention_cleanup(db_path: Path | None = None, now_iso: str | None = None) -> dict[str, object]:
    """
    Deletes campaign folders whose 90-day (3-month) retention period has expired,
    along with their cascaded deliverables, and records an audit log.
    """
    cutoff = now_iso or utc_iso()
    with db_session(db_path) as conn:
        expired_rows = conn.execute(
            "SELECT id, name FROM campaign_folders WHERE expires_at <= ?",
            (cutoff,),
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
            (len(expired_ids), json.dumps(expired_ids), cutoff),
        )

    return {
        "purged_count": len(expired_ids),
        "purged_campaign_ids": expired_ids,
        "executed_at_utc": cutoff,
    }


async def retention_worker_loop(stop_event: asyncio.Event, db_path: Path | None = None) -> None:
    """
    Background worker loop running on startup and periodically every 6 hours.
    """
    while not stop_event.is_set():
        try:
            run_retention_cleanup(db_path=db_path)
        except Exception:
            # Keep worker alive across transient DB locks
            pass
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=RETENTION_CHECK_INTERVAL_SECONDS)
        except asyncio.TimeoutError:
            continue
