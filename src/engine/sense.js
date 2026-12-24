// sense.js — 仮名で書いた語の見分け(設定「仮名で書いた語も見分ける」)
//
//   仮名だけで書いた語(じしん・こうえん・かじ)は、どの語かで歴史的仮名が違ふ(地震 ぢしん・自信 じしん、
//   公園 こうゑん・講演 かうえん、火事 くわじ・家事 かじ)。平仮名の並びのうち、語の表の読みに一致する所を
//   1 つずつ、前後 32 字から「語ではない / 表に無い別の語 / 表の綴りのどれか」に分ける小さなニューラルネット
//   (sense-model.json と sense-model.bin、train/sensemodel.py が生成)で採点し、確率がしきい値以上の所だけ書き換へる。
//     ・綴りが変はる語 → その綴りにする(長さが変はつてもよい: かじ → くわじ、きょう → けふ)
//     ・綴りが変はらない語(じしん＝自信)→ 規則や文脈モデルが付けた変換を取り消す
//   解析器の見立てによる歯止め: 辞書にある副詞・助詞・助動詞・感動詞・接続詞・連体詞・接頭詞・代名詞を
//   切る所や、ちやうどその語の所、長音符の付く所は採点もしない。規則の変換を取り消すのは、
//   仮名だけのトークンに付いた変換だけ。
//   特徴量の作り方は train/sensemodel.py の Bag と同じにすること(32 ビットのハッシュ)。
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  let M = null;

  function bytes(b64) {
    const bin = atob(b64), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function q8(t) {
    if (t.a) return t.a;                           // senseLoad が作つた配列
    const b = bytes(t.d), a = new Float32Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = (b[i] > 127 ? b[i] - 256 : b[i]) * t.q;
    return a;
  }
  function f32(t) { if (t.a) return t.a; const b = bytes(t.f); return new Float32Array(b.buffer, 0, b.length >> 2); }

  // 重みを渡す。meta = sense-model.json の中身、buf = sense-model.bin の中身(ArrayBuffer か Uint8Array)。
  // 重みは 10 MB ほどあるので、設定が入つてゐる時だけ呼ぶ側(background.js・worker.js)が読み込む。
  SK.senseLoad = function (meta, buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const src = Object.assign({}, meta);
    for (const k in meta.arrays) {
      const a = meta.arrays[k];
      if (a.f) { const f = new Float32Array(a.n >> 2); for (let i = 0; i < f.length; i++) f[i] = dv.getFloat32(a.o + 4 * i, true); src[k] = { a: f }; }
      else { const f = new Float32Array(a.n); for (let i = 0; i < a.n; i++) f[i] = dv.getInt8(a.o + i) * a.q; src[k] = { a: f, s: a.s }; }
    }
    SK.SENSE_MODEL = src; M = null;
    return true;
  };
  // Node の道具(試験・採点)用: PREFIX.json と PREFIX.bin を読む
  SK.senseLoadFiles = function (prefix) {
    const fs = require("fs");
    return SK.senseLoad(JSON.parse(fs.readFileSync(prefix + ".json", "utf8")), fs.readFileSync(prefix + ".bin"));
  };

  function init() {
    const src = SK.SENSE_MODEL;
    if (!src) return null;
    const charId = new Map();
    [...src.chars].forEach((c, i) => { charId.set(c.codePointAt(0), i + 2); });      // 番号は字ごと(sensemodel.py と同じ)。BMP の外の字も 1 つと数へる
    const base = new Int32Array(src.ncls.length + 1);
    for (let i = 0; i < src.ncls.length; i++) base[i + 1] = base[i] + src.ncls[i];
    const readings = new Map();
    let maxLen = 0;
    for (const l of src.readings.split("\n")) {
      const f = l.split("\t"), r = f[1], sp = f.slice(2);
      readings.set(r, { id: +f[0], sp });
      if (r.length > maxLen) maxLen = r.length;
    }
    M = { ctx: src.ctx, B: 1 << src.bits, dim: src.dim, tau: src.tau, keep: src.keep, charId, readings, maxLen, base, names: src.names ? new Set(src.names.split(" ")) : null, proper: src.proper ? new Set(src.proper.split(" ")) : null,
          emb: q8(src.emb), remb: q8(src.remb), rdim: src.remb.s[1],
          l1w: q8(src.l1w), l1b: f32(src.l1b), nin: src.l1w.s[0], hid: src.l1w.s[1],
          l2w: q8(src.l2w), l2b: f32(src.l2b), out: src.l2w.s[1],
          cls: q8(src.cls), bias: f32(src.bias),
          rcache: new Map(), wfar: !!src.wfar, WB: src.wbits ? 1 << src.wbits : 0, wc: src.wc || 0, wide: src.wide ? q8(src.wide) : null };
    SIDE_X = new Int32Array(M.ctx + 2); SIDE_V = new Float32Array(M.dim);
    return M;
  }

  // ---- 採点 ----
  // 1 層目は入力の和に線形なので、「左の文脈(始まりの位置で決まる)」「右の文脈(終はりの位置で決まる)」「読み」の
  // 3 つに分けて計算し、使ひ回す(同じ位置から始まる候補・同じ位置で終はる候補が多い)。
  let SIDE_X = null, SIDE_V = null;      // side() の作業用(毎回作らない)
  const GROUPS = [[0, 1, 4, 3, 2, 1], [1, 2, 4, 3, 2, 1], [0, 3, 10, 9, 8, 0], [1, 4, 10, 9, 8, 0], [0, 5, 0, 0, 0, 0], [1, 5, 0, 0, 0, 0]];
  // 片側の文脈: at = 候補の始まり(right = false)または終はりの次(right = true)。返り値 { h: 1 層目への寄与, f: 特徴のハッシュ }
  function side(ids, at, right) {
    const C = M.ctx, D = M.dim, H = M.hid, EMB = M.emb, W = M.l1w, MASK = M.B - 1, wfar = M.wfar, n = ids.length;
    const X = SIDE_X, x = SIDE_V;
    for (let j = 0; j < C + 2; j++) { const q = right ? at + j : at - 1 - j; X[j] = j < C && q >= 0 && q < n ? ids[q] : 0; }
    const h = new Float32Array(H), f = M.WB ? [] : null;
    for (let g = right ? 1 : 0; g < 6; g += 2) {
      const G = GROUPS[g], tag97 = G[1] * 97, nu = G[2] || C, nb = G[2] ? G[3] : C - 1, nt = G[4], pos = G[5], keepF = f && (g >= 4 || !wfar);
      x.fill(0);
      let cnt = 0;
      // 1 字・2 字・3 字の並び(kind = 1・2・3)。ハッシュは train/sensemodel.py の Bag.grams と同じ 32 ビットの演算
      for (let kind = 1; kind <= 3; kind++) {
        const lim = kind === 1 ? nu : kind === 2 ? nb : nt;
        for (let k = 0; k < lim; k++) {
          if (X[k + kind - 1] <= 0) continue;
          const a = X[k], b = kind >= 2 ? X[k + 1] : 0, c = kind === 3 ? X[k + 2] : 0;
          let v = (Math.imul(a, 1000003) + Math.imul(b, 998244353) + Math.imul(c, 19260817) + Math.imul(tag97 + kind * 13 + (pos ? k + 1 : 0), 7919)) >>> 0;
          v = (v ^ (v >>> 15)) >>> 0; v = Math.imul(v, 0x2C1B3C6D) >>> 0; v = (v ^ (v >>> 12)) >>> 0;
          if (keepF) f.push(v);
          const e = (v & MASK) * D;
          for (let d = 0; d < D; d++) x[d] += EMB[e + d];
          cnt++;
        }
      }
      const sc = g >= 2 && cnt > 1 ? 1 / cnt : 1;
      for (let d = 0; d < D; d++) {
        const v = x[d] * sc;
        if (v === 0) continue;
        const wo = (g * D + d) * H;
        for (let o = 0; o < H; o++) h[o] += v * W[wo + o];
      }
    }
    return { h, f };
  }
  function readPart(rd) {
    let h = M.rcache.get(rd);
    if (h) return h;
    const H = M.hid;
    h = new Float32Array(H);
    for (let d = 0; d < M.rdim; d++) { const v = M.remb[rd * M.rdim + d], wo = (6 * M.dim + d) * H; for (let o = 0; o < H; o++) h[o] += v * M.l1w[wo + o]; }
    if (M.rcache.size > 4000) M.rcache.clear();
    M.rcache.set(rd, h);
    return h;
  }
  // 候補(読みの番号 rd、選択肢の数 K)の、選択肢ごとの確率。Lp・Rp は side() の結果
  function score(Lp, Rp, rd, K) {
    const H = M.hid, O = M.out, rp = readPart(rd), z = new Float32Array(O), b1 = M.l1b, W2 = M.l2w, CL = M.cls, lh = Lp.h, rh = Rp.h;
    z.set(M.l2b);
    for (let j = 0; j < H; j++) { const v = b1[j] + lh[j] + rh[j] + rp[j]; if (v <= 0) continue; const wo = j * O; for (let o = 0; o < O; o++) z[o] += v * W2[wo + o]; }
    const lg = new Float64Array(K), c0 = M.base[rd];
    for (let k = 0; k < K; k++) { let s = M.bias[c0 + k]; const wo = (c0 + k) * O; for (let o = 0; o < O; o++) s += z[o] * CL[wo + o]; lg[k] = s; }
    if (M.WB) {
      const key = Math.imul(rd, 0x9E3779B1) >>> 0, wc = Math.min(M.wc, K);
      for (const fs of [Lp.f, Rp.f]) for (let q = 0; q < fs.length; q++) {
        let w = (fs[q] ^ key) >>> 0;
        w = Math.imul(w, 0x85EBCA6B) >>> 0; w = (w ^ (w >>> 13)) >>> 0; w = Math.imul(w, 0xC2B2AE35) >>> 0; w = (w ^ (w >>> 16)) >>> 0;
        const e = (w & (M.WB - 1)) * M.wc;
        for (let k = 0; k < wc; k++) lg[k] += M.wide[e + k];
      }
    }
    let mx = -Infinity, sum = 0;
    for (let k = 0; k < K; k++) if (lg[k] > mx) mx = lg[k];
    for (let k = 0; k < K; k++) { lg[k] = Math.exp(lg[k] - mx); sum += lg[k]; }
    for (let k = 0; k < K; k++) lg[k] /= sum;
    return lg;
  }

  // 文の中の候補を採点し、確信の高いものを返す: [{ i, n, sp("" = 綴りの変はらない語), p }]。重なりは確率の高い方。
  // allow(i, n, 読み) が偽を返す候補は採点しない(歯止めに掛かる所。採点の手間の大半はここで省ける)。
  //   big: 取り込んだモデル(bert.js の bertModel)があれば、綴りの割れる読みの確率をそちらに尋ねる。
  //   bigMode "scan" = 計算済みの所だけ使ひ、残りは数へるだけ(SK.SENSE_WAIT。頁を先に出して、後で尋ね直すため)
  const P0 = 0.8;                                    // 小さいモデルが「語ではない」と見る確率がこれより大きい所は尋ねない
  SK.SENSE_WAIT = 0;
  SK.senseScore = function (text, tau, keep, allow, big, bigMode) {
    if (!M && !init()) return [];
    const ids = new Int32Array(text.length);
    const cmap = new Int32Array(text.length + 1); let cn = 0;
    for (let j = 0; j < text.length;) { const c = text.codePointAt(j); cmap[j] = cn; ids[cn++] = M.charId.get(c) || (c > 0xffff && !(c >= 0x20000 && c < 0x40000) ? M.charId.get(0x1F60A) : 1); j++; if (c > 0xffff) cmap[j++] = cn - 1; }
    cmap[text.length] = cn; const cids = ids.subarray(0, cn);
    const found = [];
    const re = /[ぁ-ゖ]+/g;
    let m;
    while ((m = re.exec(text))) {
      const a = m.index, b = a + m[0].length;
      const rs = new Map();   // 終はりの位置 → 右の文脈
      for (let i = a; i < b - 1; i++) {
        let Lp = null;
        rs.delete(i + 1);
        for (let n = 2, top = Math.min(M.maxLen, b - i); n <= top; n++) {
          const r = M.readings.get(text.substr(i, n));
          if (!r) continue;
          if (allow && !allow(i, n, text.substr(i, n))) continue;
          if (!Lp) Lp = side(cids, cmap[i], false);
          let Rp = rs.get(i + n);
          if (!Rp) rs.set(i + n, Rp = side(cids, cmap[i + n], true));
          if (SK.SENSE_STAT) SK.SENSE_STAT.cand++;
          let p = score(Lp, Rp, r.id, 2 + r.sp.length), sps = r.sp, t1 = tau, t2 = keep;
          if (SK.SENSE_HOOK) SK.SENSE_HOOK(text, i, n, p, r.sp);        // 学習の道具(train/sensespots.cjs)用
          const rd = text.substr(i, n), br = big && r.sp.length >= 2 && p[0] <= P0 ? big.readings.get(rd) : null;
          if (br) {
            const l = text.slice(Math.max(0, i - 32), i), x = text.substr(i + n, 32), q = bigMode === "scan" ? big.known(l, rd, x) : big.ask(l, rd, x);
            if (q) { p = q; sps = br.sp; t1 = big.head.tau; t2 = big.head.keep; } else { SK.SENSE_WAIT++; if (SK.SENSE_ASK) SK.SENSE_ASK.push([l, rd, x]); }
          }
          let kb = 2;
          for (let k = 3; k < p.length; k++) if (p[k] > p[kb]) kb = k;
          const s = sps[kb - 2];
          if (s === "-") continue;                              // 語の表に無い綴り(書き出しの時に落としたもの)
          if (s !== SK.fullSizeKana(rd)) { if (p[kb] >= t1) found.push({ i, n, sp: s, p: p[kb] }); }
          else if (p[kb] >= t2) found.push({ i, n, sp: "", p: p[kb] });
        }
      }
    }
    found.sort((x, y) => y.p - x.p);
    const used = new Uint8Array(text.length), res = [];
    for (const f of found) {
      let free = true;
      for (let j = f.i; j < f.i + f.n; j++) if (used[j]) { free = false; break; }
      if (!free) continue;
      used.fill(1, f.i, f.i + f.n);
      res.push(f);
    }
    return res.sort((x, y) => x.i - y.i);
  };

  // 調べもの用: 読み rd が text に現れる所ごとの、選択肢の確率
  SK.senseDebug = function (text, rd) {
    if (!M && !init()) return [];
    const ids = new Int32Array(text.length), r = M.readings.get(rd), res = [];
    for (let j = 0; j < text.length; j++) ids[j] = M.charId.get(text.charCodeAt(j)) || 1;
    if (r) for (let i = text.indexOf(rd); i >= 0; i = text.indexOf(rd, i + 1)) res.push({ i, sp: r.sp, p: Array.from(score(side(ids, i, false), side(ids, i + rd.length, true), r.id, 2 + r.sp.length)) });
    return res;
  };

  // 手を出さない読み。調整用の作品で、語の表の語でない所を変へてしまつた読み:
  //   ずえ(図会 づゑ。月ずえ・行くすえ の 末 は ずゑ)・げしょう(化粧 の連濁。〜でげしょう)・
  //   おり(折 をり。下り・降り・織り は おり)・じい(爺 ぢい。還すまじい)
  //   そのほかは、仮名で書いてあればふつうは別の語(いい・もう・どう・ちょうど)か、珍しい語の方を選んでしまふ読み(うなじ → 海路 うなぢ)
  const OFF = new Set(("ずえ げしょう おり じい " +
    "あいそ いい いいわけ いいん いじ いち いちよう いっちょう いま うえ うか うなじ うほう えもん おいおい おいおいおいおい おいたち おう おうおう おうち おうふ おおい おこ がそ がっ かっか かっこ かやく がわ かんかん かんしょ きょうふ ほうなん くれない こう こうか こうゆう こっか " +
    "さえん しかつ しばい しよ しんじょ ずし そう ちい ちゅうい ちょうど つむじ ていい てんかん とい どう どうか どうよ とうざ とうさん ない ないか ないこう はいい はいはい ふじさん ぶい へいわ ほい ほうほう ほうりん ぼくが ほしい " +
    "まい むこう むじ めい ものいい もう もうし もうしん もうそう もうどう もっかい ゆう ゆうかん ゆうぎ ようすい ようやく よい らっきょう るいそう ろう").split(" "));
  // 人名と紛れる所。漢字によって綴りの変はる名前(かれん = 可憐・花蓮、こうへい = 公平・康平)は、仮名からは決まらないので変へない:
  //   敬称の前と、姓のすぐ後ろ。読みの一覧はモデルの表(names。IPADIC の名・姓で、綴りの一つに決まらないもの)
  //   かりん(花梨)・あおい(葵) は人の名の方がずつと多いので、植物と分かる所だけ
  const HONOR = /^(?:さん|ちゃん|くん|君|さま|様|氏|先生|先輩|選手|嬢|たん(?![ぁ-ゖ])|っち(?![ぁ-ゖ]))/;
  const TITLE = new Set("おく おば おさ おうま せんどう しまい きょうし こうし いえ むかい じょう".split(" "));       // 奥様・講師の先生・お嬢ちゃん
  const PLANT = { くわりん: [/^$/, /^(?:の(?:実|木|花|はちみつ|蜂蜜|シロップ|砂糖)|酒|のど|エキス|シロップ|ジャム|ゼリー)/],
                  あふひ: [/(?:たち|ふゆ|ふた|とろろ)$/, /^(?:祭|まつり|の(?:紋|花|葉)|科)/] };
  const plant = (text, i, n, sp) => { const c = PLANT[sp]; return !c || c[0].test(text.slice(Math.max(0, i - 3), i) || "x") || c[1].test(text.slice(i + n)); };
  function nameish(text, i, n, rd, prev) {
    if (!M.names) return false;
    const h = /^(.{2,})(?:さん|くん|ちゃん|さま)$/.exec(rd);
    if (h && M.names.has(h[1]) && !TITLE.has(h[1])) return true;                               // りょうさん(量産)
    // 名前の途中の候補(よう|へいくん)。名前より前に仮名が続く所は見ない
    for (let s = i; s >= Math.max(0, i - 4) && /[ぁ-ゖ]/.test(text[s]); s--) {
      if (s < i && s > 0 && /[ぁ-ゖ]/.test(text[s - 1])) continue;
      for (let m = i + n - s; m <= 6; m++) { const w = text.substr(s, m); if (m > n && M.names.has(w) && !TITLE.has(w) && HONOR.test(text.slice(s + m, s + m + 4))) return true; }
    }
    if (!M.names.has(rd)) return false;
    if (!TITLE.has(rd) && HONOR.test(text.slice(i + n, i + n + 4))) return true;
    return !!prev && prev.start + prev.L === i && prev.t.pos_detail_2 === "人名" && /^[一-鿿々ヶ]{2,}$/.test(prev.t.surface_form);
  }
  const FUNC = new Set(["副詞", "感動詞", "助動詞", "助詞", "接続詞", "連体詞", "フィラー", "接頭詞"]);
  const func = (p) => p.t.word_type === "KNOWN" && (FUNC.has(p.t.pos) || p.t.pos_detail_1 === "代名詞");
  const HAN = /[^ぁ-ゖー]/;

  // 形式名詞(よう・せい・ほう)や補助動詞(いる)が、文法どほりに前の語を受けてゐるか。さういふ所の変換は規則が確か
  function licensed(p, prev) {
    if (p.t.word_type !== "KNOWN" || p.t.pos_detail_1 !== "非自立" || !prev || prev.t.word_type !== "KNOWN") return false;
    const q = prev.t;
    if (p.t.pos === "名詞") return q.pos === "連体詞" || q.pos === "動詞" || q.pos === "形容詞" || q.pos === "助動詞" || (q.pos === "助詞" && (q.surface_form === "の" || q.surface_form === "が"));
    return q.pos === "助詞" && (q.surface_form === "て" || q.surface_form === "で");
  }

  // text を解析した pieces に重ねる。opts: { tau, keep, names(偽なら、名前にしか無い読みは見ない), noLen(長さの変はる綴りは使はない) }。返り値: 変へた所の数。
  SK.senseApply = function (text, pieces, opts) {
    if (!M && !init()) return 0;
    const o = Object.assign({ tau: M.tau, keep: M.keep }, opts || {});
    if (!/[ぁ-ゖ]{2}/.test(text)) return 0;
    const own = new Array(text.length).fill(null);
    for (const p of pieces) for (let k = 0; k < p.L; k++) own[p.start + k] = p;
    // 歯止め: 候補 [i, i+n) に手を出してよいか
    const allow = (i, n, rd) => {
      const a = own[i], b = own[i + n - 1];
      if (!a || !b) return false;
      if (OFF.has(rd) || (!o.names && M.proper && M.proper.has(rd)) || nameish(text, i, n, rd, i > 0 ? own[i - 1] : null)) return false;
      if (text[i + n] === "ー" || (rd === "れんが" && text[i - 1] === "の") || (rd === "ふじ" && /^(さん|の山)/.test(text.slice(i + n)))) return false;       // がっきー(あだ名)・女湯ののれんが・富士山
      if (rd === "おっと" && !/[ぁ-ゖァ-ヺ一-鿿々]$/.test(text.slice(0, i)) && !/^[がはもをにとのや、]/.test(text.slice(i + n))) return false;      // おっと(感動詞)。夫 は助詞が続く
      if ((a.start !== i && HAN.test(a.t.surface_form.slice(0, i - a.start))) || (b.start + b.L !== i + n && HAN.test(b.t.surface_form.slice(i + n - b.start)))) return false;   // 漢字の語の送り仮名・接頭語から始まる・終はる(沈|まず・低|いそう・な|お寺)
      if (a !== b && /^助/.test(a.t.pos) && b.start + b.L !== i + n && b.L >= 4 && b.t.word_type === "KNOWN" && b.t.pos === "名詞") return false;      // だけ|な|おにぎり
      const pre = text.slice(Math.max(0, i - 6), i), post = text.slice(i + n, i + n + 6);
      if (rd === "いえ" && (/いえ$/.test(pre) || /^[、…]?いえ/.test(post) || (/^[、…・]/.test(post) && !/[ぁ-ゖ一-鿿々]$/.test(pre)))) return false;       // いえいえ・いえ、
      if (rd === "きょう" && /^の(?:都(?!道府県|会|度|電|合|心|内|市|議|民|庁|知|政|立|営)|みやこ)/.test(text.slice(i + n))) return false;       // 京の都
      if (rd === "きょう" && /^(?:[こかじやご]|へい|すけ|いち)(?:さ[んま]|ちゃん|くん|[様君]|先生|先輩)/.test(post)) return false;       // きょうこさん
      if (rd === "あいて" && /[がもは]$/.test(pre) && !/^[はがをにのとだでな]/.test(post)) return false;       // 隙間があいて(空く)。相手 は助詞が続く
      if (rd === "いいだし" && !/^[たてっまぺ]/.test(post)) return false;                       // いい|だしが出る
      if ((rd === "こわ" && /[とど]$/.test(pre) && /^か/.test(post)) || (rd === "かわ" && /^か[らりるれろっ]/.test(post))) return false;       // とこ|わかってる・か|わからない
      if (rd === "おとめ" && /^(?:くだ|下さ|いた|頂|しま|する|して|なさ|に?なり)/.test(post)) return false;       // お止め・お留めください
      if (rd === "ちょうちょう" && !/^(?:[がはのをにもとやへ、。」！]|だ|さん|結|むす)/.test(post)) return false;       // ちょうちょう凄い(超)
      if (rd === "ちょう" && /^(?:[一-鿿]{1,2}(?:し?[いく]|ましい|ましく)|かわい|すご|やば|うれし|たのし|おいし)/.test(post)) return false;       // ちょう羨ましい(超)
      if (/[〜～]$/.test(pre) || (rd === "かじ" && /^か/.test(post))) return false;             // 冷た〜い|あん・かじか沢
      if (rd === "しどう" && /[いうくぐすつぬぶむるただん]$/.test(pre)) return false;           // 熱っぽいし|どうして
      if (rd === "どうり" && !/^(?:[でがをはのだ、。]|に(?:かな|合|あ[わい]|叶|適|反))/.test(post)) return false;       // 思いどうりに(どおり)
      if (rd === "ようする" && /を$/.test(pre)) return false;                                   // 擁する・要する
      if (rd === "いる" && /(?:勇気|根気|度胸|覚悟|手間|時間|お金|費用|許可|説明|注意|準備|コツ|技術|工夫|努力)[がもは]$/.test(pre)) return false;       // 要る
      if (rd === "いる" && /(?:確率|布|紙|糸|砂糖|粉|塩|金|費用|予算|人手|手間|体力)[がはも][^、。人者方子客]{0,6}[くぐ]らい$/.test(text.slice(Math.max(0, i - 14), i))) return false;       // 手間がどれくらいいるか(要る)
      if (rd === "いる" && /^もの/.test(post) && (!/[ぁ-ゖ一-鿿々]$/.test(pre) || /^もの.{0,6}いらない/.test(text.slice(i + n)))) return false;       // いるもの、いらないもの
      if (rd === "はいり" && /^ま[せす]/.test(post) && /[^へにがもでとをてはの、。\s]$/.test(pre) && !(/^ます/.test(post) && /(?:風呂|たくさん|いっぱい|休み)$/.test(pre))) return false;       // 心配は|いりません・レシートは|いりますか
      if (rd === "きょうだい" && /^(?:ぶ(?!んの)|じ[なに]|どころ(?!か[^らたし]))/.test(post)) return false;                // きょう|だいぶ・きょう|だいじな
      if (rd === "こしょう" && /(?:エンジン|クーラー|エアコン|ヒーター|エレベーター|エスカレーター|テレビ|パソコン|モーター|ポンプ|ブレーキ|システム|サーバー|カメラ|レンジ|トイレ|バイク|バス|スマホ|センサー|ミシン|コピー|プリンター|ドア|ストーブ|ロボット|タイヤ|シャッター|スイッチ|ボイラー|シャワー|バッテリー|コンピューター)$/.test(text.slice(Math.max(0, i - 10), i))) return false;       // エレベーターこしょう(故障)
      if (rd === "こうじ" && /^(?:の?(?:おと|音|げんば|現場|中(?!に(?:酵素|菌|でんぷん|デンプン))|ちゅう)|が?(?:うるさ|煩|はじま|始ま|おわ|終わ|つづ|続))/.test(post)) return false;       // 工事のおと。それ以外の仮名の こうじ は麹が多い
      if ((rd === "ぎんか" && /す$/.test(pre)) || (rd === "こくとう" && /^ま(?:[みさいく]|味)/.test(post))) return false;       // 可愛すぎんか・こくと|うまみ
      if (rd === "ながい" && /お$/.test(pre)) return false;                                     // おながいします
      if (rd === "いっしょう" && /^(?:びん|瓶|だき|炊|もち(?!つづ|続|ま|あ)|餅|ます(?!ます)|枡|めし(?!が)|飯)/.test(post)) return false;       // 一升瓶
      if (rd === "ほう" && /^(?:か(?:[、。！？!?]|$)|じゃ)/.test(post) && !/[ぁ-ゖ一-鿿々]$/.test(pre)) return false;       // ほうか、(そうか)
      if (rd === "かいて" && !/^[がをのにとはや]/.test(post)) return false;                     // 書いても。買い手 は助詞が続く
      if (a.start !== i && func(a)) return false;                                              // 語の途中から始まる
      if (a !== b && a.start === i && a.t.word_type === "KNOWN" && a.t.pos === "接頭詞") return false;   // 接頭語から次の語へ続く(お|うち)
      if (b.start + b.L !== i + n && func(b)) return false;                                    // 語の途中で終はる
      if (a === b && a.start === i && a.L === n && func(a) && a.t.pos !== "副詞") return false;   // ちやうどその語(副詞は、とうとう・さんざん のやうに別の語のこともある)
      if (a === b && a.L !== n && a.t.word_type === "KNOWN" && !(a.start === i - 1 && a.L === n + 1 && /^[おご]/.test(a.t.surface_form))) return false;   // 辞書にある 1 語の一部(い|じめ)。お・ご を除いた残りはよい
      const q = own[i + n], nx = q ? q.t.surface_form : "";
      if (a !== b && b.start + b.L === i + n && ((b.t.pos === "接頭詞" && /^[一-鿿]/.test(nx)) || (b.t.surface_form === "わ" && b.t.pos === "助詞"))) return false;   // し|お|見合い・語ってく|わ
      if (/いう$/.test(rd) && /^[てた]/.test(nx)) return false;                                // いう|て・いう|たら(関西の言葉)
      if (rd === "よう" && licensed(a, i > 0 ? own[i - 1] : null)) return false;               // 連体形に続く よう は 様
      if (rd === "しよう" && /^(にも|と(?!の)|か|っ|では|じゃ|[。！!？?]|$)/.test(text.slice(i + n, i + n + 3))) return false;   // しよう(意志)。仕様の・仕様が は採点する
      for (let j = i; j < i + n; j++) { const p = own[j]; if (p.keep || p.span || p.t.skFix || p.conv.length !== p.L) return false; }   // 既に長さの変はつた所・保護された所
      return true;
    };
    const ds = SK.senseScore(text, o.tau, o.keep, allow, o.big, o.bigMode);
    let changed = 0;
    for (const { i, n, sp, p: prob } of ds) {
      const rd = text.substr(i, n);
      if (sp && ((sp.length !== n && o.noLen) || !plant(text, i, n, sp))) continue;
      const a = own[i], b = own[i + n - 1];
      let cur = "", plain = true;
      for (let j = i; j < i + n; j++) {
        const p = own[j]; cur += p.conv[j - p.start];
        // 取り消してよいのは、仮名だけのトークンに付いた変換(疑わん → 疑はん は規則が正しい)で、
        // 前の語を受けた形式名詞・補助動詞(〜のないよう の やう、〜のせい の せゐ、〜ている の ゐる)でないもの
        if (HAN.test(p.t.surface_form) || (p.conv !== p.t.surface_form && licensed(p, j > 0 ? own[p.start - 1] : null))) plain = false;
      }
      if (!sp && (!plain || a.t.basic_form === "いる" || (a !== b && a.t.pos === "感動詞"))) continue;      // 奥さんも|ゐる・はい|さう は取り消さない
      const to = sp || SK.fullSizeKana(rd);
      if (to === cur) continue;
      if (SK.spanReplace(pieces, i, n, to, sp ? "sense" : "sense-keep")) { changed++; const why = rd + "→" + to + " " + prob.toFixed(3) + (a.start !== i || b.start + b.L !== i + n ? " 切" : "") + (a !== b ? " 複" : ""); for (let j = i; j < i + n; j++) own[j].why = why; }
    }
    return changed;
  };
})();
