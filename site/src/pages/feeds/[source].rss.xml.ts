import type { APIRoute } from "astro";
import { getAllNotifications, getPublication } from "../../lib/data";
import { noticeDate } from "../../lib/noticeDate";
import { notificationFeedUpdated } from "../../lib/notificationFeed";
import { label } from "../../lib/format";

const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

export function getStaticPaths() {
  return [...new Set(getAllNotifications().map((r) => r.source_id))].map(
    (source) => {
      if (!/^[a-z0-9_]+$/.test(source)) throw Error("Invalid register");
      return { params: { source } };
    },
  );
}
export const GET: APIRoute = ({ params, site }) => {
  if (!site) throw Error("Feed requires a site URL");
  const source = params.source!,
    publication = getPublication();
  const title = publication.policies[source]?.name ?? label(source);
  const link = new URL(import.meta.env.BASE_URL + "latest/", site).href;
  const entries = getAllNotifications()
    .filter((r) => r.source_id === source)
    .sort(
      (a, b) =>
        Date.parse(notificationFeedUpdated(b)) -
        Date.parse(notificationFeedUpdated(a)),
    )
    .slice(0, 50)
    .map((record) => {
      const id = encodeURIComponent(record.source_record_id);
      return `<item><title>${xml(record.named_entity.source_name)}</title>
<link>${xml(link + "#query=" + id + "&record=" + id)}</link>
<guid isPermaLink="false">${xml("urn:breachgazette:" + source + ":" + record.source_record_id)}</guid>
<pubDate>${new Date(notificationFeedUpdated(record)).toUTCString()}</pubDate>
<description>${xml(label(record.named_entity.role) + " · " + record.jurisdiction + " · Notice date: " + (noticeDate(record) ?? "Not published"))}</description></item>`;
    });
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Breach Gazette: ${xml(title)}</title><link>${link}#source=${source}</link><description>Recently updated notices</description>
<lastBuildDate>${new Date(publication.generated_at).toUTCString()}</lastBuildDate>
${entries.join("\n")}</channel></rss>`,
    {
      headers: {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
};
