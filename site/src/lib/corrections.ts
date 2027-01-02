import type { CorrectionEvent } from "./types";
import { date } from "./format";

const fields = {
  regulator_submission_date: "Filed with regulator",
  public_notification_date: "Public notice",
  regulator_publication_date: "Published by regulator",
  occurrence_start: "Incident start",
  occurrence_end: "Incident end",
  discovery_date: "Discovered",
  awareness_date: "Became aware",
  consumer_notification_date: "Consumer notice",
};
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
// Never reproduce arbitrary snapshot text or withdrawn names in the change log.
function publicFields(value: unknown) {
  const result = new Map<string, string>();
  if (!object(value)) return result;
  const population = value.affected_population;
  if (
    object(population) &&
    typeof population.count === "number" &&
    Number.isSafeInteger(population.count) &&
    population.count >= 0
  )
    result.set(
      "Residents affected",
      (population.estimated === true ? "Est. " : "") +
        population.count.toLocaleString("en-AU"),
    );
  if (Array.isArray(value.dates)) {
    for (const [key, name] of Object.entries(fields)) {
      const dates = new Set<string>();
      for (const item of value.dates) {
        if (!object(item) || item.meaning !== key) continue;
        const day = item.normalized_date;
        if (
          typeof day === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(day) &&
          Number.isFinite(Date.parse(day)) &&
          new Date(day).toISOString().startsWith(day)
        )
          dates.add(day);
      }
      if (dates.size) result.set(name, [...dates].sort().map(date).join(", "));
    }
  }
  return result;
}
export function changesFor(
  event: Pick<CorrectionEvent, "event_type" | "before_value" | "after_value">,
) {
  if (
    event.event_type !== "source_record_corrected" ||
    !object(event.before_value) ||
    !object(event.after_value)
  )
    return [];
  const before = publicFields(event.before_value),
    after = publicFields(event.after_value);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((name) => before.get(name) !== after.get(name))
    .map((name) => ({
      name,
      before: before.get(name) ?? "Not listed",
      after: after.get(name) ?? "Not listed",
    }));
}
