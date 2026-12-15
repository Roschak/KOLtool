from __future__ import annotations

import os
from pathlib import Path


def load_env_file(env_path: Path | None = None) -> None:
    """
    Lightweight zero-dependency .env loader.
    Existing OS environment variables always take precedence.
    """
    target = env_path or (Path(__file__).resolve().parent.parent / ".env")
    if not target.exists():
        return

    for raw_line in target.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        clean_key = key.strip()
        clean_val = value.strip().strip('"').strip("'")
        if clean_key and clean_key not in os.environ:
            os.environ[clean_key] = clean_val
