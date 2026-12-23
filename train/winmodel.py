#!/usr/bin/env python3
"""winmodel.py — 規則エンジンが変えなかった仮名を、前後の文脈から歴史的仮名へ直す小さなモデル(窓つき MLP)。

  候補の仮名(わ い う え お じ ず、お段+う)ごとに、前後 W 字と形態素の情報から 5 クラスを選ぶ:
    0 そのまま / 1 ハ行(は ひ ふ へ ほ) / 2 ワ行(ゐ ゑ を) / 3 ぢ・づ / 4 あ段(かう・さう・やう)

  python3 train/winmodel.py prep  OUT.npz  LINES.jsonl... [--vocab VOCAB.json]   # 特徴量にする(--vocab 無しなら語彙も作る)
  python3 train/winmodel.py train TRAIN.npz MODEL.pt [--dev DEV.npz] [--epochs N] [--hidden 256,128] [--soft PROBS.npy] [--extra MORE.npz]
                                                       [--he 8 --hbits 14 --nh 10]   # 語の特徴(ハッシュ)の次元・表の大きさ・個数
  python3 train/winmodel.py xfit  TRAIN.npz PROBS.npy [--folds 4] [--dev DEV.npz]   # 交差予測(蒸留の教師)
  python3 train/winmodel.py cv    TRAIN.npz DEV.npz [--folds 5]                     # dev を作品単位で分けた交差検証
  python3 train/winmodel.py eval  MODEL.pt[,MODEL2.pt…] DEV.npz [--errors N --lines DEV.jsonl]
  python3 train/winmodel.py export MODEL.pt[,MODEL2.pt…] src/engine/context-model.js [--tau 0.95] [--over 0.95 --back 0.7 --unc 0.3]
                                                                                    # ブラウザ用(8 ビット量子化)。しきい値は context.js を参照

  LINES.jsonl は eval-aozora.cjs --lines か train/addengine.cjs の出力(r, m, g, c, t)。
"""
import json, sys, os, time, collections, base64
import numpy as np

NA, LC = "\u0001", "\u0002"
HA = {"わ": "は", "い": "ひ", "う": "ふ", "え": "へ", "お": "ほ"}
WA = {"い": "ゐ", "え": "ゑ", "お": "を"}
DZ = {"じ": "ぢ", "ず": "づ"}
OA = dict(zip("おこそとのほもよろごぞどぼぽ", "あかさたなはまやらがざだばぱ"))
MAPS = {1: HA, 2: WA, 3: DZ, 4: OA}
NCLS = 5
W = 10                      # 前後に見る字数
NW = 2 * W + 1
PAD, UNK_KANJI, UNK_KATA, UNK_HIRA, UNK_OTHER = 0, 1, 2, 3, 4
CAND = set(HA) | set(WA) | set(DZ) | set(OA)


def legal(m, i):
    ch = m[i]; out = []
    if ch in HA: out.append(1)
    if ch in WA: out.append(2)
    if ch in DZ: out.append(3)
    if ch in OA and i + 1 < len(m) and m[i + 1] == "う": out.append(4)
    return out


def unk_id(ch):
    o = ord(ch)
    if 0x4E00 <= o <= 0x9FFF or 0x3400 <= o <= 0x4DBF or ch == "々": return UNK_KANJI
    if 0x30A0 <= o <= 0x30FF: return UNK_KATA
    if 0x3040 <= o <= 0x309F: return UNK_HIRA
    return UNK_OTHER


NH, HBITS = 10, 16          # 語の特徴(ハッシュ)の数と、表の大きさ 2^HBITS。0.8.0 のモデルは先頭の 4 個だけを使う


def fnv(s):
    """FNV-1a(32 ビット)。UTF-16 の符号単位ごと(JavaScript の charCodeAt と同じ)。"""
    h = 0x811C9DC5
    for k in range(0, len(s)):
        o = ord(s[k])
        if o > 0xFFFF:                       # サロゲート対
            o -= 0x10000
            for u in (0xD800 + (o >> 10), 0xDC00 + (o & 0x3FF)): h = ((h ^ u) * 0x01000193) & 0xFFFFFFFF
        else: h = ((h ^ o) * 0x01000193) & 0xFFFFFFFF
    return h


