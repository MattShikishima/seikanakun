#!/usr/bin/env python3
"""lexicon.py — ruby.py の集計から「漢字の語(表記＋現代仮名の読み) → 歴史的仮名の読み」の表を決める。

  python3 train/lexicon.py RUBY.json OUT.json [--wikt data/wikt.json] [--fix data/words-fix.tsv] [--validate]

  1. 語ごとの証拠: Wiktionary に歴史的仮名が明記された語(data/wikt.json の根拠 1)と、ルビの読み(件数)。
  2. 字音の表: 漢字だけの語の読みを、Unicode(Unihan の kJapanese)の音読みで 1 字ずつに切り分け、
     「漢字＋音 → 歴史的な音」を集める(地＋じ → ぢ、会＋かい → くわい、信＋しん → しん)。
     Wiktionary の語から決まる読みを先に使い、そこに無い読みだけルビから補う(戦前のルビには 水《すゐ》・注《ちう》の
     ような、辞書の字音仮名遣いと違う綴りが多い)。
  3. 語の読みを決める: Wiktionary の語 → 字音で組み立てられる語(自信 = じ＋しん → じしん。ルビの無い語も決まる)
     → それ以外(訓読みの語・送り仮名のある語)は、その語のルビが十分にそろっている時だけ。
  決められない語は表に入れない(学習では「分からない」として使わない)。
  --fix: 手直しの表(語の追加・綴りの訂正・外す語)を、最後に重ねる。
  --validate: Wiktionary の語の 1/5 を隠して作り、隠した語で一致率を測る。
  --cap N / --amb M / --scale X: 仮名書きにする例の数の調整(語ごとに N·√(出現数/N) 例。同じ読みで綴りの割れる語は M 例まで。
      X = 学習用の本文の量 ÷ ルビを数えた本文の量)。
"""
import json, os, sys, collections, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aozora, synth
from ruby import split_readings, HAS_KANJI, CAND

VOICE = dict(zip("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだじずでどばびぶべぼ"))   # 現代仮名の連濁(ち→じ・つ→ず)
HANDAKU = dict(zip("はひふへほ", "ぱぴぷぺぽ"))


# エンジンの辞書が別の綴りに決めている語(README「表記の方針」)。学習データでは仮名書きにしない
SKIP_WORDS = {"向こう", "向う", "向"}


def unihan_on(path=os.environ.get("UNIHAN_ZIP", "/usr/share/unicode-data/Unihan.zip")):
    """漢字 → 音読み(現代仮名・平仮名)の集合。"""
    on = collections.defaultdict(set)
    for line in zipfile.ZipFile(path).read("Unihan_Readings.txt").decode("utf-8").split("\n"):
        f = line.split("\t")
        if len(f) == 3 and f[1] == "kJapanese":
            ch = chr(int(f[0][2:], 16))
            for r in f[2].split():
                if all("ァ" <= c <= "ヶ" or c == "ー" for c in r): on[ch].add(synth.k2h(r))
    return on


VOICE_H = dict(zip("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだぢづでどばびぶべぼ"))       # 歴史的仮名の連濁(ち→ぢ・つ→づ)


def variants(r, first, last):
    """音読み r が熟語の中で取り得る形 → {形: 変わり方}。変わり方 = (連濁 "v" / 半濁音 "p" / なし "", 促音か)。"""
    out = {r: ("", False)}
    if not first:
        if r[0] in VOICE: out.setdefault(VOICE[r[0]] + r[1:], ("v", False))
        if r[0] in HANDAKU: out.setdefault(HANDAKU[r[0]] + r[1:], ("p", False))
    if not last and len(r) >= 2 and r[-1] in "くきちつ":
        for x, (v, _) in list(out.items()): out.setdefault(x[:-1] + "っ", (v, True))
    return out


