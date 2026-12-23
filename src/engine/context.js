// context.js — 文脈モデル: 規則と辞書が変えなかった仮名を、前後の文脈から歴史的仮名へ直す(任意の設定)。
//   仮名書きの語では、規則が変えた仮名も見直す(下の「上書き」)。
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
  const ALL_HIRA = /^[ぁ-ゖー]+$/;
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
      // 入力の並び: 字 NW×ce | 語境界 NW | 品詞 3×pe | 活用形 2×fe | 語内の位置 2×oe | 語のハッシュ nh×he(0.8.0 は 4、0.9.0 は 10)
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
      return { ce, he, nh: he ? nt.nh || 4 : 0, layers, oB, oH, hmask: (1 << nt.hbits) - 1, cache: new Map(), hcache: new Map(),
               small: [pre(pe, oP, 3), pre(fe, oF, 2), pre(oe, oO, 2)], h: layers.map((l) => new Float32Array(l.nout)) };
    });
    M = { W, NW, tau: src.tau, over: src.over || 0, back: src.back === undefined ? src.over || 0 : src.back, unc: src.unc || 0, gap: src.gap || 3, charId, posId, cfId, nets, nh: Math.max(...nets.map((nt) => nt.nh)) };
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
    if (N.hcache.size < 20000) N.hcache.set(key, v);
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
    for (let k = 0; k < N.nh; k++) {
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

  // ---- 採点: 候補の仮名ごとに、クラスの確率(網の平均)を出す ---------------------------------------
  //   返り値 [{ k: トークンの番号, i: 位置, ch: 元の字(大書き), eng: エンジンが変えた先のクラス(0 = 変えていない), pr: 確率[5] }]
  //   エンジンが変えた字は、平仮名だけのトークンの中のものだけを見る(上書きの対象)。
  //   minTh: 上書き・取り消しのしきい値の小さい方(0 = どちらも使わない → エンジンが変えた字は見ない)。
  SK.contextScore = function (text, pieces, minTh) {
    if (minTh === undefined) minTh = 0.5;
    if (!M && !init()) return null;
    const n = text.length, m = SK.fullSizeKana(text);
    const T = pieces.length;
    // トークンが本文を隙間なく覆っていること
    let at = 0;
    for (const p of pieces) { if (p.start !== at) return null; at += p.L; }
    if (at !== n || m.length !== n) return null;

    const ids = new Uint16Array(n), starts = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const c = text.charCodeAt(i); ids[i] = M.charId.get(c) || unkId(c); }
    const tag = (p) => p.t.pos + (p.t.pos_detail_1 && p.t.pos_detail_1 !== "*" ? "-" + p.t.pos_detail_1 : "");
    const posOf = new Array(T), cfOf = new Array(T);
    for (let k = 0; k < T; k++) {
      starts[pieces[k].start] = 1;
      posOf[k] = M.posId.get(tag(pieces[k])) || 0;
      cfOf[k] = M.cfId.get(pieces[k].t.conjugated_form || "*") || 0;
    }
    const feats = new Int32Array(7), hashes = new Uint32Array(10), legal = [0, 0, 0, 0, 0], out = new Float64Array(NCLS);
    const NN = M.nets.length, recs = [];
    for (let k = 0; k < T; k++) {
      const p = pieces[k];
      if (p.keep) continue;
      // 辞書が「変えない」と決めた語(向う・或いは・報い 等)と、規則が別の語と見て変えなかった語(こう こう・せいの高い 等)
      if (p.t.skHold || (SK.KEEP && ((own(SK.KEEP, p.t.surface_form) && (SK.KEEP[p.t.surface_form] === 1 || p.rule)) || (p.t.pos === "動詞" && own(SK.KEEP, p.t.basic_form || ""))))) continue;
      const conv = SK.fullSizeKana(p.conv);
      if (conv.length !== p.L) continue;               // 長さの変わる語には触れない
      const st = p.start, en = st + p.L;
      const hira = ALL_HIRA.test(p.t.surface_form);
      // 接頭語の お・ご(をしやうぐわつ にしない。お|とこ・ほ|の|お は 男・炎 が割れた形)。辞書にある平仮名の固有名詞(みずほ・さおり)
      const after = k + 1 < T ? pieces[k + 1].t.surface_form : "";
      const split = p.t.surface_form === "お" && (/^(わ[りる]|とこ)/.test(after) || (k > 1 && pieces[k - 1].t.surface_form === "の" && pieces[k - 2].t.surface_form === "ほ"));
      // 名前の後半だけ・お を除いた残りだけを変えない(ふじ|わら → ふじはら、お|が|わ → おがは)
      const prev = k > 0 ? pieces[k - 1].t : null, prev2 = k > 1 ? pieces[k - 2].t : null;
      if (p.t.surface_form === "わら" && prev && prev.pos_detail_1 === "固有名詞" && ALL_HIRA.test(prev.surface_form)) continue;
      if (p.t.surface_form === "わ" && prev && prev.surface_form === "が" && prev2 && prev2.surface_form === "お") continue;
      if (hira && ((p.t.pos === "接頭詞" && !split) ||
        (p.t.pos_detail_1 === "固有名詞" && p.t.word_type === "KNOWN" && !own(NOT_NAME, p.t.surface_form)))) continue;
      // 〜ない|よう・知らぬ|よう は 様 に決まっている(意志の よう は続かない)
      if (p.t.surface_form === "よう" && k > 0 && /^(ない|ぬ)$/.test(pieces[k - 1].t.surface_form)) continue;
      // 勢い|づい|て の い は ひ にならない
      const onbin = k + 1 < T && /^五段・[カガ]行イ音便/.test(p.t.conjugated_type || "") && p.t.conjugated_form === "連用タ接続" && /^[てただで]/.test(pieces[k + 1].t.surface_form);
      for (let i = st; i < en; i++) {
        const ch = m[i];
        let eng = 0;
        if (conv[i - st] !== ch) {
          if (!hira || !(minTh > 0)) continue;         // エンジンが既に変えた字(漢字まじりの語は解析が確か)
          for (let c = 1; c < NCLS; c++) if (own(MAPS[c], ch) && MAPS[c][ch] === conv[i - st] && (c !== 4 || m[i + 1] === "う")) eng = c;
          if (!eng) continue;
        }
        let any = false;
        for (let c = 1; c < NCLS; c++) {
          legal[c] = own(MAPS[c], ch) && (c !== 4 || m[i + 1] === "う") ? 1 : 0;
          if (legal[c]) any = true;
        }
        if (!any) continue;
        if (onbin && i === en - 1) continue;
        if (ch === "じ" && /[ぁぃぇぉ]/.test(text[i + 1] || "")) continue;                                      // なんじぇい
        // 打消の ず(出ず・言わず)は変えない。学習データは文語の 出づ(終止形)を含む戦前の文章なので、
        // 現代文の 出ず を 出づ と読み違えやすい。未知の漢字の動詞(恥|ず 等)は前が動詞にならないので通る。
        if (!eng && ch === "ず" && p.t.pos === "助動詞" && k > 0 && pieces[k - 1].t.pos === "動詞") continue;
        feats[0] = posOf[k]; feats[1] = k > 0 ? posOf[k - 1] : 0; feats[2] = k + 1 < T ? posOf[k + 1] : 0;
        feats[3] = cfOf[k]; feats[4] = k > 0 ? cfOf[k - 1] : 0;
        feats[5] = Math.min(i - st, 7); feats[6] = Math.min(en - 1 - i, 7);
        if (M.nh) {
          const S = text.slice(st, en), o = String(i - st);
          const prev = k > 0 ? text.slice(pieces[k - 1].start, st) : "^";
          const nxt = k + 1 < T ? text.slice(en, en + pieces[k + 1].L) : "$";
          const base = p.t.basic_form && p.t.basic_form !== "*" ? p.t.basic_form : p.t.surface_form;
          hashes[0] = fnv("s\t" + S + "\t" + o);          // 表の大きさに合わせるのは網ごと(forward)
          hashes[1] = fnv("b\t" + base + "\t" + o);
          hashes[2] = fnv("p\t" + prev + "\t" + S + "\t" + o);
          hashes[3] = fnv("n\t" + S + "\t" + o + "\t" + nxt);
        }
        if (M.nh > 4) {
          // 解析器の語の切り方に頼らない特徴: 候補を含む平仮名の並び [a, b) の中の、候補のまわりの字。
          // 漢語を仮名で書くと解析器は こう|りつ・せい|かつ のように割るので、上の 4 個は当てにならない。
          let a = i, b = i + 1;
          while (a > 0 && isHira(text.charCodeAt(a - 1))) a--;
          while (b < n && isHira(text.charCodeAt(b))) b++;
          const lo = Math.max(a, i - 2), mid = text.slice(lo, Math.min(b, i + 3)) + "\t" + (i - lo), wlo = Math.max(a, i - 5);
          hashes[4] = fnv("f\t" + text.slice(i, Math.min(b, i + 4)));                          // 候補から後ろへ 4 字まで
          hashes[5] = fnv("k\t" + text.slice(Math.max(a, i - 3), i + 1));                      // 候補から前へ 4 字まで
          hashes[6] = fnv("c\t" + mid);                                                       // 前後 2 字ずつ
          hashes[7] = fnv("w\t" + text.slice(wlo, Math.min(b, i + 6)) + "\t" + (i - wlo));    // 前後 5 字ずつ
          hashes[8] = fnv("l\t" + (a > 0 ? text[a - 1] : "^") + "\t" + mid);                  // 並びの直前の字と
          hashes[9] = fnv("r\t" + mid + "\t" + (b < n ? text[b] : "$"));                      // 並びの直後の字と
        }
        out.fill(0);
        forward(M.nets[0], ids, starts, i, feats, hashes, legal, out);
        // 変えていない字で、1 つ目の網がほぼ確実に「そのまま」と言うなら、残りの網は見ない(大半の候補はここで終わる)
        // エンジンが変えた字で、1 つ目の網がエンジンに賛成なら、残りの網がどう言っても平均はしきい値に届かない。
        // 届き得る場合でも、1 つ目の網がほぼ確実にエンジンと同じなら残りは見ない(取り消しのしきい値 0.7 では上の式が
        // いつも成り立つので、これが無いと変えた字ごとに 4 つの網を全部計算する。調整用の作品と見本 204 万字で出力は同じ)
        let done = 1;
        if (eng ? (1 - out[eng]) + (NN - 1) >= NN * minTh && out[eng] < SURE : 1 - out[0] >= QUICK) for (; done < NN; done++) forward(M.nets[done], ids, starts, i, feats, hashes, legal, out);
        const pr = new Float64Array(NCLS);
        for (let c = 0; c < NCLS; c++) pr[c] = out[c] / done;
        recs.push({ k, i, ch, eng, pr });
      }
    }
    return recs;
  };
  const QUICK = 0.02, SURE = 0.98;
  // 辞書では人名・地名でも、平仮名で書いてあればふつうの語のことが多いもの(見たまえ・二人のあいだ)
  const NOT_NAME = { "たまえ": 1, "あいだ": 1, "しおり": 1, "あわ": 1, "さかい": 1, "かしわ": 1, "ゆう": 1, "まい": 1, "こずえ": 1 };
  const isHira = (c) => (c >= 0x3041 && c <= 0x3096) || c === 0x30fc;

  // ---- 判定: 採点の結果から、どの字をどう変えるかを決める -------------------------------------------
  //   tau  エンジンが変えなかった字を変えるしきい値
  //   over 平仮名だけの語で、エンジンの変換をモデルが別の字に上書きするしきい値(0 = しない)
  //   back 同じく、エンジンの変換を取り消して元の字に戻すしきい値(0 = しない)。規則とモデルが食い違う時は
  //        「迷ったら変えない」に倒すので、over より低くてよい
  //   unc  「迷っている」と見る下限。近く(同じ平仮名の並びで gap 字以内)に迷っている字がある間は、モデルは
  //        その並びを変えない(こうじょう の よ だけ直した こうじやう のような半端な語を作らない)。0 = この規則を使わない
  //   返り値 [{ rec, to }](to = 置き換える字)
  SK.contextDecide = function (m, recs, opts) {
    const { tau, over, back, unc, gap } = opts;
    const N = recs.length, state = new Array(N), cls = new Int8Array(N);
    for (let r = 0; r < N; r++) {
      const { eng, pr } = recs[r];
      if (eng) {
        let top = 0;
        for (let c = 1; c < NCLS; c++) if (pr[c] > pr[top]) top = c;
        cls[r] = top;
        const th = top === 0 ? back : over;
        state[r] = top === eng ? "E" : th > 0 && pr[top] >= th ? "O" : "D";       // 一致 / 上書き / 食い違うが確信なし
      } else {
        let best = 1;
        for (let c = 2; c < NCLS; c++) if (pr[c] > pr[best]) best = c;
        cls[r] = best;
        state[r] = pr[best] >= tau ? "C" : unc > 0 && pr[best] >= unc ? "U" : "K"; // 変える / 迷う / そのまま
      }
    }
    const res = [];
    for (let a = 0; a < N; ) {
      // 近くの候補をひとまとまりにする(間に平仮名以外の字が入れば切る)
      let b = a + 1;
      while (b < N && unc > 0 && recs[b].i - recs[b - 1].i <= gap && HIRA_RUN.test(m.slice(recs[b - 1].i, recs[b].i + 1))) b++;
      let doubt = false;
      for (let r = a; r < b; r++) if (state[r] === "U") doubt = true;
      for (let r = a; r < b; r++) {
        const rec = recs[r];
        if (state[r] === "C" && !doubt) res.push({ rec, to: MAPS[cls[r]][rec.ch] });
        else if (state[r] === "O") res.push({ rec, to: cls[r] ? MAPS[cls[r]][rec.ch] : rec.ch });
      }
      a = b;
    }
    return res;
  };
  const HIRA_RUN = /^[ぁ-ゖー]+$/;

  // 前半と後半が清濁の違いだけで同じか(こわごわ・しみじみ)
  function doubled(s) {
    const h = s.length / 2, seion = (c) => c.normalize("NFD")[0];
    for (let j = 0; j < h; j++) if (seion(s[j]) !== seion(s[j + h])) return false;
    return true;
  }

  // text を解析した pieces(SK.analyze の途中結果)の仮名を、文脈モデルで直す。返り値: 変えた字数。
  //   ・エンジンが変えなかった候補の仮名を、確率が tau 以上なら歴史的仮名へ。
  //   ・上書き: 平仮名だけのトークンでは、エンジンが変えた仮名も見る。漢語を仮名で書くと解析器が助詞や動詞に割り
  //     (こうりつ → こう|りつ、せいかつ → せい|かつ、いろ → 居ろ)、規則がその断片を変えてしまう(かうりつ・せゐかつ・ゐろ)。
  //     モデルが別のクラス(そのまま も含む)を over 以上の確率で選ぶ時は、そちらに従う。
  SK.contextApply = function (text, pieces, tau, opts) {
    if (!M && !init()) return 0;
    const o = Object.assign({ tau: M.tau, over: M.over, back: M.back, unc: M.unc, gap: M.gap }, opts || {});
    if (tau > 0) o.tau = tau;
    const recs = SK.contextScore(text, pieces, Math.min(o.over > 0 ? o.over : 1, o.back > 0 ? o.back : 1) * (o.over > 0 || o.back > 0 ? 1 : 0));
    if (!recs || !recs.length) return 0;
    const m = SK.fullSizeKana(text);
    const changes = SK.contextDecide(m, recs, o);
    if (!changes.length) return 0;
    const touched = new Map(); // トークンの番号 → 出力の字の配列
    for (const { rec, to } of changes) {
      const p = pieces[rec.k];
      if (!touched.has(rec.k)) touched.set(rec.k, { res: p.conv.split(""), before: SK.fullSizeKana(p.conv) });
      touched.get(rec.k).res[rec.i - p.start] = to;
    }
    for (const [k, { res, before }] of touched) {
      const p = pieces[k], st = p.start;
      if (p.L >= 4 && p.L % 2 === 0 && doubled(m.substr(st, p.L))) {
        // 畳語(こわごわ・そわそわ)は前半と後半をそろえる(片方だけ直した こはごわ にしない)。勢い|づい は畳語ではない
        const h = p.L / 2;
        for (let j = 0; j < h; j++) {
          if (m[st + j] !== m[st + j + h]) continue;
          const a = res[j] !== before[j], b = res[j + h] !== before[j + h];
          if (a && !b && before[j + h] === m[st + j + h]) res[j + h] = res[j];
          else if (b && !a && before[j] === m[st + j]) res[j] = res[j + h];
        }
      }
      p.conv = res.join(""); p.rule = p.rule ? p.rule + "+model" : "model"; p.cand = false;
    }
    return changes.length;
  };
})();
