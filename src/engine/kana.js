// kana.js — 仮名ユーティリティ / kana helpers
//
// エンジンは複数の古典的スクリプト(kana/lexicon/convert)を background で読み込み、
// globalThis.SK 名前空間を共有する。バンドラは不要。
globalThis.SK = globalThis.SK || {};
(function (SK) {
  "use strict";

  // --- 促音の大書き化 --------------------------------------------------------
  // 歴史的仮名遣い(伝統的正書法)では促音を大書きの「つ」で書く。
  // 例: 勝って → 勝つて  /  言って → 言つて
  // 平仮名の「っ」だけを対象にする。片仮名は kata.js(設定「片仮名も変換する」)が扱う。
  //
  // 注意: 拗音(小書きの ゃゅょ)の展開は語源に依存する
  //   きょう → きやう / けふ / きよう …
  // ので一般規則では扱わず、辞書(lexicon.js)に任せる。形態素解析器を
  // 積む Phase 2 で自動化する。
  SK.fullSizeSokuon = function (s) {
    return s.replace(/っ/g, "つ");
  };

  // 平仮名の小書き仮名 → 大書き(伝統的正書法は小書きを用いない)。
  //   拗音 ゃゅょ→やゆよ / 促音 っ→つ / 小母音 ぁぃぅぇぉ→あいうえお / ゎ→わ
  // 片仮名はここでは触らない(kata.js が扱う)。
  const SMALL_TO_FULL = {
    "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お",
    "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "ゎ": "わ", "っ": "つ", "ゕ": "か", "ゖ": "け"
  };
  SK.fullSizeKana = function (s) {
    return s.replace(/[ぁぃぅぇぉゃゅょゎっゕゖ]/g, (c) => SMALL_TO_FULL[c]);
  };

  // --- 文字種判定 ------------------------------------------------------------
  // 日本語文字(平仮名・片仮名・漢字・々ヶヵ)か?
  const JP = /[ぁ-ゖァ-ヺー一-鿿㐀-䶿々ヶヵ]/;
  const KATA = /[ァ-ヺー]/;

  SK.isJapaneseChar = function (ch) { return JP.test(ch); };
  SK.hasKatakana = function (s) { return KATA.test(s); };

  // 片仮名 → 平仮名 (kuromoji の読みは片仮名なので辞書引きの前に変換)
  SK.kataToHira = function (s) {
    return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  };

  // 踊り字(繰返し記号)。省略版: 同一文字の連続を記号に置き換える(語境界は問わない)。
  //   漢字: 人人→人々 / 平仮名: いい→いゝ・がが→がゞ / 片仮名: ヽヾ /
  //   2字反復(くの字点): なかなか→なか〳〵・だんだん→だん〴〵(濁点始まりは〴)
  // すべて1:1置換で長さは不変(ラン再配分を壊さない)。
  const VOICED = new Set("がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ");
  const isHira = (c) => c >= "ぁ" && c <= "ゖ";
  const isKata = (c) => c >= "ァ" && c <= "ヶ";
  const isKana = (c) => isHira(c) || isKata(c);
  const isKanjiCh = (c) => /[一-鿿㐀-䶿]/.test(c);
  SK.odoriji = function (s) {
    const c = [...s];
    const n = c.length;
    // Pass A: くの字点(2字の同一単位の反復)
    const a = [];
    for (let i = 0; i < n;) {
      if (i + 3 <= n - 1 && isKana(c[i]) && isKana(c[i + 1]) &&
          c[i] !== c[i + 1] && c[i] === c[i + 2] && c[i + 1] === c[i + 3]) {
        a.push(c[i], c[i + 1], VOICED.has(c[i]) ? "〴" : "〳", "〵");
        i += 4;
      } else { a.push(c[i]); i++; }
    }
    // Pass B: 1字反復
    const out = [];
    for (let j = 0; j < a.length; j++) {
      const ch = a[j];
      if (j > 0 && ch === a[j - 1] && (isKanjiCh(ch) || isKana(ch))) {
        out.push(isKanjiCh(ch) ? "々" : isKata(ch) ? (VOICED.has(ch) ? "ヾ" : "ヽ")
                                                   : (VOICED.has(ch) ? "ゞ" : "ゝ"));
      } else out.push(ch);
    }
    return out.join("");
  };

})(globalThis.SK);
