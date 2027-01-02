import type { APIRoute } from "astro";
import { getAllNotifications, getPublication } from "../../lib/data";
import { noticeDate } from "../../lib/noticeDate";
import { notificationFeedUpdated } from "../../lib/notificationFeed";

const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

export const GET: APIRoute = ({ site }) => {
  if (!site)
    throw new Error(
      "A canonical site URL is required for the notification feed",
    );
  const publication = getPublication();
  const feedUrl = new URL(
    `${import.meta.env.BASE_URL}feeds/notifications.xml`,
    site,
  ).toString();
  const homeUrl = new URL(import.meta.env.BASE_URL, site).toString();
  const entries = getAllNotifications()
    .slice(0, 50)
    .map((record) => {
      const detailUrl = new URL(
        `${import.meta.env.BASE_URL}latest/#query=${encodeURIComponent(record.source_record_id)}&record=${encodeURIComponent(record.source_record_id)}`,
        site,
      ).toString();
      const observed = noticeDate(record);
      const title = `${record.named_entity.source_name}: ${record.jurisdiction} notification`;
      const summary = [
        `Source role: ${record.named_entity.role}.`,
        `Regulator: ${record.regulator}.`,
        `Notice date: ${observed ?? "Not published"}.`,
      ].join(" ");
      return [
        "<entry>",
        `<id>${xml(`urn:breachgazette:${record.source_id}:${record.source_record_id}`)}</id>`,
        `<title>${xml(title)}</title>`,
        `<link href="${xml(detailUrl)}" />`,
        `<updated>${xml(notificationFeedUpdated(record))}</updated>`,
        observed
          ? `<published>${xml(`${observed}T00:00:00Z`)}</published>`
          : "",
        `<summary>${xml(summary)}</summary>`,
        "</entry>",
      ].join("");
    });
  const body = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "<id>urn:breachgazette:notifications</id>",
    "<title>Breach Gazette public notifications</title>",
    `<link href="${xml(homeUrl)}" />`,
    `<link href="${xml(feedUrl)}" rel="self" type="application/atom+xml" />`,
    `<updated>${xml(publication.generated_at)}</updated>`,
    "<subtitle>Each entry is a notice, not an independently verified incident.</subtitle>",
    ...entries,
    "</feed>",
  ].join("");
  return new Response(body, {
    headers: {
      "Content-Type": "application/atom+xml; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
};
