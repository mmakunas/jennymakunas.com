// Behaviour check on the built site: routes answer, the mobile menu opens and
// navigates, the trailer facade only loads YouTube after a click, media is
// local, and nothing is requested from Wix.
//   BASE=/jennymakunas.com/ npm run verify
import { chromium, devices } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { sitemapXml } from '../../src/lib/sitemap.js';

const root = process.cwd();
const dist = path.join(root, 'dist');
const BASE = (process.env.BASE || '/').replace(/\/?$/, '/');
const pages = JSON.parse(await readFile(path.join(root, 'src/layout/pages.json'), 'utf8'));

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.xml': 'application/xml' };
const server = createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = url.startsWith(BASE) ? url.slice(BASE.length) : url.replace(/^\//, '');
  for (const file of [path.join(dist, rel), path.join(dist, rel, 'index.html')]) {
    if (existsSync(file) && file.startsWith(dist)) {
      try {
        const data = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
        return res.end(data);
      } catch {}
    }
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});
await new Promise((r) => server.listen(0, r));
const local = `http://127.0.0.1:${server.address().port}${BASE}`;

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });
const browser = await chromium.launch();

// 1. Every route answers, with no Wix requests and no remote images.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const wix = [];
  page.on('request', (r) => {
    if (/wixsite|wixstatic|parastorage|wix\.com/.test(r.url())) wix.push(r.url());
  });
  const remote = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(local) && !u.startsWith('data:') && !u.startsWith('blob:')) remote.push(u);
  });
  for (const p of pages) {
    const res = await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    check(`route ${p.path} → ${res.status()}`, res.status() === 200);
  }
  await page.waitForTimeout(1500);
  check('no request to any wix domain', wix.length === 0, wix.slice(0, 3).join(' '));
  check('no third-party requests at all', remote.length === 0, [...new Set(remote)].slice(0, 4).join(' '));
  await ctx.close();
}

// 2. Media: local videos with posters, local images.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  let videos = 0;
  const badPosters = [];
  const earlyControls = [];
  const badCanonicals = [];
  for (const p of pages) {
    await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    const info = await page.evaluate(() => ({
      vids: [...document.querySelectorAll('video')].map((v) => ({
        src: v.getAttribute('src'),
        poster: v.getAttribute('poster'),
        controls: v.hasAttribute('controls'),
        autoplay: v.hasAttribute('autoplay'),
        loop: v.hasAttribute('loop'),
      })),
      imgs: [...document.querySelectorAll('img')].map((i) => i.getAttribute('src')),
    }));
    videos += info.vids.length;
    for (const v of info.vids) {
      if (!v.poster) badPosters.push(`${p.slug}: no poster`);
      // Wix shows a still and a play circle, and no control bar until the film starts.
      if (v.controls) earlyControls.push(`${p.slug}: control bar before play`);
    }
    const canonical = await page.getAttribute('link[rel="canonical"]', 'href');
    const wanted = `${(process.env.SITE || 'https://www.jennymakunas.com').replace(/\/$/, '')}${BASE === '/' ? '' : BASE.replace(/\/$/, '')}${p.path}`;
    if (canonical !== wanted) badCanonicals.push(`${p.slug}: ${canonical} (wanted ${wanted})`);
    const remoteImgs = info.imgs.filter((s) => s && !s.startsWith(BASE));
    check(`${p.slug}: all images local (${info.imgs.length})`, remoteImgs.length === 0, remoteImgs.slice(0, 2).join(' '));
  }
  check('nine films render as <video>', videos === 9, `found ${videos}`);
  check('every film has a poster', badPosters.length === 0, badPosters.join(' '));
  check('no control bar before a film is played', earlyControls.length === 0, earlyControls.join(' '));
  check('every page carries its canonical address', badCanonicals.length === 0, badCanonicals.slice(0, 2).join(' '));
  await ctx.close();
}

// 3. Links: mailto on contact and home footer, Instagram and LinkedIn as served.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${local}contact-8/`, { waitUntil: 'domcontentloaded' });
  const hrefs = await page.evaluate(() => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')));
  check('contact has the mailto', hrefs.some((h) => h && h.startsWith('mailto:jenny@makunas.com')));
  check('contact has the phone link', hrefs.some((h) => h && h.startsWith('tel:4156091504')));
  check('Instagram link as served', hrefs.includes('https://www.instagram.com/a_live_one/'));
  check('LinkedIn link as served', hrefs.some((h) => h && h.includes('linkedin.com/in/jennymakunas')));
  await ctx.close();
}

