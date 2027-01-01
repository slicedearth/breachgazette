import type { Notification, SearchManifest } from "./types";
import { noticeDate } from "./noticeDate";

export const INDEX_LIMIT = 12_000_000;
export type Result = Pick<
  Notification,
  | "source_id"
  | "source_record_id"
  | "jurisdiction"
  | "regulator"
  | "reporting_scheme"
  | "publication_level"
  | "breach_cause"
  | "canonical_organization_id"
  | "has_detail_page"
  | "local_first_observed_time"
> & {
  named_entity: Pick<Notification["named_entity"], "source_name" | "role">;
  dates: Pick<Notification["dates"][number], "meaning" | "normalized_date">[];
  affected_population?: Pick<
    NonNullable<Notification["affected_population"]>,
    "count" | "estimated"
  > | null;
  information_categories: { normalized_label: string }[];
};

export function encodeIndex(records: Notification[][], manifestDigest: string) {
  const words = new Map<string, number>();
  const id = (s: string) => {
    if (!words.has(s)) words.set(s, words.size);
    return words.get(s)!;
  };
  // Positions follow the verified manifest, so a result points to exactly one detail partition.
  const groups = records.map((group) =>
    group.map((r) => [
      id(r.source_id),
      r.source_record_id,
      r.named_entity.source_name,
      id(r.named_entity.role),
      id(r.jurisdiction),
      id(r.regulator),
      id(r.reporting_scheme),
      id(r.publication_level),
      noticeDate(r),
      r.affected_population?.count ?? null,
      !!r.affected_population?.estimated,
      r.information_categories.map((v) => id(v.normalized_label)),
      id(r.breach_cause?.normalized_label ?? ""),
      !!r.has_detail_page,
      r.canonical_organization_id ?? null,
      id(r.local_first_observed_time),
    ]),
  );
  return JSON.stringify({ version: 1, manifestDigest, words: [...words.keys()], groups });
}

export function decodeIndex(input: unknown, manifest: SearchManifest, digest: string) {
  const data = input as {
    version: number;
    manifestDigest: string;
    words: unknown[];
    groups: unknown[][];
  };
  if (
    data?.version !== 1 ||
    data.manifestDigest !== digest ||
    !Array.isArray(data.words) ||
    !Array.isArray(data.groups) ||
    data.groups.length !== manifest.partitions.length
  )
    throw Error("Wrong register generation");
  const word = (i: unknown) => {
    if (typeof i !== "number" || !Number.isSafeInteger(i) || typeof data.words[i] !== "string")
      throw Error("Unknown index term");
    return data.words[i] as string;
  };
  const locations = new Map<string, number>();
  const records: Result[] = [];
  data.groups.forEach((rows, position) => {
    if (!Array.isArray(rows) || rows.length !== manifest.partitions[position]!.count)
      throw Error("Incomplete index");
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 16) throw Error("Unexpected index row");
      const [
        source,
        key,
        name,
        role,
        place,
        regulator,
        scheme,
        level,
        date,
        count,
        estimated,
        info,
        cause,
        detail,
        org,
        observed,
      ] = row;
      if (
        typeof key !== "string" ||
        locations.has(key) ||
        typeof name !== "string" ||
        !Array.isArray(info) ||
        !(date === null || (typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date))) ||
        !(count === null || (Number.isSafeInteger(count) && count >= 0)) ||
        typeof estimated !== "boolean" ||
        typeof detail !== "boolean" ||
        !(org === null || typeof org === "string")
      )
        throw Error("Invalid index row");
      locations.set(key, position);
      records.push({
        source_id: word(source),
        source_record_id: key,
        named_entity: { source_name: name, role: word(role) },
        jurisdiction: word(place),
        regulator: word(regulator),
        reporting_scheme: word(scheme),
        publication_level: word(level),
        dates: date ? [{ meaning: "notice", normalized_date: date }] : [],
        affected_population: { count, estimated },
        information_categories: info.map((i) => ({ normalized_label: word(i) })),
        breach_cause: word(cause) ? { normalized_label: word(cause), source_label: null } : null,
        has_detail_page: detail,
        canonical_organization_id: org,
        local_first_observed_time: word(observed),
      });
    }
  });
  return { records, locations };
}
