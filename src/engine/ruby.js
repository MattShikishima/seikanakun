// ruby.js — ルビの読みを、親文字(漢字)と突き合わせて歴史的仮名にする。
//
//   学校《がっこう》→ がくかう、今日《きょう》→ けふ、地震《じしん》→ ぢしん、会《かい》→ くわい。
//   読みだけを見ても 字音仮名遣い は決まらない(こう = かう・こう・かふ・くわう)ので、親文字で決める:
//     1. 語の表(ruby-table.js の words: 訓読み・熟字訓・例外・送り仮名のある語の語幹 遮《さえぎ》)
//     2. 漢字だけの語は、読みを 1 字ずつの音読みに切り分けて、字ごとの歴史的な音(jion)から組み立てる
//        (連濁・半濁音・促音の形も作る)。一通りに切り分けられない時・分からない字がある時は決めない。
//     3. 表に無い当て字(男児《おとこ》)は、その読み(3 字以上)の語がどれも同じ綴りなら、それを使う(read)
//   決められない時は、これまでどおり読みだけを変換する(和語の規則)。train/lexicon.py の compose と同じ手順。
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  let T = null;
  const pairs = (a, b) => { const m = new Map(); for (let i = 0; i < a.length; i++) m.set(a[i], b[i]); return m; };
  const VOICE = pairs("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだじずでどばびぶべぼ");     // 現代仮名の連濁(ち→じ・つ→ず)
  const VOICE_H = pairs("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだぢづでどばびぶべぼ");   // 歴史的仮名の連濁(ち→ぢ・つ→づ)
  const HANDAKU = pairs("はひふへほ", "ぱぴぷぺぽ");
  const CAND = /[わいうえおじず]|[おこそとのほもよろごぞどぼぽ]う/;       // 歴史的仮名と食い違い得る読み
  const KANJI_ONLY = /^[一-鿿㐀-䶿豈-﫿々〆ヶ]+$/;
  const HIRA_ONLY = /^[ぁ-ゖ]+$/;
  const big = (s) => SK.fullSizeKana(s);
  const fixed = (r) => !CAND.test(big(r)) && !r.includes("か") && !r.includes("が");

  function init() {
    const src = SK.RUBY;
    if (!src) return null;
    const words = new Map(), jion = new Map(), on = new Map(), read = new Map();
    for (const l of (src.read || "").split("\n")) { const k = l.indexOf("\t"); if (k > 0) read.set(l.slice(0, k), l.slice(k + 1)); }
    for (const l of src.words.split("\n")) { const k = l.lastIndexOf("\t"); if (k > 0) words.set(l.slice(0, k), l.slice(k + 1)); }
    for (const l of src.jion.split("\n")) { const k = l.lastIndexOf("\t"); if (k > 0) jion.set(l.slice(0, k), l.slice(k + 1)); }
    for (const l of src.on.split("\n")) { const k = l.indexOf("\t"); if (k > 0) on.set(l.slice(0, k), l.slice(k + 1).split(" ")); }
    T = { words, jion, on, read };
    return T;
  }

  // 音読み r が熟語の中で取り得る形 → [形, 連濁 "v" / 半濁音 "p" / "", 促音か]
  function variants(r, first, last) {
    const out = [[r, "", false]], seen = new Set([r]);
    const add = (x, v, s) => { if (!seen.has(x)) { seen.add(x); out.push([x, v, s]); } };
    if (!first) {
      if (VOICE.has(r[0])) add(VOICE.get(r[0]) + r.slice(1), "v", false);
      if (HANDAKU.has(r[0])) add(HANDAKU.get(r[0]) + r.slice(1), "p", false);
    }
    if (!last && r.length >= 2 && "くきちつ".includes(r[r.length - 1])) {
      for (const [x, v] of out.slice()) add(x.slice(0, -1) + "っ", v, true);
    }
    return out;
  }
  // もとの音の歴史的仮名から、連濁・促音の形を作る(中 ちゆう → ぢゆう、学 がく → がく(かう))
  function derive(h, v, soku) {
    if (v === "v" && VOICE_H.has(h[0])) h = VOICE_H.get(h[0]) + h.slice(1);
    else if (v === "p" && HANDAKU.has(h[0])) h = HANDAKU.get(h[0]) + h.slice(1);
    else if (v) return null;
    if (soku) { const e = h[h.length - 1]; h = h.slice(0, -1) + ("ちつふ".includes(e) ? "つ" : e); }   // 一緒 いつしよ・学校 がくかう
    return h;
  }

  // 漢字だけの語の読みを 1 字ずつに切り分けて組み立てる。loose: 語の途中の 1 字(三階 の 階《がい》)として、連濁・促音の形も許す
  function compose(base, reading, loose) {
    const chars = Array.from(base);
    if (chars.length > 6) return null;
    for (let i = 1; i < chars.length; i++) if (chars[i] === "々") chars[i] = chars[i - 1];
    const sols = new Map();
    const acc = [];
    (function go(k, at) {
      if (sols.size > 1) return;
      if (k === chars.length) {
        if (at === reading.length) {
          const key = acc.map((a) => a[0]).join("\u0001");
          if (!sols.has(key)) sols.set(key, []);
          sols.get(key).push(acc.slice());
        }
        return;
      }
      const rs = T.on.get(chars[k]);
      if (!rs) return;
      for (const r of rs) {
        for (const [form, v, soku] of variants(r, !loose && k === 0, !loose && k === chars.length - 1)) {
          if (reading.startsWith(form, at)) { acc.push([form, r, v, soku]); go(k + 1, at + form.length); acc.pop(); }
        }
      }
    })(0, 0);
    if (sols.size !== 1) return null;
    const alts = sols.values().next().value;
    let out = "";
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k], p = alts[0][k][0];
      // 同じ形になるもとの音が複数ある字(一 = いち・いつ → いっ)は、もとの音を決めない
      let base0 = alts[0][k][1], v = alts[0][k][2], soku = alts[0][k][3];
      for (const a of alts) if (a[k][1] !== base0 || a[k][2] !== v || a[k][3] !== soku) { base0 = null; break; }
      const isSoku = base0 !== null && soku && base0 !== p;                  // 促音の形は、もとの音から作る
      let x = isSoku ? null : (T.jion.get(ch + "\t" + p) || (fixed(p) ? big(p) : null));
      if (!x && base0 !== null && base0 !== p) {
        const bh = T.jion.get(ch + "\t" + base0) || (fixed(base0) ? big(base0) : null);
        if (bh) x = derive(bh, v, soku);
      }
      if (!x) return null;
      out += x;
    }
    return out;
  }

  // 親文字 base・読み reading(平仮名)の歴史的仮名。決められなければ null。
  SK.rubyHist = function (base, reading) {
    if (!T && !init()) return null;
    if (!base || !HIRA_ONLY.test(reading)) return null;
    const w = T.words.get(base + "\t" + reading);
    if (w !== undefined) return w;
    if (!KANJI_ONLY.test(base)) return null;
    let h = compose(base, reading, false);
    if (h === null && Array.from(base).length === 1) h = compose(base, reading, true);
    // 表に無い当て字(男児《おとこ》・表面《うわべ》): その読みの語がどれも同じ綴りなら、それを使う
    if (h === null && T.read.has(reading)) h = T.read.get(reading);
    return h;
  };

  // ルビの読み 1 つの変換。親文字で決まればそれを、決まらなければ読みだけを変換する(SK.convert)。
  SK.convertRuby = function (base, reading, tokenizer, useOdoriji, useFallback, style) {
    const h = base ? SK.rubyHist(base, reading) : null;
    if (h !== null) return useOdoriji ? SK.odoriji(h) : h;
    // 漢字 1 字に付いた 2 字までの読み(愕《おど》く・困《こう》じる)は語の断片なので、読みだけでは変えない(おど → をど の誤りが多い)
    if (base && reading.length <= 2 && HIRA_ONLY.test(reading) && KANJI_ONLY.test(base) && Array.from(base).length === 1) return big(reading);
    return SK.convert(reading, tokenizer, useOdoriji, useFallback, style);
  };
})();
