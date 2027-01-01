# Breach Gazette

**The public record, source by source.**

Breach Gazette brings together official breach notices, reporting statistics and
regulatory actions from Australia, France, the Netherlands, the United Kingdom
and the United States. Every record keeps its source, reporting rules and
limitations. Named notices, anonymous reports, aggregate figures and legal
actions remain separate.

Breach Gazette does not independently verify the underlying events. It does not
score organizations, identify victims, retrieve notification letters, or turn
an allegation into a finding.

[Visit Breach Gazette](https://breachgazette.netlify.app/)

## Public site

- Search by name or notice ID, combine jurisdictions, select a week, or
  filter by date, source, role and number of residents affected.
- Browse 50 notices per page with or without JavaScript. Expand a row for
  source dates and roles, or export every matching notice as CSV.
- Save notices and searches on this device. A saved search marks notices
  first observed since the previous visit.
- Follow an organisation’s notices and regulatory actions through exact
  name matches and reviewed aliases. Candidate relationships are separate.
- Compare yearly counts within a register and open the underlying notices.
  National statistics retain each regulator’s periods and units.
- Check source freshness, review corrections and subscribe to a register
  with RSS or follow all notices and corrections with Atom.

## Source coverage

| Source | Publication model | Publication boundary |
| --- | --- | --- |
| OAIC NDB statistics | National aggregate | Current official Data.gov.au XLSX |
| NSW IPC MNDB snapshot | State aggregate | Reviewed sector table in the latest indexed PDF |
| NSW IPC Public Notifications Register | Rolling named register | Register rows and safe source links only |
| OAIC regulatory actions | Selective legal-status timeline | Reviewed fixed official OAIC URLs |
| Washington Attorney General | Named notifications | Fixed Socrata datasets and exact fields |
| California Attorney General | Named notifications | Official full CSV, without notice letters |
| Massachusetts OCABR | Named notifications | Reviewed 2024 through 2026 annual reports, without notice letters |
| France CNIL | Anonymized notification summaries | Complete published CSV through December 2025; raw row combinations are not retained or published |
| UK ICO | Anonymized report summaries | Unique report-reference aggregates from Q2 2019; raw rows, Q1 2019, and unresolved period conflicts are excluded |
| Netherlands AP | National aggregate | Five attributed annual values for 2024 and 2025; source prose and documents are not redistributed |
| HHS OCR | Deferred | No stable bounded machine-readable public-list contract verified |
| Ireland DPC | Deferred | Reuse conditions are compatible, but the official HTTPS certificate chain cannot currently be validated |
| Texas Attorney General | Deferred | Stateful listing with transient request tokens, address fields, and no reviewed stable export or redistribution licence |
| Maine Attorney General | Deferred | Official database currently unavailable; no unofficial mirror is substituted |

Aggregate and anonymized rows never become named incident records. A named
notifier is not silently relabelled as the entity where an event occurred.
Cross-jurisdiction relationships remain explainable candidates until reviewed.

## Architecture

The Python 3.12 pipeline uses source-specific HTTPS clients, Pydantic v2
contracts, deterministic normalization, immutable comparison events, reviewed
organization-alias and relationship decisions, source-freshness monitoring,
record-count drift guards, transactional update cycles, bounded retention and
restore tools, and fail-closed privacy checks. Durable source state lives
outside this repository under `BREACHGAZETTE_DATA_ROOT`.

Astro renders a static website from a temporary privacy-minimised publication
directory. Production builds refuse test fixtures and missing required real
sources. Search uses a compact index generated from verified partitions.
A browser checks the index against the page and publication manifest before
filtering. Opening details or exporting a formula-safe CSV loads the matching
source files on demand. The register also has static pages of 50 notices.
Relationship evidence uses the same bounded pagination with stable fragment
links, keeping every candidate reviewable without unbounded route generation.
Filter and page state can be copied as a URL fragment without sending the
search to a server. Atom feeds cover notices and corrections. Each register also
has an RSS feed. Bookmarks and saved searches stay in the browser. There is no runtime application server, account system,
analytics, cookie, or remotely collected search query.

See [the architecture](docs/architecture.md), [methodology](docs/methodology.md),
and [data dictionary](docs/data-dictionary.md) for the complete model.

## Local setup

Requirements:

- Python 3.12 or later
- uv 0.14
- Node.js 24
- npm 11

Transactional private-state updates require Linux or macOS filesystem locking.
The deployed site remains static and has no operating-system requirement for visitors.

```bash
python3 -m venv .venv
.venv/bin/python scripts/lock_python.py --export .venv/requirements.txt
.venv/bin/python -m pip install --only-binary=:all: --require-hashes -r .venv/requirements.txt
.venv/bin/pip install -e . --no-deps --no-build-isolation
.venv/bin/python scripts/lock_python.py --check-installed
cd site
npm ci --ignore-scripts
```

Commit `uv.lock` alongside Python dependency changes. Run `uv lock` after editing
`pyproject.toml`, or `uv lock --upgrade-package NAME` for a targeted update.
The [dependency policy](docs/dependency-policy.md) describes automatic updates,
the checks required to merge them and which changes need review.

Built wheels include the source-policy, monitoring, retention and regulatory
catalogues required by the CLI. An installed package loads these immutable
resources when no repository checkout is present. Private state and review
decisions remain separately configured and are never bundled in the wheel.

Run deterministic tests:

```bash
.venv/bin/ruff check .
.venv/bin/mypy src
.venv/bin/pytest --cov=breachgazette --cov-report=term-missing --cov-fail-under=80
.venv/bin/breachgazette validate-monitoring --json
.venv/bin/breachgazette validate-aliases \
  --catalogue tests/fixtures/reviews/organization-aliases.yml --json
.venv/bin/breachgazette validate-relationships \
  --catalogue tests/fixtures/reviews/relationship-decisions.yml --json
cd site
npm run check:test
npm run build:test
npm run test:e2e
```

The local browser command uses Chromium only. Linux CI runs Chromium, Firefox,
and WebKit through `npm run test:e2e:ci` in a digest-pinned, version-matched
official Playwright container. The browser job runs in parallel with the
deterministic verification job, avoids reinstalling browser system packages on
the GitHub runner, and does not launch incompatible bundles on older macOS
releases.

The masthead uses `site/public/pressmark.svg`. Run `npm run brand` from
`site/` to render the icons and social card. Instrument Sans and Newsreader
are served locally under the [SIL Open Font Licence](site/public/fonts/OFL.txt).

Ordinary tests use only test-specific fixtures and injected transports. A
fixture can be ingested only into a data-root directory whose final name
contains `fixture`:

```bash
.venv/bin/breachgazette ingest-fixture \
  tests/fixtures/australia/oaic-aggregate.json \
  --data-root /tmp/breachgazette-fixture
```

## Manual real-source update

The live update is deliberate, bounded, and separate from ordinary tests:

```bash
export BREACHGAZETTE_DATA_ROOT=/absolute/private/path/breachgazette-data
.venv/bin/breachgazette validate-source-policies
.venv/bin/breachgazette validate-monitoring
.venv/bin/breachgazette update-cycle \
  --data-root "$BREACHGAZETTE_DATA_ROOT" \
  --promote
```

The cycle updates an isolated copy, runs health, quality, publication, privacy,
and public-tree gates, then promotes only the complete candidate. Without
`--promote`, it is a non-mutating full-cycle rehearsal. Each source also keeps
its previous complete snapshot when an individual retrieval fails. Source
policy validation rejects future-dated or more-than-366-day-old rights reviews.

## Reviewed organization aliases

Near-name matching creates private review proposals only. It never changes a
public organization identity:

```bash
.venv/bin/breachgazette propose-aliases \
  --data-root "$BREACHGAZETTE_DATA_ROOT" \
  --output "$BREACHGAZETTE_DATA_ROOT/reports/alias-proposals.json"
.venv/bin/breachgazette alias-decision-id \
  "Source-reported alias" "Reviewed canonical name" --json
.venv/bin/breachgazette validate-aliases \
  --data-root "$BREACHGAZETTE_DATA_ROOT" --json
```

An operator must verify official evidence and add an approved or rejected
decision to
`$BREACHGAZETTE_DATA_ROOT/reviews/organization-aliases.yml`. Reviewed
catalogues are private operational state and are never committed. Decisions
are deterministic, evidence-bearing, non-chained, and auditable. Rejected
pairs are retained so they are not repeatedly proposed.

Reviewed incident-link decisions use a separate catalogue:

```bash
.venv/bin/breachgazette relationship-decision-id \
  rel_000000000000000000000000 \
  --record-id source:one --record-id source:two --json
.venv/bin/breachgazette validate-relationships \
  --data-root "$BREACHGAZETTE_DATA_ROOT" --json
```

Confirmed links remain evidence-backed public-record relationships, not merged
incidents or legal findings.

## Scheduled private updates

The scheduled workflow is implemented but disabled by default. It runs only
after the repository variable `BREACHGAZETTE_SCHEDULE_ENABLED` is explicitly set
to `true`. Manual runs default to dry-run behavior unless
`persist_private_state` is selected. A temporary outage during collection can
trigger another attempt on either of the following two days.

Every run invokes the same tested candidate transaction used locally, writes a
sanitized source-ID/status/count job summary, uploads only the non-sensitive
health report, and pushes private state only if all source, freshness, quality,
privacy, and publication gates pass. See [operations](docs/operations.md).
Successful `main` CI runs publish the audited static tree automatically from
the configured private production state; source-data collection remains
disabled until the schedule variable is deliberately enabled.

## Production static build

Reviewed source changes publish automatically after the complete `main` CI gate.
For deliberate publication, the [resumable release command](docs/operations.md#resumable-publication)
checks exact source/state revisions, pauses collection, dispatches publication,
verifies the live result and restores the previous schedule flag. Its default
mode is read-only; `--apply` explicitly authorises that bounded sequence. It does
not merge code, push commits or perform data migrations.

Use `breachgazette deployment-preflight --data-root /absolute/private/state --json`
to check offline state compatibility and publication gates without retrieving
sources or promoting state. Legacy OAIC identity transitions require a private,
reviewed mapping and a restore-verified backup. See [operations](docs/operations.md)
for the dry-run and explicit application commands. Passing this preflight does
not establish hosted CI, provider configuration or deployment readiness.

Generate temporary real publication data, then point Astro at it:

```bash
publication_dir="$(mktemp -d /tmp/breachgazette-publication.XXXXXX)"
source_revision="$(git rev-parse HEAD)"
.venv/bin/breachgazette build-site-data \
  --data-root "$BREACHGAZETTE_DATA_ROOT" \
  --output "$publication_dir"
cd site
BREACHGAZETTE_SITE_DATA_DIR="$publication_dir" \
  BREACHGAZETTE_SITE_URL="https://breachgazette.example" \
  BREACHGAZETTE_SOURCE_REVISION="$source_revision" \
  npm run build:budget
../.venv/bin/breachgazette audit-public-tree dist
```

The production build fails if the real data root is incomplete or if the
publication data declares itself to be a fixture. It also requires the exact
production HTTPS origin so canonical links, feeds, social metadata, robots
guidance, and sitemaps cannot ship with a placeholder URL. The build and
public-tree audits enforce time, file-count, HTML-size, and total-size budgets.
Generated production records, search indexes, and publication data are not
committed. Netlify receives only the audited `site/dist` tree. The public
publication identity exposes the exact source revision and publication
checksum. Each successful deployment also retains the exact deployment archive
and a checksummed provenance statement for 30 days; that statement is
reproducibility evidence, not a cryptographic signature.

## Privacy and safety

The pipeline excludes victim and contact information, complete narratives,
sample notice letters, complete regulator decisions, credentials, and form
state. It scans normalized state, generated publication data, and the final
static tree for personal contact patterns, unsafe markup, dangerous URLs,
spreadsheet formulas, control characters, and unapproved fields.

Search and filtering run in the browser against the published bounded dataset.
Shareable filters use a URL fragment, which browsers do not send in HTTP
requests. The literal query stays on the visitor's device, but requested
source/year partition paths may appear in hosting logs. Reviewed alias and relationship
catalogues remain private operational state. See [PRIVACY.md](PRIVACY.md) and
[SECURITY.md](SECURITY.md).

## Source freshness and corrections

Source coverage pages show the latest attempt, last successful update,
revision or checksum, accepted and rejected counts, and source-specific
limitations. Corrections should be checked against the official source before
the curated policy or manifest is changed. Use the correction process
documented in [docs/methodology.md](docs/methodology.md).

## Limitations

- Official sources have different thresholds, populations, dates, windows, and
  legal meanings.
- Notification counts do not necessarily equal unique real-world incidents.
- Public registers may be selective or rolling.
- Organization names are source-reported and can be corrected.
- Relationship candidates are not proof of a shared event.
- No generic Australia-versus-US comparison is calculated.
- Yearly totals cover published notice dates. A register may cover only part
  of its first or most recent year.
- Scheduled source-data collection remains inert while
  `BREACHGAZETTE_SCHEDULE_ENABLED` is not set to `true`.
- Washington's dataset has no dataset-specific licence identifier; its
  publication boundary requires ongoing review.
- HHS remains deferred rather than using brittle browser automation.

## Licence boundary

Original source code and project-authored documentation are licensed under the
[MIT Licence](LICENSE). That licence does not relicense official source data.
OAIC, NSW IPC, Washington, California, Massachusetts, and other source-derived
material keeps its own attribution, terms, and limitations. See
[docs/legal-and-licensing.md](docs/legal-and-licensing.md) and [NOTICE](NOTICE).
