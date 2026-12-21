#!/usr/bin/env python3
"""synth.py — 旧仮名の本文から「新仮名の行 m と、文字ごとに対応する旧仮名 g」を作る(モデルの学習用)。

  python3 train/synth.py [--kyuji] OUT.jsonl FILE.txt...   # 1 行 = {"w": 作品, "m": 新仮名, "g": 旧仮名}。--kyuji: 旧字体の本文
  python3 train/synth.py --check aozora/pairs/dev/*    # 並行版の hist.txt から作った m を本物の modern.txt と比べる
  python3 train/synth.py --kana WORDS.json [--kyuji] OUT.jsonl FILE.txt...   # 漢字の語を 1 つ仮名書きにした行(仮名書きの同音語の学習用)
      WORDS.json は train/lexicon.py の出力。--kana-all は表にある語を全部(評価用)。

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


def convert_pieces(line, lemma=False):
    """行を語ごとに変換する → (m の断片, g の断片, 語の情報)。語の情報は (表記, 現代仮名の読み, 品詞) で、語でない断片は None。
    lemma が真なら、語の情報に語彙素(具合・今日)を足す。"""
    line = expand_odoriji(line)
    m, g, info = [], [], []
    pos = 0
    for w in tagger()(line):
        # MeCab は空白を落とすので、元の行から拾って戻す
        at = line.find(w.surface, pos)
        if at > pos: m.append(line[pos:at]); g.append(line[pos:at]); info.append(None)
        if at >= 0: pos = at + len(w.surface)
        a, b = convert_token(w.surface, w.feature)
        # あら|う・だら|う: 未然形+助動詞 う は、新仮名では お段+う(あろう・だろう)
        if w.surface == "う" and w.feature[0] == "助動詞" and m and m[-1] and m[-1][-1] in A2O and len(m[-1]) == len(g[-1]):
            m[-1] = m[-1][:-1] + A2O[m[-1][-1]]
        new = k2h(w.feature[22]) if len(w.feature) > 22 else "*"
        m.append(a); g.append(b); info.append((w.surface, new, w.feature[0]) + ((w.feature[7] if len(w.feature) > 7 else "",) if lemma else ()))
    if pos < len(line): m.append(line[pos:]); g.append(line[pos:]); info.append(None)
    return m, g, info


def convert_line(line):
    m, g, _ = convert_pieces(line)
    m, g = "".join(m), "".join(g)
    assert len(m) == len(g), (m, g)
    return m, g


# ---- 漢字の語を仮名書きにした行(仮名書きの同音語の学習用) ---------------------------------------------
KANA_POS = {"名詞", "代名詞", "副詞", "形状詞", "連体詞", "接続詞", "感動詞", "接尾辞", "接頭辞"}
KANA_CAND = re.compile(r"[わいうえおじず]|[おこそとのほもよろごぞどぼぽ]う")
HA_ = {"わ": "は", "い": "ひ", "う": "ふ", "え": "へ", "お": "ほ"}
WA_ = {"い": "ゐ", "え": "ゑ", "お": "を"}
DZ_ = {"じ": "ぢ", "ず": "づ"}
O2A = {v: k for k, v in A2O.items()}


def kana_target(new, hist):
    """現代仮名の読み new を仮名書きにした時の、文字ごとの旧仮名。1 字ずつの置き換え(モデルのクラス)で
    書けない語(くわいぢやう・けふ・わう)は、語全体を LC(=そのまま)にする。"""
    n = big(new)
    if len(hist) != len(n): return LC * len(n)
    for i, (a, b) in enumerate(zip(n, hist)):
        if a == b or HA_.get(a) == b or WA_.get(a) == b or DZ_.get(a) == b: continue
        if O2A.get(a) == b and i + 1 < len(n) and n[i + 1] == "う": continue
        return LC * len(n)
    return hist


def kana_lines(line, lex, rng, every=False, span=40, cap=4):
    """行の中の漢字の語を 1 つだけ仮名書きにした行を作る → [(m, g, h)]。g は、その語の所だけ旧仮名(ほかは NA)。
    h は、長さの変わる語(g が LC)の歴史的仮名(がくかう・けふ。採点用)、ほかは None。
    lex = {"words": {表記\t読み: 歴史的仮名}, "prob": {表記\t読み: 仮名書きにする確率}}。every: 表にある語を全部(評価用)。"""
    m, g, info = convert_pieces(line)
    out = []
    starts = [0]
    for x in m: starts.append(starts[-1] + len(x))
    for k, inf in enumerate(info):
        if not inf or not any(not HIRA.match(c) and c not in "ー" for c in inf[0]) or HIRA.fullmatch(inf[0]): continue
        if inf[2] not in KANA_POS: continue                               # 活用する語は規則が扱う。読みの表も体言が中心
        key = inf[0] + "\t" + inf[1]
        hist = lex["words"].get(key)
        if hist is None or m[k] != inf[0] and not HIRA.search(inf[0]): continue
        if not every and rng.random() >= lex["prob"].get(key, 0): continue
        new = inf[1]
        if not KANA_CAND.search(big(new)): continue                      # モデルの見る仮名(わいうえおじず・お段+う)が無い語
        tgt = kana_target(new, hist)
        left = "".join(m[:k]); right = "".join(m[k + 1:])
        left = left[-span:]; right = right[:span]
        out.append((left + new + right, NA * len(left) + tgt + NA * len(right), hist if tgt[:1] == LC else None))
        if len(out) >= cap and not every: break
    return out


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
    tab = lex = None; every = False
    while sys.argv[1].startswith("--"):
        if sys.argv[1] == "--kyuji": tab = kyuji_table(); del sys.argv[1]    # 旧字旧仮名の本文: 漢字を新字体にしてから
        elif sys.argv[1] in ("--kana", "--kana-all"):                         # 漢字の語を仮名書きにした行だけを作る
            every = sys.argv[1] == "--kana-all"
            lex = json.load(open(sys.argv[2], encoding="utf-8")); del sys.argv[1:3]
        else: raise SystemExit("unknown option " + sys.argv[1])
    import random, zlib
    out = open(sys.argv[1], "w", encoding="utf-8")
    n = 0
    for path in sys.argv[2:]:
        w = os.path.splitext(os.path.basename(path))[0]
        if w in ("hist", "modern"): w = os.path.basename(os.path.dirname(os.path.abspath(path)))     # 並行版 aozora/pairs/…/hist.txt
        rng = random.Random(zlib.crc32(w.encode("utf-8")))
        for line in open(path, encoding="utf-8"):
            line = line.rstrip("\n")
            if not HIRA.search(line): continue
            if tab: line = line.translate(tab)
            if lex is not None:
                if len(line) > 3000: continue
                for m, g, h in kana_lines(line, lex, rng, every):
                    d = {"w": w, "m": m, "g": g}
                    if h: d["h"] = h
                    out.write(json.dumps(d, ensure_ascii=False) + "\n"); n += 1
                continue
            m, g = convert_line(line)
            out.write(json.dumps({"w": w, "m": m, "g": g}, ensure_ascii=False) + "\n"); n += 1
    print(n, "lines")


if __name__ == "__main__":
    main()