def derive(base_hist, how):
    """もとの音の歴史的仮名から、連濁・促音の形の歴史的仮名を作る(中 ちゆう → ぢゆう、学 がく → がく(かう))。"""
    v, soku = how
    h = base_hist
    if v == "v" and h[0] in VOICE_H: h = VOICE_H[h[0]] + h[1:]
    elif v == "p" and h[0] in HANDAKU: h = HANDAKU[h[0]] + h[1:]
    elif v: return None
    if soku: h = h[:-1] + ("つ" if h[-1] in "ちつふ" else h[-1])       # 一緒 いつしよ・日記 につき・学校 がくかう
    return h


def segment(surface, reading, on):
    """漢字だけの語の読みを 1 字ずつの音読みに切り分ける → (字, 形, もとの音, 変わり方)。一通りに決まらなければ None。"""
    chars = list(surface)
    for i, c in enumerate(chars):
        if c == "々" and i > 0: chars[i] = chars[i - 1]
    sols = {}

    def go(k, at, acc):
        if len(sols) > 1: return
        if k == len(chars):
            if at == len(reading): sols.setdefault(tuple(a[0] for a in acc), []).append(list(acc))
            return
        for r in sorted(on.get(chars[k], ())):
            for v, how in variants(r, k == 0, k == len(chars) - 1).items():
                if reading.startswith(v, at): acc.append((v, r, how)); go(k + 1, at + len(v), acc); acc.pop()
    go(0, 0, [])
    if len(sols) != 1: return None
    (parts, alts), = sols.items()
    # 同じ形になるもとの音が複数ある字(一 = いち・いつ → いっ)は、もとの音を決めない
    info = []
    for k in range(len(chars)):
        bases = {(a[k][1], a[k][2]) for a in alts}
        info.append(next(iter(bases)) if len(bases) == 1 else (None, None))
    return chars, list(parts), info


def fixed(r):
    """変わりようのない読み(歴史的仮名でも同じ綴り)。"""
    return not CAND.search(synth.big(r)) and "か" not in r and "が" not in r


def compose(w, r, jion, on):
    """漢字だけの語 w(読み r)の歴史的仮名を、1 字ずつの字音(jion: 「字\t音」→ 歴史的仮名)から組み立てる。
    一通りに切り分けられない語・字音の分からない字のある語は None。実行時の src/engine/ruby.js と同じ手順。"""
    if not all(HAS_KANJI.match(c) or c == "々" for c in w) or len(w) > 6: return None
    sg = segment(w, r, on)
    if not sg: return None
    hs = []
    for ch, p, (base, how) in zip(*sg):
        soku = bool(how and how[1] and base and base != p)             # 促音の形は、もとの音から作る(学校 がくかう)
        x = None if soku else (jion.get(ch + "\t" + p) or (synth.big(p) if fixed(p) else None))
        if not x and base and base != p:
            bh = jion.get(ch + "\t" + base) or (synth.big(base) if fixed(base) else None)
            if bh: x = derive(bh, how)
        if not x: return None
        hs.append(x)
    return "".join(hs)