def word_feats(r, t, k, i, n):
    """候補 i(トークン k の中)の、語に結びついた特徴 → ハッシュ値 NH 個。"""
    st = t[k][0]; en = t[k + 1][0] if k + 1 < len(t) else n
    S = r[st:en]; o = str(i - st)
    prev = r[t[k - 1][0]:st] if k > 0 else "^"
    nxt = r[en:(t[k + 2][0] if k + 2 < len(t) else n)] if k + 1 < len(t) else "$"
    mask = (1 << HBITS) - 1
    # 5 個目から: 解析器の語の切り方に頼らない特徴。候補を含む平仮名の並び [a, b) の中の、候補のまわりの字。
    # 漢語を仮名で書くと解析器は こう|りつ・せい|かつ のように割るので、上の 4 個は当てにならない。
    a = i
    while a > 0 and is_hira(r[a - 1]): a -= 1
    b = i + 1
    while b < n and is_hira(r[b]): b += 1
    lo, hi = max(a, i - 2), min(b, i + 3)
    mid = r[lo:hi] + "\t" + str(i - lo)
    wlo = max(a, i - 5)
    return (fnv("s\t" + S + "\t" + o) & mask, fnv("b\t" + t[k][3] + "\t" + o) & mask,
            fnv("p\t" + prev + "\t" + S + "\t" + o) & mask, fnv("n\t" + S + "\t" + o + "\t" + nxt) & mask,
            fnv("f\t" + r[i:min(b, i + 4)]) & mask,                                   # 候補から後ろへ 4 字まで
            fnv("k\t" + r[max(a, i - 3):i + 1]) & mask,                               # 候補から前へ 4 字まで
            fnv("c\t" + mid) & mask,                                                  # 前後 2 字ずつ
            fnv("w\t" + r[wlo:min(b, i + 6)] + "\t" + str(i - wlo)) & mask,           # 前後 5 字ずつ(短い仮名の語は丸ごと入る)
            fnv("l\t" + (r[a - 1] if a > 0 else "^") + "\t" + mid) & mask,            # 並びの直前の字(漢字など)と
            fnv("r\t" + mid + "\t" + (r[b] if b < n else "$")) & mask)                # 並びの直後の字と


def is_hira(ch): return "ぁ" <= ch <= "ゖ" or ch == "ー"


def labels(d, tok_of):
    """各文字のラベル(-1 = 使わない)。方針として変えない形(意志の よう・ウ音便・あるいは)は 0。"""
    m, g, t = d["m"], d["g"], d["t"]
    n = len(m); lab = [-1] * n
    for i in range(n):
        if m[i] not in CAND: continue
        lg = legal(m, i)
        if not lg: continue
        gi = g[i]
        if gi == NA: continue
        if gi == LC or gi == m[i]: lab[i] = 0; continue
        for c in lg:
            if MAPS[c].get(m[i]) == gi: lab[i] = c
    for i in range(n - 1):
        if lab[i] <= 0: continue
        cf = t[tok_of[i]][2]
        if m[i] == "よ" and m[i + 1] == "う" and cf == "未然ウ接続": lab[i] = 0
        elif m[i] == "う" and cf == "連用タ接続" and m[i + 1] in "てた": lab[i] = 0
        elif m[i] == "う" and cf == "基本形" and t[tok_of[i]][1].startswith("動詞") and tok_of[i] + 1 < len(t) and tok_of[i + 1] != tok_of[i]:
            nx = t[tok_of[i] + 1]
            if (nx[1].startswith("助動詞") and nx[3] == "た") or (nx[1].startswith("助詞") and m[i + 1:i + 2] in ("て",) ) or (nx[1].startswith("助詞") and nx[3] == "たり"): lab[i] = 0
    # 〜ちゃう・〜じゃう・〜ちまう・〜じまう(てしまふ の縮約)は、エンジンの方針どおりハ行(ちやふ・ちやは・ちやへ)にそろえる。
    # 底本は ちやう と ちやふ に割れている。
    for k, tk in enumerate(t):
        if tk[3] in ("ちゃう", "じゃう", "ちまう", "じまう"):
            e = (t[k + 1][0] if k + 1 < len(t) else n) - 1
            if 0 <= e < n and lab[e] >= 0 and m[e] in "わいうえ": lab[e] = 1     # ちゃお(う) は ちやは(う)。クラスに無いので触れない
    # 底本の割れる語で、エンジンの辞書が綴りを決めているもの(はいる → はひる、じっと → ぢつと)も、その方針にそろえる
    for k, tk in enumerate(t):
        st = tk[0]
        if tk[3] == "はいる" and tk[1].startswith("動詞") and m[st:st + 2] == "はい" and lab[st + 1] >= 0: lab[st + 1] = 1
        elif m[st:st + 3] in ("じっと", "じつと") or m[st:st + 4] in ("じいっと", "じいつと"):
            if lab[st] >= 0: lab[st] = 3
    for key in ("あるいは", "或いは"):
        j = m.find(key)
        while j >= 0:
            k = j + key.index("い")
            if lab[k] > 0: lab[k] = 0
            j = m.find(key, j + 1)
    return lab


