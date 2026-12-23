#!/usr/bin/env python3
"""sensedata.py — 「仮名で書かれた語はどの語か」(じしん = 地震 / 自信)を学ぶための例を、現代仮名の本文から作る(実験)。

  python3 train/sensedata.py extract MIRROR_DIR OUT_DIR
      青空文庫のテキストの写し(aozorahack/aozorabunko_text を展開したもの)から、新字新仮名・著作権切れの作品を
      OUT_DIR/<作品ID>.txt に取り出す。検証用(test)の著者と、並行コーパスの作品そのものは除く。
  python3 train/sensedata.py wiki DUMP.json.bz2 OUT_DIR [除く記事の題名…]
      ウィキペディア日本語版の本文(CC BY-SA)を取り出す(現代の語彙の文脈を足す実験用)。
  python3 train/sensedata.py web FINEWEB2.parquet OUT_DIR [--total 字数] [--skip SENTENCES.txt]
      今の web の文章(FineWeb-2 の jpn_Jpan、ODC-By 1.0)を取り出す。SENTENCES.txt(試験に使う文。1 行 1 文)を含む文書は除く。
  python3 train/sensedata.py build WORDS.json OUT.tsv[.gz] [--eval] [--okuri] [--hard N] [--seed N] [--amb N] [--cap N] [--ccap N] [--kcap N] [--neg P] [--nper N] FILE…
      漢字で書いてある語(答えが分かる)を仮名の読みに書き換えて、その前後の文字を記録する。
      WORDS.json は train/lexicon.py の出力(語＋現代仮名の読み → 歴史的仮名)。読みは fugashi(unidic-lite)が文脈から決める。
      --okuri: 送り仮名のある語(多い・植え)も例にする。
      --hard N: 変えてはいけない所の例。原文のままの仮名の並びで、変える綴りを持つ読みに当たるが語ではない所を、
                読みごとに N 個まで自然な割合で足す(仮名で書いた ふつうの語を、同音の珍しい語と取り違えないように)。

  python3 train/sensedata.py natural WORDS.json OUT.tsv [--kyuji] [--eval] [--seed N] [--kcap N] [--neg P] [--nper N] FILE…
      旧仮名の本文(fetch-oldkana.py の txt/、--kyuji なら旧字体の txt-kyuji/)を旧仮名口語UniDic で新仮名にして(synth.py)、
      その新仮名の文の中の、表の読みに一致する所に「底本の綴り」を答えとして付ける。もとから仮名で書いてある語
      (ぢしん・けふ・もう・はい)の本当の綴りと、語でない所(すまい の まい)が分かる。書き換え方は 6。

  1 行 = 種類 \t 書き換え方 \t 読み \t 語 \t 歴史的仮名 \t 左の文脈 \t 右の文脈
    種類 P: その読みの語(歴史的仮名が分かる)   O: その読みの別の語(歴史的仮名が分からない語・動詞の一部など)
         N: 語ではない(語の境目をまたいだ偶然の一致)   K: もとから仮名で書いてある語(--eval の時だけ。答えは不明)
    書き換え方 0: その語だけ仮名  1: ほかの漢字の語も半分ほど仮名  2: 全部仮名(N は 0 = 原文のまま、1、2)
              3・4・5: もとから仮名で書いてある語(まわりは 0・1・2 と同じ)。語の欄は「仮:語彙素」
"""
import csv, gzip, json, os, random, re, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aozora, synth, lexicon
from ruby import CAND

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CTX = 32
KANJI_RE = re.compile("[" + aozora.KANJI + "]")
ALL_KANJI = re.compile("^[" + aozora.KANJI + "]+$")
HIRA = re.compile("[ぁ-ゖ]+")
TARGET_POS = {"名詞", "代名詞", "形状詞", "副詞"}
OKURI_POS = {"動詞", "形容詞", "名詞", "形状詞", "副詞"}      # --okuri で語として扱う品詞
big = synth.big


def fixed(r): return not CAND.search(big(r)) and "か" not in r and "が" not in r


def create(path):
    return gzip.open(path, "wt", compresslevel=1, encoding="utf-8") if path.endswith(".gz") else open(path, "w", encoding="utf-8")


