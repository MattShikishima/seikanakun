#!/usr/bin/env python3
"""sensetune.py — 語の見分けのモデルの仕上げ(0.12.0): 今のウェブの文の割合に合わせて直し、大きいモデルの答えと札で少しだけ学び直す。

  python3 train/sensetune.py prior MODEL OUT TSV[.gz]… -- SPOTS.all…      読みごとに、仮名書きの実際の割合を見積もって bias を直す
      MODEL = sensemodel.py export の出力の頭、TSV = 学習例、SPOTS.all = train/sensespots.cjs all の出力。OUT(フォルダ)に real.json・tot.json・prior.{json,bin}
  python3 train/sensetune.py replay M.pt OUT TSV[.gz]…                    元の学習例の 1.2% と、直したモデルの答え → OUT/replay.npz(忘れないための見張り)
  python3 train/sensetune.py keys SPOTS.jsonl… > KEYS.tsv                 sensespots.cjs spots の所を、大きいモデル(bigmodel.py probs)に尋ねる形に
  python3 train/sensetune.py tune M.pt OUT USED.json TEACHER.probs LABELS.jsonl NAME SPOTS.jsonl… [-- key=値 …]
      USED.json = bigmodel.py prep の used.json。LABELS.jsonl = SPOTS.jsonl の行に答え "y" を足したもの。
      答え: 綴り / "-" = 語ではない / "?" = 前後からは決まらない(人の名など)。"?" は「別の語」(= 変えない)として学ぶ。結果は OUT/NAME.{json,bin}

学び直しの的は三つ: 札(正しい答え)、ウェブの所(小さいモデルと大きいモデルの答えの真ん中。迷う所には札で求めた読みごとの偏りを足す)、元の学習例(直したモデルの答えのまま)。"""
import sys, os, json, math, struct, random, collections, time, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bigmodel import lines

EPS = 1e-4
BIG = str.maketrans("ぁぃぅぇぉっゃゅょゎ", "あいうえおつやゆよわ")
J = lambda p: json.load(open(p, encoding="utf-8"))


def dump(p, o): json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


# ------------------------------------------------------------------ 実際の割合
def prior(args, power=.7):
    """学習例の割合と、答えの無いウェブの文での確率から、実際の割合を EM で見積もる(Saerens ら 2002)。bias に power × log(実際/学習) を足す。
    語の表に無い綴り(「-」)は選べなくする。"""
    model, out = args[:2]; k = args.index("--"); tsv, spots = args[2:k], args[k + 1:]; os.makedirs(out, exist_ok=True)
    meta = J(model + ".json"); blob = bytearray(open(model + ".bin", "rb").read()); sp, ix = {}, {}
    for l in meta["readings"].split("\n"): f = l.split("\t"); sp[f[1]] = f[2:]; ix[f[1]] = int(f[0])
    C = collections.defaultdict(collections.Counter); U = collections.defaultdict(list); tot = collections.Counter()
    for f in tsv:
        for p in lines(f):
            if len(p) == 7: C[p[2]]["#0" if p[0] == "N" else p[4]] += 1
    for f in spots:
        for r, p in lines(f): U[r].append([float(x) for x in p.split()])
        tot.update(J(f + ".tot.json"))

    def seen(r):
        """学習した時の割合(--balance の増やし方を含む)"""
        s = sp[r]; v = [C[r]["#0"], 0.] + [0.] * len(s); at = {h: i + 2 for i, h in enumerate(s) if h != "-"}
        for h, n in C[r].items():
            if h != "#0": v[at.get(h, 1)] += n
        if len(s) >= 2: t = max(v[2:]); v = v[:2] + [n * min(4, max(1, math.sqrt(t / n))) if n >= 5 else n for n in v[2:]]
        v = np.array([0. if i >= 2 and s[i - 2] == "-" else x + 1 for i, x in enumerate(v)]); return v / v.sum()
    real, delta = {}, {}
    for r in sp:
        if len(U[r]) < 20: continue
        a = seen(r); P = np.array(U[r])[:, a > 0]; P = P[P.sum(1) > .05]; P /= P.sum(1, keepdims=True); K = np.flatnonzero(a > 0); a = a[K]; q = a.copy()
        if len(P) < 20: continue
        for _ in range(100):
            w = P * (q / a); n = 4 * a + (w / w.sum(1, keepdims=True)).sum(0); n /= n.sum(); e = np.abs(n - q).max(); q = n      # 4 件ぶんは学習時の割合に引き寄せる
            if e < 1e-4: break
        f = np.zeros(2 + len(sp[r])); d = f.copy(); f[K] = q; d[K] = np.clip(np.log(q / a), -6, 6); real[r] = f.tolist(); delta[r] = d
    base = np.concatenate([[0], np.cumsum(meta["ncls"])]); o = meta["arrays"]["bias"]["o"]
    for r, s in sp.items():
        for i in range(2 + len(s)):
            at = o + 4 * int(base[ix[r]] + i); v = struct.unpack_from("<f", blob, at)[0] + (power * delta[r][i] if r in delta else 0)
            struct.pack_into("<f", blob, at, -30. if i >= 2 and s[i - 2] == "-" else v)
    open(out + "/prior.bin", "wb").write(blob); dump(out + "/prior.json", meta); dump(out + "/real.json", real); dump(out + "/tot.json", tot); print("読み", len(sp), "直した読み", len(real))


