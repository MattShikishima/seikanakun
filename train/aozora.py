"""aozora.py — 青空文庫のテキスト(注記つき)を読むための共通部品。

  body(t)        前付け(記号の説明)と奥付(底本：以降)を落とす
  gaiji(t)       外字注記 ※［＃「…」、第3水準1-84-89］・※［＃「…」、U+XXXX、…］ を、その文字に置き換える
  parse_ruby(l)  ルビ 《》 を外した行と、[(開始, 終了, ルビ)] を返す
  hist_matches(h, m)  仮名 h が、現代仮名の読み m の歴史的仮名遣いとして通るか
                      (tools_extract2.py の規則に、合拗音 くわ→か と字音の促音 がくかう→がっこう を足したもの)
"""
import re

KANJI = r"一-鿿㐀-䶿豈-﫿々〆ヶ\U00020000-\U0003FFFF"
_NOTE = re.compile(r"※［＃([^］\n]*)］")
_MEN = re.compile(r"(?:第[34]水準)?([12])-(\d{1,2})-(\d{1,2})$")
_UCS = re.compile(r"U\+([0-9A-Fa-f]{4,6})")
UNKNOWN = "〓"           # 文字にできなかった外字


def body(t):
    parts = re.split(r"\n-{20,}\n", t)
    if len(parts) >= 3: t = "\n".join(parts[2:])
    else: t = t.split("\n\n", 1)[-1]
    i = t.rfind("\n底本：")
    return t[:i] if i >= 0 else t


def _gaiji_char(note):
    """注記の中身 → 文字。JIS X 0213 の面区点か U+XXXX が書いてあるものだけ。"""
    for part in reversed(note.split("、")):
        m = _MEN.search(part.strip())
        if m:
            men, ku, ten = (int(x) for x in m.groups())
            if not (1 <= ku <= 94 and 1 <= ten <= 94): return None
            b = bytes([0xA0 + ku, 0xA0 + ten])
            try: return (b if men == 1 else b"\x8f" + b).decode("euc_jis_2004")
            except UnicodeDecodeError: return None
        m = _UCS.search(part)
        if m:
            try: return chr(int(m.group(1), 16))
            except ValueError: return None
    return None


def gaiji(t):
    return _NOTE.sub(lambda m: _gaiji_char(m.group(1)) or UNKNOWN, t)


def strip_notes(t):
    """外字以外の注記 ［＃…］ を落とす(gaiji() の後で呼ぶ)。"""
    return re.sub(r"［＃[^］\n]*］", "", t)


_RUBY = re.compile(r"(?:｜([^《》｜\n]+)|([" + KANJI + r"]+))《([^》\n]*)》")


def parse_ruby(line):
    """ルビを外した行と [(開始, 終了, ルビ)]。親文字は ｜ から、無ければ直前の漢字の並び。"""
    out, spans, pos = [], [], 0
    n = 0
    for m in _RUBY.finditer(line):
        out.append(line[pos:m.start()]); n += m.start() - pos
        base = m.group(1) or m.group(2)
        out.append(base); spans.append((n, n + len(base), m.group(3))); n += len(base)
        pos = m.end()
    out.append(line[pos:])
    plain = "".join(out)
    if "《" in plain or "｜" in plain:                 # 親文字の取れなかったルビ・余った ｜ は捨てる
        cut = re.compile(r"《[^》\n]*》|｜")
        shift = []; q = 0; res = []
        for m in cut.finditer(plain):
            res.append(plain[q:m.start()]); shift.append((m.start(), m.end() - m.start())); q = m.end()
        res.append(plain[q:])

        def fix(p): return p - sum(L for s, L in shift if s < p)
        spans = [(fix(a), fix(b), r) for a, b, r in spans]
        plain = "".join(res)
    return plain, spans


# ---- 歴史的仮名 h が現代仮名の読み m の正当な歴史的表記か ----
ROWS = ["あいうえお", "かきくけこ", "がぎぐげご", "さしすせそ", "ざじずぜぞ", "たちつてと", "だぢづでど",
        "なにぬねの", "はひふへほ", "ばびぶべぼ", "ぱぴぷぺぽ", "まみむめも", "や_ゆ_よ", "らりるれろ", "わゐ_ゑを"]
DAN = {}
for _ri, _r in enumerate(ROWS):
    for _ci, _ch in enumerate(_r):
        if _ch != "_": DAN[_ch] = (_ri, _ci)
SMALL = str.maketrans("ぁぃぅぇぉゃゅょゎっ", "あいうえおやゆよわつ")
_HA = {"は": "わ", "ひ": "い", "ふ": "う", "へ": "え", "ほ": "お"}


def fold(s):
    return s.translate(SMALL).replace("ぢ", "じ").replace("づ", "ず").replace("ゐ", "い").replace("ゑ", "え").replace("を", "お")


def hist_matches(hist, mod):
    h, m = fold(hist), fold(mod)
    memo = {}

    def go(i, j):
        if i == len(h): return j == len(m)
        if j >= len(m): return False
        k = (i, j)
        if k in memo: return memo[k]
        a, b = h[i], m[j]
        r = False
        if a == b: r = go(i + 1, j + 1)
        if not r and i > 0 and _HA.get(a) == b: r = go(i + 1, j + 1)          # ハ行転呼
        if not r and i > 0 and a == "ふ" and b == "お" and DAN.get(h[i - 1], (0, 9))[1] == 0:
            r = go(i + 1, j + 1)                                                # あふ→あお(仰ぐ・倒す)
        if not r and a in "くぐ" and i + 1 < len(h) and h[i + 1] == "わ" and b == ("か" if a == "く" else "が"):
            r = go(i + 2, j + 1)                                                # 合拗音 くわ→か・ぐわ→が
        if not r and i > 0 and a in "くきちふ" and b == "つ" and i + 1 < len(h) and h[i + 1] in "かきくけこさしすせそたちつてとはひふへほぱぴぷぺぽ":
            r = go(i + 1, j + 1)                                                # 字音の促音(がくかう→がっこう・せきけん→せっけん)
        n = h[i + 1] if i + 1 < len(h) else ""
        if not r and n in ("う", "ふ") and a in DAN:                           # 長音・拗長音
            row, col = DAN[a]
            m1 = m[j + 1] if j + 1 < len(m) else ""; m2 = m[j + 2] if j + 2 < len(m) else ""
            if col == 0:                                                        # あ段+う/ふ → お段+う
                o = "お" if row == 14 else ROWS[row][4]
                if fold(o) == b and m1 == "う": r = go(i + 2, j + 2)
            elif col == 1:                                                      # い段+う/ふ → い段+ゆ+う
                if a == "い":
                    if b == "ゆ" and m1 == "う": r = go(i + 2, j + 2)
                elif a == b and m1 == "ゆ" and m2 == "う": r = go(i + 2, j + 3)
            elif col == 3:                                                      # え段+う/ふ → い段+よ+う
                if a == "え":
                    if b == "よ" and m1 == "う": r = go(i + 2, j + 2)
                elif fold(ROWS[row][1]) == b and m1 == "よ" and m2 == "う": r = go(i + 2, j + 3)
        memo[k] = r
        return r
    return go(0, 0)
