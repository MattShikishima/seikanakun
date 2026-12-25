// bert.js — 利用者が取り込んだ大きなモデル(ModernBERT)で、仮名で書いた語の選択肢ごとの確率を出す。
//   行列の計算は bert.wasm(源は bert.c)、字句の切り分け(Unigram)はここ。モデルのファイルの形は docs/models.md「モデルのファイル」。
//   使ふのは sense.js だけ: 同梱の小さいモデルが「語らしい」と見た所のうち、綴りの割れる読みをこのモデルに尋ねる。
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  let WASM = null;                       // コンパイル済みの bert.wasm
  SK.bertWasm = async function (bytes) { WASM = await WebAssembly.compile(bytes); };

  // モデルのファイル → { head, arr(名前) }
  SK.modelOpen = function (buf) {
    const u8 = ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), td = new TextDecoder();
    if (u8.length < 12 || td.decode(u8.subarray(0, 8)) !== "SEIKANA1") throw new Error("正仮名くんのモデルのファイルではありません");
    const n = dv.getUint32(8, true), base = Math.ceil((12 + n) / 64) * 64, head = JSON.parse(td.decode(u8.subarray(12, 12 + n)));
    return { head, all: () => u8, sum: () => u8.subarray(12 + n - 66, 12 + n - 2), raw: (k) => { const a = head.arrays[k]; if (!a) return null; const c = a.s.reduce((x, y) => x * y, 1), b = c * (a.t === "f32" || a.t === "i32" ? 4 : 1); if (base + a.o + b > u8.length) throw new Error("モデルのファイルが途中で切れてゐます"); return { u8: u8.subarray(base + a.o, base + a.o + b), n: c, s: a.s, t: a.t }; } };
  };

  // 返す関数から F(ファイル全体)が見えると、読み込んだ後もメモリに残る。使ふ配列だけを写して渡す
  const tokenizer = (F) => split(new Int32Array(F.raw("tok.id").u8.slice().buffer), new Float32Array(F.raw("tok.score").u8.slice().buffer), new TextDecoder().decode(F.raw("tok.text").u8), F.head);
  function split(id, sc, text, H) {
    const map = new Map(), te = new TextEncoder(); let max = 0, low = 0;
    text.split("\0").forEach((w, i) => { if (sc[i] < low) low = sc[i]; if (!w) return; map.set(w, i); if (w.length > max) max = w.length; });
    const single = (ch, o) => { const i = map.get(ch); if (i !== undefined && id[i] >= 0) o.push(id[i]); else for (const b of te.encode(ch)) o.push(H.bytes[b]); };
    // 点の和が最大になる切り方(Unigram)。表に無い字は 1 字ずつバイトの字句にする
    return function (s) {
      s = s.replace(/ /g, "▁");
      const n = s.length, best = new Float64Array(n + 1), from = new Int32Array(n + 1).fill(-1), tk = new Int32Array(n + 1), unk = low - 10;
      for (let i = 0; i < n;) {
        const c = s.codePointAt(i) > 0xffff ? 2 : 1; let one = false;
        for (let l = c; l <= max && i + l <= n; l++) {
          const w = map.get(s.substr(i, l)); if (w === undefined) continue;
          const v = best[i] + sc[w]; if (from[i + l] < 0 || v > best[i + l]) { best[i + l] = v; from[i + l] = i; tk[i + l] = w; }
          if (l === c) one = true;
        }
        if (!one) { const v = best[i] + unk; if (from[i + c] < 0 || v > best[i + c]) { best[i + c] = v; from[i + c] = i; tk[i + c] = -1; } }
        i += c;
      }
      const cut = []; for (let e = n; e > 0; e = from[e]) cut.push(e);
      const o = []; let a = 0;
      for (const e of cut.reverse()) { const w = tk[e]; if (w >= 0 && id[w] >= 0) o.push(id[w]); else for (const ch of s.slice(a, e)) single(ch, o); a = e; }
      return o;
    };
  }

  // 返り値: { readings: Map(読み → { sp, at }), probs(左, 読み, 右) }
  SK.bertModel = function (F) {
    if (!WASM) throw new Error("bert.wasm がまだ無い");
    const E = new WebAssembly.Instance(WASM, {}).exports, mem = E.memory, H = F.head, c = H.config, D = c.dim, M = c.inter, sp = H.special, enc = tokenizer(F), Tm = c.left + c.word + c.right + 5, P = {};
    const need = (n) => { const p = E.alloc(n); if (!p) throw new Error("記憶域が足りません"); return p; };
    for (const k in H.arrays) { if (k.startsWith("tok.")) continue; const a = F.raw(k), p = need(a.u8.length); new Uint8Array(mem.buffer, p, a.u8.length).set(a.u8); P[k] = { p, n: a.n, r: a.s[0] }; }
    // 表: gelu(-8..8)、回転位置(大域・局所)
    const G = need(4100 * 4), cs = c.theta.map(() => need(Tm * (D / c.heads) * 4)), X = need(Tm * D * 4), Y = need(Tm * D * 4), Z = need(Tm * D * 4), Q = need(Tm * Math.max(3 * D, 2 * M) * 4), S = need(Tm * Math.max(D, M) * 2), SC = need(Tm * 4), A = need(Tm * 4), W = need(4096 * 4), F4 = new Float32Array(mem.buffer);
    const erf = (x) => { const s = x < 0 ? -1 : 1, a = Math.abs(x); if (a > 6) return s; let t = a, u = a; if (a < 3) { for (let k = 1; k < 80; k++) { u *= -a * a / k; t += u / (2 * k + 1); } return s * t * 2 / Math.sqrt(Math.PI); } let f = 0; for (let k = 60; k > 0; k--) f = k / 2 / (a + f); return s * (1 - Math.exp(-a * a) / Math.sqrt(Math.PI) / (a + f)); };
    for (let i = 0; i <= 4097; i++) { const x = i / 256 - 8; F4[(G >> 2) + i] = x * 0.5 * (1 + erf(x / Math.SQRT2)); }
    const h = D / c.heads, e = h / 2;
    c.theta.forEach((th, k) => { for (let t = 0; t < Tm; t++) for (let j = 0; j < e; j++) { const w = t / Math.pow(th, 2 * j / h); F4[(cs[k] >> 2) + t * h + j] = Math.cos(w); F4[(cs[k] >> 2) + t * h + e + j] = Math.sin(w); } });
    const I8 = new Int8Array(mem.buffer), mul = (x, T, n, k, y) => E.mul(x, T, n, P[k].p, P[k + ".q"].p, P[k].r, y, S, SC);
    const readings = new Map(); let at = 0;
    for (const l of H.readings.split("\n")) { const f = l.split("\t"); readings.set(f[0], { sp: f.slice(1), at }); at += f.length + 1; }
    function run(ids, q) {
      const T = ids.length;
      for (let t = 0; t < T; t++) { const s = F4[(P["emb.q"].p >> 2) + ids[t]], o = P.emb.p + ids[t] * D, x = (X >> 2) + t * D; for (let j = 0; j < D; j++) F4[x + j] = I8[o + j] * s; }
      E.norm(X, T, D, P["emb.norm"].p, c.eps, X);
      for (let i = 0; i < c.layers; i++) {
        let x = X; if (P[i + ".an"]) { E.norm(X, T, D, P[i + ".an"].p, c.eps, Y); x = Y; }
        mul(x, T, D, i + ".qkv", Q); E.attn(Q, T, D, c.heads, cs[i % c.every ? 1 : 0], Z, A); mul(Z, T, D, i + ".o", Y); E.add(X, Y, T * D);
        E.norm(X, T, D, P[i + ".mn"].p, c.eps, Y); mul(Y, T, D, i + ".wi", Q); E.glu(Q, T, M, G); mul(Q, T, M, i + ".wo", Y); E.add(X, Y, T * D);
      }
      E.norm(X + q * D * 4, 1, D, P.norm.p, c.eps, Y); mul(Y, 1, D, "hd", Z); E.act(Z, D, G); E.norm(Z, 1, D, P.hn.p, c.eps, Y);
    }
    const memo = new Map();              // (左・読み・右) → 確率。設定を変へた時や訳を見る時に、同じ所を何度も計算しない
    const M2 = { readings, head: H, enc, known: (l, rd, r) => memo.get(l + "\t" + rd + "\t" + r), ask(l, rd, r) { const k = l + "\t" + rd + "\t" + r; let p = memo.get(k); if (!p) { if (memo.size > 20000) memo.clear(); memo.set(k, p = M2.probs(l, rd, r)); } return p; }, probs(left, rd, right) {
      const r = readings.get(rd); if (!r) return null;
      const l = enc(left), ids = [sp.cls, ...l.slice(-c.left), ...enc(rd).slice(0, c.word), sp.open], q = ids.length; ids.push(sp.mask, sp.close, ...enc(right).slice(0, c.right), sp.sep);
      run(ids, q);
      const K = r.sp.length + 2, o = new Float64Array(K); E.mul(Y, 1, D, P.cls.p + r.at * D, P["cls.q"].p + r.at * 4, K, W, S, SC);
      let mx = -Infinity, sum = 0; for (let k = 0; k < K; k++) { o[k] = F4[(W >> 2) + k] + F4[(P.bias.p >> 2) + r.at + k]; if (o[k] > mx) mx = o[k]; }
      for (let k = 0; k < K; k++) sum += o[k] = Math.exp(o[k] - mx); for (let k = 0; k < K; k++) o[k] /= sum;
      return o;
    } };
    return M2;
  };

  // 取り込む前の検め。使へなければ訳を投げる。綴りは仮名だけに限る(頁に書き込むものなので)
  SK.modelCheck = async function (buf) {
    const F = SK.modelOpen(buf), H = F.head, c = H.config || {}, bad = (s) => { throw new Error(s); };
    if (H.format !== 1 || H.kind !== "modernbert") bad("この版の正仮名くんでは使へない形のモデルです（形式 " + H.format + "・" + H.kind + "）");
    const int = (x, lo, hi, m) => Number.isInteger(x) && x >= lo && x <= hi && x % m === 0;
    if (!int(c.dim, 8, 4096, 8) || !int(c.inter, 8, 4096, 8) || !int(c.layers, 1, 100, 1) || !int(c.heads, 1, 64, 1) || c.dim % c.heads || c.dim / c.heads % 4 || !int(c.every, 1, 100, 1) || !int(c.left, 1, 200, 1) || !int(c.word, 1, 50, 1) || !int(c.right, 1, 200, 1) || !(c.theta && c.theta.length === 2)) bad("モデルの大きさの記述が正しくありません");
    let K = 0;
    for (const l of H.readings.split("\n")) { const f = l.split("\t"); if (f.length < 2 || !f.every((x, i) => /^[ぁ-ゖァ-ヺー]+$/.test(x) || (i && x === "-"))) bad("モデルの綴りの表が正しくありません"); K += f.length + 1; }
    const D = c.dim, V = F.raw("emb"), want = { emb: [V && V.s[0], D], "emb.norm": [D], norm: [D], hd: [D, D], hn: [D], cls: [K, D], bias: [K] };
    for (let i = 0; i < c.layers; i++) { if (i) want[i + ".an"] = [D]; Object.assign(want, { [i + ".qkv"]: [3 * D, D], [i + ".o"]: [D, D], [i + ".mn"]: [D], [i + ".wi"]: [2 * c.inter, D], [i + ".wo"]: [D, c.inter] }); }
    for (const k in want) { const a = F.raw(k); if (!a || a.s.join() !== want[k].join() || (a.s.length === 2 && (!F.raw(k + ".q") || F.raw(k + ".q").n !== a.s[0]))) bad("モデルの重みが揃つてゐません（" + k + "）"); }
    const id = new Int32Array(F.raw("tok.id").u8.slice().buffer);
    if (id.some((x) => x >= V.s[0]) || [...Object.values(H.special), ...H.bytes].some((x) => !(x >= 0 && x < V.s[0])) || F.raw("tok.score").n !== id.length) bad("モデルの字句の表が正しくありません");
    if (!(H.tau > 0 && H.tau <= 1 && H.keep > 0 && H.keep <= 1)) bad("モデルの閾値が正しくありません");
    // 照合の値(頭の最後の 64 字)は、そこを 0 にしたファイル全体の SHA-256
    { const z = F.sum(), was = z.slice(); z.fill(48); const p = crypto.subtle.digest("SHA-256", F.all()); z.set(was); const d = new Uint8Array(await p); if (Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("") !== H.sha256 || new TextDecoder().decode(was) !== H.sha256) bad("モデルのファイルが壊れてゐます（照合の値が違ひます）"); }
    return F;
  };
})();