def read_lines(paths):
    for p in paths:
        with open(p, encoding="utf-8") as f:
            for l in f:
                if l.strip(): yield json.loads(l)


def build_vocab(paths, min_char=30, min_tag=100):
    cc, pc, fc = collections.Counter(), collections.Counter(), collections.Counter()
    for d in read_lines(paths):
        cc.update(d["r"])
        for tk in d["t"]: pc[tk[1]] += 1; fc[tk[2]] += 1
    chars = [c for c, n in cc.most_common() if n >= min_char and c not in (NA, LC)]
    return {"chars": chars, "pos": [p for p, n in pc.most_common() if n >= min_tag], "cf": [f for f, n in fc.most_common() if n >= min_tag]}


def prep(paths, vocab):
    cid = {c: k + 5 for k, c in enumerate(vocab["chars"])}
    pid = {p: k + 1 for k, p in enumerate(vocab["pos"])}
    fid = {f: k + 1 for k, f in enumerate(vocab["cf"])}
    Xc, Xb, Xf, Xh, Y, ENG, LINE, IDX, LEGAL, HIRA_ = [], [], [], [], [], [], [], [], [], []
    works = {}; WK = []
    for ln, d in enumerate(read_lines(paths)):
        r, m, c, t = d["r"], d["m"], d["c"], d["t"]
        n = len(m)
        if n == 0 or len(r) != n or any(ord(ch) > 0xFFFF for ch in r): continue
        tok_of = np.zeros(n, dtype=np.int32); starts = np.zeros(n + 2 * W, dtype=np.int8)
        for k, tk in enumerate(t):
            st = tk[0]
            en = t[k + 1][0] if k + 1 < len(t) else n
            tok_of[st:en] = k; starts[W + st] = 1
        lab = labels(d, tok_of)
        cand = [i for i in range(n) if lab[i] >= 0]
        if not cand: continue
        ids = np.zeros(n + 2 * W, dtype=np.int16)
        ids[W:W + n] = [cid.get(ch) or unk_id(ch) for ch in r]
        wi = works.setdefault(d["w"], len(works))
        for i in cand:
            k = int(tok_of[i]); st = t[k][0]; en = t[k + 1][0] if k + 1 < len(t) else n
            Xc.append(ids[i:i + NW]); Xb.append(starts[i:i + NW])
            Xf.append((pid.get(t[k][1], 0), pid.get(t[k - 1][1], 0) if k > 0 else 0, pid.get(t[k + 1][1], 0) if k + 1 < len(t) else 0,
                       fid.get(t[k][2], 0), fid.get(t[k - 1][2], 0) if k > 0 else 0, min(i - st, 7), min(en - 1 - i, 7)))
            Xh.append(word_feats(r, t, k, i, n))
            Y.append(lab[i])
            # エンジンがこの字をどうしたか: 0 そのまま / 1..4 そのクラスへ変えた / 9 その他(長さが変わる等)
            e = 0
            if c[i] != m[i]:
                e = 9
                for cl in legal(m, i):
                    if MAPS[cl].get(m[i]) == c[i]: e = cl
            ENG.append(e); LINE.append(ln); IDX.append(i); WK.append(wi)
            HIRA_.append(all("ぁ" <= ch <= "ゖ" or ch == "ー" for ch in r[st:en]))     # 平仮名だけのトークンか(上書きの対象)
            LEGAL.append(sum(1 << cl for cl in legal(m, i)))
    return dict(xc=np.array(Xc, dtype=np.int16), xb=np.array(Xb, dtype=np.int8), xf=np.array(Xf, dtype=np.int16), xh=np.array(Xh, dtype=np.int32), y=np.array(Y, dtype=np.int8),
                eng=np.array(ENG, dtype=np.int8), line=np.array(LINE, dtype=np.int32), idx=np.array(IDX, dtype=np.int32),
                work=np.array(WK, dtype=np.int32), legal=np.array(LEGAL, dtype=np.int8), hira=np.array(HIRA_, dtype=np.int8))


