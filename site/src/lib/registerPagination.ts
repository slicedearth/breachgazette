import { getNotificationPaginationItems } from "./notifications";
import { createPageJump } from "./pageJump";
export function pagination(currentPage: number, filterPageHref: (page: number) => string) {
  const createPaginationStep = (page: number | null, direction: "Previous" | "Next") => {
    const step = document.createElement(page === null ? "span" : "a");
    step.className = "pagination__step";
    if (page === null) {
      step.setAttribute("aria-disabled", "true");
    } else {
      const link = step as HTMLAnchorElement;
      link.href = filterPageHref(page);
      link.dataset.filterPage = String(page);
      link.rel = direction === "Previous" ? "prev" : "next";
    }
    const arrow = document.createElement("span");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = direction === "Previous" ? "‹" : "›";
    const text = document.createElement("span");
    text.className = "pagination__step-label";
    text.textContent = direction;
    if (direction === "Previous") step.append(arrow, text);
    else step.append(text, arrow);
    return step;
  };
  const createPaginationPages = (items: Array<number | null>, variant: "desktop" | "mobile") => {
    const pages = document.createElement("ol");
    pages.className = `pagination__pages pagination__pages--${variant}`;
    for (const page of items) {
      const item = document.createElement("li");
      if (page === null) {
        item.className = "pagination__ellipsis";
        item.setAttribute("aria-hidden", "true");
        item.textContent = "…";
      } else if (page === currentPage) {
        item.className = "is-current";
        const current = document.createElement("span");
        current.setAttribute("aria-current", "page");
        const hidden = document.createElement("span");
        hidden.className = "visually-hidden";
        hidden.textContent = "Page ";
        current.append(hidden, document.createTextNode(String(page)));
        item.append(current);
      } else {
        const link = document.createElement("a");
        link.href = filterPageHref(page);
        link.dataset.filterPage = String(page);
        link.setAttribute("aria-label", `Go to filtered notification page ${page}`);
        link.textContent = String(page);
        item.append(link);
      }
      pages.append(item);
    }
    return pages;
  };
  const renderPagination = (position: "top" | "bottom", pageCount: number) => {
    const navigation = document.createElement("nav");
    navigation.className = `pagination pagination--${position}`;
    navigation.hidden = pageCount <= 1;
    navigation.setAttribute(
      "aria-label",
      position === "top"
        ? "Filtered notification pages above results"
        : "Filtered notification pages below results",
    );
    if (position === "top") navigation.id = "notification-results";
    const previous = createPaginationStep(currentPage > 1 ? currentPage - 1 : null, "Previous");
    const status = document.createElement("span");
    status.className = "pagination__status";
    status.textContent = `Page ${currentPage.toLocaleString()} of ${pageCount.toLocaleString()}`;
    const desktopPages = createPaginationPages(
      getNotificationPaginationItems(currentPage, pageCount),
      "desktop",
    );
    const mobilePages = createPaginationPages(
      getNotificationPaginationItems(currentPage, pageCount, 1),
      "mobile",
    );
    const next = createPaginationStep(currentPage < pageCount ? currentPage + 1 : null, "Next");
    navigation.append(previous, status, desktopPages, mobilePages, next);
    if (pageCount > 1 && position === "bottom")
      navigation.append(createPageJump(currentPage, pageCount));
    return navigation;
  };

  return renderPagination;
}
