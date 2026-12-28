"""Package Dorian sprite frames into WebP loops, sheets and round avatar.

Run with system python3 (Pillow):
  python3 design/pets/dorian/package_dorian.py
"""
import glob
import math
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
EXPORT = os.path.join(HERE, "export")
RENDERS = os.path.join(HERE, "renders")
FRAMES = "/tmp/opencode/dorian_frames"
FPS = 24


def package_webps():
    for clip, cols, frames in (("Idle", 6, 36), ("Greet", 6, 24)):
        src_dir = os.path.join(FRAMES, clip)
        paths = sorted(glob.glob(os.path.join(src_dir, f"{clip}_*.png")))
        if len(paths) != frames:
            print("WARN missing frames", clip, len(paths), frames)
            continue
        imgs = [Image.open(p).convert("RGBA") for p in paths]
        key = clip.lower()
        out512 = os.path.join(EXPORT, f"dorian_{key}.webp")
        imgs[0].save(out512, save_all=True, append_images=imgs[1:], duration=round(1000 / FPS), loop=0, quality=88, method=4)
        imgs240 = [im.resize((240, 240), Image.LANCZOS) for im in imgs]
        out240 = os.path.join(EXPORT, f"dorian_{key}_240.webp")
        imgs240[0].save(out240, save_all=True, append_images=imgs240[1:], duration=round(1000 / FPS), loop=0, quality=88, method=4)
        rows = math.ceil(frames / cols)
        sheet = Image.new("RGBA", (240 * cols, 240 * rows), (0, 0, 0, 0))
        for i, im in enumerate(imgs240):
            sheet.paste(im, ((i % cols) * 240, (i // cols) * 240), im)
        sheet_path = os.path.join(EXPORT, f"dorian_{key}_sheet_240.webp")
        sheet.save(sheet_path, lossless=False, quality=90, method=6)
        imgs[0].save(os.path.join(EXPORT, f"dorian_{key}_poster.png"))
        print("PACKED", clip, len(imgs), out512, os.path.getsize(out512), out240, os.path.getsize(out240), sheet_path, os.path.getsize(sheet_path))


def make_avatar():
    front = Image.open(os.path.join(RENDERS, "dorian_front.png")).convert("RGBA")
    size = 1024
    crop = front.crop((200, 70, 824, 694)).resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    m = 12
    d.ellipse((m, m, size - m, size - m), fill=255)
    bg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = bg.load()
    for y in range(size):
        for x in range(size):
            ty = y / (size - 1)
            px[x, y] = (int(30 + 14 * ty), int(22 + 12 * ty), int(66 + 24 * ty), 255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    out.paste(crop, (0, 0), mask)
    ring = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ring)
    dr.ellipse((m, m, size - m, size - m), outline=(255, 250, 240, 255), width=28)
    dr.ellipse((m + 28, m + 28, size - m - 28, size - m - 28), outline=(247, 147, 26, 255), width=12)
    out = Image.alpha_composite(out, ring)
    out512 = out.resize((512, 512), Image.LANCZOS)
    out512.save(os.path.join(RENDERS, "dorian_avatar_512.png"))
    out.resize((240, 240), Image.LANCZOS).save(os.path.join(RENDERS, "dorian_avatar_240.png"))
    print("AVATAR", os.path.join(RENDERS, "dorian_avatar_240.png"))


if __name__ == "__main__":
    import sys
    if "avatar" in sys.argv or len(sys.argv) == 1:
        make_avatar()
    if "webp" in sys.argv or len(sys.argv) == 1:
        package_webps()
