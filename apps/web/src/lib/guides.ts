import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import matter from "gray-matter";
import { remark } from "remark";
import html from "remark-html";

/**
 * Markdown guides the owner delivers (brief §6/§9): apps/web/content/guides/<section>/<slug>.md
 * with frontmatter `title`, `description`. URLs keep the historical paths /internet/<slug> and /wifi/<slug>.
 */
export type GuideSection = "internet" | "wifi";

export interface Guide {
  section: GuideSection;
  slug: string;
  title: string;
  description: string;
  html: string;
}

const root = path.join(process.cwd(), "content", "guides");

export async function listGuides(section: GuideSection): Promise<Pick<Guide, "section" | "slug" | "title" | "description">[]> {
  let files: string[] = [];
  try {
    files = (await readdir(path.join(root, section))).filter((f) => f.endsWith(".md"));
  } catch {
    return [];
  }
  const out = [];
  for (const file of files) {
    const raw = await readFile(path.join(root, section, file), "utf8");
    const { data } = matter(raw);
    out.push({
      section,
      slug: file.replace(/\.md$/, ""),
      title: String(data["title"] ?? file),
      description: String(data["description"] ?? ""),
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, "es"));
}

export async function getGuide(section: GuideSection, slug: string): Promise<Guide | null> {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  try {
    const raw = await readFile(path.join(root, section, `${slug}.md`), "utf8");
    const { data, content } = matter(raw);
    const rendered = await remark().use(html, { sanitize: true }).process(content);
    return { section, slug, title: String(data["title"] ?? slug), description: String(data["description"] ?? ""), html: String(rendered) };
  } catch {
    return null;
  }
}
