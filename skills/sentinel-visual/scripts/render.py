import sys, json, math, subprocess, zipfile, re
from pathlib import Path
from html import escape
from xml.etree import ElementTree as ET

op, filename, *args = sys.argv[1:]
src = Path(filename).resolve(strict=True)
if not src.is_file() or src.stat().st_size > 8_000_000:
    raise ValueError("Expected a file under 8 MB")

def save(name, data):
    with open(name, "x", encoding="utf-8") as f:
        f.write(data)

if op == "flow":
    steps = json.loads(src.read_text("utf-8"))["steps"]
    if not 1 <= len(steps) <= 3:
        raise ValueError("Expected 1-3 checks")
    svg = []
    svg.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="540" height="240"><rect width="540" height="240" fill="#132439"/><path stroke="#afcbe1" d="M36 40V{40+80*(len(steps)-1)}"/>')
    for i,s in enumerate(steps):
        y = 40 + 80*i
        label = escape(str(s["stage"])[:12]+" / "+str(s["diagnosis"])[:28])
        ok = s["passed"] is True
        color = "#64e3bc" if ok else "#ffbb70"
        svg.append(f'<circle cx="36" cy="{y}" r="10" fill="{color}"/><text x="62" y="{y+6}" fill="white" font-family="monospace" font-size="16">{label} [{"PASS" if ok else "CHECK"}]</text>')
    save("checks.svg", "".join(svg)+"</svg>")
elif op == "deps":
    data = json.loads(src.read_text("utf-8"))
    names = sorted(set(data.get("dependencies", {})) | set(data.get("devDependencies", {})))
    if len(names)>500:
        raise ValueError("Graph too large")
    obj = ["v 0 0 0"]
    for i,name in enumerate(names):
        a = 2*math.pi*i/len(names)
        obj.append(f"v {math.cos(a)} {math.sin(a)} {(i%5-2)*.22}")
        obj.append(f"l 1 {i+2}")
    save("graph.obj", "\n".join(obj))
    save("labels.json", json.dumps(dict(enumerate(["root"]+names,1))))
elif op == "docx":
    with zipfile.ZipFile(src) as z:
        info = z.getinfo("word/document.xml")
        if info.file_size > 4_000_000:
            raise ValueError("Document too large")
        raw = z.read(info).decode("utf-8")
        if "<!DOCTYPE" in raw or "<!ENTITY" in raw or "\0" in raw:
            raise ValueError("Unsupported XML")
        ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        save("document.txt", "\n".join("".join(t.text or "" for t in p.iter(ns+"t")) for p in ET.fromstring(raw).iter(ns+"p")))
elif op in ("mark","ocr"):
    from PIL import Image, ImageOps, ImageDraw
    with Image.open(src, formats=["PNG","JPEG"]) as img:
        if img.width*img.height > 12000000:
            raise ValueError("Image too large")
        if op == "mark":
            out = ImageOps.autocontrast(img.convert("RGB"))
            ImageDraw.Draw(out).rectangle(tuple(map(int,args)),outline="red",width=4)
            with open("marked.png","xb") as f:
                out.save(f,"PNG")
        else:
            lang = args[0] if args else "eng"
            if not re.fullmatch("[a-z_+]{3,32}",lang):
                raise ValueError("Invalid language")
            result = subprocess.run(["tesseract",str(src),"stdout","-l",lang],check=True,capture_output=True,timeout=25)
            save("ocr.txt",result.stdout.decode("utf-8"))
else:
    raise ValueError("Unsupported command")
