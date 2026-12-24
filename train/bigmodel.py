#!/usr/bin/env python3
"""bigmodel.py — 語の見分け用の大きなモデル: 事前学習した ModernBERT-ja(sbintuitions、MIT)を、sensedata.py の例で学習し直す。
取り込めるファイル(.skm)にするのは bertexport.py。小さいモデルの学び直し(sensetune.py)の先生にもなる。torch・transformers・tokenizers が要る。

  python3 train/bigmodel.py vocab TEXT…                          よく出る字句 24,000 と 1 字の字句だけを残す → MODELS/keep.json
  python3 train/bigmodel.py prep VOCAB.json PRIOR OUT N TSV[.gz]…  例を約 N 個選んで字句にする。PRIOR は sensetune.py prior の出力のフォルダ
  python3 train/bigmodel.py train SIZE DATA OUT.pt [組] [ACC]     1 周学習する(ACC 組ぶんの勾配で 1 回更新)。OUT.pt.ck があれば続きから
  python3 train/bigmodel.py probs OUT.pt KEYS.tsv OUT.probs       左 \\t 仮名 \\t 右 の行ごとに、選択肢の確率を書く

MODELS(環境変数。既定は models)の下に、Hugging Face から取った元のモデルを大きさごとのフォルダ(30m・70m …)で置く。字句の切り分けは 30m のもの。
VOCAB.json は sensemodel.py prep の出力(読みと綴りの表)。選択肢の番号は sensemodel.py と同じで、綴りの割れる読みだけを扱う。
入力: <cls> 左 仮名の語 （<mask>） 右 <sep>。<mask> の所の状態と、選択肢ごとのベクトル(初めは、その綴りの漢字の語の字句の平均)の内積を比べる。"""
import sys, os, json, gzip, glob, time, math, collections, numpy as np

MODELS = os.environ.get("MODELS", "models")
LM, SM, RM = 20, 8, 18; T = 1 + LM + SM + 3 + RM + 1                          # 左・仮名の語・右の字句の数の上限と、全体の長さ


def tokenizer():
    from tokenizers import Tokenizer
    return Tokenizer.from_file(f"{MODELS}/30m/tokenizer.json")


def vocab(args):
    tk = tokenizer(); c = collections.Counter()
    for f in args:
        s = open(f, encoding="utf-8").read(3_000_000)
        for e in tk.encode_batch([s[i:i + 1500] for i in range(0, len(s), 1500)], add_special_tokens=False): c.update(e.ids)
    one = {i for t, i in tk.get_vocab().items() if len(t) == 1 or (t.startswith("<") and t.endswith(">"))}
    keep = {i for i, _ in c.most_common(24000)} | one; json.dump(sorted(keep), open(f"{MODELS}/keep.json", "w"))
    print("字句", len(keep), f"覆ふ割合 {100 * sum(c[i] for i in keep) / sum(c.values()):.2f}%")


def tok():
    """(文の並び → 字句の番号の並び, 特別な字句の番号)。落とした字句は 1 字ずつ(無い字はバイト)に分ける。"""
    tk = tokenizer(); v = tk.get_vocab(); inv = {i: t for t, i in v.items()}; memo = {}
    to = {k: i for i, k in enumerate(json.load(open(f"{MODELS}/keep.json")))}

    def alt(i):
        if i not in memo:
            o = []
            for ch in inv[i]: o += [to[v[ch]]] if v.get(ch) in to else [to[v["<0x%02X>" % b]] for b in ch.encode()]
            memo[i] = o
        return memo[i]

    def enc(S):
        return [[x for i in e.ids for x in ([to[i]] if i in to else alt(i))] for e in tk.encode_batch(S, add_special_tokens=False)]
    return enc, {k: to[v[k]] for k in ("<cls>", "<sep>", "<mask>", "（", "）")}


def pack(enc, sp, rows):
    """rows: (左, 仮名, 右) → 字句, 長さ, <mask> の位置"""
    L, S, R = (enc([r[k] for r in rows]) for k in range(3)); I = np.zeros((len(rows), T), np.uint16); n = np.zeros(len(rows), np.uint8); q = np.zeros(len(rows), np.uint8)
    for k, (l, s, r) in enumerate(zip(L, S, R)):
        a = [sp["<cls>"]] + l[-LM:] + s[:SM] + [sp["（"]]; q[k] = len(a); a += [sp["<mask>"], sp["）"]] + r[:RM] + [sp["<sep>"]]; I[k, :len(a)] = a; n[k] = len(a)
    return I, n, q


def tab(V):
    """綴りの割れる読みの一覧と番号"""
    rs = [r for r in V["readings"] if len(V["spell"].get(r, [])) >= 2]; return rs, {r: i for i, r in enumerate(rs)}


def choice(V, r, h):
    s = V["spell"][r]; return s.index(h) + 2 if h in s else 1


def lines(f):
    for l in (gzip.open if f.endswith(".gz") else open)(f, "rt", encoding="utf-8"): yield l.rstrip("\n").split("\t")


