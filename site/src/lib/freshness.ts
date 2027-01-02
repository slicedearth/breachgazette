export function freshness(
  completed: string,
  limit: number,
  status: string,
  now = Date.now(),
) {
  const hours = (now - Date.parse(completed)) / 3_600_000;
  if (!Number.isFinite(hours) || hours < 0 || !(limit > 0)) return null;
  const elapsed =
    hours < 1
      ? "Under an hour"
      : hours < 48
        ? Math.floor(hours) + " h"
        : Math.floor(hours / 24) + " days";
  const overdue = hours > limit;
  return {
    elapsed,
    overdue,
    status: status !== "healthy" ? null : overdue ? "Overdue" : "Current",
  };
}
