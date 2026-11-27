"""Generate assets/icon.png (raster, required by the plugin market) from the same design as icon.svg."""
from PIL import Image, ImageDraw

S = 384  # supersample, then downscale to 96
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

pad = int(S * 0.0625)
d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=int(S * 0.229), fill=(31, 41, 55, 255))

pts = [(0.146, 0.729), (0.333, 0.312), (0.5, 0.583), (0.667, 0.312), (0.854, 0.729)]
line = [(x * S, y * S) for x, y in pts]
d.line(line, fill=(245, 158, 11, 255), width=int(S * 0.075), joint="curve")
r = int(S * 0.071)
cx, cy = 0.5 * S, 0.583 * S
d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(147, 197, 253, 255))

img.resize((96, 96), Image.LANCZOS).save("dsh-peak-guard/assets/icon.png")
print("wrote dsh-peak-guard/assets/icon.png")