# ---------------------------------------------------------------------------------------------- モデル

def make_net(vocab, hidden=(256, 128), ce=32, he=16, hbits=HBITS, nh=4):
    import torch, torch.nn as nn

    class Net(nn.Module):
        def __init__(self):
            super().__init__()
            self.ce = nn.Embedding(len(vocab["chars"]) + 5, ce, padding_idx=0)
            self.pe = nn.Embedding(len(vocab["pos"]) + 1, 12)
            self.fe = nn.Embedding(len(vocab["cf"]) + 1, 8)
            self.oe = nn.Embedding(8, 4)
            self.he = nn.Embedding(1 << hbits, he) if he else None
            self.hmask = (1 << hbits) - 1
            self.nh = nh
            d = NW * ce + NW + 3 * 12 + 2 * 8 + 2 * 4 + nh * he
            layers = []
            for h in hidden: layers += [nn.Linear(d, h), nn.ReLU()]; d = h
            self.mlp = nn.Sequential(*layers)
            self.out = nn.Linear(d, NCLS)
            self.drop = nn.Dropout(0.1)
            self.hdrop = nn.Dropout(0.2)

        def forward(self, xc, xb, xf, xh):
            B = xc.shape[0]
            parts = [self.ce(xc).reshape(B, -1), xb.float(),
                     self.pe(xf[:, 0:3]).reshape(B, -1), self.fe(xf[:, 3:5]).reshape(B, -1), self.oe(xf[:, 5:7]).reshape(B, -1)]
            if self.he is not None: parts.append(self.hdrop(self.he(xh[:, :self.nh] & self.hmask)).reshape(B, -1))
            x = torch.cat(parts, 1)
            h = x
            for k, layer in enumerate(self.mlp):
                h = layer(h)
                if k % 2 == 1: h = self.drop(h)
            return self.out(h)
    return Net()


def legal_mask(legal):
    import torch
    bits = torch.as_tensor(legal).long()
    m = torch.zeros(len(bits), NCLS)
    for c in range(1, NCLS): m[:, c] = torch.where((bits >> c) & 1 == 1, 0.0, float("-inf"))
    return m


def predict(net, D, bs=8192):
    import torch
    net.eval(); out = []
    with torch.no_grad():
        for b in range(0, len(D["y"]), bs):
            s = slice(b, b + bs)
            lo = net(torch.from_numpy(D["xc"][s]).long(), torch.from_numpy(D["xb"][s]), torch.from_numpy(D["xf"][s]).long(), torch.from_numpy(D["xh"][s]).long()) + legal_mask(D["legal"][s])
            out.append(torch.softmax(lo, 1).numpy())
    return np.concatenate(out)