def prep(args):
    """読みごとの数は √(今のウェブの文での出現)に、読みの中の分け方は実際の割合(分からない読みは例の数の √)に寄せる。選んだ割合は used.json に残す。"""
    vf, prior, out, N, *F = args; N = float(N); V = json.load(open(vf)); rs, rid = tab(V); C = collections.defaultdict(collections.Counter); g = np.random.default_rng(100)

    def rows():
        for f in F:
            for p in lines(f):
                if len(p) == 7 and p[2] in rid and p[0] in "NOP": yield p, 0 if p[0] == "N" else 1 if p[0] == "O" else choice(V, p[2], p[4])
    for p, y in rows(): C[p[2]][y] += 1
    real = json.load(open(prior + "/real.json")); tot = json.load(open(prior + "/tot.json")); W = {}
    for r, c in C.items():
        if r in real: w = {k: max(real[r][k] if k < len(real[r]) else 0, .002) ** .7 for k in c}
        else: w = {k: (.5 if k < 2 else 1.) * math.sqrt(n) for k, n in c.items()}
        z = sum(w.values()); a = math.sqrt(min(tot.get(r, 0), 20000) + 30); W[r] = {k: a * v / z for k, v in w.items()}
    lo, hi = 0., 1e4
    for _ in range(50):
        k = (lo + hi) / 2; s = sum(min(C[r][c], k * v) for r in W for c, v in W[r].items()); lo, hi = (k, hi) if s < N else (lo, k)
    P = {(r, c): min(1., k * v / C[r][c]) for r in W for c, v in W[r].items()}; os.makedirs(out, exist_ok=True)
    json.dump({r: {str(c): min(C[r][c], k * v) for c, v in w.items()} for r, w in W.items()}, open(out + "/used.json", "w"), ensure_ascii=False); json.dump(V, open(out + "/vocab.json", "w"), ensure_ascii=False)
    enc, sp = tok(); A, Y, D, buf = [], [], [], []; U = g.random(1 << 22); u = 0
    for p, y in rows():
        u += 1
        if u == len(U): U = g.random(1 << 22); u = 0
        if U[u] >= P[p[2], y]: continue
        buf.append((p[5], p[2], p[6])); Y.append(y); D.append(rid[p[2]])
        if len(buf) >= 50000: A.append(pack(enc, sp, buf)); buf = []
    if buf: A.append(pack(enc, sp, buf))
    for k, nm in enumerate("Inq"): np.save(f"{out}/{nm}.npy", np.concatenate([a[k] for a in A]))
    np.save(out + "/y.npy", np.array(Y, np.int16)); np.save(out + "/rd.npy", np.array(D, np.int32)); print("例", len(Y), "読み", len(set(D)))


def make(size, V):
    import torch
    from transformers import AutoModelForMaskedLM
    m = AutoModelForMaskedLM.from_pretrained(f"{MODELS}/{size}", attn_implementation="sdpa", dtype=torch.float32); tk = tokenizer(); keep = torch.tensor(json.load(open(f"{MODELS}/keep.json"))); rs, _ = tab(V)
    DW = m.decoder.weight.data.clone(); DB = m.decoder.bias.data.clone(); E = m.get_input_embeddings(); d = E.embedding_dim
    new = torch.nn.Embedding(len(keep), d); new.weight.data = E.weight.data[keep].clone(); m.model.set_input_embeddings(new); m.config.pad_token_id = 0
    K = 2 + max(len(V["spell"][r]) for r in rs); ix = torch.zeros(len(rs), K, dtype=torch.long); ok = torch.zeros(len(rs), K, dtype=torch.bool); W, B = [torch.zeros(d)], [0.]
    for i, r in enumerate(rs):
        for c in range(2 + len(V["spell"][r])):
            v = torch.zeros(d); b = z = 0.
            for j, w in enumerate([w for w, h in V["words"][r] if w and h == V["spell"][r][c - 2]][:3] if c >= 2 else []):
                t = tk.encode(w, add_special_tokens=False).ids; u = 1 / (j + 1); v += u * DW[t].mean(0); b += u * float(DB[t].mean()); z += u
            if z: v /= z; b /= z
            ix[i, c] = len(W); ok[i, c] = True; W.append(v); B.append(b)

    class Net(torch.nn.Module):
        def __init__(s):
            super().__init__(); s.m = m.model; s.h = m.head; s.C = torch.nn.Embedding(len(W), d); s.C.weight.data = torch.stack(W); s.b = torch.nn.Embedding(len(W), 1); s.b.weight.data = torch.tensor(B)[:, None]
            s.register_buffer("ix", ix); s.register_buffer("ok", ok)

        def forward(s, I, am, q, rd):
            h = s.m(input_ids=I, attention_mask=am).last_hidden_state; h = s.h(h[torch.arange(len(q)), q]); j = s.ix[rd]
            return ((s.C(j) @ h[:, :, None])[:, :, 0] + s.b(j)[:, :, 0]).masked_fill(~s.ok[rd], -1e9)
    return Net()


