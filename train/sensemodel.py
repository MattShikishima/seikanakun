#!/usr/bin/env python3
"""sensemodel.py — 仮名で書かれた語を前後の文字から見分けるモデル(実験)。sensedata.py の例で学習する。

  python3 train/sensemodel.py prep OUT.npz TSV[.gz]… [--vocab V.json] [--balance]     例を配列にする(--vocab が無ければ作る: OUT.vocab.json)
      OUT が .npz で終わらなければ、フォルダ OUT に配列ごとの .npy を書く(train は少しずつ読むので、例がメモリより多くても学習できる)
      --balance: 綴りの割れる読みで、少ない綴りの例を √(最多/その数) 倍(4 倍まで)に増やす
  python3 train/sensemodel.py train TRAIN.npz MODEL.pt [--arch bag|cnn] [--wordcls 1] [--dev DEV.npz] [--epochs N] [--bits B] [--dim D] [--wbits B] [--wc N] …
  python3 train/sensemodel.py eval MODEL.pt[,MODEL.pt…] DEV.npz [--show N]
  python3 train/sensemodel.py export MODEL.pt OUT [--tau T] [--keep T] [--words WORDS.json]        ブラウザ用の重み(src/engine/sense-model → .json と .bin。8 ビットに量子化)
  python3 train/sensemodel.py names OUT WORDS.json IPADIC.json VOCAB.json    書き出した重みの .json に、名前と紛れる読みの一覧と、名前にしか無い綴りの印(-)を入れる(IPADIC.json は train/names.cjs --ipadic)
  python3 train/sensemodel.py apply MODEL.pt[,…] LINES.txt OUT.jsonl [--tau T] [--keep T]
      1 行ずつの文について、変える所 [開始, 長さ, 歴史的仮名, 確率] と、守る所(綴りが変わらない語) を書き出す

  読み r ごとの選択肢: 0 = 語ではない、1 = 歴史的仮名の分からない別の語、2… = 歴史的仮名(学習例に 5 回以上出たもの)。
  モデルは「前後の文字 → ベクトル」を作り、読みの選択肢それぞれのベクトルとの内積を比べる。
"""
import gzip, json, os, sys, re, collections, time
import numpy as np

CTX = 32
HIRA = re.compile("[ぁ-ゖ]+")
SMALL = str.maketrans("ぁぃぅぇぉゃゅょゎっ", "あいうえおやゆよわつ")


def big(s): return s.translate(SMALL)


