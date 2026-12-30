"""Validate manifest, ad rules, project layout and the release archive."""

from __future__ import annotations

import json
import sys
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


def expected_archive_files() -> list[str]:
    files: list[str] = []
    for top in INCLUDE_TOP:
        path = ROOT / top
        candidates = [path] if path.is_file() else sorted(path.rglob("*"))
        for candidate in candidates:
            if not candidate.is_file():
                continue
            rel = candidate.relative_to(ROOT)
            if any(part in EXCLUDED_DIRS for part in rel.parts):
                continue
            if rel.name in EXCLUDED_NAMES or rel.suffix in EXCLUDED_SUFFIXES:
                continue
            files.append(rel.as_posix())
    return sorted(files)


def validate_manifest_and_rules() -> tuple[dict, int]:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["manifest_version"] == 3
    assert manifest["version"], "manifest version is required"

    required_paths = [
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        manifest["declarative_net_request"]["rule_resources"][0]["path"],
        *manifest["icons"].values(),
        *(js for script in manifest["content_scripts"] for js in script["js"]),
    ]
    for rel in required_paths:
        assert (ROOT / rel).is_file(), f"manifest references missing file: {rel}"

    rules = json.loads((ROOT / "rules" / "ad_rules.json").read_text(encoding="utf-8"))
    ids = [rule["id"] for rule in rules]
    assert len(ids) == len(set(ids)), "duplicate rule ids"
    assert all(1 <= rule_id <= 2**31 - 1 for rule_id in ids)
    domains = []
    for rule in rules:
        assert rule["action"]["type"] == "block"
        url_filter = rule["condition"]["urlFilter"]
        assert url_filter.startswith("||") and url_filter.endswith("^"), url_filter
        domains.append(url_filter[2:-1])
    assert len(domains) == len(set(domains)), "duplicate ad domains"

    for rel in ("README.md", "docs/popup-preview.png", "docs/validation-report.md", "tests/README.md"):
        assert (ROOT / rel).is_file(), f"missing project file: {rel}"

    return manifest, len(rules)


def validate_archive(manifest: dict) -> int:
    zip_path = ROOT / "release" / f"edge-popup-guard-{manifest['version']}.zip"
    assert zip_path.is_file(), f"missing archive: {zip_path.relative_to(ROOT)} (run tools/build_zip.py)"

    expected = expected_archive_files()
    with zipfile.ZipFile(zip_path) as archive:
        assert archive.testzip() is None, "zip CRC check failed"
        names = [name for name in archive.namelist() if not name.endswith("/")]
        assert "manifest.json" in names, "manifest.json must be at archive root"
        assert not any(name.startswith("release/") for name in names), "archive must not contain release/"
        assert sorted(names) == expected, (
            "archive is out of date; rebuild with tools/build_zip.py\n"
            f"  only in archive: {sorted(set(names) - set(expected))}\n"
            f"  only on disk:    {sorted(set(expected) - set(names))}"
        )
        for name in names:
            assert archive.read(name) == (ROOT / name).read_bytes(), f"archive bytes differ: {name}"
    return len(names)


def main() -> None:
    manifest, rule_count = validate_manifest_and_rules()
    count = validate_archive(manifest)
    print(f"OK: manifest v{manifest['version']}, {rule_count} ad rules, archive has {count} files")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(f"VALIDATION FAILED: {error}", file=sys.stderr)
        raise SystemExit(1)
