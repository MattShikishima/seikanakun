"""bertexport.py — 語の見分け用の大きなモデル(ModernBERT)を、拡張機能に取り込めるファイル(.skm)にする
  export OUT.pt MODEL.skm 名前 [しきい値]     学習した網(bigmodel.py train の出力)を書き出す(環境変数 MODELS は bigmodel.py と同じ)
  fixture OUT.skm OUT.json                    回帰テスト用の、でたらめな重みの小さなモデルと、PyTorch で計算した答え

ファイルの形(数はすべてリトルエンディアン):
  "SEIKANA1"(8 バイト) / 見出しの長さ u32 / 見出し(JSON, UTF-8) / 64 の倍数まで 0 / 配列
  見出しの arrays = { 名前: { o: 配列の始まりからの位置, s: 形, t: "i8"|"f32"|"i32"|"u8" } }。行列は行ごとの目盛り(名前.q)を掛けて戻す 8 ビット。
  readings = 読み\\t綴り\\t綴り… の行。cls・bias は読みの順に、「語ではない」「表に無い別の語」、綴り… の分だけ並ぶ。
  sha256 は見出しの最後の値。その 64 字を 0 にしたファイル全体の SHA-256
  tok.text(\\0 で区切つた字句)・tok.score(点)・tok.id(網の番号。-1 = 語彙から落としたので 1 字ずつに分ける)
読む側は src/engine/bert.js。docs/models.md「モデルのファイル」"""
import sys, os, json, hashlib, numpy as np

def write(out, sd, cfg, voc, ids, special, byte, readings, meta):
    """sd: 重み(numpy)、cfg: transformers の設定、voc: [(字句, 点)]、ids: 字句 → 網の番号(-1 = 無し)、readings: [(読み, [綴り…])]"""
    A, B, pos = {}, [], 0
    def put(k, a):
        nonlocal pos
        a = np.ascontiguousarray(a); b = a.tobytes(); pad = -pos % 16; B.append(b"\0" * pad); pos += pad
        A[k] = dict(o=pos, s=list(a.shape), t={"int8": "i8", "float32": "f32", "int32": "i32", "uint8": "u8"}[a.dtype.name]); B.append(b); pos += len(b)
    def i8(k, w):
        q = np.abs(w).max(1) / 127; q[q == 0] = 1
        put(k, np.clip(np.rint(w / q[:, None]), -127, 127).astype(np.int8)); put(k + ".q", q.astype(np.float32))
    i8("emb", sd["m.embeddings.tok_embeddings.weight"]); put("emb.norm", sd["m.embeddings.norm.weight"])
    for i in range(cfg.num_hidden_layers):
        p = f"m.layers.{i}."
        if i: put(f"{i}.an", sd[p + "attn_norm.weight"])
        i8(f"{i}.qkv", sd[p + "attn.Wqkv.weight"]); i8(f"{i}.o", sd[p + "attn.Wo.weight"]); put(f"{i}.mn", sd[p + "mlp_norm.weight"]); i8(f"{i}.wi", sd[p + "mlp.Wi.weight"]); i8(f"{i}.wo", sd[p + "mlp.Wo.weight"])
    put("norm", sd["m.final_norm.weight"]); i8("hd", sd["h.dense.weight"]); put("hn", sd["h.norm.weight"]); i8("cls", sd["cls"]); put("bias", sd["bias"].astype(np.float32))
    assert not any("\0" in w for w, _ in voc)
    put("tok.id", np.array(ids, np.int32)); put("tok.score", np.array([s for _, s in voc], np.float32)); put("tok.text", np.frombuffer("\0".join(w for w, _ in voc).encode(), np.uint8))
    H = dict(format=1, kind="modernbert", **meta, special=special, bytes=byte, readings="\n".join("\t".join([r, *s]) for r, s in readings), arrays=A, sha256="0" * 64)      # sha256 は最後に置く: この 64 字を 0 にしたファイル全体の値
    h = json.dumps(H, ensure_ascii=False, separators=(",", ":")).encode(); pre = b"SEIKANA1" + len(h).to_bytes(4, "little") + h; pre += b"\0" * (-len(pre) % 64)
    f = bytearray(pre + b"".join(B)); at = 12 + len(h) - 66; assert f[at - 1:at + 65] == b'"' + b"0" * 64 + b'"'; f[at:at + 64] = hashlib.sha256(f).hexdigest().encode()
    open(out, "wb").write(f); print(out, round((len(pre) + pos) / 1e6, 2), "MB 層", cfg.num_hidden_layers, "読み", len(readings))

def conf(c, l, w, r):
    rp = c.rope_parameters                                                    # transformers 5: 大域・局所の注意ごとに持つ
    return dict(dim=c.hidden_size, inter=c.intermediate_size, layers=c.num_hidden_layers, heads=c.num_attention_heads, every=next((i for i in range(1, c.num_hidden_layers) if c.layer_types[i] == "full_attention"), c.num_hidden_layers), theta=[float(rp[k]["rope_theta"]) for k in ("full_attention", "sliding_attention")], eps=c.norm_eps, left=l, word=w, right=r)

