#!/usr/bin/env python3
"""Export a verified uv lock for pip, or check the installed Python environment."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_LOCK = ROOT / "uv.lock"
PIN = re.compile(r"^(?P<name>[A-Za-z0-9][A-Za-z0-9._-]*)==(?P<version>[^\s]+)$")


class LockError(RuntimeError):
    """Raised when the lock contract is incomplete or inconsistent."""


def normalized_name(value: str) -> str:
    return re.sub(r"[-_.]+", "-", value).casefold()


def parse_requirements(lines: list[str], *, source: str) -> dict[str, tuple[str, str]]:
    parsed: dict[str, tuple[str, str]] = {}
    for line_number, raw_line in enumerate(lines, start=1):
        line = raw_line.strip()
        if not line:
            continue
        match = PIN.fullmatch(line)
        if not match:
            raise LockError(f"{source}:{line_number} is not an exact name==version pin")
        name = match.group("name")
        version = match.group("version")
        key = normalized_name(name)
        if key in parsed:
            raise LockError(f"{source}:{line_number} duplicates {name}")
        parsed[key] = (key, version)
    if not parsed:
        raise LockError(f"{source} contains no dependency pins")
    return parsed


def declared_requirements() -> dict[str, tuple[str, str]]:
    configuration = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    requirement_lines = [
        *configuration["dependency-groups"]["build"],
        *configuration["project"]["dependencies"],
        *configuration["project"]["optional-dependencies"]["dev"],
    ]
    build_names = {
        normalized_name(item.split("==")[0]) for item in configuration["dependency-groups"]["build"]
    }
    for requirement in configuration["build-system"]["requires"]:
        if normalized_name(requirement.split(">=")[0]) not in build_names:
            raise LockError("missing build dependency pin")
    parsed: dict[str, tuple[str, str]] = {}
    for requirement in requirement_lines:
        match = PIN.fullmatch(requirement)
        if not match:
            raise LockError(f"pyproject.toml dependency is not exactly pinned: {requirement}")
        name = match.group("name")
        key = normalized_name(name)
        if key in parsed and parsed[key][1] != match.group("version"):
            raise LockError(f"pyproject.toml declares conflicting pins for {name}")
        parsed[key] = (name, match.group("version"))
    return parsed


def export_lock(path: Path, *, hashes: bool) -> str:
    lock = tomllib.loads(path.read_text(encoding="utf-8"))
    for package in lock["package"]:
        if package["name"] == "breachgazette" and package["source"] == {"editable": "."}:
            continue
        if package["source"] != {"registry": "https://pypi.org/simple"}:
            raise LockError("only PyPI packages may appear in the third-party lock")
    return run(
        [
            "uv",
            "export",
            "--offline",
            "--locked",
            "--no-build",
            "--no-emit-project",
            "--extra",
            "dev",
            "--group",
            "build",
            "--no-header",
            "--no-annotate",
            "--python",
            sys.executable,
            *([] if hashes else ["--no-hashes"]),
        ]
    )


def validate_lock(path: Path) -> dict[str, tuple[str, str]]:
    from packaging.requirements import Requirement

    exported = export_lock(path, hashes=False)
    active = []
    for line in exported.splitlines():
        requirement = Requirement(line)
        if not requirement.marker or requirement.marker.evaluate():
            active.append(line.split(";")[0].strip())
    locked = parse_requirements(active, source=str(path))
    missing_or_changed = [
        f"{name}=={version}"
        for key, (name, version) in declared_requirements().items()
        if key not in locked or locked[key][1] != version
    ]
    if missing_or_changed:
        raise LockError(
            "lock does not match declared direct dependencies: "
            + ", ".join(sorted(missing_or_changed, key=str.casefold))
        )
    return locked


def run(command: list[str], *, environment: dict[str, str] | None = None) -> str:
    result = subprocess.run(
        command,
        cwd=ROOT,
        env=environment,
        check=True,
        text=True,
        stdout=subprocess.PIPE,
    )
    return result.stdout


def frozen_requirements(python: Path, *, environment: dict[str, str] | None = None) -> str:
    configuration = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    project_name = configuration["project"]["name"]
    command_environment = (environment or os.environ).copy()
    command_environment.setdefault("PIP_DISABLE_PIP_VERSION_CHECK", "1")
    command_environment.setdefault("PIP_NO_CACHE_DIR", "1")
    output = run(
        [str(python), "-m", "pip", "freeze", "--all", "--exclude", project_name],
        environment=command_environment,
    )
    pins = parse_requirements(output.splitlines(), source="installed environment")
    ordered = sorted(pins.values(), key=lambda item: item[0].casefold())
    return "".join(f"{name}=={version}\n" for name, version in ordered)


def check_installed(path: Path) -> None:
    locked = validate_lock(path)
    installed_text = frozen_requirements(Path(sys.executable))
    installed = parse_requirements(
        installed_text.splitlines(),
        source=f"installed environment ({sys.executable})",
    )
    if installed != locked:
        missing = sorted(set(locked) - set(installed))
        unexpected = sorted(set(installed) - set(locked))
        changed = sorted(
            key for key in set(locked) & set(installed) if locked[key][1] != installed[key][1]
        )
        details = []
        if missing:
            details.append(f"missing: {', '.join(missing)}")
        if unexpected:
            details.append(f"unexpected: {', '.join(unexpected)}")
        if changed:
            details.append(f"version mismatch: {', '.join(changed)}")
        raise LockError("installed environment differs from lock; " + "; ".join(details))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check-installed", action="store_true")
    mode.add_argument("--export", type=Path, help="write third-party pins with hashes")
    arguments = parser.parse_args()
    try:
        if arguments.check_installed:
            check_installed(DEFAULT_LOCK)
        else:
            declared_requirements()
            requirements = export_lock(DEFAULT_LOCK, hashes=True)
            arguments.export.write_text(requirements, encoding="utf-8")
    except (LockError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"error: {error}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
