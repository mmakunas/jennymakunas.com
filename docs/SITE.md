# The site: how the build turns the Wix page into these pages

`content/` says what each page says; `src/layout/*.json` says where the live Wix
page puts each block; the Astro templates put the two together. This file records
the measurements and the decisions behind that, so the next change knows which
half it is editing.

## What the live site actually is

Measured from the free Wix site on 2026-10-31 with Playwright, page by page.

- **Desktop is a 983px canvas that stretches sideways only.** Blocks sit at fixed
  vertical offsets and stretch horizontally with the viewport: a still at
  `x=205.8, w=205.8` at 983 is at `x=40, w=320` at 1440 while its height stays
  400. So every block was captured at 983 and again at 1440, and the build
  interpolates linearly between the two: `left: calc(a + b·100cqw)` from 1000px up
  (the canvas is never narrower than the design there).
- **Between the phone layout and the desktop one (750–999.9px) the same 983px page
  is drawn at the window's scale**: every captured length — position, box, type
  size, rule, header row, footer band — is its share of 983 in `cqw`, so the
  composition, its crops and its line breaks hold and nothing runs off the right
  edge. A box the capture draws past the page edge — Wix lets a campaign heading
  run into the margin — keeps its line count but is fitted to the room the canvas
  leaves, so no last letter is cut. The phone layout takes over below 750. The band
  turns over at 1000 rather than at the 983 design width because a media query
  counts the window's scrollbar and the canvas does not, so turning over at 983
  would let a classic 15–17px scrollbar take the design's right edge.
- **Phones get a different layout**, a 320px canvas that the browser scales to the
  device width: a header with a hamburger instead of the nav row, blocks stacked
  instead of side by side, and its own type sizes. The build reproduces it as a
  320px design with every length in `cqw`, which is the same thing the browser
  scaling does at any phone width.
- **The Work grid is a Wix gallery**, not page content: two columns, 4:3 cells,
  full width. Its boxes are captured with the rest of the page and paired with the
  Markdown's linked images in order.

`npm run extract-layout` re-measures all of it into `src/layout/` (about ten
minutes for 15 pages, three loads each). It needs the network; the build does not.

## How a page is composed

`src/lib/content.js` parses `content/<slug>.md`. `src/lib/site.js` decides where
each Markdown block goes:

- **Text** pairs with the captured box in the same order, so a paragraph Wix
  wrapped differently still finds its own box. An empty captured paragraph is the
  space Wix draws between two paragraphs, not a paragraph of its own: it keeps its
  place and takes none of the Markdown.
- **Media** (images, films, the trailer facade) pairs by identity — the same
  picture, the same film's poster, the one embedded player — never by lucky
  position. A picture in the Markdown with no box on the page, or a box with no
  picture, fails the build instead of falling back to the captured content.
- **The phone layout** pairs against the desktop one on the *captured* wording, so
  editing a word of copy cannot re-pair its boxes; a block with no phone twin fails
  the build the same way.
- **On phones the Work grid starts below the flowed prompt**, keeping the gap the
  capture shows between them: a prompt that runs past its captured box (Jost wraps
  one line where Futura did not) carries the grid, the closing contact action and
  the page's height down with it instead of letting the first picture cover it.
- **A bulleted list** is one Markdown block but several boxes: the first box
  carries the list and the rest are its continuation.
- **Captured foreground colour and mobile phone links** are mapped explicitly
  from the layout JSON onto the Markdown content, never by copying raw Wix HTML:
  when a captured block paints all of its visible text in an inner inline colour
  span (the `#dbdbdb` body copy and links on `/about`), that colour overrides
  the pink parent default while headings stay pink; when the mobile capture marks
  a phone number as `tel:`, the matching number from the Markdown renders as a
  `tel:` link.
- A box with nothing in `content/` is an orphan and is reported by
  `node scripts/site/report.mjs`; a block in `content/` with no box would be a
  leftover. Today the only orphans are empty paragraphs Wix leaves behind.

Nothing is hot-linked: an image the manifest does not know is not rendered at
all, which is why `lint:paths` can assert that no request leaves the built site.

## Chrome