# ------------------------------------------------------------------ 学び直し
class Small:
    """学習した網(M.pt)に、prior で直した bias を入れたもの"""
    def __init__(s, pt, out):
        import torch, sensemodel as sm
        s.torch = torch; s.C = sm.CTX; s.cfg = torch.load(pt, weights_only=False)["cfg"]; s.net, s.V = sm.load(pt); s.meta = J(out + "/prior.json"); s.blob = open(out + "/prior.bin", "rb").read(); a = s.meta["arrays"]["bias"]
        s.net.bias.weight.data[:, 0] = torch.from_numpy(np.frombuffer(s.blob[a["o"]:a["o"] + a["n"]], "<f4").copy())
        s.cid = {c: i + 2 for i, c in enumerate(s.V["chars"])}; s.rid = {r: i for i, r in enumerate(s.V["readings"])}; s.K = s.net.cand.shape[1]

    def ctx(s, left, right):
        l = [s.cid.get(c, 1) for c in reversed(left[-s.C:])]; r = [s.cid.get(c, 1) for c in right[:s.C]]; return l + [0] * (s.C - len(l)), r + [0] * (s.C - len(r))

    def T(s, x): return s.torch.from_numpy(np.asarray(x).astype(np.int64))

    def probs(s, L, R, D, bs=4096):
        s.net.eval()
        with s.torch.no_grad(): return np.concatenate([s.net.probs(s.T(L[k:k + bs]), s.T(R[k:k + bs]), s.T(D[k:k + bs])).numpy() for k in range(0, len(D), bs)])

    def save(s, p):
        """8 ビットに丸めて、元の .bin と同じ並びで書く"""
        out = bytearray(s.blob); S = s.net.state_dict(); m = s.meta
        for k, t in dict(emb=S["enc.emb.weight"][:1 << m["bits"]], remb=S["enc.remb.weight"], l1w=S["enc.mlp.0.weight"].T, l1b=S["enc.mlp.0.bias"], l2w=S["enc.mlp.3.weight"].T, l2b=S["enc.mlp.3.bias"], cls=S["cls.weight"], bias=S["bias.weight"].squeeze(1)).items():
            a = m["arrays"][k]; x = t.detach().numpy().astype(np.float32)
            if a.get("f"): raw = x.astype("<f4").tobytes()
            else: a["q"] = float(np.abs(x).max()) / 127; assert list(x.shape) == a["s"], k; raw = np.clip(np.round(x / a["q"]), -127, 127).astype(np.int8).tobytes()
            assert len(raw) == a["n"], k; out[a["o"]:a["o"] + a["n"]] = raw
        open(p + ".bin", "wb").write(out); dump(p + ".json", m); s.torch.save({"V": s.V, "cfg": s.cfg, "state": S}, p + ".pt")


def replay(args):
    m = Small(*args[:2]); random.seed(1); X = []
    for f in args[2:]:
        for p in lines(f):
            if random.random() <= .012 and len(p) == 7 and p[2] in m.rid: X.append((*m.ctx(p[5], p[6]), m.rid[p[2]]))
    L, R = (np.array([x[k] for x in X], np.uint16) for k in (0, 1)); D = np.array([x[2] for x in X], np.int32)
    np.savez(args[1] + "/replay.npz", L=L, R=R, rd=D, P=m.probs(L, R, D).astype(np.float16)); print("例", len(D))


clean = lambda x: x.replace("\n", " ").replace("\t", " ")
key = lambda d: "\t".join(map(clean, (d["s"][max(0, d["a"] - 32):d["a"]], d["r"], d["s"][d["a"] + d["n"]:][:32])))


def keys(args):
    for k in dict.fromkeys(key(json.loads(l)) for f in args for l in open(f, encoding="utf-8")): print(k)


def fit(E, lam):
    """札に合う読みごとの偏り(選択肢ごとの足し算。λ で 0 に引き寄せる): [(読み, 点, 答えの番号, 綴り)] → {読み: 偏り}"""
    by, out = collections.defaultdict(list), {}
    for x in E: by[x[0]].append(x)
    for r, v in by.items():
        X = np.stack([x[1] for x in v]); Y = np.eye(X.shape[1])[[x[2] for x in v]]; b = np.zeros(X.shape[1])
        for _ in range(300): Z = X + b; Z -= Z.max(1, keepdims=True); P = np.exp(Z); P /= P.sum(1, keepdims=True); b -= .7 * ((P - Y).sum(0) + lam * b) / ((P * (1 - P)).sum(0) + lam)
        b[[k for k in range(2, len(b)) if v[0][3][k - 2] == "-"]] = 0; out[r] = b
    return out


