#!/usr/bin/env python3
# tools_extract2.py — Wiktextract(英語版 Wiktionary の日本語項目)から歴史的仮名遣いの素データを抽出。
#
#   python3 tools_extract2.py [data/en-ja.jsonl]   →  data/wikt.json
#
# 見出しテンプレート(ja-noun / ja-verb / ja-adj / ja-pos …)の引数をそのまま使う:
#   読み = 1,2,…  歴史的仮名 = hhira / hist / hist1,hist2,…
# (旧版は「2番目のローマ字=歴史的」と仮定していたが、読みが2つある語(何=なに/なん、
#  塩梅=あんばい/えんばい)で別読みを歴史的仮名と取り違えていた。)
#
# 出力は「語ごとの行」で、辞書の組み立て(同音語の衝突判定・IPADIC との突き合わせ)は
# build-dict.cjs が行う。行: [語, 品詞, 活用, 現代読み, 歴史的読み|null, 根拠]
#   ・歴史的読みは hist_matches() で検証済み(現代読みの正当な歴史的表記であるもののみ)。
#   ・根拠 1 = Wiktionary に明記 / 2 = 字音仮名遣いから推定 / 0 = 不明(歴史的読み null)。
#     推定: 明記された語のルビ区切り(公|園 = こう|ゑん)から「漢字+読み → 歴史的読み」の表を作り、
#     歴史的読みの無い語(講演 = こう|えん)へ当てはめる。全区切りが表で一意に決まる時だけ採用。
#     推定の結果が現代読みと同じ(=変わらない語)なら歴史的読みは現代読みそのものを入れる。
#   ・歴史的読みの無い行も残す(同じ読みの「変わらない語」= 同音語の衝突判定に使う)。
#     ただし読みが歴史的仮名と食い違い得ない行(曖昧な仮名を含まない)は不要なので捨てる。
import json, sys, re, collections

SRC = sys.argv[1] if len(sys.argv) > 1 else "data/en-ja.jsonl"
DST = "data/wikt.json"

HIRA = re.compile(r"^[ぁ-ゖ]+$")
def clean(s): return re.sub(r"[ .\-^%'　]", "", s or "")

# --- 歴史的仮名 hist が現代読み mod の正当な歴史的表記か -------------------------------
ROWS = ["あいうえお", "かきくけこ", "がぎぐげご", "さしすせそ", "ざじずぜぞ", "たちつてと", "だぢづでど",
        "なにぬねの", "はひふへほ", "ばびぶべぼ", "ぱぴぷぺぽ", "まみむめも", "や_ゆ_よ", "らりるれろ", "わゐ_ゑを"]
DAN = {}
for ri, r in enumerate(ROWS):
    for ci, ch in enumerate(r):
        if ch != "_": DAN[ch] = (ri, ci)
SMALL = str.maketrans("ぁぃぅぇぉゃゅょゎっ", "あいうえおやゆよわつ")
def fold(s):
    return s.translate(SMALL).replace("ぢ", "じ").replace("づ", "ず").replace("ゐ", "い").replace("ゑ", "え").replace("を", "お")
HA = {"は": "わ", "ひ": "い", "ふ": "う", "へ": "え", "ほ": "お"}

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
        if not r and i > 0 and HA.get(a) == b: r = go(i + 1, j + 1)          # ハ行転呼
        if not r and i > 0 and a == "ふ" and b == "お" and DAN.get(h[i - 1], (0, 9))[1] == 0:
            r = go(i + 1, j + 1)                                                # あふ→あお(仰ぐ・倒す)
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

# 歴史的仮名と食い違い得る読みか(語中のハ行転呼・ゐゑを・四つ仮名・長音・合拗音)
AMBIG = re.compile(r"[いえおうわじずかが]")
def can_differ(mod): return bool(AMBIG.search(mod))

POS_OK = {"noun", "verb", "adj", "adv", "adnominal", "pron", "num", "counter", "conj", "intj",
          "particle", "name", "phrase", "suffix", "prefix", "affix", "proverb"}
TPL = {"ja-noun", "ja-verb", "ja-adj", "ja-pos", "ja-adv", "ja-phrase"}

def recon(form, ruby):
    r = form
    for k, rd in ruby: r = r.replace(k, rd, 1)
    return r