def batch(I, n, q, rd, b, dev="cpu"):
    import torch
    t = int(n[b].max()); f = lambda a: torch.from_numpy(a.astype(np.int64)).to(dev)
    return f(I[b][:, :t]), (torch.arange(t)[None] < torch.from_numpy(n[b].astype(np.int64))[:, None]).long().to(dev), f(q[b]), f(rd[b])


def train(args):
    import torch
    size, d, out = args[:3]; bs, acc = (int(x) for x in (args[3:] + ["128", "1"][len(args) - 3:])); dev = "cuda" if torch.cuda.is_available() else "cpu"; torch.manual_seed(0)
    net = make(size, V := json.load(open(d + "/vocab.json"))).to(dev); D = [np.load(f"{d}/{k}.npy") for k in ("I", "n", "q", "rd")]; Y = np.load(d + "/y.npy"); N = len(Y); g = np.random.default_rng(1); perm = g.permutation(N); BB = []
    for a in range(0, N - 64 * bs + 1, 64 * bs): p = perm[a:a + 64 * bs]; p = p[np.argsort(D[1][p], kind="stable")]; BB += [p[i * bs:(i + 1) * bs] for i in g.permutation(64)]     # 長さの近いものを組にする
    S = len(BB) // acc; x = math.sqrt(bs * acc / 128); lr = 2e-4 if size == "30m" else 1e-4; new = [*net.C.parameters(), *net.b.parameters()]; ids = {id(p) for p in new}
    dec = [p for k, p in net.named_parameters() if p.ndim > 1 and id(p) not in ids and "embed" not in k]; ids |= {id(p) for p in dec}; rest = [p for p in net.parameters() if id(p) not in ids]; lrs = [lr * x, lr * x, 1e-3 * x]
    opt = torch.optim.AdamW([dict(params=dec, weight_decay=.01), dict(params=rest, weight_decay=0.), dict(params=new, weight_decay=0.)], lr=lr); st = 0; ck = out + ".ck"
    if os.path.exists(ck): c = torch.load(ck, map_location="cpu"); net.load_state_dict(c["net"]); opt.load_state_dict(c["opt"]); st = c["st"]; print("続き", st)
    net.train(); t0 = tc = time.time(); tot = cnt = 0
    for s in range(st, S):
        f = min(1., (s + 1) / (.05 * S)) * (.02 + .98 * .5 * (1 + math.cos(math.pi * max(0, s - .05 * S) / (.95 * S))))
        for gr, l in zip(opt.param_groups, lrs): gr["lr"] = l * f
        opt.zero_grad(set_to_none=True)
        for b in BB[s * acc:(s + 1) * acc]:
            loss = torch.nn.functional.cross_entropy(net(*batch(*D, b, dev)), torch.from_numpy(Y[b].astype(np.int64)).to(dev)) / acc; loss.backward(); tot += loss.item()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 1.); opt.step(); cnt += 1
        if (s + 1) % 250 == 0 or s + 1 == S: v = (s + 1 - st) * bs * acc / (time.time() - t0); print(f"  {s + 1}/{S} loss {tot / cnt:.4f}  {v:.0f} 例/秒  残り {(S - s - 1) * bs * acc / v / 60:.0f} 分", flush=True); tot = cnt = 0
        if time.time() - tc > 900: torch.save(dict(net=net.state_dict(), opt=opt.state_dict(), st=s + 1), ck + ".t"); os.replace(ck + ".t", ck); tc = time.time()
    torch.save(dict(size=size, V=V, net={k: v.cpu() for k, v in net.state_dict().items()}), out); os.path.exists(ck) and os.remove(ck)


def load(p):
    import torch
    c = torch.load(p, map_location="cpu", weights_only=False); net = make(c["size"], c["V"]); net.load_state_dict(c["net"]); return net.eval(), c["V"]


def probs(args):
    import torch
    pt, kf, out = args; dev = "cuda" if torch.cuda.is_available() else "cpu"; net, V = load(pt); net = net.to(dev); rs, rid = tab(V); enc, sp = tok()
    R = [r for r in (l.rstrip("\n").split("\t") for l in open(kf, encoding="utf-8", newline="\n")) if len(r) == 3 and r[1] in rid]
    I, n, q = pack(enc, sp, R); rd = np.array([rid[r[1]] for r in R]); od = np.argsort(n, kind="stable"); P = [None] * len(R)
    with torch.no_grad():
        for a in range(0, len(od), 256):
            b = od[a:a + 256]; p = net(*batch(I, n, q, rd, b, dev)).softmax(-1).cpu().numpy()
            for j, x in enumerate(b): P[x] = p[j]
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        for r, p in zip(R, P): f.write("\t".join(r) + "\t" + " ".join(f"{x:.5f}" for x in p[:2 + len(V["spell"][r[1]])]) + "\n")
    print(out, len(R), "箇所")


if __name__ == "__main__":
    if len(sys.argv) < 3: sys.exit(__doc__)
    dict(vocab=vocab, prep=prep, train=train, probs=probs)[sys.argv[1]](sys.argv[2:])
