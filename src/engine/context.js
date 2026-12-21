// context.js — 文脈モデル: 規則と辞書が変えなかった仮名を、前後の文脈から歴史的仮名へ直す(任意の設定)。
//
// 候補の仮名(わ い う え お じ ず、お段+う)ごとに、前後 W 字と形態素の情報から 5 クラスを選ぶ小さな
// ニューラルネット(窓つき MLP)を数個。重みは context-model.js(train/winmodel.py が生成)。
//   0 そのまま / 1 ハ行(は ひ ふ へ ほ) / 2 ワ行(ゐ ゑ を) / 3 ぢ・づ / 4 あ段(かう・さう・やう)
// 確率がしきい値以上の時だけ変える。特徴量の作り方は train/winmodel.py の prep と同じにすること。
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  const MAPS = [null,
    { "わ": "は", "い": "ひ", "う": "ふ", "え": "へ", "お": "ほ" },
    { "い": "ゐ", "え": "ゑ", "お": "を" },
    { "じ": "ぢ", "ず": "づ" },
    {}];
  { const o = "おこそとのほもよろごぞどぼぽ", a = "あかさたなはまやらがざだばぱ"; for (let i = 0; i < o.length; i++) MAPS[4][o[i]] = a[i]; }
  const NCLS = 5;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  let M = null; // 展開した重み

  function bytes(b64) {
    const bin = atob(b64), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function q8(t) { // 8 ビット量子化 → Float32Array
    const b = bytes(t.d), a = new Float32Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = (b[i] > 127 ? b[i] - 256 : b[i]) * t.q;
    return a;
  }
  function f32(t) {
    const b = bytes(t.f);
    return new Float32Array(b.buffer, 0, b.length >> 2);
  }

  function init() {
    const src = SK.CONTEXT_MODEL;
    if (!src) return null;
    const W = src.W, NW = 2 * W + 1;
    const charId = new Map();
    for (let i = 0; i < src.chars.length; i++) charId.set(src.chars.charCodeAt(i), i + 5);
    const posId = new Map(src.pos.map((p, i) => [p, i + 1]));
    const cfId = new Map(src.cf.map((p, i) => [p, i + 1]));
    const emb = (t) => ({ d: q8(t), n: t.s[1] });
    // 網は複数あってよい(同じ特徴量で別々に学習したもの。確率を平均する)
    const nets = src.nets.map((nt) => {
      const ce = emb(nt.ce), pe = emb(nt.pe), fe = emb(nt.fe), oe = emb(nt.oe), he = nt.he ? emb(nt.he) : null;
      const layers = nt.layers.map((l) => ({ w: q8(l.w), b: f32(l.b), nin: l.w.s[0], nout: l.w.s[1] }));
      // 入力の並び: 字 NW×ce | 語境界 NW | 品詞 3×pe | 活用形 2×fe | 語内の位置 2×oe | 語のハッシュ 4×he
      const oB = NW * ce.n, oP = oB + NW, oF = oP + 3 * pe.n, oO = oF + 2 * fe.n, oH = oO + 2 * oe.n;
      // 品詞・活用形・語内の位置は種類が少ないので、1 層目への寄与を先に作っておく(slot ごと)
      const l0 = layers[0], pre = (e, off, slots) => {
        const rows = e.d.length / e.n, t = [];
        for (let sl = 0; sl < slots; sl++) {
          const a = [];
          for (let r = 0; r < rows; r++) { const v = new Float32Array(l0.nout); addEmb(v, l0.w, l0.nout, off + sl * e.n, e, r); a.push(v); }
          t.push(a);
        }
        return t;
      };
      return { ce, he, layers, oB, oH, hmask: (1 << nt.hbits) - 1, cache: new Map(), hcache: new Map(),
               small: [pre(pe, oP, 3), pre(fe, oF, 2), pre(oe, oO, 2)], h: layers.map((l) => new Float32Array(l.nout)) };
    });
    M = { W, NW, tau: src.tau, charId, posId, cfId, nets, useHash: nets.some((nt) => nt.he) };
    return M;
  }

  function unkId(c) {
    if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || c === 0x3005) return 1;
    if (c >= 0x30A0 && c <= 0x30FF) return 2;
    if (c >= 0x3040 && c <= 0x309F) return 3;
    return 4;
  }
  function fnv(s) { // FNV-1a 32 ビット(UTF-16 の符号単位ごと)
    let h = 0x811C9DC5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return h;
  }

  // 1 層目への寄与: 入力 j 番目からの n 次元ベクトル v(emb の row 行)を h に足す
  function addEmb(h, w, nout, inOff, e, row) {
    const d = e.d, n = e.n, base = row * n;
    for (let j = 0; j < n; j++) {
      const x = d[base + j];
      if (x === 0) continue;
      const wo = (inOff + j) * nout;
      for (let o = 0; o < nout; o++) h[o] += x * w[wo + o];
    }
  }
  // 字の埋め込みの寄与は (位置, 字) ごとに使い回す(よく出る字は限られる)
  function charContrib(N, pos, id) {
    const key = pos * 65536 + id;
    let v = N.cache.get(key);
    if (v) return v;
    const l = N.layers[0];
    v = new Float32Array(l.nout);
    addEmb(v, l.w, l.nout, pos * N.ce.n, N.ce, id);
    if (N.cache.size < 8000) N.cache.set(key, v);
    return v;
  }

  function hashContrib(N, slot, id) {
    const key = slot * 65536 + id;
    let v = N.hcache.get(key);
    if (v) return v;
    const l = N.layers[0];
    v = new Float32Array(l.nout);
    addEmb(v, l.w, l.nout, N.oH + slot * N.he.n, N.he, id);
    if (N.hcache.size < 8000) N.hcache.set(key, v);
    return v;
  }

  // 候補 1 つの確率を out[0..4] に足す(取り得ないクラスは 0)
  function forward(N, ids, starts, i, feats, hashes, legal, out) {
    const { W, NW } = M, layers = N.layers, l0 = layers[0], h0 = N.h[0], n0 = l0.nout;
    h0.set(l0.b);
    for (let k = 0; k < NW; k++) {
      const p = i - W + k;
      if (p < 0 || p >= ids.length) continue;         // 範囲外は PAD(埋め込み 0、境界 0)
      const v = charContrib(N, k, ids[p]);
      for (let o = 0; o < n0; o++) h0[o] += v[o];
      if (starts[p]) { const wo = (N.oB + k) * n0; for (let o = 0; o < n0; o++) h0[o] += l0.w[wo + o]; }
    }
    const sm = N.small;
    for (let k = 0; k < 7; k++) {
      const v = k < 3 ? sm[0][k][feats[k]] : k < 5 ? sm[1][k - 3][feats[k]] : sm[2][k - 5][feats[k]];
      for (let o = 0; o < n0; o++) h0[o] += v[o];
    }
    if (N.he) for (let k = 0; k < 4; k++) {
      const v = hashContrib(N, k, hashes[k] & N.hmask);
      for (let o = 0; o < n0; o++) h0[o] += v[o];
    }
    let x = h0;
    for (let li = 1; li < layers.length; li++) {
      const l = layers[li], h = N.h[li], nin = l.nin, nout = l.nout;
      h.set(l.b);
      for (let j = 0; j < nin; j++) {
        const v = x[j];
        if (v <= 0) continue;                         // ReLU
        const wo = j * nout;
        for (let o = 0; o < nout; o++) h[o] += v * l.w[wo + o];
      }
      x = h;
    }
    let mx = x[0];
    for (let c = 1; c < NCLS; c++) if (legal[c] && x[c] > mx) mx = x[c];
    let sum = 0;
    for (let c = 0; c < NCLS; c++) if (c === 0 || legal[c]) sum += Math.exp(x[c] - mx);
    for (let c = 0; c < NCLS; c++) if (c === 0 || legal[c]) out[c] += Math.exp(x[c] - mx) / sum;
  }

  // text を解析した pieces(SK.analyze の途中結果)のうち、エンジンが変えなかった候補の仮名を直す。
  //   tau: しきい値(省略時はモデルの既定値)。返り値: 変えた字数。
  SK.contextApply = function (text, pieces, tau) {
    if (!M && !init()) return 0;
    if (!(tau > 0)) tau = M.tau;
    const n = text.length, m = SK.fullSizeKana(text);
    const T = pieces.length;
    // トークンが本文を隙間なく覆っていること
    let at = 0;
    for (const p of pieces) { if (p.start !== at) return 0; at += p.L; }
    if (at !== n || m.length !== n) return 0;

    const ids = new Uint16Array(n), starts = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const c = text.charCodeAt(i); ids[i] = M.charId.get(c) || unkId(c); }
    const tag = (p) => p.t.pos + (p.t.pos_detail_1 && p.t.pos_detail_1 !== "*" ? "-" + p.t.pos_detail_1 : "");
    const posOf = new Array(T), cfOf = new Array(T);
    for (let k = 0; k < T; k++) {
      starts[pieces[k].start] = 1;
      posOf[k] = M.posId.get(tag(pieces[k])) || 0;
      cfOf[k] = M.cfId.get(pieces[k].t.conjugated_form || "*") || 0;
    }
    const feats = new Int32Array(7), hashes = new Uint32Array(4), legal = [0, 0, 0, 0, 0], out = new Float64Array(NCLS);
    let changed = 0;
    for (let k = 0; k < T; k++) {
      const p = pieces[k];
      if (p.keep) continue;
      // 辞書が「変えない」と決めた語(向う・或いは・報い 等)と、規則が別の語と見て変えなかった語(こう こう・せいの高い 等)
      if (p.t.skHold || (SK.KEEP && own(SK.KEEP, p.t.surface_form))) continue;
      const conv = SK.fullSizeKana(p.conv);
      if (conv.length !== p.L) continue;               // 長さの変わる語には触れない
      const st = p.start, en = st + p.L;
      let res = null;
      for (let i = st; i < en; i++) {
        const ch = m[i];
        if (conv[i - st] !== ch) continue;             // エンジンが既に変えた字
        let any = false;
        for (let c = 1; c < NCLS; c++) {
          legal[c] = own(MAPS[c], ch) && (c !== 4 || m[i + 1] === "う") ? 1 : 0;
          if (legal[c]) any = true;
        }
        if (!any) continue;
        // 打消の ず(出ず・言わず)は変えない。学習データは文語の 出づ(終止形)を含む戦前の文章なので、
        // 現代文の 出ず を 出づ と読み違えやすい。未知の漢字の動詞(恥|ず 等)は前が動詞にならないので通る。
        if (ch === "ず" && p.t.pos === "助動詞" && k > 0 && pieces[k - 1].t.pos === "動詞") continue;
        feats[0] = posOf[k]; feats[1] = k > 0 ? posOf[k - 1] : 0; feats[2] = k + 1 < T ? posOf[k + 1] : 0;
        feats[3] = cfOf[k]; feats[4] = k > 0 ? cfOf[k - 1] : 0;
        feats[5] = Math.min(i - st, 7); feats[6] = Math.min(en - 1 - i, 7);
        if (M.useHash) {
          const S = text.slice(st, en), o = String(i - st);
          const prev = k > 0 ? text.slice(pieces[k - 1].start, st) : "^";
          const nxt = k + 1 < T ? text.slice(en, en + pieces[k + 1].L) : "$";
          const base = p.t.basic_form && p.t.basic_form !== "*" ? p.t.basic_form : p.t.surface_form;
          hashes[0] = fnv("s\t" + S + "\t" + o);          // 表の大きさに合わせるのは網ごと(forward)
          hashes[1] = fnv("b\t" + base + "\t" + o);
          hashes[2] = fnv("p\t" + prev + "\t" + S + "\t" + o);
          hashes[3] = fnv("n\t" + S + "\t" + o + "\t" + nxt);
        }
        // 網を順に評価し、残りが全部 1.0 でも平均がしきい値に届かないと分かったら打ち切る(結果は同じ)
        out.fill(0);
        const NN = M.nets.length;
        let best = 1, done = 0;
        for (; done < NN; ) {
          forward(M.nets[done++], ids, starts, i, feats, hashes, legal, out);
          best = 1;
          for (let c = 2; c < NCLS; c++) if (out[c] > out[best]) best = c;
          if (out[best] + (NN - done) < tau * NN) break;
        }
        if (done === NN && out[best] / NN >= tau) {
          if (!res) res = p.conv.split("");
          res[i - st] = MAPS[best][ch];
          changed++;
        }
      }
      if (res && p.L >= 4 && p.L % 2 === 0) {
        // 畳語(こわごわ・そわそわ)は前半と後半をそろえる(片方だけ直した こはごわ にしない)
        const h = p.L / 2;
        for (let j = 0; j < h; j++) {
          if (m[st + j] !== m[st + j + h]) continue;
          const a = res[j] !== conv[j], b = res[j + h] !== conv[j + h];
          if (a && !b && conv[j + h] === m[st + j + h]) res[j + h] = res[j];
          else if (b && !a && conv[j] === m[st + j]) res[j] = res[j + h];
        }
      }
      if (res) { p.conv = res.join(""); p.rule = p.rule ? p.rule + "+model" : "model"; p.cand = false; }
    }
    return changed;
  };
})();
