"""Splits big docs into an index (same path) + one file per section in <name>/ without losing a byte.
Level-2 sections; a section still over LIMIT is split again at level 3. Headings inside code fences are ignored."""
import os, re, sys

LIMIT = 20_000

def sections(text, level):
    """Return [(heading or None, chunk)] split before each heading of `level` outside fences."""
    out, cur, head, fence = [], [], None, False
    mark = "#" * level + " "
    for line in text.splitlines(keepends=True):
        if line.lstrip().startswith("```"):
            fence = not fence
        if not fence and line.startswith(mark):
            if cur:
                out.append((head, "".join(cur)))
            cur, head = [line], line[len(mark):].strip()
        else:
            cur.append(line)
    if cur:
        out.append((head, "".join(cur)))
    return out

def slug(s):
    s = s.lower()
    for a, b in zip("áéíóúñü", "aeiounu"):
        s = s.replace(a, b)
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:50] or "seccion"

def split(path):
    text = open(path, encoding="utf-8", newline="").read()
    if "está partido por secciones" in text:
        sys.exit(f"{path}: already split")
    base = os.path.splitext(os.path.basename(path))[0]
    folder = os.path.join(os.path.dirname(path), base)
    os.makedirs(folder, exist_ok=True)
    top = sections(text, 2)
    intro = top[0][1] if top and top[0][0] is None else ""
    body = top[1:] if top and top[0][0] is None else top
    files, n = [], 0
    for head, chunk in body:
        pieces = [(head, chunk)]
        if len(chunk.encode()) > LIMIT:
            sub = sections(chunk, 3)
            pieces = [(head if i == 0 else h, c) for i, (h, c) in enumerate(sub)]
        for h, c in pieces:
            n += 1
            name = f"{n:02d}-{slug(h or 'inicio')}.md"
            open(os.path.join(folder, name), "w", encoding="utf-8").write(c)
            files.append((name, h or "(inicio)", c))
    joined = intro + "".join(c for _, _, c in files)
    assert joined == text, f"{path}: content changed"
    idx = [intro.rstrip(), "", f"> Este documento está partido por secciones en `{base}/` (19-12-2026, sin cambios de contenido). Lee solo la sección que necesitas.", ""]
    for name, h, c in files:
        idx.append(f"- [{h}]({base}/{name}) ({len(c.encode()) // 1024} KB)")
    open(path, "w", encoding="utf-8").write("\n".join(idx).lstrip() + "\n")
    print(f"{path}: {len(files)} archivos, mayor {max(len(c.encode()) for _, _, c in files)} bytes")

for p in sys.argv[1:]:
    split(p)
