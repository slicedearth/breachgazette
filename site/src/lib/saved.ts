const prefix = "breachgazette.";
export function readSetting(key: string) {
  try {
    return localStorage.getItem(prefix + key);
  } catch {
    return null;
  }
}
export function writeSetting(key: string, value: string) {
  try {
    localStorage.setItem(prefix + key, value);
    return true;
  } catch {
    return false;
  }
}
export function list(key: string, limit: number) {
  try {
    const items: unknown = JSON.parse(readSetting(key) ?? "[]");
    if (Array.isArray(items))
      return items
        .slice(0, limit)
        .filter((v): v is string => typeof v === "string" && v.length <= 4096);
  } catch {
    /* An unreadable preference must not block the register. */
  }
  return [];
}
export const savedIds = () => new Set(list("notices", 500));
export const searches = () => list("searches", 25);
export function showSavedCount() {
  const count = document.querySelector("#saved-count");
  if (count) count.textContent = savedIds().size.toLocaleString().replace(/^0$/, "");
}
export function toggleSaved(key: string, value: string, limit: number) {
  const values = list(key, limit);
  if (values.includes(value))
    return writeSetting(key, JSON.stringify(values.filter((v) => v !== value)));
  if (values.length >= limit || value.length > 4096) return false;
  return writeSetting(key, JSON.stringify([value, ...values]));
}
export function feedback(text: string) {
  const status = document.querySelector<HTMLElement>("#toast")!;
  status.textContent = text;
  status.hidden = false;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => (status.hidden = true), 3000);
}
let timer: number | undefined;
