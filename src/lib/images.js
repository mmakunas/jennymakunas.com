// Build-time responsive image derivatives for Picture.astro.
// Generates width-scaled local variants from each band's chosen crop (phone,
// 1440, or widest original) using sharp, while keeping public/images/, the
// manifest, the extractor, animated GIFs, and object-fit:none images intact.
// PNG crops encode as lossless WebP (zero chroma subsampling, full alpha,
// bit-exact to the resized crop); JPEG crops encode as 4:4:4 MozJPEG at
// quality 90 so saturated campaign graphics and fine text keep sharp edges.
import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export const SIZED_DIR = 'images/sized';
export const STILLS_DIR = 'images/stills';
const WIDTH_LADDER = [400, 600, 800, 1200, 1600];
const MIN_SOURCE_WIDTH = 200;
const MIN_SOURCE_BYTES = 20_000;
const REF_WIDTH = 983;
const WIDE_WIDTH = 1440;
const MOBILE_DESIGN = 320;
const PHONE_MEDIA = '(max-width: 749.9px)';
const MID_MEDIA = '(min-width: 750px) and (max-width: 1449.9px)';

const STORE_KEY = Symbol.for('jennymakunas.sizedImages');
const getStore = () => {
  if (!globalThis[STORE_KEY]) {
    globalThis[STORE_KEY] = {
      emitted: new Map(),
      pending: new Map(),
      meta: new Map(),
    };
  }
  return globalThis[STORE_KEY];
};

const fmt = (n) => String(Math.round(n * 100) / 100);

export function resetSizedImages() {
  const store = getStore();
  store.emitted.clear();
  store.pending.clear();
  store.meta.clear();
}

export function normalizeBasePrefix(base) {
  const trimmed = String(base || '/').replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

export function getSizedImage(relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '');
  return getStore().emitted.get(clean) || null;
}

export function createSizedImagesMiddleware(base) {
  const basePrefix = normalizeBasePrefix(base);
  const prefixes = [`${basePrefix}${SIZED_DIR}/`, `${basePrefix}${STILLS_DIR}/`];
  return (req, res, next) => {
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rawUrl = req.originalUrl || req.url || '';
    let cleanUrl;
    try {
      cleanUrl = decodeURIComponent(rawUrl.split('?')[0]);
    } catch {
      return next();
    }
    if (!prefixes.some((prefix) => cleanUrl.startsWith(prefix))) return next();
    const rel = cleanUrl.slice(basePrefix.length);
    const entry = getSizedImage(rel);
    if (!entry) return next();
    res.statusCode = 200;
    res.setHeader('content-type', entry.mime);
    res.setHeader('content-length', String(entry.bytes));
    res.setHeader('cache-control', 'public, max-age=3600');
    res.end(req.method === 'HEAD' ? undefined : entry.buffer);
  };
}

export async function flushSizedImages(outDir) {
  const store = getStore();
  if (store.pending.size) {
    await Promise.all([...store.pending.values()]);
  }
  if (!store.emitted.size) return 0;
  let written = 0;
  for (const [relPath, entry] of store.emitted.entries()) {
    const dest = path.join(outDir, relPath);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, entry.buffer);
    written += 1;
  }
  return written;
}

function resolvePublicImage(crop) {
  if (!crop || typeof crop !== 'string') return null;
  const normalized = crop.replace(/^\/+/, '');
  if (!normalized.startsWith('images/')) return null;
  const publicRoot = path.resolve(process.cwd(), 'public');
  const imagesRoot = path.resolve(publicRoot, 'images');
  const fullPath = path.resolve(publicRoot, normalized);
  if (!fullPath.startsWith(imagesRoot + path.sep)) return null;
  if (!existsSync(fullPath)) return null;
  return { normalized, fullPath };
}

