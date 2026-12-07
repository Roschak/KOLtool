from __future__ import annotations

import argparse
import os
import secrets
from pathlib import Path

from app.auth import register_user
from app.db import db_session, get_db_path, init_db
from app.env_loader import load_env_file


def seed_two_accounts(
    email_1: str,
    password_1: str,
    email_2: str,
    password_2: str,
    superadmin_email: str | None = None,
    superadmin_password: str | None = None,
    db_path: Path | None = None,
) -> list[dict[str, str]]:
    """
    Provisions 1 Superadmin account (if supplied) and 2 independent agency accounts,
    each allowing up to 3 concurrent active devices.
    """
    resolved = init_db(db_path or get_db_path())
    specs: list[tuple[str, str, str]] = []
    if superadmin_email and superadmin_password:
        specs.append((superadmin_email, superadmin_password, "superadmin"))
    specs.extend(
        [
            (email_1, password_1, "agency"),
            (email_2, password_2, "agency"),
        ]
    )

    created: list[dict[str, str]] = []
    for email, password, role in specs:
        clean_email = email.strip().lower()
        with db_session(resolved) as conn:
            existing = conn.execute(
                "SELECT id, email, role FROM users WHERE email = ?",
                (clean_email,),
            ).fetchone()
        if existing:
            created.append(
                {
                    "user_id": str(existing["id"]),
                    "email": str(existing["email"]),
                    "role": str(existing["role"]),
                    "status": "already_exists",
                }
            )
        else:
            res = register_user(clean_email, password, role=role, db_path=resolved)
            created.append({**res, "status": "created"})
    return created


def main() -> None:
    load_env_file()
    parser = argparse.ArgumentParser(
        description="Seed 1 Superadmin + 2 Agency accounts (max 3 devices each)."
    )
    parser.add_argument(
        "--admin-email",
        default=os.environ.get("KOL_SUPERADMIN_EMAIL", "superadmin@kolpulse.local"),
    )
    parser.add_argument(
        "--admin-pass",
        default=os.environ.get("KOL_SUPERADMIN_PASSWORD", ""),
    )
    parser.add_argument("--email1", default=os.environ.get("KOL_ACC1_EMAIL", "team1@kolpulse.local"))
    parser.add_argument("--pass1", default=os.environ.get("KOL_ACC1_PASSWORD", ""))
    parser.add_argument("--email2", default=os.environ.get("KOL_ACC2_EMAIL", "team2@kolpulse.local"))
    parser.add_argument("--pass2", default=os.environ.get("KOL_ACC2_PASSWORD", ""))
    args = parser.parse_args()

    pa = args.admin_pass or secrets.token_urlsafe(14)
    p1 = args.pass1 or secrets.token_urlsafe(12)
    p2 = args.pass2 or secrets.token_urlsafe(12)

    results = seed_two_accounts(
        args.email1,
        p1,
        args.email2,
        p2,
        superadmin_email=args.admin_email,
        superadmin_password=pa,
    )
    print("Provisioned accounts (max 3 devices per account):")
    for info, pwd in zip(results, [pa, p1, p2]):
        shown_pwd = pwd if info["status"] == "created" else "(existing password unchanged)"
        print(
            f"  [{info['role'].upper()}] email={info['email']} | status={info['status']} | password={shown_pwd}"
        )


if __name__ == "__main__":
    main()
