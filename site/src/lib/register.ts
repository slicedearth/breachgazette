import { openRegister } from "./registerData";
import { criteria, filtersFor } from "./registerFilters";
import { el, details, enhanceRows, resultTable } from "./registerRows";
import { pagination } from "./registerPagination";
import { matchesRecord, queryTokens } from "./search";
import { noticeOrder } from "./noticeDate";
import { notificationCsv } from "./searchExport";
import { enhanceStaticPageJumps } from "./pageJump";
import { NOTIFICATIONS_PER_PAGE as size } from "./notifications";
import {
  feedback,
  showSavedCount,
  readSetting,
  writeSetting,
  savedIds,
  searches,
  toggleSaved,
} from "./saved";
import type { Result } from "./registerIndex";
import { label } from "./format";

const number = (n: number) => n.toLocaleString("en-AU");
const visitsKey = "last-visit";
const sessionKey = "breachgazette.previous-edition";
export async function start() {
  const root = document.querySelector<HTMLElement>("#register")!;
  const field = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const results = field("[data-results]"),
    count = field("#count"),
    retry = field("[data-search-retry]");
  const dialog = field<HTMLDialogElement>("[data-record-dialog]");
  const saved = root.dataset.saved === "yes";
  const exporter = field<HTMLButtonElement>("[data-export-results]");
  const copy = field<HTMLButtonElement>("#copy");
  const save = field<HTMLButtonElement>("#save-search");
  const initial = field("[data-static]").cloneNode(true) as HTMLElement;
  const template = initial.querySelector<HTMLElement>(".table-wrap")!;
  const facets = field<HTMLDetailsElement>("[data-filtered-facets]");
  const published = Date.parse(root.dataset.edition!);
  const lastVisit = Number(readSetting(visitsKey));
  const recordsSeen = new Set<string>();
  let version = 0,
    timer = 0,
    controller = new AbortController();
  let currentPage = 1,
    filtered: Result[] = [];
  let recordKey: string | null = null;
  retry.onclick = () => location.reload();
  field("[data-record-dialog-close]").onclick = () => dialog.close();
  field("#density").onclick = () => {
    const active = root.classList.toggle("compact");
    field("#density").setAttribute("aria-pressed", String(active));
  };
  const data = await openRegister(root.dataset.manifestChecksum!, root.dataset.index!).catch(
    () => null,
  );
  if (!data) {
    if (saved)
      count.textContent = "Saved notices are unavailable. Try again or return to All notices.";
    else
      count.textContent =
        "Search manifest could not be loaded. The complete static register remains available.";
    retry.hidden = false;
    return;
  }
  root.classList.add("enhanced");
  const { manifest, search, complete } = data;
  const ui = filtersFor(root, manifest, change);
  const clearBookmarks = root.querySelector<HTMLButtonElement>("#clear-saved");
  if (clearBookmarks) {
    clearBookmarks.onclick = () => {
      if (!window.confirm("Remove all saved notices from this browser?")) return;
      if (!writeSetting("notices", "[]")) {
        feedback("Could not clear bookmarks.");
        return;
      }
      showSavedCount();
      change();
    };
  }
  const parameters = () => ui.current();
  const savedPanel = root.querySelector("#saved-searches");
  function drawSearches() {
    if (!savedPanel) return;
    const list = savedPanel.querySelector("ul")!;
    list.replaceChildren();
    for (const value of searches()) {
      const item = el("li"),
        p = new URLSearchParams(value);
      const title = [...p].map(([k, v]) => label(k) + ": " + v.replaceAll("_", " ")).join(" · ");
      const a = el("a", title);
      a.href = import.meta.env.BASE_URL + "latest/#" + p;
      const remove = el("button", "Remove");
      remove.onclick = () => {
        toggleSaved("searches", value, 25);
        drawSearches();
      };
      item.append(a, remove);
      list.append(item);
    }
    if (!list.children.length)
      list.append(el("li", "Filter the register and select “Save search”."));
  }
  drawSearches();
  let previous = lastVisit;
  if (searches().length) {
    try {
      previous = Number(sessionStorage.getItem(sessionKey) ?? lastVisit);
      sessionStorage.setItem(sessionKey, String(previous));
      if (published > lastVisit) writeSetting(visitsKey, String(published));
    } catch {
      previous = 0;
    }
  }
  function sync() {
    const p = parameters();
    ui.sync(p);
    if (save) {
      save.hidden = !p.size;
      const on = searches().includes(p.toString());
      save.setAttribute("aria-pressed", String(on));
      save.querySelector("span")!.textContent = on ? "Saved" : "Save search";
    }
    copy.hidden = saved;
  }
  if (save)
    save.onclick = () => {
      if (!toggleSaved("searches", parameters().toString(), 25)) {
        feedback("Could not save. Check storage or remove a saved search.");
        return;
      }
      if (!lastVisit && searches().length) writeSetting(visitsKey, String(published));
      sync();
      feedback(save.getAttribute("aria-pressed") === "true" ? "Search saved" : "Search removed");
    };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      feedback("Link copied");
    } catch {
      feedback("Copy the address from your browser");
    }
  };
  function href(page: number, record: string | null = null) {
    const p = parameters();
    if (page > 1) p.set("page", String(page));
    if (record) p.set("record", record);
    return location.pathname + location.search + (p.size ? "#" + p : "");
  }
  dialog.addEventListener("close", () => {
    if (dialog.open || !recordKey || results.hasAttribute("aria-busy")) return;
    recordKey = null;
    history.replaceState(null, "", href(currentPage));
  });
  function invalidate() {
    version++;
    clearTimeout(timer);
    controller.abort();
    controller = new AbortController();
    exporter.disabled = true;
    filtered = [];
    facets.hidden = true;
    retry.hidden = true;
    results.removeAttribute("aria-busy");
    dialog.close();
  }
  function change() {
    invalidate();
    recordKey = null;
    currentPage = 1;
    history.replaceState(null, "", href(1));
    sync();
    timer = window.setTimeout(() => void render(), ui.query.value ? 180 : 0);
  }
  function annotate() {
    enhanceRows(
      results,
      async (key) => {
        const signal = controller.signal;
        const record = filtered.find((r) => r.source_record_id === key);
        const rows = record
          ? [record]
          : (await search({ query: key }, signal)).records.filter(
              (r) => r.source_record_id === key,
            );
        if (rows.length !== 1) throw Error("Notice unavailable");
        return (await complete(rows, signal))[0]!;
      },
      () => {
        if (saved) change();
      },
      recordsSeen,
    );
  }
  function restore() {
    const p = new URLSearchParams(location.hash.slice(1));
    ui.restore(p);
    currentPage = Number(p.get("page")) || 1;
    if (!Number.isSafeInteger(currentPage) || currentPage < 1) currentPage = 1;
    recordKey = p.get("record")?.slice(0, 300) ?? null;
    sync();
  }
  function summary(text: string, accessible: string) {
    count.replaceChildren(el("b", text), el("span", " " + accessible, "visually-hidden"));
  }
  function showStatic() {
    results.replaceChildren(initial.cloneNode(true));
    enhanceStaticPageJumps(results);
    if (!saved) annotate();
  }
  function showPage() {
    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / size));
    currentPage = Math.min(pages, currentPage);
    const offset = (currentPage - 1) * size;
    const rows = filtered.slice(offset, offset + size);
    const range = number(offset + 1) + "–" + number(offset + rows.length);
    summary(
      total ? range + " of " + number(total) : "0 results",
      number(total) +
        " matching source records." +
        (total ? " Showing " + range + " on filtered page " + currentPage + " of " + pages : ""),
    );
    if (!total) {
      results.replaceChildren(
        el(
          "p",
          saved && !savedIds().size
            ? "Use the bookmark beside a notice to save it here."
            : "No matches. Try a different name or date range.",
          "empty",
        ),
      );
      return;
    }
    const nav = pagination(currentPage, (n) => href(n));
    results.replaceChildren(nav("top", pages), resultTable(rows, template), nav("bottom", pages));
    annotate();
  }

  function breakdown() {
    const dl = facets.querySelector("dl")!;
    dl.replaceChildren();
    if (!filtered.length) return;
    for (const [term, values] of [
      ["Jurisdiction", filtered.map((r) => r.jurisdiction)],
      ["Source", filtered.map((r) => label(r.source_id))],
      ["Publication level", filtered.map((r) => label(r.publication_level))],
      [
        "Breach cause",
        filtered.flatMap((r) =>
          r.breach_cause?.normalized_label ? [label(r.breach_cause.normalized_label)] : [],
        ),
      ],
    ] as const) {
      if (!values.length) continue;
      const totals = new Map<string, number>();
      for (const value of values) totals.set(value, (totals.get(value) ?? 0) + 1);
      dl.append(
        el("dt", term),
        el("dd", [...totals].map(([k, v]) => k + " (" + number(v) + ")").join(" · ")),
      );
    }
    facets.hidden = false;
  }
  async function render() {
    const signal = controller.signal;
    const p = parameters();
    const { fields, selected } = criteria(p);
    if (!p.size && !saved && !recordKey) {
      recordsSeen.clear();
      showStatic();
      summary(
        initial.querySelector(".directory-summary")!.textContent!,
        number(manifest.record_count) +
          " published source records. No filters; no search partitions loaded.",
      );
      exporter.disabled = manifest.record_count === 0;
      return;
    }
    if (fields.date_from && fields.date_to && fields.date_from > fields.date_to) {
      showStatic();
      count.textContent = "Notice date from must be on or before notice date to.";
      return;
    }
    results.setAttribute("aria-busy", "true");
    count.textContent = "Searching…";
    try {
      const { records } =
        saved && !savedIds().size ? { records: [] } : await search(fields, signal);
      signal.throwIfAborted();
      const ids = savedIds();
      if (clearBookmarks) clearBookmarks.hidden = !ids.size;
      const terms = queryTokens(fields.query ?? "");
      filtered = records
        .filter(
          (r) =>
            (!saved || ids.has(r.source_record_id)) &&
            selected(r) &&
            matchesRecord(r, fields, terms),
        )
        .sort((a, b) => noticeOrder(a, b, fields.sort));
      recordsSeen.clear();
      if (previous > 0 && searches().includes(p.toString())) {
        for (const r of filtered)
          if (Date.parse(r.local_first_observed_time) > previous)
            recordsSeen.add(r.source_record_id);
      }
      showPage();
      breakdown();
      history.replaceState(null, "", href(currentPage, recordKey));
      if (recordKey) {
        const record = filtered.find((r) => r.source_record_id === recordKey);
        if (record) {
          const [full] = await complete([record], signal);
          signal.throwIfAborted();
          field("[data-record-dialog-title]").textContent = record.named_entity.source_name;
          field("[data-record-body]").replaceChildren(details(full!, true));
          dialog.showModal();
        } else count.append(" This notice is not available in this publication.");
      }
      exporter.disabled = !filtered.length;
    } catch {
      if (signal.aborted) return;
      filtered = [];
      facets.hidden = true;
      showStatic();
      count.textContent = saved
        ? "Saved notices are unavailable. Try again or return to All notices."
        : "Search partitions could not be loaded. The complete static register remains available.";
      retry.hidden = false;
    } finally {
      if (!signal.aborted) results.removeAttribute("aria-busy");
    }
  }
  exporter.onclick = async () => {
    const signal = controller.signal;
    exporter.disabled = true;
    try {
      const rows = filtered.length
        ? filtered
        : [...(await search({}, signal)).records].sort(noticeOrder);
      const full = await complete(rows, signal);
      signal.throwIfAborted();
      const url = URL.createObjectURL(
        new Blob([notificationCsv(full)], { type: "text/csv;charset=utf-8" }),
      );
      const a = el("a");
      a.href = url;
      a.download = "breach-gazette-notifications.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      feedback("Exported " + number(rows.length) + " notices");
    } catch {
      if (!signal.aborted) feedback("Could not verify all matching notices. No export created.");
    } finally {
      if (!signal.aborted) exporter.disabled = false;
    }
  };
  function go(page: number) {
    if (!Number.isSafeInteger(page) || page < 1 || page > Math.ceil(filtered.length / size)) return;
    currentPage = page;
    history.pushState(null, "", href(page));
    showPage();
    count.focus();
    count.scrollIntoView({ block: "start" });
  }
  results.addEventListener("click", (e) => {
    const a =
      e.target instanceof Element && e.target.closest<HTMLAnchorElement>("[data-filter-page]");
    if (a) {
      e.preventDefault();
      go(Number(a.dataset.filterPage));
    }
  });
  results.addEventListener("notification-page-jump", (event) => {
    if (
      event instanceof CustomEvent &&
      event.target instanceof Element &&
      !event.target.closest("[data-static-page-jump]")
    )
      go(Number(event.detail));
  });
  window.addEventListener("hashchange", async () => {
    if (location.hash === "#main") return;
    const focus = results.contains(document.activeElement);
    invalidate();
    restore();
    const active = version;
    await render();
    if (focus && version === active) count.focus();
  });
  restore();
  await render();
}
