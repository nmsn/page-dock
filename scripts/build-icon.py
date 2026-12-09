#!/usr/bin/env python3
"""Build the macOS app icon (assets/pagedock-app-icon.icns) from the square artwork.
macOS app icons sit on a 1024x1024 canvas whose visible body is an
824x824 rounded square, leaving a 100px transparent margin on every side
plus a soft drop shadow. An image that fills the whole canvas shows up in
the Dock about 24% larger than every other app.

The icon is deliberately flat. The rim lighting seen on Dock icons is added
by macOS itself whenever it loads an icon from an app bundle, and it does so
for every size in the icns, so each one has to be a proper rendition of the
whole canvas. A bitmap handed to app.dock.setIcon() is shown without that
lighting, which is why the app relies on its bundle icon.

Usage: python3 scripts/build-icon.py   (requires Pillow and iconutil)
"""

import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets/pagedock-app-icon.png"
OUTPUT = ROOT / "assets/pagedock-app-icon.icns"

# The ten representations iconutil expects in an .iconset folder.
ICONSET = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

CANVAS = 1024
BODY = 824
MARGIN = (CANVAS - BODY) // 2
SUPERSAMPLE = 8

# Corner outline measured from the system app icon shape. From the corner,
# the straight edge continues for EDGE_END pixels, then a quartic Bezier
# runs to the diagonal. The first two control points sit on the edge so the
# curve leaves it without a visible kink.
EDGE_END = 318.3
DIAGONAL = 62.35
CONTROL_1 = 215.3
CONTROL_2 = 154.5
DIAGONAL_HANDLE = 60.5

# Drop shadow matching the system icons.
SHADOW_BLUR = 16
SHADOW_OFFSET = (1, 10)
SHADOW_OPACITY = 0.28


def bezier(points, t):
    while len(points) > 1:
        points = [
            ((1 - t) * points[index][0] + t * points[index + 1][0], (1 - t) * points[index][1] + t * points[index + 1][1])
            for index in range(len(points) - 1)
        ]
    return points[0]


def corner_curve(steps=1500):
    """Outline of one corner from the horizontal edge to the vertical edge,
    in corner coordinates (corner at the origin, body towards +x/+y)."""
    handle = DIAGONAL_HANDLE / 2**0.5
    controls = [
        (EDGE_END, 0),
        (CONTROL_1, 0),
        (CONTROL_2, 0),
        (DIAGONAL + handle, DIAGONAL - handle),
        (DIAGONAL, DIAGONAL),
    ]
    half = [bezier(controls, step / steps) for step in range(steps + 1)]
    mirrored = [(y, x) for x, y in reversed(half)]
    return half + mirrored


def body_mask():
    curve = corner_curve()
    far = MARGIN + BODY
    corners = [
        (far, MARGIN, -1, 1, False),
        (far, far, -1, -1, True),
        (MARGIN, far, 1, -1, False),
        (MARGIN, MARGIN, 1, 1, True),
    ]
    outline = []
    for corner_x, corner_y, dir_x, dir_y, reversed_order in corners:
        points = list(reversed(curve)) if reversed_order else curve
        outline.extend(
            ((corner_x + dir_x * x) * SUPERSAMPLE, (corner_y + dir_y * y) * SUPERSAMPLE)
            for x, y in points
        )
    size = CANVAS * SUPERSAMPLE
    large = Image.new("L", (size, size), 0)
    ImageDraw.Draw(large).polygon(outline, fill=255)
    return large.resize((CANVAS, CANVAS), Image.Resampling.BOX)


def build_icon():
    body = body_mask()

    shadow_source = body.copy()
    ImageDraw.Draw(shadow_source).rectangle(
        (0, MARGIN + BODY - 4, CANVAS, CANVAS), fill=0
    )
    shadow = (
        shadow_source.filter(ImageFilter.GaussianBlur(SHADOW_BLUR))
        .point(lambda value: round(value * SHADOW_OPACITY))
    )
    shadow = ImageChops.offset(shadow, *SHADOW_OFFSET)
    alpha = ImageChops.lighter(body, shadow)

    artwork = Image.open(SOURCE).convert("RGB").resize((BODY, BODY), Image.Resampling.LANCZOS)
    colors = Image.new("RGB", (CANVAS, CANVAS), (0, 0, 0))
    colors.paste(artwork, (MARGIN, MARGIN))
    keep = body.point(lambda value: 255 if value else 0).filter(ImageFilter.MaxFilter(5))
    colors = Image.composite(colors, Image.new("RGB", colors.size, (0, 0, 0)), keep)

    icon = colors.copy()
    icon.putalpha(alpha)
    return icon


def shrink(icon, size):
    """Downscale in premultiplied alpha so edges do not pick up a dark fringe."""
    red, green, blue, alpha = icon.split()
    scaled = [
        ImageChops.multiply(channel, alpha).resize((size, size), Image.Resampling.LANCZOS)
        for channel in (red, green, blue)
    ]
    scaled_alpha = alpha.resize((size, size), Image.Resampling.LANCZOS)
    unpremultiplied = [
        channel.point(lambda _: 0)
        for channel in scaled
    ]
    channels = [channel.load() for channel in scaled]
    alphas = scaled_alpha.load()
    targets = [channel.load() for channel in unpremultiplied]
    for y in range(size):
        for x in range(size):
            value = alphas[x, y]
            for source, target in zip(channels, targets):
                target[x, y] = min(255, source[x, y] * 255 // value) if value else 0
    return Image.merge("RGBA", (*unpremultiplied, scaled_alpha))


def main():
    icon = build_icon()
    with tempfile.TemporaryDirectory() as folder:
        iconset = Path(folder) / "pagedock-app-icon.iconset"
        iconset.mkdir()
        for name, size in ICONSET:
            image = icon if size == CANVAS else shrink(icon, size)
            image.save(iconset / name, optimize=True)
        subprocess.run(["iconutil", "-c", "icns", "-o", str(OUTPUT), str(iconset)], check=True)
    print(f"wrote {OUTPUT.relative_to(ROOT)} ({CANVAS}x{CANVAS})")


if __name__ == "__main__":
    main()