async function readSourceMeta(crop) {
  const store = getStore();
  if (store.meta.has(crop)) return store.meta.get(crop);
  const task = (async () => {
    const resolved = resolvePublicImage(crop);
    if (!resolved) return null;
    const relUnderImages = resolved.normalized.slice('images/'.length);
    const rawExt = path.extname(relUnderImages);
    const ext = rawExt.toLowerCase();
    if (ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg') return null;
    const [info, meta] = await Promise.all([
      stat(resolved.fullPath),
      sharp(resolved.fullPath).metadata(),
    ]);
    if (!meta.width || !meta.height) return null;
    if ((meta.pages || 1) > 1) return null;
    if (meta.format !== 'png' && meta.format !== 'jpeg') return null;
    const rotated = (meta.orientation || 0) >= 5;
    return {
      crop,
      normalized: resolved.normalized,
      fullPath: resolved.fullPath,
      stem: relUnderImages.slice(0, relUnderImages.length - rawExt.length),
      srcExt: ext.slice(1),
      size: info.size,
      width: rotated ? meta.height : meta.width,
      height: rotated ? meta.width : meta.height,
      format: meta.format,
    };
  })().catch((err) => {
    store.meta.delete(crop);
    throw err;
  });
  store.meta.set(crop, task);
  return task;
}

function encodeVariant(meta, targetWidth) {
  const store = getStore();
  const outExt = meta.format === 'png' ? 'webp' : meta.srcExt;
  const relPath = `${SIZED_DIR}/${meta.stem}-${targetWidth}w.${outExt}`;
  if (store.pending.has(relPath)) return store.pending.get(relPath);

  const task = (async () => {
    let pipe = sharp(meta.fullPath).rotate();
    if (targetWidth < meta.width) {
      pipe = pipe.resize({ width: targetWidth, withoutEnlargement: true });
    }
    pipe = pipe.keepIccProfile();
    const { data, info } =
      meta.format === 'png'
        ? await pipe.webp({ lossless: true, effort: 2 }).toBuffer({ resolveWithObject: true })
        : await pipe
            .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true })
            .toBuffer({ resolveWithObject: true });
    if (data.length >= meta.size) return null;
    const entry = {
      relPath,
      path: `/${relPath}`,
      width: info.width,
      height: info.height,
      bytes: data.length,
      mime: meta.format === 'png' ? 'image/webp' : 'image/jpeg',
      buffer: data,
    };
    return entry;
  })().catch((err) => {
    store.pending.delete(relPath);
    throw err;
  });

  store.pending.set(relPath, task);
  return task;
}

function bandSizing(band, box, imgAspect, fit) {
  const isCover = (fit || 'cover') === 'cover';
  const coverWidth = (bw, bh) => (isCover && bh > 0 ? Math.max(bw, bh * imgAspect) : bw);

  if (band === 'phone') {
    const m = box?.phone;
    const rawPct = m?.w > 0 ? m.w / MOBILE_DESIGN : 1;
    const hPct = m?.h > 0 ? m.h / MOBILE_DESIGN : 0;
    const effPct = coverWidth(rawPct, hPct);
    return {
      sizes: `${fmt(effPct * 100)}vw`,
      minPx: Math.round(320 * effPct),
      maxPx: Math.round(749 * effPct * 2),
    };
  }

  const t = box?.tablet;
  const tRawPct = t?.w > 0 ? t.w / REF_WIDTH : 1;
  const tHPct = t?.h > 0 ? t.h / REF_WIDTH : 0;
  const tEffPct = coverWidth(tRawPct, tHPct);

  const r = box?.desktop?.rect;
  const wide = box?.desktop?.wide || r;
  let desktopExpr = `${fmt(tEffPct * 100)}vw`;
  let dMin = 1000 * tEffPct;
  let dMax = 1449 * tEffPct;

  if (r?.w > 0) {
    const evalAt = (vw) => {
      const k = (vw - REF_WIDTH) / (WIDE_WIDTH - REF_WIDTH);
      const bw = r.w + ((wide?.w ?? r.w) - r.w) * k;
      const bh = r.h + ((wide?.h ?? r.h) - r.h) * k;
      return coverWidth(bw, bh);
    };
    const e1000 = evalAt(1000);
    const e1440 = evalAt(1440);
    const slope = (e1440 - e1000) / (1440 - 1000);
    const intercept = e1000 - 1000 * slope;
    const e1449 = intercept + slope * 1449;
    dMin = Math.min(e1000, e1449);
    dMax = Math.max(e1000, e1449);
    if (Math.abs(slope) < 0.005) {
      desktopExpr = `${Math.ceil(dMax)}px`;
    } else if (Math.abs(intercept) < 1) {
      desktopExpr = `${fmt(slope * 100)}vw`;
    } else if (intercept > 0) {
      desktopExpr = `calc(${fmt(intercept)}px + ${fmt(slope * 100)}vw)`;
    } else {
      desktopExpr = `calc(${fmt(slope * 100)}vw - ${fmt(Math.abs(intercept))}px)`;
    }
  }

  return {
    sizes: `(max-width: 999.9px) ${fmt(tEffPct * 100)}vw, ${desktopExpr}`,
    minPx: Math.round(Math.min(750 * tEffPct, dMin)),
    maxPx: Math.round(Math.max(999 * tEffPct, dMax) * 2),
  };
}

