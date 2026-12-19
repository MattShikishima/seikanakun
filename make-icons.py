# ゑ のアイコンを描く: python3 make-icons.py icons
# 白の明朝 ゑ(Noto Serif CJK JP、16/32px は Black、他は Bold)を朱の角丸四角に置く。
from PIL import Image, ImageDraw, ImageFont
import sys
out = sys.argv[1]
TTC_B = "/usr/share/fonts/noto-cjk/NotoSerifCJK-Bold.ttc"; TTC_K = "/usr/share/fonts/noto-cjk/NotoSerifCJK-Black.ttc"
BG, FG = (178, 34, 34, 255), (255, 255, 255, 255)
def render(size):
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pad = 0 if size <= 32 else S // 32
    d.rounded_rectangle((pad, pad, S - 1 - pad, S - 1 - pad), radius=S // 5, fill=BG)
    font = ImageFont.truetype(TTC_K if size <= 32 else TTC_B, int(S * (0.86 if size <= 32 else 0.78)), index=0)
    l, t, r, b = d.textbbox((0, 0), "ゑ", font=font)
    d.text(((S - (r - l)) / 2 - l, (S - (b - t)) / 2 - t), "ゑ", font=font, fill=FG)
    return im.resize((size, size), Image.LANCZOS)
for n in (16, 32, 48, 96, 128):
    render(n).save(f"{out}/icon-{n}.png")
