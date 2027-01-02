# Privacy policy

Breach Gazette is a privacy-minimised publication of organization-level
information from official public sources.

## Retained source fields

The data model retains source and record identifiers, official organization or
agency name, the source-defined entity role, jurisdiction, regulator,
reporting scheme, publication level, coverage type, source dates with explicit
meanings, affected-population measures where published, bounded cause and
information-category labels, source revision, observation times, source link,
and limitations.

Organization names are public source labels. Exact normalization and reviewed
aliases may connect those labels, but similarity creates private review
proposals only and does not merge identities. Alias and relationship review
catalogues remain under the private data root; only the minimised effect of an
approved decision can enter generated public output.

## Excluded fields

Breach Gazette excludes victim names, personal email addresses, telephone
numbers, street addresses, personal identifiers, credentials, contact fields,
complete narratives, complete breach letters, sample notification letters,
complete regulator decisions, attachments, portal form state, and source
cookies. A complete public source page is not republished.

There are no accounts, visitor profiles, analytics, cookies, remote fonts,
search telemetry, or notification promises. Search, filters and formula-safe CSV export
run locally. The register index, detailed records and feeds use only public
fields. Copied links include filters in the URL fragment. This is omitted
from HTTP requests but visible to anyone who receives the link.

Bookmarks (notice IDs), saved filters and the selected theme use local browser
storage. Saving a search also stores an edition timestamp and a session
reference to mark newer notices. Remove items under Saved or clear site data
to reset all preferences. Anyone with access to that browser profile may see
these items. The site does not sync them to an account.

Breach Gazette does not add application analytics or request logging. As the
static hosting and CDN provider, Netlify may process ordinary request metadata
such as IP address, requested path, user agent, and timestamp under its own
service terms. Search filters in URL fragments are not sent with those
requests. Optional Netlify analytics or log-export features should remain
disabled unless this policy is reviewed first.
The source/year partition paths requested for notice details or exports can reveal access
patterns to the host even though the literal query is absent. The Bloom index
is derived from public records and is not an encryption or secrecy mechanism.

## Private and public data

Raw retrievals and durable production state live at the operator-configured
`BREACHGAZETTE_DATA_ROOT`, outside the public source repository. The public
build receives only a temporary, validated, derived publication directory. The
public repository contains synthetic fixtures labelled `test_fixture` and
empty review-catalogue schemas; production commands reject fixture state.
Generated publication output is not committed, and Netlify receives only the
audited static tree.

To delete local operational data, stop update and build processes, verify the
exact configured private root, and remove that root through the operator's
normal recoverable deletion procedure. If that root is synchronized through a
private Git repository or backup, the same deletion review must cover repository
history and retained backup copies. Deleting private state also deletes local
observation history. Public correction requests should identify the official
source and field without supplying personal data.
