import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { decodeIndex } from "../src/lib/registerIndex";
import { readFile } from "node:fs/promises";

const bound = "http://127.0.0.1:41735";
const count = "[data-result-count]";
const rows = "[data-results] tbody tr[data-key]";

test("filtering loads the verified index once and defers full records until expanded", async ({
  page,
}) => {
  const files: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/data/")) files.push(pathname);
  });
  await page.goto(bound);
  await expect(page.locator(count)).toContainText("120 published");
  expect(files).toEqual(["/data/notifications/manifest.json"]);
  await page.getByRole("searchbox").fill("Navigation");
  await expect(page.locator(count)).toContainText("120 matching");
  await page.locator('[name="jurisdiction"][value="Washington"]').check();
  await expect(page.locator(count)).toContainText("40 matching");
  await page.locator('[name="jurisdiction"][value="California"]').check();
  await expect(page.locator(count)).toContainText("80 matching");
  expect(files).toEqual(["/data/notifications/manifest.json", "/data/register.json"]);
  await page.locator(rows).first().locator(".toggle").click();
  await expect(page.locator("tr.expanded")).toContainText("Notice ID");
  expect(files[2]).toMatch(/^\/data\/notifications\/fixture-.*\.json$/);
  const saved = page.waitForEvent("download");
  await page.locator("[data-export-results]").click();
  const csv = await readFile(await (await saved).path(), "utf8");
  expect(csv.trim().split(/\r?\n/)).toHaveLength(81);
  expect(csv).not.toContain("IPC NSW");
  expect(files).toHaveLength(3);
});

test("a modified compact index leaves static records and blocks export", async ({ page }) => {
  await page.route("**/data/register.json", async (route) => {
    const original = await route.fetch();
    const body = (await original.text()).replace("Example", "Changed");
    await route.fulfill({ response: original, body });
  });
  await page.goto(bound + "/#query=Example");
  await expect(page.locator("[data-search-retry]")).toBeVisible();
  await expect(page.locator(rows)).toHaveCount(50);
  await expect(page.locator("[data-results]")).not.toContainText("Changed");
  await expect(page.locator("[data-export-results]")).toBeDisabled();
});

test("index rejects mixed editions, dropped rows and duplicate IDs", async ({ request }) => {
  const input = await (await request.get(bound + "/data/register.json")).json();
  const manifest = await (await request.get(bound + "/data/notifications/manifest.json")).json();
  const digest = input.manifestDigest;
  expect(decodeIndex(input, manifest, digest).records).toHaveLength(120);
  expect(() => decodeIndex(input, manifest, "a".repeat(64))).toThrow("generation");
  const last = input.groups[0].pop();
  expect(() => decodeIndex(input, manifest, digest)).toThrow("Incomplete");
  input.groups[0].push(input.groups[0][0]);
  expect(() => decodeIndex(input, manifest, digest)).toThrow("Invalid");
  input.groups[0][0] = last;
  input.groups[0][0][0] = -1;
  expect(() => decodeIndex(input, manifest, digest)).toThrow("term");
});

test("bookmarks and searches persist locally and can be removed", async ({ page }) => {
  await page.goto(bound + "/#source=washington");
  await expect(page.locator(count)).toContainText("40 matching");
  await page.locator("#save-search").click();
  await page.locator(rows).first().locator(".book").click();
  await page.locator(".saved").click();
  await expect(page.locator(rows)).toHaveCount(1);
  await page.reload();
  await expect(page.locator(rows)).toHaveCount(1);
  await expect(page.locator("#saved-searches a")).toHaveAttribute(
    "href",
    "/latest/#source=washington",
  );
  await page.locator("#saved-searches li button").click();
  await expect(page.locator("#saved-searches a")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#clear-saved").click();
  await expect(page.locator(rows)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".empty")).toContainText("bookmark");
});

test("register actions keep their names when labels collapse to icons", async ({ page }) => {
  await page.goto(bound + "/#query=Navigation");
  await expect(page.locator(count)).toContainText("120 matching");
  const save = page.locator("#save-search");
  for (const width of [1440, 1024, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.locator("#copy")).toHaveAccessibleName("Copy link");
    await expect(page.locator("[data-export-results]")).toHaveAccessibleName("Export CSV");
    await expect(save).toHaveAccessibleName("Save search");
  }
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await expect(save).toHaveAccessibleName("Save search");
  await page.setViewportSize({ width: 1440, height: 850 });
  await expect(save).toHaveText("Save search");
  await expect(save).toHaveAccessibleName("Save search");
});

