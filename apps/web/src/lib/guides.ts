import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import matter from "gray-matter";
import { remark } from "remark";
import html from "remark-html";

/**
 * Markdown guides: apps/web/content/guides/<section>/<slug>.md, frontmatter `title`, `description`, `updated`
 * (YYYY-MM-DD, the date its content last changed) and optional `faq` ([{q, a}], shown on the page and as FAQPage).
 * URLs keep the historical paths /<section>/<slug> (restored 2026-11-20 from the previous site).
 */
export const GUIDE_SECTIONS = ["internet", "wifi", "redes", "ciberseguridad", "microsoft", "equipos", "videovigilancia", "problemas"] as const;
export type GuideSection = (typeof GUIDE_SECTIONS)[number];

export const SECTION_TITLES: Record<GuideSection, string> = {
  internet: "Internet",
  wifi: "Wifi",
  redes: "Redes",
  ciberseguridad: "Ciberseguridad",
  microsoft: "Microsoft 365",
  equipos: "Equipos",
  videovigilancia: "Videovigilancia",
  problemas: "Problemas y soluciones",
};

export interface GuideMeta {
  section: GuideSection;
  slug: string;
  title: string;
  /** The page's h1 (the old page headline); `title` is the <title>. */
  heading: string;
  description: string;
  updated: string;
}

export interface Guide extends GuideMeta {
  html: string;
  faq: { q: string; a: string }[];
}

const root = path.join(process.cwd(), "content", "guides");

const str = (v: unknown, fallback: string): string => (typeof v === "string" ? v : v instanceof Date ? v.toISOString().slice(0, 10) : fallback);

function meta(section: GuideSection, slug: string, data: Record<string, unknown>): GuideMeta {
  return {
    section,
    slug,
    title: str(data["title"], slug),
    heading: str(data["heading"], str(data["title"], slug)),
    description: str(data["description"], ""),
    updated: str(data["updated"], "2026-11-20"),
  };
}

export async function listGuides(section: GuideSection): Promise<GuideMeta[]> {
  let files: string[] = [];
  try {
    files = (await readdir(path.join(root, section))).filter((f) => f.endsWith(".md"));
  } catch {
    return [];
  }
  const out: GuideMeta[] = [];
  for (const file of files) {
    const { data } = matter(await readFile(path.join(root, section, file), "utf8"));
    out.push(meta(section, file.replace(/\.md$/, ""), data));
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, "es"));
}

export async function listAllGuides(): Promise<GuideMeta[]> {
  return (await Promise.all(GUIDE_SECTIONS.map((s) => listGuides(s)))).flat();
}

export async function getGuide(section: GuideSection, slug: string): Promise<Guide | null> {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  try {
    const raw = await readFile(path.join(root, section, `${slug}.md`), "utf8");
    const { data, content } = matter(raw);
    const rendered = await remark().use(html, { sanitize: true }).process(content);
    const faq = Array.isArray(data["faq"]) ? (data["faq"] as { q: unknown; a: unknown }[]).map((f) => ({ q: str(f.q, ""), a: str(f.a, "") })).filter((f) => f.q && f.a) : [];
    return { ...meta(section, slug, data), html: String(rendered), faq };
  } catch {
    return null;
  }
}
