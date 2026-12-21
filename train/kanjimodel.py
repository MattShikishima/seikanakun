#!/usr/bin/env python3
"""kanjimodel.py — 旧字体が文脈で決まる漢字(弁 → 辨・辯・瓣、予 → 豫 か 予 のまま …)の小さな分類器。

  python3 train/kanjimodel.py survey TABLE.json WORKS.tsv DATA.jsonl...          # どの字が文脈で決まるかを調べる
  python3 train/kanjimodel.py train  TABLE.json WORKS.tsv OUT.pt --kanji 弁予余… DATA.jsonl... [--all] [--seed N]
  python3 train/kanjimodel.py export OUT.js MODEL.pt[,MODEL.pt…] [--tau 0.9] [--tau-of 予余=0.5]
  python3 train/kanjimodel.py held   WORKS.tsv OUT.jsonl DATA.jsonl...           # 評価用の著者の行(train/eval-kyuji.cjs へ)

  DATA.jsonl は train/kyuji.py data の出力({"w","m","o"}: m = 新字体・新仮名の行、o = 元の漢字)。
  候補 = m の中の対象の漢字。クラス 0 = 新字体のまま、k = その字の k 番目の旧字体。
  特徴は前後 W 字の文字だけ(文字の埋め込み → MLP)。仮名遣いのモデル(winmodel.py)と同じ作りを小さくしたもの。

  ラベルの掃除: 旧字の本文でも、底本や入力の都合で新字体のまま(糸・灯・並)のことがある。ある字について
  旧字体を 1 度も使わない作品は、その字を書き分けていないと見て、その字の例を全部捨てる。
  評価は著者で分ける(--all を付けない時、著者の 1/5 を学習に使わず、そこで測る)。
"""
import collections, json, os, sys, zlib
import numpy as np

W = 8
NW = 2 * W + 1
PAD, UNK = 0, 1


def read(paths):
    for p in paths:
        with open(p, encoding="utf-8") as f:
            for l in f:
                if l.strip(): yield json.loads(l)


def authors(path):
    a = {}
    for l in open(path, encoding="utf-8"):
        f = l.rstrip("\n").split("\t")
        if len(f) >= 2: a[f[0]] = f[1]
    return a


def fold(author): return zlib.crc32(author.encode("utf-8")) % 5


def collect(paths, cls, auth, min_old=2):
    """候補を集める → [(作品, 著者, 行, 位置, クラス)]。cls = {新字体: [旧字体…]}。"""
    lines = []; cand = []
    per = collections.defaultdict(lambda: collections.Counter())       # (作品, 字) → {クラス: 件数}
    for d in read(paths):
        m, o = d["m"], d["o"]
        if len(m) != len(o): continue
        hit = [i for i, c in enumerate(m) if c in cls]
        if not hit: continue
        li = len(lines); lines.append(m)
        for i in hit:
            olds = cls[m[i]]
            y = 0 if o[i] == m[i] else (olds.index(o[i]) + 1 if o[i] in olds else -1)
            if y < 0: continue
            cand.append((d["w"], li, i, y)); per[(d["w"], m[i])][y] += 1
    keep = []
    for w, li, i, y in cand:
        c = per[(w, lines[li][i])]
        if sum(n for k, n in c.items() if k > 0) < min_old: continue        # この作品はこの字を書き分けていない
        keep.append((w, auth.get(w, "?"), li, i, y))
    return lines, keep


def build_vocab(lines, min_count=20):
    cc = collections.Counter()
    for l in lines: cc.update(l)
    return [c for c, n in cc.most_common() if n >= min_count]


def featurize(lines, cand, cid):
    X = np.zeros((len(cand), NW), dtype=np.int32)
    for r, (w, a, li, i, y) in enumerate(cand):
        l = lines[li]
        for k in range(NW):
            p = i - W + k
            if 0 <= p < len(l): X[r, k] = cid.get(l[p], UNK)
    return X


def make_net(nchar, ncls, emb=24, hidden=(128, 64)):
    import torch, torch.nn as nn

    class Net(nn.Module):
        def __init__(s):
            super().__init__()
            s.ce = nn.Embedding(nchar, emb, padding_idx=0)
            dims = [NW * emb] + list(hidden)
            s.layers = nn.ModuleList([nn.Linear(dims[k], dims[k + 1]) for k in range(len(hidden))])
            s.out = nn.Linear(dims[-1], ncls)
            s.drop = nn.Dropout(0.2)

        def forward(s, x):
            h = s.ce(x).flatten(1)
            for l in s.layers: h = s.drop(torch.relu(l(h)))
            return s.out(h)
    return Net()


