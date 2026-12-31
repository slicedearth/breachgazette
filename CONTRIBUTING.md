# Contributing

Changes should preserve the source, legal, privacy, and static-deployment
boundaries described in the methodology.

Before changing a source adapter, update its policy and tests with a
deterministic synthetic fixture. Never add an arbitrary URL, generic scraper,
victim search, breach-letter retrieval, or source credentials. Do not commit
real production state, raw source caches, review proposals, reviewer notes, or
alias and relationship decision catalogues. Keep operational planning outside
the public repository.

Run:

```bash
.venv/bin/ruff check .
.venv/bin/mypy src
.venv/bin/pytest --cov=breachgazette --cov-report=term-missing --cov-fail-under=80
.venv/bin/python scripts/lock_python.py --export .venv/requirements.txt
.venv/bin/python scripts/lock_python.py --check-installed
.venv/bin/pip-audit --require-hashes --disable-pip -r .venv/requirements.txt
cd site
npm ci --ignore-scripts
npm run check
npm run build:test
npm audit --audit-level=high
npm run test:e2e
```

`test:e2e` is the macOS-safe Chromium suite. The full
`npm run test:e2e:ci` matrix is intended for Linux CI.

Pull requests should explain source semantics, privacy impact, legal-status
impact, schema compatibility, and verification. Source-policy and curated
regulatory-content changes require review against the linked official source.
