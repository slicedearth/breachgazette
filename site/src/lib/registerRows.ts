import { date, label } from "./format";
import { noticeDate } from "./noticeDate";
import type { Notification } from "./types";
import type { Result } from "./registerIndex";
import { savedIds, showSavedCount, toggleSaved, feedback } from "./saved";
const base = import.meta.env.BASE_URL;
const names: Record<string, string> = {
  california: "Attorney General",
  massachusetts: "OCABR",
  washington: "Attorney General",
  nsw_public_notifications: "IPC NSW",
};
export const viewer = (id: string) =>
  base + "latest/#" + new URLSearchParams({ query: id, record: id });
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export function icon(symbol: string) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    use = document.createElementNS(ns, "use");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  use.setAttribute("href", base + "symbols.svg#" + symbol);
  svg.append(use);
  return svg;
}
function link(text: string, href: string) {
  const a = el("a", text);
  a.href = href;
  return a;
}
export function details(record: Notification, dialog = false) {
  const body = el("div", "", "detail");
  const dl = el("dl");
  const add = (term: string, value: string | null | undefined) => {
    if (!value) return;
    const entry = el("div");
    entry.append(el("dt", term), el("dd", value));
    dl.append(entry);
  };
  add("Role", label(record.named_entity.role));
  add("Register", record.regulator);
  for (const item of record.dates)
    if (item.normalized_date) add(label(item.meaning), date(item.normalized_date));
  const people = record.affected_population;
  if (people?.count != null)
    add(people.scope, (people.estimated ? "Est. " : "") + people.count.toLocaleString());
  add("Cause", record.breach_cause?.source_label ?? record.breach_cause?.normalized_label);
  add(
    "Information involved",
    record.information_categories
      .map((i) => i.source_label || label(i.normalized_label))
      .join(", "),
  );
  add("Notice ID", record.source_record_id);
  const links = el("div", "", "recordlinks");
  const url = new URL(record.source_detail_url ?? record.source_url);
  if (url.protocol === "https:") {
    const original = link("Open official source", url.href);
    original.rel = "external noopener noreferrer";
    links.append(original);
  }
  if (record.has_detail_page)
    links.append(
      link(
        "Full notice",
        base + "notifications/" + encodeURIComponent(record.source_record_id) + "/",
      ),
    );
  if (dialog || !record.has_detail_page)
    links.append(link("Open this record link", viewer(record.source_record_id)));
  if (record.canonical_organization_id)
    links.append(
      link(
        "Organisation profile",
        base + "organizations/#" + encodeURIComponent(record.canonical_organization_id),
      ),
    );
  body.append(dl, links);
  const more = el("details");
  more.append(el("summary", "Source notes"));
  for (const note of [
    record.reporting_scheme,
    label(record.publication_level),
    ...record.limitations,
  ])
    more.append(el("p", note));
  more.append(
    el(
      "p",
      "First seen " +
        date(record.local_first_observed_time) +
        " · Last checked " +
        date(record.local_last_observed_time),
    ),
  );
  body.append(more);
  return body;
}
export function resultTable(records: Result[], template: HTMLElement) {
  const wrapper = template.cloneNode(false) as HTMLElement;
  const head = template.querySelector("thead")!.cloneNode(true);
  const table = el("table", "", "notification-table");
  table.append(head);
  wrapper.append(table);
  const tbody = table.createTBody();
  for (const r of records) {
    const row = tbody.insertRow();
    row.dataset.key = r.source_record_id;
    row.dataset.source = r.source_id;
    const name = el("th");
    name.scope = "row";
    name.dataset.label = "Reported by";
    name.append(
      link(
        r.named_entity.source_name,
        r.has_detail_page
          ? base + "notifications/" + encodeURIComponent(r.source_record_id) + "/"
          : viewer(r.source_record_id),
      ),
    );
    if (r.named_entity.role !== "notifying_entity")
      name.append(el("small", label(r.named_entity.role)));
    row.append(name);
    const cell = (title: string, value: string) => {
      const td = row.insertCell();
      td.dataset.label = title;
      td.textContent = value;
      return td;
    };
    cell("Jurisdiction", r.jurisdiction);
    cell("Notice date", date(noticeDate(r)));
    const p = r.affected_population,
      affected = cell("Affected", "");
    if (p?.count == null) affected.append(el("small", "Not listed"));
    else affected.textContent = (p.estimated ? "Est. " : "") + p.count.toLocaleString();
  }
  return wrapper;
}

export function enhanceRows(
  root: HTMLElement,
  getDetail: (key: string) => Promise<Notification>,
  removed: () => void,
  fresh: Set<string>,
) {
  const saved = savedIds();
  for (const row of root.querySelectorAll<HTMLTableRowElement>("tbody tr[data-key]")) {
    const key = row.dataset.key!,
      source = row.dataset.source!;
    const [name, state, , pop] = Array.from(row.cells);
    const a = name!.querySelector("a")!;
    if (a.href.includes("/notifications/") || window.innerWidth <= 760)
      a.setAttribute("aria-expanded", "false");
    if (fresh.has(key)) name!.prepend(el("span", "New", "new"));
    const stateName = state!.textContent!;
    const location = el("span");
    location.append(el("b", stateName), el("small", names[source] ?? label(source)));
    state!.replaceChildren(location);
    if (Object.hasOwn(names, source)) state!.prepend(icon("map-" + source));
    if (!pop!.querySelector("small")) {
      pop!.append(el("span", pop!.textContent === "1" ? " resident" : " residents", "unit"));
    }
    const bookmark = el("button", "", "book");
    bookmark.setAttribute("aria-pressed", String(saved.has(key)));
    bookmark.setAttribute("aria-label", "Save " + a.textContent);
    bookmark.append(icon("i-save"));
    bookmark.onclick = () => {
      if (!toggleSaved("notices", key, 500)) {
        feedback("Could not save. Check browser storage or remove a bookmark.");
        return;
      }
      const on = savedIds().has(key);
      bookmark.setAttribute("aria-pressed", String(on));
      showSavedCount();
      if (!on) removed();
    };
    const toggle = el("button", "", "toggle");
    toggle.setAttribute("aria-label", "View record details");
    toggle.setAttribute("aria-expanded", "false");
    toggle.append(icon("i-add"));
    name!.append(bookmark, toggle);
    const expand = async () => {
      const open = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!open));
      a.setAttribute("aria-expanded", String(!open));
      if (open) {
        row.nextElementSibling?.remove();
        return;
      }
      const entry = el("tr", "", "expanded"),
        content = entry.insertCell();
      content.colSpan = 4;
      content.dataset.label = "Details";
      content.textContent = "Opening notice…";
      row.after(entry);
      try {
        const record = await getDetail(key);
        if (entry.isConnected) content.replaceChildren(details(record));
      } catch {
        content.textContent = "Could not verify this notice. Close and reopen to retry.";
      }
    };
    row.addEventListener("click", (e) => {
      if (
        !(e.target instanceof Element) ||
        e.target.closest(".book") ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      )
        return;
      if (e.target.closest("a") && !a.href.includes("/notifications/") && window.innerWidth > 760)
        return;
      e.preventDefault();
      void expand();
    });
  }
}