def tune(args):
    o = dict(steps=2000, lr=3e-4, nl=96, nw=768, nr=1024, wl=1.5, lam=1., hard=2., seed=0, tau=.85)
    if "--" in args: k = args.index("--"); o.update((a, type(o[a])(float(b))) for a, b in (x.split("=") for x in args[k + 1:])); args = args[:k]
    pt, out, used, teacher, labels, name = args[:6]; m = Small(pt, out); torch, T = m.torch, m.T; torch.manual_seed(o["seed"]); g = np.random.default_rng(o["seed"])
    used, real = J(used), J(out + "/real.json"); TT = {"\t".join(p[:3]): list(map(float, p[3].split())) for p in lines(teacher)}

    def corr(r, q, sp):
        """大きいモデルの答えを、学習例の割合から実際の割合へ直す"""
        q = [0 if k > 1 and sp[k - 2] == "-" else v for k, v in enumerate(q)]
        if r in used and r in real: z = sum(used[r].values()); q = [v * max(real[r][k] if k < len(real[r]) else 0, EPS) / max(used[r].get(str(k), 0) / z, EPS) for k, v in enumerate(q)]
        s = sum(q) or 1; return [v / s for v in q]
    mix = lambda p, q: (np.log(np.array(p) + EPS) + np.log(np.array(q) + EPS)) / 2
    lab = [json.loads(l) for l in open(labels, encoding="utf-8")]; num = lambda a, sp: 0 if a == "-" else sp.index(a) + 2 if a in sp else 1
    bias = fit([(d["r"], mix(d["p"], corr(d["r"], TT[key(d)], d["sp"])), num(d["y"], d["sp"]), d["sp"]) for d in lab if d["y"] != "?"], o["lam"])
    Y = [(*m.ctx(d["s"][:d["a"]], d["s"][d["a"] + d["n"]:]), m.rid[d["r"]], 1 if d["y"] == "?" else num(d["y"], d["sp"])) for d in lab]
    W, seen = [], set()
    for f in args[6:]:
        for l in open(f, encoding="utf-8"):
            d = json.loads(l); s, i, n, r, sp = (d[k] for k in ("s", "a", "n", "r", "sp")); near = (r, s[max(0, i - 7):i], s[i + n:i + n + 7]); q = TT.get(key(d))
            if near in seen or r not in m.rid or not q or len(q) != len(d["p"]): continue
            seen.add(near); q = corr(r, q, sp); z = mix(d["p"], q); same = r.translate(BIG); ch = lambda p: sum(v for v, h in zip(p[2:], sp) if h not in ("-", same))
            hard = max(min(c, 1 - c) for c in (ch(d["p"]), ch(q))) >= .03 or np.argmax(d["p"]) != np.argmax(q)        # 迷う所・答えの割れる所
            if hard and r in bias: z = z + bias[r]
            z[[k for k in range(2, len(z)) if sp[k - 2] == "-"]] = -20; z = np.exp(z - z.max()); v = np.zeros(m.K, np.float32); v[:len(z)] = z / z.sum(); W.append((*m.ctx(s[:i], s[i + n:]), m.rid[r], v, hard))
    R = dict(np.load(out + "/replay.npz")); Y, W = ([np.array(x) for x in zip(*a)] for a in (Y, W)); print("札", len(Y[2]), "ウェブ", len(W[2]), "うち迷ふ所", int(W[4].sum()), "元の例", len(R["rd"]), flush=True)
    pw = np.where(W[4], o["hard"], 1.); wi = g.choice(len(pw), (o["steps"], o["nw"]), p=pw / pw.sum()); nl, nr = o["nl"], o["nr"]; net = m.net; opt = torch.optim.Adam(net.parameters(), lr=o["lr"]); t0 = time.time()
    soft = lambda lg, t: -(t * torch.log_softmax(lg.clamp(min=-60), 1)).sum(1).mean(); net.train()
    for s in range(o["steps"]):
        for x in opt.param_groups: x["lr"] = o["lr"] * min(1, (s + 1) / 50) * (1 - s / o["steps"])
        a, b, c = g.integers(0, len(Y[2]), nl), wi[s], g.integers(0, len(R["rd"]), nr); lg = net(*(T(np.concatenate([Y[k][a], W[k][b], R[nm][c]])) for k, nm in enumerate(("L", "R", "rd"))))
        l1 = torch.nn.functional.cross_entropy(lg[:nl], T(Y[3][a])); l2 = soft(lg[nl:-nr], torch.from_numpy(W[3][b])); l3 = soft(lg[-nr:], torch.from_numpy(R["P"][c].astype(np.float32)))
        opt.zero_grad(); (.1 * o["wl"] * l1 + l2 + l3).backward(); opt.step()
        if s % 250 == 0 or s + 1 == o["steps"]: print(f"{s} 札 {l1.item():.3f} ウェブ {l2.item():.4f} 元 {l3.item():.4f} {time.time() - t0:.0f}s", flush=True)
    m.meta["tau"] = m.meta["keep"] = o["tau"]; m.save(f"{out}/{name}")


if __name__ == "__main__":
    if len(sys.argv) < 3: sys.exit(__doc__)
    dict(prior=prior, replay=replay, keys=keys, tune=tune)[sys.argv[1]](sys.argv[2:])