The header and footer words come from `content/_site.md`; their positions come
from the capture (`src/layout/site.json`). The footer contact line honours the
captured `#c1c6d1` light contact colour and renders both its email (`mailto:`)
and phone (`tel:`) links explicitly in `Footer.astro`. The active page is tinted the accent
the live site uses. Below 750px the header becomes the logo and a hamburger, and
the menu is the site's own: Work expands to the 11 case studies, Thoughts to its
two links, then About and Contact. The menu is the phone layout's, so when the
window grows past 750px with it open — a rotation or a resize — it closes, gives
the page its scroll back and puts the keyboard on a control that is still drawn.

## Media decisions (Michael, 2026-10-31)

- **Films** play in a native `<video>` at the player's captured box, with the
  still as `poster` and `preload="metadata"`. No control bar shows until the visitor
  starts the film, which is what Wix does: the still carries the player's title and a
  play circle, and activating it (pointer or keyboard) hands the film its controls,
  transfers focus onto the player, and offers keyboard-accessible retry recovery if
  loading fails. All eight films with audio carry local WebVTT `<track kind="captions">`
  files under `public/captions/`, joined by stable Wix video keys in
  `src/data/media-meta.json` so re-extraction never overwrites reviewed labels or
  tracks. The Anna Wintour background loop stays muted with no native control bar
  and adds a keyboard-operated Pause/Play toggle that starts still under
  `prefers-reduced-motion: reduce` (both with and without JS). The animated GIF on
  the same page pairs with a build-time frame-0 still under `images/stills/`
  (served in dev by Astro middleware) and the same keyboard Pause/Play and
  `prefers-reduced-motion: reduce` still behavior without touching `public/images/`
  or `images/manifest.json`.
- **Headings and image descriptions** are normalized in `src/lib/site.js` and
  `src/data/media-meta.json` without altering captured typography or geometry: every
  route exposes one `<h1>` with no skipped heading levels (using a visually hidden
  `<h1>` on Hot Mess, where all three visible headings are equal `<h2>` sections),
  decorative portraits/stills render `alt=""`, informative case-study images carry
  reviewed descriptions keyed by stable Wix media IDs, and Home Work tiles and
  Contact social links keep their link names intact.
- **Pictures are cropped to their box, as Wix crops them.** Wix serves a `fill`
  rendition sized to the shape of each box. The desktop canvas keeps stretching past
  1440, so on the desktop the box only ever gets wider: the extractor reads each page
  at 1920, where a box crops its picture the least, and a narrower box then crops that
  picture on the sides only — the crop Wix serves it. The phone layout's box is a
  different shape altogether, so the extractor reads every page again at 390 with a
  phone user agent and downloads that rendition too; the manifest keeps it inside the
  same row, and the build swaps to it below the breakpoint with `<picture>`. A phone
  rendition is only stored when its crop differs from the desktop one. At build
  time `src/lib/images.js` generates width-scaled local derivatives under
  `images/sized/` from each band's chosen crop (`phone || src` below 750px,
  `crop1440 || src` from 750px to 1449.9px) using `sharp`, encoding PNG crops as
  lossless WebP and JPEG crops as 4:4:4 MozJPEG (quality 90) while keeping ICC
  profiles, original `public/images/` files, `images/manifest.json`, the
  animated GIF, `object-fit: none` images, and non-WebP/`>= 1450px` fallback
  URLs intact.
- **The Animaniacs trailer** is a click-to-play facade: the local thumbnail and a
  play button, and the `youtube-nocookie.com` iframe is only inserted on click.
  Nothing is fetched from YouTube before that.
- **Contact** is mailto only: the email, the phone and the three social links as
  served. There is no form. A form would mean a third-party service, which the
  first release rules out.

## Fonts

Cormorant Garamond is self-hosted from the files Wix served (SIL OFL, see
`fonts/REPORT.md`). Futura LT Book and Avenir LT Light are Monotype licences Wix
sublicenses and cannot be copied, so the build uses the nearest Google Fonts
equivalents **Jost** and **Mulish**, self-hosted from `public/fonts/` with their
OFL licences. No font request leaves the site. `scripts/extract.py` fetches those
two families at a pinned version (`SUBSTITUTES`), so a fresh extraction reproduces
`public/fonts/` byte for byte and `--check` can prove it.

