"""Convierte las 54 guías del respaldo VilmIA (JSON por página) a Markdown para apps/web/content/guides.
Uso: python -I import_guides.py <dir_respaldo_legal> <dir_salida_guides> <informe.md>
Limpia: bloques CATALOG/CREDIBILITY/CTA/CONTACT/MEDIA-imagen; frases con VilmIA, tienda, Network Guardian,
agentes de IA o precios publicados; "empresa familiar" -> "empresa panameña"; enlaces a rutas retiradas."""
import glob, json, os, re, sys

SRC, OUT, REPORT = sys.argv[1], sys.argv[2], sys.argv[3]
SECTIONS = {"internet", "wifi", "redes", "ciberseguridad", "microsoft", "equipos", "videovigilancia", "problemas"}
SKIP_PATHS = {"/redes/monitoreo-de-red-y-network-guardian"}  # el servicio salió del ERP: 301 a /soporte-ti
UPDATED = "2026-11-20"

BANNED = re.compile(r"vilm\s?ia|network guardian|tienda en l[ií]nea|nuestra tienda|agentes? de ia|agentes? de software|usamos un agente|inteligencia artificial|precio (visible|en l[ií]nea|publicado)|con precio|precios? publicad|precio de compra publicad|productos publicados", re.I)
HOURS = "en horario hábil: lunes a viernes de 8:00 a. m. a 6:00 p. m. y sábados de 8:00 a. m. a 12:00 m. (solo remoto)"
HOURS_PATTERNS = [
    r"(?:en |dentro del |dentro de la )?(?:horario de oficina|horario laboral|jornada de oficina|jornada laboral|jornada de trabajo),? de lunes a viernes",
    r"de lunes a viernes,? (?:en |dentro del |dentro de la )(?:horario de oficina|horario laboral|jornada de oficina|jornada laboral|jornada de trabajo)",
    r"(?:es )?8×5,? en horario de oficina de lunes a viernes",
    r"en horario de oficina, 8×5 de lunes a viernes",
]
LINK_MAP = [
    (r"\(/soluciones\)", "(/guias)"),
    (r"\(/catalogo[^)]*\)", "(/equipos-y-licencias)"),
    (r"\(/otros-servicios[^)]*\)", "(/equipos-y-licencias)"),
    (r"\(/internet-empresarial\)", "(/internet)"),
    (r"\(/wifi-administrado\)", "(/internet)"),
    (r"\(/microsoft\)", "(/equipos-y-licencias/microsoft-365)"),
    (r"\(/equipos\)", "(/equipos-y-licencias/computadoras)"),
    (r"\(/soluciones-de-impresion\)", "(/equipos-y-licencias/impresoras)"),
    (r"\(/servicios\)", "(/soporte-ti)"),
    (r"\(/redes/monitoreo-de-red-y-network-guardian\)", "(/soporte-ti)"),
]
removed = []  # (path, frase)


def fix_text(path: str, text: str) -> str:
    text = re.sub(r"empresa familiar (y )?panameña", "empresa panameña", text, flags=re.I)
    text = re.sub(r"\s+y es una empresa familiar\b", "", text, flags=re.I)
    text = re.sub(r",? (es )?una empresa familiar\b", "", text, flags=re.I)
    for p in HOURS_PATTERNS:
        text = re.sub(p, HOURS, text, flags=re.I)
    text = re.sub(r"^(Lunes a viernes|De lunes a viernes) en (?:horario de oficina|horario laboral|jornada de oficina|jornada laboral)", "En horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m. y sábados de 8:00 a. m. a 12:00 m., solo remoto)", text, flags=re.M)
    text = re.sub(r"\b(Horario de oficina|Atención en jornada de oficina), de lunes a viernes", r"Atención " + HOURS, text)
    text = text.replace("es 8×5, " + HOURS, "es " + HOURS)
    for a, b in LINK_MAP:
        text = re.sub(a, b, text)
    # links a rutas que ya no existen (agentes, productos de la tienda): se deja el texto sin enlace
    text = re.sub(r"\[([^\]]+)\]\((/agentes[^)]*|/productos?/[^)]*|/tienda[^)]*|/p/[^)]*)\)", r"\1", text)
    out_lines = []
    for line in text.split("\n"):
        parts = re.split(r"(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡\[\*])", line)
        kept = []
        for s in parts:
            if BANNED.search(s):
                removed.append((path, s.strip()))
            else:
                kept.append(s)
        new = " ".join(kept).rstrip()
        if line.strip() and not new.strip():
            continue  # la línea entera era una frase retirada
        out_lines.append(new)
    return "\n".join(out_lines).strip()