def report(P, D, taus=(0.5, 0.8, 0.9, 0.95, 0.98, 0.99, 0.995), log=print):
    y, eng = D["y"], D["eng"]
    free = eng == 0                                   # エンジンが変えなかった位置
    base = int((free & (y > 0)).sum())
    pc = P[:, 1:].argmax(1) + 1; pp = P[np.arange(len(P)), pc]
    log(f"  エンジンが変えなかった候補 {int(free.sum())} 字、うち変換漏れ {base} 字")
    res = {}
    for tau in taus:
        hit = free & (pp >= tau)
        tp = int((hit & (pc == y)).sum()); fp = int((hit & (y == 0)).sum()); wr = int((hit & (y > 0) & (pc != y)).sum())
        res[tau] = (tp, fp, wr)
        log(f"  τ={tau:<5}: 直せた {tp:5d} ({100 * tp / max(base, 1):5.1f}%)  誤変換 {fp:4d}  別字 {wr:3d}  適合率 {100 * tp / max(tp + fp + wr, 1):5.1f}%")
    # 確信の高い順に並べ、適合率を保ったまま直せる最大数
    ks = np.nonzero(free)[0]; ks = ks[np.argsort(-pp[ks])]
    ok = np.cumsum(pc[ks] == y[ks]); nn = np.arange(1, len(ks) + 1)
    best = []
    for target in (0.99, 0.97, 0.95, 0.93, 0.90):
        good = np.nonzero((ok / nn >= target) & (nn >= 20))[0]
        best.append(f"{int(target * 100)}%: {int(ok[good[-1]]) if len(good) else 0} (τ≈{pp[ks[good[-1]]]:.3f})" if len(good) else f"{int(target * 100)}%: 0")
    log("  適合率を保って直せる最大数  " + "  ".join(best))
    # エンジンが変えた字を、モデルが別のクラス(そのまま も含む)に直す場合(上書き)
    ch = (eng >= 1) & (eng <= 4)
    if "hira" in D: ch = ch & (D["hira"] == 1)        # 上書きは平仮名だけのトークンに限る
    ac = P.argmax(1); ap = P[np.arange(len(P)), ac]
    log(f"  エンジンが変えた候補(平仮名だけの語) {int(ch.sum())} 字、うちエンジンの誤り {int((ch & (eng != y)).sum())} 字")
    for tau in (0.9, 0.95, 0.98, 0.99, 0.995):
        ov = ch & (ac != eng) & (ap >= tau)
        fix = int((ov & (ac == y)).sum()); brk = int((ov & (eng == y)).sum()); oth = int(ov.sum()) - fix - brk
        log(f"  上書き τ={tau:<5}: 直る {fix:4d}  壊す {brk:4d}  どちらも誤り {oth:3d}")
    return base, res


def train(D, vocab, dev=None, epochs=4, hidden=(256, 128), he=16, bs=1024, lr=2e-3, seed=0, log=print, soft=None, alpha=0.5, hbits=HBITS, nh=4):
    """soft: 各候補のクラス確率(交差予測)。あれば、底本のラベルと alpha で混ぜて学習する(蒸留)。"""
    import torch, torch.nn.functional as F
    torch.manual_seed(seed); rng = np.random.default_rng(seed)
    net = make_net(vocab, hidden, he=he, hbits=hbits, nh=nh)
    N = len(D["y"]); steps = epochs * (N // bs + 1)
    opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=0.01)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, total_steps=steps, pct_start=0.1)
    xc, xb, xf, xh = torch.from_numpy(D["xc"]), torch.from_numpy(D["xb"]), torch.from_numpy(D["xf"]), torch.from_numpy(D["xh"])
    y = torch.from_numpy(D["y"]).long(); mask = D["legal"]
    pos = torch.arange(NW)
    for ep in range(epochs):
        net.train(); perm = torch.from_numpy(rng.permutation(N)); tot = k = 0; t0 = time.time()
        for b in range(0, N, bs):
            ix = perm[b:b + bs]
            c = xc[ix].long(); bd = xb[ix].clone()
            # 文脈が途中で切れている場合(短いテキストノード)に慣らす
            B = len(ix)
            cutL = torch.where(torch.rand(B) < 0.12, torch.randint(0, W, (B,)), torch.full((B,), -1))
            cutR = torch.where(torch.rand(B) < 0.12, torch.randint(W + 1, NW, (B,)), torch.full((B,), NW))
            gone = (pos[None, :] <= cutL[:, None]) | (pos[None, :] > cutR[:, None])
            c = c.masked_fill(gone, PAD); bd = bd.masked_fill(gone, 0)
            # まれな字に頼りすぎないよう、中心以外の字をときどき未知にする
            drop = (torch.rand(B, NW) < 0.03) & (c > 4); drop[:, W] = False
            c = torch.where(drop, torch.full_like(c, UNK_OTHER), c)
            lo = net(c, bd, xf[ix].long(), xh[ix].long()) + legal_mask(mask[ix.numpy()])
            loss = F.cross_entropy(lo, y[ix])
            if soft is not None:
                tgt = torch.from_numpy(soft[ix.numpy()].astype(np.float32)); logp = F.log_softmax(lo, 1)
                loss = (1 - alpha) * loss - alpha * torch.where(tgt > 0, tgt * logp, torch.zeros_like(tgt)).sum(1).mean()
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
            tot += loss.item(); k += 1
        log(f"epoch {ep + 1}/{epochs} loss {tot / k:.4f} ({time.time() - t0:.0f}s)")
        if dev is not None: report(predict(net, dev), dev, taus=(0.9, 0.98, 0.995), log=log)
    return net


