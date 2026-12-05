from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select

from auth_helpers import TEST_PASSWORD
from device_helpers import paired_device
from tournament_server.auth import PASSWORD_ROLES, ROLES, Caller
from tournament_server.device_auth import require_field_actor, require_inspection_actor
from tournament_server.models.role_credential import RoleCredential
from tournament_server.services.devices import PAIRABLE_ROLES
from tournament_server.services.role_credentials import backfill_role_credentials


def test_inspector_is_a_pairable_role_without_a_password():
    assert "inspector" in ROLES
    assert "inspector" in PAIRABLE_ROLES
    assert "inspector" not in PASSWORD_ROLES
    assert set(PASSWORD_ROLES) == set(ROLES) - {"inspector"}


def test_inspector_pairs_and_cannot_password_login(client):
    client.post("/api/event", json={"name": "League"})
    device = paired_device(client, role="inspector", name="Inspection 1")
    assert client.get("/api/event", headers=device["headers"]).status_code == 200

    raw = TestClient(client.app)
    login = raw.post("/api/auth/login", json={"role": "inspector", "password": TEST_PASSWORD})
    assert login.status_code == 422
    assert login.json()["detail"] == "Unknown role: 'inspector'"

    db = client.app.state.session_factory()
    try:
        roles = set(db.execute(select(RoleCredential.role)).scalars().all())
    finally:
        db.close()
    assert "inspector" not in roles
    assert roles == set(PASSWORD_ROLES)


def test_backfill_does_not_add_an_inspector_credential(client):
    client.post("/api/event", json={"name": "League"})
    db = client.app.state.session_factory()
    try:
        backfill_role_credentials(db)
        db.commit()
        roles = set(db.execute(select(RoleCredential.role)).scalars().all())
    finally:
        db.close()
    assert "inspector" not in roles


def test_inspector_password_routes_are_unknown(client):
    client.post("/api/event", json={"name": "League"})
    assert client.get("/api/auth/passwords/inspector").status_code == 422
    assert client.patch("/api/auth/passwords/inspector", json={"password": "abcdefgh"}).status_code == 422


def test_inspection_actor():
    assert require_inspection_actor(Caller(role="admin")) == "Admin"
    assert require_inspection_actor(Caller(role="inspector", device_id=3, device_name="Insp")) == "Insp"
    for caller in (
        Caller(role="inspector"),  # no device
        Caller(role="scorer", device_id=1, device_name="S"),
        Caller(role="front_desk"),
    ):
        with pytest.raises(HTTPException) as refused:
            require_inspection_actor(caller)
        assert refused.value.status_code == 403
        assert refused.value.detail == "This role cannot perform this operation"


def test_field_actor():
    assert require_field_actor(Caller(role="admin")) == "Admin"
    assert require_field_actor(Caller(role="referee", device_id=2, device_name="Ref 1")) == "Ref 1"
    assert require_field_actor(Caller(role="scorer", device_id=1, device_name="Field 1")) == "Field 1"
    with pytest.raises(HTTPException) as no_device:
        require_field_actor(Caller(role="scorer"))
    assert no_device.value.detail == "Only a paired device can submit scores."
    with pytest.raises(HTTPException) as wrong_role:
        require_field_actor(Caller(role="inspector", device_id=3, device_name="Insp"))
    assert wrong_role.value.status_code == 403
