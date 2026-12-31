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

  // 設定「辞書より昔の本に合はせる」(common-table.js): 随分 ずゐぶん・泥鰌 どぜう・途中 とちう。既定の綴りは今の国語辞典の歴史的仮名遣い
  let C = null;
  function common() {
    const src = SK.COMMON;
    if (C || !src) return C;
    const two = (s) => { const m = new Map(); for (const l of s.split("\n")) { const k = l.lastIndexOf("\t"); if (k > 0) m.set(l.slice(0, k), l.slice(k + 1)); } return m; };
    C = { jion: two(src.jion), words: two(src.words), kana: new Map(), word: [], stem: new Map(), max: 0 };
    for (const l of src.kana.split("\n")) {
      const [r, from, to, sure] = l.split("\t");
      if (sure === "2") { C.word.push([r, from, to]); continue; }
      if (!C.kana.has(r)) C.kana.set(r, []);
      C.kana.get(r).push({ from, to, sure: sure === "1", other: sure === "3" });
      if (r.length > C.max) C.max = r.length;
    }
    for (const l of src.stem.split("\n")) { const [v, from, to] = l.split("\t"); C.stem.set(v, [from, to]); }
    return C;
  }
  // 仮名で書いた語に設定を効かせる(SK.analyze の最後の段)。トークンの切れ目から切れ目までの仮名が表の読みに一致する時だけ。
  //   on  設定が入っている: 既定の綴り → 昔の本に多い綴り。既定の綴りが新仮名と同じ(まだ何も決まっていない)なら、読みだけで語が決まるものに限る
  //   off 入っていない: 逆に、文脈モデルが昔の本から覚えた綴り(つくゑ・しんるゐ)を既定の綴りへ戻す
  //   表の印が 2 の語(つくえ・いそうろう)は、その字の並びなら必ずその語と見て、途中の変換がどうであれ綴りを決める
  SK.commonApply = function (text, pieces, on) {
    if (!common()) return;
    const hira = (p) => !p.keep && HIRA_ONLY.test(p.t.surface_form);
    const pick = (r, cur) => {
      const es = C.kana.get(r) || [];
      if (!on) { const e = es.find((x) => x.to === cur); return e && !e.other && cur !== big(r) && !es.some((x) => x.from === cur) ? e.from : null; }
      const e = es.find((x) => x.from === cur && (x.sure || cur !== big(r)));
      return e ? e.to : null;
    };
    const starts = new Set(pieces.map((p) => p.start)).add(text.length);
    for (const [r, from, to] of C.word) {
      for (let at = text.indexOf(r); at >= 0; at = text.indexOf(r, at + 1)) {
        const end = at + r.length;
        if (!(starts.has(at) ? text[at - 1] !== "っ" : text[at - 1] === "の" && /[がを]/.test(text[end] || ""))) continue;   // 春|のけ|はい|が は 春のけはひが。だっ|け|はい は別
        if (r.length < 4 && !starts.has(end)) continue;                                                                    // つく|えんぴつ
        SK.spanReplace(pieces, at, r.length, on ? to : from, "common");
      }
    }
    const noun = (p) => /^(名詞|副詞|接頭詞|フィラー)$/.test(p.t.pos);
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!hira(p)) continue;
      const st = C.stem.get(p.t.basic_form);
      if (st && p.t.pos === "動詞" && p.conv.startsWith(st[on ? 0 : 1])) { SK.spanReplace(pieces, p.start, st[0].length, st[on ? 1 : 0], "common"); continue; }
      let len = 0, cur = "", hit = null;
      for (let j = i; j < pieces.length && hira(pieces[j]) && len < C.max; j++) {
        const q = pieces[j];
        // 解析器の知らない語が後ろの助詞まで含む時(とち|ゅうで)は、その途中で切ってもよい
        const loose = j > i ? /^(助詞|助動詞)$/.test(p.t.pos) || /^(助詞|助動詞|形容詞)$/.test(q.t.pos) : !noun(p);      // ゆるい(形容詞)・に|くるい は 〜類 ではない
        if (j > i && q.conv.length === q.L) {
          for (let k = 1; k < q.L; k++) {
            if (len + k < 4) continue;
            const es = C.kana.get(text.substr(p.start, len + k));
            if (!es || loose || q.t.word_type !== "UNKNOWN" || !"でにのをはがもへと".includes(q.t.surface_form[k])) continue;
            const to = pick(text.substr(p.start, len + k), cur + q.conv.slice(0, k));
            if (to) hit = { n: len + k, to, j };
          }
        }
        len += q.L; cur += q.conv;
        if (loose || (j > i && len < 4)) continue;
        const to = pick(text.substr(p.start, len), cur);
        if (to) hit = { n: len, to, j };
      }
      if (hit && hit.to === pieces.slice(i, hit.j + 1).map((q) => q.conv).join("").slice(0, hit.to.length) && hit.to.length === hit.n) { i = hit.j; continue; }
      if (hit && SK.spanReplace(pieces, p.start, hit.n, hit.to, "common")) i = hit.j;
    }
  };

  // 漢字だけの語の読みを 1 字ずつに切り分けて組み立てる。loose: 語の途中の 1 字(三階 の 階《がい》)として、連濁・促音の形も許す
  function compose(base, reading, loose, old) {
    const hist = (k) => (old && C.jion.get(k)) || T.jion.get(k);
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
      let x = isSoku ? null : (hist(ch + "\t" + p) || (fixed(p) ? big(p) : null));
      if (!x && base0 !== null && base0 !== p) {
        const bh = hist(ch + "\t" + base0) || (fixed(base0) ? big(base0) : null);
        if (bh) x = derive(bh, v, soku);
      }
      if (!x) return null;
      out += x;
    }
    return out;
  }

  // 親文字 base・読み reading(平仮名)の歴史的仮名。決められなければ null。old: 辞書より昔の本に合はせる(設定)
  SK.rubyHist = function (base, reading, old, strict) {
    if (!T && !init()) return null;
    if (!base || !HIRA_ONLY.test(reading)) return null;
    old = !!old && !!common();
    if (old && C.words.has(base + "\t" + reading)) return C.words.get(base + "\t" + reading);
    const w = T.words.get(base + "\t" + reading);
    if (w !== undefined) return w;
    if (!KANJI_ONLY.test(base)) return null;
    let h = compose(base, reading, false, old);
    if (h === null && Array.from(base).length === 1) h = compose(base, reading, true, old);
    // 表に無い当て字(男児《おとこ》・表面《うわべ》): その読みの語がどれも同じ綴りなら、それを使う
    //   (strict: 使わない。澄江《すみえ》が 墨絵 の すみゑ になるので、名前の表 train/names.cjs は親文字だけで決める)
    if (h === null && !strict && T.read.has(reading)) h = T.read.get(reading);
    return h;
  };

  // もう歴史的仮名の読みか(關係《くわんけい》・以上《いじやう》・病院《びやうゐん》): 親文字の歴史的な読みの一つと、字ごとに合う。旧仮名の本のルビを、もう一度変えないため
  let done = null;
  function already(base, reading) {
    if (!T && !init()) return false;
    if (!KANJI_ONLY.test(base) || !HIRA_ONLY.test(reading) || big(reading) !== reading) return false;
    if (!done) {
      done = { words: new Set(), shin: new Map() };
      for (const [k, h] of T.words) done.words.add(k.slice(0, k.indexOf("\t") + 1) + h);
      const one = Array.from((SK.KYUJI || {}).one || "");                          // 旧字体と今の字の組
      for (let i = 0; i + 1 < one.length; i += 2) done.shin.set(one[i + 1], one[i]);
    }
    const cs = Array.from(base, (c) => done.shin.get(c) || c), w = cs.join("");
    if (done.words.has(w + "\t" + reading)) return true;
    const go = (k, at) => k === cs.length ? at === reading.length : (T.on.get(cs[k] === "々" && k ? cs[k - 1] : cs[k]) || []).some((r) => variants(r, k === 0, k === cs.length - 1).some(([form, v, soku]) => {
      const c = cs[k] === "々" && k ? cs[k - 1] : cs[k], bh = T.jion.get(c + "\t" + r) || (fixed(r) ? big(r) : null);
      return [T.jion.get(c + "\t" + form), bh && derive(bh, v, soku)].some((x) => x && reading.startsWith(x, at) && go(k + 1, at + x.length));
    }));
    return cs.length <= 6 && go(0, 0);
  }

  // ルビの読み 1 つの変換。親文字で決まればそれを、決まらなければ読みだけを変換する(SK.convert)。
  //   style.hira が false なら読みの平仮名は変えず、style.small なら小さい仮名を使ふ(convert.js と同じ)
  SK.convertRuby = function (base, reading, tokenizer, useOdoriji, useFallback, style) {
    if (style && style.hira === false) return SK.convert(reading, tokenizer, useOdoriji, useFallback, style);
    const small = (s) => (style && style.small ? SK.smallKana(reading, s) : s);
    const old = style && style.common; let h = base ? SK.rubyHist(base, reading, old, true) : null;
    if (h === null && base) h = already(base, reading) ? reading : SK.rubyHist(base, reading, old);      // 會《くわい》 は、慈姑《くわい》 の綴り くわゐ にしない
    if (h !== null) return useOdoriji ? SK.odoriji(small(h), SK.repeatMarks(reading, small(h)), null, null, useOdoriji === "short") : small(h);
    // 漢字 1 字に付いた 2 字までの読み(愕《おど》く・困《こう》じる)は語の断片なので、読みだけでは変えない(おど → をど の誤りが多い)
    if (base && reading.length <= 2 && HIRA_ONLY.test(reading) && KANJI_ONLY.test(base) && Array.from(base).length === 1) return small(big(reading));
    return SK.convert(reading, tokenizer, useOdoriji, useFallback, style);
  };
})();