def clean(t):
    t = aozora.strip_notes(aozora.gaiji(aozora.body(t)))
    t = re.sub(r"《[^》\n]*》", "", t).replace("｜", "")
    return "\n".join(ln.strip() for ln in t.split("\n") if ln.strip()) + "\n"


def extract(mirror, out):
    os.makedirs(out, exist_ok=True)
    rows = list(csv.DictReader(open(os.path.expanduser("~/.cache/seikanakun/aozora/list_person_all_extended_utf8.csv"), encoding="utf-8-sig")))
    meta = json.load(open(os.path.join(ROOT, "aozora/pairs/meta.json"), encoding="utf-8"))
    test_authors = {m["author"] for m in meta if m["split"] == "test"}
    pair_ids = {str(int(x)) for m in meta for x in m["name"].split("_")}
    pair_titles = {(m["author"], m["title"]) for m in meta}
    seen = set(); n = miss = 0; chars = 0
    with open(os.path.join(out, "works.tsv"), "w", encoding="utf-8") as idx:
        for r in rows:
            if r["文字遣い種別"] != "新字新仮名" or r["作品著作権フラグ"] != "なし" or r["役割フラグ"] != "著者": continue
            wid = str(int(r["作品ID"])); author = r["姓"] + r["名"]
            if wid in seen or wid in pair_ids or author in test_authors or (author, r["作品名"]) in pair_titles: continue
            seen.add(wid)
            m = re.search(r"/cards/(\d+)/files/([^/]+)\.zip$", r["テキストファイルURL"])
            if not m: miss += 1; continue
            d = os.path.join(mirror, "cards", m.group(1), "files", m.group(2))
            try: name = next(f for f in os.listdir(d) if f.lower().endswith(".txt"))
            except (OSError, StopIteration): miss += 1; continue
            t = clean(open(os.path.join(d, name), encoding="cp932", errors="replace").read().replace("\r\n", "\n"))
            open(os.path.join(out, wid + ".txt"), "w", encoding="utf-8").write(t)
            idx.write(f"{wid}\t{author}\t{r['作品名']}\n"); n += 1; chars += len(t)
    print(f"取り出した作品 {n}(写しに無い {miss})、{chars / 1e6:.1f} 百万字")


def wiki(dump, out, skip_titles, per=2500, total=150e6):
    """ウィキペディア日本語版の検索用ダンプ(cirrus_search_index の jawiki_content、1 行 1 記事の JSON)から本文を取り出す。
    記事ごとに先頭の per 字まで(文の切れ目で切る)、全部で total 字まで。skip_titles の記事(確認用に使っているもの)は除く。"""
    import bz2
    os.makedirs(out, exist_ok=True)
    skip = set(skip_titles); n = chars = 0; buf = []; shard = 0
    jp = re.compile("[ぁ-ゖァ-ヺー" + aozora.KANJI + "]")

    def flush():
        nonlocal buf, shard
        if buf: open(os.path.join(out, f"w{shard:04d}.txt"), "w", encoding="utf-8").write("\n".join(buf) + "\n"); shard += 1; buf = []
    with bz2.open(dump, "rt", encoding="utf-8") as f:
        for line in f:
            try: d = json.loads(line)
            except ValueError: continue
            t = d.get("text"); title = d.get("title")
            if not t or not title or title in skip or d.get("namespace", 0) != 0: continue
            sents = re.findall(r"[^。]+。", t[:per * 2]); para = ""; got = 0
            for sn in sents:
                sn = sn.strip()
                if len(sn) < 8 or len(jp.findall(sn)) < 0.7 * len(sn): continue
                if got + len(sn) > per: break
                para += sn; got += len(sn)
                if len(para) >= 150: buf.append(para); para = ""
            if para: buf.append(para)
            if got: n += 1; chars += got
            if len(buf) >= 20000: flush()
            if chars >= total: break
    flush()
    print(f"記事 {n}、{chars / 1e6:.1f} 百万字、{shard} ファイル")


ADULT = re.compile("セフレ|熟女|風俗|エロ|無修正|手コキ|人妻|アダルト|出会い系|オナ[ニホ]|フェラ|素人もの|ハメ撮")


