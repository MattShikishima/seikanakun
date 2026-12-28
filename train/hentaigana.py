"""hentaigana.py — 変体仮名の小さいフォント(signfont.js が、パソコンのフォントでは足りない時に使ふ)を作る

  python3 train/hentaigana.py src/fonts/        fontTools と brotli が要る

Noto Serif Hentaigana(SIL OFL 1.1)から、使ふ字だけを抜く。元の字形は変へず、次の所だけを直す:
  ・縦書きの寸法(vhea・vmtx)を足す。元のフォントには無いので、縦に並べると一字が 1.44 字分の長さになる
  ・上下の寸法を 1em ちやうど(880/-120)にする。元は 1.44em で、line-height: normal の行が高くなる
  ・x の高さを、日本語のふつうのフォント(Noto Serif CJK JP は 514、Noto Sans CJK JP は 543)に合はせる。元は 880 で、font-size-adjust のある頁では字が六割の大きさになる
  ・名前を変へる。パソコンに入つてゐる元のフォントと取り違へないやうに
濁点(U+3099)・半濁点(U+309A)の付いた字は、元のフォントの ccmp が一つの字形(幅 1em)にしてくれるので、それも残す。
太さは三つ: Medium は明朝のふつうの字と、SemiBold はゴシックのふつうの字と、Black は太字と、線の太さが合ふ。
同じ元のフォントと同じ fontTools・brotli からは、いつも同じファイルが出来る。
"""
import os, sys, unicodedata
from fontTools import subset
from fontTools.ttLib import TTFont, newTable

# signfont.js の SIGNS と同じ字(src/engine/hentai.js の STYLES の全部。npm test が比べる)。名は「HENTAIGANA LETTER KA-1」のやうに、仮名の読みで始まる
SIGNS = "𛀕𛀙𛀚𛀦𛀳𛀾𛁁𛁈𛁍𛁏𛁚𛁞𛁠𛁭𛂁𛂂𛂌𛂞𛂦𛂲𛃀𛃂𛃅𛃉𛃙𛃚𛃝𛃥𛃲𛃶𛄀𛄌𛄗"
MARKS = {"\u3099": "KSTH", "\u309A": "H"}            # 点 → それの付く行(か・さ・た・は)
PAIRS = [c + m for m, rows in MARKS.items() for c in SIGNS if unicodedata.name(c).split()[-1][0] in rows]
CUTS = {"Medium": "medium", "SemiBold": "semibold", "Black": "black"}
FROM = "/usr/share/fonts/noto/NotoSerifHentaigana-%s.ttf"
NAME = "Seikanakun Hentaigana"
UP, DOWN = 880, -120


def make(weight, out):
    t = TTFont(FROM % weight, recalcTimestamp=False)
    o = subset.Options(); o.layout_features = ["ccmp"]; o.notdef_outline = False; o.name_IDs = [0, 7, 8, 9, 11, 13, 14]; o.hinting = False; o.glyph_names = False
    s = subset.Subsetter(o); s.populate(text=SIGNS + "".join(MARKS)); s.subset(t)
    glyf, wide = t["glyf"], t["hmtx"].metrics
    v = t["vhea"] = newTable("vhea"); m = t["vmtx"] = newTable("vmtx"); v.tableVersion = 0x00011000
    v.ascent, v.descent, v.lineGap, v.caretSlopeRise, v.caretSlopeRun, v.caretOffset, v.metricDataFormat = 500, -500, 0, 0, 1, 0, 0
    v.reserved1 = v.reserved2 = v.reserved3 = v.reserved4 = 0; v.numberOfVMetrics = len(wide)
    m.metrics = {n: (1000 if wide[n][0] else 0, UP - getattr(glyf[n], "yMax", UP)) for n in t.getGlyphOrder()}
    v.advanceHeightMax = 1000; v.minTopSideBearing = min(b for _, b in m.metrics.values()); v.minBottomSideBearing = 0; v.yMaxExtent = 1000
    h, w = t["hhea"], t["OS/2"]
    h.ascent = w.sTypoAscender = w.usWinAscent = UP; h.descent = w.sTypoDescender = DOWN; w.usWinDescent = -DOWN; h.lineGap = w.sTypoLineGap = 0; w.sxHeight = 530
    for i, x in ((1, NAME), (2, "Regular"), (3, f"1.000;{NAME} {weight}"), (4, f"{NAME} {weight}"), (5, "Version 1.000"), (6, f"SeikanakunHentaigana-{weight}")): t["name"].setName(x, i, 3, 1, 0x409)
    t.flavor = "woff2"; t.save(out)
    c = TTFont(out); m = c.getBestCmap(); assert set(m) == set(map(ord, SIGNS + "".join(MARKS))), sorted(map(hex, m))
    one = {(a, *x.Component) for l in c["GSUB"].table.LookupList.Lookup for u in l.SubTable for a, ls in getattr(getattr(u, "ExtSubTable", u), "ligatures", {}).items() for x in ls}
    lost = [p for p in PAIRS if tuple(m[ord(x)] for x in p) not in one]; assert not lost, lost       # 点の付いた字は、どれも一つの字形になる
    low, high = min(getattr(c["glyf"][n], "yMin", 0) for n in c.getGlyphOrder()), max(getattr(c["glyf"][n], "yMax", 0) for n in c.getGlyphOrder()); assert DOWN <= low and high <= UP, (low, high)
    print(len(c.getGlyphOrder()), low, high, len(one), end=" ")
    print(out, os.path.getsize(out), c["name"].getDebugName(0))


if __name__ == "__main__":
    to = sys.argv[1] if len(sys.argv) > 1 else "."
    for weight, name in CUTS.items(): make(weight, os.path.join(to, f"hentaigana-{name}.woff2"))
