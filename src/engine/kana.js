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

  // 踊り字(繰返し記号)。すべて 1 対 1 の置き換えで、長さは変わらない(ランの配り直しを壊さない)。
  //   どこで使うかは、踊り字を使っている旧仮名の作品(1,559 点)での多い方に合わせた(README「踊り字」に数)。
  //     々   人人 → 人々・奇奇怪怪 → 奇々怪々。語の途中(民主主義)・語の境目(会社|社長)・数字(二〇二二)には使わない
  //     ゝゞ 語の中: いい → いゝ・ただ → たゞ・つづく → つゞく。語の境目では、次が と・の・て の時だけ(ことゝ・ものゝ・立てゝ)
  //     ヽ   アア・ハハ のような声だけ(ママ・バナナ には使わない)
  //     〳〵 語の中、または同じ語が 2 つ続く所: なか〳〵・だん〳〵・ひよろ〳〵。後ろが濁れば 〴〵(さま〴〵・ところ〴〵)
  //   cuts(省略可): 字ごとの印。1 = 語の頭、2 = 語の頭で、前の字と同じなら踊り字にしてよい(と・の・て)、3 = 促音の後の つ(踊り字にしない)。
  //   無ければ全体を 1 つの語とみる(ルビの読み)。
  const VOICE = new Map([..."かがきぎくぐけげこごさざしじすずせぜそぞただちぢつづてでとどはばひびふぶへべほぼ"].reduce((a, c, i, l) => (i % 2 ? a : [...a, [c, l[i + 1]]]), []));
  const isHira = (c) => c >= "ぁ" && c <= "ゖ";
  const isKata = (c) => c >= "ァ" && c <= "ヶ";
  const isKanjiCh = (c) => /[一-鿿㐀-䶿]/.test(c);
  const NUM = /[〇一二三四五六七八九十百千万0-9０-９]/;
  //   map(省略可): 配列を渡すと、元の字の位置 → 出力での位置 を入れる(3 字の並びは縮むので)
  SK.odoriji = function (s, cuts, map) {
    const n = s.length, c = s.split(""), cut = (i) => (i <= 0 || i >= n ? 1 : cuts ? cuts[i] : 0), start = (i) => cut(i) === 1 || cut(i) === 2;
    const free = (a, b) => { for (let k = a; k < b; k++) if (start(k)) return false; return true; };   // a から b の手前までに語の頭が無い
    // くの字点: 3 字・2 字の並びの繰り返し
    for (let i = 0; i < n - 3; i++) {
      for (const u of [3, 2]) {
        const e = i + 2 * u, x = s.substr(i, u), y = s.substr(i + u, u);
        if (e > n || y.length < u || c[i] === "〳" || c[i] === "〵") continue;
        const kata = isKata(x[0]);
        if (![...x + y].every(kata ? (q) => isKata(q) || q === "ー" : isHira) || (u === 2 && x[0] === x[1])) continue;
        const same = x === y, voiced = !kata && !same && VOICE.get(x[0]) === y[0] && x.slice(1) === y.slice(1);
        if (!same && !voiced) continue;
        const inside = free(i + 1, e), pair = same && start(i) && start(i + u) && start(e) && free(i + 1, i + u) && free(i + u + 1, e);
        if (!inside && !pair) continue;
        if (kata && (/[ァ-ヶー]/.test(s[i - 1] || "") || /[ァ-ヶー]/.test(s[e] || ""))) continue;   // 片仮名は、その並びだけの語(ワンワン)の時だけ
        if (voiced && /^(ひと|ちや)$/.test(x)) continue;                                           // ひとびと は書き下す。おもちやぢやない は ぢや が別の語
        c[i + u] = same ? "〳" : "〴"; c[i + u + 1] = "〵";
        for (let k = i + u + 2; k < e; k++) c[k] = "";                                              // 3 字の並びは 1 字縮む
        i = e - 1; break;
      }
    }
    // 1 字の繰り返し
    for (let i = 1; i < n; i++) {
      const a = s[i - 1], b = s[i], k = cut(i);
      if (c[i] !== b || c[i - 1] === "〵" || c[i - 1] === "") continue;
      if (isHira(b)) {
        if (k === 1 || k === 3) continue;
        if (a === b) c[i] = [...VOICE.values()].includes(b) ? "ゞ" : "ゝ";
        else if (k === 0 && VOICE.get(a) === b) c[i] = "ゞ";
      } else if (a !== b) continue;
      else if (isKata(b)) {
        let p = i, q = i; while (p > 0 && /[ァ-ヶー]/.test(s[p - 1])) p--; while (q < n && /[ァ-ヶー]/.test(s[q])) q++;
        if (/^([アオハホフヘ])\1+[ッツー]*$/.test(s.slice(p, q))) c[i] = "ヽ";
      } else if (isKanjiCh(b)) {
        // 語の頭から始まる二つ重ね(人人・軽軽しい・奇奇怪怪)か、1 字の語が 2 つ並ぶ所(一|一)
        const e = i + 1, whole = start(i - 1) || (c[i - 2] === "々" && free(i - 2, i)), one = start(i) && start(e);
        if (!whole || (start(i) && !one) || (!start(e) && !isHira(s[e]) && s[e] !== s[e + 1])) continue;
        if (NUM.test(b) && !(b === "一" && !NUM.test(s[i - 2] || "") && !NUM.test(s[e] || "")) && !/^三三(九度|五五)/.test(s.slice(i - 1)) && !/三三五五$/.test(s.slice(0, e))) continue;
        c[i] = "々";
      }
    }
    if (map) { let o = 0; for (let i = 0; i < n; i++) { map.push(o); o += c[i].length; } map.push(o); }
    return c.join("");
  };

})(globalThis.SK);