def main():
    args = sys.argv[1:]; wikt = None; validate = "--validate" in args
    if validate: args.remove("--validate")
    cap, scale, amb = 40.0, 1.0, 1500.0
    if "--amb" in args: k = args.index("--amb"); amb = float(args[k + 1]); del args[k:k + 2]
    if "--cap" in args: k = args.index("--cap"); cap = float(args[k + 1]); del args[k:k + 2]
    if "--scale" in args: k = args.index("--scale"); scale = float(args[k + 1]); del args[k:k + 2]
    if "--wikt" in args: k = args.index("--wikt"); wikt = args[k + 1]; del args[k:k + 2]
    fix = None
    if "--fix" in args: k = args.index("--fix"); fix = args[k + 1]; del args[k:k + 2]
    ruby = json.load(open(args[0], encoding="utf-8"))
    on = unihan_on()
    big = synth.big
    import zlib
    freq = {}; ev_r = {}; ev_w = {}; held = {}
    for key, v in ruby.items():
        freq[key] = v.get("#", 0)
        c = collections.Counter({h: n for h, n in v.items() if h != "#"})
        if c: ev_r[key] = c
    if wikt:
        byk = collections.defaultdict(collections.Counter)
        for w, pos, infl, mod, hist, src in json.load(open(wikt, encoding="utf-8")):
            if src == 1 and hist and HAS_KANJI.search(w) and aozora.hist_matches(hist, mod): byk[w + "\t" + mod][big(hist)] += 1
        for key, c in byk.items():
            if len(c) != 1: continue                         # 品詞で歴史的仮名の割れる語は使わない
            h = next(iter(c))
            if validate and zlib.crc32(key.encode("utf-8")) % 5 == 0: held[key] = h
            else: ev_w[key] = h
    keys = set(ev_r) | set(freq) | set(ev_w) | set(held)
    # --- 字音の表: Wiktionary の語を先に、無い読みだけルビから
    segs = {}
    for key in keys:
        s, r = key.split("\t")
        if all(HAS_KANJI.match(c) for c in s) and len(s) <= 6:
            sg = segment(s, r, on)
            if sg: segs[key] = sg
    jw = collections.defaultdict(collections.Counter); jr = collections.defaultdict(collections.Counter)

    def add(tab, key, h, n):
        if key not in segs: return
        chars, parts, info = segs[key]
        sp = split_readings(h, [big(p) for p in parts])
        if sp:
            for ch, p, hp in zip(chars, parts, sp): tab[(ch, p)][hp] += n
    for key, h in ev_w.items(): add(jw, key, h, 1)
    for key, c in ev_r.items():
        for h, n in c.items(): add(jr, key, h, n)
    # 読みごとに決める: Wiktionary の語(1 件を 3 票)とルビを合わせて、9 割以上そろっていること。
    #   Wiktionary にも、1 字だけ直して残りを新仮名のままにした項目(委員会 ゐゐんかい)や誤りがあるので、多数決にする。
    #   戦前のルビが辞書の字音仮名遣いと食い違いやすい形 —— 〜ゅう(中《ちう》↔ ちゆう)と う段＋ゐ(水《すゐ》↔ すい)——
    #   は Wiktionary だけで決める。
    jdec = {}; jsrc = collections.Counter()
    for k in set(jw) | set(jr):
        cw, cr = jw.get(k, collections.Counter()), jr.get(k, collections.Counter())
        r = big(k[1])
        risky = r.endswith("ゆう") or any(len(h) >= 2 and h.endswith("ゐ") for h in list(cw) + list(cr))
        c = collections.Counter({h: 3 * n for h, n in cw.items()})
        if not risky: c.update(cr)
        if not c: jsrc["ルビだけ(使わない形)"] += 1; continue
        (h, n), tot = c.most_common(1)[0], sum(c.values())
        if tot >= 3 and n / tot >= 0.9: jdec[k] = h; jsrc["Wiktionary あり" if cw else "ルビだけ"] += 1
        else: jsrc["割れている"] += 1

    def part_hist(ch, p, base, how):
        # 促音の形(学 がっ)は、もとの音から作る(がく → がく: 学校 がくかう)。ルビは発音どおりの「がつかう」が多く、当てにしない
        if how and how[1] and base and base != p:
            bh = jdec.get((ch, base)) or (big(base) if fixed(base) else None)
            return derive(bh, how) if bh else None
        h = jdec.get((ch, p))
        if h: return h
        if fixed(p): return big(p)
        if base and (base != p):
            bh = jdec.get((ch, base)) or (big(base) if fixed(base) else None)
            if bh: return derive(bh, how)
        return None

    def fixed(r): return not CAND.search(big(r)) and "か" not in r and "が" not in r      # 変わりようのない読み
    # --- 語の読み
    out = {}; how = collections.Counter(); cover = collections.Counter()
    for key in keys:
        s, r = key.split("\t")
        if fixed(r): continue
        f = freq.get(key, 0)
        h = None; src = None
        if key in ev_w: h, src = ev_w[key], "Wiktionary の語"
        if h is None and key in segs:
            chars, parts, info = segs[key]
            hs = [part_hist(ch, p, base, how) for ch, p, (base, how) in zip(chars, parts, info)]
            if all(hs): h, src = "".join(hs), "字音から"
        if h is None and key in ev_r and key not in segs:
            c = ev_r[key]
            (hh, n), tot = c.most_common(1)[0], sum(c.values())
            # ルビが新仮名のまま(考え《かんがえ》)のこともあるので、「変わらない」と決めるには多めの証拠を求める
            need = 3 if hh != big(r) else 8
            if tot >= need and n / tot >= 0.9: h, src = hh, "語のルビから"
        if h is None: how["決められない"] += 1; cover["不明"] += f; continue
        out[key] = h; how[src] += 1
        cover["変わる" if h != big(r) else "変わらない"] += f
    if validate:
        ok = bad = miss = 0; errs = []
        for key, h in held.items():
            if key not in out: miss += 1
            elif out[key] == h: ok += 1
            else: bad += 1; errs.append((freq.get(key, 0), key.replace("\t", " "), "正 " + h, "表 " + out[key]))
        print(f"検証(Wiktionary の語の 1/5 を隠して): 一致 {ok} / 不一致 {bad} / 表に無い {miss}  → 一致率 {100 * ok / max(1, ok + bad):.2f}%")
        for e in sorted(errs, reverse=True)[:40]: print("  ", *e)
    for key in list(out):
        if key.split("\t")[0] in SKIP_WORDS: del out[key]
    if fix:
        for line in open(fix, encoding="utf-8"):
            if line.startswith("#") or not line.strip(): continue
            kind, w, r, h = line.rstrip("\n").split("\t")
            if kind == "音": jdec[(w, r)] = h
            elif h == "-": out.pop(w + "\t" + r, None)
            else: out[w + "\t" + r] = h
    # 仮名書きにする確率(train/synth.py --kana): 出現数 f の語から cap·√(f/cap) 例ほど取る(よく出る語に偏らせない)。
    # 同じ読みで綴りの割れる語(じしん = 地震 ぢしん / 自信 じしん)は文脈で見分けるしかないので、多めに(語ごとに amb 例まで)。
    by = collections.defaultdict(collections.Counter)
    for key, h in out.items():
        s, r = key.split("\t")
        by[r][synth.kana_target(r, h)] += freq.get(key, 0)
    ambiguous = {r for r, c in by.items() if sum(1 for n in c.values() if n >= 3) >= 2}
    prob = {}; namb = 0
    for key in out:
        f = freq.get(key, 0) * scale
        if f <= 0: continue
        if key.split("\t")[1] in ambiguous: n = min(f, amb); namb += n
        else: n = cap * (f / cap) ** 0.5 if f > cap else f
        prob[key] = round(min(1.0, n / f), 5)
    print(f"綴りの割れる読み {len(ambiguous)}(その語の例 {namb:.0f})")
    json.dump({"words": out, "prob": prob, "jion": {k[0] + "\t" + k[1]: v for k, v in jdec.items()}}, open(args[1], "w", encoding="utf-8"), ensure_ascii=False)
    print(f"仮名書きの例の見込み: {sum(freq.get(k, 0) * scale * p for k, p in prob.items()):.0f} (品詞で絞る前)")
    print(f"字音の表 {len(jdec)} 項目 {dict(jsrc)}")
    print("語:", dict(how))
    tot = sum(cover.values()) or 1
    print("本文での出現数の内訳:", {k: f"{v} ({100 * v / tot:.1f}%)" for k, v in cover.items()})


if __name__ == "__main__":
    main()