// 4. The mobile menu opens, holds the keyboard, expands Work, and navigates.
{
  const ctx = await browser.newContext({ ...devices['iPhone 12'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(local, { waitUntil: 'domcontentloaded' });
  await page.click('.burger');
  await page.waitForTimeout(300);
  const open = await page.evaluate(() => {
    const el = document.getElementById('mobile-menu');
    return !!el && !el.hidden;
  });
  check('mobile menu opens', open);
  await page.click('#mobile-menu .sub-toggle');
  await page.waitForTimeout(200);
  const studies = await page.evaluate(() => document.querySelectorAll('#menu-work a').length);
  check('Work expands to the 11 case studies', studies === 11, `${studies}`);
  const trapped = await page.evaluate(async () => {
    const overlay = document.getElementById('mobile-menu');
    const items = [...overlay.querySelectorAll('a[href], button')].filter((el) => el.offsetParent !== null);
    const last = items[items.length - 1];
    last.focus();
    return { last: document.activeElement === last, inside: overlay.contains(document.activeElement) };
  });
  await page.keyboard.press('Tab');
  const wrapped = await page.evaluate(() => {
    const overlay = document.getElementById('mobile-menu');
    const first = [...overlay.querySelectorAll('a[href], button')].filter((el) => el.offsetParent !== null)[0];
    return overlay.contains(document.activeElement) && document.activeElement === first;
  });
  check('the open menu keeps the keyboard inside it', trapped.inside && wrapped, `${JSON.stringify(trapped)} ${wrapped}`);
  const restored = await page.evaluate(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { className: document.activeElement?.className || '', closed: document.getElementById('mobile-menu').hidden };
  });
  check('closing the menu returns the keyboard to the menu button', restored.className === 'burger' && restored.closed, JSON.stringify(restored));
  await page.click('.burger');
  await page.waitForTimeout(200);
  if (!(await page.evaluate(() => document.getElementById('menu-work').classList.contains('open')))) {
    await page.click('#mobile-menu .sub-toggle');
    await page.waitForTimeout(200);
  }
  await page.click('#menu-work a:nth-child(2) a, #menu-work a');
  await page.waitForTimeout(500);
  check('menu navigates', page.url().includes('/now-you-brand-campaign') || page.url().includes('/anna-wintour'), page.url());
  await ctx.close();
}

// 5. The trailer is a facade: no YouTube iframe until it is clicked.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const yt = [];
  page.on('request', (r) => {
    if (/youtube|ytimg/.test(r.url())) yt.push(r.url());
  });
  await page.goto(`${local}animaniacs-x-masterclass/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const before = await page.evaluate(() => document.querySelectorAll('iframe').length);
  check('no YouTube iframe before the click', before === 0 && yt.length === 0, `${before} iframes`);
  await page.click('.facade');
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => f.src));
  check('click inserts the youtube-nocookie player', after.some((s) => s.includes('youtube-nocookie.com/embed/')), after.join(' '));
  await ctx.close();
}

// 6. A film starts from its still: the play circle is the only thing shown, and the
// control bar arrives with the click, as Wix's does.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${local}now-you-brand-campaign/`, { waitUntil: 'domcontentloaded' });
  const before = await page.evaluate(() => {
    const v = document.querySelector('video');
    return { controls: v.hasAttribute('controls'), title: !!document.querySelector('.filmtitle') };
  });
  check('a film shows its still and play circle, no controls', before.title && !before.controls, JSON.stringify(before));
  await page.locator('.filmtitle').scrollIntoViewIfNeeded();
  await page.click('.filmtitle');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const v = document.querySelector('video');
    return { controls: v.controls, facade: !!document.querySelector('.filmtitle') };
  });
  check('clicking the still gives the film its controls', after.controls && !after.facade, JSON.stringify(after));
  await ctx.close();
}

