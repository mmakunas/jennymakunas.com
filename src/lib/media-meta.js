// Reviewed accessibility metadata for media, stored separately from generated
// content/ and manifest files and joined by stable Wix media keys.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

const mediaMeta = readJson('src/data/media-meta.json');
const videoManifest = readJson('videos/manifest.json');

export const videoIdFromUrl = (url) => {
  const m = /\/video\/([0-9a-f]{6}_[0-9a-f]{32})(?:\/|$)/i.exec(String(url || ''));
  return m ? m[1].toLowerCase() : null;
};

const fileToVideoKey = new Map(
  (videoManifest.videos || [])
    .map((v) => [`/${v.file}`, videoIdFromUrl(v.url)])
    .filter(([, key]) => Boolean(key)),
);

export const FILENAME_ALT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|mp4|mov)$|^(?:screen\s*shot|screenshot|img_\d+|kro\d+|unit\s*#?\d+|\d{8}_|\d{6,}_)/i;

export const isFilenameAlt = (value) => FILENAME_ALT_RE.test(String(value || '').trim());

export const videoKeyForFile = (src) => fileToVideoKey.get(src) || null;

export function resolveImageMeta(mediaKey, fallbackAlt = '') {
  const entry = mediaKey ? mediaMeta.images?.[mediaKey.toLowerCase()] : null;
  if (!entry) {
    return {
      key: mediaKey || null,
      kind: fallbackAlt ? 'informative' : 'decorative',
      decorative: !fallbackAlt,
      alt: fallbackAlt || '',
      motionLabel: null,
      status: 'unmapped',
    };
  }
  if (entry.status !== 'approved') {
    return {
      key: mediaKey.toLowerCase(),
      kind: entry.kind,
      decorative: false,
      alt: fallbackAlt || '',
      motionLabel: entry.motionLabel || null,
      status: entry.status,
    };
  }
  const decorative = entry.kind === 'decorative';
  return {
    key: mediaKey.toLowerCase(),
    kind: entry.kind,
    decorative,
    alt: decorative ? '' : entry.alt || '',
    motionLabel: entry.motionLabel || null,
    status: 'approved',
  };
}

export function resolveVideoMeta(src, fallbackTitle = '') {
  const key = videoKeyForFile(src);
  const entry = key ? mediaMeta.videos?.[key] : null;
  if (!entry) {
    return {
      key,
      label: fallbackTitle || '',
      captions: null,
      captionsStatus: 'unmapped',
    };
  }
  return {
    key,
    label: entry.label || fallbackTitle || '',
    captions: entry.captionsStatus === 'approved' ? entry.captions : null,
    captionsStatus: entry.captionsStatus,
  };
}

export { mediaMeta };
