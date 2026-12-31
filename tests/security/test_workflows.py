from __future__ import annotations

import json
import re
from pathlib import Path

import yaml

WORKFLOW_ROOT = Path(__file__).resolve().parents[2] / ".github" / "workflows"
SHA_PIN = re.compile(r"^\s*uses:\s+[^@\s]+@[0-9a-f]{40}(?:\s+#.*)?$")
LOCAL_WORKFLOW = re.compile(r"^\s*uses:\s+\./\.github/workflows/[a-z0-9-]+\.yml$")


def test_every_external_action_is_pinned_and_local_workflows_are_repository_relative() -> None:
    action_references = [
        line
        for workflow in WORKFLOW_ROOT.glob("*.yml")
        for line in workflow.read_text(encoding="utf-8").splitlines()
        if line.lstrip().startswith("uses:")
    ]
    assert action_references
    assert all(SHA_PIN.match(line) or LOCAL_WORKFLOW.match(line) for line in action_references)


def test_site_install_jobs_select_the_declared_package_manager_first() -> None:
    package = json.loads(
        (WORKFLOW_ROOT.parents[1] / "site" / "package.json").read_text(encoding="utf-8")
    )
    assert re.fullmatch(r"npm@\d+\.\d+\.\d+", package["packageManager"])
    checked_jobs = 0
    for filename in ("ci.yml", "netlify.yml"):
        workflow = yaml.safe_load((WORKFLOW_ROOT / filename).read_text(encoding="utf-8"))
        for job in workflow["jobs"].values():
            steps = job.get("steps", [])
            for index, step in enumerate(steps):
                if "npm ci " not in step.get("run", ""):
                    continue
                selectors = [
                    earlier
                    for earlier in steps[:index]
                    if earlier.get("name") == "Select pinned package manager"
                ]
                assert len(selectors) == 1
                selector = selectors[0]["run"]
                assert "require('./site/package.json').packageManager" in selector
                assert 'npm install --prefix "$RUNNER_TEMP/npm-runtime"' in selector
                assert '--ignore-scripts --no-audit --no-fund "$package_manager"' in selector
                assert '"$RUNNER_TEMP/npm-runtime/node_modules/.bin" >> "$GITHUB_PATH"' in selector
                checked_jobs += 1
    assert checked_jobs == 3


def test_dependency_maintenance_keeps_write_access_separate_from_pr_code() -> None:
    text = (WORKFLOW_ROOT / "dependency-maintenance.yml").read_text()
    workflow = yaml.safe_load(text)
    assert set(workflow[True]) == {"schedule", "workflow_dispatch"}
    assert "secrets." not in text
    assert "BREACHGAZETTE_AUTO_MERGE == 'true'" in text
    assert "BREACHGAZETTE_SCHEDULE_ENABLED == 'true'" in text
    review = workflow["jobs"]["review"]
    merge = workflow["jobs"]["merge"]
    assert merge["needs"] == "review"
    assert "github.event_name == 'schedule'" in merge["if"]
    assert all(level == "read" for level in review["permissions"].values())
    assert [k for k, v in merge["permissions"].items() if v == "write"] == ["contents"]
    for job in (review, merge):
        checkout = job["steps"][0]
        assert checkout["uses"].startswith("actions/checkout@")
        assert checkout["with"] == {"ref": "${{ github.sha }}", "persist-credentials": False}
        assert not any("uses" in step for step in job["steps"][1:])
        commands = [line for step in job["steps"][1:] for line in step["run"].splitlines()]
        assert commands[:2] == [
            "node .github/scripts/publication-policy.mjs",
            "node .github/scripts/dependabot.mjs",
        ]
    final = merge["steps"][-1]
    assert "steps.confirm.outputs.sha == needs.review.outputs.sha" in final["if"]
    assert "steps.confirm.outputs.number == needs.review.outputs.number" in final["if"]
    assert final["run"] == "node .github/scripts/dependency-merge.mjs merge"
    for file in ("ci.yml", "codeql.yml"):
        triggers = yaml.safe_load((WORKFLOW_ROOT / file).read_text())[True]
        assert triggers["repository_dispatch"]["types"] == ["dependency-merged"]
    ci = (WORKFLOW_ROOT / "ci.yml").read_text()
    assert "node .github/scripts/dependency-merge.mjs verify" in ci