function selectTargetWidths(meta, minPx, maxPx) {
  const widths = new Set();
  for (const w of WIDTH_LADDER) {
    if (w < meta.width * 0.9 && w >= minPx * 0.75 && w <= maxPx * 1.15) {
      widths.add(w);
    }
  }
  const firstAbove = WIDTH_LADDER.find((w) => w >= minPx && w < meta.width * 0.9);
  if (firstAbove) widths.add(firstAbove);

  const sorted = [...widths].sort((a, b) => a - b);
  const neededTop = Math.min(maxPx, meta.width);
  const maxSelected = sorted[sorted.length - 1] || 0;
  // For lossless WebP sources (PNG originals), include native width when the
  // ladder does not already cover 2x demand so browsers never upscale a WebP.
  if (meta.format === 'png' && maxSelected < neededTop * 0.9) {
    sorted.push(meta.width);
  }
  return { widths: sorted, neededTop };
}

async function buildBandSources({ crop, fallbackCrop, media, band, box, fit, url }) {
  const plainFallback = fallbackCrop ? [{ media, srcset: url(fallbackCrop) }] : [];
  if (!crop || fit === 'none') return plainFallback;

  const meta = await readSourceMeta(crop);
  if (!meta || meta.width < MIN_SOURCE_WIDTH || meta.size < MIN_SOURCE_BYTES) {
    return plainFallback;
  }

  const sizing = bandSizing(band, box, meta.width / meta.height, fit);
  const { widths, neededTop } = selectTargetWidths(meta, sizing.minPx, sizing.maxPx);
  if (!widths.length) return plainFallback;

  const encoded = (await Promise.all(widths.map((w) => encodeVariant(meta, w))))
    .filter(Boolean)
    .sort((a, b) => a.width - b.width);

  if (!encoded.length) return plainFallback;

  const store = getStore();
  if (meta.format === 'png') {
    const maxKept = encoded[encoded.length - 1].width;
    // Never trap a WebP-capable browser into upscaling if the top candidate
    // failed the size guard.
    if (maxKept < neededTop * 0.85) return plainFallback;
    for (const e of encoded) store.emitted.set(e.relPath, e);
    const webpSource = {
      media,
      type: 'image/webp',
      srcset: encoded.map((e) => `${url(e.path)} ${e.width}w`).join(', '),
      sizes: sizing.sizes,
    };
    return fallbackCrop ? [webpSource, { media, srcset: url(fallbackCrop) }] : [webpSource];
  }

  // Same-format JPEG: append the original manifest crop as the top width so
  // browsers can pick it natively with zero extra copy and full fallback.
  for (const e of encoded) store.emitted.set(e.relPath, e);
  const srcset = [
    ...encoded.map((e) => `${url(e.path)} ${e.width}w`),
    `${url(crop)} ${meta.width}w`,
  ].join(', ');
  return [{ media, srcset, sizes: sizing.sizes }];
}

export async function pictureSources({ src, crop1440, phone, fit, box, url }) {
  const [phoneSources, midSources] = await Promise.all([
    buildBandSources({
      crop: phone || src,
      fallbackCrop: phone || null,
      media: PHONE_MEDIA,
      band: 'phone',
      box,
      fit,
      url,
    }),
    buildBandSources({
      crop: crop1440 || src,
      fallbackCrop: crop1440 || null,
      media: MID_MEDIA,
      band: 'mid',
      box,
      fit,
      url,
    }),
  ]);
  return [...phoneSources, ...midSources];
}

// Extracts a static frame-0 JPEG for an animated GIF at build/dev time so
// prefers-reduced-motion: reduce and the manual pause control freeze motion
// without touching public/images/ or images/manifest.json.
export async function animatedGifStill(src, mediaKey = null) {
  const resolved = resolvePublicImage(src);
  if (!resolved) return null;
  const ext = path.extname(resolved.normalized).toLowerCase();
  if (ext !== '.gif') return null;

  const store = getStore();
  const keyStem = String(mediaKey || '')
    .replace(/~mv2\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9_-]/gi, '')
    .toLowerCase();
  const fallbackStem = path
    .basename(resolved.normalized, ext)
    .replace(/[^a-z0-9_-]/gi, '')
    .toLowerCase();
  const stem = keyStem || `${fallbackStem}_still`;
  const relPath = `${STILLS_DIR}/${stem}.jpg`;
  if (store.pending.has(relPath)) return store.pending.get(relPath);

  const task = (async () => {
    const meta = await sharp(resolved.fullPath).metadata();
    if (!meta.width || !meta.height || (meta.pages || 1) <= 1) return null;
    const { data, info } = await sharp(resolved.fullPath, { page: 0 })
      .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    const entry = {
      relPath,
      path: `/${relPath}`,
      width: info.width,
      height: info.height,
      bytes: data.length,
      mime: 'image/jpeg',
      buffer: data,
    };
    store.emitted.set(relPath, entry);
    return entry;
  })().catch((err) => {
    store.pending.delete(relPath);
    throw err;
  });

  store.pending.set(relPath, task);
  return task;
}
