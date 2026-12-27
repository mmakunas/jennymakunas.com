# jennymakunas.com

Static site for Jenny Makunas (brand strategist), ported from Wix. Astro, GitHub Pages, custom domain `www.jennymakunas.com`. The bar for the first release is "as it was": same copy, images, order and look as https://jenny6926.wixsite.com/mysite without the Wix banner. The design record is `docs/DESIGN.md`.

## Rules for agent sessions
- The repo is the whole scope. Never touch Wix, DNS, GitHub settings or any account; say in the PR when a step needs one.
- No analytics, no tracking, no third-party scripts, no request to any `wix*` domain in the built site.
- Content lives in `content/<slug>.md`; images in `public/images/` with `images/manifest.json`; never hot-link to Wix.
- Paths stay identical to the Wix site (including `/contact-8`). `BASE` env var sets Astro's `base` (`/jennymakunas.com/` preview, `/` production).
- Branch `capy/<short-name>`; PR title in plain words saying what changed, with the issue as a trailing reference `(#N)`, and `Closes #N` in the body (`.gstack/plain-titles.json` lists the words and codes the `Plain title` check refuses); PR body opens with one or two plain sentences, then `## What changed`, `## Why`, `## Approvals`, `## Follow-ups`, with machine lines under the `<!-- gstack:agent-notes -->` marker; test the change before opening the PR, and open it finished.
- Merging: a Thread merges its own change once the crew's `CREW.md` says `Threads merge: yes`; until then it hands the PR to the Captain. First `gstack-land-check --pr <n> --sha <full sha>` must print `LAND_CHECK: yes` for the exact commit; then run `gh pr merge <n> --squash --match-head-commit <full sha>`. Two kinds of change go to the Captain before the merge, because Michael decides them himself: anything that changes what a visitor reads or sees, and anything under issue #12 (which checks `main` requires).
- Never print environment values.

## Hosting facts (verified 2026-10-31)
- GitHub Pages is enabled on this repo with build type `workflow` (Actions). The preview (project site) is https://www.makunas.com/jennymakunas.com/ because the mmakunas user site has the custom domain www.makunas.com; `BASE=/jennymakunas.com/` for the preview build.
- Production: custom domain `www.jennymakunas.com` set in Settings → Pages (Michael, Sunday); then `BASE=/`.
