from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from .db import utc_iso
from .repository import Repository, get_repository

RETENTION_CHECK_INTERVAL_SECONDS = 6 * 60 * 60  # every 6 hours


def run_retention_cleanup(
    db_path: Path | None = None,
    now_iso: str | None = None,
    repo: Repository | None = None,
) -> dict[str, Any]:
    """
    Deletes campaign folders whose 90-day (3-month) retention period has expired,
    along with their cascaded deliverables, and records an audit log.
    """
    store = repo or get_repository(db_path=db_path)
    cutoff = now_iso or utc_iso()
    return store.run_retention_cleanup(cutoff)


async def retention_worker_loop(
    stop_event: asyncio.Event,
    db_path: Path | None = None,
    repo: Repository | None = None,
) -> None:
    """
    Background worker loop running on startup and periodically every 6 hours.
    """
    while not stop_event.is_set():
        try:
            run_retention_cleanup(db_path=db_path, repo=repo)
        except Exception:
            pass
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=RETENTION_CHECK_INTERVAL_SECONDS)
        except asyncio.TimeoutError:
            continue
