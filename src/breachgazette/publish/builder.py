"""Build real-source publication assets without writing production data into Git."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from breachgazette.contracts import (
    NormalizedNotification,
    PublicationManifest,
    QualityReport,
    RegulatoryAction,
    SourceAggregateRecord,
    SourceHealthReport,
    SourceNotificationRecord,
)
from breachgazette.entities import load_alias_catalogue, resolve_organizations
from breachgazette.monitoring import build_source_health_report
from breachgazette.policies import load_source_policies
from breachgazette.privacy.audit import require_public_safe
from breachgazette.publish.search import NORMALIZATION_VERSION, normalize_search, population_band
from breachgazette.publish.search import search_trigrams as _search_trigrams
from breachgazette.quality import DataQualityError, build_quality_report
from breachgazette.quality.temporal import exclude_temporal_conflicts
from breachgazette.relationships import (
    apply_relationship_decisions,
    generate_candidates,
    load_relationship_catalogue,
)
from breachgazette.state import PrivateStateStore
from breachgazette.utils import (
    atomic_write_json,
    canonical_json_bytes,
    read_json,
    sha256_hex,
)

DETAIL_RECORDS_PER_SOURCE = 250
PUBLIC_CORRECTION_LIMIT = 250
PUBLIC_SOURCE_HEALTH_HISTORY_LIMIT = 16
SEARCH_PARTITION_SIZE = 250
SEARCH_PARTITION_MAX_BYTES = 1_000_000
SEARCH_BLOOM_BITS = 16_384
SEARCH_BLOOM_HASHES = 3
PUBLIC_TREE_MAX_FILES = 4_000
PUBLIC_TREE_MAX_BYTES = 60_000_000
PUBLIC_TREE_MAX_HTML_FILES = 3_800
PUBLIC_TREE_MAX_HTML_BYTES = 300_000
PUBLIC_TREE_ALLOWED_SUFFIXES = frozenset(
    {
        ".css",
        ".csv",
        ".html",
        ".ico",
        ".js",
        ".json",
        ".png",
        ".svg",
        ".txt",
        ".webmanifest",
        ".xml",
    }
)
# Permit only these reviewed font files, not an arbitrary binary font directory.
PUBLIC_FONTS = {
    "fonts/instrument-sans-latin-variable.woff2": (
        "6219bc4bfdfc5d9b2201dcdf046218b122a758f932e25ed5f168f929b7ca2311"
    ),
    "fonts/newsreader-latin-500.woff2": (
        "0634cf7fb93bf762840a74fa023c115659b1947e79d46eada00bd156143333f4"
    ),
}
PUBLIC_TREE_ALLOWED_EXTENSIONLESS = frozenset({"_headers", "_redirects"})
PUBLIC_TREE_ALLOWED_HIDDEN_PATHS = frozenset({Path(".well-known/security.txt")})
PUBLIC_TREE_FORBIDDEN_NAMES = frozenset(
    {
        ".env",
        ".git",
        ".gitignore",
        ".npmrc",
        ".netrc",
        "id_ed25519",
        "id_rsa",
    }
)


def _latest_date(record: SourceNotificationRecord) -> str:
    """Use the reporting date for the detail window, never an incident date."""
    for meaning in (
        "regulator_submission_date",
        "public_notification_date",
        "regulator_publication_date",
    ):
        for observation in record.dates:
            if observation.meaning == meaning and observation.normalized_date is not None:
                return observation.normalized_date.isoformat()
    return "0001-01-01"


def _detail_record_ids(ordered_notifications: list[NormalizedNotification]) -> set[str]:
    """Bound generated detail routes without removing older searchable records."""
    detail_ids: set[str] = set()
    for source_id in sorted({record.source_id for record in ordered_notifications}):
        source_records = [
            record for record in ordered_notifications if record.source_id == source_id
        ]
        detail_ids.update(
            record.source_record_id for record in source_records[:DETAIL_RECORDS_PER_SOURCE]
        )
    return detail_ids


def _search_year(record: NormalizedNotification) -> str:
    normalized_dates = sorted(
        observation.normalized_date
        for observation in record.dates
        if observation.normalized_date is not None
    )
    return f"{normalized_dates[-1].year:04d}" if normalized_dates else "unknown"


def _population_band(record: NormalizedNotification) -> str:
    count = record.affected_population.count if record.affected_population else None
    return population_band(count)


def _search_years(record: NormalizedNotification) -> set[str]:
    return {
        f"{observation.normalized_date.year:04d}"
        for observation in record.dates
        if observation.normalized_date is not None
    } or {"unknown"}


def _search_facets(records: list[NormalizedNotification]) -> dict[str, list[str]]:
    return {
        "jurisdictions": sorted({record.jurisdiction for record in records}),
        "regulators": sorted({record.regulator for record in records}),
        "sources": sorted({record.source_id for record in records}),
        "years": sorted(
            {year for record in records for year in _search_years(record)}, reverse=True
        ),
        "causes": sorted(
            {
                record.breach_cause.normalized_label
                for record in records
                if record.breach_cause and record.breach_cause.normalized_label
            }
        ),
        "information_categories": sorted(
            {
                category.normalized_label
                for record in records
                for category in record.information_categories
            }
        ),
        "population_bands": sorted({_population_band(record) for record in records}),
        "roles": sorted({record.named_entity.role for record in records}),
        "publication_levels": sorted({record.publication_level for record in records}),
    }


def _search_facet_counts(
    records: list[NormalizedNotification],
) -> dict[str, dict[str, int]]:
    values: dict[str, list[str]] = {
        "jurisdictions": [record.jurisdiction for record in records],
        "regulators": [record.regulator for record in records],
        "sources": [record.source_id for record in records],
        "years": [year for record in records for year in sorted(_search_years(record))],
        "causes": [
            record.breach_cause.normalized_label
            for record in records
            if record.breach_cause and record.breach_cause.normalized_label
        ],
        "information_categories": [
            category
            for record in records
            for category in {item.normalized_label for item in record.information_categories}
        ],
        "population_bands": [_population_band(record) for record in records],
        "roles": [str(record.named_entity.role) for record in records],
        "publication_levels": [str(record.publication_level) for record in records],
    }
    return {facet: dict(sorted(Counter(items).items())) for facet, items in values.items()}


def _normalized_search_text(record: NormalizedNotification) -> str:
    return " ".join(
        normalize_search(value)
        for value in (
            record.named_entity.source_name,
            record.source_record_id,
            record.jurisdiction,
            record.regulator,
            record.reporting_scheme,
            str(record.named_entity.role),
        )
        if value
    )


def _fnv1a(value: str) -> int:
    hashed = 2_166_136_261
    for byte in value.encode():
        hashed ^= byte
        hashed = (hashed * 16_777_619) & 0xFFFFFFFF
    return hashed


def _query_bloom(records: list[NormalizedNotification]) -> str:
    bloom = bytearray(SEARCH_BLOOM_BITS // 8)
    grams = {
        gram for record in records for gram in _search_trigrams(_normalized_search_text(record))
    }
    for gram in grams:
        for seed in range(SEARCH_BLOOM_HASHES):
            bit = _fnv1a(f"{seed}|{gram}") % SEARCH_BLOOM_BITS
            bloom[bit // 8] |= 1 << (bit % 8)
    return bloom.hex()


def _build_source_health_history(
    *,
    data_root: Path,
    current: SourceHealthReport,
) -> dict[str, Any]:
    reports: dict[datetime, SourceHealthReport] = {}
    history = data_root / "reports" / "history"
    if history.exists():
        if history.is_symlink() or not history.is_dir():
            raise DataQualityError("source-health history must be a regular directory")
        paths = sorted(history.glob("source-health-*.json"))[
            -PUBLIC_SOURCE_HEALTH_HISTORY_LIMIT:
        ]
        for path in paths:
            if path.is_symlink() or not path.is_file():
                raise DataQualityError("source-health history may contain only regular reports")
            try:
                report = SourceHealthReport.model_validate(read_json(path))
            except (TypeError, ValueError) as error:
                raise DataQualityError(
                    f"source-health history report is invalid: {path.name}"
                ) from error
            if report.dataset_class == current.dataset_class:
                reports[report.generated_at] = report
    reports[current.generated_at] = current
    selected = [
        reports[key] for key in sorted(reports)[-PUBLIC_SOURCE_HEALTH_HISTORY_LIMIT:]
    ]
    snapshots: list[dict[str, Any]] = []
    previous_status: dict[str, str] = {}
    for report in selected:
        current_status = {
            entry.source_id: str(entry.status) for entry in report.sources
        }
        recoveries = sorted(
            source_id
            for source_id, status in current_status.items()
            if status == "healthy"
            and previous_status.get(source_id) not in {None, "healthy"}
        )
        snapshots.append(
            {
                "generated_at": report.generated_at,
                "passed": report.passed,
                "sources": [
                    {
                        "source_id": entry.source_id,
                        "status": entry.status,
                        "record_count": entry.record_count,
                        "completeness": entry.completeness,
                        "checkpoint_status": entry.checkpoint_status,
                    }
                    for entry in sorted(report.sources, key=lambda item: item.source_id)
                ],
                "recoveries_from_previous": recoveries,
            }
        )
        previous_status = current_status
    return {
        "maximum_snapshots": PUBLIC_SOURCE_HEALTH_HISTORY_LIMIT,
        "snapshots": snapshots,
        "limitations": [
            "This public history is bounded and may not include an earlier comparison "
            "point for its first displayed snapshot.",
            "A recovery means the pipeline returned to healthy after a retained "
            "non-healthy state; it does not validate the source's underlying facts.",
            "Private checksums, diagnostic reasons, and raw health reports are not published.",
        ],
    }


def _build_update_digest(
    events: list[Any],
    *,
    recovered_sources: list[str] | None = None,
    health_observed_at: datetime | None = None,
) -> dict[str, Any]:
    recoveries = sorted(set(recovered_sources or []))
    if not events:
        return {
            "observed_at": None,
            "health_observed_at": health_observed_at,
            "scope": "latest_retained_observation_batch",
            "event_count": 0,
            "counts": {
                "records_first_observed": 0,
                "records_corrected": 0,
                "records_absent_from_complete_snapshot": 0,
                "sources_recovered": len(recoveries),
            },
            "sources": [],
            "recovered_sources": recoveries,
            "limitations": [
                "No retained source-record changes were available for this publication."
            ],
        }
    latest_observed = max(event.first_observed_time for event in events)
    latest_events = [
        event for event in events if event.first_observed_time == latest_observed
    ]
    event_names = {
        "notification_first_observed": "records_first_observed",
        "source_record_corrected": "records_corrected",
        "source_status_changed": "records_absent_from_complete_snapshot",
    }
    counts = Counter(
        event_names[event.event_type]
        for event in latest_events
        if event.event_type in event_names
    )
    source_counts: dict[str, Counter[str]] = defaultdict(Counter)
    for event in latest_events:
        public_name = event_names.get(event.event_type)
        if public_name:
            source_counts[event.source_id][public_name] += 1
    keys = tuple(event_names.values())
    return {
        "observed_at": latest_observed,
        "health_observed_at": health_observed_at,
        "scope": "latest_retained_observation_batch",
        "event_count": sum(counts.values()),
        "counts": {
            **{key: counts[key] for key in keys},
            "sources_recovered": len(recoveries),
        },
        "sources": [
            {
                "source_id": source_id,
                **{key: source_counts[source_id][key] for key in keys},
            }
            for source_id in sorted(source_counts)
        ],
        "recovered_sources": recoveries,
        "limitations": [
            "The digest covers only the most recent retained observation timestamp, "
            "which may represent one source update rather than every source.",
            "A record absent from a complete snapshot is a source-status change, not "
            "evidence that an incident was remediated or withdrawn.",
            "Absence events are emitted only after a complete current snapshot.",
        ],
    }


def _build_search_assets(
    records: list[NormalizedNotification],
    *,
    detail_ids: set[str],
    generated_at: datetime,
) -> tuple[dict[str, Any], list[tuple[str, dict[str, Any]]]]:
    grouped: dict[tuple[str, str], list[NormalizedNotification]] = defaultdict(list)
    for record in records:
        grouped[(record.source_id, _search_year(record))].append(record)
    partitions: list[tuple[str, dict[str, Any]]] = []
    partition_metadata: list[dict[str, Any]] = []
    for (source_id, year), group in sorted(grouped.items()):
        ordered = sorted(
            group,
            key=lambda record: (_latest_date(record), record.source_record_id),
            reverse=True,
        )
        for offset in range(0, len(ordered), SEARCH_PARTITION_SIZE):
            page = offset // SEARCH_PARTITION_SIZE + 1
            partition_id = f"{source_id}-{year}-{page:03d}"
            partition_records = ordered[offset : offset + SEARCH_PARTITION_SIZE]
            facets = _search_facets(partition_records)
            payload_records = []
            for record in partition_records:
                payload = record.model_dump(mode="json")
                payload["has_detail_page"] = record.source_record_id in detail_ids
                payload_records.append(payload)
            payload = {
                "schema_version": "1.0",
                "partition_id": partition_id,
                "records": payload_records,
            }
            served_payload = canonical_json_bytes(payload).removesuffix(b"\n")
            payload_bytes = len(served_payload)
            if payload_bytes > SEARCH_PARTITION_MAX_BYTES:
                raise DataQualityError(
                    f"search partition {partition_id} is {payload_bytes} bytes; "
                    f"maximum is {SEARCH_PARTITION_MAX_BYTES}"
                )
            payload_sha256 = sha256_hex(served_payload)
            asset = f"{partition_id}-{payload_sha256[:16]}"
            partitions.append((asset, payload))
            partition_metadata.append(
                {
                    "id": partition_id,
                    "asset": asset,
                    "count": len(partition_records),
                    "bytes": payload_bytes,
                    "sha256": payload_sha256,
                    "query_bloom": _query_bloom(partition_records),
                    **facets,
                }
            )
    manifest = {
        "schema_version": "1.0",
        "generated_at": generated_at,
        "record_count": len(records),
        "partition_size": SEARCH_PARTITION_SIZE,
        "partition_max_bytes": SEARCH_PARTITION_MAX_BYTES,
        "query_routing": {
            "algorithm": "normalized_trigram_bloom",
            "normalization_version": NORMALIZATION_VERSION,
            "encoding": "hex",
            "bits": SEARCH_BLOOM_BITS,
            "hashes": SEARCH_BLOOM_HASHES,
            "minimum_query_length": 3,
        },
        "facets": _search_facets(records),
        "facet_counts": _search_facet_counts(records),
        "partitions": partition_metadata,
    }
    return manifest, partitions


def build_site_data(*, data_root: Path, output: Path) -> dict[str, Any]:
    store = PrivateStateStore(data_root)
    if store.dataset_class() != "real_source_data":
        raise DataQualityError("production site data requires real source-derived state")
    generated_at = datetime.now(UTC)
    source_health = build_source_health_report(data_root=data_root, generated_at=generated_at)
    if not source_health.passed:
        failed = ", ".join(
            f"{entry.source_id}:{entry.status}"
            for entry in source_health.sources
            if entry.status != "healthy"
        )
        raise DataQualityError(f"production source health gates failed: {failed}")
    health_states: dict[str, str] = {
        entry.source_id: entry.status for entry in source_health.sources
    }
    records_by_source = {
        source_id: store.load_records(source_id) for source_id in store.source_ids()
    }
    snapshots = store.all_snapshots()
    initial_quality = build_quality_report(
        dataset_class="real_source_data",
        records_by_source=records_by_source,
        snapshots=snapshots,
        source_health=health_states,
    )
    aggregates = [
        SourceAggregateRecord.model_validate(record.model_dump(mode="json"))
        for records in records_by_source.values()
        for record in records
        if getattr(record, "record_type", None) == "aggregate"
    ]
    notifications = [
        NormalizedNotification.model_validate(record.model_dump(mode="json"))
        for records in records_by_source.values()
        for record in records
        if getattr(record, "record_type", None) == "notification"
    ]
    for notification in notifications:
        exclude_temporal_conflicts(notification)
    regulatory_actions = [
        RegulatoryAction.model_validate(record.model_dump(mode="json"))
        for records in records_by_source.values()
        for record in records
        if getattr(record, "record_type", None) == "regulatory"
    ]
    anonymized_notification_rows = sum(
        int(record.value.value)
        for record in aggregates
        if record.publication_level == "anonymized_notification"
        and record.dimension == "notification_rows"
        and isinstance(record.value.value, int)
    )
    organizations = resolve_organizations(
        notifications,
        regulatory_actions,
        alias_catalogue=load_alias_catalogue(data_root / "reviews" / "organization-aliases.yml"),
    )
    organization_by_alias = {
        (alias.source_id, alias.normalized_name): identity.organization_id
        for identity in organizations
        for alias in identity.aliases
    }
    for notification in notifications:
        notification.canonical_organization_id = organization_by_alias.get(
            (notification.source_id, notification.named_entity.normalized_name)
        )
    for action in regulatory_actions:
        action.canonical_organization_id = organization_by_alias.get(
            (action.source_id, action.entity.normalized_name)
        )
    relationships, _relationship_decisions = apply_relationship_decisions(
        generate_candidates(notifications),
        catalogue=load_relationship_catalogue(data_root / "reviews" / "relationship-decisions.yml"),
    )
    all_events = store.load_events()
    events = [event for event in all_events if event.event_type != "notification_first_observed"]
    policies = load_source_policies()
    ordered_notifications = sorted(
        notifications,
        key=lambda record: (_latest_date(record), record.source_record_id),
        reverse=True,
    )
    detail_ids = _detail_record_ids(ordered_notifications)
    detail_notifications = [
        record for record in ordered_notifications if record.source_record_id in detail_ids
    ]
    detail_org_ids = {
        record.canonical_organization_id
        for record in detail_notifications
        if record.canonical_organization_id
    } | {
        action.canonical_organization_id
        for action in regulatory_actions
        if action.canonical_organization_id
    }
    detail_organizations = [
        identity for identity in organizations if identity.organization_id in detail_org_ids
    ]
    source_health_history = _build_source_health_history(
        data_root=data_root,
        current=source_health,
    )
    latest_health_snapshot = source_health_history["snapshots"][-1]
    summary_payload = {
        "schema_version": "1.0",
        "generated_at": generated_at,
        "tagline": "Official breach notices. Source by source.",
        "disclaimer": (
            "Breach Gazette reproduces or derives information from official public sources "
            "and does not independently verify the underlying events."
        ),
        "policies": policies,
        "snapshots": snapshots,
        "stats": {
            "aggregate_metrics": len(aggregates),
            "public_notifications": len(notifications),
            "anonymized_notification_rows": anonymized_notification_rows,
            "regulatory_actions": len(regulatory_actions),
            "organizations": len(organizations),
            "relationship_candidates": len(relationships),
            "corrections": len(events),
        },
        "detail_notifications": detail_notifications,
        "aggregates": aggregates,
        "regulatory_actions": regulatory_actions,
        "detail_organizations": detail_organizations,
        "relationships": relationships,
        "corrections": sorted(
            events,
            key=lambda event: (event.first_observed_time, event.event_id),
            reverse=True,
        )[:PUBLIC_CORRECTION_LIMIT],
        "update_digest": _build_update_digest(
            all_events,
            recovered_sources=latest_health_snapshot["recoveries_from_previous"],
            health_observed_at=latest_health_snapshot["generated_at"],
        ),
        "quality": initial_quality,
        "source_health": source_health,
        "source_health_history": source_health_history,
        "deferred_sources": [policy for policy in policies.values() if not policy.implemented],
    }
    require_public_safe(summary_payload, record_identity="publication-summary")
    search_manifest, search_partitions = _build_search_assets(
        ordered_notifications,
        detail_ids=detail_ids,
        generated_at=generated_at,
    )
    require_public_safe(search_manifest, record_identity="notification-search-manifest")
    final_quality: QualityReport = build_quality_report(
        dataset_class="real_source_data",
        records_by_source=records_by_source,
        snapshots=snapshots,
        public_payloads=[
            summary_payload,
            notifications,
            organizations,
            relationships,
            search_manifest,
        ],
        source_health=health_states,
    )
    summary_payload["quality"] = final_quality
    publication_checksum = sha256_hex(
        {
            "publication_summary": summary_payload,
            "search_manifest": search_manifest,
        }
    )
    manifest = PublicationManifest(
        generated_at=generated_at,
        dataset_class="real_source_data",
        record_counts={
            "aggregate_metrics": len(aggregates),
            "notifications": len(notifications),
            "anonymized_notification_rows": anonymized_notification_rows,
            "regulatory_actions": len(regulatory_actions),
            "organizations": len(organizations),
            "relationships": len(relationships),
            "corrections": len(events),
        },
        source_snapshots=snapshots,
        search_manifest_binding={"schema_version": "1.0", "sha256": sha256_hex(search_manifest)},
        publication_checksum=publication_checksum,
        publication_checksum_algorithm="sha256_canonical_json_v1",
        publication_checksum_scope="publication_summary_and_search_partition_digests",
        max_public_records=len(notifications),
        max_public_corrections=PUBLIC_CORRECTION_LIMIT,
        limitations=[
            "Incident relationships are candidates, not confirmed incident merges.",
            "Aggregate metrics remain separate from named notifications.",
            "Anonymized source rows are published only as grouped metrics.",
            "Static detail pages are bounded to the latest 250 records per incident source.",
            "The public correction history is bounded to the latest 250 observed changes.",
        ],
    )
    summary_payload["manifest"] = manifest
    output.mkdir(parents=True, exist_ok=True)
    (output / "notifications.json").unlink(missing_ok=True)
    search_output = output / "search-partitions"
    search_output.mkdir(parents=True, exist_ok=True)
    for existing in search_output.glob("*.json"):
        existing.unlink()
    for asset, payload in search_partitions:
        atomic_write_json(search_output / f"{asset}.json", payload)
    atomic_write_json(output / "publication.json", summary_payload)
    atomic_write_json(output / "search-manifest.json", search_manifest)
    atomic_write_json(output / "source-health.json", source_health)
    atomic_write_json(output / "organizations.json", organizations)
    atomic_write_json(output / "relationships.json", relationships)
    atomic_write_json(output / "quality-report.json", final_quality)
    atomic_write_json(output / "publication-manifest.json", manifest)
    return {
        "output": str(output),
        "publication_checksum": publication_checksum,
        "records": manifest.record_counts,
        "search_partitions": len(search_partitions),
        "quality_passed": final_quality.passed,
    }


def audit_public_tree(
    path: Path,
    *,
    max_files: int = PUBLIC_TREE_MAX_FILES,
    max_bytes: int = PUBLIC_TREE_MAX_BYTES,
    max_html_files: int = PUBLIC_TREE_MAX_HTML_FILES,
    max_html_bytes: int = PUBLIC_TREE_MAX_HTML_BYTES,
) -> dict[str, Any]:
    if not path.exists() or not path.is_dir():
        raise ValueError("public tree does not exist")
    if path.is_symlink():
        raise DataQualityError("public tree audit failed: public tree root must not be a symlink")
    forbidden = (
        "tests/fixtures",
        'dataset_class":"test_fixture',
        '<script src="http',
        "google-analytics",
        "googletagmanager",
    )
    scanned_files = 0
    scanned_bytes = 0
    html_files = 0
    violations: list[str] = []
    for file in sorted(path.rglob("*")):
        relative = file.relative_to(path)
        if file.is_symlink():
            violations.append(f"{relative}: symbolic links are not allowed in the public tree")
            continue
        if not file.is_file():
            continue
        if (
            any(part.startswith(".") for part in relative.parts)
            and relative not in PUBLIC_TREE_ALLOWED_HIDDEN_PATHS
        ):
            violations.append(f"{relative}: hidden paths are not allowed in the public tree")
        if file.name.casefold() in PUBLIC_TREE_FORBIDDEN_NAMES:
            violations.append(f"{relative}: sensitive filename is not allowed in the public tree")
        suffix = file.suffix.casefold()
        font = PUBLIC_FONTS.get(relative.as_posix())
        if font:
            if file.stat().st_size > 50_000 or sha256_hex(file.read_bytes()) != font:
                violations.append(f"{relative}: unrecognised font")
            if not (path / "fonts" / "OFL.txt").is_file():
                violations.append(f"{relative}: missing font licence")
        elif (
            suffix not in PUBLIC_TREE_ALLOWED_SUFFIXES
            and file.name not in PUBLIC_TREE_ALLOWED_EXTENSIONLESS
        ):
            violations.append(f"{relative}: file type is not allowed in the public tree")
        size = file.stat().st_size
        scanned_files += 1
        scanned_bytes += size
        if suffix == ".html":
            html_files += 1
            if size > max_html_bytes:
                violations.append(f"{file}: HTML page exceeds {max_html_bytes} bytes")
        if size > 15_000_000:
            violations.append(f"{file}: file exceeds 15 MB")
            continue
        if suffix not in {".html", ".css", ".js", ".json", ".xml", ".txt", ".csv", ".svg"}:
            continue
        text = file.read_text(encoding="utf-8", errors="replace").casefold()
        for marker in forbidden:
            if marker.casefold() in text:
                violations.append(f"{file}: forbidden marker {marker}")
    if scanned_files > max_files:
        violations.append(f"public tree has {scanned_files} files; budget is {max_files}")
    if scanned_bytes > max_bytes:
        violations.append(f"public tree has {scanned_bytes} bytes; budget is {max_bytes}")
    if html_files > max_html_files:
        violations.append(f"public tree has {html_files} HTML pages; budget is {max_html_files}")
    if violations:
        raise DataQualityError("public tree audit failed: " + "; ".join(violations[:10]))
    return {
        "path": str(path),
        "files": scanned_files,
        "bytes": scanned_bytes,
        "html_files": html_files,
        "budgets": {
            "max_files": max_files,
            "max_bytes": max_bytes,
            "max_html_files": max_html_files,
            "max_html_bytes": max_html_bytes,
        },
        "passed": True,
    }