def test_every_python_install_uses_the_same_hashed_lock() -> None:
    installs = []
    for file in WORKFLOW_ROOT.glob("*.yml"):
        text = file.read_text()
        if "pip install --no-deps --no-build-isolation -e ." not in text:
            continue
        installs.append(file.name)
        assert "cache-dependency-path: uv.lock" in text
        exporters = [
            step["with"]
            for job in yaml.safe_load(text)["jobs"].values()
            for step in job.get("steps", [])
            if step.get("uses", "").startswith("astral-sh/setup-uv@")
        ]
        assert len(exporters) == 1, file.name
        exporter = exporters[0]
        assert exporter["require-checksums"] is True
        # uv-x86_64-unknown-linux-gnu.tar.gz, not the uncompressed binary.
        assert (exporter["version"], exporter.get("checksum")) == (
            "0.14.0",
            "5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9",
        ), file.name
        assert 'scripts/lock_python.py --export "$RUNNER_TEMP/requirements.txt"' in text
        assert '--only-binary=:all: --require-hashes -r "$RUNNER_TEMP/requirements.txt"' in text
    assert len(installs) == 5
    policy = yaml.safe_load((WORKFLOW_ROOT.parent / "dependabot.yml").read_text())["updates"]
    assert {p["package-ecosystem"] for p in policy} == {"uv", "npm", "github-actions"}
    site = next(p for p in policy if p["package-ecosystem"] == "npm")
    assert all("@playwright/test" in group["exclude-patterns"] for group in site["groups"].values())


def test_scheduled_private_update_is_opt_in_and_candidate_gated() -> None:
    workflow = (WORKFLOW_ROOT / "scheduled-private-update.yml").read_text(encoding="utf-8")
    update_job, publish_job = workflow.split("\n  publish:\n", maxsplit=1)
    jobs = yaml.safe_load(workflow)["jobs"]
    assert "NETLIFY_AUTH_TOKEN" not in workflow
    assert jobs["token-reminder"]["permissions"] == {}
    assert "secrets." not in str(jobs["token-reminder"])
    assert jobs["update"]["needs"] == "recovery"
    assert "needs.recovery.outputs.retry == 'true'" in jobs["update"]["if"]
    assert 'test "$status" -eq 75' in update_job
    assert "Record temporary source outage" in update_job
    assert "secrets." not in str(jobs["recovery"])
    assert "permissions:\n  actions: read\n  contents: read" in workflow
    assert "vars.BREACHGAZETTE_SCHEDULE_ENABLED == 'true'" in workflow
    assert "BREACHGAZETTE_SCHEDULE_ENABLED: ${{ vars.BREACHGAZETTE_SCHEDULE_ENABLED }}" in workflow
    assert "vars.BREACHGAZETTE_DATA_REF" in update_job
    assert "default: false" in workflow
    assert "breachgazette update-cycle --data-root .private-production-data --promote" in workflow
    assert "steps.update_cycle.outcome == 'success'" in workflow
    assert "data_ref: ${{ steps.private-revision.outputs.data_ref }}" in update_job
    assert "source-health-summary" in workflow
    assert "GITHUB_STEP_SUMMARY" in workflow
    assert workflow.index("source-health-summary") < workflow.index(
        "Fail incomplete update after preserving health report"
    )
    assert "git push origin HEAD" in workflow
    assert '-m "Update verified source state"' in workflow
    assert "Persist the complete candidate generation only after collection" in workflow
    assert (
        "Retain observations, snapshots, checkpoints, history and reviewed identity bridges"
        in workflow
    )
    assert workflow.index("Verify and promote an isolated candidate") < workflow.index(
        "git push origin HEAD"
    )
    assert workflow.index("git push origin HEAD") < workflow.index(
        "Resolve promoted private-state revision"
    )
    assert 'data_revision="$(git rev-parse HEAD)"' in update_job
    assert '[[ ! "$data_revision" =~ ^[0-9a-f]{40}$ ]]' in update_job
    assert "actions/create-github-app-token@" in update_job
    assert "vars.BREACHGAZETTE_STATE_APP_CLIENT_ID" in update_job
    assert "secrets.BREACHGAZETTE_STATE_APP_PRIVATE_KEY" in update_job
    assert "owner: ${{ github.repository_owner }}" in update_job
    assert "repositories: ${{ vars.BREACHGAZETTE_DATA_REPOSITORY }}" in update_job
    assert "permission-contents: write" in update_job
    assert "permission-contents: read" not in update_job
    assert "token: ${{ steps.state-token.outputs.token }}" in update_job
    assert "ssh-key:" not in update_job
    assert "secrets.BREACHGAZETTE_STATE_APP_PRIVATE_KEY" in publish_job
    assert "needs.update.result == 'success'" in publish_job
    assert "github.event_name == 'schedule' || inputs.persist_private_state" in publish_job
    assert "uses: ./.github/workflows/netlify.yml" in publish_job
    assert "data_ref: ${{ needs.update.outputs.data_ref }}" in publish_job
    assert "data_ref: ${{ vars.BREACHGAZETTE_DATA_REF }}" not in publish_job
    assert "reviews" in workflow
    assert "breachgazette-update@users.noreply.github.com" in workflow
    assert "github.ref == 'refs/heads/main'" in update_job
    assert update_job.count("run: node .github/scripts/publication-policy.mjs") == 2
    assert update_job.index(
        "Verify protected source before private-state access"
    ) < update_job.index("Mint write-scoped private-state token")
    assert update_job.index("Recheck protected source before persisting state") < update_job.index(
        "Commit verified private state"
    )


