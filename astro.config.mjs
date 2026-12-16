import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import { flushSizedImages, getSizedImage, resetSizedImages, SIZED_DIR } from './src/lib/images.js';

// GitHub Pages serves this repo from two places:
//   production — www.jennymakunas.com, served at the root            BASE=/
//   preview    — www.makunas.com/jennymakunas.com/, served under a path
//                BASE=/jennymakunas.com/
// Every internal URL goes through Astro's base-aware helpers, and a build step
// fails if any absolute href/src in the output skips the prefix.
const base = process.env.BASE || '/';
const basePrefix = base.replace(/\/?$/, '/');

const sizedImages = {
  name: 'jennymakunas-sized-images',
  hooks: {
    'astro:build:start'() {
      resetSizedImages();
    },
    async 'astro:build:done'({ dir }) {
      await flushSizedImages(fileURLToPath(dir));
    },
    'astro:server:setup'({ server }) {
      const prefix = `${basePrefix}${SIZED_DIR}/`;
      server.middlewares.use((req, res, next) => {
        let cleanUrl;
        try {
          cleanUrl = decodeURIComponent((req.url || '').split('?')[0]);
        } catch {
          return next();
        }
        if (!cleanUrl.startsWith(prefix)) return next();
        const rel = cleanUrl.slice(basePrefix.length);
        const entry = getSizedImage(rel);
        if (!entry) return next();
        res.statusCode = 200;
        res.setHeader('content-type', entry.mime);
        res.setHeader('cache-control', 'public, max-age=3600');
        res.end(entry.buffer);
      });
    },
  },
};

export default defineConfig({
  site: process.env.SITE || 'https://www.jennymakunas.com',
  base,
  trailingSlash: 'ignore',
  build: { format: 'directory', inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
  integrations: [sizedImages],
});