def fit(X, Y, LEG, nchar, ncls, epochs=12, seed=0, wd=1e-4):
    import torch
    torch.manual_seed(seed); np.random.seed(seed)
    net = make_net(nchar, ncls)
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=wd)
    Xt, Yt, Lt = torch.from_numpy(X).long(), torch.from_numpy(Y).long(), torch.from_numpy(LEG)
    n = len(Y); steps = epochs * ((n + 255) // 256)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=2e-3, total_steps=steps)
    for ep in range(epochs):
        net.train(); perm = torch.randperm(n)
        for b in range(0, n, 256):
            ix = perm[b:b + 256]
            xb = Xt[ix]
            # 文字を少し落として(UNK にして)、特定の 1 字に頼り過ぎないようにする
            drop = (torch.rand(xb.shape) < 0.05) & (torch.arange(NW) != W)
            xb = torch.where(drop, torch.full_like(xb, UNK), xb)
            loss = torch.nn.functional.cross_entropy(net(xb) + Lt[ix], Yt[ix])
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
    return net


def predict(nets, X, LEG):
    import torch
    out = 0
    with torch.no_grad():
        for net in nets:
            net.eval()
            out = out + torch.softmax(net(torch.from_numpy(X).long()) + torch.from_numpy(LEG), dim=1)
    return (out / len(nets)).numpy()


def legal(cand, lines, cls, ncls):
    L = np.full((len(cand), ncls), -1e9, dtype=np.float32)
    for r, (w, a, li, i, y) in enumerate(cand): L[r, :len(cls[lines[li][i]]) + 1] = 0
    return L


def report(cand, lines, P, cls, taus=(0.5, 0.8, 0.9, 0.95, 0.98)):
    """字ごとに: 候補数、旧字体にする割合、しきい値ごとの「変えた数 / うち正しい割合 / 変えるべき数に対する割合」。"""
    by = collections.defaultdict(list)
    for r, c in enumerate(cand): by[lines[c[2]][c[3]]].append(r)
    rows = []
    for ch, rs in sorted(by.items(), key=lambda x: -len(x[1])):
        y = np.array([cand[r][4] for r in rs]); p = P[rs]
        best = p[:, 1:].argmax(1) + 1; conf = p[np.arange(len(rs)), best]
        s = f"{ch} 候補 {len(rs):5d} 旧字体 {100 * (y > 0).mean():5.1f}%"
        for t in taus:
            ch_ = conf >= t
            ok = (best == y) & ch_
            s += f" | τ{t}: {ch_.sum():5d} {100 * ok.sum() / max(1, ch_.sum()):5.1f}% 再現 {100 * ok.sum() / max(1, (y > 0).sum()):5.1f}%"
        rows.append(s)
    return "\n".join(rows)


def main():
    a = sys.argv[1:]
    mode = a[0]
    opts = {"--kanji": None, "--seed": "0", "--tau": "0.9", "--epochs": "12", "--min-old": "2", "--tau-of": None}
    flags = set()
    rest = []
    k = 1
    while k < len(a):
        if a[k] in opts: opts[a[k]] = a[k + 1]; k += 2
        elif a[k].startswith("--"): flags.add(a[k]); k += 1
        else: rest.append(a[k]); k += 1
    if mode == "export":
        tau_of = {}
        for part in (opts["--tau-of"] or "").split(","):       # 例 --tau-of 予余=0.5
            if "=" in part:
                for ch in part.split("=")[0]: tau_of[ch] = float(part.split("=")[1])
        return export(rest[0], rest[1].split(","), float(opts["--tau"]), tau_of)
    if mode == "held":                                        # 評価用の著者(学習に使わない 1/5)の行だけを書き出す
        auth = authors(rest[0]); n = 0
        with open(rest[1], "w", encoding="utf-8") as out:
            for d in read(rest[2:]):
                if fold(auth.get(d["w"], d["w"])) == 0: out.write(json.dumps(d, ensure_ascii=False) + "\n"); n += 1
        print(n, "lines"); return
    tab = json.load(open(rest[0], encoding="utf-8")); auth = authors(rest[1])
    if mode == "survey":
        # 表の字のうち、旧字の本文で新字体のままのことがある字を全部対象にして、著者を分けて測る
        cls = {n: [o] for n, o in tab["one"].items() if tab["usage"][n][1] >= 40 and tab["usage"][n][0] >= 40}
        cls.update({n: list(v) for n, v in tab["multi"].items()})
        paths = rest[2:]
    else:
        out = rest[2]; paths = rest[3:]
        cls = {}
        for ch in opts["--kanji"]:
            cls[ch] = list(tab["multi"][ch]) if ch in tab["multi"] else [tab["one"][ch]]
    lines, cand = collect(paths, cls, auth, int(opts["--min-old"]))
    ncls = max(len(v) for v in cls.values()) + 1
    vocab = build_vocab(lines)
    cid = {c: k + 2 for k, c in enumerate(vocab)}
    X = featurize(lines, cand, cid); Y = np.array([c[4] for c in cand], dtype=np.int64); LEG = legal(cand, lines, cls, ncls)
    held = np.array([fold(c[1]) == 0 for c in cand])
    print(f"候補 {len(cand)} (うち評価用の著者 {held.sum()}), 字 {len(cls)}, 文字の種類 {len(vocab)}, クラス {ncls}", flush=True)
    tr = ~held if "--all" not in flags else np.ones(len(cand), dtype=bool)
    net = fit(X[tr], Y[tr], LEG[tr], len(vocab) + 2, ncls, int(opts["--epochs"]), int(opts["--seed"]))
    if "--all" not in flags or mode == "survey":
        P = predict([net], X[held], LEG[held])
        hc = [c for c, h in zip(cand, held) if h]
        print(report(hc, lines, P, cls))
        if "--errors" in flags:
            for r, c in enumerate(hc):
                p = P[r]; b = int(p[1:].argmax()) + 1
                if p[b] >= 0.9 and b != c[4]:
                    l = lines[c[2]]; i = c[3]
                    print(f"  誤 {l[max(0, i - 10):i]}【{l[i]}→{cls[l[i]][b - 1]} 正しくは {cls[l[i]][c[4] - 1] if c[4] else 'そのまま'}】{l[i + 1:i + 11]}  p={p[b]:.2f}")
    if mode == "train":
        import torch
        torch.save({"state": net.state_dict(), "vocab": vocab, "cls": cls, "ncls": ncls, "W": W}, out)
        print("saved", out)


def export(out, paths, tau, tau_of=None):
    import torch, base64
    nets = []; meta = None
    for p in paths:
        ck = torch.load(p, map_location="cpu"); sd = ck["state"]
        if meta is None: meta = ck
        assert ck["vocab"] == meta["vocab"] and ck["cls"] == meta["cls"]

        def q8(t):
            a = t.numpy().astype(np.float32); s = float(np.abs(a).max()) / 127 or 1.0
            return {"s": list(a.shape), "q": s, "d": base64.b64encode(np.clip(np.round(a / s), -127, 127).astype(np.int8).tobytes()).decode()}

        def f32(t): return {"f": base64.b64encode(t.numpy().astype("<f4").tobytes()).decode()}
        layers = []
        ks = sorted({k.split(".")[1] for k in sd if k.startswith("layers.")}, key=int)
        for k in ks: layers.append({"w": q8(sd[f"layers.{k}.weight"].t().contiguous()), "b": f32(sd[f"layers.{k}.bias"])})
        layers.append({"w": q8(sd["out.weight"].t().contiguous()), "b": f32(sd["out.bias"])})
        nets.append({"ce": q8(sd["ce.weight"]), "layers": layers})
    # tauOf: 字ごとのしきい値(無い字は tau)。予・余 は 1 字だけの語(一人称)をエンジンが先に除くので、低くてよい
    obj = {"W": meta["W"], "tau": tau, "tauOf": tau_of or {}, "chars": "".join(meta["vocab"]), "cls": meta["cls"], "nets": nets}
    with open(out, "w", encoding="utf-8") as f:
        f.write("// kyuji-model.js — 旧字体が文脈で決まる漢字の分類器の重み(train/kanjimodel.py が生成。手で編集しない)\n")
        f.write('"use strict";\n(globalThis.SK = globalThis.SK || {}).KYUJI_MODEL = ' + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main()
