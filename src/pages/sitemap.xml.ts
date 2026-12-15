// `/sitemap.xml`: every route this site publishes, written at build time from
// the same content tree the pages are generated from.
import { allPages } from '../lib/content.js';
import { sitemapXml } from '../lib/sitemap.js';

export function GET() {
  const body = sitemapXml(
    allPages().map((p) => p.path),
    { site: import.meta.env.SITE, base: import.meta.env.BASE_URL },
  );
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