def split_hist(word, ruby, hist):
    """語のルビ区切りに沿って歴史的読みを切り分ける → [(漢字, 現代読み, 歴史的読み)]。一意でなければ None。"""
    # 語を「漢字片(ルビ付き)」と「仮名」に分解
    parts, rest = [], word
    for k, rd in ruby:
        i = rest.find(k)
        if i < 0: return None
        if i > 0: parts.append((None, rest[:i]))
        parts.append((k, rd)); rest = rest[i + len(k):]
    if rest: parts.append((None, rest))
    if not all(HIRA.match(rd) for _, rd in parts): return None
    sols = []
    def go(pi, hi, acc):
        if len(sols) > 1: return
        if pi == len(parts):
            if hi == len(hist): sols.append(list(acc))
            return
        k, rd = parts[pi]
        for L in range(1, len(hist) - hi + 1):
            piece = hist[hi:hi + L]
            if L > len(rd) + 1: break
            if piece == rd or hist_matches(piece, rd):
                acc.append((k, rd, piece)); go(pi + 1, hi + L, acc); acc.pop()
    go(0, 0, [])
    return sols[0] if len(sols) == 1 else None

rows, seen, stats = [], set(), collections.Counter()
jion = collections.defaultdict(collections.Counter)   # (漢字片, 現代読み) → {歴史的読み: 件数}
pending = []                                           # 歴史的読みの無い行(後で推定)
with open(SRC, encoding="utf-8") as fh:
    for line in fh:
        e = json.loads(line)
        pos = e.get("pos")
        if pos not in POS_OK: continue
        word = e.get("word", "")
        canon = [f for f in e.get("forms", []) if "canonical" in f.get("tags", []) and f.get("ruby")]
        alts = [f["form"] for f in e.get("forms", [])
                if "alternative" in f.get("tags", []) and "kanji" in f.get("tags", []) and "kyūjitai" not in f.get("tags", [])]
        for ht in e.get("head_templates") or []:
            name = ht.get("name")
            if name not in TPL: continue
            a = ht.get("args", {})
            start = 2 if name == "ja-pos" else 1
            readings = []
            for i in range(start, start + 8):
                v = a.get(str(i))
                if v is None: break
                v = clean(v)
                readings.append(v if HIRA.match(v) else None)
            if not any(readings) and HIRA.match(word): readings = [word]
            hists = collections.defaultdict(list)
            for k, v in a.items():
                m = re.match(r"^(hhira|hist)(\d*)$", k)
                if not m: continue
                v = clean(v)
                if HIRA.match(v): hists[int(m.group(2)) - 1 if m.group(2) else 0].append(v)
            byread = collections.OrderedDict()
            for i, r in enumerate(readings):
                if r is None: continue
                byread.setdefault(r, [])
                byread[r] += [h for h in hists.get(i, []) if h not in byread[r]]
            infl = a.get("type") if name == "ja-verb" else (a.get("infl") if name == "ja-adj" else None)
            for r, hs in byread.items():
                # 検証: 現代読みの正当な歴史的表記だけ採る。複数あれば先頭(主たる表記)。
                good = [h for h in hs if h != r and hist_matches(h, r)]
                stats["hist_given"] += bool(hs); stats["hist_rejected"] += len([h for h in hs if h != r]) - len(good)
                hist = good[0] if good else None
                ruby = next((c["ruby"] for c in canon if recon(c["form"], c["ruby"]) == r), None)
                if hist and ruby:
                    sp = split_hist(word, ruby, hist)
                    if sp:
                        for k, rd, h in sp:
                            if k: jion[(k, rd)][h] += 1
                if hist is None and not can_differ(r): continue
                for w in [word] + alts:
                    key = (w, pos, infl, r, hist)
                    if key in seen: continue
                    seen.add(key)
                    row = [w, pos, infl or "", r, hist, 1 if hist else 0]
                    rows.append(row)
                    if hist is None and w == word and ruby: pending.append((row, ruby))
                    stats["rows"] += 1; stats["rows_hist"] += hist is not None

# --- 字音仮名遣いによる推定 ------------------------------------------------------------
def jion_lookup(k, rd):
    c = jion.get((k, rd))
    if c:
        (h, n), tot = c.most_common(1)[0], sum(c.values())
        return h if n == tot else None          # 表記が割れている読みは使わない
    return rd if not can_differ(rd) else None   # 食い違い得ない読みはそのまま
for row, ruby in pending:
    word, rest, out, ok = row[0], row[0], "", True
    for k, rd in ruby:
        i = rest.find(k)
        if i < 0: ok = False; break
        if can_differ(rest[:i]): ok = False; break      # 送り仮名は推定しない(い=ひ/ゐ 等は語による)
        h = jion_lookup(k, rd)
        if h is None: ok = False; break
        out += rest[:i] + h; rest = rest[i + len(k):]
    if not ok or can_differ(rest): continue
    out += rest
    if hist_matches(out, row[3]) or out == row[3]:
        row[4], row[5] = out, 2; stats["inferred"] += 1; stats["inferred_changed"] += out != row[3]

with open(DST, "w", encoding="utf-8") as fh:
    fh.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n")
print("stats:", dict(stats), " 字音表:", len(jion))
