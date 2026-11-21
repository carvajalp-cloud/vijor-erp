# Guides

`<section>/<slug>.md` → `/<section>/<slug>` (the URLs of the previous site). Sections: internet, wifi, redes,
ciberseguridad, microsoft, equipos, videovigilancia, problemas (`src/lib/guides.ts` → `GUIDE_SECTIONS`).
Each section has its route in `src/app/<section>/[slug]/page.tsx` (rendered by `components/guide-page.tsx`).

Frontmatter:

```md
---
title: "<title> (without the brand; the layout appends it)"
heading: "h1 of the page"
description: "meta description"
updated: "YYYY-MM-DD"   # date the CONTENT last changed (sitemap lastmod) — update it when you edit the guide
source: "/old/path"     # where it came from
faq:                    # optional; shown on the page and emitted as FAQPage with the same words
  - q: "…"
    a: "…"
---
```

The 53 guides were restored on 2026-11-20 from the VilmIA backup with `tools/seo/import_guides.py` (cleans
company data, retired services and store prices). The closing call to action comes from the page, per section.
