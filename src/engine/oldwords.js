// oldwords.js — 戦前の表記の語に戻す(設定。既定はオフ)
//
//   1. 書きかえ: 戦後に同音の別の漢字で書くようになった語を、もとの字に戻す(区画 → 区劃、総合 → 綜合、
//      台風 → 颱風)。国語審議会「同音の漢字による書きかえ」(1956)の語のうち、旧字旧仮名の作品で
//      もとの表記の方がはっきり多いものだけ(連絡・注文 のように戦前から今の字でも書いた語は変えない)。
//   2. 交ぜ書き: 常用漢字表に無い字を仮名で書いた語を、漢字に戻す(改ざん → 改竄、破たん → 破綻)。
//   語の表は oldwords-table.js(train/oldwords.py が作る)。
//   旧字体の設定がある時は、戻した語も旧字体にする(區劃・聯盟)。字数は、交ぜ書きでは変わる。
//
//   どちらも、語がトークンの境目に合っている時だけ:
//     書きかえ = トークンの端にあるか、トークンの並びにちょうど重なる(国連|合意 の 連合 は語ではない)。
//                人名とその直後(升野|英知)は変えない
//     交ぜ書き = トークンの並びにちょうど重なる(暖かい|日 の かい日 は語ではない)。仮名で始まる形は、
//                直前が平仮名でない時だけ(助詞・活用語尾の続きと紛れる)。仮名で終わる形は、直後が
//                平仮名なら助詞か する の類の時だけ(大そう|じ は 大掃除)
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  let T = null;
  const AFTER = "しすさせをがにはでともやのへだなか";
  const isName = (p) => p.t.pos_detail_1 === "固有名詞" && p.t.pos_detail_2 === "人名";
  function init() {
    const src = SK.OLDWORDS;
    if (!src) return null;
    T = new Map();                                      // 先頭の字 → [現代の形, 戦前の形, 交ぜ書きか](長い語が先)
    const add = (s, maze) => {
      for (const l of (s || "").split("\n")) {
        const k = l.indexOf("\t");
        if (k <= 0) continue;
        const from = l.slice(0, k);
        if (!T.has(from[0])) T.set(from[0], []);
        T.get(from[0]).push([from, l.slice(k + 1), maze]);
      }
    };
    add(src.kaki, false); add(src.maze, true);
    for (const l of T.values()) l.sort((a, b) => b[0].length - a[0].length);
    return T;
  }

  // text を解析した pieces の語を戦前の表記にする。kyuji: 戻した語を旧字体にするか。返り値: 変えた語の数。
  // SK.kyujiApply の後に呼ぶ(語の全体を書き直すので、旧字体にした字も上書きする)。
  SK.oldwordsApply = function (text, pieces, kyuji) {
    if (!T && !init()) return 0;
    const bound = new Set([text.length]);
    for (const p of pieces) bound.add(p.start);
    let changed = 0;
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi];
      for (let i = p.start; i < p.start + p.L; i++) {
        const ws = T.get(text[i]);
        if (!ws) continue;
        for (const [from, to, maze] of ws) {
          if (!text.startsWith(from, i)) continue;
          const end = i + from.length, inside = end <= p.start + p.L;
          if (maze) {
            if (!bound.has(i) || !bound.has(end)) continue;
            if (/[ぁ-ゖ]/.test(from[0]) && i > 0 && /[ぁ-ゖ]/.test(text[i - 1])) continue;
            if (/[ぁ-ゖ]/.test(from[from.length - 1]) && end < text.length && /[ぁ-ゖ]/.test(text[end]) && !AFTER.includes(text[end])) continue;
          } else {
            if (!(inside ? (i === p.start || end === p.start + p.L) : (bound.has(i) && bound.has(end)))) continue;
            // 人名(升野|英知・英知さん)は変えない
            if (isName(p) || (i === p.start && pi > 0 && isName(pieces[pi - 1]))) continue;
          }
          const out = kyuji && SK.kyujiOne ? SK.kyujiOne(to) : to;
          // 漢字だけの語は、既に歴史的仮名遣いの文でも戻す(旧字体と同じ)
          if (SK.spanReplace(pieces, i, from.length, out, "oldword", !maze)) { changed++; i = end - 1; }
          break;
        }
      }
    }
    return changed;
  };
})();