def web(args):
    """FineWeb-2(https://huggingface.co/datasets/HuggingFaceFW/fineweb-2)の学習用ファイルから本文を取り出す。
    短い文書・仮名の少ない文書・成人向けの文書と、試験の文を含む文書は除く。文末の記号で終わる文だけを残す。"""
    import pyarrow.parquet as pq
    opt = {"--total": "120000000", "--skip": None}
    for k in list(opt):
        if k in args: i = args.index(k); opt[k] = args[i + 1]; del args[i:i + 2]
    src, out = args; total = int(opt["--total"]); os.makedirs(out, exist_ok=True)
    norm = lambda s: re.sub(r"[\s　]", "", s)
    skip = {norm(l) for l in open(opt["--skip"], encoding="utf-8")} if opt["--skip"] else set()
    skip = {s for s in skip if len(s) >= 12}
    f = pq.ParquetFile(src); buf = []; size = chars = shard = 0; stat = collections.Counter()

    def flush():
        nonlocal buf, size, shard
        if buf: open(os.path.join(out, f"web{shard:04d}.txt"), "w", encoding="utf-8").write("\n".join(buf) + "\n"); shard += 1
        buf = []; size = 0
    for g in range(f.num_row_groups):
        t = f.read_row_group(g, columns=["text", "language_score"])
        for x, score in zip(t["text"].to_pylist(), t["language_score"].to_pylist()):
            stat["文書"] += 1
            if len(x) < 200 or score < 0.95: stat["短い"] += 1; continue
            x = x[:20000]
            if len(re.findall("[ぁ-ゖ]", x)) / len(x) < 0.25 or len(ADULT.findall(x)) >= 2: stat["仮名が少ない・成人向け"] += 1; continue
            sents = [s.strip() for s in re.split(r"(?<=[。！？!?])|\n", x) if s and len(s.strip()) >= 10 and re.search("[ぁ-ゖ]", s)]
            if any(norm(s) in skip for s in sents): stat["試験の文"] += 1; continue
            sents = [s for s in sents if s[-1] in "。！？!?」』)）"]
            if not sents: continue
            t1 = "\n".join(sents); buf.append(t1); size += len(t1); chars += len(t1); stat["採用"] += 1
            if size > 3e6: flush()
        if chars >= total: break
    flush(); print(dict(stat), f"{chars / 1e6:.1f} 百万字、{shard} ファイル")


class Lex:
    def __init__(self, path):
        d = json.load(open(path, encoding="utf-8"))
        self.words = d["words"]; self.jion = d["jion"]; self.on = lexicon.unihan_on()
        self.by = collections.defaultdict(dict)
        for k, h in self.words.items():
            w, r = k.split("\t"); self.by[r][w] = h
        self.readings = {r for r in self.by if len(r) >= 2}
        self.amb = {r for r in self.readings if len(set(self.by[r].values())) > 1}
        self.changing = {r for r in self.readings if any(h != synth.big(r) for h in self.by[r].values())}       # 変える綴りを持つ読み
        self.maxlen = max(len(r) for r in self.readings)
        self.memo = {}

    def hist(self, w, r):
        """語 w(読み r)の歴史的仮名。表に無い漢字だけの語は字音から組み立てる。分からなければ None。"""
        k = w + "\t" + r
        if k in self.words: return self.words[k]
        if k in self.memo: return self.memo[k]
        h = lexicon.compose(w, r, self.jion, self.on)
        self.memo[k] = h
        return h


def tokens(tagger, line, okuri=None):
    """[(表層, 仮名の読み or None, 語として扱うか, 品詞, 語彙素)]。読みは漢字を含むトークンだけ。
    okuri = 語の表(語\t読み → 綴り)を渡すと、表にある送り仮名つきの語(多い・植え)も語として扱う。"""
    out = []
    for w in tagger(line):
        s = w.surface; f = w.feature
        white = w.white_space
        if white: out.append((white, None, False, "空白", ""))
        r = None
        if KANJI_RE.search(s):
            k = getattr(f, "kana", None)
            if k and k != "*": r = synth.k2h(k)
            if r and not HIRA.fullmatch(r): r = None
        tg = bool(r) and f.pos1 in TARGET_POS and bool(ALL_KANJI.match(s))
        if okuri and r and not tg and f.pos1 in OKURI_POS and s + "\t" + r in okuri: tg = True
        out.append((s, r, tg, f.pos1, (getattr(f, "lemma", None) or "").split("-")[0]))
    return out