## Head, descriptions and the sitemap

Each page's head carries the share fields Wix's own heads carried — `og:title`,
`og:url`, `og:site_name`, `og:type`, `twitter:card`, `twitter:title` — rebuilt
from the page's title, its canonical address and the site name in the header,
plus one `description`. Wix published no description on any page, so each is
quoted from that page's own copy (`src/lib/meta.js`): the first paragraph long
enough to read as a sentence, a heading on the Work page, and the Work page's
pitch on the one page whose copy holds no sentence (Contact is a card of labels
and numbers). An excerpt longer than 160 characters is cut at a sentence end when
one falls inside the limit and at least 60 characters in, and otherwise after the
last whole word it fits. No description introduces a word the site does not
already say.

`/sitemap.xml` is written at build time (`src/pages/sitemap.xml.ts`) from the
same content tree the pages are generated from, so a page that exists is a page
the sitemap lists. Each build lists itself: the `SITE` origin plus the `BASE`
path. `/robots.txt` is not generated.

Each page links the local J monogram site icon under the active `BASE`:
`public/favicon.svg` (Cormorant Garamond `#dbdbdb` on `#3b313f`) and a 16/32/48
`public/favicon.ico` generated from it.

## Checks

- `npm run build` — Astro build, then `lint:paths`, which fails on an absolute
  `href`/`src` that skips the base and on any request to a Wix domain.
- `npm run lint:paths` also covers `srcset`, `poster` and CSS `url()`, so a
  protocol-relative or base-skipping URL fails wherever it hides.
- `npm run verify` — 78 behaviour checks on the built site: every route 200, no
  third-party requests, nine films with posters and no control bar before play, the
  mailto and social links, every page's canonical address and share fields, each
  description quoting the page it belongs to, the 15-entry sitemap at this build's
  addresses, the declared SVG and 16/32/48 ICO site icons, the mobile menu opening,
  holding the keyboard and navigating, the trailer's facade, the Work dropdown, the
  menu handing the page back its scroll when the window grows past 750, and the
  layout at twelve widths from 320 to 1440 on four pages — no page wider than its
  window, no cropped line of text, the home grid clear of the prompt, Contact on
  screen, the eleven Work links present — plus all fifteen pages at 750, 768 and
  999 with nothing of the words over a picture. The crop check reads the manifest
  itself, so every picture is held to the crop family (and aspect ratio) its
  width is owed across phone, 1440, and `>= 1450px` boundaries at 1× and 2× —
  including fallback URLs and pictures without a phone crop — on its own page
  as well. Four further checks hold About body text and links to their
  `#dbdbdb` 8.94:1 contrast with pink headings, verify the C.V. PDF link and
  About copy, hold the footer contact line to `#c1c6d1` (7.23:1) and its
  spacing across desktop, tablet and phone, and verify all 17 `tel:` links
  across the 15 pages without adding a form. Two responsive image checks verify
  cold full-scroll home image bytes stay under 5 MiB at 390px 1× with all 11
  tiles decoded, zero duplicate requests, and Retina 2× step-up, and confirm
  every emitted `srcset` derivative exists under the active `BASE` while
  leaving the GIF and `object-fit: none` image intact. Five accessibility and
  motion checks verify one `<h1>` with no skipped levels on all 15 routes, complete
  approved `media-meta.json` coverage with zero `pending_review` entries and zero
  filename-like `alt` strings across all 15 pages, all 8 local `text/vtt` caption
  tracks with parsed cues under the active `BASE`, keyboard activation/focus
  transfer/error recovery on `.filmtitle` and `.facade`, and keyboard pause, resize
  persistence, and `prefers-reduced-motion: reduce` still states (JS on and off)
  for the Anna Wintour loop and animated GIF.
- `npm run shots` — the 30-pair fidelity pass into `shots/`: every page at 1440
  and 390, with Wix blocked, beside the live Wix page.
- `npm run measure` — the same comparison as numbers: block positions against the
  live site, at both widths.
