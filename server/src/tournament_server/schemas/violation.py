from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator

from tournament_server.services.violation_types import MAX_LABEL_LENGTH, MAX_THRESHOLD, MIN_THRESHOLD


def _clean_label(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value or len(value) > MAX_LABEL_LENGTH:
        raise ValueError(f"label must be 1 to {MAX_LABEL_LENGTH} characters")
    return value


class ViolationTypeRead(BaseModel):
    id: int
    label: str
    threshold: int
    source: str
    archived: bool


class ViolationTypeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    threshold: int = Field(default=3, ge=MIN_THRESHOLD, le=MAX_THRESHOLD)

    _label = field_validator("label")(_clean_label)


class ViolationTypeUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str | None = None
    threshold: int | None = Field(default=None, ge=MIN_THRESHOLD, le=MAX_THRESHOLD)
    archived: bool | None = None

    _label = field_validator("label")(_clean_label)