def render(toks, which):
    """which[i] が真のトークンを読みに書き換えた文と、各トークンの開始位置。"""
    parts = []; starts = []; n = 0
    for (s, r, _, _, _), w in zip(toks, which):
        x = r if (w and r) else s
        starts.append(n); parts.append(x); n += len(x)
    starts.append(n)
    return "".join(parts), starts


def matches(text, lex):
    """平仮名の並びの中で、表の読みに一致する (開始, 終了)。"""
    out = []
    for m in HIRA.finditer(text):
        a, b = m.span()
        for i in range(a, b - 1):
            for L in range(2, min(lex.maxlen, b - i) + 1):
                if text[i:i + L] in lex.readings: out.append((i, i + L))
    return out


def ctx(text, a, b):
    return text[max(0, a - CTX):a].replace("\t", " "), text[b:b + CTX].replace("\t", " ")


def build(args):
    import fugashi
    ev = "--eval" in args
    if ev: args.remove("--eval")
    okuri = "--okuri" in args
    if okuri: args.remove("--okuri")
    opt = {"--seed": 0, "--amb": 400, "--cap": 25, "--ccap": 100, "--neg": 0.3, "--kcap": 300, "--nper": 3, "--hard": 0}
    for k in list(opt):
        if k in args: i = args.index(k); opt[k] = float(args[i + 1]); del args[i:i + 2]
    lex = Lex(args[0]); out = create(args[1]); files = args[2:]
    rng = random.Random(int(opt["--seed"])); rng.shuffle(files)
    tagger = fugashi.Tagger()
    seen = collections.Counter(); stat = collections.Counter()

    def emit(kind, mode, r, w, h, text, a, b):
        l, rr = ctx(text, a, b)
        out.write(f"{kind}\t{mode}\t{r}\t{w}\t{h}\t{l}\t{rr}\n"); stat[kind] += 1

    def kana_word(s, pos, lemma):
        """もとから仮名で書いてある語 s の扱い → (種類, 語, 歴史的仮名)。
        名詞の類でない語・語彙素が仮名の語は「別の語」(O)。名詞の類で、語彙素が漢字の語なら:
          語彙素＋読みが表にある → その綴り(P)。ただし、同じ読みで綴りの割れる漢語(漢字 2 字以上: 自身・公園)は
          解析器の当て推量なので、答えは不明(K)として学習に使わない。
          表に無い → 読みの綴りが 1 通りならその綴り(P)、割れていれば「別の語」(O: ようやく = 漸く を 要約 にしない)。"""
        if pos not in TARGET_POS or not KANJI_RE.search(lemma): return ("O", "仮:" + s, "")
        kango = len(lemma) >= 2 and bool(ALL_KANJI.match(lemma))
        if s in lex.amb and kango: return ("K", "仮:" + lemma, "")
        h = lex.words.get(lemma + "\t" + s)
        if h: return ("P", "仮:" + lemma, h)
        hs = set(lex.by[s].values())
        return ("P", "仮:" + lemma, next(iter(hs))) if len(hs) == 1 else ("O", "仮:" + s, "")

    def classify(toks, starts, which, a, b):
        """一致 (a, b) がトークンとどう重なるか → (種類, 語, 歴史的仮名) / None(使わない)。"""
        i = next((k for k in range(len(toks)) if starts[k] <= a < starts[k + 1]), None)
        if i is None: return None
        if starts[i] != a: return ("N", "", "")
        j = i
        while starts[j + 1] < b: j += 1
        if starts[j + 1] != b: return ("N", "", "")
        r = "".join((toks[k][1] if (which[k] and toks[k][1]) else toks[k][0]) for k in range(i, j + 1))
        if i == j:
            s, rd, tg, pos, lemma = toks[i]
            if not (which[i] and rd): return kana_word(s, pos, lemma)         # もとから仮名の語
            h = lex.hist(s, rd) if tg else None
            return ("P", s, h) if h else ("O", s, "")
        w = "".join(toks[k][0] for k in range(i, j + 1))
        if all(which[k] and toks[k][1] for k in range(i, j + 1)):            # 複合語(全部が書き換えた漢字の語)
            h = lex.words.get(w + "\t" + r)
            return ("P", w, h) if h else None
        if any(toks[k][3] in ("助詞", "助動詞") for k in range(i, j + 1)): return ("N", "", "")
        return None

    for fi, path in enumerate(files):
        for line in open(path, encoding="utf-8"):
            line = line.rstrip("\n")
            if len(line) < 4: continue
            for seg in ([line] if len(line) <= 400 else re.findall(r"[^。]{1,400}。?", line)):
                toks = tokens(tagger, seg, lex.words if okuri else None)
                kan = [bool(t[1]) for t in toks]
                # --- 語の例
                for i, (s, r, tg, pos, lemma) in enumerate(toks):
                    if not r and s in lex.readings and HIRA.fullmatch(s):          # もとから仮名の語
                        kd, w, h = kana_word(s, pos, lemma)
                        if kd == "K" and not ev: continue
                        if not ev:
                            key = s + "\t" + pos; seen[key] += 1
                            kc = max(opt["--kcap"], opt["--hard"]) if s in lex.changing else opt["--kcap"]
                            if seen[key] > kc and rng.random() > kc / seen[key]: continue
                        for mode in ((0, 1, 2) if ev else (rng.choices((0, 1, 2), (5, 2, 3))[0],)):
                            which = [False] * len(toks) if mode == 0 else ([kan[k] and rng.random() < 0.5 for k in range(len(toks))] if mode == 1 else kan)
                            text, starts = render(toks, which)
                            emit(kd, 3 + mode, s, w, h, text, starts[i], starts[i] + len(s))
                        continue
                    if not tg or r not in lex.readings: continue
                    h = lex.hist(s, r)
                    if not ev:
                        key = s + "\t" + r; seen[key] += 1
                        cap = opt["--amb"] if (h and r in lex.amb) else max(opt["--cap"], opt["--ccap"]) if (h and r in lex.changing) else opt["--cap"]
                        if seen[key] > cap and rng.random() > cap / seen[key]: continue
                    for mode in ((0, 1, 2) if ev else (rng.choices((0, 1, 2), (5, 3, 2))[0],)):
                        if mode == 0: which = [k == i for k in range(len(toks))]
                        elif mode == 1: which = [k == i or (kan[k] and rng.random() < 0.5) for k in range(len(toks))]
                        else: which = kan
                        text, starts = render(toks, which)
                        emit("P" if h else "O", mode, r, s, h or "", text, starts[i], starts[i] + len(r))
                # --- 変えてはいけない所(--hard)
                if opt["--hard"]:
                    none = [False] * len(toks); text, starts = render(toks, none)
                    for a, b in matches(text, lex):
                        r = text[a:b]
                        if r not in lex.changing: continue
                        key = "N\t" + r; seen[key] += 1; hc = opt["--hard"] if len(r) > 2 else opt["--hard"] / 2
                        if seen[key] > hc and rng.random() > hc / seen[key]: continue
                        c = classify(toks, starts, none, a, b)
                        if c and c[0] == "N": emit("N", 0, r, "", "", text, a, b)
                # --- 語でない一致(と、もとから仮名の語)
                if ev or rng.random() < opt["--neg"]:
                    for mode in ((0, 1, 2) if ev else (rng.choices((0, 1, 2), (5, 2, 3))[0],)):
                        if mode == 0: which = [False] * len(toks)
                        elif mode == 1: which = [kan[k] and rng.random() < 0.5 for k in range(len(toks))]
                        else: which = kan
                        text, starts = render(toks, which)
                        ms = matches(text, lex)
                        if not ms: continue
                        if not ev:
                            long = [m for m in ms if m[1] - m[0] >= 3]
                            k = int(opt["--nper"]); ms = rng.sample(ms, min(k, len(ms))) + rng.sample(long, min(k, len(long)))
                        for a, b in ms:
                            c = classify(toks, starts, which, a, b)
                            if not c or c[0] != "N": continue                 # 語・仮名の語は上で数えている
                            emit(c[0], mode, text[a:b], c[1], c[2], text, a, b)
        if (fi + 1) % 500 == 0: print(f"  {fi + 1}/{len(files)} {dict(stat)}", file=sys.stderr, flush=True)
    out.close()
    print(args[1], dict(stat))