def h(path, t):
    t = fix_text(path, t or "")
    return ("## " + t + "\n\n") if t else ""


def q(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)


def clean_title(t: str) -> str:
    return re.sub(r"\s*[|·-]\s*Vijor( Networks?)?\s*$", "", t or "").strip()


count = 0
report_rows = []
for f in sorted(glob.glob(os.path.join(SRC, "vijor-cm*.json"))):
    pg = json.load(open(f, encoding="utf8"))["page"]
    path = pg["path"]
    sec = path.strip("/").split("/")[0]
    if sec not in SECTIONS or path.count("/") != 2:
        continue
    if path in SKIP_PATHS:
        report_rows.append(f"| `{path}` | no restaurada: 301 a /soporte-ti (servicio retirado) |")
        continue
    slug = path.split("/")[2]
    hero = next((s["content"] for s in pg["sections"] if s["kind"] == "HERO"), {})
    title = clean_title(pg.get("seoTitle") or pg["title"])
    heading = fix_text(path, hero.get("headline") or pg["title"])
    description = fix_text(path, pg.get("seoDescription") or hero.get("subline", ""))
    body, faq = [], []
    if hero.get("subline"):
        body.append(fix_text(path, hero["subline"]))
    for s in pg["sections"]:
        k, c = s["kind"], s["content"]
        if k in ("PROBLEM",):
            body.append(h(path, c.get("title")) + fix_text(path, c.get("body", "")))
        elif k in ("APPROACH", "PROCESS"):
            steps = "\n\n".join(f"### {fix_text(path, st.get('title', ''))}\n\n{fix_text(path, st.get('text', ''))}" for st in c.get("steps", []))
            body.append(h(path, c.get("title")) + steps)
        elif k == "RICHTEXT":
            body.append(h(path, c.get("title")) + fix_text(path, c.get("markdown", "")))
        elif k == "DELIVERABLES":
            items = [fix_text(path, i) for i in c.get("items", [])]
            body.append(h(path, c.get("title")) + "\n".join(f"- {i}" for i in items if i))
        elif k == "MEDIA" and c.get("text"):
            body.append(h(path, c.get("title")) + fix_text(path, c["text"]))
        elif k == "FAQ":
            for it in c.get("items", []):
                qq, aa = fix_text(path, it["q"]), fix_text(path, it["a"])
                if qq and aa:
                    faq.append((qq, aa))
        # CATALOG, CREDIBILITY, CTA, CONTACT, TEAM: fuera (precios/SKU de la tienda, cifras viejas, cierres viejos)
    md = ["---", f"title: {q(title)}", f"heading: {q(heading)}", f"description: {q(description)}", f"updated: {q(UPDATED)}", f"source: {q(path)}"]
    if faq:
        md.append("faq:")
        for qq, aa in faq:
            md += [f"  - q: {q(qq)}", f"    a: {q(aa)}"]
    md.append("---\n")
    md.append("\n\n".join(b for b in body if b.strip()))
    os.makedirs(os.path.join(OUT, sec), exist_ok=True)
    open(os.path.join(OUT, sec, slug + ".md"), "w", encoding="utf8", newline="\n").write("\n".join(md) + "\n")
    count += 1
    report_rows.append(f"| `{path}` | restaurada · {len(body)} bloques · {len(faq)} preguntas |")

with open(REPORT, "w", encoding="utf8") as r:
    r.write(f"# Importación de guías ({UPDATED})\n\n{count} guías restauradas.\n\n| Ruta | Resultado |\n|---|---|\n")
    r.write("\n".join(report_rows) + "\n\n## Frases retiradas (revisar)\n\n")
    for p, s in removed:
        r.write(f"- `{p}`: {s}\n")
print(count, "guías;", len(removed), "frases retiradas")
