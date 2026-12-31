// kata.js — 片仮名の変換(設定「片仮名を戦前の書き方にする」)
//
//   1. 小書きの片仮名を大書きにする(インターネット → インターネツト、チョコレート → チヨコレート、ファイル → フアイル)。
//      戦前の表記は片仮名も小書きを使わない。ヵ・ヶ(一ヶ月)は仮名として使う字ではないので変えない。
//   2. 戦前に ヂ・ヅ・ヰ・ヱ で書いた語(ラジオ → ラヂオ、スタジオ → スタヂオ、イタズラ → イタヅラ)。
//      語の表(kata-table.js。train/katakana.py が作る)にある語だけ:
//        ・青空文庫の旧仮名の作品で、その綴りが現代と同じ綴りより多く使われている語
//        ・借用元の綴りが di の語(ラジウム radium → ラヂウム)。ウィ → ウヰ・ディ → ヂ のような規則は、同じ作品群で
//          現代と同じ綴り(ウイスキー・ビルデイング)の方が多かったので使わない
//      複合語(ラジオドラマ・カーラジオ)は、表の語で始まるか終わり、残りが 2 字以上の時に変える。
//
//   既に歴史的仮名遣いの文には触らない(SK.spanReplace が keep のトークンを避ける)。
(function (SK) {
  "use strict";
  const SMALL = { "ァ": "ア", "ィ": "イ", "ゥ": "ウ", "ェ": "エ", "ォ": "オ", "ッ": "ツ", "ャ": "ヤ", "ュ": "ユ", "ョ": "ヨ", "ヮ": "ワ" };
  const big = (s) => s.replace(/[ァィゥェォッャュョヮ]/g, (c) => SMALL[c]);
  SK.fullSizeKatakana = big;

  let T = null;
  function table() {
    if (T) return T;
    T = new Map();
    for (const l of (SK.KATA || "").split("\n")) { const k = l.indexOf("\t"); if (k > 0) T.set(l.slice(0, k), l.slice(k + 1)); }
    return T;
  }

  // 片仮名の並び 1 つ(ァ-ヺ と ー)→ 戦前の綴り
  const NOT_HEAD = /^[ーァィゥェォッャュョヮン]/;      // 語の頭に来ない字で始まる残りは、別の語の一部(ロッジ＋ァ)
  SK.kataWord = function (run) {
    const t = table();
    const whole = t.get(run);
    if (whole !== undefined) return whole;
    for (let n = run.length - 2; n >= 3; n--) {
      const a = t.get(run.slice(0, n)), rest = run.slice(n);
      if (a !== undefined && !NOT_HEAD.test(rest)) return a + SK.kataWord(rest);
      const b = t.get(run.slice(-n));
      if (b !== undefined) return SK.kataWord(run.slice(0, -n)) + b;
    }
    return big(run);
  };

  SK.kataApply = function (text, pieces) {
    if (!/[ァ-ヺ]/.test(text)) return;
    const re = /[ァ-ヺー]+/g;
    let m;
    while ((m = re.exec(text))) {
      const out = SK.kataWord(m[0]);
      if (out !== m[0]) SK.spanReplace(pieces, m.index, m[0].length, out, "kata");
    }
  };
})(globalThis.SK);
