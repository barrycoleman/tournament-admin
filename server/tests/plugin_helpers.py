from __future__ import annotations

import io
import zipfile
from pathlib import Path


def zip_fixture_plugin(fixture_dir: Path) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        for path in fixture_dir.rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts:
                zf.write(path, arcname=path.relative_to(fixture_dir))
    return buffer.getvalue()


FIXTURE_EXAMPLE_GAME = Path(__file__).parent / "fixtures" / "plugins" / "games" / "example-game"


def make_plugin(tmp_path: Path, extra_source: str = ""):
    """Load a copy of the example-game fixture with `extra_source` appended
    to its plugin.py, so a test can add or override a function."""
    import shutil

    from tournament_server.plugin_registry.loader import GAME_PLUGIN_KIND, load_plugin

    folder = tmp_path / "variant-game"
    shutil.copytree(FIXTURE_EXAMPLE_GAME, folder, ignore=shutil.ignore_patterns("__pycache__"))
    with (folder / "plugin.py").open("a") as handle:
        handle.write("\n\n" + extra_source + "\n")
    return load_plugin(folder, GAME_PLUGIN_KIND)
