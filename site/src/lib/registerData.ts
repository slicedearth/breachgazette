import { decodeIndex, INDEX_LIMIT, type Result } from "./registerIndex";
import { matchesPartition, type FilterState } from "./search";
import {
  boundedResponseBytes,
  validateSearchManifest,
  validateSearchPartition,
} from "./searchValidation";
import type { Notification, SearchPartitionMetadata } from "./types";

async function load(path: string, max: number, digest?: string, signal?: AbortSignal) {
  const response = await fetch(import.meta.env.BASE_URL + "data/" + path + ".json", {
    credentials: "same-origin",
    signal: signal ?? null,
  });
  const bytes = await boundedResponseBytes(response, max);
  if (digest) {
    const actual = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    if (actual !== digest) throw Error("Register integrity check failed");
  }
  return {
    body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown,
    size: bytes.length,
  };
}

export async function openRegister(digest: string, indexDigest: string) {
  const manifest = validateSearchManifest(
    (await load("notifications/manifest", 5_000_000, digest)).body,
  );
  let index: ReturnType<typeof decodeIndex> | undefined;
  const cache = new Map<string, Notification[]>();
  const locations = new Map<string, SearchPartitionMetadata>();

  async function loadPartition(p: SearchPartitionMetadata, signal: AbortSignal) {
    if (cache.has(p.id)) return cache.get(p.id)!;
    const { body, size } = await load("notifications/" + p.asset, p.bytes, p.sha256, signal);
    if (size !== p.bytes) throw Error("Incorrect partition size");
    const { records } = validateSearchPartition(body, p.id, p.count);
    cache.set(p.id, records);
    for (const record of records) locations.set(record.source_record_id, p);
    return records;
  }
  async function batch(parts: SearchPartitionMetadata[], signal: AbortSignal) {
    const records: Notification[] = [];
    for (let i = 0; i < parts.length; i += 4) {
      signal.throwIfAborted();
      const groups = await Promise.all(parts.slice(i, i + 4).map((p) => loadPartition(p, signal)));
      records.push(...groups.flat());
    }
    return records;
  }
  async function search(filters: FilterState, signal: AbortSignal) {
    // Older editions predate the HTML binding and must use the original partition route.
    if (!digest || !indexDigest) {
      const parts = manifest.partitions.filter((p) => matchesPartition(p, filters, manifest));
      return { records: await batch(parts, signal), loaded: parts.length };
    }
    if (!index) {
      const { body } = await load("register", INDEX_LIMIT, indexDigest, signal);
      index = decodeIndex(body, manifest, digest);
    }
    return { records: index.records, loaded: 0 };
  }
  function location(key: string) {
    const position = index?.locations.get(key);
    const part = position === undefined ? locations.get(key) : manifest.partitions[position];
    if (!part) throw Error("Notice outside register");
    return part;
  }
  async function complete(rows: Result[], signal: AbortSignal) {
    const parts = [...new Set(rows.map((r) => location(r.source_record_id)))];
    const all = await batch(parts, signal);
    const lookup = new Map(all.map((r) => [r.source_record_id, r]));
    return rows.map((r) => {
      const full = lookup.get(r.source_record_id);
      if (!full || full.source_id !== r.source_id) throw Error("Missing notice");
      return full;
    });
  }
  return { manifest, search, complete };
}