// 7. Every picture uses the rendition its box is owed, at both pixel densities:
// the phone layout's crop below the breakpoint, the 1440 crop from 750 up, and
// the widest original where the page has no crop of that shape. The expected
// file comes from the manifest, not from the markup's own media queries, so a
// swapped source or a moved breakpoint fails here rather than on the live site.
{
  const manifest = JSON.parse(await readFile(path.join(root, 'images/manifest.json'), 'utf8'));
  const rows = new Map();
  for (const row of manifest.images) {
    for (const file of [row.file, row.mobile?.file, row.wide?.file]) {
      if (file) rows.set(file.split('/').pop(), row);
    }
  }
  const name = (p) => (p || '').split('/').pop();
  const expectedFor = (row, width) => name(((width < 750 ? row.mobile : row.wide)?.file) || row.file);
  const runs = [[320, 1], [390, 1], [749, 1], [750, 1], [768, 1], [820, 1], [982, 1], [983, 1], [999, 1], [1000, 1], [1440, 1], [390, 2], [768, 2], [983, 2], [999, 2], [1440, 2]];
  const slugs = ['home', 'today-s-the-day-brand-campaign', 'now-you-brand-campaign', '23andme-dna-day-2023'];
  let checked = 0;
  const wrong = [];
  for (const [w, dpr] of runs) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: dpr });
    const page = await ctx.newPage();
    for (const slug of slugs) {
      await page.goto(slug === 'home' ? local : `${local}${slug}/`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(async () => {
        for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight * 0.8) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 60));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(150);
      const pics = await page.evaluate(() => [...document.querySelectorAll('.canvas picture')].map((pic) => {
        const phone = pic.querySelector('source[media*="max-width: 749.9px"], source[media*="max-width:749.9px"]');
        const crop = pic.querySelector('source[media*="1449.9"]');
        const img = pic.querySelector('img');
        return {
          used: img ? img.currentSrc.split('/').pop() : null,
          src: img ? img.getAttribute('src').split('/').pop() : null,
          phone: phone ? { file: phone.getAttribute('srcset').split('/').pop(), media: phone.getAttribute('media') } : null,
          crop: crop ? { file: crop.getAttribute('srcset').split('/').pop(), media: crop.getAttribute('media') } : null,
        };
      }));
      for (const pic of pics) {
        const row = pic.src && rows.get(pic.src);
        if (!row) {
          wrong.push(`${w}@${dpr} ${slug}: ${pic.src} is not a manifest picture`);
          continue;
        }
        checked += 1;
        const wanted = expectedFor(row, w);
        if (pic.used !== wanted) wrong.push(`${w}@${dpr} ${slug}: ${pic.src} rendered ${pic.used}, wanted ${wanted}`);
        // A crop belongs to its own band only: the phone's never above 750, the
        // 1440 crop never below it.
        if (pic.phone && !/max-width:\s*749.9px/.test(pic.phone.media)) wrong.push(`${w}@${dpr} ${slug}: the phone crop applies outside the phone band (${pic.phone.media})`);
        if (pic.crop && !/min-width:\s*750px/.test(pic.crop.media)) wrong.push(`${w}@${dpr} ${slug}: the 1440 crop applies below 750px (${pic.crop.media})`);
      }
    }
    await ctx.close();
  }
  // The matrix above samples four routes; every page's own pictures are held to
  // the same rule on each side of the phone breakpoint.
  for (const w of [390, 750]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const p of pages) {
      await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'load' });
      await page.evaluate(async () => {
        for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight * 0.8) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 40));
        }
      });
      await page.waitForTimeout(80);
      const pics = await page.evaluate(() => [...document.querySelectorAll('.canvas picture')].map((pic) => {
        const img = pic.querySelector('img');
        return { used: img ? img.currentSrc.split('/').pop() : null, src: img ? img.getAttribute('src').split('/').pop() : null };
      }));
      for (const pic of pics) {
        const row = pic.src && rows.get(pic.src);
        if (!row) continue;
        checked += 1;
        const wanted = expectedFor(row, w);
        if (pic.used !== wanted) wrong.push(`all pages ${w} ${p.path}: ${pic.src} rendered ${pic.used}, wanted ${wanted}`);
      }
    }
    await ctx.close();
  }
  check('every picture uses the crop its width is owed, at 1× and 2×, on every page', checked > 0 && wrong.length === 0, `${checked} checked, ${wrong.slice(0, 3).join(' ')}`);
}

