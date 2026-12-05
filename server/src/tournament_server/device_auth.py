from __future__ import annotations

from fastapi import Depends, HTTPException

from tournament_server.auth import Caller, get_caller
from tournament_server.services.devices import SCORING_ROLES

# Who an admin's action is attributed to (an admin needs no device).
ADMIN_DEVICE_NAME = "Admin"


def require_paired_scoring_device(caller: Caller = Depends(get_caller)) -> str | None:
    """Scores and skills attempts come from a paired scorer or referee device,
    or from an admin (who needs no device). Returns the device's name for
    attribution, or None for an admin."""
    if caller.role == "admin":
        return None
    if caller.role not in SCORING_ROLES:
        raise HTTPException(status_code=403, detail="This role cannot perform this operation")
    if caller.device_id is None:
        raise HTTPException(status_code=403, detail="Only a paired device can submit scores.")
    return caller.device_name


def require_inspection_actor(caller: Caller = Depends(get_caller)) -> str:
    """Inspections are saved by an admin or a paired inspector device.
    Returns the name the save is attributed to."""
    if caller.role == "admin":
        return ADMIN_DEVICE_NAME
    if caller.role != "inspector" or caller.device_id is None:
        raise HTTPException(status_code=403, detail="This role cannot perform this operation")
    return caller.device_name or ""


def require_field_actor(caller: Caller = Depends(get_caller)) -> str:
    """Field actions come from an admin or a paired scorer or referee
    device. Returns the name the action is attributed to."""
    name = require_paired_scoring_device(caller)
    return ADMIN_DEVICE_NAME if name is None else name
