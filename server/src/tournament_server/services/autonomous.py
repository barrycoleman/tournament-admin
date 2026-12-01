"""Reads a game plugin's autonomous declaration.

A head-to-head game may declare, in match_format(), an "autonomous" dict naming
the scoresheet field that holds the match's autonomous winner (winner_field, a
match-scope enum with red, blue and tie options) and the field that holds each
alliance's autonomous win point (win_point_field, an alliance-scope boolean).
Either key may be left out.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from tournament_server.plugin_registry.loader import LoadedPlugin


@dataclass(frozen=True)
class AutonomousConfig:
    winner_field: str | None
    win_point_field: str | None


def config(plugin: "LoadedPlugin") -> AutonomousConfig | None:
    declared = plugin.module.match_format().get("autonomous")
    if not isinstance(declared, dict):
        return None
    winner = declared.get("winner_field")
    win_point = declared.get("win_point_field")
    return AutonomousConfig(
        winner_field=winner if isinstance(winner, str) else None,
        win_point_field=win_point if isinstance(win_point, str) else None,
    )


def match_field_names(plugin: "LoadedPlugin") -> list[str]:
    """Names of the match-scope scoresheet fields, in schema order."""
    return [f["name"] for f in plugin.module.scoresheet_schema() if f.get("scope") == "match"]
