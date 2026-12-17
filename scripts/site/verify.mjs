// Behaviour check on the built site: routes answer, the mobile menu opens and
// navigates, the trailer facade only loads YouTube after a click, media is
// local, and nothing is requested from Wix.
//   BASE=/jennymakunas.com/ npm run verify
import { chromium, devices } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { sitemapXml } from '../../src/lib/sitemap.js';
import { animatedGifStill, createSizedImagesMiddleware, getSizedImage, pictureSources, resetSizedImages } from '../../src/lib/images.js';
import { isFilenameAlt, mediaMeta, resolveImageMeta, resolveVideoMeta } from '../../src/lib/media-meta.js';
import { composePage } from '../../src/lib/site.js';
import astroConfig from '../../astro.config.mjs';

const root = process.cwd();
const dist = path.join(root, 'dist');
const BASE = (process.env.BASE || '/').replace(/\/?$/, '/');
const pages = JSON.parse(await readFile(path.join(root, 'src/layout/pages.json'), 'utf8'));

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8', '.pdf': 'application/pdf', '.xml': 'application/xml' };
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
// the phone layout's crop below the breakpoint, the 1440 crop from 750 to 1449.9,
// and the widest original from 1450 up (or where the page has no narrower crop).
// The expected crop comes from the manifest, not from the markup's own media
// queries, so a swapped source, a distorted derivative, a broken fallback, or a
// moved breakpoint fails here rather than on the live site.
{
  const manifest = JSON.parse(await readFile(path.join(root, 'images/manifest.json'), 'utf8'));
  const rows = new Map();
  for (const row of manifest.images) {
    for (const file of [row.file, row.mobile?.file, row.wide?.file]) {
      if (file) rows.set(file.split('/').pop(), row);
    }
  }
  const fileDimCache = new Map();
  const fileDims = async (pathname) => {
    if (!pathname || !pathname.startsWith(BASE)) return null;
    const disk = path.join(dist, pathname.slice(BASE.length));
    if (!disk.startsWith(dist + path.sep) || !existsSync(disk)) return null;
    if (!fileDimCache.has(disk)) {
      const m = await sharp(disk).metadata();
      fileDimCache.set(disk, { width: m.width || 0, height: m.height || 0 });
    }
    return fileDimCache.get(disk);
  };
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expectedCropFor = (row, width) => {
    if (width < 750) return row.mobile || row;
    if (width < 1450) return row.wide || row;
    return row;
  };
  const matchesCropFamily = (pathname, expectedFile) => {
    if (!pathname || !pathname.startsWith(BASE)) return false;
    const rel = pathname.slice(BASE.length);
    if (rel === expectedFile) return true;
    const ext = path.extname(expectedFile).toLowerCase();
    if (ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg') return false;
    const stem = path.basename(expectedFile, ext);
    const derivExt = ext === '.png' ? 'webp' : 'jpg';
    return new RegExp(`^images/sized/${escapeRe(stem)}-\\d+w\\.${derivExt}$`).test(rel);
  };
  const srcsetUrls = (srcset) =>
    String(srcset || '')
      .split(',')
      .map((entry) => entry.trim().split(/\s+/)[0])
      .filter(Boolean);

  const runs = [
    [320, 1], [390, 1], [749, 1], [750, 1], [768, 1], [820, 1], [982, 1], [983, 1], [999, 1], [1000, 1], [1440, 1], [1500, 1],
    [390, 2], [768, 2], [983, 2], [999, 2], [1440, 2], [1500, 2],
  ];
  const slugs = ['home', 'today-s-the-day-brand-campaign', 'now-you-brand-campaign', '23andme-dna-day-2023'];
  let checked = 0;
  let noPhoneCropChecked = 0;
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
        const img = pic.querySelector('img');
        const sources = [...pic.querySelectorAll('source')].map((s) => ({
          media: s.getAttribute('media') || '',
          type: s.getAttribute('type') || '',
          srcset: s.getAttribute('srcset') || '',
        }));
        let usedPath = null;
        try {
          usedPath = img?.currentSrc ? new URL(img.currentSrc).pathname : null;
        } catch {}
        return {
          usedPath,
          srcAttr: img ? img.getAttribute('src') : null,
          srcName: img ? img.getAttribute('src').split('/').pop() : null,
          complete: !!img?.complete,
          naturalWidth: img?.naturalWidth || 0,
          naturalHeight: img?.naturalHeight || 0,
          sources,
        };
      }));
      for (const pic of pics) {
        const row = pic.srcName && rows.get(pic.srcName);
        if (!row) {
          wrong.push(`${w}@${dpr} ${slug}: ${pic.srcName} is not a manifest picture`);
          continue;
        }
        checked += 1;
        if (!row.mobile) noPhoneCropChecked += 1;
        const expected = expectedCropFor(row, w);
        const wantedFallback = `${BASE}${row.file}`;
        if (pic.srcAttr !== wantedFallback) {
          wrong.push(`${w}@${dpr} ${slug}: fallback src ${pic.srcAttr}, wanted ${wantedFallback}`);
        }
        if (!pic.complete || pic.naturalWidth <= 0 || pic.naturalHeight <= 0) {
          wrong.push(`${w}@${dpr} ${slug}: ${pic.srcName} failed to decode (${pic.usedPath})`);
        } else if (!matchesCropFamily(pic.usedPath, expected.file)) {
          wrong.push(`${w}@${dpr} ${slug}: ${pic.srcName} rendered ${pic.usedPath}, wanted crop family ${expected.file}`);
        } else {
          const dims = await fileDims(pic.usedPath);
          if (!dims || dims.width <= 0 || dims.height <= 0) {
            wrong.push(`${w}@${dpr} ${slug}: missing image file ${pic.usedPath}`);
          } else {
            const gotAspect = dims.width / dims.height;
            const wantAspect = expected.width / expected.height;
            if (Math.abs(gotAspect - wantAspect) > 0.025) {
              wrong.push(`${w}@${dpr} ${slug}: ${pic.srcName} aspect ${gotAspect.toFixed(3)} != ${wantAspect.toFixed(3)} for ${expected.file}`);
            }
          }
        }
        // Every <source> belongs strictly to its own band's crop family, and
        // original phone/1440 fallbacks remain intact for non-WebP browsers.
        const phoneSources = pic.sources.filter((s) => /max-width:\s*749\.9px/.test(s.media));
        const midSources = pic.sources.filter((s) => /min-width:\s*750px/.test(s.media) && /max-width:\s*1449\.9px/.test(s.media));
        if (phoneSources.length + midSources.length !== pic.sources.length) {
          wrong.push(`${w}@${dpr} ${slug}: ${pic.srcName} has source outside phone/1440 bands`);
        }
        const phoneCrop = (row.mobile || row).file;
        const midCrop = (row.wide || row).file;
        for (const s of phoneSources) {
          const urls = srcsetUrls(s.srcset);
          if (!urls.length || urls.some((u) => !matchesCropFamily(u, phoneCrop))) {
            wrong.push(`${w}@${dpr} ${slug}: phone source for ${pic.srcName} drifted from ${phoneCrop} (${s.srcset})`);
          }
        }
        for (const s of midSources) {
          const urls = srcsetUrls(s.srcset);
          if (!urls.length || urls.some((u) => !matchesCropFamily(u, midCrop))) {
            wrong.push(`${w}@${dpr} ${slug}: mid source for ${pic.srcName} drifted from ${midCrop} (${s.srcset})`);
          }
        }
        if (row.mobile) {
          const fallbackUrls = phoneSources.filter((s) => !s.type).flatMap((s) => srcsetUrls(s.srcset));
          if (!fallbackUrls.includes(`${BASE}${row.mobile.file}`)) {
            wrong.push(`${w}@${dpr} ${slug}: missing original phone fallback ${BASE}${row.mobile.file}`);
          }
        }
        if (row.wide) {
          const fallbackUrls = midSources.filter((s) => !s.type).flatMap((s) => srcsetUrls(s.srcset));
          if (!fallbackUrls.includes(`${BASE}${row.wide.file}`)) {
            wrong.push(`${w}@${dpr} ${slug}: missing original 1440 fallback ${BASE}${row.wide.file}`);
          }
        }
      }
    }
    await ctx.close();
  }
  // The matrix above samples four routes; every page's own pictures are held to
  // the same rule across phone, tablet/1440, and wide desktop boundaries.
  for (const w of [390, 750, 1500]) {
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
        let usedPath = null;
        try {
          usedPath = img?.currentSrc ? new URL(img.currentSrc).pathname : null;
        } catch {}
        return {
          usedPath,
          srcName: img ? img.getAttribute('src').split('/').pop() : null,
          complete: !!img?.complete,
          naturalWidth: img?.naturalWidth || 0,
          naturalHeight: img?.naturalHeight || 0,
        };
      }));
      for (const pic of pics) {
        const row = pic.srcName && rows.get(pic.srcName);
        if (!row) continue;
        checked += 1;
        const expected = expectedCropFor(row, w);
        if (!pic.complete || pic.naturalWidth <= 0 || !matchesCropFamily(pic.usedPath, expected.file)) {
          wrong.push(`all pages ${w} ${p.path}: ${pic.srcName} rendered ${pic.usedPath}, wanted crop family ${expected.file}`);
        }
      }
    }
    await ctx.close();
  }
  check('every picture uses the crop its width is owed, at 1× and 2×, on every page', checked > 0 && noPhoneCropChecked > 0 && wrong.length === 0, `${checked} checked (${noPhoneCropChecked} without phone crop), ${wrong.slice(0, 3).join(' ')}`);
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

