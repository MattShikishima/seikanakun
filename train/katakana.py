#!/usr/bin/env python3
"""katakana.py — 片仮名の語(外来語)の戦前の綴りの表(src/engine/kata-table.js)を作る。

  python3 train/katakana.py count OUT.json --old DIR… --modern DIR…
      本文から片仮名の並びを数える。--old は旧仮名の作品(fetch-oldkana.py の txt/・txt-kyuji/。著者は隣の works*.tsv)、
      --modern は現代の文章(sensedata.py の extract / wiki の出力)。漢字片仮名交じり文の作品(平仮名が片仮名より少ない)は除く。
  python3 train/katakana.py etym KAIKKI_JA.jsonl.gz OUT.json
      Wiktionary(kaikki.org の日本語の抽出)から、片仮名の見出し語の借用元(言語と綴り)を取り出す。
  python3 train/katakana.py build COUNTS.json ETYM.json src/engine/kata-table.js [--report FILE]
      表を作る。1 行 = 現代の綴り \\t 戦前の綴り(小書きの仮名は大書き)。
        1. 実例: 旧仮名の作品に ヂ・ヅ・ヰ・ヱ で書いた綴りがあり(3 人以上の著者・4 回以上)、同じ作品群で現代と同じ綴りより
           回数も著者の数も多い語(ラヂオ・オレンヂ・スタヂオ)。ウイスキー(98 回)と ウヰスキー(23 回)のように
           現代と同じ綴りの方が多い語は入らない。
        2. 類推: Wiktionary に借用元の綴りがある語で、di → ヂ・wi/whi → ヰ・we/whe → ヱ の対応がはっきりしているもの
           (ラジウム radium → ラヂウム)。この規則が実例の綴りをどれだけ言い当てるかを --report に書く。
           実例で現代と同じ綴りの方が多い語は変えない。

  実行時(src/engine/kata.js)は、表にある語を語の境目で置き換え、残りの小書きの片仮名を大書きにする。
"""
import collections, gzip, json, os, re, sys

KATA_RUN = re.compile("[ァ-ヺー]+")
HIRA = re.compile("[ぁ-ゖ]")
KATA = re.compile("[ァ-ヺ]")
SMALL = str.maketrans("ァィゥェォッャュョヮ", "アイウエオツヤユヨワ")
OLD_CH = re.compile("[ヂヅヰヱ]")
# 手で決めた語。入れない: スイフト(今は車の名前。スヰフト は作家の名)。入れる: 和語の ネジ(捩子 ねぢ)と スイカズラ(忍冬 すひかづら。無ければ、カズラ → カヅラ だけが働いて スイカヅラ になる)。
# アスヒカズラ(明檜葛)と ヒスイカズラ(翡翠葛)は、その スイカズラ・スヒカヅラ を中に含む別の語なので、並べておく
MANUAL_SKIP = {"スイフト"}
MANUAL_ADD = {"ネジ": "ネヂ", "スイカズラ": "スヒカヅラ", "アスヒカズラ": "アスヒカヅラ", "ヒスイカズラ": "ヒスイカヅラ"}


def big(s): return s.translate(SMALL)


def count(args):
    out = args[0]; old, modern, cur = [], [], None
    for a in args[1:]:
        if a == "--old": cur = old
        elif a == "--modern": cur = modern
        else: cur.append(a)
    res = {"old": {}, "modern": {}}
    oc = collections.Counter(); oa = collections.defaultdict(set)
    for d in old:
        author = {}
        for name in os.listdir(os.path.dirname(os.path.abspath(d))):
            if name.startswith("works") and name.endswith(".tsv"):
                for l in open(os.path.join(os.path.dirname(os.path.abspath(d)), name), encoding="utf-8"):
                    f = l.rstrip("\n").split("\t")
                    if len(f) >= 2: author[f[0]] = f[1]
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(".txt"): continue
            t = open(os.path.join(d, fn), encoding="utf-8").read()
            if len(HIRA.findall(t)) < len(KATA.findall(t)): continue           # 漢字片仮名交じり文
            a = author.get(fn[:-4], fn[:-4])
            for w in KATA_RUN.findall(t):
                if len(w) >= 2: w = big(w); oc[w] += 1; oa[w].add(a)
    res["old"] = {w: [n, len(oa[w])] for w, n in oc.items()}
    mc = collections.Counter()
    for d in modern:
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(".txt"): continue
            for w in KATA_RUN.findall(open(os.path.join(d, fn), encoding="utf-8").read()):
                if len(w) >= 2: mc[w] += 1
    res["modern"] = {w: n for w, n in mc.items() if n >= 2}
    json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"旧仮名の作品の片仮名の語 {len(res['old'])}、現代の文章 {len(res['modern'])}")


