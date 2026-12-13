// The head's share fields and the one description each page carries.
//
// Wix's pages carried og:title, og:url, og:site_name, og:type, twitter:card and
// twitter:title, and no description at all. The fields come back from the page's
// own title, its canonical address and the site name; the description is quoted
// from the page's own copy, so no new wording enters the site.
import { allPages } from './content.js';

const MIN = 60; // shorter than this and a block is a label, not a sentence
const MAX = 160; // past this a search result would cut the excerpt anyway

const clip = (text) => {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= MAX) return t;
  const part = t.slice(0, MAX);
  let stop = -1;
  for (const m of part.matchAll(/[.?!][”’"')]*(?=\s|$)/g)) stop = m.index + m[0].length;
  if (stop >= MIN) return part.slice(0, stop);
  return `${part.slice(0, part.lastIndexOf(' '))}…`;
};

const firstLong = (page) =>
  page.blocks.find((b) => b.type === 'text' && b.tag === 'p' && b.text.length >= MIN) ||
  page.blocks.find((b) => b.type === 'text' && b.text.length >= MIN);

let siteLine = null;

// The Work page's pitch: the site's own line, used by a page whose copy has no
// sentence to excerpt (Contact is a card of labels and numbers).
export const siteDescription = () => {
  if (siteLine === null) {
    const home = allPages().find((p) => p.path === '/');
    const block = home && firstLong(home);
    siteLine = block ? clip(block.text) : '';
  }
  return siteLine;
};

export const descriptionOf = (page) => {
  const block = firstLong(page);
  if (block) return clip(block.text);
  // A page with neither a sentence of its own nor a Work line to borrow falls
  // back to its own title, which is the one line every page is sure to have.
  return siteDescription() || String(page.title || '');
};
