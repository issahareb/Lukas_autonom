# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Runs only on the account's offline computer. Input: one JSON line, then original PDF bytes."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase.pdfmetrics import standardFonts, stringWidth
from reportlab.pdfgen.canvas import Canvas
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ByteStringObject


class Refused(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Refused(reason)


def printable(text):
    require(all(c == "\n" or c.isprintable() for c in text), "UNSUPPORTED_TEXT")
    try:
        return text.encode("cp1252")
    except UnicodeEncodeError:
        raise Refused("UNSUPPORTED_TEXT")


def number(value, lower, upper):
    require(type(value) in (float, int) and lower <= value <= upper, "INVALID_DIMENSION")
    return value


def color(value):
    require(isinstance(value, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", value), "INVALID_COLOR")
    return HexColor(value)


def box(element, width, height):
    x, y = number(element["x"], 0, width), number(element["y"], 0, height)
    w, h = number(element["w"], 0.1, width), number(element["h"], 0.1, height)
    require(x + w <= width and y + h <= height, "OUTSIDE_PAGE")
    return x, y, x + w, y + h


def draw(canvas, e, height, expected):
    kind = e["kind"]
    x, y, w, h = (e[k] for k in ("x", "y", "w", "h"))
    bottom = height - y - h
    allowed = {"kind", "page", "id", "x", "y", "w", "h", "fill"}
    if kind != "ellipse":
        allowed.add("radius")
    if kind in ("text", "table"):
        allowed.update(("font", "size", "color", "align", "padding", "rows" if kind == "table" else "text"))
    require(kind in ("text", "table", "rect", "ellipse") and set(e) <= allowed, "INVALID_ELEMENT")
    radius = number(e.get("radius", 0), 0, min(w, h) / 2)
    if "fill" in e:
        canvas.setFillColor(color(e["fill"]))
        if kind == "ellipse":
            canvas.ellipse(x, bottom, x + w, bottom + h, fill=1, stroke=0)
        else:
            canvas.roundRect(x, bottom, w, h, radius, fill=1, stroke=0)
    if kind in ("ellipse", "rect"):
        require("fill" in e, "MISSING_FILL")
        return
    font = e.get("font", "Helvetica")
    require(font in standardFonts and font not in ("Symbol", "ZapfDingbats"), "UNSUPPORTED_FONT")
    size = number(e.get("size", 12), 6, 240)
    align = e.get("align", "left")
    require(align in ("left", "right", "center"), "INVALID_ALIGN")
    pad = number(e.get("padding", 0), 0, min(w, h) / 2)
    canvas.setFont(font, size)
    canvas.setFillColor(color(e["color"]))
    require(e["color"].lower() != str(e.get("fill", "")).lower(), "INVISIBLE_TEXT")
    rows = [[e["text"]]] if kind == "text" else e["rows"]
    require(isinstance(rows, list) and 1 <= len(rows) <= 150, "INVALID_ROWS")
    columns = len(rows[0])
    require(1 <= columns <= 16, "INVALID_COLUMNS")
    cw, rh = w / columns, h / len(rows)
    for i, row in enumerate(rows):
        require(isinstance(row, list) and len(row) == columns, "INVALID_COLUMNS")
        for j, text in enumerate(row):
            require(isinstance(text, str) and len(text) <= 6000 and
                    (kind == "table" or text.strip()), "INVALID_TEXT")
            printable(text)
            lines = simpleSplit(text, font, size, cw - 2*pad)
            require(len(lines)*size*1.2 <= rh - 2*pad + 0.01, "DOES_NOT_FIT")
            for k, line in enumerate(lines):
                length = stringWidth(line, font, size)
                require(length <= cw - 2*pad + 0.01, "DOES_NOT_FIT")
                left = {"left": pad, "right": cw - pad - length, "center": (cw-length)/2}[align]
                canvas.drawString(x + j*cw + left, height - y - i*rh - pad - size*(0.93 + 1.2*k), line)
                expected.append(line)


def create(job, target):
    plan = job["layout"]
    require(set(plan) == {"width", "height", "elements"}, "INVALID_LAYOUT")
    w, h = (number(plan[k], 120, 2000) for k in ("width", "height"))
    elements = plan["elements"]
    require(isinstance(elements, list) and 1 <= len(elements) <= 1000, "ELEMENT_LIMIT")
    pages, ids = {}, set()
    for e in elements:
        name = e["id"]
        require(re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", name) and name not in ids, "INVALID_ID")
        ids.add(name)
        n = e.get("page", 1)
        require(type(n) is int and 1 <= n <= 150, "PAGE_RANGE")
        pages.setdefault(n, []).append(e)
    require(max(pages) == len(pages), "EMPTY_PAGE")
    canvas = Canvas(str(target), pagesize=(w, h), invariant=1)
    expected = []
    for n in range(1, len(pages) + 1):
        content = []
        expected.append([])
        for e in pages[n]:
            x, y, r, b = bound = box(e, w, h)
            for x1, y1, r1, b1 in content:
                require(x >= r1 or x1 >= r or y >= b1 or y1 >= b, "CONTENT_OVERLAP")
            if e["kind"] in ("text", "table"):
                content.append(bound)
            draw(canvas, e, h, expected[-1])
        canvas.showPage()
    canvas.save()
    result = PdfReader(target)
    require(len(result.pages) == len(pages), "PAGE_COUNT_CHANGED")
    for page, lines in zip(result.pages, expected):
        extracted = " ".join(page.extract_text().split())
        require(all(" ".join(line.split()) in extracted for line in lines), "TEXT_CHECK_FAILED")


def verify_revision(source, target, job):
    from PIL import ImageChops, ImageDraw
    from math import ceil, floor
    plan, old = job["layout"], job["old"]
    w, h = plan["width"], plan["height"]
    count = max(e.get("page", 1) for e in plan["elements"])
    require(len(PdfReader(source).pages) == count, "PAGE_COUNT_CHANGED")
    changed = set(job["changed"])
    pending = set(changed)
    for page, (a, b) in enumerate(zip(rendered(source, count), rendered(target, count), strict=True), 1):
        require(a.size == b.size, "PAGE_SIZE_CHANGED")
        diff = ImageChops.difference(a, b)
        mask = ImageDraw.Draw(diff)
        regions = []
        for e in old["elements"] + plan["elements"]:
            if e["id"] in changed and e.get("page", 1) == page:
                x, y, right, bottom = box(e, w, h)
                area = (floor(x*a.width/w)-2, floor(y*a.height/h)-2,
                        ceil(right*a.width/w)+2, ceil(bottom*a.height/h)+2)
                if diff.crop(area).getbbox():
                    pending.discard(e["id"])
                regions.append(area)
        for area in regions:
            mask.rectangle(area, fill=0)
        require(diff.getbbox() is None, "OUTSIDE_TARGET")
    require(not pending, "NO_VISIBLE_CHANGE")


def locate(file, number, phrase):
    # Poppler observes the rendered text, independently of pypdf's content stream.
    from xml.etree import ElementTree
    xml = subprocess.check_output(["pdftotext", "-f", str(number), "-l", str(number),
                                   "-bbox", str(file), "-"], timeout=10)
    page = ElementTree.fromstring(xml).find(".//{*}page")
    words = [(w.text, tuple(float(w.get(k)) for k in ("xMin", "yMin", "xMax", "yMax")))
             for w in page.findall("{*}word")]
    tokens = phrase.split()
    hits = [i for i, (word, _) in enumerate(words) if word == tokens[0] and
            [s for s, _ in words[i:i + len(tokens)]] == tokens]
    require(len(hits) == 1, "NEED_UNIQUE_VISIBLE_PHRASE")
    i = hits[0]
    boxes = [b for _, b in words[i:i + len(tokens)]]
    x, y, right, bottom = boxes[0]
    require(all(abs(b[1] - y) < 1 and abs(b[3] - bottom) < 1 for b in boxes), "NOT_ONE_LINE")
    box = (min(b[0] for b in boxes), y, max(b[2] for b in boxes), bottom)
    return words[:i] + words[i + len(tokens):], box, float(page.get("width")), float(page.get("height"))


def rendered(file, count):
    # Poppler can stream consecutive PPM frames. Bound memory and avoid launching
    # a new renderer for every page of a long statement.
    from PIL import Image
    for start in range(1, count + 1, 8):
        end = min(start + 7, count)
        data = subprocess.check_output(["pdftoppm", "-scale-to", "1200", "-f", str(start),
                                        "-l", str(end), str(file)], timeout=25)
        offset = 0
        for _ in range(start, end + 1):
            header = re.match(rb"P6\s+(\d+)\s+(\d+)\s+255\s", data[offset:offset+60])
            require(header, "RENDER_FAILED")
            size = w, h = tuple(map(int, header.groups()))
            offset += header.end()
            length = w * h * 3
            require(0 < w <= 1201 and 0 < h <= 1201, "RENDER_FAILED")
            yield Image.frombytes("RGB", size, data[offset:offset+length])
            offset += length
        require(offset == len(data), "RENDER_FAILED")
        del data


def verify_edit(source, target, job, pages):
    from PIL import ImageChops
    n = job["page"]
    rest, box, w, h = locate(source, n, job["before"])
    after, new, nw, nh = locate(target, n, job["after"])
    require((w, h) == (nw, nh) and rest == after, "OTHER_TEXT_MOVED")
    require(new[0] >= box[0] - 0.2 and new[2] <= box[2] + 0.2 and
            abs(new[1] - box[1]) < 0.2 and abs(new[3] - box[3]) < 0.2, "DOES_NOT_FIT")
    pairs = zip(rendered(source, pages), rendered(target, pages), strict=True)
    for number, (a, b) in enumerate(pairs, 1):
        require(a.size == b.size, "PAGE_SIZE_CHANGED")
        change = ImageChops.difference(a, b).getbbox()
        if number != n:
            require(change is None, "OTHER_PAGE_CHANGED")
            continue
        require(change is not None, "NO_VISIBLE_CHANGE")
        sx, sy = a.width / w, a.height / h
        require(change[0] >= box[0]*sx - 3 and change[1] >= box[1]*sy - 3 and
                change[2] <= box[2]*sx + 3 and change[3] <= box[3]*sy + 3, "OUTSIDE_TARGET")


def edit(job, source, target):
    reader = PdfReader(source)
    require(not reader.is_encrypted, "PROTECTED")
    root = reader.root_object
    # A full rewrite is not safe for signatures, interactive forms or active documents.
    require(not any(k in root for k in ("/AcroForm", "/Perms", "/OpenAction", "/AA", "/Collection")), "PROTECTED")
    require("/JavaScript" not in root.get("/Names", {}) and "/EmbeddedFiles" not in root.get("/Names", {}), "PROTECTED")
    pages = len(reader.pages)
    n = job["page"]
    require(1 <= n <= pages <= 150, "PAGE_RANGE")
    old, new = printable(job["before"]), printable(job["after"])
    require(old.strip() and new.strip() and old != new, "NO_CHANGE")
    for page in reader.pages:
        require("/AA" not in page and all(a.get_object().get("/Subtype") != "/Widget"
                for a in page.get("/Annots", [])), "PROTECTED")
    writer = PdfWriter(clone_from=reader)
    page = writer.pages[n-1]
    require(not page.rotation and page.cropbox == page.mediabox, "UNSUPPORTED_GEOMETRY")
    stream = page.get_contents()
    require(stream is not None, "NO_TEXT")
    hits = []
    font = None
    for args, op in stream.operations:
        if op == b"Tf":
            font = args[0]
        if op != b"Tj":
            continue
        value = args[0]
        raw = value.original_bytes if isinstance(value, str) else bytes(value)
        if old in raw:
            hits.append((args, raw, font))
    require(len(hits) == 1 and hits[0][1].count(old) == 1, "NEED_UNIQUE_SIMPLE_TEXT")
    args, raw, name = hits[0]
    font = page["/Resources"]["/Font"][name]
    require(font.get("/Encoding") == "/WinAnsiEncoding" and font.get("/Subtype") == "/Type1"
            and "/ToUnicode" not in font and str(font.get("/BaseFont", "")).startswith(
                ("/Helvetica", "/Times-", "/Courier")), "UNSUPPORTED_FONT")
    args[0] = ByteStringObject(raw.replace(old, new, 1))
    page.replace_contents(stream)
    writer.write(target)
    require(len(PdfReader(target).pages) == pages, "PAGE_COUNT_CHANGED")
    verify_edit(source, target, job, pages)


def main():
    job = json.loads(sys.stdin.buffer.readline())
    with tempfile.TemporaryDirectory() as directory:
        source, target = (Path(directory) / f for f in ("original.pdf", "result.pdf"))
        if job["mode"] == "edit":
            source.write_bytes(sys.stdin.buffer.read())
            edit(job, source, target)
        else:
            create(job, target)
            if job["mode"] == "revise":
                source.write_bytes(sys.stdin.buffer.read())
                verify_revision(source, target, job)
        require(target.stat().st_size <= job["max"], "SIZE_LIMIT")
        sys.stdout.buffer.write(target.read_bytes())


if __name__ == "__main__":
    try:
        main()
    except Refused as error:
        print(str(error))
        sys.exit(2)
    except Exception:
        print("PDF_CHECK_FAILED")
        sys.exit(2)
