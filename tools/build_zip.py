"""Build the release archive from the project folder.

The archive contains the extension runtime, documentation, demo, tools and
tests, with manifest.json at its root. The release/ folder itself is excluded
so the archive can live inside the project without including itself.
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
INCLUDE_TOP = (
    "manifest.json",
    "README.md",
    ".gitignore",
    "src",
    "rules",
    "icons",
    "demo",
    "docs",
    "tools",
    "tests",
)
EXCLUDED_DIRS = {"__pycache__", "_metadata", ".git"}
EXCLUDED_NAMES = {".DS_Store", "Thumbs.db"}
EXCLUDED_SUFFIXES = {".pyc", ".pyo"}


def iter_included_files() -> list[tuple[Path, str]]:
    files: list[tuple[Path, str]] = []
    for top in INCLUDE_TOP:
        path = ROOT / top
        if not path.exists():
            raise FileNotFoundError(f"missing project entry: {top}")
        candidates = [path] if path.is_file() else sorted(path.rglob("*"))
        for candidate in candidates:
            if not candidate.is_file():
                continue
            rel = candidate.relative_to(ROOT)
            if any(part in EXCLUDED_DIRS for part in rel.parts):
                continue
            if rel.name in EXCLUDED_NAMES or rel.suffix in EXCLUDED_SUFFIXES:
                continue
            files.append((candidate, rel.as_posix()))
    files.sort(key=lambda item: item[1])
    return files


def main() -> None:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    release_dir = ROOT / "release"
    release_dir.mkdir(parents=True, exist_ok=True)
    out = release_dir / f"edge-popup-guard-{version}.zip"
    tmp = out.with_suffix(out.suffix + ".tmp")

    files = iter_included_files()
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for file_path, relative in files:
            archive.write(file_path, relative)
    tmp.replace(out)

    with zipfile.ZipFile(out) as archive:
        assert archive.testzip() is None, "zip CRC check failed"
        names = archive.namelist()
        assert "manifest.json" in names, "manifest.json must be at archive root"
        assert not any(name.startswith("release/") for name in names), "release folder must not be inside the archive"

    print(f"Wrote {out.relative_to(ROOT)} ({len(files)} files, {out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
