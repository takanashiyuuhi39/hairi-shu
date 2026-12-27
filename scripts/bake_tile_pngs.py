"""Reproducible script: bake static/tiles/*.svg into a single opaque 1200x640 sprite sheet static/tiles_png/tiles_sprite.png."""
import base64
from io import BytesIO
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SVG_DIR = ROOT / "static" / "tiles"
OUT_DIR = ROOT / "static" / "tiles_png"
OUT_SPRITE = OUT_DIR / "tiles_sprite.png"
W, H = 120, 160
COLS, ROWS = 10, 4

BAKE_HTML = """<!doctype html>
<html>
<body style="margin:0;background:#fff">
<canvas id="c" width="120" height="160"></canvas>
<script>
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

window.bakeTile = async function(name, svgDataUrl) {
  const c = document.getElementById('c');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 120, 160);

  if (name === 'Back.svg') {
    // Opaque jade-green 3D tile back matching icon.svg aesthetic
    ctx.fillStyle = '#585247';
    ctx.fillRect(0, 0, 120, 160);

    // Outer bevel
    const bodyGrad = ctx.createLinearGradient(0, 2, 0, 148);
    bodyGrad.addColorStop(0, '#226f5b');
    bodyGrad.addColorStop(0.55, '#1a5647');
    bodyGrad.addColorStop(1, '#134237');
    roundRectPath(ctx, 2, 2, 116, 146, 8);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Bottom 10px darker thickness lip
    const lipGrad = ctx.createLinearGradient(0, 146, 0, 158);
    lipGrad.addColorStop(0, '#123b31');
    lipGrad.addColorStop(1, '#0b261f');
    roundRectPath(ctx, 2, 144, 116, 14, 5);
    ctx.fillStyle = lipGrad;
    ctx.fill();

    // Inner bevel line
    roundRectPath(ctx, 11, 11, 98, 126, 6);
    ctx.strokeStyle = 'rgba(216, 169, 74, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    roundRectPath(ctx, 17, 17, 86, 114, 4);
    ctx.strokeStyle = 'rgba(255, 243, 190, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle diamond emblem
    ctx.save();
    ctx.translate(60, 74);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = 'rgba(216, 169, 74, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-14, -14, 28, 28);
    ctx.fillStyle = 'rgba(216, 169, 74, 0.14)';
    ctx.fillRect(-8, -8, 16, 16);
    ctx.restore();

    return c.toDataURL('image/png');
  }

  // Front tile: outer warm dark-gray frame (opaque)
  ctx.fillStyle = '#6f685a';
  ctx.fillRect(0, 0, 120, 160);

  // Bottom 10px jade-green 3D tile-back thickness edge (defeats Force Dark classifier)
  const lipGrad = ctx.createLinearGradient(0, 144, 0, 158);
  lipGrad.addColorStop(0, '#216755');
  lipGrad.addColorStop(0.5, '#1d5a4b');
  lipGrad.addColorStop(1, '#123b31');
  roundRectPath(ctx, 2, 140, 116, 18, 6);
  ctx.fillStyle = lipGrad;
  ctx.fill();

  // Subtle thin bamboo/ivory transition seam above jade lip
  ctx.fillStyle = '#c8be9f';
  ctx.fillRect(2, 144, 116, 4);

  // Main opaque ivory face (#f8f5ec -> #eae4d4)
  const faceGrad = ctx.createLinearGradient(0, 2, 0, 146);
  faceGrad.addColorStop(0, '#f8f5ec');
  faceGrad.addColorStop(0.65, '#f2ede1');
  faceGrad.addColorStop(1, '#eae4d4');
  roundRectPath(ctx, 2, 2, 116, 144, 7);
  ctx.fillStyle = faceGrad;
  ctx.fill();

  // Soft top specular highlight for 3D feel
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, 3.5, 3.5, 113, 141, 6);
  ctx.stroke();

  if (name === 'Haku.svg') {
    // Recessed light-beige inner frame for Haku (white dragon)
    roundRectPath(ctx, 16, 16, 88, 116, 6);
    ctx.strokeStyle = '#d4ccb8';
    ctx.lineWidth = 3;
    ctx.stroke();
    roundRectPath(ctx, 21, 21, 78, 106, 4);
    ctx.strokeStyle = '#e2dccd';
    ctx.lineWidth = 1;
    ctx.stroke();
    return c.toDataURL('image/png');
  }

  if (name === 'Front.svg') {
    return c.toDataURL('image/png');
  }

  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = svgDataUrl;
  });

  // Draw SVG face centered inside ivory region preserving aspect ratio
  const boxX = 8, boxY = 8, boxW = 104, boxH = 132;
  const scale = Math.min(boxW / (img.naturalWidth || 300), boxH / (img.naturalHeight || 400));
  const dw = (img.naturalWidth || 300) * scale;
  const dh = (img.naturalHeight || 400) * scale;
  const dx = boxX + (boxW - dw) / 2;
  const dy = boxY + (boxH - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);

  return c.toDataURL('image/png');
};
</script>
</body>
</html>
"""


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    svgs = sorted(SVG_DIR.glob("*.svg"), key=lambda p: p.name)
    if len(svgs) != 39:
        raise RuntimeError(f"Expected 39 SVGs in {SVG_DIR}, found {len(svgs)}")

    # Clean up any old standalone PNGs before writing the single sprite sheet
    for old_png in OUT_DIR.glob("*.png"):
        old_png.unlink()

    # Fill unused 40th cell with opaque jade tone matching tile backs
    sheet = Image.new("RGB", (W * COLS, H * ROWS), (19, 66, 55))
    ordered_names: list[str] = []

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 200, "height": 200})
        page.set_content(BAKE_HTML)

        for idx, svg_path in enumerate(svgs):
            raw_svg = svg_path.read_bytes()
            b64 = base64.b64encode(raw_svg).decode("ascii")
            data_url = f"data:image/svg+xml;base64,{b64}"
            png_url = page.evaluate("([n, u]) => window.bakeTile(n, u)", [svg_path.name, data_url])
            png_bytes = base64.b64decode(png_url.split(",", 1)[1])

            im = Image.open(BytesIO(png_bytes)).convert("RGB")
            if im.size != (W, H):
                raise RuntimeError(f"Unexpected size for {svg_path.name}: {im.size}")
            col = idx % COLS
            row = idx // COLS
            sheet.paste(im, (col * W, row * H))
            ordered_names.append(svg_path.name)

        browser.close()

    q = sheet.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
    q.save(OUT_SPRITE, format="PNG", optimize=True)
    size = OUT_SPRITE.stat().st_size
    size_kib = size / 1024
    print(f"SPRITE_PATH: {OUT_SPRITE}")
    print(f"SPRITE_SIZE: {sheet.size[0]}x{sheet.size[1]}")
    print(f"TILE_COUNT: {len(ordered_names)}")
    print(f"BYTES: {size} ({size_kib:.1f} KiB)")
    print("ORDERED_NAMES:", ordered_names)
    if size_kib >= 250:
        raise RuntimeError(f"Sprite size {size_kib:.1f} KiB exceeds 250 KiB budget")


if __name__ == "__main__":
    main()
