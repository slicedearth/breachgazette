# Data dictionary

Aggregate metric identity includes reporting period, dimension, category,
parent category, unit and population scope. Sector totals are headings for their
cause breakdowns. Exact repeated source-of-breach cells may resolve to one
metric only when all fields agree; they are recorded in snapshot notes and
discovery counts. Different values or scopes are never consolidated. A private
reviewed identity bridge preserves every legacy ID. Historical events remain
unchanged in the private event store.

`local_last_observed_time` records the latest successful observation, including
unchanged snapshots. `local_last_material_change_time` records a first
observation or material correction under the current comparator. Older state
may leave the latter null; it is not inferred from retrieval time. Atom entry
`updated` values use the material-change time when known. Legacy records with
no known material-change time retain their observation-based timestamp; the
feed does not invent a historical correction date.

| Contract | Meaning |
| --- | --- |
| `SourcePolicy` | Reviewed semantics, dated rights assessment, limits, and correction boundary |
| `SourceSnapshot` | One bounded retrieval attempt and completeness state |
| `SourceAggregateRecord` | One source-published aggregate cell |
| `SourceAnonymizedNotificationRecord` | One notification row with no organization identity and explicit source date precision |
| `SourceNotificationRecord` | One named source notification row |
| `SourceRegulatoryRecord` | One reviewed legal-status event |
| `NormalizedNotification` | Notification plus publication-time organization ID |
| `OrganizationIdentity` | Exact or reviewed organization aliases |
| `AliasReviewDecision` | Approved or rejected evidence-bearing alias review |
| `AliasProposal` | Private non-operative lead for human alias review |
| `IncidentGroupCandidate` | Explainable, unconfirmed cross-source relationship |
| `RelationshipReviewDecision` | Confirmed-related, rejected, or unresolved relationship review |
| `NotificationChange` | Immutable snapshot comparison event |
| `SourceMonitoringPolicy` | Freshness and source-count drift thresholds |
| `SourceHealthReport` | Non-sensitive update and snapshot health states |
| `QualityReport` | Machine-readable publication checks and source health |
| `PublicationManifest` | Data class, counts, checksums, snapshots, and limits |
| `RetentionPolicy` | Managed state directories, report retention, and byte bounds |

Alias proposals and review-decision catalogues are private operational state.
The public repository contains only their contracts and empty synthetic
catalogue fixtures.

The browser-search manifest lists global facets, bounded partition metadata,
and a deterministic hex-encoded trigram Bloom value for each partition. Each
partition contains at most 250 public notices. The register index contains
search and list fields, a dictionary of repeated terms and a group per
partition, in manifest order. It omits source notes and incident chronology.
The notice date uses regulator submission, then public notification, then
regulator publication. A missing date is never filled from an incident date.
CSV export uses the verified details of all matches across all pages.

All provenance-bearing records include source ID, record ID, safe official URL,
revision, SHA-256 checksum, source completeness, retrieval time, first and last
local observation, parser and normalization versions, and limitations.
Date observations also retain source precision, including month-level dates.
The implemented CNIL and UK ICO paths validate anonymous rows transiently and
store only grouped `SourceAggregateRecord` metrics. The UK path first groups
rows by source report reference and excludes unresolved reporting-period
conflicts, reducing privacy and repository-size risk.

The Netherlands AP path publishes five attributed annual aggregate values.
The annual notification total, cyberattack-cause count, and account-takeover
count remain distinct source-defined dimensions. They are not an additive
breakdown, and their records contain no organization identities.
