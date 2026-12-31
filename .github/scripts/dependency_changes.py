"""Compare untrusted dependency files as data, without installing or importing them."""

import json
import re
import sys
import tomllib
from pathlib import Path

SITE = ("site/package.json", "site/package-lock.json")
PYTHON = ("pyproject.toml", "uv.lock")
BROWSER = {"@playwright/test", "playwright", "playwright-core"}


def require(condition):
    if not condition:
        raise ValueError("requires manual review")


def changed(before, after):
    """Only stable, same-major advances to existing packages are eligible."""
    require(before.keys() == after.keys())
    updates = []
    for name, old in before.items():
        new = after[name]
        if old == new:
            continue
        require(name not in BROWSER)
        for version in (old, new):
            require(re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", version))
        left, right = (tuple(map(int, version.split("."))) for version in (old, new))
        require(left[0] == right[0] and right > left)
        updates.append(name)
    return updates


def npm_versions(manifest, lock):
    package, tree = json.loads(manifest), json.loads(lock)
    direct = package.pop("devDependencies")
    packages = tree.pop("packages")
    root = packages.pop("")
    require(root.pop("devDependencies") == direct)
    versions = {}
    for path, entry in packages.items():
        require(path.startswith("node_modules/") and not entry.get("link"))
        require(entry["resolved"].startswith("https://registry.npmjs.org/"))
        require(entry["integrity"].startswith("sha512-"))
        versions[path] = entry["version"]
    require(all(versions[f"node_modules/{name}"] == version for name, version in direct.items()))
    return (package, tree, root), direct, versions


def python_versions(manifest, lock):
    package, tree = tomllib.loads(manifest), tomllib.loads(lock)
    project = package["project"]
    groups = [
        project.pop("dependencies"),
        project["optional-dependencies"].pop("dev"),
        package["dependency-groups"].pop("build"),
    ]
    direct = {}
    for group, items in enumerate(groups):
        for item in items:
            name, version = item.split("==")
            require((group, name) not in direct)
            direct[group, name] = version
    versions = {}
    roots = 0
    for entry in tree.pop("package"):
        name, source = entry["name"], entry["source"]
        if name == "breachgazette":
            require(source == {"editable": "."} and entry["version"] == project["version"])
            roots += 1
            continue
        require(source == {"registry": "https://pypi.org/simple"} and name not in versions)
        for artifact in entry.get("wheels", []) + ([entry["sdist"]] if "sdist" in entry else []):
            require(artifact["url"].startswith("https://files.pythonhosted.org/packages/"))
            require(re.fullmatch(r"sha256:[0-9a-f]{64}", artifact["hash"]))
        versions[name] = entry["version"]
    require(roots == 1)
    for (_, name), version in direct.items():
        require(versions[re.sub(r"[-_.]+", "-", name.lower())] == version)
    return (package, tree), direct, versions


def verify(files, read):
    paths, parse = (SITE, npm_versions) if SITE[1] in files else (PYTHON, python_versions)
    require(paths[1] in files and set(files).issubset(paths))
    before = [read(path) for path in paths]
    old_meta, old_direct, old_lock = parse(*before)
    new_meta, new_direct, new_lock = parse(
        *(files.get(path, content) for path, content in zip(paths, before, strict=True))
    )
    require(old_meta == new_meta)
    updated = changed(old_direct, new_direct)
    require(bool(updated) == (paths[0] in files))
    for key in changed(old_lock, new_lock):
        require(key.split("node_modules/")[-1] not in BROWSER)
    require(old_lock != new_lock)


if __name__ == "__main__":
    try:
        verify(json.load(sys.stdin), lambda path: Path(path).read_text(encoding="utf-8"))
    except (KeyError, ValueError, TypeError, AttributeError, IndexError):
        sys.exit(1)
