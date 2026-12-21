#!/usr/bin/env python3
"""synth.py — 旧仮名の本文から「新仮名の行 m と、文字ごとに対応する旧仮名 g」を作る(モデルの学習用)。

  python3 train/synth.py [--kyuji] OUT.jsonl FILE.txt...   # 1 行 = {"w": 作品, "m": 新仮名, "g": 旧仮名}。--kyuji: 旧字体の本文
  python3 train/synth.py --check aozora/pairs/dev/*    # 並行版の hist.txt から作った m を本物の modern.txt と比べる

  旧仮名→新仮名は機械的には決まらない(助詞の は・語中の は、つづく の づ 等)ので、国立国語研究所の
  旧仮名口語UniDic(MeCab 辞書)で形態素解析し、各語の「現代仮名の出現形」を使う。
    辞書: ~/.cache/seikanakun/unidic (unidic-qkana, CC BY-NC-SA 4.0)。環境変数 QKANA_DIC で変更可。
  解析が表記と合わない語は g を \\u0001(対応なし)、長さの変わる語(でせう→でしょう)は \\u0002 にする。
"""
import json, os, re, sys, difflib
import fugashi

NA = "\u0001"   # 対応が分からない字
LC = "\u0002"   # 新旧で長さの変わる語の字(1 字ずつの置き換えでは書けない)
DIC = os.environ.get("QKANA_DIC", os.path.expanduser("~/.cache/seikanakun/unidic"))
HIRA = re.compile(r"[ぁ-ゖ]")
ALL_HIRA = re.compile(r"^[ぁ-ゖー]+$")
SMALL = str.maketrans("ぁぃぅぇぉゃゅょゎっ", "あいうえおやゆよわつ")
VOICE = dict(zip("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだぢづでどばびぶべぼ"))
DEVOICE = {v: k for k, v in VOICE.items()}
A2O = dict(zip("あかさたなはまやらがざだばぱ", "おこそとのほもよろごぞどぼぽ"))


def k2h(s): return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)
def big(s): return s.translate(SMALL)


KUNOJI = re.compile(r"([ぁ-ゖ]{2})(／＼|／″＼|〱|〲)")


def expand_odoriji(s):
    # くの字点(だん／＼ → だんだん)。繰り返す長さは決められないので、直前の仮名 2 字とみなす
    s = KUNOJI.sub(lambda m: m.group(1) + ((VOICE.get(m.group(1)[0], m.group(1)[0]) + m.group(1)[1]) if m.group(2) in ("／″＼", "〲") else m.group(1)), s)
    c = list(s)
    for i in range(1, len(c)):
        if c[i] == "々": continue
        if c[i] in "ゝヽ": c[i] = DEVOICE.get(c[i - 1], c[i - 1])
        elif c[i] in "ゞヾ": c[i] = VOICE.get(c[i - 1], c[i - 1])
    return "".join(c)


# 旧仮名の 1 字が、新仮名で取り得る字(大書きにして比べる)
ALT = {"は": "わ", "ひ": "い", "ふ": "うお", "へ": "え", "ほ": "お", "ゐ": "い", "ゑ": "え", "を": "お", "ぢ": "じ", "づ": "ず"}


def alts(ch):
    b = big(ch)
    return b + ALT.get(b, "") + A2O.get(b, "")


def convert_token(surface, feat):
    """旧仮名の語 → (新仮名の表記, 文字ごとの旧仮名。分からない字は NA、長さの変わる語の字は LC)。
    辞書の「語形(出現形)」= 新仮名の読みを使い、表記の仮名がその読みの旧仮名として通るときだけ採る。"""
    if not HIRA.search(surface): return surface, surface
    unknown = surface, "".join(NA if HIRA.match(ch) else ch for ch in surface)
    new = k2h(feat[22]) if len(feat) > 22 else "*"
    if new == "*" or "ー" in new or not ALL_HIRA.match(new): return unknown
    if ALL_HIRA.match(surface):
        if len(new) != len(surface): return new, LC * len(new)      # でせう→でしょう、けふ→きょう
        if all(big(n) in alts(c) for c, n in zip(surface, new)): return new, surface
        return unknown
    # 漢字まじり: 表記の仮名を読みに当て、同じ位置の新仮名へ置き換える(漢字の塊は 1 字以上の読み)
    pat, i = "", 0
    while i < len(surface):
        if HIRA.match(surface[i]): pat += "([" + alts(surface[i]) + "])"; i += 1
        else:
            while i < len(surface) and not HIRA.match(surface[i]): i += 1
            pat += "(?:.+?)"
    mt = re.fullmatch(pat, big(new))
    if not mt: return unknown
    out, gi = [], 0
    for ch in surface:
        if HIRA.match(ch): gi += 1; out.append(new[mt.start(gi)])
        else: out.append(ch)
    return "".join(out), surface


