import sys, json
from pathlib import Path
from PIL import Image, ImageChops, ImageOps
src, out = map(Path, sys.argv[1:])
if src.stat().st_size > 4_000_000:
    raise ValueError("PNG too large")
with Image.open(src, formats=["PNG"]) as raw:
    if raw.width * raw.height > 4000000:
        raise ValueError("Pixel limit exceeded")
    im = raw.convert("RGB")
out.mkdir(exist_ok=False)
r,g,b = im.split()
hi = ImageChops.lighter(ImageChops.lighter(r,g),b)
lo = ImageChops.darker(ImageChops.darker(r,g),b)
color = ImageChops.subtract(hi,lo).point(lambda v: 255 if v>55 else 0)
ink = ImageChops.multiply(ImageOps.invert(color),hi.point(lambda v: 255 if v<160 else 0))
text, region = ink.getbbox(), color.getbbox()
review = not text or text[0]<=1 or text[1]<=1 or text[2]>=im.width-1 or text[3]>=im.height-1
data = dict(text_box=text, color_box=region)
if region:
    x,y,u,v=region
    w,h=u-x,v-y
    fill=color.histogram()[255]/(w*h)
    data.update(fill=round(fill,4),shape="square" if fill>.96 and abs(w-h)<=.04*max(w,h) else "rectangle" if fill>.96 else "undetermined")
    if fill>.96:
        data["center_rgb"]=im.getpixel(((x+u)//2,(y+v)//2))
    if text and color.crop(text).getbbox():
        review=True
if text:
    box=ImageOps.expand(ImageOps.invert(ink.crop(text)),border=20,fill=255)
    box.resize((box.width*2,box.height*2),Image.Resampling.LANCZOS).save(out/"line.png")
data["review"]=review
(out/"report.json").write_text(json.dumps(data),encoding="utf8")
print(json.dumps(data))
