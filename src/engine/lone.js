// lone.js — 綴りが 1 つに決まる漢語を、仮名で書いてあっても変える(としょかん → としよくわん)。0.13.0
//
// 表は lone-table.js(train/lone.cjs が作る)。同じ読みの語がほかに無いので、どの語かを見分ける必要は無く、語の境目だけを確かめる:
//   前は、文の頭・平仮名でない字・助詞。後ろは、平仮名でない字・助詞・です/だ/する の類。
(function (SK) {
  "use strict";
  let T = null, max = 0;
  const AFTER = /^(?:$|[^ぁ-ゖー]|[がはをにのともでへや]|から|まで|より|って|だ|じゃ|か[?？、。]|し(?:た|て|ま|な|よう|ろ|ち)|する|すれ|され|させ|せよ|なら|らし|みたい|たち|だけ|くらい|など|しか|さえ|ごっこ|さん)/;
  const ONLY = { しょうぞうが: /^[をがにのはも]/ };                                    // しょうぞうが いった は 肖像が
  const FUNC = /^(?:助詞|助動詞|副詞|接続詞|感動詞|連体詞|接頭詞|フィラー)$/;
  const func = (p) => p.t.word_type === "KNOWN" && (FUNC.test(p.t.pos) || p.t.pos_detail_1 === "代名詞");
  SK.loneApply = function (text, pieces) {
    if (!SK.LONE || !/[ぁ-ゖ]{3}/.test(text)) return;
    if (!T) { T = new Map(); for (const l of SK.LONE.split("\n")) { const [r, h] = l.split("\t"); T.set(r, h); if (r.length > max) max = r.length; } }
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i], at = p.start, pv = pieces[i - 1], c0 = at > 0 ? text[at - 1] : "";
      if (p.keep || !/^[ぁ-ゖ]/.test(p.t.surface_form)) continue;
      const open = !/[ぁ-ゖー一-鿿々ァ-ヺ]/.test(c0);                                      // 文の頭・記号や空白の後
      // 句の頭の助詞は、語の切れ端(も|うちゅう|もん)。連体詞(この・あの)と時の名詞(きのう・あした)の後は、長い語だけ
      const mark = !!pv && pv.t.pos === "助詞" && pv.t.word_type === "KNOWN" && pv.start > 0 && /[ぁ-ゖー一-鿿々ァ-ヺ]/.test(text[pv.start - 1]);
      const near = !mark && !!pv && pv.t.word_type === "KNOWN" && pv.L > 1 && (pv.t.pos === "連体詞" || pv.t.pos_detail_1 === "副詞可能") || !!pv && pv.t.surface_form === "な" && pv.t.pos === "助動詞";      // へんな|えんそうかい
      if (!open && !mark && !near) continue;
      let m = 0;
      while (m <= max && /[ぁ-ゖ]/.test(text[at + m] || "")) m++;
      for (let n = Math.min(m, max); n >= 3; n--) {
        const h = T.get(text.substr(at, n));
        const after = text.slice(at + n, at + n + 4);
        if (!h || (n === 3 && !open) || (near && n < 5) || !AFTER.test(after) || /^(?:君|氏|嬢|選手)/.test(after) || (/くわい$/.test(h) && /^[？?]/.test(after)) || (/^(?:おわかれ|おとまり|しょくじ)かい$/.test(text.substr(at, n)) && /^[。…]/.test(after)) || (ONLY[text.substr(at, n)] && !ONLY[text.substr(at, n)].test(after))) continue;      // ゆうせい君 は人の名、せいとかい？ は 生徒かい？ とも読める
        let j = i;
        while (j + 1 < pieces.length && pieces[j + 1].start < at + n) j++;
        const cover = pieces.slice(i, j + 1), last = pieces[j], cut = last.start + last.L === at + n;
        if (cover.some((q) => q.keep || (n < 6 && (q.t.skFix || (q.span && n < 5))) || (q.rule === "sense" && q.conv !== q.t.surface_form && !h.includes(q.conv.slice(0, q.conv.length - Math.max(0, q.start + q.L - at - n)))))) break;      // 語の見分けが前後から決めた綴り(丘陵・神獣)を、表で上書きしない
        if (n < 6 && ((func(p) && !(open && n > 3 && p.L === 1 && /^助/.test(p.t.pos))) || (last !== p && func(last) && (!cut || n < 5)) || (!cut && last.t.word_type === "KNOWN"))) continue;     // もう|ゆうはん・まし|ょう・は|ちょう。句の頭の 1 字の助詞は、語の切れ端(と|しょ|かん)
        SK.spanReplace(pieces, at, n, h, "lone");
        break;
      }
    }
  };
})(globalThis.SK);