test("active filters announce their displayed values and remove only the chosen value", async ({
  page,
}) => {
  await page.goto(bound + "/#query=case_123&population=500_999&population=1000_9999");
  const selected = page.locator("#selected");
  const query = selected.getByRole("button", { name: "Remove Search filter: case_123" });
  const first = selected.getByRole("button", { name: "Remove Residents affected filter: 500–999" });
  const second = selected.getByRole("button", {
    name: "Remove Residents affected filter: 1,000–9,999",
  });
  await expect(query).toBeVisible();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await first.press("Enter");
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await expect(query).toBeVisible();
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("new since previous visit only highlights saved matches", async ({ page }) => {
  await page.goto(bound);
  await expect(page.locator(count)).toContainText("120 published");
  await page.evaluate(() => {
    localStorage.setItem("breachgazette.searches", JSON.stringify(["source=washington"]));
    localStorage.setItem("breachgazette.last-visit", String(Date.parse("2025-12-30")));
  });
  await page.goto(bound + "/latest/#source=washington");
  await expect(page.locator("th .new")).toHaveCount(40);
  await page.getByText("Clear all").click();
  await expect(page.locator("th .new")).toHaveCount(0);
  await page.locator('[name="source"]').selectOption("california");
  await expect(page.locator(count)).toContainText("40 matching");
  await expect(page.locator("th .new")).toHaveCount(0);
});

test("a week selects its exact filing dates and toggles off", async ({ page }) => {
  await page.goto(bound);
  const week = page.locator('[data-from="2025-12-29"]');
  await expect(page.locator(count)).toContainText("120 published");
  await week.click();
  await expect(page.locator(count)).toContainText("120 matching");
  await expect(page).toHaveURL(/date_from=2025-12-29&date_to=2026-01-04/);
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await week.click();
  await expect(page.locator(count)).toContainText("120 published");
});

test("profiles use resolved identities including older notices", async ({ page }) => {
  await page.goto(bound + "/organizations/#org_1111111111111111");
  await expect(page.getByRole("heading", { name: "Notices (40)" })).toBeVisible();
  await page.getByText("View all notices in the register").click();
  await expect(page.locator(count)).toContainText("40 matching");
  await expect(page.locator(rows).first()).toContainText("New South Wales");
  await page.goto(bound + "/organizations/#org_2222222222222222");
  await expect(page.locator(count)).toContainText("40 matching");
  await expect(page.locator(rows).first()).toContainText("Washington");
});

test("profile evidence never mixes notices with unrelated actions", async ({ page }) => {
  await page.goto("/organizations/org_4444444444444444/");
  await expect(page.locator(".profile-list li")).toHaveCount(2);
  await expect(page.locator(".profile-list")).toContainText("Allegation");
  await expect(page.locator(".profile-list")).toContainText("Order");
  await expect(page.locator(".profile-list")).not.toContainText("Washington");
});

test("year links, register feeds and status filters lead to the same source", async ({ page }) => {
  await page.goto("/statistics/");
  await page.locator('.series a[href*="source=washington"]').click();
  await expect(page.locator(count)).toContainText("1 matching");
  await expect(page.locator(rows)).toContainText("Example Services Cooperative");
  await page.goto("/sources/#notices");
  const source = page.locator("article").filter({ hasText: "Washington Attorney General" });
  await expect(source.getByText("RSS", { exact: true })).toHaveAttribute(
    "href",
    "/feeds/washington.rss.xml",
  );
  await page.locator(".source-kinds").getByText("Statistics").click();
  await expect(source).toBeHidden();
  await expect(page.locator('article[data-kind="statistics"]').first()).toBeVisible();
});

test("compact rows, dark mode and saved filter controls fit narrow screens", async ({ page }) => {
  await page.goto(bound + "/#query=Navigation");
  await expect(page.locator(count)).toContainText("120 matching");
  await page.locator("#density").click();
  await expect(page.locator("#register")).toHaveClass(/compact/);
  await page.locator("#mode").click();
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/night/);
  for (const width of [320, 390, 768, 981, 1024, 1200, 1450]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator("#save-search")).toBeVisible();
    await expect(page.locator(".pagination--top")).toBeVisible();
    const issues = await page.evaluate(() => {
      const failures = [];
      for (const element of document.querySelectorAll<HTMLElement>(
        ".mast, .tabs, .summary, .table-wrap,.pagination, #selected",
      )) {
        if (element.scrollWidth > element.clientWidth + 1) failures.push(element.className);
      }
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth)
        failures.push("document");
      const sort = document.querySelector(".options")!.getBoundingClientRect();
      const pagination = document.querySelector(".pagination--top")!.getBoundingClientRect();
      if (pagination.top < sort.bottom && pagination.left < sort.right)
        failures.push("toolbar collision");
      return failures;
    });
    expect(issues, "width " + width).toEqual([]);
  }
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
});

test("failed detail verification never exports a partial file", async ({ page }) => {
  await page.route(/\/notifications\/fixture-.*\.json$/, (route) => route.abort());
  await page.goto(bound + "/#source=washington");
  await expect(page.locator(count)).toContainText("40 matching");
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.locator("[data-export-results]").click();
  await expect(page.locator("#toast")).toContainText("No export created");
  expect(downloads).toBe(0);
  await expect(page.locator(rows)).toHaveCount(40);
  await page.locator(rows).first().locator(".toggle").click();
  await expect(page.locator(".expanded")).toContainText("Could not verify");
});

test("denied storage does not prevent searching or claim items are saved", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("storage denied");
      },
    });
  });
  await page.goto(bound + "/#source=washington");
  await expect(page.locator(count)).toContainText("40 matching");
  await page.locator("#save-search").click();
  await expect(page.locator("#toast")).toContainText("Could not save");
  await expect(page.locator("#save-search")).toHaveAttribute("aria-pressed", "false");
});