def clean(D, limit):
    """綴りの揺れる作品を除く: 規則エンジンが変えた字のうち、底本の綴りがそれと違うものが limit を超える作品(10 か所以上ある作品だけ見る)。"""
    y, e, w = D["y"], D["eng"], D["work"]
    r = (e >= 1) & (e <= 4); n = np.bincount(w[r], minlength=w.max() + 1); b = np.bincount(w[r & (y != e)], minlength=w.max() + 1)
    bad = (b / np.maximum(n, 1) > limit) & (n >= 10); keep = ~bad[w]
    print(f"綴りの揺れる作品 {int(bad.sum())} / {int((np.bincount(w) > 0).sum())} を除く: 候補 {int(keep.sum())} / {len(keep)}", flush=True)
    return {k: v[keep] for k, v in D.items()}


def arg(name, default=None):
    if name in sys.argv:
        k = sys.argv.index(name); v = sys.argv[k + 1]; del sys.argv[k:k + 2]; return v
    return default


def main():
    mode = sys.argv[1]
    if mode == "prep":
        vp = arg("--vocab"); out = sys.argv[2]; paths = sys.argv[3:]
        if vp: vocab = json.load(open(vp, encoding="utf-8"))
        else:
            vocab = build_vocab(paths)
            json.dump(vocab, open(os.path.splitext(out)[0] + ".vocab.json", "w", encoding="utf-8"), ensure_ascii=False)
        D = prep(paths, vocab)
        np.savez(out, **D)
        print(f"{out}: {len(D['y'])} 候補, 語彙 字 {len(vocab['chars'])} 品詞 {len(vocab['pos'])} 活用形 {len(vocab['cf'])}; ラベル {np.bincount(D['y'], minlength=NCLS).tolist()}")
    elif mode == "train":
        import torch
        devp = arg("--dev"); epochs = int(arg("--epochs", "4")); he = int(arg("--he", "16")); seed = int(arg("--seed", "0")); hbits = int(arg("--hbits", str(HBITS))); hidden = tuple(int(x) for x in arg("--hidden", "256,128").split(","))
        vp = arg("--vocab") or os.path.splitext(sys.argv[2])[0] + ".vocab.json"
        vocab = json.load(open(vp, encoding="utf-8"))
        cl = float(arg("--clean", "0"))
        D = dict(np.load(sys.argv[2])); dev = dict(np.load(devp)) if devp else None
        if cl: D = clean(D, cl)
        softp = arg("--soft")
        if cl and softp: sys.exit("--clean と --soft は一緒に使えない(--soft の確率は、除く前の候補と 1 対 1 に並んでいる)")
        alpha = float(arg("--alpha", "0.5"))
        soft = np.load(softp) if softp else None
        rep = int(arg("--rep", "1")); nh = int(arg("--nh", str(NH)))
        for extra in (arg("--extra") or "").split(","):        # 追加の学習データ(並行版など)。確率が無ければラベルをそのまま使う
            if not extra: continue
            E = dict(np.load(extra))
            if soft is not None: soft = np.concatenate([soft] + [np.eye(NCLS, dtype=soft.dtype)[E["y"]]] * rep)
            D = {k: np.concatenate([D[k]] + [E[k]] * rep) for k in D}
        net = train(D, vocab, dev, epochs=epochs, hidden=hidden, he=he, seed=seed, log=lambda s: print(s, flush=True), soft=soft, alpha=alpha, hbits=hbits, nh=nh)
        torch.save({"state": net.state_dict(), "vocab": vocab, "hidden": hidden, "he": he, "hbits": hbits, "nh": nh}, sys.argv[3])
        print("saved", sys.argv[3], "params", sum(p.numel() for p in net.parameters()))
    elif mode == "xfit":
        # 学習データを作品単位で分け、各部分を「それ以外で学習したモデル」で予測する(蒸留・ラベルの雑音対策)
        folds = int(arg("--folds", "4")); epochs = int(arg("--epochs", "5")); hidden = tuple(int(x) for x in arg("--hidden", "256,128").split(",")); he = int(arg("--he", "16"))
        devp = arg("--dev")
        vocab = json.load(open(arg("--vocab") or os.path.splitext(sys.argv[2])[0] + ".vocab.json", encoding="utf-8"))
        S = dict(np.load(sys.argv[2])); dev = dict(np.load(devp)) if devp else None
        works = np.unique(S["work"]); np.random.default_rng(2).shuffle(works)
        P = np.zeros((len(S["y"]), NCLS), dtype=np.float16); PD = 0
        for f in range(folds):
            held = np.isin(S["work"], works[f::folds])
            net = train({k: S[k][~held] for k in S}, vocab, None, epochs=epochs, hidden=hidden, he=he, seed=f, log=lambda s: None)
            P[held] = predict(net, {k: S[k][held] for k in S})
            print(f"fold {f + 1}/{folds}: 外した候補 {int(held.sum())}、一致率 {float((P[held].argmax(1) == S['y'][held]).mean()):.4f}", flush=True)
            if dev is not None: PD = PD + predict(net, dev) / folds
        np.save(sys.argv[3], P)
        if dev is not None: print("=== 教師モデルの平均(dev)"); report(PD, dev)
    elif mode == "cv":
        # 並行版(dev)を作品単位で分け、合成データ+残りの dev で学習して、外した作品を当てる
        folds = int(arg("--folds", "5")); epochs = int(arg("--epochs", "5")); hidden = tuple(int(x) for x in arg("--hidden", "256,128").split(","))
        rep = int(arg("--rep", "3")); he = int(arg("--he", "16")); seeds = int(arg("--seeds", "1")); outp = arg("--out")
        vocab = json.load(open(arg("--vocab") or os.path.splitext(sys.argv[2])[0] + ".vocab.json", encoding="utf-8"))
        S = dict(np.load(sys.argv[2])); V = dict(np.load(sys.argv[3]))
        works = np.unique(V["work"]); np.random.default_rng(1).shuffle(works)
        P = np.zeros((len(V["y"]), NCLS), dtype=np.float32)
        for f in range(folds):
            held = np.isin(V["work"], works[f::folds])
            tr = {k: np.concatenate([S[k]] + [V[k][~held]] * rep) for k in S}
            te = {k: V[k][held] for k in V}
            print(f"fold {f + 1}/{folds}: 学習 {len(tr['y'])} 候補(dev {int((~held).sum())}×{rep})、検証 {int(held.sum())}", flush=True)
            acc = 0
            for sd in range(seeds):
                net = train(tr, vocab, None, epochs=epochs, hidden=hidden, he=he, seed=sd, log=lambda s: None)
                acc = acc + predict(net, te)
            P[held] = acc / seeds
            report(P[held], te, taus=(0.9, 0.98, 0.995))
        print("=== 全体(交差検証)"); report(P, V)
        if outp: np.save(outp, P)
    elif mode == "export":
        import torch
        tau = float(arg("--tau", "0.98")); over = float(arg("--over", "0")); back = float(arg("--back", "0")); unc = float(arg("--unc", "0"))
        export([torch.load(mp) for mp in sys.argv[2].split(",")], sys.argv[3], tau, over, back, unc)
    elif mode == "eval":
        import torch
        nerr = int(arg("--errors", "0")); lp = arg("--lines"); pp_ = arg("--preds")
        D = dict(np.load(sys.argv[3]))
        if pp_: P = np.load(pp_)
        else:                                                   # MODEL.pt はカンマ区切りで複数(平均する)
            P = 0; paths = sys.argv[2].split(",")
            for mp in paths:
                ck = torch.load(mp); net = make_net(ck["vocab"], ck["hidden"], he=ck.get("he", 0), hbits=ck.get("hbits", HBITS), nh=ck.get("nh", 4)); net.load_state_dict(ck["state"])
                P = P + predict(net, D) / len(paths)
        report(P, D)
        if nerr and lp:
            lines = list(read_lines([lp])); pc = P[:, 1:].argmax(1) + 1; pp = P[np.arange(len(P)), pc]
            for name, sel in (("誤変換", (D["eng"] == 0) & (D["y"] == 0) & (pp >= 0.98)), ("見逃し", (D["eng"] == 0) & (D["y"] > 0) & (pp < 0.5))):
                ks = np.nonzero(sel)[0]; print(f"--- {name} {len(ks)}")
                for k in ks[np.argsort(-pp[ks])][:nerr]:
                    d = lines[D["line"][k]]; i = int(D["idx"][k]); m = d["m"]
                    print(f"  {pp[k]:.3f} {m[max(0, i - 10):i]}【{m[i]}→{MAPS[int(pc[k])].get(m[i])} 底本 {d['g'][i]}】{m[i + 1:i + 9]}")


