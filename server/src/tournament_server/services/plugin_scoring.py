"""Calls a game plugin's calculate_score with the side it is scoring.

A plugin may declare calculate_score(sheet) or calculate_score(sheet, alliance),
where alliance is the station: "red", "blue", or "solo" for a score-chase
finals run. One-argument plugins keep working unchanged.
"""
from __future__ import annotations

import inspect
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Callable

if TYPE_CHECKING:
    from tournament_server.plugin_registry.loader import LoadedPlugin


@lru_cache(maxsize=256)
def _takes_station(fn: Callable[..., Any]) -> bool:
    try:
        parameters = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return False
    if any(p.kind is inspect.Parameter.VAR_POSITIONAL for p in parameters):
        return True
    positional = [
        p
        for p in parameters
        if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    ]
    return len(positional) >= 2


def takes_station(fn: Callable[..., Any]) -> bool:
    """True when the function accepts a second positional parameter (the station)."""
    return _takes_station(fn)


def calculate_score(plugin: "LoadedPlugin", data: dict, station: str) -> int:
    fn = plugin.module.calculate_score
    result = fn(data, station) if takes_station(fn) else fn(data)
    return int(result)
