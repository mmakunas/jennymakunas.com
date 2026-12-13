// `/sitemap.xml`: the 15 routes this site publishes, written at build time from
// the same route list the pages are generated from.
import pages from '../layout/pages.json';
import { sitemapXml } from '../lib/sitemap.js';

export function GET() {
  const body = sitemapXml(
    pages.map((p) => p.path),
    { site: import.meta.env.SITE, base: import.meta.env.BASE_URL },
  );
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
