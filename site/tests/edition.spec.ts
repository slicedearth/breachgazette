import { test, expect } from "@playwright/test";
import { changesFor } from "../src/lib/corrections";
import { freshness } from "../src/lib/freshness";
import { noticeDate } from "../src/lib/noticeDate";

test("only dated public fields and counts enter a correction", () => {
  const before_value = {
    named_entity: "Private name",
    dates: [{ meaning: "occurrence_start", normalized_date: "2025-12-01" }],
    affected_population: { count: 0 },
  };
  const after_value = {
    notes: "Free text",
    dates: [
      { meaning: "occurrence_start", normalized_date: "2025-12-02" },
      { meaning: "unknown", normalized_date: "2025-01-09" },
    ],
    affected_population: { count: 15, estimated: true },
  };
  expect(
    changesFor({
      event_type: "source_record_corrected",
      before_value,
      after_value,
    }),
  ).toEqual([
    { name: "Residents affected", before: "0", after: "Est. 15" },
    { name: "Incident start", before: "1 Dec 2025", after: "2 Dec 2025" },
  ]);
  expect(
    changesFor({
      event_type: "source_status_changed",
      before_value,
      after_value: null,
    }),
  ).toEqual([]);
  expect(
    changesFor({
      event_type: "source_record_corrected",
      before_value: {},
      after_value: {
        dates: [{ meaning: "occurrence_start", normalized_date: "2026-02-30" }],
      },
    }),
  ).toEqual([]);
});
test("notice date never falls back to an incident or observation", () => {
  const item = {
    meaning: "occurrence_start",
    normalized_date: "2026-01-09",
    origin: "source_observed",
    raw_value: null,
    state: "present",
  };
  expect(noticeDate({ dates: [item] })).toBeNull();
  expect(
    noticeDate({
      dates: [
        item,
        {
          ...item,
          meaning: "regulator_submission_date",
          normalized_date: "2026-01-03",
        },
      ],
    }),
  ).toBe("2026-01-03");
});
test("freshness follows the collection clock and preserves failures", () => {
  const start = "2026-01-01T00:00:00Z",
    limit = Date.parse(start) + 86400000;
  expect(freshness(start, 24, "healthy", limit)?.status).toBe("Current");
  expect(freshness(start, 24, "healthy", limit + 1)?.status).toBe("Overdue");
  expect(freshness(start, 24, "failed", limit)?.status).toBeNull();
  expect(freshness("invalid", 24, "healthy")).toBeNull();
});
test("RSS lists only notices from the chosen register", async ({ request }) => {
  const response = await request.get("/feeds/washington.rss.xml");
  expect(response.ok()).toBeTruthy();
  const body = await response.text();
  expect(body).toContain("fixture-wa-1");
  expect(body).toContain("Notice date: 2026-01-02");
  expect(body).not.toMatch(
    /fixture-ca-1|source_checksum|Synthetic test fixture/,
  );
});