def natural(args):
    ev = "--eval" in args
    if ev: args.remove("--eval")
    tab = None
    if "--kyuji" in args: args.remove("--kyuji"); tab = synth.kyuji_table()
    opt = {"--seed": 0, "--neg": 1.0, "--kcap": 300, "--nper": 6}
    for k in list(opt):
        if k in args: i = args.index(k); opt[k] = float(args[i + 1]); del args[i:i + 2]
    lex = Lex(args[0]); out = create(args[1]); files = args[2:]
    rng = random.Random(int(opt["--seed"])); rng.shuffle(files)
    spell = {r: set(ws.values()) for r, ws in lex.by.items()}
    seen = collections.Counter(); stat = collections.Counter()
    NA, LC = synth.NA, synth.LC

    def emit(kind, r, w, h, text, a, b):
        l, rr = ctx(text, a, b)
        out.write(f"{kind}\t6\t{r}\t{w}\t{h}\t{l}\t{rr}\n"); stat[kind] += 1

    for fi, path in enumerate(files):
        for line in open(path, encoding="utf-8"):
            line = line.rstrip("\n")
            if len(line) < 4 or not HIRA.search(line): continue
            if tab: line = line.translate(tab)
            for seg in ([line] if len(line) <= 400 else re.findall(r"[^。]{1,400}。?", line)):
                m, g, info = synth.convert_pieces(seg, lemma=True)
                text = "".join(m); starts = [0]
                for x in m: starts.append(starts[-1] + len(x))
                ms = matches(text, lex)
                if not ms: continue
                at = {}                                                   # 開始位置 → 断片の番号
                for k in range(len(m)): at.setdefault(starts[k], k)
                ends = {starts[k + 1]: k for k in range(len(m))}
                negs = []
                for a, b in ms:
                    i, j = at.get(a), ends.get(b)
                    r = text[a:b]
                    if i is None or j is None or j < i: negs.append((a, b)); continue
                    if any(info[k] is None or NA in g[k] for k in range(i, j + 1)): continue      # 対応の分からない語
                    old = big("".join(info[k][0] for k in range(i, j + 1)))
                    if not HIRA.fullmatch(old): continue
                    if old in spell[r]: kd, h = "P", old
                    elif i == j:
                        # 表では綴りの変わる語なのに底本が新仮名と同じ綴り(ぐあい): 著者の揺れか解析の誤りなので使わない
                        if old == big(r) and (info[i][3].split("-")[0] + "\t" + r) in lex.words: continue
                        kd, h = "O", ""
                    elif any(info[k][2] in ("助詞", "助動詞") for k in range(i, j + 1)): negs.append((a, b)); continue
                    else: continue
                    if not ev:
                        key = r + "\t" + old; seen[key] += 1
                        if seen[key] > opt["--kcap"] and rng.random() > opt["--kcap"] / seen[key]: continue
                    emit(kd, r, "古:" + old, h, text, a, b)
                if negs and (ev or rng.random() < opt["--neg"]):
                    if not ev:
                        long = [x for x in negs if x[1] - x[0] >= 3]; k = int(opt["--nper"])
                        negs = rng.sample(negs, min(k, len(negs))) + rng.sample(long, min(k, len(long)))
                    for a, b in negs: emit("N", text[a:b], "", "", text, a, b)
        if (fi + 1) % 500 == 0: print(f"  {fi + 1}/{len(files)} {dict(stat)}", file=sys.stderr, flush=True)
    out.close()
    print(args[1], dict(stat))


if __name__ == "__main__":
    if sys.argv[1] == "natural": natural(sys.argv[2:])
    elif sys.argv[1] == "extract": extract(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == "wiki": wiki(sys.argv[2], sys.argv[3], sys.argv[4:])
    elif sys.argv[1] == "web": web(sys.argv[2:])
    elif sys.argv[1] == "build": build(sys.argv[2:])
    else: sys.exit(__doc__)