def etym(src, out):
    K = re.compile("^[ァ-ヺー]+$"); res = collections.defaultdict(set); n = 0
    with gzip.open(src, "rt", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line); w = d.get("word", "")
            if not K.match(w): continue
            n += 1
            for t in d.get("etymology_templates") or []:
                a = t.get("args") or {}
                if t.get("name") in ("bor", "bor+", "der", "lbor", "ubor") and a.get("1") == "ja" and a.get("3"):
                    res[w].add((a.get("2", ""), a["3"]))
    json.dump({w: sorted(v) for w, v in res.items()}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"片仮名の見出し {n}、借用元のある語 {len(res)}")


# ---- 類推: 借用元の綴りとの対応 -------------------------------------------------------------
# 片仮名の語の中の「候補」(ジ・ディ・ウィ/ウイ・ウェ/ウエ)と、借用元の綴りの中の対応する並びを、数で突き合わせる。
# 数が合わない語(ジャッジ judge の ジ は j と dg)・ほかの綴りからも同じ音になり得る語は決めない。
LATIN = {"en", "fr", "de", "it", "es", "nl", "pt", "la", "sv", "da", "no", "nb", "mul"}
RULES = {
    # 規則名: (片仮名の並び, 戦前の綴り, 借用元で対応する綴り, 同じ音になり得るほかの綴り)
    "ジ←di": (re.compile("ジ(?![ャュョェ])"), "ヂ", re.compile("d[iy]"), re.compile("j|g[eiy]|z[iy]|s[iy]|x[iy]|dg")),
    "ジ←ge": (re.compile("ジ(?![ャュョェ])"), "ヂ", re.compile("dg|g[eiy]|j"), re.compile("d[iy]|z[iy]|s[iy]|x[iy]")),
    "ディ←di": (re.compile("ディ"), "ヂ", re.compile("d[iy]"), re.compile("de[aey]|dee")),
    "ウィ←wi": (re.compile("ウ[ィイ]"), "ウヰ", re.compile("wh?[iy]"), re.compile("ui|oui|uy|wee|wea|we(?![a-z])|[aeo]u[iy]")),
    "ウェ←we": (re.compile("ウ[ェエ]"), "ウヱ", re.compile("wh?e"), re.compile("wa[iy]|ue|oue|w[ae]i|[aeo]ue")),
}


def derive(word, sources):
    """→ (戦前の綴り(大書き), 使った規則) / None。sources: [(言語, 綴り)]。"""
    srcs = [s.lower() for lang, s in sources if lang in LATIN and re.fullmatch(r"[A-Za-z .'\-]+", s)]
    if len(srcs) != 1 and len({s for s in srcs}) != 1: return None        # 借用元が 1 つに決まる語だけ
    s = srcs[0]; out = word; used = []
    for name, (pat, to, spat, other) in RULES.items():
        n = len(pat.findall(out))
        if not n: continue
        if len(spat.findall(s)) != n or other.search(s): continue
        out = pat.sub(to, out); used.append(name)
    return (big(out), used) if used else None


