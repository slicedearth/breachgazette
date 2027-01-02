import { label } from "./format";
import { el, icon } from "./registerRows";
import { populationBand } from "./search";
import type { Result } from "./registerIndex";
import type { SearchManifest } from "./types";

const titles: Record<string, string> = {
  query: "Search",
  jurisdiction: "Jurisdiction",
  regulator: "Regulator",
  source: "Source",
  population: "Residents affected",
  date_from: "Date from",
  date_to: "Date to",
  role: "Role",
  publication: "Publication",
  cause: "Cause",
  information: "Information",
  sort: "Sort",
  organisation: "Organisation",
};
const bands = [
  ["1_499", "1–499"],
  ["500_999", "500–999"],
  ["1000_9999", "1,000–9,999"],
  ["10000_99999", "10,000–99,999"],
  ["100000_plus", "100,000 or more"],
  ["zero", "Zero reported"],
  ["not_published", "Not listed"],
] as const;

export function filtersFor(root: HTMLElement, manifest: SearchManifest, changed: () => void) {
  const field = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const query = field<HTMLInputElement>('[name="query"]');
  const drawer = field<HTMLDialogElement>("#drawer");
  const panel = field("#filters");
  const trigger = field<HTMLButtonElement>("#filterButton");
  const chips = field("#selected");
  const small = matchMedia("(max-width:980px)");
  const setPlaceholder = () => {
    query.placeholder =
      window.innerWidth < 540 ? "Name or notice ID" : "Search by organisation, agency or notice ID";
  };
  setPlaceholder();
  window.addEventListener("resize", setPlaceholder);
  trigger.onclick = () => {
    field("#pocket").append(panel);
    drawer.showModal();
  };
  drawer.onclose = () => {
    field("#rail").append(panel);
    if (small.matches) trigger.focus();
  };
  field(".pophead button").onclick = field("#apply").onclick = () => drawer.close();
  small.addEventListener("change", () => drawer.close());
  document.addEventListener("keydown", (event) => {
    if (
      event.key === "/" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !document.querySelector("dialog[open]") &&
      !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)
    ) {
      event.preventDefault();
      query.focus();
    }
  });
  const add = (target: string, name: string, value: string, display: string, count?: number) => {
    const option = el("label"),
      check = el("input");
    check.type = "checkbox";
    check.value = value;
    check.name = name;
    option.append(check, display);
    if (count) option.append(el("span", count.toLocaleString()));
    field(target).append(option);
  };
  for (const value of [...manifest.facets.jurisdictions].sort())
    add("#places", "jurisdiction", value, value, manifest.facet_counts.jurisdictions[value]);
  for (const [value, text] of bands) add("#bands", "population", value, text);
  const { sources, regulators, roles, causes, information_categories, publication_levels } =
    manifest.facets;
  for (const [key, items] of Object.entries({
    source: sources,
    regulator: regulators,
    role: roles,
    cause: causes,
    information: information_categories,
    publication: publication_levels,
  })) {
    const select = field<HTMLSelectElement>('[name="' + key + '"]');
    for (const value of [...items].sort())
      select.add(new Option(key === "regulator" ? value : label(value), value));
  }
  const controls = [
    ...root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input[name],select[name]"),
  ];
  let organisation = "";
  function current() {
    const p = new URLSearchParams();
    for (const c of controls) {
      if (!c.value.trim() || (c.type === "checkbox" && !(c as HTMLInputElement).checked)) continue;
      p.append(c.name, c.value.trim());
    }
    if (organisation) p.set("organisation", organisation);
    return p;
  }
  function restore(p: URLSearchParams) {
    organisation = p.get("organisation")?.match(/^org_[a-f0-9]{16}$/)?.[0] ?? "";
    for (const c of controls) {
      if (c instanceof HTMLInputElement && c.type === "checkbox") {
        c.checked = p.getAll(c.name).includes(c.value);
        continue;
      }
      c.value = (p.get(c.name) ?? "").slice(0, 300);
      if (c instanceof HTMLSelectElement) {
        if (c.selectedIndex < 0) c.value = "";
        if (c.value && c.closest("details")) c.closest("details")!.open = true;
      }
    }
  }
  function sync(p: URLSearchParams) {
    chips.replaceChildren();
    let n = 0;
    for (const [k, v] of p) {
      if (k === "sort") continue;
      if (k !== "query") n++;
      const btn = el("button");
      let value = v;
      if (k === "population") value = bands.find(([key]) => key === v)?.[1] ?? v;
      else if (k === "organisation") value = "Matched organisation";
      else if (k.startsWith("date_")) value = titles[k] + ": " + v;
      else if (k !== "query") value = v.replaceAll("_", " ");
      const action = k.startsWith("date_") ? "Remove " : "Remove " + titles[k] + " filter: ";
      btn.append(el("span", action, "visually-hidden"), value, icon("i-close"));
      btn.onclick = () => {
        p.delete(k, v);
        restore(p);
        changed();
        query.focus();
      };
      chips.append(btn);
    }
    chips.hidden = !chips.childElementCount;
    field("#filterCount").textContent = n ? String(n) : "";
    if (p.size) {
      const clear = el("button", "Clear all");
      clear.dataset.clear = "";
      clear.onclick = reset;
      chips.append(clear);
    }
    for (const b of root.querySelectorAll<HTMLButtonElement>(
      "[data-reset-filters],#drawer [data-clear]",
    ))
      b.disabled = !p.size;
    for (const week of root.querySelectorAll<HTMLButtonElement>("[data-from]"))
      week.setAttribute(
        "aria-pressed",
        String(p.get("date_from") === week.dataset.from && p.get("date_to") === week.dataset.to),
      );
  }
  function reset() {
    restore(new URLSearchParams());
    changed();
    drawer.close();
    query.focus();
  }
  for (const button of root.querySelectorAll<HTMLButtonElement>(
    "[data-reset-filters],#drawer [data-clear]",
  ))
    button.onclick = reset;
  for (const week of root.querySelectorAll<HTMLButtonElement>("[data-from]"))
    week.onclick = () => {
      const p = current();
      if (week.getAttribute("aria-pressed") === "true") {
        p.delete("date_from");
        p.delete("date_to");
      } else {
        p.set("date_from", week.dataset.from!);
        p.set("date_to", week.dataset.to!);
      }
      restore(p);
      changed();
    };
  for (const c of controls) c.addEventListener("input", changed);
  return { current, restore, sync, query };
}

export function criteria(p: URLSearchParams) {
  const places = p.getAll("jurisdiction"),
    bands = p.getAll("population");
  const fields = Object.fromEntries(p);
  if (places.length > 1) delete fields.jurisdiction;
  if (bands.length > 1) delete fields.population;
  return {
    fields,
    selected: (r: Result) =>
      (places.length < 2 || places.includes(r.jurisdiction)) &&
      (bands.length < 2 || bands.includes(populationBand(r))),
  };
}
