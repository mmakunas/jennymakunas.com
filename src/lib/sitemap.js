// The static sitemap: one entry per route, at the address that route is
// published at — the site origin plus the deploy base, the same pair its
// canonical link uses, so the preview and production builds each list
// themselves.
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

export const escapeXml = (text) => String(text).replace(/[&<>"']/g, (c) => ESCAPES[c]);

export const sitemapXml = (paths, { site, base }) => {
  const origin = String(site).replace(/\/$/, '');
  const prefix = String(base || '/').replace(/\/$/, '');
  const rows = paths.map((p) => `  <url><loc>${escapeXml(`${origin}${prefix}${p}`)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows}\n</urlset>\n`;
};
