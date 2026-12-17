"""Join each step's page and panel screenshots from shoot.mjs into one picture, the page on the
left and the panel on the right, and save it as WebP at 1280 and 2560 px wide for the landing's
hero tour (src/Tour.tsx). Needs Pillow."""

import os
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).parent
OUT = HERE / "out"
DEST = HERE / "../../public/screenshots"
# Step file name in out/ → image name in Tour.tsx.
STEPS = {
    "1-capture": "capture",
    "2-recording": "recording",
    "3-transcribing": "drafting",
    "4-review": "review",
    "5-context": "context",
    "6-done": "created",
}

for step, name in STEPS.items():
    page = Image.open(OUT / f"{step}-page.png").convert("RGB")
    panel = Image.open(OUT / f"{step}-panel.png").convert("RGB")
    scale = page.width // 880
    joined = Image.new("RGB", (page.width + panel.width, max(page.height, panel.height)), "white")
    joined.paste(page, (0, 0))
    joined.paste(panel, (page.width, 0))
    # The panel's border against the page.
    ImageDraw.Draw(joined).rectangle([page.width, 0, page.width + scale - 1, joined.height], fill=(214, 211, 209))
    for width in (1280, 2560):
        size = (width, width * joined.height // joined.width)
        joined.resize(size, Image.LANCZOS).save(DEST / f"tour-{name}-{width}.webp", quality=82, method=6)
    print(name, joined.size)