def build(args):
    report = None
    if "--report" in args: i = args.index("--report"); report = open(args[i + 1], "w", encoding="utf-8"); del args[i:i + 2]
    C = json.load(open(args[0], encoding="utf-8")); E = json.load(open(args[1], encoding="utf-8")); out = args[2]
    old = {w: n for w, (n, a) in C["old"].items()}; authors = {w: a for w, (n, a) in C["old"].items()}; modern = C["modern"]
    common = {big(w) for w, n in modern.items() if n >= 5}
    by_big = collections.defaultdict(list)                    # 大書きにした形 → 現代の綴り
    for w, n in modern.items():
        if n >= 5: by_big[big(w)].append(w)
    log = (lambda *a: print(*a, file=report)) if report else (lambda *a: None)

    def cands(o):
        """戦前の綴り o(大書き)に当たる現代の綴り(大書きの形)の候補。"""
        T = str.maketrans("ヂヅヰヱ", "ジズイエ")
        res = [o.translate(T)]
        # ヂ ← ディ(ラヂオ ← ラディオ)は、ジ の形が現代の語でない時だけ(ペイヂ は ペイジ で、ペイディ ではない)
        if "ヂ" in o and res[0] not in common: res.append(o.replace("ヂ", "デイ").translate(T))
        return res

    table = {}; kind = {}
    # 1. 実例
    for o, n in sorted(old.items(), key=lambda x: -x[1]):
        if not OLD_CH.search(o) or n < 4 or authors[o] < 3 or len(o) < 3: continue
        for c in cands(o):
            if c == o or old.get(c, 0) >= n or authors.get(c, 0) >= authors[o]: continue   # 同じ作品群で現代と同じ綴りの方が多い
            for m in by_big.get(c, ()):
                if m not in table or old[table[m]] < n: table[m] = o; kind[m] = "実例"
    log(f"# 実例 {len(table)} 語")
    for m, o in sorted(table.items(), key=lambda x: -old[x[1]]): log(f"実例\t{m}\t{o}\t旧 {old[o]} 回・{authors[o]} 人 / 現代と同じ綴り {old.get(big(m), 0)} 回・{authors.get(big(m), 0)} 人 / 現代の文章 {modern.get(m, 0)} 回")
    # 2. 類推
    stat = collections.defaultdict(lambda: [0, 0]); added = 0
    for w, srcs in sorted(E.items()):
        d = derive(w, srcs)
        if not d: continue
        p, used = d
        if p == big(w): continue
        no, nm = old.get(p, 0), old.get(big(w), 0)
        if no + nm >= 2:                                             # 実例のある語で規則を確かめる
            for u in used: stat[u][0 if no > nm else 1] += 1
            log(f"確認\t{w}\t{p}\t{'+'.join(used)}\t旧 {no} / 現代と同じ {nm}")
        if w in table: continue
        if nm > no: continue                                         # 実例では現代と同じ綴りの方が多い語は変えない
        table[w] = p; kind[w] = "類推:" + "+".join(used); added += 1
    ok_rules = {u for u, (a, b) in stat.items() if a + b >= 5 and a >= 0.9 * (a + b)}
    for u, (a, b) in sorted(stat.items()): print(f"規則 {u}: 実例のある語のうち、類推どおりの綴りの方が多い {a} / 現代と同じ綴りの方が多い {b}  {'採用' if u in ok_rules else '不採用'}")
    for w in [w for w, k in kind.items() if k.startswith("類推:") and not set(k[3:].split("+")) <= ok_rules]: del table[w]; del kind[w]
    for w in MANUAL_SKIP: table.pop(w, None); kind.pop(w, None)
    for w, o in MANUAL_ADD.items(): table[w] = o; kind[w] = "手作業"
    n_der = sum(1 for k in kind.values() if k.startswith("類推"))
    for w, k in sorted(kind.items()):
        if k.startswith("類推"): log(f"類推\t{w}\t{table[w]}\t{k}")
    js = json.dumps("\n".join(f"{m}\t{o}" for m, o in sorted(table.items())), ensure_ascii=False)
    open(out, "w", encoding="utf-8").write("\n".join([
        "// ★自動生成★ train/katakana.py が作る。手で編集しない。",
        "// 片仮名の語の戦前の綴り(kata.js が使う)。1 行 = 現代の綴り\\t戦前の綴り(小書きの仮名は大書き)。",
        "//   実例: 青空文庫の旧仮名の作品での綴り / 類推: 英語版 Wiktionary(CC BY-SA 4.0)の借用元の綴りから(NOTICE 参照)",
        '"use strict";',
        "(globalThis.SK = globalThis.SK || {}).KATA = " + js + ";", ""]))
    print(f"表 {len(table)} 語(実例 {len(table) - n_der}、類推 {n_der})  {os.path.getsize(out)} バイト")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "count": count(sys.argv[2:])
    elif cmd == "etym": etym(sys.argv[2], sys.argv[3])
    elif cmd == "build": build(sys.argv[2:])
    else: sys.exit(__doc__)