// 14. About light foreground color, footer contact color and spacing, and the
// 17 tappable phone links across all 15 pages on desktop and mobile.
{
  const origin = `http://127.0.0.1:${server.address().port}`;
  const lum = (rgb) => {
    const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(rgb || '');
    if (!m) return null;
    const ch = [m[1], m[2], m[3]].map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const contrast = (fg, bg) => {
    const l1 = lum(fg);
    const l2 = lum(bg);
    if (l1 === null || l2 === null) return 0;
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const colorProblems = [];
  const aboutProblems = [];
  const footerProblems = [];
  for (const w of [1440, 768, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${local}about/`, { waitUntil: 'load' });
    await page.waitForTimeout(120);
    const about = await page.evaluate(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      const canvas = document.querySelector('.canvas');
      const runs = [];
      const walker = document.createTreeWalker(canvas, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const el = node.parentElement;
        const heading = !!el.closest('h1, h2, h3, h4, h5, h6');
        runs.push({ text: text.slice(0, 32), tag: el.tagName.toLowerCase(), heading, color: getComputedStyle(el).color });
      }
      const list = canvas.querySelector('ul');
      const headings = [...canvas.querySelectorAll('h1, h2')];
      const cvHeading = headings.find((h) => h.textContent.trim() === 'C.V.');
      const cvLink = canvas.querySelector('a[href$="/files/jenny-makunas-cv.pdf"]');
      const linkedin = canvas.querySelector('a[href*="linkedin.com/in/jennymakunas"]');
      const mailto = canvas.querySelector('a[href="mailto:jenny@makunas.com"]');
      const tel = canvas.querySelector('a[href="tel:4156091504"]');
      const listBottom = list ? list.getBoundingClientRect().bottom : null;
      const cvTop = cvHeading ? cvHeading.getBoundingClientRect().top : null;
      const footer = document.querySelector('.site-footer');
      const f0 = footer.querySelector('.f0');
      const f1 = footer.querySelector('.f1');
      const f2 = footer.querySelector('.f2');
      const f1Links = [...f1.querySelectorAll('a')].map((a) => ({
        href: a.getAttribute('href'),
        text: a.textContent.trim(),
        color: getComputedStyle(a).color,
      }));
      return {
        bg,
        runs,
        bodyText: canvas.innerText.replace(/\s+/g, ' ').trim(),
        hasWixMarkup: /wixui-rich-text|data-auto-recognition/i.test(document.documentElement.outerHTML),
        cvHref: cvLink?.getAttribute('href') || null,
        cvText: cvLink?.textContent.trim() || null,
        hasLinkedin: !!linkedin,
        hasMailto: !!mailto,
        telText: tel?.textContent.trim() || null,
        listToCvGap: listBottom !== null && cvTop !== null ? +(cvTop - listBottom).toFixed(1) : null,
        footer: {
          f0Display: f0 ? getComputedStyle(f0).display : null,
          f0Color: f0 ? getComputedStyle(f0).color : null,
          f0Bottom: f0 ? f0.getBoundingClientRect().bottom : null,
          f1Text: f1.textContent.replace(/\s+/g, ' ').trim(),
          f1Color: getComputedStyle(f1).color,
          f1Top: f1.getBoundingClientRect().top,
          f1Bottom: f1.getBoundingClientRect().bottom,
          f1Links,
          f2Text: f2.textContent.replace(/\s+/g, ' ').trim(),
          f2Color: getComputedStyle(f2).color,
          f2Top: f2.getBoundingClientRect().top,
        },
      };
    });
    if (about.hasWixMarkup) colorProblems.push(`w=${w}: raw Wix markup present`);
    const headingRuns = about.runs.filter((r) => r.heading);
    const bodyRuns = about.runs.filter((r) => !r.heading);
    if (headingRuns.length !== 4 || bodyRuns.length < 12) {
      colorProblems.push(`w=${w}: unexpected About text run counts (${headingRuns.length} headings, ${bodyRuns.length} body)`);
    }
    for (const r of headingRuns) {
      if (r.color !== 'rgb(217, 75, 149)') colorProblems.push(`w=${w} heading "${r.text}" is ${r.color}`);
    }
    for (const r of bodyRuns) {
      const cr = contrast(r.color, about.bg);
      if (r.color !== 'rgb(219, 219, 219)' || cr < 8.9) {
        colorProblems.push(`w=${w} ${r.tag} "${r.text}" is ${r.color} (${cr.toFixed(2)}:1)`);
      }
    }
    for (const phrase of [
      'Chaos, meet order.',
      "Hi, I'm Jenny.",
      '20+ years leading mission-driven marketing organizations',
      'Download here',
      'Check out LinkedIn',
      'jenny@makunas.com',
      '415-609-1504',
    ]) {
      if (!about.bodyText.includes(phrase)) aboutProblems.push(`w=${w}: missing "${phrase}"`);
    }
    if (about.cvHref !== `${BASE}files/jenny-makunas-cv.pdf` || about.cvText !== 'Download here') {
      aboutProblems.push(`w=${w}: C.V. link ${about.cvHref} ("${about.cvText}")`);
    }
    if (!about.hasLinkedin || !about.hasMailto || about.telText !== '415-609-1504') {
      aboutProblems.push(`w=${w}: About contact/LinkedIn links incomplete`);
    }
    if (about.listToCvGap === null || about.listToCvGap <= 0) {
      aboutProblems.push(`w=${w}: list-to-C.V. gap ${about.listToCvGap}`);
    }
    const f = about.footer;
    const f1Cr = contrast(f.f1Color, about.bg);
    if (f.f1Color !== 'rgb(193, 198, 209)' || f1Cr < 7.2) {
      footerProblems.push(`w=${w}: footer contact color ${f.f1Color} (${f1Cr.toFixed(2)}:1)`);
    }
    if (f.f1Text !== 'jenny@makunas.com | 415-609-1504') {
      footerProblems.push(`w=${w}: footer contact text "${f.f1Text}"`);
    }
    const hasFooterMail = f.f1Links.some((l) => l.href === 'mailto:jenny@makunas.com' && l.text === 'jenny@makunas.com' && l.color === 'rgb(193, 198, 209)');
    const hasFooterTel = f.f1Links.some((l) => l.href === 'tel:4156091504' && l.text === '415-609-1504' && l.color === 'rgb(193, 198, 209)');
    if (!hasFooterMail || !hasFooterTel) {
      footerProblems.push(`w=${w}: footer contact links ${JSON.stringify(f.f1Links)}`);
    }
    if (f.f2Color !== 'rgb(217, 75, 149)' || f.f2Text !== '© 2024 by Jenny Makunas') {
      footerProblems.push(`w=${w}: footer copyright ${f.f2Color} "${f.f2Text}"`);
    }
    if (f.f2Top < f.f1Bottom + 4) {
      footerProblems.push(`w=${w}: footer contact/copyright gap ${(f.f2Top - f.f1Bottom).toFixed(1)}px`);
    }
    if (w >= 750) {
      if (f.f0Display === 'none' || f.f0Color !== 'rgb(193, 198, 209)' || f.f1Top < f.f0Bottom + 4) {
        footerProblems.push(`w=${w}: footer social row display=${f.f0Display} color=${f.f0Color} gap=${(f.f1Top - f.f0Bottom).toFixed(1)}px`);
      }
    } else if (f.f0Display !== 'none') {
      footerProblems.push(`w=${w}: footer social row visible on phone (${f.f0Display})`);
    }
    await ctx.close();
  }

  const cvRes = await fetch(`${origin}${BASE}files/jenny-makunas-cv.pdf`);
  const cvBytes = cvRes.status === 200 ? (await cvRes.arrayBuffer()).byteLength : 0;
  if (cvRes.status !== 200 || !/pdf/i.test(cvRes.headers.get('content-type') || '') || cvBytes === 0) {
    aboutProblems.push(`C.V. PDF response status=${cvRes.status} type=${cvRes.headers.get('content-type')} bytes=${cvBytes}`);
  }

  const telProblems = [];
  for (const w of [1440, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    let total = 0;
    for (const p of pages) {
      await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
      const info = await page.evaluate(() => ({
        forms: document.querySelectorAll('form').length,
        footerMail: document.querySelectorAll('.site-footer a[href="mailto:jenny@makunas.com"]').length,
        footerTels: [...document.querySelectorAll('.site-footer a[href^="tel:"]')].map((a) => ({
          href: a.getAttribute('href'),
          text: a.textContent.trim(),
          color: getComputedStyle(a).color,
        })),
        bodyTels: [...document.querySelectorAll('.canvas a[href^="tel:"]')].map((a) => ({
          href: a.getAttribute('href'),
          text: a.textContent.trim(),
        })),
      }));
      if (info.forms !== 0) telProblems.push(`w=${w} ${p.slug}: found ${info.forms} form(s)`);
      if (info.footerMail !== 1) telProblems.push(`w=${w} ${p.slug}: ${info.footerMail} footer mailto links`);
      if (info.footerTels.length !== 1 || info.footerTels[0].href !== 'tel:4156091504' || info.footerTels[0].text !== '415-609-1504' || info.footerTels[0].color !== 'rgb(193, 198, 209)') {
        telProblems.push(`w=${w} ${p.slug}: footer tel ${JSON.stringify(info.footerTels)}`);
      }
      const wantBody = p.slug === 'about' || p.slug === 'contact' ? 1 : 0;
      if (info.bodyTels.length !== wantBody || info.bodyTels.some((t) => t.href !== 'tel:4156091504' || t.text !== '415-609-1504')) {
        telProblems.push(`w=${w} ${p.slug}: body tel ${JSON.stringify(info.bodyTels)} (wanted ${wantBody})`);
      }
      total += info.footerTels.length + info.bodyTels.length;
    }
    if (total !== 17) telProblems.push(`w=${w}: counted ${total} tel: links across ${pages.length} pages, wanted 17`);
    await ctx.close();
  }

  check('About body text and links keep #dbdbdb contrast (8.94:1) while headings stay pink', colorProblems.length === 0, colorProblems.slice(0, 3).join('; '));
  check('About keeps its original words, C.V. PDF link, and list-to-C.V. clearance', aboutProblems.length === 0, aboutProblems.slice(0, 3).join('; '));
  check('footer contact line keeps #c1c6d1 contrast (7.23:1), original words, and spacing', footerProblems.length === 0, footerProblems.slice(0, 3).join('; '));
  check('existing phone numbers render as 17 tel: links across all 15 pages on desktop and mobile', telProblems.length === 0, telProblems.slice(0, 3).join('; '));
}


// 15. Responsive image sizing: cold full-scroll home transfer stays under 5 MiB
// on a 390px 1× phone with all 11 tiles decoded and zero duplicate requests,
// steps up cleanly at 2×, and every emitted srcset candidate exists in dist/
// under the active base while keeping the GIF and object-fit:none image intact.
{
  const MAX_HOME_PHONE_1X_BYTES = 5 * 1024 * 1024;
  const sizingProblems = [];
  const summary = [];
  for (const [w, dpr] of [[390, 1], [390, 2], [1440, 1]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: dpr });
    const page = await ctx.newPage();
    const imgRequests = new Map();
    page.on('request', (req) => {
      if (req.resourceType() === 'image' && !req.url().includes('favicon')) {
        imgRequests.set(req.url(), (imgRequests.get(req.url()) || 0) + 1);
      }
    });
    await page.goto(local, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += Math.max(200, window.innerHeight * 0.6)) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 80));
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 150));
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(150);
    const data = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('.canvas a.blk img')].map((img) => ({
        alt: img.alt,
        currentSrc: img.currentSrc,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      }));
      const imgPerf = performance.getEntriesByType('resource').filter((e) => e.initiatorType === 'img');
      const encodedBytes = imgPerf.reduce((sum, e) => sum + e.encodedBodySize, 0);
      return { tiles, encodedBytes };
    });
    const dups = [...imgRequests.entries()].filter(([, count]) => count > 1);
    const decoded = data.tiles.filter((t) => t.complete && t.naturalWidth > 0 && t.naturalHeight > 0);
    summary.push(`${w}@${dpr}x=${(data.encodedBytes / 1048576).toFixed(2)}MiB`);
    if (data.tiles.length !== 11 || decoded.length !== 11) {
      sizingProblems.push(`${w}@${dpr}x: ${decoded.length}/${data.tiles.length} home tiles decoded`);
    }
    if (dups.length > 0 || imgRequests.size !== data.tiles.length) {
      sizingProblems.push(`${w}@${dpr}x: ${imgRequests.size} image request(s) for ${data.tiles.length} tiles (${dups.length} duplicate)`);
    }
    const tileWidths = await Promise.all(
      data.tiles.map(async (t) => {
        let pathname = '';
        try { pathname = new URL(t.currentSrc).pathname; } catch {}
        const disk = pathname.startsWith(BASE) ? path.join(dist, pathname.slice(BASE.length)) : '';
        const meta = disk && disk.startsWith(dist + path.sep) && existsSync(disk) ? await sharp(disk).metadata() : null;
        return { file: pathname.split('/').pop(), width: meta?.width || 0 };
      })
    );
    if (w === 390 && dpr === 1) {
      if (data.encodedBytes <= 0 || data.encodedBytes >= MAX_HOME_PHONE_1X_BYTES) {
        sizingProblems.push(`390@1x home encoded image bytes ${(data.encodedBytes / 1048576).toFixed(2)}MiB (wanted < 5.00MiB)`);
      }
      const oversized = tileWidths.filter((t) => t.width <= 0 || t.width > 480);
      if (oversized.length > 0) {
        sizingProblems.push(`390@1x selected oversized tile(s): ${oversized.map((t) => `${t.file}(${t.width}px)`).slice(0, 2).join(', ')}`);
      }
    }
    if (w === 390 && dpr === 2) {
      const wrongDensity = tileWidths.filter((t) => t.width <= 480 || t.width > 960);
      if (wrongDensity.length > 0) {
        sizingProblems.push(`390@2x selected wrong density tile(s): ${wrongDensity.map((t) => `${t.file}(${t.width}px)`).slice(0, 2).join(', ')}`);
      }
    }
    await ctx.close();
  }
  check('home page serves phone-sized images under 5 MiB at 390px 1×, steps up at 2×, and decodes all 11 tiles', sizingProblems.length === 0, `${summary.join(', ')}${sizingProblems.length ? ` — ${sizingProblems.slice(0, 2).join('; ')}` : ''}`);

  const candidateProblems = [];
  let candidateCount = 0;
  for (const p of pages) {
    const htmlFile = p.path === '/' ? path.join(dist, 'index.html') : path.join(dist, p.path.replace(/^\//, ''), 'index.html');
    const html = await readFile(htmlFile, 'utf8');
    for (const m of html.matchAll(/\bsrcset="([^"]*)"/gi)) {
      for (const entry of m[1].split(',')) {
        const u = entry.trim().split(/\s+/)[0];
        if (!u) continue;
        candidateCount += 1;
        if (!u.startsWith(BASE)) {
          candidateProblems.push(`${p.slug}: ${u} skips base ${BASE}`);
          continue;
        }
        const diskPath = path.join(dist, u.slice(BASE.length));
        if (!diskPath.startsWith(dist + path.sep) || !existsSync(diskPath)) {
          candidateProblems.push(`${p.slug}: missing file ${u}`);
        }
      }
    }
    if (p.slug === 'anna-wintour-how-to-be-a-boss-1') {
      if (html.includes('anna-wintour-how-to-be-a-boss-1-9-')) {
        candidateProblems.push('anna-wintour animated GIF must not emit sized derivatives');
      }
    }
    if (p.slug === 'animaniacs-x-masterclass') {
      if (html.includes('clio-awards-600x309-') && html.includes('images/sized/clio-awards-600x309')) {
        candidateProblems.push('clio-awards object-fit:none image must not emit sized derivatives');
      }
    }
  }
  check('every emitted srcset derivative exists under the active base and keeps GIF and object-fit:none intact', candidateCount > 0 && candidateProblems.length === 0, `${candidateCount} candidates checked${candidateProblems.length ? ` — ${candidateProblems.slice(0, 3).join('; ')}` : ''}`);

  const guardProblems = [];
  const passUrl = (p) => `${BASE}${p.replace(/^\/+/, '')}`;
  resetSizedImages();
  const traversal = await pictureSources({ src: '/images/../package.json', phone: '/images/missing.png', url: passUrl });
  if (traversal.length !== 1 || traversal[0].srcset !== passUrl('/images/missing.png')) {
    guardProblems.push(`traversal/missing returned unexpected sources: ${JSON.stringify(traversal)}`);
  }
  const missing = await pictureSources({ src: '/images/does-not-exist.jpg', url: passUrl });
  if (missing.length !== 0) guardProblems.push(`missing source returned ${missing.length} sources`);
  const tiny = await pictureSources({ src: '/images/linkedin.png', url: passUrl });
  if (tiny.length !== 0) guardProblems.push(`tiny icon emitted ${tiny.length} sources`);
  const noneFit = await pictureSources({ src: '/images/clio-awards-600x309.jpg', fit: 'none', url: passUrl });
  if (noneFit.length !== 0) guardProblems.push(`fit:none emitted ${noneFit.length} sources`);
  const animGif = await pictureSources({ src: '/images/anna-wintour-how-to-be-a-boss-1-9.gif', url: passUrl });
  if (animGif.length !== 0) guardProblems.push(`animated GIF emitted ${animGif.length} sources`);

  const pngOut = await pictureSources({
    src: '/images/now-you.png',
    phone: null,
    box: { phone: { w: 320, h: 180 }, tablet: { w: 983, h: 550 }, desktop: { rect: { w: 983, h: 550 }, wide: { w: 1440, h: 800 } } },
    url: passUrl,
  });
  const webpCandidates = pngOut.filter((s) => s.type === 'image/webp').flatMap((s) => s.srcset.split(',').map((e) => e.trim().split(/\s+/)[0]));
  const sampleRel = webpCandidates[0]?.startsWith(BASE) ? webpCandidates[0].slice(BASE.length) : '';
  if (!sampleRel || !getSizedImage(sampleRel)) {
    guardProblems.push('PNG sample did not emit an in-memory WebP derivative');
  }

  const runMw = (mw, req) => {
    let nextCalled = false;
    const headers = {};
    let body;
    const res = {
      statusCode: 0,
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      end(chunk) { body = chunk; },
    };
    mw(req, res, () => { nextCalled = true; });
    return { nextCalled, statusCode: res.statusCode, headers, body };
  };

  const previewMw = createSizedImagesMiddleware('/jennymakunas.com/');
  const strippedHit = runMw(previewMw, {
    method: 'GET',
    originalUrl: `/jennymakunas.com/${sampleRel}?v=1`,
    url: `/${sampleRel}?v=1`,
  });
  if (strippedHit.nextCalled || strippedHit.statusCode !== 200 || strippedHit.headers['content-type'] !== 'image/webp' || !Buffer.isBuffer(strippedHit.body)) {
    guardProblems.push(`preview dev middleware failed on base-stripped req.url (status=${strippedHit.statusCode}, next=${strippedHit.nextCalled})`);
  }
  const bareBaseMw = createSizedImagesMiddleware('jennymakunas.com');
  const bareHit = runMw(bareBaseMw, { method: 'HEAD', originalUrl: `/jennymakunas.com/${sampleRel}`, url: `/${sampleRel}` });
  if (bareHit.nextCalled || bareHit.statusCode !== 200 || bareHit.body !== undefined) {
    guardProblems.push(`bare-base HEAD middleware failed (status=${bareHit.statusCode}, next=${bareHit.nextCalled})`);
  }
  const skippedBase = runMw(previewMw, { method: 'GET', originalUrl: `/${sampleRel}`, url: `/${sampleRel}` });
  if (!skippedBase.nextCalled) guardProblems.push('preview dev middleware served base-skipping path');
  const cacheMiss = runMw(previewMw, { method: 'GET', originalUrl: '/jennymakunas.com/images/sized/missing-400w.webp', url: '/images/sized/missing-400w.webp' });
  if (!cacheMiss.nextCalled) guardProblems.push('preview dev middleware did not fall through on cache miss');
  const badUri = runMw(previewMw, { method: 'GET', originalUrl: '/jennymakunas.com/images/sized/%E0%A4%A', url: '/images/sized/%E0%A4%A' });
  if (!badUri.nextCalled) guardProblems.push('preview dev middleware did not ignore malformed URI');

  const integration = (astroConfig.integrations || []).find((i) => i?.name === 'jennymakunas-sized-images');
  const registered = [];
  integration?.hooks?.['astro:server:setup']?.({ server: { middlewares: { use: (fn) => registered.push(fn) } } });
  const hookHit = registered.length === 1
    ? runMw(registered[0], { method: 'GET', originalUrl: `${BASE}${sampleRel}`, url: `/${sampleRel}` })
    : null;
  if (!hookHit || hookHit.nextCalled || hookHit.statusCode !== 200) {
    guardProblems.push('astro.config.mjs astro:server:setup hook did not serve emitted image');
  }
  resetSizedImages();
  check('sized-image guards and astro dev middleware handle negative paths, base prefixes, and malformed URIs', guardProblems.length === 0, guardProblems.slice(0, 3).join('; '));
}

// 16. Headings, reviewed media names, local WebVTT captions, motion pause /
// prefers-reduced-motion, and keyboard focus + recovery for films and facade.
{
  // 16a. Heading outline on all 15 routes: exactly one <h1>, zero skipped levels.
  const headingProblems = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  for (const p of pages) {
    await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    const heads = await page.evaluate(() =>
      [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((el) => ({
        level: Number(el.tagName.slice(1)),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
        srOnly: el.classList.contains('sr-only'),
      })),
    );
    const h1s = heads.filter((h) => h.level === 1);
    if (h1s.length !== 1 || !h1s[0].text) {
      headingProblems.push(`${p.slug}: found ${h1s.length} h1(s)`);
    }
    let prev = 0;
    for (const h of heads) {
      if (prev > 0 && h.level > prev + 1) {
        headingProblems.push(`${p.slug}: skipped heading h${prev} -> h${h.level}`);
      }
      prev = h.level;
    }
    if (p.slug === 'thoughts' && heads.length !== 1) {
      headingProblems.push(`thoughts: expected 1 heading, got ${heads.length}`);
    }
    if (p.slug === 'hot-mess-creative-collective' && (heads.length !== 4 || !heads[0]?.srOnly || heads[0]?.text !== 'Hot Mess: Creative Collective')) {
      headingProblems.push(`hot-mess: unexpected outline ${JSON.stringify(heads)}`);
    }
    if (p.slug === 'contact-8' || p.slug === 'contact') {
      if (h1s[0]?.text !== "Let's Chat") headingProblems.push(`contact: h1=${h1s[0]?.text}`);
    }
  }
  check('all 15 pages expose one <h1> with no skipped heading levels', headingProblems.length === 0, headingProblems.slice(0, 3).join('; '));

  // 16b. Reviewed media metadata coverage + zero pending_review + zero filename alts.
  const metaProblems = [];
  const seenImgKeys = new Set();
  const seenVidKeys = new Set();
  for (const p of pages) {
    const composed = composePage(p.slug);
    if (p.slug === 'home') {
      if (composed.tiles.length !== 11 || composed.tiles.some((t) => !t.alt || isFilenameAlt(t.alt))) {
        metaProblems.push('home: work tiles missing clean accessible names');
      }
    }
    for (const b of composed.blocks) {
      if (b.kind === 'image' && b.src) {
        if (b.href) {
          if (!b.alt || isFilenameAlt(b.alt)) metaProblems.push(`${p.slug}: linked image ${b.src} has bad alt "${b.alt}"`);
        } else {
          if (b.mediaKey) seenImgKeys.add(b.mediaKey);
          if (b.metaStatus !== 'approved') metaProblems.push(`${p.slug}: image ${b.src} status=${b.metaStatus}`);
          if (!b.decorative && (!b.alt || isFilenameAlt(b.alt))) {
            metaProblems.push(`${p.slug}: informative image ${b.src} has bad alt "${b.alt}"`);
          }
          if (b.decorative && b.alt !== '') {
            metaProblems.push(`${p.slug}: decorative image ${b.src} has non-empty alt "${b.alt}"`);
          }
        }
      }
      if (b.content?.type === 'video') {
        if (b.content.mediaKey) seenVidKeys.add(b.content.mediaKey);
        if (b.content.captionsStatus !== 'approved' && b.content.captionsStatus !== 'muted-ambient') {
          metaProblems.push(`${p.slug}: video ${b.content.src} captionsStatus=${b.content.captionsStatus}`);
        }
      }
    }
    await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    const domImgs = await page.evaluate(() =>
      [...document.querySelectorAll('img')].map((el) => ({
        src: el.getAttribute('src') || '',
        hasAlt: el.hasAttribute('alt'),
        alt: el.getAttribute('alt') ?? '',
      })),
    );
    for (const img of domImgs) {
      if (!img.hasAlt) metaProblems.push(`${p.slug}: <img> missing alt (${img.src})`);
      else if (img.alt && isFilenameAlt(img.alt)) metaProblems.push(`${p.slug}: filename-like DOM alt "${img.alt}"`);
    }
  }
  const unusedImgs = Object.keys(mediaMeta.images || {}).filter((k) => !seenImgKeys.has(k));
  const unusedVids = Object.keys(mediaMeta.videos || {}).filter((k) => !seenVidKeys.has(k));
  if (unusedImgs.length) metaProblems.push(`unused image meta keys: ${unusedImgs.slice(0, 2).join(', ')}`);
  if (unusedVids.length) metaProblems.push(`unused video meta keys: ${unusedVids.slice(0, 2).join(', ')}`);
  const unmappedImg = resolveImageMeta('nonexistent_key', 'Fallback');
  const unmappedVid = resolveVideoMeta('/videos/missing.mp4', 'Fallback');
  if (unmappedImg.status !== 'unmapped' || unmappedImg.alt !== 'Fallback' || unmappedVid.captionsStatus !== 'unmapped' || unmappedVid.label !== 'Fallback') {
    metaProblems.push('media-meta unmapped fallback failed');
  }
  if (!isFilenameAlt('Screen Shot 2024-01-01.png') || !isFilenameAlt('IMG_1234') || isFilenameAlt('Clio Awards')) {
    metaProblems.push('isFilenameAlt classification failed');
  }
  check('all 62 case-study images and 9 videos are approved in media-meta with zero filename alts', metaProblems.length === 0, metaProblems.slice(0, 3).join('; '));

  // 16c. Local WebVTT captions: all 8 audio films under BASE, text/vtt HTTP 200, parsed cues.
  const captionProblems = [];
  let captionTracks = 0;
  const vttPages = pages.filter((p) =>
    composePage(p.slug).blocks.some((b) => b.content?.type === 'video' && b.content.captions),
  );
  for (const p of vttPages) {
    await page.goto(`${local}${p.path.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
    const tracks = await page.evaluate(async () => {
      const vids = [...document.querySelectorAll('video')];
      const out = [];
      for (const v of vids) {
        const el = v.querySelector('track[kind="captions"]');
        if (!el) continue;
        const tr = v.textTracks[0];
        const waitTrack = () => new Promise((resolve) => {
          if (el.readyState === 2 || el.readyState === 3 || tr?.cues?.length) return resolve();
          const t = setTimeout(resolve, 2000);
          const done = () => { clearTimeout(t); resolve(); };
          el.addEventListener('load', done, { once: true });
          el.addEventListener('error', done, { once: true });
        });
        await waitTrack();
        out.push({
          src: el.getAttribute('src') || '',
          srclang: el.getAttribute('srclang') || '',
          label: el.getAttribute('label') || '',
          mode: tr?.mode || '',
          cues: tr?.cues?.length || 0,
          firstCueText: tr?.cues?.[0]?.text || '',
          videoLabel: v.getAttribute('aria-label') || '',
        });
      }
      return out;
    });
    for (const t of tracks) {
      captionTracks += 1;
      if (!t.src.startsWith(BASE)) captionProblems.push(`${p.slug}: track ${t.src} skips base ${BASE}`);
      if (t.srclang !== 'en' || !t.label || !t.videoLabel) captionProblems.push(`${p.slug}: incomplete track/video attrs`);
      if (t.mode !== 'showing' || t.cues <= 0) captionProblems.push(`${p.slug}: track mode=${t.mode} cues=${t.cues}`);
      if (p.slug === 'mariah-carey-pass-the-mic' && (t.cues !== 1 || t.firstCueText !== '[Mariah Carey singing "Fantasy"]')) {
        captionProblems.push(`mariah-carey cue mismatch: ${t.cues} "${t.firstCueText}"`);
      }
      const res = await fetch(`http://127.0.0.1:${server.address().port}${t.src}`);
      const ct = res.headers.get('content-type') || '';
      const body = await res.text();
      if (res.status !== 200 || !ct.includes('text/vtt') || !body.startsWith('WEBVTT')) {
        captionProblems.push(`${p.slug}: bad vtt response ${res.status} ${ct}`);
      }
    }
  }
  check('all eight audio films serve local text/vtt captions with parsed cues under the active base', captionTracks === 8 && captionProblems.length === 0, `${captionTracks} tracks${captionProblems.length ? ` — ${captionProblems.slice(0, 3).join('; ')}` : ''}`);

  // 16d. Keyboard activation, focus transfer, and error recovery on .filmtitle and .facade.
  // Playwright's bundled Chromium omits proprietary H.264, so supply a minimal
  // VP8 WebM frame on happy-path/retry playback while still aborting for errors.
  const kbProblems = [];
  const PLAYABLE_WEBM = Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHNTbuMU6uEElTDZ1OsggET7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpyrXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMBZUrmvBrgEAAAAAAAA414EBc8WI+jeyac+0KmScgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QCYloA4ImwgRC6gRCagQISVMNn2HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjAuMTYuMTAwc3OyY8CLY8WI+jeyac+0KmRnyKFFo4dFTkNPREVSRIeUTGF2YzYwLjMxLjEwMiBsaWJ2cHgfQ7Z11ueBAKOjgQAAgBACAJ0BKhAAEAAARwiFhYiFhIgCAgAMDWAA/v+rUICjlYEAKACxAQABEBAAGAAYWC/0AAgAAKOVgQBQALEBAAEQEAAYABhYL/QACAAA',
    'base64',
  );
  let abortMp4 = false;
  await page.route('**/*.mp4', (r) =>
    abortMp4
      ? r.abort('failed')
      : r.fulfill({ status: 200, contentType: 'video/webm', body: PLAYABLE_WEBM }),
  );
  await page.goto(`${local}now-you-brand-campaign/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.filmtitle').scrollIntoViewIfNeeded();
  await page.locator('.filmtitle').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const filmKb = await page.evaluate(() => {
    const v = document.querySelector('video');
    return {
      controls: !!v?.controls,
      removed: !document.querySelector('.filmtitle'),
      focusedVideo: document.activeElement === v,
      hasError: !!document.querySelector('.video-error'),
    };
  });
  if (!filmKb.controls || !filmKb.removed || !filmKb.focusedVideo || filmKb.hasError) {
    kbProblems.push(`filmtitle Enter failed: ${JSON.stringify(filmKb)}`);
  }

  abortMp4 = true;
  await page.goto(`${local}now-you-brand-campaign/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.filmtitle').scrollIntoViewIfNeeded();
  await page.locator('.filmtitle').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.video-error .video-retry', { timeout: 5000 });
  const errUi = await page.evaluate(() => ({
    role: document.querySelector('.video-error')?.getAttribute('role'),
    focusedRetry: document.activeElement?.classList.contains('video-retry'),
    videoInert: !!document.querySelector('video')?.inert,
    font: getComputedStyle(document.querySelector('.video-error')).fontFamily,
  }));
  if (errUi.role !== 'alert' || !errUi.focusedRetry || !errUi.videoInert || !errUi.font.includes('Jost')) {
    kbProblems.push(`video error recovery UI wrong: ${JSON.stringify(errUi)}`);
  }
  abortMp4 = false;
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.video-error') && !document.querySelector('video')?.inert, { timeout: 5000 });
  const afterRetry = await page.evaluate(() => ({
    cleared: !document.querySelector('.video-error'),
    focusedVideo: document.activeElement?.tagName === 'VIDEO',
    notInert: !document.querySelector('video')?.inert,
  }));
  if (!afterRetry.cleared || !afterRetry.focusedVideo || !afterRetry.notInert) {
    kbProblems.push(`video retry recovery failed: ${JSON.stringify(afterRetry)}`);
  }
  await page.unroute('**/*.mp4');

  const ytReqs = [];
  await page.route('**/*youtube*', (r) => {
    ytReqs.push(r.request().url());
    r.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' });
  });
  await page.goto(`${local}animaniacs-x-masterclass/`, { waitUntil: 'domcontentloaded' });
  if (ytReqs.length !== 0) kbProblems.push(`facade leaked ${ytReqs.length} pre-activation YouTube request(s)`);
  await page.locator('.facade').scrollIntoViewIfNeeded();
  await page.locator('.facade').focus();
  await page.keyboard.press('Space');
  await page.waitForSelector('iframe.embed', { timeout: 5000 });
  const facKb = await page.evaluate(() => ({
    src: document.querySelector('iframe.embed')?.src || '',
    title: document.querySelector('iframe.embed')?.title || '',
    activeTag: document.activeElement?.tagName || '',
  }));
  if (!facKb.src.startsWith('https://www.youtube-nocookie.com/embed/') || !facKb.title || (facKb.activeTag !== 'IFRAME' && facKb.activeTag !== 'DIV')) {
    kbProblems.push(`facade Space failed: ${JSON.stringify(facKb)}`);
  }
  await ctx.close();
  check('film stills and trailer facade activate by keyboard, transfer focus, and recover from media errors', kbProblems.length === 0, kbProblems.slice(0, 3).join('; '));

  // 16e. Anna Wintour loop video & animated GIF: keyboard pause, resize persistence,
  // prefers-reduced-motion: reduce (JS on & off), and build/dev GIF still guard.
  const motionProblems = [];
  {
    const cNorm = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    const p = await cNorm.newPage();
    await p.route('**/*.mp4', (r) => r.fulfill({ status: 200, contentType: 'video/webm', body: PLAYABLE_WEBM }));
    await p.goto(`${local}anna-wintour-how-to-be-a-boss-1/`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => {
      const vb = document.querySelector('[data-motion-kind="video"]');
      const v = vb?.querySelector('video');
      return vb?.dataset.motionPaused === 'false' && v && !v.paused;
    }, { timeout: 5000 });
    const before = await p.evaluate(() => {
      const vb = document.querySelector('[data-motion-kind="video"]');
      const gb = document.querySelector('[data-motion-kind="gif"]');
      const v = vb?.querySelector('video');
      const gs = gb?.querySelector('.motion-still');
      return {
        hasBoxes: Boolean(vb && gb && v && gs),
        vControls: v?.hasAttribute('controls'),
        vAutoplayAttr: v?.hasAttribute('autoplay'),
        gStillSrc: gs?.getAttribute('src') || '',
        gStillHidden: gs ? getComputedStyle(gs).display === 'none' : false,
        vBtnVisible: !vb?.querySelector('.motion-toggle')?.hidden,
        gBtnVisible: !gb?.querySelector('.motion-toggle')?.hidden,
      };
    });
    if (!before.hasBoxes || before.vControls || before.vAutoplayAttr || !before.gStillHidden || !before.vBtnVisible || !before.gBtnVisible || !before.gStillSrc.startsWith(`${BASE}images/stills/`)) {
      motionProblems.push(`normal init wrong: ${JSON.stringify(before)}`);
    }
    await p.locator('[data-motion-kind="gif"] .motion-toggle').scrollIntoViewIfNeeded();
    await p.locator('[data-motion-kind="gif"] .motion-toggle').focus();
    await p.keyboard.press('Enter');
    await p.locator('[data-motion-kind="video"] .motion-toggle').scrollIntoViewIfNeeded();
    await p.locator('[data-motion-kind="video"] .motion-toggle').focus();
    await p.keyboard.press('Space');
    await p.waitForFunction(() => {
      const vb = document.querySelector('[data-motion-kind="video"]');
      const gs = document.querySelector('[data-motion-kind="gif"] .motion-still');
      return vb?.dataset.motionPaused === 'true' && vb?.querySelector('video')?.paused && gs?.complete && gs.naturalWidth > 0;
    }, { timeout: 5000 });
    await p.setViewportSize({ width: 820, height: 900 });
    await p.setViewportSize({ width: 390, height: 844 });
    const afterResize = await p.evaluate(() => {
      const vb = document.querySelector('[data-motion-kind="video"]');
      const gb = document.querySelector('[data-motion-kind="gif"]');
      const v = vb.querySelector('video');
      const gs = gb.querySelector('.motion-still');
      return {
        vPaused: v.paused && vb.dataset.motionPaused === 'true',
        vLabel: vb.querySelector('.motion-toggle').getAttribute('aria-label'),
        gPaused: gb.dataset.motionPaused === 'true' && getComputedStyle(gs).display === 'block',
        gStillDecoded: gs.complete && gs.naturalWidth > 0,
        gLabel: gb.querySelector('.motion-toggle').getAttribute('aria-label'),
      };
    });
    if (!afterResize.vPaused || !afterResize.gPaused || !afterResize.gStillDecoded || !afterResize.vLabel.startsWith('Play video:') || !afterResize.gLabel.startsWith('Play animation:')) {
      motionProblems.push(`pause/resize failed: ${JSON.stringify(afterResize)}`);
    }
    await cNorm.close();
  }
  {
    const cRed = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const p = await cRed.newPage();
    const gifReqs = [];
    p.on('request', (req) => { if (req.url().endsWith('.gif')) gifReqs.push(req.url()); });
    await p.route('**/*.mp4', (r) => r.fulfill({ status: 200, contentType: 'video/webm', body: PLAYABLE_WEBM }));
    await p.goto(`${local}anna-wintour-how-to-be-a-boss-1/`, { waitUntil: 'domcontentloaded' });
    await p.locator('[data-motion-kind="gif"]').scrollIntoViewIfNeeded();
    await p.waitForFunction(() => {
      const gs = document.querySelector('[data-motion-kind="gif"] .motion-still');
      return gs?.complete && gs.naturalWidth > 0;
    }, { timeout: 5000 });
    const red = await p.evaluate(() => {
      const vb = document.querySelector('[data-motion-kind="video"]');
      const gb = document.querySelector('[data-motion-kind="gif"]');
      const v = vb.querySelector('video');
      const gs = gb.querySelector('.motion-still');
      return {
        vPaused: v.paused && v.currentTime === 0 && vb.dataset.motionPaused === 'true',
        gStill: gb.dataset.motionPaused === 'true' && getComputedStyle(gs).display === 'block' && getComputedStyle(gb.querySelector('picture')).display === 'none',
      };
    });
    if (!red.vPaused || !red.gStill || gifReqs.length !== 0) {
      motionProblems.push(`reduced-motion init failed: ${JSON.stringify({ ...red, gifReqs: gifReqs.length })}`);
    }
    // Opt-in Play on both video and GIF under reduced motion
    await p.locator('[data-motion-kind="video"] .motion-toggle').scrollIntoViewIfNeeded();
    await p.locator('[data-motion-kind="video"] .motion-toggle').click();
    await p.waitForFunction(() => document.querySelector('[data-motion-kind="video"]')?.dataset.motionPaused === 'false', { timeout: 5000 });
    await p.locator('[data-motion-kind="gif"] .motion-toggle').scrollIntoViewIfNeeded();
    await p.locator('[data-motion-kind="gif"] .motion-toggle').click();
    await p.waitForFunction(() => document.querySelector('[data-motion-kind="gif"]')?.dataset.motionPaused === 'false', { timeout: 5000 });
    const optIn = await p.evaluate(() => {
      const vb = document.querySelector('[data-motion-kind="video"]');
      const gb = document.querySelector('[data-motion-kind="gif"]');
      return !vb.querySelector('video').paused && gb.dataset.motionPaused === 'false' && getComputedStyle(gb.querySelector('.motion-still')).display === 'none';
    });
    if (!optIn) motionProblems.push('reduced-motion opt-in Play did not resume video and GIF');
    await cRed.close();
  }
  {
    const cNoJs = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', javaScriptEnabled: false });
    const p = await cNoJs.newPage();
    await p.goto(`${local}anna-wintour-how-to-be-a-boss-1/`, { waitUntil: 'domcontentloaded' });
    const noJs = await p.evaluate(() => ({
      vPaused: document.querySelector('[data-motion-kind="video"] video').paused,
      gStill: getComputedStyle(document.querySelector('[data-motion-kind="gif"] .motion-still')).display === 'block',
      gPicHidden: getComputedStyle(document.querySelector('[data-motion-kind="gif"] picture')).display === 'none',
      togglesHidden: [...document.querySelectorAll('.motion-toggle')].every((b) => getComputedStyle(b).display === 'none'),
    }));
    if (!noJs.vPaused || !noJs.gStill || !noJs.gPicHidden || !noJs.togglesHidden) {
      motionProblems.push(`reduced-motion no-JS failed: ${JSON.stringify(noJs)}`);
    }
    await cNoJs.close();
  }
  {
    resetSizedImages();
    const stillEntry = await animatedGifStill('/images/anna-wintour-how-to-be-a-boss-1-9.gif', 'a8ae1a_dae958e1121149cba85d96afd94e06a3~mv2.gif');
    const nonGif = await animatedGifStill('/images/now-you.png');
    const badPath = await animatedGifStill('/images/../package.json');
    if (!stillEntry || !getSizedImage(stillEntry.relPath) || nonGif !== null || badPath !== null) {
      motionProblems.push('animatedGifStill guard failed');
    } else {
      const mw = createSizedImagesMiddleware(BASE);
      let nextCalled = false;
      let statusCode = 0;
      const headers = {};
      mw(
        { method: 'HEAD', originalUrl: `${BASE}${stillEntry.relPath}`, url: `/${stillEntry.relPath}` },
        { setHeader(k, v) { headers[k.toLowerCase()] = v; }, end() {}, set statusCode(v) { statusCode = v; }, get statusCode() { return statusCode; } },
        () => { nextCalled = true; },
      );
      if (nextCalled || statusCode !== 200 || headers['content-type'] !== 'image/jpeg') {
        motionProblems.push(`dev middleware still HEAD failed: status=${statusCode} next=${nextCalled}`);
      }
    }
    resetSizedImages();
  }
  check('Anna Wintour loop and animated GIF support keyboard pause, resize persistence, and prefers-reduced-motion', motionProblems.length === 0, motionProblems.slice(0, 3).join('; '));
}

await browser.close();
server.close();

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