# ------------------------------------------------------------------ 例を配列に
def balance(rd, y, V):
    """綴りの割れる読みで、少ない綴りの例を増やした並び(例の番号の列)を返す。"""
    ns = np.array([len(V["spell"].get(r, [])) for r in V["readings"]])
    m = (y >= 2) & (ns[rd] >= 2); key = rd.astype(np.int64) * 64 + np.clip(y, 0, 63)
    u, inv, c = np.unique(key[m], return_inverse=True, return_counts=True)
    top = np.zeros(len(ns)); np.maximum.at(top, u // 64, c)
    f = np.clip(np.sqrt(top[u // 64] / c), 1, 4); f[c < 5] = 1
    g = np.random.default_rng(7); x = f[inv]
    rep = np.ones(len(rd), np.int8); rep[m] = np.floor(x + g.random(len(x)))
    return np.repeat(np.arange(len(rd), dtype=np.int32), rep)


def save_dir(out, D, ix):
    os.makedirs(out, exist_ok=True)
    for k, a in D.items():
        if ix is None: np.save(f"{out}/{k}.npy", a); continue
        o = np.lib.format.open_memmap(f"{out}/{k}.npy", "w+", a.dtype, (len(ix),) + a.shape[1:])
        for i in range(0, len(ix), 2_000_000): o[i:i + 2_000_000] = a[ix[i:i + 2_000_000]]
        o.flush(); del o


def load_data(path):
    """prep の出力を読む。フォルダなら必要な所だけ読む(書き換えはメモリの上だけ)。"""
    if os.path.isdir(path): return {f[:-4]: np.load(os.path.join(path, f), mmap_mode="c") for f in sorted(os.listdir(path)) if f.endswith(".npy")}
    return dict(np.load(path))


def prep(args):
    vocab_path = None; keep_words = "--words" in args
    if keep_words: args.remove("--words")
    even = "--balance" in args
    if even: args.remove("--balance")
    if "--vocab" in args: i = args.index("--vocab"); vocab_path = args[i + 1]; del args[i:i + 2]
    out, files = args[0], args[1:]

    def rows():
        for f in files:
            for line in (gzip.open(f, "rt", encoding="utf-8") if f.endswith(".gz") else open(f, encoding="utf-8")):
                p = line.rstrip("\n").split("\t")
                if len(p) == 7: yield p
    if vocab_path: V = json.load(open(vocab_path, encoding="utf-8"))
    else:                                            # 1 回目: 字・読み・綴りを数える
        cc = collections.Counter(); sp = collections.defaultdict(collections.Counter); readings = set()
        wd = collections.defaultdict(collections.Counter)
        for k, p in enumerate(rows()):
            if k % 7 == 0: cc.update(p[5]); cc.update(p[6])
            if p[0] == "P": sp[p[2]][p[4]] += 1; wd[p[2]][(p[3].replace("仮:", ""), p[4])] += 1
            readings.add(p[2])
        V = {"chars": [c for c, n in cc.most_common(8000) if n >= 3], "readings": sorted(readings),
             "spell": {r: [h for h, n in c.most_common() if n >= 5] for r, c in sp.items()}}
        # 語ごとの選択肢(--wordcls 用): 20 例以上ある語。少ない語は、同じ綴りの「その他の語」にまとめる(語の欄は "")
        V["words"] = {}
        for r, hs in V["spell"].items():
            ws = [[w, h] for (w, h), n in wd[r].most_common() if n >= 20 and h in hs]
            V["words"][r] = ws + [["", h] for h in hs]
        json.dump(V, open(out.replace(".npz", "") + ".vocab.json", "w", encoding="utf-8"), ensure_ascii=False)
    cid = {c: i + 2 for i, c in enumerate(V["chars"])}                # 0 = 詰め物、1 = 表に無い字
    rid = {r: i for i, r in enumerate(V["readings"])}
    n = sum(1 for p in rows() if p[2] in rid)
    L = np.zeros((n, CTX), np.uint16); R = np.zeros((n, CTX), np.uint16)
    rd = np.zeros(n, np.int32); y = np.zeros(n, np.int16); kind = np.zeros(n, np.uint8); mode = np.zeros(n, np.uint8)
    yw = np.zeros(n, np.int16)
    widx = {r: {(w, h): i + 2 for i, (w, h) in enumerate(ws)} for r, ws in V.get("words", {}).items()}
    words = []; k = 0
    for kd, md, r, w, h, l, rr in rows():
        if r not in rid: continue
        for j, c in enumerate(reversed(l[-CTX:])): L[k, j] = cid.get(c, 1)      # 左は近い字から
        for j, c in enumerate(rr[:CTX]): R[k, j] = cid.get(c, 1)
        rd[k] = rid[r]; kind[k] = "NOPK".index(kd); mode[k] = int(md)
        if kd == "P":
            sp = V["spell"].get(r, [])
            y[k] = sp.index(h) + 2 if h in sp else 1
            wi = widx.get(r, {})
            yw[k] = wi.get((w.replace("仮:", ""), h)) or wi.get(("", h)) or 1
        elif kd == "O": y[k] = 1; yw[k] = 1
        elif kd == "K": y[k] = -1; yw[k] = -1
        if keep_words: words.append([w, h])
        k += 1
    D = {"L": L, "R": R, "rd": rd, "y": y, "yw": yw, "kind": kind, "mode": mode}
    ix = balance(rd, y, V) if even else None
    if out.endswith(".npz"): np.savez(out, **(D if ix is None else {k: a[ix] for k, a in D.items()}))
    else: save_dir(out, D, ix)
    if keep_words: json.dump(words, open(out.replace(".npz", "") + ".words.json", "w", encoding="utf-8"), ensure_ascii=False)
    print(out, n, "例  読み", len(rid), " 種類:", dict(zip("NOPK", np.bincount(kind, minlength=4).tolist())))


# 語の表(train/lexicon.py の出力)と旧仮名の本文の綴りのうち、調整用の作品で誤りと分かったものの直し。
# (読み, 語, 新しい綴り)。新しい綴りが None なら「歴史的仮名の分からない別の語」(= 変えない)として学ぶ。
#   端 はじ: はし の転で、仮名は はじ(表は はぢ。恥 と区別がつかなくなる)   拵え: こしらへ(表は こしらえ)
#   存知 ぞんじ: 仮名書きの ごぞんじ は 存じ(ぞんじ)   ゆうべ: 底本が ゆうべ と書いていても ゆふべ(夕べ・昨夜)
#   いう: 言ふ は規則が扱う(いうた・いうて の ウ音便は変えない)
FIX = [("はじ", "端", None), ("こしらえ", "拵え", "こしらへ"), ("ぞんじ", "存知", None), ("ゆうべ", "古:ゆうべ", "ゆふべ"), ("いう", "古:いふ", None)]


# 書き出す時に付け替える綴り。連声は発音どおりに書く(天皇 てんのう)
SPELL_FIX = {("てんのう", "てんわう"): "てんのう"}


# ふつうの語もあるが、仮名で書いてあれば人の名のことが多い読み。変はる綴りは使はない(ようこ = 妖狐 えうこ、かれん = 花蓮 くわれん)
GIVEN = set("かれん れいか こうへい こういち こうた こうたろう こうじろう こうきち しょうた しょうたろう しょうご そうた ゆうた ゆうや ゆうみ ゆうぞう ようこ よういち ようへい かな ゆか さえ たえ るい りょうた りょうへい りょういち きょうへい しゅうご えいろう".split())

# 名前だけの綴りでも、仮名で書いてあればほぼその語と決まるもの: 三重県の みえ・じゃんけんの あいこ・三井・佐伯・春日井
SURE = {("みえ", "みへ"), ("あいこ", "あひこ"), ("みつい", "みつゐ"), ("さえき", "さへき"), ("かすがい", "かすがゐ")}


def name_guard(V, words, ip):
    """名前と紛れる読みの一覧と、名前にしか無い綴り。漢字によって綴りの変はる名前は変へないので(docs/engine.md「名前」)、
    前者は敬称の前・姓の後ろで手を出さず(sense.js の nameish)、後者は使はない綴り(-)にする。
      words: {"語\\t読み": 綴り}(語の表) / ip: train/names.cjs --ipadic の出力
    名前にしか無い綴り = その綴りになる語が固有名詞だけのもの、IPADIC の人の名で同じ読みのふつうの語が無いもの、GIVEN の読み。
    返り値: (読みの一覧, {(読み, 綴り)}, 固有名詞にしか無い読み = 「仮名で書いた名前も直す」を切つてあれば変へない)"""
    W = collections.defaultdict(set); common = set(ip["common"])
    for k, h in words.items(): w, r = k.split("\t"); W[r, h].add(w)
    for r, ws in V["words"].items():
        for w, h in ws:
            if w: W[r, h].add(w)
    proper = {w for v in ip["names"].values() for l in v.values() for w in l}; plain = set(ip["read"]); names = []; off = set()
    for r, sp in V["spell"].items():
        n = ip["names"].get(r, {}); same = big(r)
        if not ("名" in n or "姓" in n) or len(ip["fixed"].get(r, [])) == 1 or all(h == same for h in sp): continue
        names.append(r)
        if "名" not in n and len(n["姓"]) < 2: continue
        for h in sp:
            ws = W[r, h]
            if h == same or (r, h) in SURE or h in ip["fixed"].get(r, []): continue
            if r in GIVEN or ("名" in n and r not in plain) or (ws and all(w in proper and w not in common for w in ws)): off.add((r, h))
    proper = sorted({r for r in V["spell"] if r in ip["names"] and r not in plain} | {r for r, _ in SURE if r != "あいこ"})
    return sorted(names), off, proper


def relabel(D, V):
    """FIX を配列に当てる(語の番号 yw で語を見分ける。例の少ない語は語の番号が無いので直らない)。"""
    rid = {r: i for i, r in enumerate(V["readings"])}; n = 0
    for r, w, h in FIX:
        if r not in rid: continue
        ws = V["words"].get(r, []); sp = V["spell"].get(r, [])
        for i, (w2, h2) in enumerate(ws):
            if w2 != w: continue
            new = sp.index(h) + 2 if h in sp else 1
            sel = (D["rd"] == rid[r]) & (D["yw"] == i + 2)
            D["y"][sel] = new; n += int(sel.sum())
            if h is None or h not in sp: D["yw"][sel] = 1
    return n


# ------------------------------------------------------------------ モデル
def tables(V):
    """読みごとの選択肢 → 全体の番号。cand[r, k](無ければ -1)、変わるか change[r, k]、守るか same[r, k]。"""
    R = len(V["readings"]); K = 2 + max((len(v) for v in V["spell"].values()), default=0)
    cand = -np.ones((R, K), np.int64); change = np.zeros((R, K), bool); same = np.zeros((R, K), bool)
    n = 0
    for i, r in enumerate(V["readings"]):
        sp = V["spell"].get(r, [])
        for k in range(2 + len(sp)):
            cand[i, k] = n; n += 1
            if k >= 2:
                if sp[k - 2] == big(r): same[i, k] = True
                else: change[i, k] = True
    return cand, change, same, n


def word_tables(V):
    """語ごとの選択肢: cand[r, k](全体の番号、無ければ -1)と、綴りごとの並び(tables())での列 w2s[r, k]。"""
    R = len(V["readings"]); K = 2 + max((len(v) for v in V["words"].values()), default=0)
    cand = -np.ones((R, K), np.int64); w2s = np.zeros((R, K), np.int64); n = 0
    for i, r in enumerate(V["readings"]):
        ws = V["words"].get(r, []); sp = V["spell"].get(r, [])
        for k in range(2 + len(ws)):
            cand[i, k] = n; n += 1
            w2s[i, k] = k if k < 2 else 2 + sp.index(ws[k - 2][1])
    return cand, w2s, n


def make(V, arch="bag", bits=16, dim=32, hid=256, out=32, ch=96, wordcls=False, wbits=0, wc=6, wdrop=0.1, wfar=False):
    import torch, torch.nn as nn
    cand, change, same, ncls = tables(V)
    KS = cand.shape[1]; WFAR = 2 * (CTX + CTX - 1)
    if wordcls: cand, w2s, ncls = word_tables(V)
    NC = len(V["chars"]) + 2; NR = len(V["readings"])

    class Bag(nn.Module):
        def __init__(s):
            super().__init__()
            s.B = 1 << bits
            s.emb = nn.Embedding(s.B + 1, dim, padding_idx=s.B); nn.init.normal_(s.emb.weight, std=0.1)
            s.remb = nn.Embedding(NR, 32)
            s.mlp = nn.Sequential(nn.Linear(dim * 6 + 32, hid), nn.ReLU(), nn.Dropout(0.1), nn.Linear(hid, out))

        def grams(s, X, tag, n_uni, n_bi, n_tri, positional):
            """X: (B, CTX) 近い字から。→ (B, F) のハッシュ番号と、有効かどうか。32 ビットの演算(JS でも同じ値になる)。"""
            import torch
            x = X.long(); fs = []; ms = []; M = 0xFFFFFFFF

            def h(a, b, c, kind, n):
                pos = torch.arange(1, n + 1) if positional else torch.zeros(n, dtype=torch.long)
                v = (a * 1000003 + b * 998244353 + c * 19260817 + (tag * 97 + kind * 13 + pos) * 7919) & M
                v = v ^ (v >> 15); v = (v * 0x2C1B3C6D) & M; v = v ^ (v >> 12)
                return v                                   # 32 ビットのまま返す(表の番号は呼ぶ側で下位ビットを取る)
            if n_uni: a = x[:, :n_uni]; fs.append(h(a, 0, 0, 1, n_uni)); ms.append(a > 0)
            if n_bi: a = x[:, :n_bi]; b = x[:, 1:n_bi + 1]; fs.append(h(a, b, 0, 2, n_bi)); ms.append(b > 0)
            if n_tri: a = x[:, :n_tri]; b = x[:, 1:n_tri + 1]; c = x[:, 2:n_tri + 2]; fs.append(h(a, b, c, 3, n_tri)); ms.append(c > 0)
            return torch.cat(fs, 1), torch.cat(ms, 1)

        def encode(s, L, R, rd):
            import torch
            # 境目のすぐ隣(位置つき) / 近く(10 字、左右別) / 全体(32 字ずつ、左右を区別しない 1 字と 2 字の並び)
            groups = [s.grams(L, 1, 4, 3, 2, True), s.grams(R, 2, 4, 3, 2, True), s.grams(L, 3, 10, 9, 8, False), s.grams(R, 4, 10, 9, 8, False),
                      s.grams(L, 5, CTX, CTX - 1, 0, False), s.grams(R, 5, CTX, CTX - 1, 0, False)]
            parts = []
            for k, (f, m) in enumerate(groups):
                v = nn.functional.embedding_bag(torch.where(m, f & (s.B - 1), s.B), s.emb.weight, mode="sum", padding_idx=s.B)   # 無効な所は詰め物の行
                if k >= 2: v = v / m.sum(1, keepdim=True).clamp(min=1)
                parts.append(v)
            s.feats = (torch.cat([f for f, _ in groups], 1), torch.cat([m for _, m in groups], 1))     # 読みごとの重み(wide)用
            return s.mlp(torch.cat(parts + [s.remb(rd)], 1))

    class CNN(nn.Module):
        def __init__(s):
            super().__init__()
            s.cemb = nn.Embedding(NC, 64, padding_idx=0); s.remb = nn.Embedding(NR, 64); s.pos = nn.Embedding(2 * CTX + 1, 64)
            s.inp = nn.Conv1d(64, ch, 1)
            s.convs = nn.ModuleList([nn.Conv1d(ch, ch, 3, padding=d, dilation=d) for d in (1, 2, 4, 1, 2, 4)])
            s.norms = nn.ModuleList([nn.LayerNorm(ch) for _ in s.convs])
            s.mlp = nn.Sequential(nn.Linear(ch * 2, hid), nn.ReLU(), nn.Dropout(0.1), nn.Linear(hid, out))

        def encode(s, L, R, rd):
            import torch
            x = torch.cat([s.cemb(L.long().flip(1)), s.remb(rd).unsqueeze(1), s.cemb(R.long())], 1)
            x = x + s.pos.weight.unsqueeze(0)
            x = s.inp(x.transpose(1, 2))
            for conv, norm in zip(s.convs, s.norms):
                x = x + torch.relu(norm(conv(x).transpose(1, 2)).transpose(1, 2))
            return s.mlp(torch.cat([x[:, :, CTX], x.max(2).values], 1))

    class Net(nn.Module):
        def __init__(s):
            super().__init__()
            s.enc = Bag() if arch == "bag" else CNN()
            s.cls = nn.Embedding(ncls, out); nn.init.normal_(s.cls.weight, std=0.05)
            s.bias = nn.Embedding(ncls, 1); nn.init.zeros_(s.bias.weight)
            s.register_buffer("cand", torch.from_numpy(cand)); s.register_buffer("change", torch.from_numpy(change)); s.register_buffer("same", torch.from_numpy(same))
            s.wordcls = wordcls; s.KS = KS
            if wordcls: s.register_buffer("w2s", torch.from_numpy(w2s))
            # 読みごとの重み: (読み × 前後の字の並び) のハッシュ → 選択肢の先頭 wc 個への加点。
            # 「揺れ」が じしん の ぢしん に効く、のような読みに固有の手がかりを、共用の小さなベクトルを通さずに覚える。
            s.WB = (1 << wbits) if wbits else 0; s.WC = min(wc, cand.shape[1])
            if s.WB: s.wide = nn.Embedding(s.WB + 1, s.WC, padding_idx=s.WB); nn.init.zeros_(s.wide.weight)

        def wide_logits(s, rd):
            F, Mk = s.enc.feats; M = 0xFFFFFFFF
            if wfar: F = F[:, -WFAR:]; Mk = Mk[:, -WFAR:]          # 全体(前後 32 字ずつ)の 1 字・2 字の並びだけ(位置を見ない手がかり)
            w = F ^ ((rd.unsqueeze(1) * 0x9E3779B1) & M)
            w = (w * 0x85EBCA6B) & M; w = w ^ (w >> 13); w = (w * 0xC2B2AE35) & M; w = w ^ (w >> 16)
            if s.training and wdrop: Mk = Mk & (torch.rand(Mk.shape) >= wdrop)
            return nn.functional.embedding_bag(torch.where(Mk, w & (s.WB - 1), s.WB), s.wide.weight, mode="sum", padding_idx=s.WB)

        def probs(s, L, R, rd):
            """綴りごとの確率(語ごとの選択肢なら、同じ綴りの語を足し合わせる)。"""
            p = torch.softmax(s(L, R, rd), 1)
            if not s.wordcls: return p
            return torch.zeros(p.shape[0], s.KS).scatter_add_(1, s.w2s[rd], p)

        def forward(s, L, R, rd):
            h = s.enc.encode(L, R, rd)
            c = s.cand[rd]; ok = c >= 0; c = c.clamp(min=0)
            lg = (s.cls(c) * h.unsqueeze(1)).sum(-1) + s.bias(c).squeeze(-1)
            if s.WB: lg = torch.cat([lg[:, :s.WC] + s.wide_logits(rd), lg[:, s.WC:]], 1)
            return lg.masked_fill(~ok, -1e9)
    import torch
    return Net()


def load(path):
    import torch
    ck = torch.load(path, weights_only=False)
    net = make(ck["V"], **ck["cfg"]); net.load_state_dict(ck["state"]); net.eval()
    return net, ck["V"]


def predict(nets, D, idx=None, bs=4096):
    import torch
    n = len(D["rd"]) if idx is None else len(idx); out = None
    with torch.no_grad():
        for a in range(0, n, bs):
            sl = slice(a, a + bs) if idx is None else idx[a:a + bs]
            L = torch.from_numpy(D["L"][sl].astype(np.int64)); R = torch.from_numpy(D["R"][sl].astype(np.int64)); rd = torch.from_numpy(D["rd"][sl].astype(np.int64))
            p = sum(net.probs(L, R, rd) for net in nets) / len(nets)
            if out is None: out = np.zeros((n, p.shape[1]), np.float32)
            out[a:a + len(p)] = p.numpy()
    return out


def report(P, D, V, taus=(0.5, 0.8, 0.9, 0.95, 0.98), show=0, words=None):
    """調整用の例での成績。P: (例, 選択肢) の確率。"""
    cand, change, same, _ = tables(V)
    rd, y, kind, mode = D["rd"], D["y"].astype(np.int64), D["kind"], D["mode"]
    ch = change[rd]                                   # (例, 選択肢) その選択肢は綴りを変えるか
    top = P.argmax(1); n = np.arange(len(P))
    # 綴りごとの確率のうち、変える選択肢でいちばん高いもの
    Pc = np.where(ch, P, 0); best = Pc.argmax(1); pb = Pc[n, best]
    isP = kind == 2
    gold_change = isP & (y >= 2) & ch[n, np.clip(y, 0, None)]
    namb = np.array([len(V["spell"].get(r, [])) for r in V["readings"]])[rd] >= 2
    for name, sel in (("語(全部)", isP & (y >= 2)), ("語(綴りの割れる読み)", isP & (y >= 2) & namb)):
        print(f"{name}: {int(sel.sum())} 例、いちばん高い選択肢が正しい {100 * (top[sel] == y[sel]).mean():.2f}%")
    print("  しきい値・書き換え方: 正しく変えた / 誤って変えた(語) / 変えるべきを逃した | 語でない所を変えた | 別の語を変えた | 答えの分からない仮名の語を変えた")
    names = {0: "その語だけ仮名", 1: "半分仮名", 2: "全部仮名", 3: "もとから仮名の語(原文)", 5: "もとから仮名の語(全部仮名)", 6: "旧仮名の作品の底本の綴り"}
    for t in taus:
        fire = pb >= t
        ok = fire & gold_change & (best == y)
        bad = fire & isP & ~ok
        miss = gold_change & ~ok
        for m, nm in names.items():
            s = mode == m
            print(f"  τ{t} {nm}: 正 {int((ok & s).sum())} 誤 {int((bad & s).sum())} 逃 {int((miss & s).sum())} | 語でない所 {int((fire & (kind == 0) & s).sum())}/{int(((kind == 0) & s).sum())}"
                  f" | 別の語 {int((fire & (kind == 1) & s).sum())}/{int(((kind == 1) & s).sum())} | 不明 {int((fire & (kind == 3) & s).sum())}/{int(((kind == 3) & s).sum())}")
    if show and words:
        t = 0.9; fire = pb >= t
        for title, sel in (("誤って変えた語", fire & isP & ~(gold_change & (best == y)) & (mode < 3)), ("もとから仮名の語を誤って変えた(原文)", fire & (kind != 0) & ~(gold_change & (best == y)) & (mode == 3)),
                           ("語でない所を変えた(原文)", fire & (kind == 0) & (mode == 0)), ("逃した(綴りの割れる読み)", gold_change & ~fire & namb & (mode == 0))):
            c = collections.Counter()
            for k in np.nonzero(sel)[0]:
                r = V["readings"][rd[k]]; sp = V["spell"].get(r, [])
                c[f"{r}→{sp[best[k] - 2]}({words[k][0]} {words[k][1]})"] += 1
            print(f"-- {title} {int(sel.sum())}: " + "  ".join(f"{k} {v}" for k, v in c.most_common(show)))


def train(args):
    import torch
    opt = {"--arch": "bag", "--dev": None, "--epochs": 3, "--bits": 16, "--dim": 32, "--hid": 256, "--out": 32, "--ch": 96, "--lr": 2e-3, "--bs": 2048, "--seed": 0, "--negw": 1.0, "--max": 0, "--wordcls": 0, "--wbits": 0, "--wc": 6, "--nofix": 0, "--wfar": 0, "--wdrop": 0.1}
    for k in list(opt):
        if k in args:
            i = args.index(k); v = args[i + 1]; del args[i:i + 2]
            opt[k] = v if k in ("--arch", "--dev") else (float(v) if k in ("--lr", "--negw", "--wdrop") else int(v))
    D = load_data(args[0]); V = json.load(open(args[0].replace(".npz", "") + ".vocab.json", encoding="utf-8"))
    torch.manual_seed(opt["--seed"]); np.random.seed(opt["--seed"])
    cfg = {"arch": opt["--arch"], "bits": opt["--bits"], "dim": opt["--dim"], "hid": opt["--hid"], "out": opt["--out"], "ch": opt["--ch"], "wordcls": bool(opt["--wordcls"]), "wbits": opt["--wbits"], "wc": opt["--wc"], "wdrop": opt["--wdrop"], "wfar": bool(opt["--wfar"])}
    if not opt["--nofix"]: print("直した例", relabel(D, V), flush=True)
    Y = D["yw"] if cfg["wordcls"] else D["y"]
    net = make(V, **cfg)
    print("重み", sum(p.numel() for p in net.parameters()), cfg, flush=True)
    idx = np.nonzero(D["y"] >= 0)[0]
    if opt["--max"]: idx = np.random.permutation(idx)[:opt["--max"]]
    sparse = [p for m in net.modules() if isinstance(m, torch.nn.Embedding) and m.sparse for p in m.parameters()]
    ids = {id(p) for p in sparse}
    ads = [torch.optim.Adam([p for p in net.parameters() if id(p) not in ids], lr=opt["--lr"])]
    if sparse: ads.append(torch.optim.SparseAdam(sparse, lr=opt["--lr"]))
    steps = opt["--epochs"] * (len(idx) // opt["--bs"])
    scheds = [torch.optim.lr_scheduler.OneCycleLR(a, max_lr=opt["--lr"], total_steps=steps, pct_start=0.05, cycle_momentum=False) for a in ads]
    dev = load_data(opt["--dev"]) if opt["--dev"] else None
    if dev is not None and not opt["--nofix"]: relabel(dev, V)
    w = torch.tensor([opt["--negw"], 1.0, 1.0])
    t0 = time.time(); step = 0
    for ep in range(opt["--epochs"]):
        net.train(); perm = np.random.permutation(idx); tot = 0.0; cnt = 0
        for a in range(0, len(perm) - opt["--bs"] + 1, opt["--bs"]):
            b = np.sort(perm[a:a + opt["--bs"]])
            L = torch.from_numpy(D["L"][b].astype(np.int64)); R = torch.from_numpy(D["R"][b].astype(np.int64)); rd = torch.from_numpy(D["rd"][b].astype(np.int64)); y = torch.from_numpy(Y[b].astype(np.int64))
            loss = torch.nn.functional.cross_entropy(net(L, R, rd), y, reduction="none")
            loss = (loss * w[y.clamp(max=2)]).mean()
            for a in ads: a.zero_grad()
            loss.backward()
            for a in ads: a.step()
            for sc in scheds: sc.step()
            step += 1
            tot += loss.item(); cnt += 1
            if cnt % 500 == 0: print(f"  ep {ep} {cnt}/{len(perm) // opt['--bs']} loss {tot / cnt:.4f} {time.time() - t0:.0f}s", flush=True)
        torch.save({"V": V, "cfg": cfg, "state": net.state_dict()}, args[1])
        if dev is not None:
            net.eval(); report(predict([net], dev), dev, V, taus=(0.9, 0.95)); sys.stdout.flush()
    print(f"{args[1]} {time.time() - t0:.0f}s")


def evaluate(args):
    show = 0
    if "--show" in args: i = args.index("--show"); show = int(args[i + 1]); del args[i:i + 2]
    nets = [load(p) for p in args[0].split(",")]; V = nets[0][1]
    D = dict(np.load(args[1]))
    words = json.load(open(args[1].replace(".npz", "") + ".words.json", encoding="utf-8")) if show else None
    report(predict([n for n, _ in nets], D), D, V, show=show, words=words)


def export(args):
    """ブラウザ用(src/engine/sense.js が読む)。重みは 8 ビットに量子化する。
    OUT が .js で終われば 1 つの JS ファイル(base64。試し用)、そうでなければ OUT.json(表と配列の目録)と OUT.bin(配列)を書く。
    拡張機能には後者を入れる(5 MB を超える JS ファイルは AMO の検査を通らない)。"""
    import base64, torch, synth
    tau, keep = 0.9, 0.9
    if "--tau" in args: i = args.index("--tau"); tau = float(args[i + 1]); del args[i:i + 2]
    if "--keep" in args: i = args.index("--keep"); keep = float(args[i + 1]); del args[i:i + 2]
    known = None
    if "--words" in args:
        i = args.index("--words"); known = collections.defaultdict(set)
        for k, h in json.load(open(args[i + 1], encoding="utf-8"))["words"].items(): known[k.split("\t")[1]].add(h)
        words = json.load(open(args[i + 1], encoding="utf-8"))["words"]; del args[i:i + 2]
    ck = torch.load(args[0], weights_only=False); V, cfg, st = ck["V"], ck["cfg"], ck["state"]
    assert cfg["arch"] == "bag" and not cfg["wordcls"]

    def q8(t):
        a = t.detach().numpy().astype(np.float32); q = float(np.abs(a).max()) / 127 or 1.0
        return {"q": q, "s": list(a.shape), "d": base64.b64encode(np.clip(np.round(a / q), -127, 127).astype(np.int8).tobytes()).decode()}

    def f32(t): return {"f": base64.b64encode(t.detach().numpy().astype("<f4").tobytes()).decode()}
    B = 1 << cfg["bits"]; dropped = 0

    def shown(r, h):
        """実行時に使う綴り。旧仮名の本文からだけ覚えた綴りのうち、語の表(--words)に無いものは - にして使わない(いちをう・たゑ)。"""
        nonlocal dropped
        h = SPELL_FIX.get((r, h), h)
        if known is None or h == big(r) or h in known[r]: return h
        dropped += 1
        return "-"
    obj = {"ctx": CTX, "bits": cfg["bits"], "dim": cfg["dim"], "tau": tau, "keep": keep,
           "chars": "".join(V["chars"]),
           # 読み \t 綴り…(綴りの無い読みは出さない。番号は V["readings"] の順のまま必要なので、行の頭に番号を書く)
           "readings": "\n".join(f"{i}\t{r}\t" + "\t".join(shown(r, h) for h in V["spell"][r]) for i, r in enumerate(V["readings"]) if V["spell"].get(r)),
           "emb": q8(st["enc.emb.weight"][:B]), "remb": q8(st["enc.remb.weight"]),
           "l1w": q8(st["enc.mlp.0.weight"].T), "l1b": f32(st["enc.mlp.0.bias"]), "l2w": q8(st["enc.mlp.3.weight"].T), "l2b": f32(st["enc.mlp.3.bias"]),
           "cls": q8(st["cls.weight"]), "bias": f32(st["bias.weight"].squeeze(1)),
           # 読みごとの選択肢の先頭の番号(読みの番号順に 2 + 綴りの数 ずつ並ぶ)
           "ncls": [2 + len(V["spell"].get(r, [])) for r in V["readings"]]}
    if known is not None: print("語の表に無いので使わない綴り", dropped)
    if cfg["wbits"]:
        obj["wbits"] = cfg["wbits"]; obj["wc"] = int(st["wide.weight"].shape[1]); obj["wide"] = q8(st["wide.weight"][:1 << cfg["wbits"]])
        if cfg.get("wfar"): obj["wfar"] = 1
    if not args[1].endswith(".js"):
        import base64 as b64
        blob = bytearray(); arrays = {}
        for k in list(obj):
            v = obj[k]
            if not isinstance(v, dict): continue
            raw = b64.b64decode(v["d"] if "d" in v else v["f"])
            arrays[k] = {"o": len(blob), "n": len(raw), **({"q": v["q"], "s": v["s"]} if "d" in v else {"f": 1})}
            blob += raw; blob += b"\0" * (-len(blob) % 4)
            del obj[k]
        obj["arrays"] = arrays
        obj["note"] = "自動生成(train/sensemodel.py export)。同じ読みの語を見分けるモデルの表と、重み(同じ名前の .bin)の目録。出典は NOTICE 参照"
        json.dump(obj, open(args[1] + ".json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        open(args[1] + ".bin", "wb").write(bytes(blob))
        print(args[1] + ".json", os.path.getsize(args[1] + ".json"), "バイト ", args[1] + ".bin", len(blob), "バイト  読み", obj["readings"].count("\n") + 1)
        return
    with open(args[1], "w", encoding="utf-8") as f:
        f.write("// ★自動生成★ train/sensemodel.py export が作る。手で編集しない。\n")
        f.write("// 同じ読みの語を見分けるモデルの重み(sense.js が使う)。学習: 青空文庫の本文とウィキペディア日本語版の本文(NOTICE 参照)\n")
        f.write('"use strict";\n(globalThis.SK = globalThis.SK || {}).SENSE_MODEL = ' + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(args[1], os.path.getsize(args[1]), "バイト  読み", obj["readings"].count("\n") + 1)


def names(args):
    out, words, ip, vocab = args; J = lambda p: json.load(open(p, encoding="utf-8")); m = J(out + ".json"); nm, off, proper = name_guard(J(vocab), J(words)["words"], J(ip)); L, k = [], 0
    for l in m["readings"].split("\n"):
        f = l.split("\t"); g = f[:2] + ["-" if (f[1], h) in off else h for h in f[2:]]; k += g != f; L.append("\t".join(g))
    m["readings"] = "\n".join(L); m["names"] = " ".join(nm); m["proper"] = " ".join(proper); json.dump(m, open(out + ".json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("名前と紛れる読み", len(nm), "名前だけの読み", len(proper), "使はない綴りのある読み", k)


def apply(args):
    """文ごとに、表の読みに一致する所を全部採点して、確信の高いものだけ書き出す(重なりは確率の高い方)。"""
    import torch, synth
    tau, keep = 0.5, 0.5                     # ここでは低めに書き出し、重ねる側(sense-hook.cjs の SK_SENSE_TAU / SK_SENSE_KEEP)で絞る
    anylen = "--len" in args                 # 長さの変わる綴り(かじ → くわじ)も書き出す
    if anylen: args.remove("--len")
    if "--tau" in args: i = args.index("--tau"); tau = float(args[i + 1]); del args[i:i + 2]
    if "--keep" in args: i = args.index("--keep"); keep = float(args[i + 1]); del args[i:i + 2]
    nets = [load(p) for p in args[0].split(",")]; V = nets[0][1]
    cand, change, same, _ = tables(V)
    cid = {c: i + 2 for i, c in enumerate(V["chars"])}; rid = {r: i for i, r in enumerate(V["readings"])}
    maxlen = max(len(r) for r in rid)
    lines = [l.rstrip("\n") for l in open(args[1], encoding="utf-8")]
    lines = [json.loads(l) if l.startswith('"') else l for l in lines]
    spans = []
    for li, text in enumerate(lines):
        for m in HIRA.finditer(text):
            a, b = m.span()
            for i in range(a, b - 1):
                for n in range(2, min(maxlen, b - i) + 1):
                    r = rid.get(text[i:i + n])
                    if r is not None and len(V["spell"].get(text[i:i + n], [])) > 0: spans.append((li, i, n, r))
    N = len(spans)
    L = np.zeros((N, CTX), np.uint16); R = np.zeros((N, CTX), np.uint16); rd = np.zeros(N, np.int32)
    for k, (li, i, n, r) in enumerate(spans):
        t = lines[li]
        for j, c in enumerate(reversed(t[max(0, i - CTX):i])): L[k, j] = cid.get(c, 1)
        for j, c in enumerate(t[i + n:i + n + CTX]): R[k, j] = cid.get(c, 1)
        rd[k] = r
    P = predict([n for n, _ in nets], {"L": L, "R": R, "rd": rd}) if N else np.zeros((0, 3), np.float32)
    per = collections.defaultdict(list)
    for k, (li, i, n, r) in enumerate(spans):
        p = P[k]; kbest = int(p[2:].argmax()) + 2 if p.shape[0] > 2 else 0
        if kbest < 2 or cand[r, kbest] < 0: continue
        sp = V["spell"][V["readings"][r]][kbest - 2]
        pw = float(p[2:].sum())                                   # 表のどれかの語である確率
        if change[r, kbest] and p[kbest] >= tau and (anylen or len(sp) == n): per[li].append((float(p[kbest]), i, n, sp, "c"))
        elif same[r, kbest] and p[kbest] >= keep: per[li].append((float(p[kbest]), i, n, "", "s"))
        elif pw >= max(keep, 0.8): per[li].append((pw, i, n, "", "w"))
    with open(args[2], "w", encoding="utf-8") as f:
        for li, text in enumerate(lines):
            used = [False] * len(text); res = []
            for p, i, n, sp, kd in sorted(per.get(li, ()), reverse=True):
                if any(used[i:i + n]): continue
                for j in range(i, i + n): used[j] = True
                res.append([i, n, sp, round(p, 4), kd])
            f.write(json.dumps({"t": text, "d": sorted(res)}, ensure_ascii=False) + "\n")
    print(args[2], len(lines), "行  候補", N, " 決めた所", sum(1 for v in per.values() for _ in v))


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "prep": prep(sys.argv[2:])
    elif cmd == "train": train(sys.argv[2:])
    elif cmd == "eval": evaluate(sys.argv[2:])
    elif cmd == "apply": apply(sys.argv[2:])
    elif cmd == "export": export(sys.argv[2:])
    elif cmd == "names": names(sys.argv[2:])
    else: sys.exit(__doc__)