def test_source_drift_can_inspect_every_implemented_adapter() -> None:
    workflow = (WORKFLOW_ROOT / "source-drift.yml").read_text(encoding="utf-8")
    for source_id in (
        "oaic_ndb",
        "nsw_public_notifications",
        "nsw_mndb_aggregate",
        "oaic_regulatory",
        "washington",
        "california",
        "massachusetts",
        "france_cnil",
        "united_kingdom_ico",
        "netherlands_ap",
    ):
        assert f"          - {source_id}" in workflow


def test_ci_covers_private_catalogue_contracts_and_all_browser_engines() -> None:
    workflow = (WORKFLOW_ROOT / "ci.yml").read_text(encoding="utf-8")
    package = json.loads(
        (WORKFLOW_ROOT.parents[1] / "site" / "package.json").read_text(encoding="utf-8")
    )
    verify_job, browser_job = workflow.split("\n  browser:\n", maxsplit=1)
    image = re.search(
        r"image: mcr\.microsoft\.com/playwright:"
        r"v(?P<version>\d+\.\d+\.\d+)-noble@sha256:[0-9a-f]{64}",
        browser_job,
    )
    assert "ruff check --select S src" in workflow
    assert "npm run test:build-budget" in verify_job
    assert "python scripts/lock_python.py --check-installed" in workflow
    assert "Verify non-editable installed resources" in verify_job
    assert "python -m pip wheel --no-deps --no-build-isolation" in verify_job
    assert '"$smoke_dir/venv/bin/python" -m pip install --no-deps "${wheels[0]}"' in verify_job
    assert 'cd "$smoke_dir"' in verify_job
    assert (
        "venv/bin/python smoke_installed.py synthetic-notifications.json synthetic-publication.json"
        in verify_job
    )
    assert "tests/fixtures/reviews/organization-aliases.yml" in workflow
    assert "tests/fixtures/reviews/relationship-decisions.yml" in workflow
    assert "playwright install" not in workflow
    assert image is not None
    assert image.group("version") == package["devDependencies"]["@playwright/test"]
    assert "options: --user 1001" in browser_job
    assert "npm run test:e2e:ci" not in verify_job
    assert "npm run test:e2e:ci" in browser_job
    assert "uses: ./.github/workflows/codeql.yml" in browser_job
    assert 'BREACHGAZETTE_SITE_URL: "https://breachgazette.example"' in workflow
    codeql = (WORKFLOW_ROOT / "codeql.yml").read_text(encoding="utf-8")
    assert "workflow_call:" in codeql
    assert "pull_request:" in codeql
    assert "branches: [main]" in codeql
    assert "codeql-${{ github.workflow }}-${{ github.ref }}" in codeql
    assert "category_prefix: .github/workflows/ci.yml:analyze" in workflow
    assert "default: .github/workflows/codeql.yml:analyze" in codeql
    assert "node --test .github/scripts/*.test.mjs" in workflow
    assert "language: [python, javascript-typescript]" in codeql