def export(pt, out, name, tau="0.85"):
    import bigmodel as big
    net, V = big.load(pt); sd = {k: v.detach().float().cpu().numpy() for k, v in net.state_dict().items() if v.is_floating_point()}
    rs, _ = big.tab(V); ix = net.ix.numpy(); rows = [int(ix[i, k]) for i, r in enumerate(rs) for k in range(2 + len(V["spell"][r]))]; sd["cls"] = sd["C.weight"][rows]; sd["bias"] = sd["b.weight"][:, 0][rows]
    t = json.load(open(big.MODELS + "/30m/tokenizer.json")); to = {k: i for i, k in enumerate(json.load(open(big.MODELS + "/keep.json")))}; voc = t["model"]["vocab"]; sp = {a["content"] for a in t["added_tokens"]}; v = {w: i for i, (w, _) in enumerate(voc)}
    write(out, sd, net.m.config, [("" if w in sp else w, s) for w, s in voc], [to.get(i, -1) for i in range(len(voc))], {k: to[v[w]] for k, w in dict(cls="<cls>", sep="<sep>", mask="<mask>", open="（", close="）").items()},
          [to.get(v["<0x%02X>" % i], 0) for i in range(256)], [(r, V["spell"][r]) for r in rs], dict(name=name, license="MIT（元のモデル: sbintuitions/modernbert-ja）", tau=float(tau), keep=float(tau), config=conf(net.m.config, big.LM, big.SM, big.RM)))

def fixture(out, js):
    import torch
    from transformers import ModernBertConfig, ModernBertForMaskedLM
    torch.manual_seed(3); g = np.random.default_rng(3)
    ch = list("、。はがをにのでたしじんあつけさいようこえき火事家台風地震公園講演（）"); byte = ["<0x%02X>" % i for i in range(256)]; two = ["じしん", "こう", "えん", "した", "が、", "こうえ"]
    voc = [("", 0.), ("", 0.), ("", 0.)] + [(b, -20.) for b in byte] + [(c, -float(g.uniform(5, 9))) for c in ch] + [(w, -float(g.uniform(6, 11))) for w in two]; at = {w: i for i, (w, _) in enumerate(voc) if w}
    ids = list(range(len(voc))); ids[at["こうえ"]] = -1                      # 語彙から落とした字句は 1 字ずつになる
    c = ModernBertConfig(vocab_size=len(voc), hidden_size=16, intermediate_size=24, num_hidden_layers=4, num_attention_heads=2, layer_types=["full_attention" if i % 3 == 0 else "sliding_attention" for i in range(4)], local_attention=128, rope_parameters=dict(full_attention=dict(rope_type="default", rope_theta=160000.), sliding_attention=dict(rope_type="default", rope_theta=10000.)), norm_eps=1e-5, pad_token_id=0, attn_implementation="eager", tie_word_embeddings=False)
    m = ModernBertForMaskedLM(c).eval()
    with torch.no_grad():
        # 重みは初めから 8 ビットに丸めておく(答えの違ひが、丸めではなく計算の誤りだけになるやうに)
        rnd = lambda w: (lambda q: (w / q).round() * q)(w.abs().amax(1, keepdim=True) / 127)
        for k, p in m.named_parameters(): p.copy_(torch.randn_like(p) * (.5 if p.ndim > 1 else .2) + (0. if p.ndim > 1 else 1.))
        for k, p in m.named_parameters(): p.ndim > 1 and p.copy_(rnd(p))
    R = [("じしん", ["ぢしん", "じしん"]), ("こうえん", ["こうゑん", "かうえん", "こうえん"])]; K = sum(2 + len(s) for _, s in R); cl = rnd(torch.randn(K, 16) * .6); b = torch.randn(K) * .3
    sd = {("h" + k[4:] if k.startswith("head.") else "m" + k[5:]): v.numpy() for k, v in m.state_dict().items() if k.startswith(("head.", "model."))}; sd["cls"] = cl.numpy(); sd["bias"] = b.numpy()
    # 字句の切り分けも tokenizers で作る(bert.js の実装と突き合はせる)
    from tokenizers import Tokenizer, models, pre_tokenizers
    tk = Tokenizer(models.Unigram([(w or f"<{i}>", s) for i, (w, s) in enumerate(voc)], unk_id=0, byte_fallback=True)); tk.pre_tokenizer = pre_tokenizers.Metaspace(replacement="▁", prepend_scheme="never", split=False)
    def enc(s):
        o = []
        for i in tk.encode(s, add_special_tokens=False).ids: o += [i] if ids[i] >= 0 else [at[x] for x in voc[i][0]]
        return o
    q = []; base = {"じしん": 0, "こうえん": 4}
    for l, r, x in [("けさ、", "じしん", "があった。"), ("", "じしん", "をした"), ("公園の", "こうえん", "講演のこうえんがA 😀、た。じしんした。"), ("家事はがをにのでたしじんあつけさいようこえき、火事はがをにのでた", "こうえん", "")]:
        i = [1] + enc(l)[-20:] + enc(r)[:8] + [at["（"]]; p = len(i); i += [2, at["）"]] + enc(x)[:18] + [0]
        with torch.no_grad(): h = m.head(m.model(input_ids=torch.tensor([i])).last_hidden_state)[0, p]
        n = 2 + len(dict(R)[r]); a = base[r]; q.append(dict(l=l, r=r, x=x, ids=i, p=[round(float(v), 5) for v in (cl[a:a + n] @ h + b[a:a + n]).softmax(0)]))
    write(out, sd, c, [(w, s) for w, s in voc], ids, dict(cls=1, sep=0, mask=2, open=at["（"], close=at["）"]), [at[x] for x in byte], R, dict(name="回帰テスト用", license="MIT", tau=.5, keep=.5, config=conf(c, 20, 8, 18)))
    json.dump(q, open(js, "w"), ensure_ascii=False, indent=0); print([x["p"] for x in q])
if __name__ == "__main__": {"export": export, "fixture": fixture}[sys.argv[1]](*sys.argv[2:])