// 8. Picture boxes sit where the layout says at 1440 — the geometry interpolates from
// the block's 983 rect to its 1440 rect, and a picture prop that shadowed that rect once
// collapsed every image box to the left edge while every other check stayed green.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const problems = [];
  for (const slug of ['23andme-dna-day-2023', 'now-you-brand-campaign']) {
    const layout = JSON.parse(await readFile(path.join(root, 'src/layout', `${slug}.json`), 'utf8'));
    const expected = layout.desktop.blocks.filter((b) => b.kind === 'image' || b.kind === 'video');
    await page.goto(`${local}${slug}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const measured = await page.evaluate(() => {
      const canvas = document.querySelector('.canvas');
      // A container query width is the viewport minus the scrollbar, which is what the
      // calc()s interpolate against.
      const width = document.documentElement.clientWidth;
      return {
        width,
        boxes: [...canvas.querySelectorAll('.blk.image, .blk.video')].map((el) => {
          const r = el.getBoundingClientRect();
          return { x: +(r.x - canvas.getBoundingClientRect().x).toFixed(1), w: +r.width.toFixed(1) };
        }),
      };
    });
    // The canvas stretches with the viewport, so the interpolation is evaluated at the
    // width the canvas was actually given rather than at 1440 exactly.
    const t = (Math.max(983, measured.width) - 983) / (1440 - 983);
    for (const box of measured.boxes) {
      const near = expected
        .map((b) => {
          const wide = b.wide || b.rect;
          return { x: b.rect.x + (wide.x - b.rect.x) * t, w: b.rect.w + (wide.w - b.rect.w) * t };
        })
        // A picture box must land on one of the captured 1440 rects, near enough that a
        // lost or collapsed box cannot hide inside the tolerance.
        .find((e) => Math.abs(e.x - box.x) <= 8 && Math.abs(e.w - box.w) <= 8);
      if (!near) problems.push(`${slug}: a box at x=${box.x} w=${box.w} is not in the capture`);
    }
    const html = await page.content();
    if (html.includes('NaNpx')) {
      problems.push(`${slug}: a box computed NaN geometry`);
    }
  }
  check('picture boxes keep their captured 1440 geometry', problems.length === 0, problems.slice(0, 3).join(' '));
  await ctx.close();
}

// 9. The desktop Work dropdown reveals the 11 case studies.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(local, { waitUntil: 'domcontentloaded' });
  await page.hover('.nav-work');
  await page.waitForTimeout(250);
  const n = await page.evaluate(() => {
    const menu = document.querySelector('.work-menu');
    return menu ? [...menu.querySelectorAll('a')].filter((a) => a.getBoundingClientRect().height > 0).length : 0;
  });
  check('Work dropdown shows 11 case studies', n === 11, `${n}`);
  await ctx.close();
}

// 10. Sharing and search: the head fields Wix carried, one description per page
// quoted from that page's own copy, one canonical per route, and a sitemap over
// the same route list, at the address this build is published at.
{
  const site = (process.env.SITE || 'https://www.jennymakunas.com').replace(/\/$/, '');
  const prefix = BASE === '/' ? '' : BASE.replace(/\/$/, '');
  const published = (p) => `${site}${prefix}${p}`;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const problems = [];
  const canonicals = [];
  const borrowed = [];
  let siteLine = '';
  for (const p of pages) {
    await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    const head = await page.evaluate(() => {
      const contents = (sel) => [...document.querySelectorAll(sel)].map((el) => el.getAttribute('content'));
      const pairs = (sel, key) => [...document.querySelectorAll(sel)].map((el) => [el.getAttribute(key), el.getAttribute('content')]);
      return {
        title: document.title,
        canonical: [...document.querySelectorAll('link[rel="canonical"]')].map((l) => l.getAttribute('href')),
        description: contents('meta[name="description"]'),
        og: Object.fromEntries(pairs('meta[property^="og:"]', 'property')),
        twitter: Object.fromEntries(pairs('meta[name^="twitter:"]', 'name')),
        text: document.body.innerText.replace(/\s+/g, ' '),
      };
    });
    const where = p.slug;
    if (head.canonical.length !== 1) problems.push(`${where}: ${head.canonical.length} canonical links, wanted one`);
    else if (head.canonical[0] !== published(p.path)) problems.push(`${where}: canonical ${head.canonical[0]} (wanted ${published(p.path)})`);
    else canonicals.push(head.canonical[0]);
    if (head.og['og:url'] !== head.canonical[0]) problems.push(`${where}: og:url ${head.og['og:url']} (canonical ${head.canonical[0]})`);
    if (head.og['og:title'] !== head.title || head.twitter['twitter:title'] !== head.title) problems.push(`${where}: share titles differ from the page title`);
    if (head.og['og:site_name'] !== 'Jenny Makunas' || head.og['og:type'] !== 'website') problems.push(`${where}: og:site_name/og:type as captured on Wix, got ${head.og['og:site_name']}/${head.og['og:type']}`);
    if (head.twitter['twitter:card'] !== 'summary_large_image') problems.push(`${where}: twitter:card ${head.twitter['twitter:card']}`);
    const description = head.description[0] || '';
    // A description is an excerpt of the page's own words, never new copy: with
    // its cut mark off it has to be found in the page as rendered. The one page
    // whose copy carries no sentence (Contact is a card of labels and numbers)
    // carries the Work page's line instead, checked against it after the loop.
    const excerpt = description.replace(/…$/, '');
    if (!description) problems.push(`${where}: no description`);
    else if (description.length > 170) problems.push(`${where}: description is ${description.length} characters`);
    else if (!head.text.includes(excerpt)) borrowed.push({ where, description, path: p.path });
    if (p.path === '/') siteLine = description;
  }
  for (const b of borrowed) {
    // Only Contact may leave the page's own words; every other page, the Work
    // page included, has to quote its own body, so a page that quietly loses its
    // copy cannot publish the Work line in its place.
    const borrows = b.path === '/contact-8' && siteLine && b.description === siteLine;
    if (!borrows) problems.push(`${b.where}: description is not a quote of the page: "${b.description.slice(0, 40)}…"`);
  }
  check('every route declares one canonical and one share address', problems.length === 0, problems.slice(0, 3).join('; '));
  check('the 15 share addresses are distinct', new Set(canonicals).size === pages.length, `${new Set(canonicals).size}`);

  const res = await fetch(`${local}sitemap.xml`);
  const xml = res.status === 200 ? await res.text() : '';
  // The location text is XML-escaped; a route that needs it still has to match
  // the address the page publishes.
  const unescape = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e]));
  const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => unescape(m[1]));
  check('the sitemap answers as XML', res.status === 200 && /xml/.test(res.headers.get('content-type') || ''), `${res.status} ${res.headers.get('content-type')}`);
  check('the sitemap lists the 15 routes at this build’s addresses', locs.length === pages.length && pages.every((p) => locs.includes(published(p.path))), `${locs.length} locs`);
  check('the sitemap carries no unescaped XML', !/&(?!(amp|lt|gt|quot|apos);|#)/.test(xml), xml.slice(0, 80));
  const escaped = sitemapXml(['/a&b', '/c<d'], { site, base: BASE });
  check('the sitemap escapes an address it has to', escaped.includes('/a&amp;b') && escaped.includes('/c&lt;d') && !escaped.includes('/a&b'), escaped.split('\n')[2] || '');
  await ctx.close();
}

// 11. Every page fits the window it is given. Between the phone layout and the
// design width the same 983px canvas is drawn at the viewport's scale, so nothing
// sits past the right edge, no line of text is clipped, and the home page's
// pictures start below the prompt instead of over it.
{
  const widths = [320, 390, 749, 750, 768, 820, 982, 983, 999, 1000, 1024, 1440];
  const slugs = ['', 'contact-8/', 'now-you-brand-campaign/', 'about/'];
  // The gap the capture keeps between the prompt and the first picture: the grid
  // starts below the words, and a flowed prompt keeps that same gap.
  const homeLayout = JSON.parse(await readFile(path.join(root, 'src/layout/home.json'), 'utf8'));
  const phoneRef = (() => {
    const prompt = (homeLayout.mobile.blocks || []).find((b) => (b.text || '').startsWith('Scroll down'));
    const grid = Math.min(...(homeLayout.mobile.gallery || []).map((g) => g.rect.y));
    return prompt && Number.isFinite(grid) ? grid - (prompt.rect.y + prompt.rect.h) : null;
  })();
  const problems = [];
  let checked = 0;
  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const slug of slugs) {
      await page.goto(`${local}${slug}`, { waitUntil: 'load' });
      await page.waitForTimeout(120);
      const m = await page.evaluate(() => {
        const de = document.documentElement;
        const canvas = document.querySelector('.canvas');
        const cv = canvas.getBoundingClientRect();
        // A text box may be wider than the page (the capture has boxes that are);
        // what matters is that no rendered line of it is cropped.
        const clipped = [];
        const range = document.createRange();
        for (const el of canvas.querySelectorAll('.blk.text')) {
          if (el.getBoundingClientRect().width === 0) continue;
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim()) continue;
            range.selectNodeContents(node);
            for (const r of range.getClientRects()) {
              if (r.right > cv.right + 1.5 || r.left < cv.left - 1.5) clipped.push(node.textContent.trim().slice(0, 24));
            }
          }
        }
        // Nothing may sit past the canvas's own bottom: the canvas hides what
        // overflows it, so a block the flow pushed below the height would vanish.
        const contentBottom = Math.max(0, ...[...canvas.querySelectorAll('.blk')]
          .map((el) => el.getBoundingClientRect().bottom - cv.top));
        const prompt = [...canvas.querySelectorAll('.blk.text')].find((el) => /Scroll down to see recent work/i.test(el.textContent || ''));
        const tile = canvas.querySelector('a.blk');
        const gap = prompt && tile ? +(tile.getBoundingClientRect().top - prompt.getBoundingClientRect().bottom).toFixed(1) : null;
        const navContact = [...document.querySelectorAll('.site-header .nav-item')].find((a) => a.textContent.trim() === 'Contact');
        const nr = navContact ? navContact.getBoundingClientRect() : null;
        return {
          clientW: de.clientWidth,
          scrollW: de.scrollWidth,
          canvasW: +cv.width.toFixed(1),
          clipped,
          gap,
          navContact: nr ? { right: +nr.right.toFixed(1), w: nr.width, bottom: +nr.bottom.toFixed(1) } : null,
          tiles: canvas.querySelectorAll('a.blk').length,
          canvasH: +cv.height.toFixed(1),
          contentBottom: +contentBottom.toFixed(1),
        };
      });
      checked += 1;
      if (m.scrollW > m.clientW + 1) problems.push(`w=${w} ${slug || '/'}: ${m.scrollW} wide in a ${m.clientW} window`);
      if (m.clipped.length) problems.push(`w=${w} ${slug || '/'}: text cropped — ${[...new Set(m.clipped)].slice(0, 2).join(', ')}`);
      if (m.contentBottom > m.canvasH + 1) problems.push(`w=${w} ${slug || '/'}: content ends ${m.contentBottom}px down a ${m.canvasH}px canvas`);
      if (w >= 750 && (!m.navContact || m.navContact.right > m.clientW + 0.5 || m.navContact.w === 0)) {
        problems.push(`w=${w} ${slug || '/'}: Contact outside the window ${JSON.stringify(m.navContact)}`);
      }
      if (!slug && m.tiles !== 11) problems.push(`w=${w} home: ${m.tiles} Work tiles`);
      if (!slug && m.gap !== null) {
        // Below the breakpoint the grid keeps the capture's own 320px gap; above
        // it the design's own spacing applies, so the words only have to clear it.
        const least = w < 750 && phoneRef ? (phoneRef - 1.5) * (w / 320) : 1;
        if (m.gap < least) problems.push(`w=${w} home: the first picture is ${m.gap}px below the prompt, wanted ${least.toFixed(1)}`);
      }
    }
    await ctx.close();
  }
  check('every page fits its window and keeps the prompt clear of the pictures', checked > 0 && problems.length === 0, `${checked} page/width pairs, ${problems.slice(0, 3).join(' ')}`);
}

// 11b. All fifteen pages inside the tablet band and at its edges: the window is
// never overrun and no block of words sits on a picture. (A captured heading box
// already runs a few pixels past the 983 design at 983 on `base`, so the line
// measure stays with the four pages above where the whole composition is checked.)
{
  const widths = [750, 768, 999];
  const problems = [];
  let checked = 0;
  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const p of pages) {
      await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'load' });
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => {
        const de = document.documentElement;
        const canvas = document.querySelector('.canvas');
        const cv = canvas.getBoundingClientRect();
        const range = document.createRange();
        const clipped = [];
        for (const el of canvas.querySelectorAll('.blk.text')) {
          if (el.getBoundingClientRect().width === 0) continue;
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim()) continue;
            range.selectNodeContents(node);
            for (const r of range.getClientRects()) if (r.right > cv.right + 0.5 || r.left < cv.left - 0.5) clipped.push(node.textContent.trim().slice(0, 24));
          }
        }
        const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; };
        const texts = [...canvas.querySelectorAll('.blk.text')].filter((el) => el.getBoundingClientRect().width > 0).map(box);
        const media = [...canvas.querySelectorAll('.blk.image, .blk.video, a.blk')].filter((el) => el.getBoundingClientRect().width > 0).map(box);
        const hit = (a, b) => a.x < b.right - 1.5 && b.x < a.right - 1.5 && a.y < b.bottom - 1.5 && b.y < a.bottom - 1.5;
        let overlaps = 0;
        for (const t of texts) for (const i of media) if (hit(t, i)) overlaps += 1;
        return { clientW: de.clientWidth, scrollW: de.scrollWidth, overlaps, clipped };
      });
      checked += 1;
      if (m.scrollW > m.clientW + 1) problems.push(`w=${w} ${p.path}: ${m.scrollW} wide in a ${m.clientW} window`);
      if (m.overlaps) problems.push(`w=${w} ${p.path}: ${m.overlaps} block(s) of words on a picture`);
      if (m.clipped.length) problems.push(`w=${w} ${p.path}: a line is cut — ${[...new Set(m.clipped)].slice(0, 2).join(', ')}`);
    }
    await ctx.close();
  }
  check('all fifteen pages fit the tablet band with nothing over a picture', checked === widths.length * pages.length && problems.length === 0, `${checked} page/width pairs, ${problems.slice(0, 3).join(' ')}`);
}

// 12. The menu belongs to the phone layout: growing past the breakpoint with it
// open gives the page back its scroll, its focus and its closed state, and it
// stays closed on the way back.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(local, { waitUntil: 'load' });
  await page.click('.burger');
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.waitForTimeout(250);
  const grown = await page.evaluate(async () => {
    window.scrollTo(0, 500);
    await new Promise((r) => setTimeout(r, 150));
    const el = document.activeElement;
    return {
      hidden: document.getElementById('mobile-menu').hidden,
      overflow: document.body.style.overflow,
      expanded: document.querySelector('.burger').getAttribute('aria-expanded'),
      scrollY: window.scrollY,
      // The keyboard has to land on a control the desktop layout still draws — the
      // header's own links — not on `body`, which every width test would pass.
      focusInHeader: !!el && !!el.closest('.site-header') && el.getBoundingClientRect().width > 0,
    };
  });
  check('the open menu releases the page when the window grows past 750', grown.hidden && grown.overflow === '' && grown.expanded === 'false' && grown.scrollY > 0 && grown.focusInHeader, JSON.stringify(grown));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const shrunk = await page.evaluate(() => ({
    hidden: document.getElementById('mobile-menu').hidden,
    overflow: document.body.style.overflow,
    expanded: document.querySelector('.burger').getAttribute('aria-expanded'),
  }));
  check('and it stays closed when the window comes back to a phone', shrunk.hidden && shrunk.overflow === '' && shrunk.expanded === 'false', JSON.stringify(shrunk));
  const before = await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 100));
    return window.scrollY;
  });
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(250);
  const wheeled = await page.evaluate(() => window.scrollY);
  check('a phone page scrolls again after the menu crossed to desktop', wheeled > before, `${before} → ${wheeled}`);
  await ctx.close();
}

// 13. Site icons: every route declares the local SVG and 16/32/48 ICO under
// the active base, and both answer with valid icon payloads rather than 404.
{
  const origin = `http://127.0.0.1:${server.address().port}`;
  const wantedIco = `${BASE}favicon.ico`;
  const wantedSvg = `${BASE}favicon.svg`;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const badRoutes = [];
  for (const p of pages) {
    await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    const icons = await page.evaluate(() =>
      [...document.querySelectorAll('link[rel~="icon"]')].map((l) => ({
        href: l.getAttribute('href'),
        type: l.getAttribute('type'),
        sizes: l.getAttribute('sizes'),
      }))
    );
    const hasIco = icons.some((i) => i.href === wantedIco && i.sizes === '16x16 32x32 48x48');
    const hasSvg = icons.some((i) => i.href === wantedSvg && i.type === 'image/svg+xml');
    if (icons.length !== 2 || !hasIco || !hasSvg) badRoutes.push(`${p.slug}: ${JSON.stringify(icons)}`);
  }
  check('every route declares the SVG and ICO site icons', badRoutes.length === 0, badRoutes.slice(0, 2).join('; '));

  const icoRes = await fetch(`${origin}${wantedIco}`);
  const icoBuf = icoRes.status === 200 ? Buffer.from(await icoRes.arrayBuffer()) : Buffer.alloc(0);
  const icoSizes = [];
  let icoValid = icoRes.status === 200
    && /icon/.test(icoRes.headers.get('content-type') || '')
    && icoBuf.length >= 6
    && icoBuf.readUInt16LE(0) === 0
    && icoBuf.readUInt16LE(2) === 1;
  if (icoValid) {
    const count = icoBuf.readUInt16LE(4);
    const dirEnd = 6 + count * 16;
    if (count !== 3 || icoBuf.length < dirEnd) {
      icoValid = false;
    } else {
      for (let i = 0; i < count; i++) {
        const off = 6 + i * 16;
        const w = icoBuf[off] || 256;
        const h = icoBuf[off + 1] || 256;
        const bytes = icoBuf.readUInt32LE(off + 8);
        const imgOff = icoBuf.readUInt32LE(off + 12);
        if (bytes === 0 || imgOff < dirEnd || imgOff + bytes > icoBuf.length) {
          icoValid = false;
          break;
        }
        const isPng = bytes >= 24 && icoBuf.subarray(imgOff, imgOff + 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && icoBuf.subarray(imgOff + 12, imgOff + 16).toString('ascii') === 'IHDR';
        const pngMatches = isPng && icoBuf.readUInt32BE(imgOff + 16) === w && icoBuf.readUInt32BE(imgOff + 20) === h;
        const bmpMatches = !isPng && bytes >= 40 && icoBuf.readUInt32LE(imgOff) === 40 && icoBuf.readInt32LE(imgOff + 4) === w && icoBuf.readInt32LE(imgOff + 8) === h * 2;
        if (!pngMatches && !bmpMatches) {
          icoValid = false;
          break;
        }
        icoSizes.push(`${w}x${h}`);
      }
    }
  }
  const icoDecoded = await page.evaluate((src) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ ok: img.naturalWidth > 0 && img.naturalHeight > 0, w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ ok: false, w: 0, h: 0 });
    img.src = src;
  }), wantedIco);
  const icoSizesOk = icoSizes.slice().sort().join(',') === '16x16,32x32,48x48';
  check('the declared favicon.ico serves a 16/32/48 icon', icoValid && icoSizesOk && icoDecoded.ok, `status=${icoRes.status} sizes=${icoSizes.join(',')} decoded=${icoDecoded.w}x${icoDecoded.h}`);

  const svgRes = await fetch(`${origin}${wantedSvg}`);
  const svgText = svgRes.status === 200 ? await svgRes.text() : '';
  const svgWithoutNs = svgText.replaceAll('http://www.w3.org/2000/svg', '');
  const svgExternal = [...svgWithoutNs.matchAll(/(?:https?:)?\/\/[^\s"'<>)]+/gi)].map((m) => m[0]);
  const svgDecoded = await page.evaluate((src) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ ok: img.naturalWidth > 0 && img.naturalWidth === img.naturalHeight, w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ ok: false, w: 0, h: 0 });
    img.src = src;
  }), wantedSvg);
  const svgValid = svgRes.status === 200
    && /image\/svg\+xml/.test(svgRes.headers.get('content-type') || '')
    && svgText.trimStart().startsWith('<svg')
    && svgText.includes('viewBox="0 0 64 64"')
    && svgText.includes('fill="#3b313f"')
    && svgText.includes('fill="#dbdbdb"')
    && svgText.includes('<path ')
    && svgExternal.length === 0
    && svgDecoded.ok;
  check('the declared favicon.svg serves the J monogram SVG', svgValid, `status=${svgRes.status} type=${svgRes.headers.get('content-type')} decoded=${svgDecoded.w}x${svgDecoded.h}`);
  await ctx.close();
}

await browser.close();
server.close();

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
