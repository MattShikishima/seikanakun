#!/usr/bin/env python3
"""ruby.py — 旧仮名の本文のルビから「漢字の語 → 歴史的仮名の読み」の表を作る(仮名書きの同音語の学習用)。

  python3 train/ruby.py OUT.json [--wikt data/wikt.json] raw/*.txt [--kyuji raw-kyuji/*.txt]

  旧仮名口語UniDic は漢字の語の読みを現代仮名でしか持たない(地震=ジシン)。青空文庫の旧仮名の本文には
  地震《ぢしん》 のようなルビがあるので、語(UniDic の短単位)ごとに集める:
    表[表記 \\t 現代仮名の読み] = {歴史的仮名の読み: 件数, …}、"#" = その語の出現数(ルビの有無を問わない)
  ルビが、その語の現代仮名の読みの歴史的仮名として通るものだけを数える(当て字・別の読みは捨てる)。

  ルビが新仮名で付いている作品もある(思う《おもう》・興奮《こうふん》)。--wikt を付けると、Wiktionary に歴史的仮名の
  明記された語(現代仮名と違うもの)のルビを作品ごとに調べ、ほぼ全部が歴史的仮名になっている作品のルビだけを使う。
"""
import json, os, re, sys, collections, multiprocessing
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aozora, synth

HIRA_ONLY = re.compile(r"^[ぁ-ゖ]+$")
HAS_KANJI = re.compile("[" + aozora.KANJI + "]")
CAND = re.compile(r"[わいうえおじず]|[おこそとのほもよろごぞどぼぽ]う")     # 歴史的仮名と食い違い得る読み


def split_readings(hist, mods):
    """ルビ hist を、語ごとの現代読み mods に沿って切り分ける。一通りに決まらなければ None。"""
    sols = []

    def go(k, at, acc):
        if len(sols) > 1: return
        if k == len(mods):
            if at == len(hist): sols.append(list(acc))
            return
        for L in range(1, len(hist) - at - (len(mods) - k - 1) + 1):
            if L > len(mods[k]) + 2: break
            piece = hist[at:at + L]
            if aozora.hist_matches(piece, mods[k]): acc.append(piece); go(k + 1, at + L, acc); acc.pop()
    go(0, 0, [])
    return sols[0] if len(sols) == 1 else None


WIKT = {}        # 表記\t現代仮名 → 歴史的仮名(Wiktionary に明記され、現代仮名と違うもの)
MIN_CHECK, MIN_SHARE = 5, 0.9


def load_wikt(path):
    for w, pos, infl, mod, hist, src in json.load(open(path, encoding="utf-8")):
        if src == 1 and hist and synth.big(hist) != synth.big(mod): WIKT.setdefault(w + "\t" + mod, synth.big(hist))


def scan(args):
    path, kyuji = args
    good = modern = 0
    freq = collections.Counter()
    tab = synth.kyuji_table() if kyuji else None
    lex = collections.defaultdict(collections.Counter)
    t = aozora.strip_notes(aozora.gaiji(aozora.body(open(path, encoding="utf-8").read())))
    tagger = synth.tagger()
    for line in t.split("\n"):
        if not line.strip() or len(line) > 3000: continue
        plain, spans = aozora.parse_ruby(line)
        if tab: plain = plain.translate(tab)
        plain = synth.expand_odoriji(plain)
        # 語の位置(MeCab は空白を落とすので元の行から拾う)
        toks, pos = [], 0
        for w in tagger(plain):
            at = plain.find(w.surface, pos)
            if at < 0: continue
            pos = at + len(w.surface)
            f = w.feature
            new = synth.k2h(f[22]) if len(f) > 22 else "*"
            toks.append((at, pos, w.surface, new if HIRA_ONLY.match(new) else None))
        for a, b, s, new in toks:
            if new and HAS_KANJI.search(s): freq[s + "\t" + new] += 1
        if not spans: continue
        spans = [(a, b, synth.big(synth.expand_odoriji(r))) for a, b, r in spans if HIRA_ONLY.match(synth.expand_odoriji(r))]
        k = 0
        for a, b, r in spans:
            while k < len(toks) and toks[k][1] <= a: k += 1
            if k >= len(toks): break
            j = k; inside = []
            while j < len(toks) and toks[j][0] < b: inside.append(toks[j]); j += 1
            if not inside or inside[0][0] > a or any(x[3] is None for x in inside): continue
            # ルビの親文字が語の先頭から始まり、最後の語の中で終わる(買|ひ の 買《か》 など、送り仮名は語の残り)
            last = inside[-1]
            tail = plain[b:last[1]]
            if not (HIRA_ONLY.match(tail) or tail == ""): continue
            mods = [x[3] for x in inside]
            if tail:
                # 最後の語の読みから送り仮名の分を除いたものがルビに当たる
                tb = synth.big(tail)
                found = None
                for cut in range(1, len(mods[-1])):
                    if len(mods[-1]) - cut == len(tb) and all(synth.big(n) in synth.alts(c) for c, n in zip(tb, mods[-1][cut:])): found = cut
                if found is None: continue
                parts = split_readings(r, mods[:-1] + [mods[-1][:found]])
                if parts: parts[-1] = parts[-1] + tb
            else:
                parts = split_readings(r, mods)
            if not parts: continue
            for (ta, tb_, s, new), h in zip(inside, parts):
                if not HAS_KANJI.search(s): continue
                key = s + "\t" + new
                lex[key][h] += 1
                if key in WIKT:
                    if h == WIKT[key]: good += 1
                    elif h == synth.big(new): modern += 1
    # ルビが歴史的仮名で付いている作品か
    ok = not WIKT or (good >= MIN_CHECK and good >= MIN_SHARE * (good + modern))
    out = {k: {"#": n} for k, n in freq.items()}
    if ok:
        for k, v in lex.items(): out.setdefault(k, {}).update(v)
    return out, ok, good, modern


def main():
    out = sys.argv[1]; files = []; ky = False
    args = sys.argv[2:]
    if "--wikt" in args: k = args.index("--wikt"); load_wikt(args[k + 1]); del args[k:k + 2]
    for a in args:
        if a == "--kyuji": ky = True
        else: files.append((a, ky))
    used = 0
    tot = collections.defaultdict(collections.Counter)
    with multiprocessing.Pool(int(os.environ.get("JOBS", "6"))) as pool:
        for n, (part, ok, good, modern) in enumerate(pool.imap_unordered(scan, files, chunksize=8)):
            used += ok
            for k, v in part.items(): tot[k].update(v)
            if (n + 1) % 500 == 0: print(n + 1, "/", len(files), flush=True)
    json.dump({k: dict(v) for k, v in tot.items()}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    withr = sum(1 for v in tot.values() if len(v) > 1)
    print(f"{out}: 作品 {len(files)}(ルビを使った作品 {used})、語 {len(tot)}、うちルビの読みが取れた語 {withr}")


if __name__ == "__main__":
    main()