def export(cks, out, tau, over=0.0, back=0.0, unc=0.0):
    """ブラウザ用: 重みを 8 ビットに量子化し、JavaScript のファイル(SK.CONTEXT_MODEL)として書き出す。
    cks が複数なら、同じ語彙で学習した網の集まり(確率を平均して使う)。"""
    def q(a):
        a = np.asarray(a, dtype=np.float32); sc = float(np.abs(a).max()) / 127 or 1.0
        return {"s": list(a.shape), "q": sc, "d": base64.b64encode(np.clip(np.rint(a / sc), -127, 127).astype(np.int8).tobytes()).decode("ascii")}

    def f32(a): return {"s": list(a.shape), "f": base64.b64encode(np.asarray(a, dtype="<f4").tobytes()).decode("ascii")}

    nets = []
    for ck in cks:
        assert ck["vocab"] == cks[0]["vocab"]
        st = {k: v.numpy() for k, v in ck["state"].items()}
        layers = []; k = 0
        while f"mlp.{k}.weight" in st:
            layers.append({"w": q(st[f"mlp.{k}.weight"].T), "b": f32(st[f"mlp.{k}.bias"])}); k += 2      # 重みは [入力][出力] の順
        layers.append({"w": q(st["out.weight"].T), "b": f32(st["out.bias"])})
        nets.append({"hbits": ck.get("hbits", HBITS), "nh": ck.get("nh", 4), "ce": q(st["ce.weight"]), "pe": q(st["pe.weight"]), "fe": q(st["fe.weight"]), "oe": q(st["oe.weight"]),
                     "he": q(st["he.weight"]) if "he.weight" in st else None, "layers": layers})
    vocab = cks[0]["vocab"]
    assert all(len(c) == 1 and ord(c) <= 0xFFFF for c in vocab["chars"])
    # 平仮名だけの語で、エンジンの変換を別の字に上書きするしきい値 over と、取り消して元の字に戻すしきい値 back。
    # unc: これ以上の確率で迷っている字が近くにある時は、その並びを変えない。どれも 0 = 使わない。context.js を参照
    model = {"W": W, "tau": tau, "over": over, "back": back, "unc": unc, "chars": "".join(vocab["chars"]), "pos": vocab["pos"], "cf": vocab["cf"], "nets": nets}
    with open(out, "w", encoding="utf-8") as f:
        f.write("// context-model.js — 文脈モデルの重み(自動生成: python3 train/winmodel.py export)。手で編集しない。\n")
        f.write("(function () {\n  const SK = (globalThis.SK = globalThis.SK || {});\n  SK.CONTEXT_MODEL = ")
        f.write(json.dumps(model, ensure_ascii=False, separators=(",", ":")))
        f.write(";\n})();\n")
    print(out, os.path.getsize(out), "bytes,", len(nets), "nets")


if __name__ == "__main__":
    main()
