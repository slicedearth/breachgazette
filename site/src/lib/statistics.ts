import type { Aggregate, Notification } from "./types";
import { noticeDate } from "./noticeDate";

export const statistics = [
  {
    id: "oaic_ndb",
    name: "Australia",
    path: "australia/",
    unit: "OAIC notifications by month",
    dimension: "notifications_by_month",
  },
  {
    id: "nsw_mndb_aggregate",
    name: "New South Wales",
    path: "australia/nsw/",
    unit: "IPC scheme snapshots",
    dimension: null,
  },
  {
    id: "france_cnil",
    name: "France",
    path: "france/",
    unit: "CNIL notification rows by month",
    dimension: "notification_month",
  },
  {
    id: "netherlands_ap",
    name: "Netherlands",
    path: "netherlands/",
    unit: "AP notifications by year",
    dimension: "breach_notifications_received",
  },
  {
    id: "united_kingdom_ico",
    name: "United Kingdom",
    path: "united-kingdom/",
    unit: "ICO reports by quarter",
    dimension: "reporting_quarter",
  },
] as const;

export function annualNotices(records: Notification[]) {
  const counts = new Map<string, Map<string, number>>();
  for (const record of records) {
    const year = noticeDate(record)?.slice(0, 4);
    if (!year) continue;
    const group = counts.get(record.source_id) ?? new Map<string, number>();
    group.set(year, (group.get(year) ?? 0) + 1);
    counts.set(record.source_id, group);
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([source, years]) => ({
      source,
      years: [...years].sort(([a], [b]) => b.localeCompare(a)),
    }));
}

// Use only one published series. Totals, causes and industries can overlap.
export function series(rows: Aggregate[], source: (typeof statistics)[number]) {
  return rows
    .filter((r) => r.source_id === source.id && r.dimension === source.dimension)
    .map((r) => {
      const month =
        [
          "January",
          "February",
          "March",
          "April",
          "May",
          "June",
          "July",
          "August",
          "September",
          "October",
          "November",
          "December",
        ].indexOf(r.category) + 1;
      const year = (
        source.id === "oaic_ndb" && month < Number(r.reporting_period_start.slice(5, 7))
          ? r.reporting_period_end
          : r.reporting_period_start
      ).slice(0, 4);
      const period =
        source.id === "netherlands_ap"
          ? year
          : source.id === "oaic_ndb"
            ? r.category + " " + year
            : r.category;
      const order = source.id === "oaic_ndb" ? year + "-" + String(month).padStart(2, "0") : period;
      return { period, order, value: r.value.value };
    })
    .sort((a, b) => b.order.localeCompare(a.order));
}
