# Guides (pending from the owner — brief §9)

Drop the current site's guides here as markdown and they become pages with the same URLs:

- `internet/<slug>.md` → `/internet/<slug>`
- `wifi/<slug>.md` → `/wifi/<slug>`

Frontmatter:

```md
---
title: Cómo elegir el internet para tu oficina
description: Fibra, satelital o enlace dedicado: qué conviene según tu zona y tu tamaño.
---
```

Body in Markdown (headings `##`, lists, links). Rendered with `remark-html` (sanitised). They are listed on `/internet` and in the sitemap automatically.