def test_publication_source_binding_precedes_private_access_and_deployment() -> None:
    workflow = yaml.safe_load((WORKFLOW_ROOT / "netlify.yml").read_text(encoding="utf-8"))
    steps = workflow["jobs"]["build-and-deploy"]["steps"]
    gates = [index for index, step in enumerate(steps)
             if step.get("run") == "node .github/scripts/publication-policy.mjs"]
    assert len(gates) == 2
    for index in gates:
        assert steps[index]["env"]["PUBLICATION_EXPECTED_SOURCE"] == "${{ inputs.expected_source }}"
        assert steps[index]["env"]["PUBLICATION_RELEASE_ID"] == "${{ inputs.release_id }}"
    names = [step["name"] for step in steps]
    assert gates[0] < names.index("Mint read-only private-state token")
    assert gates[1] < names.index("Deploy audited static tree")
    provenance = steps[names.index("Create deployment provenance record")]["run"]
    assert 'schema_version: "1.1"' in provenance
    assert "data_revision: $data_revision" in provenance
    assert "steps.revisions.outputs.data_revision" in provenance
    assert '"$GITHUB_RUN_ID"' in provenance
    assert '"$GITHUB_RUN_ATTEMPT"' in provenance


def test_netlify_build_is_explicit_budgeted_and_receives_only_public_output() -> None:
    workflow = (WORKFLOW_ROOT / "netlify.yml").read_text(encoding="utf-8")
    assert "workflow_call:" in workflow
    assert "workflow_run:" in workflow
    assert "workflows:\n      - CI" in workflow
    assert "github.event.workflow_run.conclusion == 'success'" in workflow
    assert "github.event.workflow_run.event == 'push'" in workflow
    assert "github.event.workflow_run.head_branch == 'main'" in workflow
    assert "github.event.workflow_run.head_repository.full_name == github.repository" in workflow
    assert "github.event.workflow_run.head_sha" in workflow
    assert "actions: read" in workflow
    assert "Verify source revision passed the complete CI gate" in workflow
    assert workflow.count("run: node .github/scripts/publication-policy.mjs") == 2
    assert workflow.index("run: node .github/scripts/publication-policy.mjs") < workflow.index(
        "Mint read-only private-state token"
    )
    assert workflow.index("Recheck protected source before deployment") < workflow.index(
        "Deploy audited static tree"
    )
    assert "BREACHGAZETTE_SCHEDULE_ENABLED: ${{ vars.BREACHGAZETTE_SCHEDULE_ENABLED }}" in workflow
    assert "Manual publication requires an exact 40-character private-state commit." in workflow
    assert "vars.BREACHGAZETTE_DATA_REF" in workflow
    assert "steps.data-ref.outputs.data_ref" in workflow
    assert "actions/create-github-app-token@" in workflow
    assert "vars.BREACHGAZETTE_STATE_APP_CLIENT_ID" in workflow
    assert "secrets.BREACHGAZETTE_STATE_APP_PRIVATE_KEY" in workflow
    assert "owner: ${{ github.repository_owner }}" in workflow
    assert "repositories: ${{ vars.BREACHGAZETTE_DATA_REPOSITORY }}" in workflow
    assert "permission-contents: read" in workflow
    assert "permission-contents: write" not in workflow
    assert "token: ${{ steps.state-token.outputs.token }}" in workflow
    assert "ssh-key:" not in workflow
    assert "persist-credentials: false" in workflow
    assert "vars.BREACHGAZETTE_SITE_URL" in workflow
    assert (
        "BREACHGAZETTE_SOURCE_REVISION: ${{ steps.revisions.outputs.source_revision }}"
    ) in workflow
    assert 'echo "source_revision=$source_revision" >> "$GITHUB_OUTPUT"' in workflow
    assert "npm run build:budget" in workflow
    assert "breachgazette audit-public-tree dist --json" in workflow
    assert (
        "breachgazette deployment-preflight --data-root .private-production-data --json" in workflow
    )
    assert workflow.index("Verify offline production-state compatibility") < workflow.index(
        "Generate privacy-minimised real publication"
    )
    assert "netlify-cli" not in workflow
    assert 'zip -q -r -X -D "$RUNNER_TEMP/breachgazette-site.zip" .' in workflow
    assert "Content-Type: application/zip" in workflow
    assert '--data-binary "@$RUNNER_TEMP/breachgazette-site.zip"' in workflow
    assert "/deploys?production=true" in workflow
    assert ".published_at // empty" in workflow
    assert "ready without publishing it" in workflow
    assert ".deploy_ssl_url" in workflow
    assert "Netlify returned an invalid HTTPS deployment URL." in workflow
    assert "Verify live content identity and security headers" in workflow
    assert "Live publication identity did not become current within five minutes" in workflow
    assert 'test "$identity_verified" = "true"' in workflow
    assert "data/publication.json" in workflow
    assert "data/notifications/manifest.json" in workflow
    assert '"/jurisdictions/"' in workflow
    assert '"/france/"' in workflow
    assert '"/source-coverage/"' in workflow
    assert '"/.well-known/security.txt"' in workflow
    assert "steps.publication.outputs.checksum" in workflow
    assert "steps.package.outputs.archive_sha256" in workflow
    assert "sha256sum" in workflow
    assert "deployment-provenance.json" in workflow
    assert "Checksummed workflow provenance; not a cryptographic signature." in workflow
    assert "signed: false" in workflow
    assert re.search(r"uses: actions/upload-artifact@[0-9a-f]{40}\b", workflow)
    assert "retention-days: 30" in workflow
    assert "EXPECTED_SOURCE_REVISION" in workflow
    assert ".search_manifest_binding.sha256" in workflow
    assert 'test "$expected_manifest_sha" = "$actual_manifest_sha"' in workflow
    assert ".source_revision == $source_revision" in workflow
    assert "strict-transport-security: max-age=31536000" in workflow
    assert "x-content-type-options: nosniff" in workflow
    assert "cross-origin-opener-policy: same-origin" in workflow
    assert workflow.index("breachgazette audit-public-tree dist --json") < workflow.index(
        "breachgazette-site.zip"
    )
    assert workflow.index("breachgazette-site.zip") < workflow.index(
        "Verify live content identity and security headers"
    )
    assert workflow.index("Deploy audited static tree") < workflow.index(
        "Create deployment provenance record"
    )
    assert workflow.index("Create deployment provenance record") < workflow.index(
        "Verify live content identity and security headers"
    )


def test_netlify_headers_enforce_static_site_security_policy() -> None:
    root = WORKFLOW_ROOT.parents[1]
    config = (root / "netlify.toml").read_text(encoding="utf-8")
    headers = (root / "site" / "public" / "_headers").read_text(encoding="utf-8")
    redirects = (root / "site" / "public" / "_redirects").read_text(encoding="utf-8")
    assert 'publish = "site/dist"' in config
    assert "/.well-known/security.txt /security.txt 200!" in redirects
    assert "frame-ancestors 'none'" in headers
    assert "style-src 'self'" in headers
    assert "'unsafe-inline'" not in headers
    assert "form-action 'none'" in headers
    assert "upgrade-insecure-requests" in headers
    assert "Strict-Transport-Security: max-age=31536000" in headers
    assert "X-Content-Type-Options: nosniff" in headers
    assert "Referrer-Policy: no-referrer" in headers
    assert "/data/notifications/manifest.json" in headers
    assert "/data/publication.json" in headers
    assert "Cache-Control: public, max-age=0, must-revalidate" in headers
    assert "/data/notifications/*" in headers
    assert "Cache-Control: public, max-age=31536000, immutable" in headers
