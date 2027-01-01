import type { Notification } from "./types";

// Incident and discovery dates belong in the chronology, never in the notice column.
export function noticeDate(record: Pick<Notification, "dates">) {
  for (const meaning of [
    "regulator_submission_date",
    "public_notification_date",
    "regulator_publication_date",
  ]) {
    const date = record.dates.find(
      (item) => item.meaning === meaning && item.normalized_date,
    );
    if (date) return date.normalized_date;
  }
  return null;
}
export function noticeOrder(
  left: Notification,
  right: Notification,
  sort = "",
) {
  const tie = left.source_record_id.localeCompare(right.source_record_id);
  if (sort === "organization")
    return (
      left.named_entity.source_name.localeCompare(
        right.named_entity.source_name,
      ) || tie
    );
  const a = noticeDate(left),
    b = noticeDate(right);
  if (sort === "oldest")
    return (a ?? "9999-99").localeCompare(b ?? "9999-99") || tie;
  return (b ?? "").localeCompare(a ?? "") || -tie;
}