def kyuji_table(path=os.environ.get("UNIHAN_ZIP", "/usr/share/unicode-data/Unihan.zip")):
    """旧字体 → 新字体(Unicode の Unihan データベースの kJapaneseNewVariant)。str.translate 用の表を返す。"""
    import zipfile
    tab = {}
    for line in zipfile.ZipFile(path).read("Unihan_Variants.txt").decode("utf-8").split("\n"):
        f = line.split("\t")
        if len(f) == 3 and f[1] == "kJapaneseNewVariant" and " " not in f[2]:
            a, b = int(f[0][2:], 16), int(f[2][2:].split("<")[0], 16)
            if a != b: tab[a] = b
    return tab


_tagger = None
def tagger():
    global _tagger
    if _tagger is None: _tagger = fugashi.GenericTagger(f'-d "{DIC}" -r "{DIC}/dicrc"')
    return _tagger


def convert_line(line):
    line = expand_odoriji(line)
    m, g = [], []
    pos = 0
    for w in tagger()(line):
        # MeCab は空白を落とすので、元の行から拾って戻す
        at = line.find(w.surface, pos)
        if at > pos: m.append(line[pos:at]); g.append(line[pos:at])
        if at >= 0: pos = at + len(w.surface)
        a, b = convert_token(w.surface, w.feature)
        # あら|う・だら|う: 未然形+助動詞 う は、新仮名では お段+う(あろう・だろう)
        if w.surface == "う" and w.feature[0] == "助動詞" and m and m[-1] and m[-1][-1] in A2O and len(m[-1]) == len(g[-1]):
            m[-1] = m[-1][:-1] + A2O[m[-1][-1]]
        m.append(a); g.append(b)
    if pos < len(line): m.append(line[pos:]); g.append(line[pos:])
    m, g = "".join(m), "".join(g)
    assert len(m) == len(g), (m, g)
    return m, g


def check(dirs):
    """hist.txt から作った m と、本物の modern.txt の一致を数える(行が 1 対 1 に対応する作品だけ、仮名どうしの対応だけ)。"""
    tot = same = diff = used = 0; ex = {}
    for d in dirs:
        H = [l for l in open(os.path.join(d, "hist.txt"), encoding="utf-8").read().split("\n") if l.strip()]
        M = [l for l in open(os.path.join(d, "modern.txt"), encoding="utf-8").read().split("\n") if l.strip()]
        if len(H) != len(M): continue
        used += 1
        for h, mo in zip(H, M):
            if len(h) > 1500: continue
            mine, mo = big(convert_line(h)[0]), big(mo)
            for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, mine, mo, autojunk=False).get_opcodes():
                if tag == "equal": tot += i2 - i1; same += i2 - i1
                elif tag == "replace" and i2 - i1 == j2 - j1 and all(HIRA.match(c) for c in mine[i1:i2] + mo[j1:j2]):
                    tot += i2 - i1; diff += i2 - i1
                    k = mine[max(0, i1 - 3):i1] + "【" + mine[i1:i2] + "→本物 " + mo[j1:j2] + "】" + mine[i2:i2 + 3]
                    ex[k] = ex.get(k, 0) + 1
    print(f"{used}/{len(dirs)} 作品  対応した文字 {tot}  一致 {same}  仮名の食い違い {diff} ({100 * diff / max(tot, 1):.3f}%)")
    for k, n in sorted(ex.items(), key=lambda kv: -kv[1])[:50]: print(f"  {n:4d} {k}")


def main():
    if sys.argv[1] == "--check": return check(sys.argv[2:])
    tab = None
    if sys.argv[1] == "--kyuji": tab = kyuji_table(); del sys.argv[1]    # 旧字旧仮名の本文: 漢字を新字体にしてから
    out = open(sys.argv[1], "w", encoding="utf-8")
    n = 0
    for path in sys.argv[2:]:
        w = os.path.splitext(os.path.basename(path))[0]
        for line in open(path, encoding="utf-8"):
            line = line.rstrip("\n")
            if not HIRA.search(line): continue
            if tab: line = line.translate(tab)
            m, g = convert_line(line)
            out.write(json.dumps({"w": w, "m": m, "g": g}, ensure_ascii=False) + "\n"); n += 1
    print(n, "lines")


if __name__ == "__main__":
    main()
