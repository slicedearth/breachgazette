# Dependency policy

Python has a 3.12 compatibility floor and a fully resolved `uv.lock`.
The editable project install uses `--no-deps --no-build-isolation`. npm uses a committed lockfile
and `npm ci --ignore-scripts --no-audit` in automation. A separate, explicit
audit step keeps the vulnerability gate fail-closed without repeating the same
registry request during installation.

Automation selects the npm release declared in `site/package.json` before
installing site dependencies. The package manager is installed in the runner's
temporary directory without requiring a global installation.

Run `uv lock` after a change to `pyproject.toml`. Runtime, development and
build groups use exact pins. The build backend declares compatibility floors
separately. CI exports the locked third-party packages offline, installs
wheels with required hashes and checks the installation with
`.venv/bin/python scripts/lock_python.py --check-installed`. Do not commit a
second requirements file.

Dependencies are selected for a concrete source, validation, document parsing,
testing, or static-build need. Runtime services, production databases,
telemetry libraries, remote fonts, and generic scraping frameworks are
excluded.

CI runs `pip-audit` on the hashed export and `npm audit --audit-level=high`.
Any Python audit finding or high or critical npm finding blocks release.
Lock updates require the full deterministic test, static build, browser, and
public-output audit suite.

Cross-browser CI uses the official Playwright container pinned by immutable
digest. Its image tag must match the exact `@playwright/test` version; a
security test enforces that pairing whenever the dependency changes.
Keep Playwright updates separate from routine site updates. The scoped SVGO
overrides select fixed selector and DOM packages for 4.1.0 only.

## Automatic merges

Dependabot checks Python (including transitive packages), npm and Actions weekly.
Security updates are grouped separately. Run **Dependency maintenance** manually
for a read-only review.
To enable merges, set the repository variable `BREACHGAZETTE_AUTO_MERGE=true`.
Scheduled reviews run every six hours and merge at most one PR. Merges stop
when scheduled collection is paused. Set the variable to `false` to disable
merges independently, or add a `do-not-merge` label to hold one PR.

Keep strict required checks and squash merging enabled on protected `main`.
Only a single verified Dependabot commit directly on current main qualifies.
The reviewer reads manifest and lock files as data. It accepts same-major
version increases to existing packages. Major versions, new or removed
packages, browser pins, workflow changes, review objections and nonstandard
labels need human review. Both CI and standalone CodeQL must report clean
analyses for the base and the PR merge revision. All head checks must pass.

The scheduled job repeats the checks and uses the built-in Actions token to
squash only the verified head. GitHub suppresses the normal push trigger for
that token. A `dependency-merged` repository event starts full CI and standalone
CodeQL on main. CI verifies the actor, merged PR and exact main revision.
The usual publication checks still apply. No additional App, personal token
or branch protection bypass is required.

If a merge succeeds but dispatch fails, check the recorded merge SHA against
main before taking further action. A manual CI run cannot authorise publication.
The next normal reviewed push to main restores the standard push checks.
