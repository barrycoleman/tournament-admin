"""Setting a role's password, shared by Settings › Passwords
(`PATCH /api/auth/passwords/{role}`) and `tm reset-admin-password`."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server.auth import encrypt_password, get_password_encryption_key, hash_password
from tournament_server.db import utc_now
from tournament_server.models.auth_session import AuthSession
from tournament_server.models.role_credential import RoleCredential


def set_role_password(db: Session, role: str, password: str) -> int:
    """Sets `role`'s password (the hash sign-in checks and the reversible copy
    Settings reveals), signs out every session of that role, commits, and
    returns how many sessions were signed out. Raises LookupError when the
    role has no credential (no event set up yet)."""
    # get_password_encryption_key() commits on its own the first time it
    # lazily creates the key row -- called before anything below is staged,
    # so that internal commit can never split these updates across two
    # transactions.
    key = get_password_encryption_key(db)
    credential = db.execute(
        select(RoleCredential).where(RoleCredential.role == role)
    ).scalars().first()
    if credential is None:
        raise LookupError(role)
    credential.password_hash = hash_password(password)
    credential.password_encrypted = encrypt_password(password, key)
    now = utc_now()
    active_sessions = db.execute(
        select(AuthSession).where(AuthSession.role == role, AuthSession.revoked_at.is_(None))
    ).scalars().all()
    for session_row in active_sessions:
        session_row.revoked_at = now
    db.commit()
    return len(active_sessions)
